import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureResultFiles,
  runCodeAgentWorkflow,
  type RunCodeAgentDeps,
} from "../run-code-agent";
import { createLogger } from "@/lib/logger";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";
import { installStarter, startStarterPreview } from "@/lib/starter";
import { PREVIEW_HEALTH_COMMAND } from "@/lib/preview-health";
vi.mock("@/lib/starter", () => ({
  installStarter: vi.fn(async () => undefined),
  startStarterPreview: vi.fn(async () => undefined),
}));

function geminiResponse(payload: unknown) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function makeBaseFragment(files: Record<string, string>) {
  return {
    id: "fragment-base",
    messageId: "message-base",
    sandboxUrl: null,
    sandboxId: null,
    sandboxExpiresAt: null,
    pausedAt: null,
    snapshotComplete: true,
    title: "Base",
    files,
    createdAt: new Date("2026-12-11T10:00:00.000Z"),
    updatedAt: new Date("2026-12-11T10:00:00.000Z"),
  };
}

function makeDb(fragment: unknown) {
  const findFirst = vi.fn().mockResolvedValue(fragment);
  const findMany = vi.fn().mockResolvedValue([]);

  return {
    findFirst,
    findMany,
    db: {
      fragment: { findFirst },
      message: { findMany },
    } as unknown as RunCodeAgentDeps["db"],
  };
}

describe("runCodeAgentWorkflow iteration continuity", () => {
  function healthyPort() {
    return createFakeSandboxPort({ commands: {
      [PREVIEW_HEALTH_COMMAND]: { exitCode: 0, stdout: "200", stderr: "" },
    } });
  }
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("PERPLEXITY_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("keeps safety refusals non-refundable and releases their sandbox", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      promptFeedback: { blockReason: "SAFETY" },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { db } = makeDb(null);
    const port = createFakeSandboxPort();
    await expect(runCodeAgentWorkflow(
      { projectId: "project-1", value: "request", fragmentId: null },
      { sandboxPort: port, db },
    )).rejects.toMatchObject({ code: "SAFETY_REFUSAL" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(port.killed).toEqual(port.created);
  });

  it("does not silently pick a newer base when a run persisted no base", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => geminiResponse({
      summary: "done", response: "done", title: "Page", files: [{ path: "app/page.tsx", content: "page" }],
    })));
    const { db, findFirst } = makeDb(makeBaseFragment({ "unrelated.ts": "newer version" }));
    await runCodeAgentWorkflow(
      { projectId: "project-1", value: "request", fragmentId: null },
      { sandboxPort: healthyPort(), db },
    );
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("prepares the platform starter and refuses model-generated dependency files", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => geminiResponse({
      summary:"done",response:"done",title:"Page",
      files:[{path:"package.json",content:'{"scripts":{"postinstall":"bad"}}'}],
    })));
    const { db } = makeDb(null);
    const port = createFakeSandboxPort();
    await expect(runCodeAgentWorkflow(
      {projectId:"project-1",value:"build a page",fragmentId:null},
      {sandboxPort:port,db},
    )).rejects.toThrow("application source");
    expect(installStarter).toHaveBeenCalled();
    expect(startStarterPreview).toHaveBeenCalled();
    expect(port.killed).toEqual(port.created);
    expect(port.filesOf(port.created[0])["/home/user/package.json"]).toBeUndefined();
  });
  it("does not commit a successful generated version when the source fails typechecking", async () => {
    vi.stubGlobal("fetch",vi.fn(async () => geminiResponse({
      summary:"done",response:"done",title:"Page",files:[{path:"app/page.tsx",content:"broken source"}],
    })));
    const {db}=makeDb(null);
    const port=createFakeSandboxPort();
    const create=port.create.bind(port);
    vi.spyOn(port,"create").mockImplementation(async (...args) => {
      const sandbox=await create(...args);
      const run=sandbox.run.bind(sandbox);
      vi.spyOn(sandbox,"run").mockImplementation(async (command,options) =>
        command.includes("typescript/bin/tsc") ? {exitCode:1,stdout:"private source",stderr:"private source"} : run(command,options));
      return sandbox;
    });
    await expect(runCodeAgentWorkflow({projectId:"project-1",value:"build a page",fragmentId:null},{sandboxPort:port,db}))
      .rejects.toThrow("typecheck");
    expect(port.killed).toEqual(port.created);
  });

  it.each(["500", "000"])("rejects a theme edit with HTTP %s even when TypeScript passes", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => geminiResponse({
      summary: "Theme updated", response: "Completely overhauled the theme", title: "Theme",
      files: [
        { path: "app/page.tsx", content: "page" },
        { path: "app/globals.css", content: "@layer base { * { @apply outline-ring/50; } }" },
      ],
    })));
    const { db } = makeDb(null);
    const port = createFakeSandboxPort({ commands: {
      [PREVIEW_HEALTH_COMMAND]: { exitCode: 0, stdout: status, stderr: "" },
    } });
    await expect(runCodeAgentWorkflow(
      { projectId: "project-1", value: "change the theme", fragmentId: null },
      { sandboxPort: port, db },
    )).rejects.toThrow("preview");
    expect(port.killed).toEqual(port.created);
  });

  it("seeds the selected fragment and snapshots the complete source tree", async () => {
    const fetchMock = vi.fn(async () =>
      geminiResponse({
        summary: "Updated the theme",
        title: "Theme update",
        response: "Updated the theme.",
        files: [
          {
            path: "app/page.tsx",
            content: "'use client';\nexport default function Page() { return <main>Updated</main>; }",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const baseFragment = makeBaseFragment({
      "lib/theme.ts": "export const theme = 'dark';",
    });
    const { db, findFirst, findMany } = makeDb(baseFragment);
    const port = healthyPort();

    const result = await runCodeAgentWorkflow(
      {
        projectId: "project-1",
        value: "change the theme",
        fragmentId: "fragment-base",
      },
      { sandboxPort: port, db },
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: "fragment-base",
        message: { projectId: "project-1" },
      },
    });
    expect(findMany).toHaveBeenCalled();

    const sandboxId = port.created[0];
    expect(port.filesOf(sandboxId)).toMatchObject({
      "/home/user/lib/theme.ts": "export const theme = 'dark';",
      "/home/user/app/page.tsx":
        "'use client'\nexport default function Page() { return <main>Updated</main>; }",
    });

    expect(result).toMatchObject({
      sandboxId,
      snapshotComplete: true,
      summary: "Updated the theme",
      title: "Theme update",
      response: "Updated the theme.",
    });
    expect(Object.keys(result.files).sort()).toEqual([
      "app/page.tsx",
      "lib/theme.ts",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("generativelanguage.googleapis.com"),
      expect.anything(),
    );
  });

  it("works without a base fragment for the first generation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        geminiResponse({
          summary: "Built the first page",
          title: "First page",
          response: "Built it.",
          files: [{ path: "app/page.tsx", content: "page" }],
        }),
      ),
    );

    const { db, findFirst } = makeDb(null);
    const port = healthyPort();

    const result = await runCodeAgentWorkflow(
      { projectId: "project-1", value: "build a page" },
      { sandboxPort: port, db },
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: { message: { projectId: "project-1" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(result.files).toEqual({ "app/page.tsx": "page" });
    expect(result.snapshotComplete).toBe(true);
  });
});

describe("captureResultFiles", () => {
  const logger = createLogger({ sink: () => undefined });

  it("treats a complete snapshot as authoritative", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    await sandbox.writeFiles({ "app/page.tsx": "page" });

    const captured = await captureResultFiles(
      sandbox,
      {
        "app/page.tsx": "page",
        "app/deleted.tsx": "this file was removed inside the sandbox",
      },
      logger,
    );

    expect(captured).toEqual({
      files: { "app/page.tsx": "page" },
      complete: true,
    });
  });

  it("falls back to touched files when the snapshot is incomplete", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    await sandbox.writeFiles({ "app/page.tsx": "page" });

    const captured = await captureResultFiles(
      {
        ...sandbox,
        listFiles: async () => {
          throw new Error("listing failed");
        },
      },
      { "app/page.tsx": "page" },
      logger,
    );

    expect(captured).toEqual({
      files: { "app/page.tsx": "page" },
      complete: false,
    });
  });
});
