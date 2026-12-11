// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ mutate: vi.fn(), pending: false, invalidate: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: mocks.mutate, isPending: mocks.pending }),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({
    messages: { create: { mutationOptions: () => ({}) } },
  }),
}));
import { RetryGeneration } from "../retry-generation";
describe("RetryGeneration", () => {
  afterEach(cleanup);
  beforeEach(() => { mocks.pending = false; mocks.mutate.mockReset(); });
  const run = { id: "run", status: "FAILED", retryIndex: 0, prompt: "prompt" };
  it("shows the approved free/charged retry prices", () => {
    const view = render(<RetryGeneration run={run} projectId="project" />);
    expect(screen.getByRole("button")).toHaveTextContent("Retry free");
    view.rerender(<RetryGeneration run={{ ...run, retryIndex: 1 }} projectId="project" />);
    expect(screen.getByRole("button")).toHaveTextContent("Retry free");
    view.rerender(<RetryGeneration run={{ ...run, retryIndex: 2 }} projectId="project" />);
    expect(screen.getByRole("button")).toHaveTextContent("Retry (1 credit)");
  });
  it("uses the same request id when retrying an unconfirmed send", () => {
    render(<RetryGeneration run={run} projectId="project" />);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button"));
    expect(mocks.mutate.mock.calls[0]).toEqual(mocks.mutate.mock.calls[1]);
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ retryOfRunId: "run", value: "prompt", projectId: "project" });
  });
  it("prevents repeated clicks while submitting", () => {
    mocks.pending = true;
    render(<RetryGeneration run={run} projectId="project" />);
    expect(screen.getByRole("button")).toBeDisabled();
  });
});
