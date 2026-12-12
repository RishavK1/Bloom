import { inngest } from "@/inngest/client";
import { GEMINI_FAST_MODELS, PERPLEXITY_FAST_MODELS } from "@/lib/ai-models";
import { prisma } from "@/lib/db";
import { releaseProjectPreviews } from "@/lib/previews";
import { runAgentWithFallback } from "@/lib/ai-provider";
import {  createTRPCRouter, protectedProcedure } from "@/trpc/init";
import z from "zod";
import { TRPCError } from "@trpc/server";
import { createGenerationService } from "@/lib/generations";
import { dispatchGeneration } from "@/lib/generation-dispatch";
import { lockPublishingProject } from "@/lib/publishing";
import { ACTIVE_PUBLISH_STATUSES } from "@/lib/publish-policy";
import { GENERATION_FREE_POINTS, GENERATION_PRO_POINTS, GenerationRequestError } from "@/lib/generation-policy";
import { createAgent } from "@inngest/agent-kit";

const PROJECT_NAME_STOP_WORDS = new Set([
    "a",
    "an",
    "app",
    "application",
    "build",
    "create",
    "for",
    "make",
    "simple",
    "site",
    "the",
    "using",
    "web",
    "website",
    "with",
]);

function deriveProjectNameFromPrompt(userPrompt: string) {
    const tokens = userPrompt
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/[\s-]+/)
        .filter(Boolean)
        .filter((token) => !PROJECT_NAME_STOP_WORDS.has(token))
        .slice(0, 3);

    if (tokens.length === 0) {
        return "untitled-app";
    }

    const slug = tokens.join("-");
    if (tokens.length === 1 && !/(app|blog|dashboard|manager|platform|portfolio|site|store|tool|tracker|website)$/.test(slug)) {
        return `${slug}-app`;
    }

    return slug;
}

async function generateProjectName(userPrompt: string): Promise<string> {
    const promptBasedName = deriveProjectNameFromPrompt(userPrompt);

    try {
        const result = await runAgentWithFallback({
            input: userPrompt,
            perplexityModels: PERPLEXITY_FAST_MODELS,
            geminiModels: GEMINI_FAST_MODELS,
            buildAgent: (model) => createAgent({
                name: "project-name-generator",
                description: "Generates smart project names based on user prompts",
                system: `You are a project name generator. Generate a short, descriptive project name based on what the user wants to build.

Rules:
- Max 3 words, preferably 2
- Use kebab-case (e.g., "calculator-app", "todo-list", "weather-dashboard")
- Be specific and descriptive
- No generic names like "my-app" or "new-project"
- Return ONLY the name, nothing else
- No quotes or punctuation

Examples:
User: "build a calculator" → "calculator-app"
User: "create a todo list with categories" → "todo-manager"
User: "weather app that shows forecast" → "weather-dashboard"
User: "Netflix clone" → "netflix-clone"`,
                model,
            }),
        });
        
        // Extract text from the output
        let projectName = promptBasedName;
        if (result.output && result.output.length > 0) {
            const firstOutput = result.output[0];
            if (firstOutput.type === "text") {
                if (typeof firstOutput.content === "string") {
                    projectName = firstOutput.content.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
                } else if (Array.isArray(firstOutput.content)) {
                    const text = firstOutput.content.map(c => typeof c === "string" ? c : "").join("");
                    projectName = text.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
                }
            }
        }

        if (!projectName || projectName.replace(/-/g, "").length < 3) {
            return promptBasedName;
        }

        return projectName.replace(/-+/g, "-").replace(/^-|-$/g, "");
    } catch (error) {
        console.error("Project name generation error:", error);
        return promptBasedName;
    }
}

export const projectsRouter = createTRPCRouter({
getOne : protectedProcedure
    .input(
        z.object({
            id: z.string().min(1, "Id is required"),
        })
    )
    .query(async ({input, ctx})=>{
        const existingProject = await prisma.project.findUnique({
            where:{
                id: input.id,
                userId : ctx.auth.userId,
            }
            
        })
        if(!existingProject){
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Project not found",
            })
        }
        return existingProject;
    }),
    getMany : protectedProcedure
    .input(
        z.object({
            cursor: z.string().nullish(),
            limit: z.number().min(1).max(50).default(9),
        }).optional()
    )
    .query(async ({ctx, input})=>{
        const limit = input?.limit ?? 9;
        const projects = await prisma.project.findMany({
            where:{
                userId : ctx.auth.userId,
            },
            orderBy:{
                updatedAt:"desc"
            },
            take: limit + 1,
            ...(input?.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        })

        let nextCursor: string | undefined;
        if (projects.length > limit) {
            const nextItem = projects.pop();
            nextCursor = nextItem?.id;
        }

        return {
            items: projects,
            nextCursor,
        };
    }),
    create: protectedProcedure
        .input(
            z.object({
                value: z.string()
                .min(1, "Value is required")
                .max(10000, "Value is too long"),
                requestId: z.string().uuid().optional(),

            })
        )
        .mutation(async ({ input, ctx }) => {

            try {
                const requestId = input.requestId ?? crypto.randomUUID();
                const existingRun = await prisma.generationRun.findUnique({
                    where: { userId_requestId: { userId: ctx.auth.userId, requestId } },
                    select: { id: true },
                });
                const projectName = existingRun ? undefined : await generateProjectName(input.value);
                const submission = await createGenerationService(prisma).submit({
                    value: input.value, requestId,
                    userId: ctx.auth.userId, projectName,
                    limit: ctx.auth.has({ plan: "pro" }) ? GENERATION_PRO_POINTS : GENERATION_FREE_POINTS,
                });
                await dispatchGeneration(submission.run, (event) => inngest.send(event));
                return submission.project;
            } catch (error) {
                if (error instanceof GenerationRequestError) {
                    throw new TRPCError({ code: error.code, message: error.message });
                }
                throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "Your request could not be confirmed. Retry the same request; it will not charge twice.",
                });
            }
        }),
    delete: protectedProcedure
        .input(
            z.object({
                id: z.string().min(1, "Id is required"),
            })
        )
        .mutation(async ({ input, ctx }) => {
            const existingProject = await prisma.project.findUnique({
                where: {
                    id: input.id,
                    userId: ctx.auth.userId,
                }
            });

            if (!existingProject) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            // Cascading the delete removes the fragment rows that hold the
            // sandbox ids, so the sandboxes have to be released first.
            await releaseProjectPreviews({ projectId: input.id });

            await prisma.$transaction(async tx => {
                await lockPublishingProject(tx, input.id);
                const site = await tx.publishedSite.findUnique({ where: { projectId: input.id } });
                if (site?.providerProjectId || (site && await tx.publishRun.findFirst({
                    where: { siteId: site.id, status: { in: ACTIVE_PUBLISH_STATUSES } }, select: { id: true },
                }))) {
                    throw new TRPCError({ code: "CONFLICT", message: "Unpublish the website and finish any hosting operation before deleting this project." });
                }
                await tx.project.delete({ where: { id: input.id, userId: ctx.auth.userId } });
            });

            return { success: true };
        }),
    rename: protectedProcedure
        .input(
            z.object({
                id: z.string().min(1, "Id is required"),
                name: z.string().min(1, "Name is required").max(100, "Name is too long"),
            })
        )
        .mutation(async ({ input, ctx }) => {
            const existingProject = await prisma.project.findUnique({
                where: {
                    id: input.id,
                    userId: ctx.auth.userId,
                }
            });

            if (!existingProject) {
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Project not found",
                });
            }

            const updatedProject = await prisma.project.update({
                where: {
                    id: input.id,
                },
                data: {
                    name: input.name,
                }
            });

            return updatedProject;
        })
})
