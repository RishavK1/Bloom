import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";
import { prisma } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { createPublishingService } from "@/lib/publishing";
import { PublishError, publishingConfig } from "@/lib/publish-policy";
import { publishRuntime } from "@/lib/publish-runtime";

const service = () => createPublishingService(prisma);
const handle = (error: unknown): never => {
  if (error instanceof PublishError) throw new TRPCError({ code: error.code, message: error.message });
  if (error instanceof TRPCError) throw error;
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The hosting request could not be completed." });
};
async function dispatch(run: { id: string; status: string }, projectId: string) {
  if (run.status !== "QUEUED") return { id: run.id };
  try {
    await inngest.send({ id: `website-publish-${run.id}`, name: "website/publish", data: { runId: run.id, projectId } });
  } catch {
    // Inngest acceptance may be uncertain. Keep QUEUED: its stable event id
    // and worker claim prevent a duplicate provider submission on a re-delivery.
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Publishing is queued but dispatch could not be confirmed. Refresh its status." });
  }
  return { id: run.id };
}
export const publishingRouter = createTRPCRouter({
  status: protectedProcedure.input(z.object({ projectId: z.string().min(1) })).query(async ({ input, ctx }) => {
    const status = await service().status(input.projectId, ctx.auth.userId);
    if (!status) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
    if (status.latest && ["BUILDING", "VERIFYING", "UNPUBLISHING", "UNKNOWN"].includes(status.latest.status)) {
      try { await publishRuntime()?.refresh(status.latest.id); } catch { /* Read failures do not replay writes or fabricate terminal state. */ }
    }
    return { ...(await service().status(input.projectId, ctx.auth.userId))!, configured: publishingConfig().configured };
  }),
  publish: protectedProcedure.input(z.object({
    projectId: z.string().min(1), fragmentId: z.string().min(1), requestId: z.string().uuid(), allowPublicAccess: z.literal(true),
  })).mutation(async ({ input, ctx }) => {
    try {
      if (!publishingConfig().configured) throw new PublishError("PRECONDITION_FAILED", "Website hosting has not been configured yet.");
      const run = await service().request({ ...input, userId: ctx.auth.userId });
      return await dispatch(run, input.projectId);
    } catch (error) { return handle(error); }
  }),
  unpublish: protectedProcedure.input(z.object({
    projectId: z.string().min(1), requestId: z.string().uuid(), confirmUnpublish: z.literal(true),
  })).mutation(async ({ input, ctx }) => {
    try {
      if (!publishingConfig().configured) throw new PublishError("PRECONDITION_FAILED", "Website hosting has not been configured yet.");
      const run = await service().request({ ...input, userId: ctx.auth.userId, unpublish: true });
      return await dispatch(run, input.projectId);
    } catch (error) { return handle(error); }
  }),
});
