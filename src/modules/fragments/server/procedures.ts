import { TRPCError } from "@trpc/server";
import z from "zod";

import { ensurePreview } from "@/lib/previews";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

export const fragmentsRouter = createTRPCRouter({
    /**
     * Wakes the preview for a fragment: resumes a paused sandbox, or rebuilds
     * one from the fragment's files when the sandbox is gone.
     */
    ensurePreview: protectedProcedure
        .input(
            z.object({
                fragmentId: z.string().min(1, "Fragment is required"),
            })
        )
        .mutation(async ({ input, ctx }) => {
            const state = await ensurePreview({
                fragmentId: input.fragmentId,
                userId: ctx.auth.userId,
            });

            if (!state) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Fragment not found",
                });
            }

            return state;
        }),
});
