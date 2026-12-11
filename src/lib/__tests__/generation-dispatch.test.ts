import type { GenerationRun } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { dispatchGeneration } from "../generation-dispatch";

describe("generation dispatch", () => {
  const run = { id: "run", projectId: "project", prompt: "build", status: "QUEUED" } as GenerationRun;
  it("uses a stable event id for ambiguous-send retries", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({});
    await expect(dispatchGeneration(run, send)).rejects.toThrow("timeout");
    await dispatchGeneration(run, send);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect(send.mock.calls[0][0]).toMatchObject({ id: "generation-run", data: { runId: "run" } });
  });
  it("does not dispatch a completed or already-running run", async () => {
    const send = vi.fn();
    for (const status of ["RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"] as const) {
      await dispatchGeneration({ ...run, status }, send);
    }
    expect(send).not.toHaveBeenCalled();
  });
});
