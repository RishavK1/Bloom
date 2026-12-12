import { describe, expect, it } from "vitest";

import { captureSnapshot, shouldExcludeSnapshotPath } from "../snapshot";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";

async function sandboxWithFiles(files: Record<string, string>) {
  const port = createFakeSandboxPort();
  const sandbox = await port.create("template");
  await sandbox.writeFiles(files);
  return sandbox;
}

describe("shouldExcludeSnapshotPath", () => {
  it("excludes dependencies, build output, secrets and binaries", () => {
    expect(shouldExcludeSnapshotPath("node_modules/react/index.js")).toBe(true);
    expect(shouldExcludeSnapshotPath("app/.next/server/page.js")).toBe(true);
    expect(shouldExcludeSnapshotPath(".git/config")).toBe(true);
    expect(shouldExcludeSnapshotPath(".env.local")).toBe(true);
    expect(shouldExcludeSnapshotPath("package-lock.json")).toBe(true);
    expect(shouldExcludeSnapshotPath("public/logo.png")).toBe(true);
    expect(shouldExcludeSnapshotPath("nextjs-app/app/page.tsx")).toBe(true);
    expect(shouldExcludeSnapshotPath(".wh.nextjs-app")).toBe(true);
    expect(shouldExcludeSnapshotPath(".bashrc")).toBe(true);
    expect(shouldExcludeSnapshotPath("AGENTS.md")).toBe(true);
  });

  it("keeps normal source files", () => {
    expect(shouldExcludeSnapshotPath("app/page.tsx")).toBe(false);
    expect(shouldExcludeSnapshotPath("lib/utils.ts")).toBe(false);
    expect(shouldExcludeSnapshotPath("package.json")).toBe(false);
    expect(shouldExcludeSnapshotPath("public/robots.txt")).toBe(false);
  });
  it("does not treat a compiler cache as missing application source", async () => {
    expect(shouldExcludeSnapshotPath("tsconfig.tsbuildinfo")).toBe(true);
    const sandbox=await sandboxWithFiles({"app/page.tsx":"page","tsconfig.tsbuildinfo":"x".repeat(1024)});
    expect(await captureSnapshot(sandbox,{maxFileBytes:100})).toMatchObject({complete:true,files:{"app/page.tsx":"page"},skipped:[]});
  });
  it("excludes package-manager caches and their private logs from snapshots", async () => {
    expect(shouldExcludeSnapshotPath(".npm/_logs/install.log")).toBe(true);
    const sandbox=await sandboxWithFiles({"app/page.tsx":"page",".npm/_cacache/blob":"x".repeat(1024)});
    expect(await captureSnapshot(sandbox,{maxFileBytes:100})).toMatchObject({complete:true,files:{"app/page.tsx":"page"},skipped:[]});
  });
});

describe("captureSnapshot", () => {
  it("captures source files relative to the sandbox root", async () => {
    const sandbox = await sandboxWithFiles({
      "/home/user/app/page.tsx": "page",
      "/home/user/lib/utils.ts": "utils",
      "/home/user/node_modules/react/index.js": "dependency",
      "/home/user/.next/build.js": "build",
      "/home/user/.env": "SECRET=1",
      "/home/user/.bashrc": "export PATH=$PATH",
      "/home/user/.wh.nextjs-app": "",
      "/home/user/package-lock.json": "{}",
      "/home/user/public/logo.png": "binary",
      "/home/user/nextjs-app/app/page.tsx": "stale duplicate",
    });

    const snapshot = await captureSnapshot(sandbox);

    expect(snapshot.files).toEqual({
      "app/page.tsx": "page",
      "lib/utils.ts": "utils",
    });
    expect(snapshot.complete).toBe(true);
    expect(snapshot.skipped).toEqual([]);
  });

  it("caps individual file size and marks the snapshot incomplete", async () => {
    const sandbox = await sandboxWithFiles({
      "/home/user/small.ts": "12",
      "/home/user/large.ts": "1234",
    });

    const snapshot = await captureSnapshot(sandbox, { maxFileBytes: 3 });

    expect(snapshot.files).toEqual({ "small.ts": "12" });
    expect(snapshot.complete).toBe(false);
    expect(snapshot.skipped).toEqual(["large.ts"]);
  });

  it("caps file count", async () => {
    const sandbox = await sandboxWithFiles({
      "/home/user/a.ts": "a",
      "/home/user/b.ts": "b",
    });

    const snapshot = await captureSnapshot(sandbox, { maxFiles: 1 });

    expect(Object.keys(snapshot.files)).toHaveLength(1);
    expect(snapshot.complete).toBe(false);
    expect(snapshot.skipped).toHaveLength(1);
  });

  it("caps total bytes", async () => {
    const sandbox = await sandboxWithFiles({
      "/home/user/a.ts": "12345",
      "/home/user/b.ts": "12345",
    });

    const snapshot = await captureSnapshot(sandbox, { maxTotalBytes: 6 });

    expect(snapshot.files).toEqual({ "a.ts": "12345" });
    expect(snapshot.complete).toBe(false);
    expect(snapshot.skipped).toEqual(["b.ts"]);
  });

  it("marks the snapshot incomplete when a file cannot be read", async () => {
    const sandbox = await sandboxWithFiles({
      "/home/user/app/page.tsx": "page",
    });
    const broken = {
      ...sandbox,
      readFile: async () => {
        throw new Error("read failed");
      },
    };

    const snapshot = await captureSnapshot(broken);

    expect(snapshot.files).toEqual({});
    expect(snapshot.complete).toBe(false);
    expect(snapshot.skipped).toEqual(["app/page.tsx"]);
  });
});
