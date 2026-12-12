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
    CommandExitError: class extends Error {
      exitCode=1; stdout="compiler diagnostics"; stderr="build error";
    },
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
  CommandExitError: mocks.CommandExitError,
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
  it("limits legacy-template repair to a fixed provider-owned command", async () => {
    mocks.commands.run.mockResolvedValueOnce({exitCode:0,stdout:"",stderr:""});
    const handle=await e2bSandboxPort.create("bloom-template");
    await handle.prepareManagedWorkspace();
    expect(mocks.commands.run).toHaveBeenCalledWith(
      expect.stringContaining("chown -hR -P user:user /home/user"),
      {user:"root",timeoutMs:30000},
    );
    expect(mocks.commands.run).toHaveBeenCalledWith(
      expect.stringContaining("https://nodejs.org/dist/v22.24.0"),
      {user:"user",timeoutMs:90000},
    );
  });
  it("normalizes a provider command exit without swallowing transport errors", async () => {
    const handle=await e2bSandboxPort.create("bloom-template");
    mocks.commands.run.mockRejectedValueOnce(new mocks.CommandExitError("exit status 1"));
    await expect(handle.run("typecheck",{timeoutMs:90000})).resolves.toEqual({
      exitCode:1,stdout:"compiler diagnostics",stderr:"build error",
    });
    expect(mocks.commands.run).toHaveBeenCalledWith(expect.stringContaining("typecheck"),expect.objectContaining({timeoutMs:90000}));
    mocks.commands.run.mockRejectedValueOnce(new Error("transport offline"));
    await expect(handle.run("typecheck")).rejects.toThrow("transport offline");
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
