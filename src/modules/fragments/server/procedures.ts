import { TRPCError } from "@trpc/server";
import z from "zod";

import { ensurePreview } from "@/lib/previews";
import { prisma } from "@/lib/db";
import { createSharesService } from "@/lib/shares";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";
import { latestProjectPreview } from "@/lib/project-preview";

export const fragmentsRouter = createTRPCRouter({
    latestPreview: protectedProcedure.input(z.object({projectId:z.string().min(1)}))
        .query(async ({input,ctx})=>{
            const result=await latestProjectPreview(prisma,input.projectId,ctx.auth.userId);
            if(!result)throw new TRPCError({code:"NOT_FOUND",message:"Project not found"});
            return result;
        }),
    shareStatus: protectedProcedure
        .input(z.object({ fragmentId: z.string().min(1) }))
        .query(async ({ input, ctx }) => {
            const status = await createSharesService(prisma).status(input.fragmentId, ctx.auth.userId);
            if (!status) throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
            return status;
        }),
    createShare: protectedProcedure
        .input(z.object({ fragmentId: z.string().min(1), allowSourceSharing: z.literal(true) }))
        .mutation(async ({ input, ctx }) => {
            const link = await createSharesService(prisma).create(input.fragmentId, ctx.auth.userId);
            if (!link) throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
            return link;
        }),
    revokeShare: protectedProcedure
        .input(z.object({ fragmentId: z.string().min(1) }))
        .mutation(async ({ input, ctx }) => {
            if (!await createSharesService(prisma).revoke(input.fragmentId, ctx.auth.userId)) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Version not found" });
            }
            return { revoked: true };
        }),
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
