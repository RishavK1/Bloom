import type { GenerationRun } from "@prisma/client";

/**
 * A failed send may have been accepted upstream. Keep the paid QUEUED row and
 * reuse both requestId and event id on resend. Never refund an ambiguous send
 * while a worker might still be consuming the run.
 */
export async function dispatchGeneration(
  run: GenerationRun,
  send: (event: { id: string; name: "code.agent/run"; data: { runId: string; projectId: string; value: string } }) => Promise<unknown>,
): Promise<void> {
  if (run.status !== "QUEUED") return;
  await send({
    id: `generation-${run.id}`, name: "code.agent/run",
    data: { runId: run.id, projectId: run.projectId, value: run.prompt },
  });
}
