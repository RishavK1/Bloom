// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../project-form", () => ({ ProjectForm: () => <textarea aria-label="Describe your website" /> }));
vi.mock("../projects-list", () => ({ ProjectsList: () => <section aria-label="Your projects" /> }));
import Page from "@/app/(home)/page";

describe("homepage workspace continuity", () => {
  afterEach(cleanup);
  it("keeps creation as the main action with one heading and existing projects", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("What do you want to build?");
    expect(screen.getByRole("textbox", { name: "Describe your website" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Your projects" })).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
