import { prisma } from "@/lib/db";
import { createGenerationService } from "@/lib/generations";
import { e2bSandboxPort } from "@/lib/adapters/e2b-sandbox";
import { settleGenerationPreviews } from "@/lib/previews";
import { createRunsRepository } from "@/lib/runs";
import { runCodeAgentWorkflow } from "./run-code-agent";
import { GenerationPolicyError, classifyGenerationFailure } from "@/lib/generation-policy";

type Step = {
  // Inngest serializes step outputs; keeping the generic boundary here lets
  // the handler use the same durable stages in tests and production.
  run<T>(name: string, fn: () => Promise<T>): Promise<unknown>;
};

export async function durableGeneration(runId: string, step: Step) {
  const service = createGenerationService(prisma);
  const runs = createRunsRepository(prisma);
  const claimed = await step.run("claim-generation", async () => {
    if (!await service.claim(runId)) return false;
    return true;
  });
  if (!claimed) return { runId, duplicate: true };

  try {
    const result = await step.run("generate-version", async () => {
      const run = await prisma.generationRun.findUniqueOrThrow({ where: { id: runId } });
      try {
        const result = await runCodeAgentWorkflow({
          projectId: run.projectId, value: run.prompt,
          // Null must mean no base, not "whatever happens to be latest now".
          fragmentId: run.baseFragmentId,
          runId,
        });
        return { result };
      } catch (error) {
        // Persist the classification through Inngest's JSON serialization
        // instead of relying on custom properties surviving a StepError.
        return { failure: classifyGenerationFailure(error) };
      }
    }) as { result?: Awaited<ReturnType<typeof runCodeAgentWorkflow>>; failure?: ReturnType<typeof classifyGenerationFailure> };
    if (result.failure) {
      const code = result.failure.code;
      if (code === "INVALID_PROMPT" || code === "SAFETY_REFUSAL" || code === "CANCELLED") {
        throw new GenerationPolicyError(code);
      }
      throw new Error("Generation infrastructure failed");
    }
    const generated = result.result!;
    if (!generated.summary || !Object.keys(generated.files).length) {
      throw new Error("Generation produced no usable result");
    }
    const pausedAt = await step.run("pause-generated-version", async () => {
      try {
        await e2bSandboxPort.pause(generated.sandboxId);
        return new Date().toISOString();
      } catch (error) {
        console.error("[generation] pause failed", { runId, error });
        return null;
      }
    }) as string | null;
    const saved = await step.run("commit-generation-result", () =>
      service.succeed(runId, generated, pausedAt ? new Date(pausedAt) : null),
    ) as { fragments?: { id: string } | null } | null;
    if (!saved?.fragments) {
      await step.run("release-uncommitted-version", async () => {
        await e2bSandboxPort.kill(generated.sandboxId);
      });
      return { runId, status: "FAILED" };
    }
    await step.run("settle-generation-previews", async () => {
      try {
        const run = await runs.get(runId);
        if (run && saved?.fragments) {
          await settleGenerationPreviews({ userId: run.userId, fragmentId: saved.fragments.id });
        }
      } catch (error) {
        console.error("[generation] preview cleanup failed", { runId, error });
      }
    });
    return { runId, status: "SUCCEEDED" };
  } catch (error) {
    // The transaction saves the terminal error and refund together; replaying
    // it is harmless. Cleanup only occurs after terminalization.
    await step.run("fail-and-refund-generation", () => service.fail(runId, error));
    await step.run("release-failed-generation", async () => {
      const run = await runs.get(runId);
      if (run?.sandboxId && run.status !== "SUCCEEDED") {
        await e2bSandboxPort.kill(run.sandboxId).catch((cleanupError) =>
          console.error("[generation] sandbox cleanup failed", { runId, cleanupError }),
        );
      }
    });
    return { runId, status: "FAILED" };
  }
}
