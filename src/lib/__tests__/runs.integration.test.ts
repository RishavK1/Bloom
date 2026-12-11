import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createRunsRepository } from "../runs";

const databaseUrl = process.env.DATABASE_URL_TEST;
const describeDb = databaseUrl ? describe : describe.skip;

describeDb("runs repository", () => {
  const client = databaseUrl
    ? new PrismaClient({ datasources: { db: { url: databaseUrl } } })
    : null;
  const repo = client ? createRunsRepository(client) : null;
  const userId = `test-${randomUUID()}`;
  let projectId: string;

  beforeAll(async () => {
    await client?.$connect();
  });

  afterAll(async () => {
    await client?.$disconnect();
  });

  beforeEach(async () => {
    const project = await client!.project.create({
      data: { name: "run-ledger", userId },
    });
    projectId = project.id;
  });

  afterEach(async () => {
    await client!.project.deleteMany({ where: { id: projectId } });
  });

  it("creates a queued run with defaults", async () => {
    const run = await repo!.create({ projectId, userId });

    expect(run).toMatchObject({
      projectId,
      userId,
      status: "QUEUED",
      mode: "TOOL",
      creditsCharged: 1,
      refundedAt: null,
    });
  });

  it("moves a queued run to running exactly once", async () => {
    const run = await repo!.create({ projectId, userId });

    await expect(repo!.markRunning(run.id)).resolves.toBe(true);
    await expect(repo!.markRunning(run.id)).resolves.toBe(false);

    const updated = await repo!.get(run.id);
    expect(updated?.status).toBe("RUNNING");
    expect(updated?.startedAt).toBeInstanceOf(Date);
  });

  it("marks a run succeeded with its sandbox id", async () => {
    const run = await repo!.create({ projectId, userId });
    await repo!.markRunning(run.id);

    await repo!.markSucceeded(run.id, { sandboxId: "sbx_1" });

    const updated = await repo!.get(run.id);
    expect(updated).toMatchObject({
      status: "SUCCEEDED",
      sandboxId: "sbx_1",
    });
    expect(updated?.finishedAt).toBeInstanceOf(Date);
  });

  it("marks a run failed with a code and message", async () => {
    const run = await repo!.create({ projectId, userId });
    await repo!.markRunning(run.id);

    await repo!.markFailed(run.id, {
      errorCode: "SANDBOX_CREATE_FAILED",
      errorMessage: "boom",
    });

    const updated = await repo!.get(run.id);
    expect(updated).toMatchObject({
      status: "FAILED",
      errorCode: "SANDBOX_CREATE_FAILED",
      errorMessage: "boom",
    });
  });

  it("claims a refund exactly once", async () => {
    const run = await repo!.create({ projectId, userId });

    await expect(repo!.claimRefund(run.id)).resolves.toBe(true);
    await expect(repo!.claimRefund(run.id)).resolves.toBe(false);

    const updated = await repo!.get(run.id);
    expect(updated?.refundedAt).toBeInstanceOf(Date);
  });

  it("links a run to its base fragment", async () => {
    const message = await client!.message.create({
      data: {
        projectId,
        content: "build a landing page",
        role: "USER",
        type: "RESULT",
      },
    });
    const fragment = await client!.fragment.create({
      data: {
        messageId: message.id,
        title: "Base",
        files: {},
      },
    });

    const run = await repo!.create({
      projectId,
      userId,
      baseFragmentId: fragment.id,
    });

    expect(run.baseFragmentId).toBe(fragment.id);
  });
});
