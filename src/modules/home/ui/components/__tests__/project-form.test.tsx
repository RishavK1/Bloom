// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  create: vi.fn(), enhance: vi.fn(), push: vi.fn(), openSignIn: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@clerk/nextjs", () => ({ useClerk: () => ({ openSignIn: mocks.openSignIn }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/trpc/client", () => ({
  useTRPC: () => ({
    projects: {
      create: { mutationOptions: (options: object) => ({ mutationFn: mocks.create, ...options }) },
      getMany: { pathKey: () => ["projects"] },
    },
    usage: { status: { queryOptions: () => ({ queryKey: ["usage"] }) } },
    promptEnhancer: { enhance: { mutationOptions: (options: object) => ({ mutationFn: mocks.enhance, ...options }) } },
  }),
}));
import { ProjectForm } from "../project-form";
import { PROJECT_TEMPLATES } from "../../../constants";
import { toast } from "sonner";

describe("homepage creation controls", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ id: "created-project" });
    mocks.enhance.mockResolvedValue({ enhanced: "A clear website prompt" });
  });
  function setup() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><ProjectForm /></QueryClientProvider>);
    return userEvent.setup();
  }
  it("selects a starting idea without submitting or charging, then creates on explicit submit", async () => {
    const user = setup();
    expect(screen.getByRole("button", { name: "Create project" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: PROJECT_TEMPLATES[2].title }));
    expect(screen.getByRole("textbox", { name: "Describe your website" })).toHaveValue(PROJECT_TEMPLATES[2].prompt);
    expect(mocks.create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/projects/created-project"));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      value: PROJECT_TEMPLATES[2].prompt,
      requestId: expect.any(String),
    });
  });
  it("enhances the prompt without creating a project", async () => {
    const user = setup();
    await user.type(screen.getByRole("textbox", { name: "Describe your website" }), "My portfolio");
    await user.click(screen.getByRole("button", { name: "Improve prompt" }));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("A clear website prompt"));
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("opens sign-in instead of showing a raw server error to a signed-out visitor", async () => {
    mocks.create.mockRejectedValue(Object.assign(new Error("Not authenticated"), { data: { code: "UNAUTHORIZED" } }));
    const user = setup();
    await user.type(screen.getByRole("textbox", { name: "Describe your website" }), "A bakery site");
    await user.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(mocks.openSignIn).toHaveBeenCalledOnce());
    expect(toast.error).not.toHaveBeenCalled();
  });
});
