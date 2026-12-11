import type { Prisma, PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import type { RunCodeAgentResult } from "@/inngest/run-code-agent";
import {
  classifyGenerationFailure, generationCost, GenerationRequestError,
  generationUsageKey, GENERATION_WINDOW_MS,
} from "@/lib/generation-policy";

type Tx = Prisma.TransactionClient;
type SubmitInput = {
  userId: string;
  requestId: string;
  projectId?: string;
  projectName?: string;
  value: string;
  fragmentId?: string;
  retryOfRunId?: string;
  limit: number;
};

// All credit/ledger mutations take the same per-user transaction lock. No
// provider calls or network dispatches are made while the lock is held.
async function lockUser(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bloom:generation:${userId}`}, 0))::text`;
}

export function createGenerationService(db: PrismaClient) {
  const transaction = <T>(fn: (tx: Tx) => Promise<T>) =>
    db.$transaction(fn, { maxWait: 10000, timeout: 20000 });

  return {
    async submit(input: SubmitInput) {
      if (input.retryOfRunId && !input.projectId) {
        throw new GenerationRequestError("BAD_REQUEST", "A retry requires a project.");
      }
      const requestFingerprint = createHash("sha256").update(JSON.stringify({
        projectId: input.projectId ?? null,
        value: input.value,
        fragmentId: input.fragmentId ?? null,
        retryOfRunId: input.retryOfRunId ?? null,
      })).digest("hex");
      return transaction(async (tx) => {
        await lockUser(tx, input.userId);
        const existing = await tx.generationRun.findUnique({
          where: { userId_requestId: { userId: input.userId, requestId: input.requestId } },
          include: { inputMessage: true, project: true },
        });
        if (existing) {
          if (existing.requestFingerprint !== requestFingerprint) {
            throw new GenerationRequestError("CONFLICT", "This request ID was already used for another request.");
          }
          return { run: existing, message: existing.inputMessage, project: existing.project };
        }

        let project = input.projectId
          ? await tx.project.findFirst({ where: { id: input.projectId, userId: input.userId } })
          : null;
        if (input.projectId && !project) throw new GenerationRequestError("NOT_FOUND", "Project not found");
        let baseFragmentId: string | null = null;
        let retryRootId: string | null = null;
        let retryIndex = 0;
        if (input.retryOfRunId) {
          const parent = await tx.generationRun.findFirst({
            where: { id: input.retryOfRunId, userId: input.userId, projectId: input.projectId },
          });
          if (!parent) throw new GenerationRequestError("NOT_FOUND", "Generation not found");
          if (parent.status !== "FAILED") throw new GenerationRequestError("CONFLICT", "Only failed generations can be retried.");
          if (input.value !== parent.prompt) throw new GenerationRequestError("BAD_REQUEST", "A retry must use the original prompt.");
          retryRootId = parent.retryRootId ?? parent.id;
          const latest = await tx.generationRun.findFirst({
            where: { retryRootId }, orderBy: { retryIndex: "desc" },
          });
          // Only the latest failed attempt may advance the retry chain.
          if (latest && latest.id !== parent.id) {
            throw new GenerationRequestError("CONFLICT", "This generation already has a newer retry.");
          }
          retryIndex = (latest?.retryIndex ?? 0) + 1;
          baseFragmentId = parent.baseFragmentId;
        } else if (project) {
          const base = await tx.fragment.findFirst({
            where: { ...(input.fragmentId ? { id: input.fragmentId } : {}), message: { projectId: project.id } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          });
          if (input.fragmentId && !base) throw new GenerationRequestError("NOT_FOUND", "Fragment not found");
          baseFragmentId = base?.id ?? null;
        }

        const cost = generationCost(retryIndex);
        let creditWindowExpiresAt: Date | null = null;
        if (cost) {
          const key = generationUsageKey(input.userId);
          const now = new Date();
          const usage = await tx.usage.findUnique({ where: { key } });
          const active = usage?.expire && usage.expire > now;
          const points = active ? usage.points : 0;
          if (points + cost > input.limit) {
            throw new GenerationRequestError("TOO_MANY_REQUESTS", "No generation credits remaining. Upgrade or wait for your credits to reset.");
          }
          creditWindowExpiresAt = active ? usage.expire : new Date(now.getTime() + GENERATION_WINDOW_MS);
          await tx.usage.upsert({
            where: { key },
            create: { key, points: cost, expire: creditWindowExpiresAt },
            update: { points: points + cost, expire: creditWindowExpiresAt },
          });
        }
        if (!project) {
          project = await tx.project.create({
            data: { name: input.projectName ?? "untitled-app", userId: input.userId },
          });
        }
        const message = await tx.message.create({
          data: { projectId: project.id, content: input.value, role: "USER", type: "RESULT" },
        });
        const run = await tx.generationRun.create({
          data: {
            projectId: project.id, userId: input.userId, requestId: input.requestId,
            requestFingerprint,
            prompt: input.value, inputMessageId: message.id, baseFragmentId,
            retryRootId, retryIndex, creditsCharged: cost, creditWindowExpiresAt,
            mode: process.env.VERCEL === "1" ? "DIRECT" : "TOOL",
          },
        });
        return { run, message, project };
      });
    },

    async claim(runId: string) {
      const run = await db.generationRun.findUnique({ where: { id: runId } });
      if (!run) return false;
      return transaction(async (tx) => {
        await lockUser(tx, run.userId);
        const claimed = await tx.generationRun.updateMany({
          where: { id: runId, status: "QUEUED" },
          data: { status: "RUNNING", startedAt: new Date() },
        });
        return claimed.count === 1;
      });
    },

    async succeed(runId: string, result: RunCodeAgentResult, pausedAt: Date | null) {
      const original = await db.generationRun.findUnique({ where: { id: runId } });
      if (!original) return null;
      return transaction(async (tx) => {
        await lockUser(tx, original.userId);
        const run = await tx.generationRun.findUnique({ where: { id: runId } });
        if (!run) return null;
        if (run.status === "FAILED" || run.status === "CANCELLED") return null;
        if (run.messageId) return tx.message.findUnique({ where: { id: run.messageId }, include: { fragments: true } });
        const message = await tx.message.create({
          data: {
            projectId: run.projectId, content: result.response, role: "ASSISTANT", type: "RESULT",
            fragments: { create: {
              title: result.title, files: result.files, sandboxId: result.sandboxId,
              sandboxUrl: result.sandboxUrl, sandboxExpiresAt: new Date(result.sandboxExpiresAt),
              snapshotComplete: result.snapshotComplete, pausedAt,
            } },
          },
          include: { fragments: true },
        });
        await tx.generationRun.update({
          where: { id: run.id },
          data: { messageId: message.id, status: "SUCCEEDED", sandboxId: result.sandboxId, finishedAt: new Date() },
        });
        return message;
      });
    },

    async fail(runId: string, error: unknown, queuedOnly = false) {
      const original = await db.generationRun.findUnique({ where: { id: runId } });
      if (!original) return null;
      return transaction(async (tx) => {
        await lockUser(tx, original.userId);
        const run = await tx.generationRun.findUnique({ where: { id: runId } });
        if (!run || ["SUCCEEDED", "FAILED", "CANCELLED"].includes(run.status)) return run;
        if (queuedOnly && run.status !== "QUEUED") return run;
        const failure = classifyGenerationFailure(error);
        const at = new Date();
        const message = await tx.message.create({
          data: { projectId: run.projectId, content: failure.message, role: "ASSISTANT", type: "ERROR" },
        });
        if (failure.refundable && run.creditsCharged > 0 && !run.refundedAt && run.creditWindowExpiresAt) {
          // Match the charged billing window. A delayed failure must never
          // grant credits against somebody's later window.
          await tx.usage.updateMany({
            where: { key: generationUsageKey(run.userId), expire: run.creditWindowExpiresAt, points: { gte: run.creditsCharged } },
            data: { points: { decrement: run.creditsCharged } },
          });
        }
        return tx.generationRun.update({
          where: { id: runId },
          data: {
            status: failure.code === "CANCELLED" ? "CANCELLED" : "FAILED",
            errorCode: failure.code, errorMessage: failure.message, messageId: message.id, finishedAt: at,
            refundedAt: failure.refundable && run.creditsCharged > 0 ? at : null,
          },
        });
      });
    },
  };
}
