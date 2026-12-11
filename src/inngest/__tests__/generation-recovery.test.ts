import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pending: vi.fn(), current: vi.fn(), fail: vi.fn(), send: vi.fn(), kill: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { generationRun: {
  findMany: mocks.pending, findUnique: mocks.current,
} } }));
vi.mock("@/lib/generations", () => ({ createGenerationService: () => ({ fail: mocks.fail }) }));
vi.mock("@/lib/adapters/e2b-sandbox", () => ({ e2bSandboxPort: { kill: mocks.kill } }));
vi.mock("../client", () => ({ inngest: {
  createFunction: (_config: unknown, _trigger: unknown, handler: unknown) => handler,
  send: mocks.send,
} }));
import { generationRecoveryFunction } from "../generation-recovery";
type Handler = (ctx: { step: { run<T>(name: string, fn: () => Promise<T>): Promise<T> } }) => Promise<unknown>;
const execute = () => (generationRecoveryFunction as unknown as Handler)({
  step: { run: (_name, fn) => fn() },
});
describe("generation recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.pending.mockResolvedValue([{ id: "run" }]);
    mocks.send.mockResolvedValue({});
    mocks.kill.mockResolvedValue(undefined);
  });
  it("redelivers a queued run using the same event id without charging", async () => {
    mocks.current.mockResolvedValue({
      id: "run", projectId: "project", prompt: "prompt", status: "QUEUED",
      createdAt: new Date(Date.now() - 120000),
    });
    await execute();
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ id: "generation-run" }));
    expect(mocks.fail).not.toHaveBeenCalled();
  });
  it("does not change runs that completed after the scan", async () => {
    mocks.current.mockResolvedValue({ status: "SUCCEEDED" });
    await execute();
    expect(mocks.fail).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("terminalizes a stranded queued run without racing a running worker", async () => {
    mocks.current.mockResolvedValue({ id: "run", status: "QUEUED", createdAt: new Date(0) });
    mocks.fail.mockResolvedValue({ status: "FAILED", sandboxId: "sandbox" });
    await execute();
    expect(mocks.fail).toHaveBeenCalledWith("run", expect.any(Error), true);
    expect(mocks.kill).toHaveBeenCalledWith("sandbox");
  });
});
