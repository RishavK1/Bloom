import { describe, expect, it } from "vitest";

import { createFakeModel } from "../model";
import { createFakeSandboxPort } from "../sandbox";

describe("fake sandbox", () => {
  it("creates a sandbox, writes, reads and lists files", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");

    await sandbox.writeFiles({
      "app/page.tsx": "page",
      "components/ui/button.tsx": "button",
    });

    await expect(sandbox.readFile("app/page.tsx")).resolves.toBe("page");
    await expect(sandbox.listFiles("/")).resolves.toEqual([
      { path: "/home/user/app", type: "dir" },
      { path: "/home/user/app/page.tsx", type: "file", size: 4 },
      { path: "/home/user/components", type: "dir" },
      { path: "/home/user/components/ui", type: "dir" },
      { path: "/home/user/components/ui/button.tsx", type: "file", size: 6 },
    ]);
    expect(port.filesOf(sandbox.id)).toEqual({
      "/home/user/app/page.tsx": "page",
      "/home/user/components/ui/button.tsx": "button",
    });
  });

  it("serves scripted command output", async () => {
    const port = createFakeSandboxPort({
      commands: {
        "npm run dev": { stdout: "ready", stderr: "", exitCode: 0 },
      },
    });
    const sandbox = await port.create("template");

    await expect(sandbox.run("npm run dev")).resolves.toEqual({
      stdout: "ready",
      stderr: "",
      exitCode: 0,
    });
    await expect(sandbox.run("unknown")).resolves.toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });

  it("streams command output to callbacks", async () => {
    const port = createFakeSandboxPort({
      commands: {
        "npm run dev": { stdout: "ready", stderr: "warn", exitCode: 0 },
      },
    });
    const sandbox = await port.create("template");
    const stdout: string[] = [];
    const stderr: string[] = [];

    await sandbox.run("npm run dev", {
      onStdout: (data) => stdout.push(data),
      onStderr: (data) => stderr.push(data),
    });

    expect(stdout).toEqual(["ready"]);
    expect(stderr).toEqual(["warn"]);
  });

  it("records pause and kill, and refuses to connect to dead sandboxes", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");

    await port.pause(sandbox.id);
    expect(port.pausedIds).toEqual([sandbox.id]);
    await expect(port.connect(sandbox.id)).resolves.toBeDefined();

    await port.kill(sandbox.id);
    expect(port.killed).toEqual([sandbox.id]);
    await expect(port.connect(sandbox.id)).rejects.toThrow("is not running");
  });
});

describe("fake model", () => {
  it("records turns and repeats the last scripted response", async () => {
    const model = createFakeModel({
      turns: [
        { text: "first", toolCalls: [], stopReason: "stop" },
        { text: "second", toolCalls: [], stopReason: "stop" },
      ],
    });

    const input = { system: "sys", messages: [], tools: [] };

    await expect(model.runTurn(input)).resolves.toMatchObject({ text: "first" });
    await expect(model.runTurn(input)).resolves.toMatchObject({ text: "second" });
    await expect(model.runTurn(input)).resolves.toMatchObject({ text: "second" });
    expect(model.turns).toHaveLength(3);
  });

  it("records json and text calls", async () => {
    const model = createFakeModel({ json: [{ files: [] }], text: ["hello"] });

    await expect(
      model.generateJson({ system: "s", prompt: "p", schemaName: "files" }),
    ).resolves.toEqual({ files: [] });
    await expect(
      model.generateText({ system: "s", prompt: "p" }),
    ).resolves.toBe("hello");
    expect(model.jsonCalls).toHaveLength(1);
    expect(model.textCalls).toHaveLength(1);
  });
});
