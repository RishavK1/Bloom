import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const files = {
    write: vi.fn(),
    remove: vi.fn(),
    read: vi.fn(),
    list: vi.fn(),
  };
  const commands = {
    run: vi.fn(),
  };
  const sandbox = {
    sandboxId: "sbx_123",
    files,
    commands,
    getHost: vi.fn(() => "3000-sbx.e2b.dev"),
    isRunning: vi.fn(async () => true),
    setTimeout: vi.fn(async () => undefined),
  };

  return {
    NotFoundError: class extends Error {},
    sandbox,
    files,
    commands,
    Sandbox: {
      create: vi.fn(async () => sandbox),
      connect: vi.fn(async () => sandbox),
      kill: vi.fn(async () => true),
      betaPause: vi.fn(async () => true),
    },
  };
});

vi.mock("e2b", () => ({
  NotFoundError: mocks.NotFoundError,
  FileType: { FILE: "file", DIR: "dir" },
  Sandbox: mocks.Sandbox,
}));

import { e2bSandboxPort } from "../e2b-sandbox";
import { SandboxNotFoundError } from "@/lib/ports/sandbox";

describe("e2bSandboxPort", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a sandbox with the default one hour timeout", async () => {
    const handle = await e2bSandboxPort.create("bloom-template");

    expect(mocks.Sandbox.create).toHaveBeenCalledWith("bloom-template", {
      timeoutMs: 60 * 60 * 1000,
    });
    expect(handle.id).toBe("sbx_123");
    expect(handle.getUrl(3000)).toBe("https://3000-sbx.e2b.dev");
  });

  it("passes an explicit timeout to create", async () => {
    await e2bSandboxPort.create("bloom-template", { timeoutMs: 5000 });

    expect(mocks.Sandbox.create).toHaveBeenCalledWith("bloom-template", {
      timeoutMs: 5000,
    });
  });

  it("connects to an existing sandbox and optionally extends its timeout", async () => {
    await e2bSandboxPort.connect("sbx_123");
    expect(mocks.Sandbox.connect).toHaveBeenCalledWith("sbx_123");
    expect(mocks.sandbox.setTimeout).not.toHaveBeenCalled();

    await e2bSandboxPort.connect("sbx_123", { timeoutMs: 9000 });
    expect(mocks.sandbox.setTimeout).toHaveBeenCalledWith(9000);
  });

  it("kills and pauses by sandbox id", async () => {
    await e2bSandboxPort.kill("sbx_123");
    await e2bSandboxPort.pause("sbx_123");

    expect(mocks.Sandbox.kill).toHaveBeenCalledWith("sbx_123");
    expect(mocks.Sandbox.betaPause).toHaveBeenCalledWith("sbx_123");
  });

  it("distinguishes missing sandboxes from transient provider failures", async () => {
    mocks.Sandbox.connect.mockRejectedValueOnce(new mocks.NotFoundError("gone"));
    await expect(e2bSandboxPort.connect("gone")).rejects.toBeInstanceOf(SandboxNotFoundError);
    const failure = new Error("provider unavailable");
    mocks.Sandbox.connect.mockRejectedValueOnce(failure);
    await expect(e2bSandboxPort.connect("existing")).rejects.toBe(failure);
    mocks.Sandbox.kill.mockRejectedValueOnce(new mocks.NotFoundError("gone"));
    await expect(e2bSandboxPort.kill("gone")).rejects.toBeInstanceOf(SandboxNotFoundError);
  });

  it("writes files sequentially", async () => {
    const handle = await e2bSandboxPort.create("bloom-template");

    await handle.writeFiles({
      "app/page.tsx": "page",
      "lib/utils.ts": "utils",
    });

    expect(mocks.files.write.mock.calls).toEqual([
      ["app/page.tsx", "page"],
      ["lib/utils.ts", "utils"],
    ]);
  });

  it("maps command output", async () => {
    mocks.commands.run.mockResolvedValueOnce({
      stdout: "ok",
      stderr: "warn",
      exitCode: 2,
    });
    const handle = await e2bSandboxPort.create("bloom-template");

    await expect(handle.run("npm run build")).resolves.toEqual({
      stdout: "ok",
      stderr: "warn",
      exitCode: 2,
    });
  });

  it("lists files recursively without descending into excluded directories", async () => {
    mocks.files.list.mockImplementation(async (path: string) => {
      if (path === "/home/user") {
        return [
          { name: "app", path: "/home/user/app", type: "dir", size: 0 },
          { name: "node_modules", path: "/home/user/node_modules", type: "dir", size: 0 },
          { name: "package.json", path: "/home/user/package.json", type: "file", size: 12 },
        ];
      }

      return [{ name: "page.tsx", path: "/home/user/app/page.tsx", type: "file", size: 5 }];
    });
    const handle = await e2bSandboxPort.create("bloom-template");

    await expect(
      handle.listFiles("/home/user", { excludeDirectories: ["node_modules"] }),
    ).resolves.toEqual([
      { path: "/home/user/app", type: "dir", size: 0 },
      { path: "/home/user/app/page.tsx", type: "file", size: 5 },
      { path: "/home/user/package.json", type: "file", size: 12 },
    ]);
    expect(mocks.files.list).not.toHaveBeenCalledWith("/home/user/node_modules");
  });
});
