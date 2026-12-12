// @vitest-environment jsdom
import type { Fragment } from "@prisma/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  configured: false, liveUrl: null as string | null, hasHostingProject: false,
  status: null as string | null, publish: vi.fn(), unpublish: vi.fn(),
}));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({ publishing: {
    status: { queryOptions: () => ({}) },
    publish: { mutationOptions: () => ({ kind: "publish" }) },
    unpublish: { mutationOptions: () => ({ kind: "unpublish" }) },
  } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ isPending: false, refetch: vi.fn(), data: {
    configured: mocks.configured, liveUrl: mocks.liveUrl, liveFragmentId: "old",
    hasHostingProject: mocks.hasHostingProject,
    latest: mocks.status ? { id: "run", requestId: "request", status: mocks.status, fragmentId: "version" } : null,
  } }),
  useMutation: (options: { kind: string }) => ({
    mutate: options.kind === "publish" ? mocks.publish : mocks.unpublish, isPending: false,
  }),
}));
import { PublishMenu } from "../publish-menu";
describe("real publishing controls", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.configured = false; mocks.liveUrl = null; mocks.hasHostingProject = false; mocks.status = null;
  });
  function open() {
    const view = render(<PublishMenu projectId="project" fragment={{ id: "version", title: "Selected website", snapshotComplete: true } as Fragment} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    return view;
  }
  it("never fabricates a site or usable URL before hosting is connected", () => {
    const view = open();
    const dialog = screen.getByRole("dialog", { name: "Publish website" });
    expect(view.container).not.toContainElement(dialog);
    expect(screen.getByText("Vercel connection required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hosting setup required" })).toBeDisabled();
    expect(screen.queryByRole("link")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("publishes the selected version only after explicit public-access consent", () => {
    mocks.configured = true;
    open();
    expect(screen.getByRole("button", { name: "Publish website" })).toBeDisabled();
    expect(mocks.publish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /website.*public/i }));
    fireEvent.click(screen.getByRole("button", { name: "Publish website" }));
    expect(mocks.publish).toHaveBeenCalledWith({
      projectId: "project", fragmentId: "version", allowPublicAccess: true, requestId: expect.any(String),
    });
  });
  it("shows only the confirmed persistent URL and supports a selected-version update", () => {
    mocks.configured = true; mocks.liveUrl = "https://actual.vercel.app"; mocks.hasHostingProject = true;
    open();
    expect(screen.getByRole("link", { name: "Open published website" })).toHaveAttribute("href", mocks.liveUrl);
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish update" })).toBeDisabled();
    expect(mocks.unpublish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /take.*offline/i }));
    fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
    expect(mocks.unpublish).toHaveBeenCalledWith({
      projectId: "project", confirmUnpublish: true, requestId: expect.any(String),
    });
  });
  it("does not offer another write while Vercel is building or a write is uncertain", () => {
    mocks.configured = true; mocks.status = "BUILDING";
    open();
    expect(screen.getByRole("status")).toHaveTextContent("Building website");
    expect(screen.getByRole("button", { name: "Publishing…" })).toBeDisabled();
    expect(screen.queryByText("Published")).toBeNull();
  });
});
