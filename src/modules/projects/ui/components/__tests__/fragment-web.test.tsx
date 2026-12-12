// @vitest-environment jsdom
import type { Fragment } from "@prisma/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FragmentWeb } from "../fragment-web";

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({ fragments: { ensurePreview: { mutationOptions: () => ({}) } } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock("@/components/hint", () => ({
  Hint: ({ children }: { children: React.ReactNode }) => children,
}));

const fragment = (id = "first") => ({
  id, sandboxUrl: "https://stale.example.test", sandboxId: "sandbox",
  pausedAt: new Date(), sandboxExpiresAt: null,
} as Fragment);
const running = (url: string) => ({ status: "running", sandboxUrl: url });

describe("FragmentWeb lifecycle", () => {
  afterEach(cleanup);
  beforeEach(() => { mocks.mutateAsync.mockReset(); });

  it("renders only the isolated website in standalone mode, with no editor chrome", async () => {
    mocks.mutateAsync.mockResolvedValue(running("https://isolated.example.test"));
    render(<FragmentWeb data={fragment()} projectId="stable" standalone />);
    const frame = await screen.findByTitle("Website preview");
    expect(frame).toHaveAttribute("src", "https://isolated.example.test");
    expect(frame).toHaveAttribute("sandbox", "allow-forms allow-scripts allow-same-origin");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/\/preview\/stable/)).toBeNull();
  });
  it("keeps recovery available on the clean standalone preview", async () => {
    mocks.mutateAsync.mockRejectedValueOnce(new Error("paused"))
      .mockResolvedValueOnce(running("https://recovered.example.test"));
    render(<FragmentWeb data={fragment()} standalone />);
    expect(await screen.findByRole("alert")).not.toHaveTextContent("Code tab");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTitle("Website preview")).toHaveAttribute("src", "https://recovered.example.test");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("hides the paused iframe until the preview has resumed", async () => {
    let resolve!: (value: unknown) => void;
    mocks.mutateAsync.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<FragmentWeb data={fragment()} />);
    expect(screen.queryByTitle("Website preview")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Waking");
    await act(async () => { resolve(running("https://awake.example.test")); });
    expect(screen.getByTitle("Website preview")).toHaveAttribute("src", "https://awake.example.test");
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);
  });
  it("opens and copies a stable project preview page, never the disposable sandbox address", async () => {
    mocks.mutateAsync.mockResolvedValue(running("https://temporary.example.test"));
    const open=vi.spyOn(window,"open").mockImplementation(()=>null);
    const writeText=vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
    render(<FragmentWeb data={fragment()} projectId="project-stable" />);
    await screen.findByTitle("Website preview");
    fireEvent.click(screen.getByRole("button",{name:"Open preview in new tab"}));
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/preview/project-stable`,"_blank","noopener,noreferrer");
    fireEvent.click(screen.getByRole("button",{name:/\/preview\/project-stable/}));
    await waitFor(()=>expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/preview/project-stable`));
    expect(screen.getByTitle("Website preview")).toHaveAttribute("src","https://temporary.example.test");
    open.mockRestore();
  });

  it("ignores a late response for a previously selected fragment", async () => {
    let resolveFirst!: (value: unknown) => void;
    mocks.mutateAsync
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce(running("https://second.example.test"));
    const view = render(<FragmentWeb data={fragment()} />);
    view.rerender(<FragmentWeb data={fragment("second")} />);
    await waitFor(() => expect(screen.getByTitle("Website preview")).toHaveAttribute("src", "https://second.example.test"));
    await act(async () => { resolveFirst(running("https://first.example.test")); });
    expect(screen.getByTitle("Website preview")).toHaveAttribute("src", "https://second.example.test");
  });

  it("shows a truthful error and retries without loading a dead URL", async () => {
    mocks.mutateAsync.mockRejectedValueOnce(new Error("provider unavailable"))
      .mockResolvedValueOnce(running("https://rebuilt.example.test"));
    render(<FragmentWeb data={fragment()} />);
    await screen.findByRole("alert");
    expect(screen.queryByTitle("Website preview")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTitle("Website preview")).toHaveAttribute("src", "https://rebuilt.example.test"));
  });

  it("hides an expired iframe and offers recovery when returning to the tab", async () => {
    mocks.mutateAsync.mockResolvedValue({
      ...running("https://awake.example.test"),
      sandboxExpiresAt: new Date(Date.now() + 3600000),
    });
    render(<FragmentWeb data={fragment()} />);
    await screen.findByTitle("Website preview");
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 7200000);
    try {
      fireEvent.focus(window);
      expect(screen.queryByTitle("Website preview")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent("Preview session expired");
    } finally { now.mockRestore(); }
  });
});
