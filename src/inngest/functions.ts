import { z } from "zod";

import { inngest } from "./client";
import { prisma } from "@/lib/db";
import { settleGenerationPreviews } from "@/lib/previews";
import { e2bSandboxPort } from "@/lib/adapters/e2b-sandbox";
import { runCodeAgentWorkflow } from "./run-code-agent";
import { durableGeneration } from "./durable-generation";
import { createGenerationService } from "@/lib/generations";

export const codeAgentFunction = inngest.createFunction(
  {
    id: "code-agent",
    // Automatic re-generation is not an explicit user retry. Do not rerun a
    // partially completed model call; terminalize and let the user retry.
    retries: 0,
    concurrency: { limit: 1, key: "event.data.projectId" },
    onFailure: async ({ event, error }) => {
      const runId = event.data.event.data.runId;
      if (typeof runId === "string") {
        const failed = await createGenerationService(prisma).fail(runId, error);
        if (failed?.sandboxId && failed.status !== "SUCCEEDED") {
          await e2bSandboxPort.kill(failed.sandboxId).catch((cleanupError) =>
            console.error("[generation] terminal sandbox cleanup failed", { runId, cleanupError }),
          );
        }
      }
    },
  },
  { event: "code.agent/run" },
  async ({ event, step }) => {
    if (typeof event.data.runId === "string") {
      return durableGeneration(event.data.runId, step);
    }
    const workflowInput = z.object({
      projectId: z.string(),
      value: z.string(),
      fragmentId: z.string().optional(),
    }).parse(event.data);

    const workflowResult = await step.run("run-code-agent", async () => {
      return runCodeAgentWorkflow(workflowInput);
    });

    const isError =
      !workflowResult.summary
      || Object.keys(workflowResult.files || {}).length === 0;

    // Pause before publishing the fragment to polling clients. Otherwise an
    // open request can race with this pause and leave a visible iframe asleep.
    const pausedAt = await step.run("pause-completed-preview", async () => {
      if (isError) return null;
      try {
        await e2bSandboxPort.pause(workflowResult.sandboxId);
        return new Date().toISOString();
      } catch (error) {
        console.error("[codeAgentFunction] preview pause failed", error);
        return null;
      }
    });

    await step.run("save-result", async () => {
      if (isError) {
        return await prisma.message.create({
          data: {
            projectId: workflowInput.projectId,
            content: "Something went wrong , please try again.",
            role: "ASSISTANT",
            type: "ERROR",
          }
        })
      }
      const createdMessage = await prisma.message.create({
        data: {
          projectId: workflowInput.projectId,
          content: workflowResult.response,
          role: "ASSISTANT",
          type: "RESULT",
          fragments: {
            create: {
              sandboxUrl: workflowResult.sandboxUrl,
              sandboxId: workflowResult.sandboxId,
              sandboxExpiresAt: new Date(workflowResult.sandboxExpiresAt),
              snapshotComplete: workflowResult.snapshotComplete,
              pausedAt: pausedAt ? new Date(pausedAt) : null,
              title: workflowResult.title,
              files: workflowResult.files,
            }
          }
        },
        include: {
          fragments: true,
        },
      })

      // Preview hygiene must never fail a successful generation, so it is
      // best-effort and isolated from the write above.
      try {
        const project = await prisma.project.findUnique({
          where: { id: workflowInput.projectId },
          select: { userId: true },
        });

        if (project && createdMessage.fragments) {
          await settleGenerationPreviews({
            userId: project.userId,
            fragmentId: createdMessage.fragments.id,
          });
        }
      } catch (error) {
        console.error(
          "[codeAgentFunction] preview lifecycle failed",
          error instanceof Error ? error.message : error,
        );
      }

      return createdMessage;
    })
    return {
      url: workflowResult.sandboxUrl,
      sandboxId: workflowResult.sandboxId,
      title: workflowResult.title,
      files: workflowResult.files,
      summary: workflowResult.summary,
    };
  },
);
