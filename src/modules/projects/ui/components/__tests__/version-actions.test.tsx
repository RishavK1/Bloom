// @vitest-environment jsdom
import type { Fragment } from "@prisma/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), revoke: vi.fn(), active: false }));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({ fragments: {
    shareStatus: { queryOptions: () => ({}) },
    createShare: { mutationOptions: () => ({ kind: "create" }) },
    revokeShare: { mutationOptions: () => ({ kind: "revoke" }) },
  } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: { active: mocks.active }, isPending: false }),
  useMutation: (options: { kind: string }) => ({ mutate: options.kind === "create" ? mocks.create : mocks.revoke }),
}));
import { VersionActions } from "../version-actions";
describe("version sharing consent", () => {
  afterEach(cleanup);
  beforeEach(() => { vi.resetAllMocks(); mocks.active = false; });
  const fragment = { id: "version", title: "Selected page" } as Fragment;
  it("does not create a public link on open or without source-sharing consent", () => {
    render(<VersionActions fragment={fragment} />);
    fireEvent.click(screen.getByRole("button", { name: "Share source" }));
    const create = screen.getByRole("button", { name: "Create share link" });
    expect(create).toBeDisabled();
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(create);
    expect(mocks.create).toHaveBeenCalledWith({ fragmentId: "version", allowSourceSharing: true });
  });
  it("opens sharing in a floating dialog instead of adding a workspace row", () => {
    const view = render(<VersionActions fragment={fragment} />);
    fireEvent.click(screen.getByRole("button", { name: "Share source" }));
    const dialog = screen.getByRole("dialog", { name: "Share source" });
    expect(dialog).toHaveAttribute("data-slot", "popover-content");
    expect(view.container).not.toContainElement(dialog);
    expect(screen.queryByRole("button", { name: "Export ZIP" })).toBeNull();
    expect(screen.queryByText("Selected page")).toBeNull();
  });
  it("allows revocation without re-authorizing publication", () => {
    mocks.active = true;
    render(<VersionActions fragment={fragment} />);
    fireEvent.click(screen.getByRole("button", { name: "Share source" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    expect(mocks.revoke).toHaveBeenCalledWith({ fragmentId: "version" });
  });
});
