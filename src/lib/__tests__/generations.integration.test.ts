import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGenerationService } from "../generations";
import { generationUsageKey } from "../generation-policy";

const url = process.env.DATABASE_URL_TEST;
describe.skipIf(!url)("generation transactions", () => {
  // Skipped suite callbacks still execute during collection. Never fall back
  // to the production URL when the isolated test database is not configured.
  const db = new PrismaClient({ datasources: { db: { url: url ?? "postgresql://unused@127.0.0.1:1/unused" } } });
  const service = createGenerationService(db);
  const userId = `test-${randomUUID()}`;
  let projectId: string;
  const submit = (requestId = randomUUID(), extra = {}) => service.submit({
    userId, projectId, requestId, value: "Build a page", limit: 5, ...extra,
  });
  beforeEach(async () => {
    projectId = (await db.project.create({ data: { name: "reliability-test", userId } })).id;
  });
  afterEach(async () => {
    await db.project.deleteMany({ where: { userId } });
    await db.usage.deleteMany({ where: { key: generationUsageKey(userId) } });
  });
  afterAll(() => db.$disconnect());

  it("deduplicates concurrent submissions and charges once", async () => {
    const requestId = randomUUID();
    const [a, b] = await Promise.all([submit(requestId), submit(requestId)]);
    expect(a.run.id).toBe(b.run.id);
    expect(await db.generationRun.count({ where: { userId } })).toBe(1);
    expect(await db.message.count({ where: { projectId, role: "USER" } })).toBe(1);
    expect((await db.usage.findUnique({ where: { key: generationUsageKey(userId) } }))?.points).toBe(1);
  });

  it("rejects idempotency key reuse with a changed payload", async () => {
    const requestId = randomUUID();
    await submit(requestId);
    await expect(submit(requestId, { value: "Different prompt" })).rejects.toThrow("already used");
  });

  it("rejects reusing a project-create request for an existing-project message", async () => {
    const requestId = randomUUID();
    const created = await service.submit({
      userId, requestId, value: "Build a page", projectName: "new-project", limit: 5,
    });
    await expect(submit(requestId, { projectId: created.project.id })).rejects.toThrow("already used");
  });

  it("never claims a run after it has been terminalized and refunded", async () => {
    const { run } = await submit();
    await service.fail(run.id, new Error("delivery failed"), true);
    expect(await service.claim(run.id)).toBe(false);
  });

  it("enforces credit limits under concurrent submissions without partial writes", async () => {
    const results = await Promise.allSettled([submit(randomUUID(), { limit: 1 }), submit(randomUUID(), { limit: 1 })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.generationRun.count({ where: { userId } })).toBe(1);
  });

  it("rejects foreign project and fragment ids before charging", async () => {
    await expect(submit(randomUUID(), { projectId: randomUUID() })).rejects.toThrow("Project not found");
    await expect(submit(randomUUID(), { fragmentId: randomUUID() })).rejects.toThrow("Fragment not found");
    expect(await db.usage.count({ where: { key: generationUsageKey(userId) } })).toBe(0);
  });

  it("refunds and saves a failure exactly once under concurrent completion", async () => {
    const { run } = await submit();
    await Promise.all([service.fail(run.id, new Error("provider down")), service.fail(run.id, new Error("provider down"))]);
    expect((await db.usage.findUnique({ where: { key: generationUsageKey(userId) } }))?.points).toBe(0);
    expect(await db.message.count({ where: { projectId, role: "ASSISTANT" } })).toBe(1);
    expect((await db.generationRun.findUnique({ where: { id: run.id } }))?.refundedAt).not.toBeNull();
  });

  it("does not refund cancellation or bad prompt failures", async () => {
    const { run } = await submit();
    await service.fail(run.id, { code: "INVALID_PROMPT" });
    expect((await db.usage.findUnique({ where: { key: generationUsageKey(userId) } }))?.points).toBe(1);
  });

  it("does not subtract credits from a later billing window", async () => {
    const { run } = await submit();
    await db.usage.update({
      where: { key: generationUsageKey(userId) },
      data: { points: 2, expire: new Date(Date.now() + 90 * 86400000) },
    });
    await service.fail(run.id, new Error("provider down"));
    expect((await db.usage.findUnique({ where: { key: generationUsageKey(userId) } }))?.points).toBe(2);
  });

  it("makes only the first two explicit retries free", async () => {
    let { run } = await submit();
    const costs = [run.creditsCharged];
    for (let i = 0; i < 3; i++) {
      await service.fail(run.id, { code: "INVALID_PROMPT" });
      ({ run } = await submit(randomUUID(), { retryOfRunId: run.id }));
      costs.push(run.creditsCharged);
    }
    expect(costs).toEqual([1, 0, 0, 1]);
  });

  it("does not allow concurrent retries of the same failure", async () => {
    const { run } = await submit();
    await service.fail(run.id, { code: "INVALID_PROMPT" });
    const results = await Promise.allSettled([
      submit(randomUUID(), { retryOfRunId: run.id }),
      submit(randomUUID(), { retryOfRunId: run.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("saves a result and its fragment once even after a replay", async () => {
    const { run } = await submit();
    const result = {
      files: { "app/page.tsx": "page" }, response: "Done", summary: "Done", title: "Page",
      sandboxUrl: "https://example.test", sandboxId: "sandbox",
      sandboxExpiresAt: new Date(Date.now() + 3600000).toISOString(), snapshotComplete: true,
    };
    const [a, b] = await Promise.all([service.succeed(run.id, result, null), service.succeed(run.id, result, null)]);
    expect(a?.id).toBe(b?.id);
    expect(await db.fragment.count({ where: { message: { projectId } } })).toBe(1);
  });
});
