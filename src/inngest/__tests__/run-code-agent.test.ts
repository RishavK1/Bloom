import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureResultFiles,
  runCodeAgentWorkflow,
  type RunCodeAgentDeps,
} from "../run-code-agent";
import { createLogger } from "@/lib/logger";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";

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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(geminiResponse({
      summary: "done", response: "done", title: "Page", files: [{ path: "app/page.tsx", content: "page" }],
    })));
    const { db, findFirst } = makeDb(makeBaseFragment({ "unrelated.ts": "newer version" }));
    await runCodeAgentWorkflow(
      { projectId: "project-1", value: "request", fragmentId: null },
      { sandboxPort: createFakeSandboxPort(), db },
    );
    expect(findFirst).not.toHaveBeenCalled();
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
    const port = createFakeSandboxPort();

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
    const port = createFakeSandboxPort();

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
