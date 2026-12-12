// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Fragment } from "@prisma/client";
import { MessageCard } from "../message-card";
vi.mock("next/image", () => ({ default: () => null }));
afterEach(cleanup);
const props = {
  content: "Updated the theme.", role: "ASSISTANT" as const, type: "RESULT" as const,
  createdAt: new Date("2026-12-12T09:00:00Z"),
  fragments: { id: "version-1", title: "Board theme" } as Fragment,
  onFragmentClick: vi.fn(), onQuickAction: vi.fn(),
};
describe("conversation versions", () => {
  it("shows quick actions only on the selected version", () => {
    const view = render(<MessageCard {...props} isActiveFragment={false} />);
    expect(screen.queryByRole("group", { name: "Suggested edits" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Board theme\s*View version/ }));
    expect(props.onFragmentClick).toHaveBeenCalledWith(props.fragments);
    view.rerender(<MessageCard {...props} isActiveFragment />);
    expect(screen.getByRole("button", { name: /Board theme\s*Selected version/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Suggested edits" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Improve design" }));
    expect(props.onQuickAction).toHaveBeenCalledWith(expect.stringContaining("Board theme"));
  });
});
