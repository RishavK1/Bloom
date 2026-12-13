import { prisma } from "@/lib/db";
import { createGenerationService } from "@/lib/generations";
import { dispatchGeneration } from "@/lib/generation-dispatch";
import { e2bSandboxPort } from "@/lib/adapters/e2b-sandbox";
import { inngest } from "./client";
import { GENERATION_RECOVERY_CRON } from "./recovery-schedules";

/**
 * Bounded outbox delivery and terminalization for workers lost to a crash.
 * Runs every 10 minutes: a queued run stays redeliverable for 30 minutes and a
 * running run is only considered stranded after 2 hours, so this cadence still
 * recovers both well inside their windows. Each tick costs two Inngest
 * executions (one run plus one step) on the free quota.
 */
export const generationRecoveryFunction = inngest.createFunction(
  { id: "generation-recovery", retries: 2, concurrency: 1 },
  { cron: GENERATION_RECOVERY_CRON },
  async ({ step }) => {
    const now = Date.now();
    const pending = await step.run("find-stranded-generations", () =>
      prisma.generationRun.findMany({
        where: {
          requestId: { not: null },
          OR: [
            { status: "QUEUED", createdAt: { lt: new Date(now - 60000) } },
            { status: "RUNNING", startedAt: { lt: new Date(now - 2 * 3600000) } },
          ],
        },
        orderBy: { createdAt: "asc" }, take: 100,
      }),
    );
    for (const run of pending) {
      await step.run(`recover-${run.id}`, async () => {
        const current = await prisma.generationRun.findUnique({ where: { id: run.id } });
        if (!current || !["QUEUED", "RUNNING"].includes(current.status)) return;
        if (current.status === "QUEUED" && current.createdAt.getTime() > now - 30 * 60000) {
          await dispatchGeneration(current, (event) => inngest.send(event));
          return;
        }
        const failed = await createGenerationService(prisma).fail(
          current.id, new Error("Generation delivery or worker timed out"), current.status === "QUEUED",
        );
        if (failed?.status === "FAILED" && failed.sandboxId) {
          await e2bSandboxPort.kill(failed.sandboxId).catch((error) =>
            console.error("[generation-recovery] cleanup failed", { runId: run.id, error }),
          );
        }
      });
    }
    return { checked: pending.length };
  },
);
