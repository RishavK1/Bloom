import type { PrismaClient } from "@prisma/client";
import type { PublishBundle } from "@/lib/publish-bundle";
import { validatePublishBundle } from "@/lib/publish-bundle";
import { providerProjectName } from "@/lib/publish-policy";
import { createPublishingService } from "@/lib/publishing";
import type { PublishingPort } from "@/lib/ports/publishing";
import { HostingError } from "@/lib/ports/publishing";
import { auditDependencies, DependencyAuditError } from "./dependency-audit";
import { REVIEWED_STARTER_LOCK_HASH } from "./starter-approval";
import { isStarterManifest } from "./starter";

type WorkerDeps = {
  db: PrismaClient;
  provider: PublishingPort;
  approvedLocks: ReadonlySet<string>;
  capture: (fragmentId: string) => Promise<PublishBundle>;
  audit?: typeof auditDependencies;
};

/** Durable state precedes every uncertain remote mutation; no provider call holds a DB lock. */
export function createPublishWorker({ db, provider, approvedLocks, capture, audit = auditDependencies }: WorkerDeps) {
  const service = createPublishingService(db);
  return {
    async start(runId: string) {
      if (!await service.claim(runId)) return;
      let remoteWriteStarted = false;
      try {
        const run = await db.publishRun.findUniqueOrThrow({ where: { id: runId }, include: { site: true } });
        const name = providerProjectName(run.siteId, run.site.resourceVersion);
        if (run.action === "UNPUBLISH") {
          if (!run.site.providerProjectId) throw new HostingError("ISOLATION_FAILED");
          await db.publishRun.update({ where: { id: run.id }, data: { status: "UNPUBLISHING" } });
          remoteWriteStarted = true;
          if (!await provider.isProjectDeleted(run.site.providerProjectId)) {
            await provider.deleteProject(run.site.providerProjectId, name);
          }
          return;
        }
        if (!run.fragmentId) throw new HostingError("CAPTURE_FAILED");
        const bundle = validatePublishBundle(run.bundle ?? await capture(run.fragmentId));
        const captured = await db.publishRun.updateMany({
          where: { id: run.id, status: "PREPARING" },
          data: { bundle, contentHash: bundle.hash, lockHash: bundle.lockHash },
        });
        if (!captured.count) return;
        const manifest = bundle.files.find(file => file.file === "package.json")!;
        const standardManifestMatches = bundle.lockHash !== REVIEWED_STARTER_LOCK_HASH ||
          isStarterManifest(Buffer.from(manifest.data,"base64").toString("utf8"));
        if (!approvedLocks.has(bundle.lockHash) || !standardManifestMatches) {
          await db.publishRun.updateMany({
            where: { id: run.id, status: "PREPARING" }, data: { status: "REVIEW_REQUIRED", errorCode: "REVIEW_REQUIRED", finishedAt: new Date() },
          });
          return;
        }
        const lock = bundle.files.find(file => file.file === "package-lock.json")!;
        await audit(JSON.parse(Buffer.from(lock.data,"base64").toString("utf8")));
        const submitting = await db.publishRun.updateMany({
          where: { id: run.id, status: "PREPARING" }, data: { status: "SUBMITTING" },
        });
        if (!submitting.count) return;
        remoteWriteStarted = true;
        let projectId = run.site.providerProjectId;
        if (!projectId) {
          const project = await provider.createProject(name);
          projectId = project.id;
          await db.publishedSite.update({ where: { id: run.site.id }, data: { providerProjectId: projectId } });
        }
        await provider.secureProject(projectId, name);
        if (!await db.publishRun.findFirst({ where: { id: run.id, status: "SUBMITTING" }, select: { id: true } })) return;
        const deployment = await provider.deploy(projectId, name, run.id, bundle);
        await db.publishRun.updateMany({
          where: { id: run.id, status: { in: ["SUBMITTING", "UNKNOWN"] } },
          data: { status: "BUILDING", providerDeploymentId: deployment.id, deploymentUrl: deployment.url },
        });
      } catch (error) {
        const known = error instanceof HostingError;
        await service.fail(
          runId, error instanceof DependencyAuditError ? error.code : known ? error.code : remoteWriteStarted ? "PROVIDER_UNCERTAIN" : "CAPTURE_FAILED",
          known ? error.uncertain : remoteWriteStarted,
        );
      }
    },

    async refresh(runId: string) {
      const run = await db.publishRun.findUnique({ where: { id: runId }, include: { site: true } });
      if (!run) return;
      const projectId = run.site.providerProjectId;
      if (!projectId) return;
      if (run.action === "UNPUBLISH" && ["UNPUBLISHING", "UNKNOWN"].includes(run.status)) {
        if (!await provider.isProjectDeleted(projectId)) return;
        const previous = await db.publishRun.findMany({
          where: { siteId: run.siteId, deploymentUrl: { not: null } }, select: { deploymentUrl: true },
        });
        const urls = new Set([run.site.liveUrl, ...previous.map(item => item.deploymentUrl)].filter((url): url is string => Boolean(url)));
        // Project deletion removes ALL versions, not just the stable alias.
        for (const url of urls) if (!await provider.isUrlOffline(url)) return;
        await db.$transaction(async tx => {
          const completed = await tx.publishRun.updateMany({
            where: { id: run.id, status: { in: ["UNPUBLISHING", "UNKNOWN"] } },
            data: { status: "UNPUBLISHED", errorCode: null, finishedAt: new Date() },
          });
          if (completed.count) await tx.publishedSite.update({
            where: { id: run.siteId },
            data: { liveUrl: null, liveFragmentId: null, providerProjectId: null, resourceVersion: { increment: 1 } },
          });
        });
        return;
      }
      if (!["BUILDING", "VERIFYING", "UNKNOWN"].includes(run.status) || !run.providerDeploymentId || !run.contentHash) return;
      if (run.status === "UNKNOWN") await db.publishRun.updateMany({
        where: { id: run.id, status: "UNKNOWN" }, data: { status: "BUILDING", errorCode: null },
      });
      const deployment = await provider.deployment(projectId, run.providerDeploymentId, run.id);
      if (deployment.status === "failed") {
        await service.fail(run.id, "BUILD_FAILED");
        return;
      }
      if (deployment.status !== "ready") return;
      await db.publishRun.updateMany({
        where: { id: run.id, status: "BUILDING" }, data: { status: "VERIFYING" },
      });
      // Keep a stable existing production alias across republishing. Never
      // construct a URL from a project name or expose an E2B address.
      const aliases = run.site.liveUrl ? deployment.aliases.filter(alias => alias === run.site.liveUrl) : deployment.aliases;
      for (const alias of aliases) {
        if (!await provider.verifyAlias(projectId, deployment.id, alias) ||
          !await provider.verifyContent(alias, run.id, run.contentHash)) continue;
        await db.$transaction(async tx => {
          const completed = await tx.publishRun.updateMany({
            where: { id: run.id, status: { in: ["BUILDING", "VERIFYING"] } },
            data: { status: "READY", errorCode: null, finishedAt: new Date() },
          });
          if (completed.count) await tx.publishedSite.update({
            where: { id: run.siteId }, data: { liveUrl: alias, liveFragmentId: run.fragmentId },
          });
        });
        return;
      }
    },
  };
}
