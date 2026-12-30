import { inngest } from "@/inngest/client";
import { prisma } from "@/lib/db";
import { createGenerationService } from "@/lib/generations";
import { dispatchGeneration } from "@/lib/generation-dispatch";
import { GENERATION_FREE_POINTS, GENERATION_PRO_POINTS, GenerationRequestError } from "@/lib/generation-policy";
import { protectedProcedure, createTRPCRouter } from "@/trpc/init";
import { TRPCError } from "@trpc/server";
import z from "zod";

export const messagesRouter = createTRPCRouter({

    getMany: protectedProcedure
        .input(
            z.object({

                projectId: z.string().min(1, "Project is required"),
            })
        )
        .query(async ({ input, ctx }) => {
            const messages = await prisma.message.findMany({
                where: {
                    projectId: input.projectId,
                    project: {
                        userId: ctx.auth.userId,
                    },
                },
                include: {
                    fragments: true,
                    run: {
                        select: { id: true, status: true, retryIndex: true, prompt: true },
                    },
                    // A queued/running generation is attached to the USER input message;
                    // the result message (and its `run`) only exists once it finishes.
                    inputRun: {
                        select: { status: true },
                    },
                },
                orderBy: {
                    updatedAt: "asc"
                },

            })
            return messages;
        }),
    create: protectedProcedure
        .input(
            z.object({
                value: z.string()
                    .min(1, "Message is required")
                    .max(10000, "Message is too long"),
                projectId: z.string().min(1, "Project is required"),
                fragmentId: z.string().min(1).optional(),
                requestId: z.string().uuid().optional(),
                retryOfRunId: z.string().uuid().optional(),
            })
        )
        .mutation(async ({ input, ctx }) => {

            try {
                const submission = await createGenerationService(prisma).submit({
                    ...input,
                    requestId: input.requestId ?? crypto.randomUUID(),
                    userId: ctx.auth.userId,
                    limit: ctx.auth.has({ plan: "pro" }) ? GENERATION_PRO_POINTS : GENERATION_FREE_POINTS,
                });
                await dispatchGeneration(submission.run, (event) => inngest.send(event));
                return submission.message;
            } catch (error) {
                if (error instanceof GenerationRequestError) {
                    throw new TRPCError({ code: error.code, message: error.message });
                }
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Your request could not be confirmed. Retry the same request; it will not charge twice.",
                });
            }
        })
})
