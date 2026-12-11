import type { GenerationRun, Prisma, PrismaClient } from "@prisma/client";

export interface CreateGenerationRunInput {
  projectId: string;
  userId: string;
  baseFragmentId?: string | null;
  mode?: "TOOL" | "DIRECT";
  creditsCharged?: number;
}

export interface RunFailure {
  errorCode: string;
  errorMessage: string;
}

/**
 * Repository for the generation run ledger. It is deliberately independent of
 * the global Prisma client so integration tests can point it at a disposable
 * database.
 */
export function createRunsRepository(db: PrismaClient) {
  return {
    create(input: CreateGenerationRunInput): Promise<GenerationRun> {
      return db.generationRun.create({
        data: {
          projectId: input.projectId,
          userId: input.userId,
          baseFragmentId: input.baseFragmentId ?? null,
          mode: input.mode ?? "TOOL",
          creditsCharged: input.creditsCharged ?? 1,
        },
      });
    },

    get(id: string): Promise<GenerationRun | null> {
      return db.generationRun.findUnique({ where: { id } });
    },

    async markRunning(id: string): Promise<boolean> {
      const result = await db.generationRun.updateMany({
        where: { id, status: "QUEUED" },
        data: { status: "RUNNING", startedAt: new Date() },
      });

      return result.count === 1;
    },

    async attachSandbox(id: string, sandboxId: string): Promise<void> {
      await db.generationRun.updateMany({
        where: { id },
        data: { sandboxId },
      });
    },

    async markSucceeded(
      id: string,
      data: { sandboxId?: string | null } = {},
    ): Promise<void> {
      await db.generationRun.updateMany({
        where: { id, status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "SUCCEEDED",
          finishedAt: new Date(),
          ...(data.sandboxId !== undefined ? { sandboxId: data.sandboxId } : {}),
        },
      });
    },

    async markFailed(id: string, failure: RunFailure): Promise<void> {
      await db.generationRun.updateMany({
        where: { id, status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "FAILED",
          finishedAt: new Date(),
          errorCode: failure.errorCode,
          errorMessage: failure.errorMessage,
        },
      });
    },

    /**
     * Atomically claims the right to refund a run. Returns true only for the
     * caller that won the claim, which is what makes refunds idempotent across
     * Inngest retries.
     */
    async claimRefund(id: string, at: Date = new Date()): Promise<boolean> {
      const result = await db.generationRun.updateMany({
        where: { id, refundedAt: null },
        data: { refundedAt: at },
      });

      return result.count === 1;
    },
  };
}

export type RunsRepository = ReturnType<typeof createRunsRepository>;

export type GenerationRunWithRelations = Prisma.GenerationRunGetPayload<{
  include: { baseFragment: true };
}>;
