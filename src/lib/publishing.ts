import { Prisma, type PrismaClient } from "@prisma/client";
import { ACTIVE_PUBLISH_STATUSES, PublishError, PUBLISH_ERRORS } from "@/lib/publish-policy";

/** Shared with project deletion. Never keep this transaction open during network work. */
export async function lockPublishingProject(tx: Prisma.TransactionClient, projectId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bloom:publishing:${projectId}`}, 0))::text`;
}

export function createPublishingService(db: PrismaClient) {
  return {
    async request(input: {
      userId: string; projectId: string; fragmentId?: string; requestId: string;
      allowPublicAccess?: boolean; unpublish?: boolean; confirmUnpublish?: boolean;
    }) {
      if (input.unpublish ? !input.confirmUnpublish : !input.allowPublicAccess) {
        throw new PublishError("BAD_REQUEST", "Explicit publishing consent is required.");
      }
      const action = input.unpublish ? "UNPUBLISH" : "PUBLISH";
      return db.$transaction(async tx => {
        await lockPublishingProject(tx, input.projectId);
        const project = await tx.project.findFirst({ where: { id: input.projectId, userId: input.userId } });
        if (!project) throw new PublishError("NOT_FOUND", "Project not found");
        const existing = await tx.publishRun.findUnique({
          where: { userId_requestId: { userId: input.userId, requestId: input.requestId } }, include: { site: true },
        });
        if (existing) {
          if (existing.site.projectId !== input.projectId || existing.action !== action ||
            existing.fragmentId !== (input.unpublish ? null : input.fragmentId ?? null)) {
            throw new PublishError("CONFLICT", "This request ID was already used for another action.");
          }
          return existing;
        }
        const fragment = !input.unpublish && input.fragmentId ? await tx.fragment.findFirst({
          where: { id: input.fragmentId, message: { projectId: input.projectId } },
        }) : null;
        if (!input.unpublish && !fragment) throw new PublishError("NOT_FOUND", "Version not found");
        const site = await tx.publishedSite.upsert({
          where: { projectId: input.projectId }, create: { projectId: input.projectId }, update: {},
        });
        if (await tx.publishRun.findFirst({ where: { siteId: site.id, status: { in: ACTIVE_PUBLISH_STATUSES } } })) {
          throw new PublishError("CONFLICT", "A hosting operation is already in progress. Refresh its status before trying again.");
        }
        if (input.unpublish && !site.providerProjectId) {
          throw new PublishError("BAD_REQUEST", "There is no hosting project to unpublish.");
        }
        // Reuse only an already immutable captured bundle for this same version.
        const prepared = fragment ? await tx.publishRun.findFirst({
          where: { siteId: site.id, fragmentId: fragment.id, bundle: { not: Prisma.DbNull } },
          orderBy: { createdAt: "desc" }, select: { bundle: true, contentHash: true, lockHash: true },
        }) : null;
        return tx.publishRun.create({
          data: {
            siteId: site.id, userId: input.userId, requestId: input.requestId,
            fragmentId: fragment?.id, action,
            ...(prepared?.bundle ? { bundle: prepared.bundle, contentHash: prepared.contentHash, lockHash: prepared.lockHash } : {}),
          },
        });
      }, { maxWait: 10000, timeout: 10000 });
    },
    async claim(runId: string) {
      const claim = await db.publishRun.updateMany({
        where: { id: runId, status: "QUEUED" }, data: { status: "PREPARING", startedAt: new Date() },
      });
      return claim.count === 1;
    },
    async fail(runId: string, code: string, uncertain = false) {
      await db.publishRun.updateMany({
        where: { id: runId, status: { in: ACTIVE_PUBLISH_STATUSES } },
        data: { status: uncertain ? "UNKNOWN" : "FAILED", errorCode: code, finishedAt: uncertain ? null : new Date() },
      });
    },
    async status(projectId: string, userId: string) {
      if (!await db.project.findFirst({ where: { id: projectId, userId }, select: { id: true } })) return null;
      const site = await db.publishedSite.findUnique({
        where: { projectId }, include: { runs: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 } },
      });
      const run = site?.runs[0];
      return {
        liveUrl: site?.liveUrl ?? null,
        liveFragmentId: site?.liveFragmentId ?? null,
        hasHostingProject: Boolean(site?.providerProjectId),
        latest: run ? {
          id: run.id, requestId: run.requestId, fragmentId: run.fragmentId, action: run.action, status: run.status,
          errorCode: run.errorCode,
          error: run.errorCode ? PUBLISH_ERRORS[run.errorCode] ?? "The hosting operation could not be completed." : null,
        } : null,
      };
    },
  };
}
