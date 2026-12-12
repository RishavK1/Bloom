// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TreeView } from "../tree-view";
afterEach(cleanup);
describe("file navigation", () => {
  it("selects source files without creating an unrelated page sidebar or rail", () => {
    const select = vi.fn();
    render(<TreeView data={[["app", ["page.tsx", "globals.css"]]]} value="app/page.tsx" onSelect={select} />);
    expect(screen.getByRole("navigation", { name: "Project files" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull();
    expect(screen.getByRole("button", { name: "page.tsx" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "globals.css" }));
    expect(select).toHaveBeenCalledWith("app/globals.css");
    fireEvent.click(screen.getByRole("button", { name: "app" }));
    expect(screen.queryByRole("button", { name: "page.tsx" })).toBeNull();
  });
});
