// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: { firstName: "Sample" } as { firstName: string } | null,
  error: false, refetch: vi.fn(), options: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: mocks.user }) }));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({ projects: { getMany: { infiniteQueryOptions: mocks.options } } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useInfiniteQuery: () => ({
    data: { pages: [{ items: [] }] }, isLoading: false, isError: mocks.error,
    refetch: mocks.refetch, hasNextPage: false, isFetchingNextPage: false,
  }),
}));
vi.mock("../project-card", () => ({ ProjectCard: () => null }));
import { ProjectsList } from "../projects-list";
describe("homepage projects data states", () => {
  afterEach(cleanup);
  beforeEach(() => { vi.clearAllMocks(); mocks.error = false; mocks.user = { firstName: "Sample" }; });
  it("shows an empty invitation only after a successful empty response", () => {
    render(<ProjectsList />);
    expect(screen.getByText("Your first project starts with a prompt above.")).toBeInTheDocument();
  });
  it("shows a retry instead of pretending a failed request has no projects", () => {
    mocks.error = true;
    render(<ProjectsList />);
    expect(screen.getByRole("alert")).toHaveTextContent("Projects could not be loaded.");
    expect(screen.queryByText("Your first project starts with a prompt above.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it("does not query private projects for signed-out visitors", () => {
    mocks.user = null;
    const view = render(<ProjectsList />);
    expect(view.container).toBeEmptyDOMElement();
    expect(mocks.options).toHaveBeenCalledWith({ limit: 9 }, expect.objectContaining({ enabled: false }));
  });
});
