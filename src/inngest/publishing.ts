import { inngest } from "@/inngest/client";
import { PUBLICATION_RECOVERY_CRON } from "@/inngest/recovery-schedules";
import { prisma } from "@/lib/db";
import { publishRuntime } from "@/lib/publish-runtime";
import { createPublishingService } from "@/lib/publishing";

export const publishWebsiteFunction = inngest.createFunction({
  id: "publish-website", retries: 0,
  concurrency: { limit: 1, key: "event.data.projectId" },
  onFailure: async ({ event }) => {
    const runId = event.data.event.data.runId;
    if (typeof runId !== "string") return;
    const run = await prisma.publishRun.findUnique({ where: { id: runId } });
    if (!run) return;
    const service = createPublishingService(prisma);
    if (run.status === "SUBMITTING" || run.status === "UNPUBLISHING") await service.fail(run.id, "PROVIDER_UNCERTAIN", true);
    else if (run.status === "QUEUED" || run.status === "PREPARING") await service.fail(run.id, "DISPATCH_FAILED");
  },
}, { event: "website/publish" }, async ({ event, step }) => {
  const runId = event.data.runId;
  if (typeof runId !== "string") return;
  await step.run("submit-once", async () => {
    const runtime = publishRuntime();
    if (!runtime) {
      await createPublishingService(prisma).fail(runId, "CONFIGURATION_REQUIRED");
      return;
    }
    await runtime.start(runId);
  });
});

/**
 * Provider status is reconciled even when the owner closes their browser.
 * Publishing itself stays immediate: the request event starts the run, and the
 * status query refreshes an in-flight provider read on demand. This is the
 * background fallback only, so every 5 minutes is enough and costs two Inngest
 * executions per tick instead of 2,880 per day.
 */
export const publicationRecoveryFunction = inngest.createFunction({
  id: "publication-recovery", retries: 0, concurrency: 1,
}, { cron: PUBLICATION_RECOVERY_CRON }, async ({ step }) => {
  await step.run("reconcile-publications", async () => {
    const runtime = publishRuntime();
    if (!runtime) return;
    const service = createPublishingService(prisma);
    const cutoff = new Date(Date.now() - 10 * 60 * 1000);
    const runs = await prisma.publishRun.findMany({
      where: {
        OR: [
          { status: { in: ["BUILDING", "VERIFYING", "UNPUBLISHING"] } },
          { status: "UNKNOWN", action: "UNPUBLISH" },
          { status: { in: ["QUEUED", "PREPARING", "SUBMITTING"] }, updatedAt: { lt: cutoff } },
        ],
      },
      orderBy: { updatedAt: "asc" }, take: 50,
    });
    for (const run of runs) {
      try {
        if (["QUEUED", "PREPARING"].includes(run.status)) await service.fail(run.id, "DISPATCH_FAILED");
        else if (run.status === "SUBMITTING") await service.fail(run.id, "PROVIDER_UNCERTAIN", true);
        else await runtime.refresh(run.id);
      } catch {
        // Keep known provider identities, never replay a write on a read failure.
        // No raw upstream responses, bundle content or credentials in logs.
      }
    }
  });
});
