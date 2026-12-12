// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceLayout } from "../workspace-layout";

function matchMedia(matches: boolean) {
  return vi.fn().mockReturnValue({
    matches, media: "(min-width: 768px)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
}
describe("whole workspace structure", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { vi.stubGlobal("matchMedia", matchMedia(true)); });
  const content = {
    projectMenu: <span>Project name</span>,
    actions: <button>Share</button>,
    chat: <textarea aria-label="Message composer" />,
    preview: <div>Website canvas</div>,
    code: <div>Code explorer</div>,
  };
  it("renders one toolbar and one conversation/composer", () => {
    render(<WorkspaceLayout {...content} />);
    expect(screen.getAllByLabelText("Project toolbar")).toHaveLength(1);
    expect(screen.getAllByLabelText("Message composer")).toHaveLength(1);
    expect(screen.getAllByLabelText("Project conversation")).toHaveLength(1);
    expect(screen.getByTestId("project-workspace")).toHaveClass("h-dvh", "overflow-hidden");
  });
  it("switches the desktop canvas without removing the chat or duplicating it", () => {
    render(<WorkspaceLayout {...content} />);
    expect(screen.getByText("Website canvas")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Code" })[0]);
    expect(screen.getByText("Code explorer")).toBeInTheDocument();
    expect(screen.queryByText("Website canvas")).toBeNull();
    expect(screen.getAllByLabelText("Message composer")).toHaveLength(1);
  });
  it("keeps canvas controls inside the resizable canvas pane, not a fixed-width global header", () => {
    render(<WorkspaceLayout {...content} />);
    const pane = screen.getByTestId("workspace-canvas").parentElement!;
    expect(pane).toContainElement(screen.getByLabelText("Canvas toolbar"));
    expect(screen.getByLabelText("Canvas toolbar")).toContainElement(screen.getByRole("group", { name: "Canvas view" }));
    expect(screen.getAllByText("Share")).toHaveLength(1);
    expect(screen.getByLabelText("Project toolbar")).not.toContainElement(screen.getByRole("group", { name: "Canvas view" }));
  });
  it("does not mount a sleeping preview on mobile until the user opens it", () => {
    vi.stubGlobal("matchMedia", matchMedia(false));
    render(<WorkspaceLayout {...content} />);
    expect(screen.queryByText("Website canvas")).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Workspace view" });
    fireEvent.click(nav.querySelectorAll("button")[1]);
    expect(screen.getByText("Website canvas")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Message composer")).toHaveLength(1);
  });
});
