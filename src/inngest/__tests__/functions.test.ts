import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workflow: vi.fn(), pause: vi.fn(), create: vi.fn(),
  project: vi.fn(), settle: vi.fn(),
}));
vi.mock("../client", () => ({
  inngest: { createFunction: (_options: unknown, _trigger: unknown, handler: unknown) => handler },
}));
vi.mock("../run-code-agent", () => ({ runCodeAgentWorkflow: mocks.workflow }));
vi.mock("@/lib/adapters/e2b-sandbox", () => ({ e2bSandboxPort: { pause: mocks.pause } }));
vi.mock("@/lib/previews", () => ({ settleGenerationPreviews: mocks.settle }));
vi.mock("@/lib/db", () => ({
  prisma: { message: { create: mocks.create }, project: { findUnique: mocks.project } },
}));
import { codeAgentFunction } from "../functions";

type Handler = (input: {
  event: { data: { projectId: string; value: string; fragmentId: string } };
  step: { run: (name: string, action: () => Promise<unknown>) => Promise<unknown> };
}) => Promise<unknown>;
const run = () => (codeAgentFunction as unknown as Handler)({
  event: { data: { projectId: "project", value: "edit", fragmentId: "selected" } },
  step: { run: (_name, action) => action() },
});

describe("generation preview lifecycle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.workflow.mockResolvedValue({
      summary: "done", response: "done", files: { "app/page.tsx": "page" },
      sandboxId: "sandbox", sandboxUrl: "https://preview.test",
      sandboxExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      snapshotComplete: true, title: "Page",
    });
    mocks.pause.mockResolvedValue(undefined);
    mocks.create.mockResolvedValue({ fragments: { id: "fragment" } });
    mocks.project.mockResolvedValue({ userId: "user" });
    mocks.settle.mockResolvedValue(undefined);
  });

  it("pauses before making the fragment visible and persists its paused state", async () => {
    mocks.create.mockImplementation(async (input) => {
      expect(mocks.pause).toHaveBeenCalledWith("sandbox");
      expect(input.data.fragments.create.pausedAt).toBeInstanceOf(Date);
      return { fragments: { id: "fragment" } };
    });
    await run();
    expect(mocks.workflow).toHaveBeenCalledWith({
      projectId: "project", value: "edit", fragmentId: "selected",
    });
    expect(mocks.settle).toHaveBeenCalledWith({ userId: "user", fragmentId: "fragment" });
  });

  it("still saves a working preview if pause fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.pause.mockRejectedValue(new Error("temporary outage"));
      await run();
      expect(mocks.create.mock.calls[0][0].data.fragments.create.pausedAt).toBeNull();
    } finally { log.mockRestore(); }
  });
});
