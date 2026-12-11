import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  markRunning: vi.fn(), get: vi.fn(), find: vi.fn(), workflow: vi.fn(),
  succeed: vi.fn(), fail: vi.fn(), pause: vi.fn(), kill: vi.fn(), settle: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { generationRun: { findUniqueOrThrow: mocks.find } } }));
vi.mock("@/lib/runs", () => ({ createRunsRepository: () => ({ markRunning: mocks.markRunning, get: mocks.get }) }));
vi.mock("@/lib/generations", () => ({ createGenerationService: () => ({ claim: mocks.markRunning, succeed: mocks.succeed, fail: mocks.fail }) }));
vi.mock("@/lib/adapters/e2b-sandbox", () => ({ e2bSandboxPort: { pause: mocks.pause, kill: mocks.kill } }));
vi.mock("@/lib/previews", () => ({ settleGenerationPreviews: mocks.settle }));
vi.mock("../run-code-agent", () => ({ runCodeAgentWorkflow: mocks.workflow }));
import { durableGeneration } from "../durable-generation";
import { GenerationPolicyError } from "@/lib/generation-policy";

// Model the actual JSON boundary; dates and Error instances do not magically
// retain their prototypes between durable steps.
const step = {
  async run<T>(_name: string, action: () => Promise<T>): Promise<unknown> {
    return JSON.parse(JSON.stringify(await action() ?? null));
  },
};
describe("durable generation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.markRunning.mockResolvedValue(true);
    mocks.find.mockResolvedValue({ projectId: "project", prompt: "prompt", baseFragmentId: null });
    mocks.get.mockResolvedValue({ userId: "user", sandboxId: "sandbox", status: "RUNNING" });
    mocks.workflow.mockResolvedValue({ summary: "done", files: { "app/page.tsx": "page" }, sandboxId: "sandbox" });
    mocks.succeed.mockResolvedValue({ fragments: { id: "fragment" } });
    mocks.fail.mockResolvedValue({});
    mocks.pause.mockResolvedValue(undefined);
    mocks.kill.mockResolvedValue(undefined);
    mocks.settle.mockResolvedValue(undefined);
  });
  it("does not regenerate a duplicate delivery", async () => {
    mocks.markRunning.mockResolvedValue(false);
    expect(await durableGeneration("run", step)).toMatchObject({ duplicate: true });
    expect(mocks.workflow).not.toHaveBeenCalled();
    expect(mocks.fail).not.toHaveBeenCalled();
  });
  it("releases the generated sandbox when a terminalized run cannot save it", async () => {
    mocks.succeed.mockResolvedValue(null);
    expect(await durableGeneration("run", step)).toMatchObject({ status: "FAILED" });
    expect(mocks.kill).toHaveBeenCalledWith("sandbox");
    expect(mocks.settle).not.toHaveBeenCalled();
  });
  it("uses persisted context, pauses and saves exactly one result", async () => {
    expect(await durableGeneration("run", step)).toMatchObject({ status: "SUCCEEDED" });
    expect(mocks.workflow).toHaveBeenCalledWith({
      projectId: "project", value: "prompt", fragmentId: null, runId: "run",
    });
    expect(mocks.succeed).toHaveBeenCalledTimes(1);
    expect(mocks.pause).toHaveBeenCalledWith("sandbox");
    expect(mocks.fail).not.toHaveBeenCalled();
  });
  it("terminalizes an infrastructure error and releases the sandbox", async () => {
    mocks.workflow.mockRejectedValue(new Error("provider down"));
    expect(await durableGeneration("run", step)).toMatchObject({ status: "FAILED" });
    expect(mocks.fail).toHaveBeenCalledWith("run", expect.any(Error));
    expect(mocks.kill).toHaveBeenCalledWith("sandbox");
    expect(mocks.succeed).not.toHaveBeenCalled();
  });
  it("preserves non-refundable refusal classification through serialized steps", async () => {
    mocks.workflow.mockRejectedValue(new GenerationPolicyError("SAFETY_REFUSAL"));
    await durableGeneration("run", step);
    expect(mocks.fail).toHaveBeenCalledWith("run", expect.objectContaining({ code: "SAFETY_REFUSAL" }));
  });
});
