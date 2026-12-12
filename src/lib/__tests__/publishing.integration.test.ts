import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPublishingService } from "../publishing";
import { createPublishWorker } from "../publish-worker";
import { preparePublishBundle } from "../publish-bundle";
import { HostingError, type HostingDeployment, type PublishingPort } from "../ports/publishing";
import { DependencyAuditError } from "../dependency-audit";
import { starterFiles } from "../starter";

const url = process.env.DATABASE_URL_TEST;
describe.skipIf(!url)("publishing ledger", () => {
  const db = new PrismaClient({ datasources: { db: { url: url ?? "postgresql://unused@127.0.0.1:1/unused" } } });
  const service = createPublishingService(db);
  const userId = `publish-${randomUUID()}`;
  let projectId: string;
  let fragmentId: string;
  beforeEach(async () => {
    const project = await db.project.create({
      data: { userId, name: "Private", messages: { create: {
        content: "Private chat", role: "ASSISTANT", type: "RESULT",
        fragments: { create: { title: "Website", files: { "app/page.tsx": "source" }, snapshotComplete: true } },
      } } }, include: { messages: { include: { fragments: true } } },
    });
    projectId = project.id;
    fragmentId = project.messages[0].fragments!.id;
  });
  afterEach(() => db.project.deleteMany({ where: { userId } }));
  afterAll(() => db.$disconnect());
  const submit = (requestId = randomUUID(), extra = {}) => service.request({
    userId, projectId, fragmentId, requestId, allowPublicAccess: true, ...extra,
  });
  it("requires owner authorization and explicit public-access consent", async () => {
    await expect(submit(randomUUID(), { userId: "stranger" })).rejects.toThrow("not found");
    await expect(submit(randomUUID(), { allowPublicAccess: false })).rejects.toThrow("consent");
    expect(await db.publishRun.count()).toBe(0);
  });
  it("deduplicates concurrent requests, rejects changed keys and serializes project operations", async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([submit(key), submit(key)]);
    expect(a.id).toBe(b.id);
    expect(await service.claim(a.id)).toBe(true);
    expect(await service.claim(a.id)).toBe(false);
    await expect(submit(key, { fragmentId: "different" })).rejects.toThrow("already used");
    await expect(submit()).rejects.toThrow("in progress");
  });
  it("keeps the last live version when republishing fails", async () => {
    const run = await submit();
    await db.publishedSite.update({
      where: { projectId }, data: { liveUrl: "https://existing.vercel.app", liveFragmentId: fragmentId },
    });
    await service.fail(run.id, "BUILD_FAILED");
    const status = await service.status(projectId, userId);
    expect(status?.liveUrl).toBe("https://existing.vercel.app");
    expect(status?.latest?.errorCode).toBe("BUILD_FAILED");
    expect(await service.status(projectId, "stranger")).toBeNull();
  });
  it("does not claim success or release an uncertain provider write for automatic retry", async () => {
    const run = await submit();
    await service.fail(run.id, "PROVIDER_UNCERTAIN", true);
    await expect(submit()).rejects.toThrow("in progress");
    expect((await service.status(projectId, userId))?.liveUrl).toBeNull();
  });
  it("does not charge generation credits for publishing", async () => {
    await submit();
    expect(await db.usage.count({ where: { key: { contains: userId } } })).toBe(0);
  });
  function worker(approved = true, suppliedBundle?: ReturnType<typeof preparePublishBundle>) {
    const source = { "package.json": JSON.stringify({ dependencies: {} }), "app/page.tsx": "page" };
    const entries = Object.entries({ ...source, "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: {} } } }) })
      .map(([file, content]) => ({ file, data: Buffer.from(content).toString("base64") }));
    const bundle = suppliedBundle ?? preparePublishBundle({ source, snapshotComplete: true, entries });
    const deployment: HostingDeployment = {
      id: "dpl_generated", projectId: "prj_generated", runId: "overridden", status: "ready",
      url: "https://version.vercel.app", aliases: ["https://stable.vercel.app"],
    };
    const provider = {
      createProject: vi.fn(async (name: string) => ({ id: "prj_generated", name })),
      secureProject: vi.fn(async () => undefined), auditProject: vi.fn(async () => undefined),
      deploy: vi.fn(async (_id: string, _name: string, runId: string) => ({ ...deployment, runId })),
      deployment: vi.fn(async (_projectId: string, _id: string, runId: string) => ({ ...deployment, runId })),
      verifyAlias: vi.fn(async () => true), verifyContent: vi.fn(async () => true),
      deleteProject: vi.fn(async () => undefined), isProjectDeleted: vi.fn(async () => false),
      isUrlOffline: vi.fn(async () => true),
    } satisfies PublishingPort;
    const capture = vi.fn(async () => bundle);
    const approvedLocks = new Set(approved ? [bundle.lockHash] : []);
    const audit = vi.fn(async () => undefined);
    return { provider, bundle, capture, approvedLocks, audit, process: createPublishWorker({ db, provider, capture, approvedLocks, audit }) };
  }
  it("captures an immutable bundle but runs no dependencies before review", async () => {
    const run = await submit();
    const w = worker(false);
    await w.process.start(run.id);
    expect((await service.status(projectId, userId))?.latest?.status).toBe("REVIEW_REQUIRED");
    expect(w.provider.createProject).not.toHaveBeenCalled();
    w.approvedLocks.add(w.bundle.lockHash);
    const retry = await submit();
    await w.process.start(retry.id);
    expect(w.capture).toHaveBeenCalledOnce();
    expect(w.provider.deploy).toHaveBeenCalledOnce();
  });
  it.each(["DEPENDENCIES_VULNERABLE","DEPENDENCY_CHECK_UNAVAILABLE"] as const)("makes no provider writes when the advisory check blocks: %s", async code => {
    const run = await submit();
    const w = worker();
    w.audit.mockRejectedValueOnce(new DependencyAuditError(code));
    await w.process.start(run.id);
    expect((await service.status(projectId,userId))?.latest).toMatchObject({status:"FAILED",errorCode:code});
    expect(w.provider.createProject).not.toHaveBeenCalled();
    expect(w.provider.deploy).not.toHaveBeenCalled();
  });
  it("does not extend standard-starter approval to an altered root manifest", async () => {
    const files: Record<string,string> = {...starterFiles(),"app/page.tsx":"page"};
    const manifest=JSON.parse(files["package.json"]);
    manifest.scripts.postinstall="unreviewed";
    files["package.json"]=JSON.stringify(manifest);
    const source=Object.fromEntries(Object.entries(files).filter(([path])=>path!=="package-lock.json"));
    const bundle=preparePublishBundle({source,snapshotComplete:true,entries:Object.entries(files).map(([file,text])=>({file,data:Buffer.from(text).toString("base64")}))});
    const w=worker(true,bundle);
    const run=await submit();
    await w.process.start(run.id);
    expect((await service.status(projectId,userId))?.latest?.status).toBe("REVIEW_REQUIRED");
    expect(w.provider.deploy).not.toHaveBeenCalled();
  });
  it("submits once and reports Published only after provider, alias and public-content verification", async () => {
    const run = await submit();
    const w = worker();
    await Promise.all([w.process.start(run.id), w.process.start(run.id)]);
    expect(w.provider.deploy).toHaveBeenCalledOnce();
    expect((await service.status(projectId, userId))?.liveUrl).toBeNull();
    w.provider.verifyContent.mockResolvedValue(false);
    await w.process.refresh(run.id);
    expect((await service.status(projectId, userId))?.latest?.status).toBe("VERIFYING");
    expect((await service.status(projectId, userId))?.liveUrl).toBeNull();
    w.provider.verifyContent.mockResolvedValue(true);
    await Promise.all([w.process.refresh(run.id), w.process.refresh(run.id)]);
    expect((await service.status(projectId, userId))?.liveUrl).toBe("https://stable.vercel.app");
    expect((await service.status(projectId, userId))?.liveFragmentId).toBe(fragmentId);
  });
  it("retains a confirmed live URL when a later provider build fails", async () => {
    const w = worker();
    const first = await submit();
    await w.process.start(first.id);
    await w.process.refresh(first.id);
    const retry = await submit();
    w.provider.deploy.mockResolvedValueOnce({
      id: "dpl_second", projectId: "prj_generated", runId: retry.id, status: "pending",
      url: "https://second.vercel.app", aliases: [],
    });
    await w.process.start(retry.id);
    w.provider.deployment.mockResolvedValueOnce({
      id: "dpl_second", projectId: "prj_generated", runId: retry.id, status: "failed",
      url: "https://second.vercel.app", aliases: [],
    });
    await w.process.refresh(retry.id);
    expect((await service.status(projectId, userId))?.liveUrl).toBe("https://stable.vercel.app");
    expect((await service.status(projectId, userId))?.latest?.status).toBe("FAILED");
  });
  it("never replays a deployment submission whose response was lost", async () => {
    const w = worker();
    w.provider.deploy.mockRejectedValue(new HostingError("PROVIDER_UNCERTAIN", true));
    const run = await submit();
    await w.process.start(run.id);
    await w.process.start(run.id);
    expect(w.provider.deploy).toHaveBeenCalledOnce();
    expect((await service.status(projectId, userId))?.latest?.status).toBe("UNKNOWN");
    await expect(submit()).rejects.toThrow("in progress");
  });
  it("verifies all deployment URLs are offline before declaring Unpublished", async () => {
    const w = worker();
    const first = await submit();
    await w.process.start(first.id);
    await w.process.refresh(first.id);
    const stop = await service.request({
      userId, projectId, requestId: randomUUID(), unpublish: true, confirmUnpublish: true,
    });
    await w.process.start(stop.id);
    expect(w.provider.deleteProject).toHaveBeenCalledOnce();
    w.provider.isProjectDeleted.mockResolvedValue(true);
    w.provider.isUrlOffline.mockResolvedValue(false);
    await w.process.refresh(stop.id);
    expect((await service.status(projectId, userId))?.latest?.status).toBe("UNPUBLISHING");
    w.provider.isUrlOffline.mockResolvedValue(true);
    await w.process.refresh(stop.id);
    expect((await service.status(projectId, userId))?.liveUrl).toBeNull();
    expect((await service.status(projectId, userId))?.latest?.status).toBe("UNPUBLISHED");
    expect(w.provider.isUrlOffline).toHaveBeenCalledWith("https://version.vercel.app");
    expect((await db.publishedSite.findUnique({ where: { projectId } }))?.resourceVersion).toBe(1);
  });
});
