import type { Fragment } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  ensurePreview,
  pauseOtherPreviews,
  prunePreviews,
  releaseProjectPreviews,
  settleGenerationPreviews,
  type PreviewDeps,
} from "../previews";
import { previewNeedsWake, previewStatus } from "../preview-status";
import { createLogger } from "../logger";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";
import { starterFiles } from "../starter";
vi.mock("../dependency-audit", () => ({auditDependencies:vi.fn(async () => undefined)}));

const NOW = new Date("2026-12-11T12:00:00.000Z");

function makeFragment(overrides: Partial<Fragment> = {}): Fragment {
  return {
    id: "fragment-1",
    messageId: "message-1",
    sandboxUrl: "https://old-sandbox.e2b.test",
    sandboxId: "old-sandbox",
    sandboxExpiresAt: new Date("2026-12-11T13:00:00.000Z"),
    pausedAt: null,
    snapshotComplete: true,
    title: "Fragment",
    files: { "app/page.tsx": "page" },
    createdAt: new Date("2026-12-11T10:00:00.000Z"),
    updatedAt: new Date("2026-12-11T10:00:00.000Z"),
    ...overrides,
  };
}

function makeDeps(db: Partial<Record<keyof PreviewDeps["db"]["fragment"], unknown>>) {
  return {
    db: { fragment: db } as unknown as PreviewDeps["db"],
    logger: createLogger({ sink: () => undefined }),
    now: () => NOW,
    checkHealth: async () => true,
  };
}

describe("previewStatus", () => {
  it("reports running, paused, expired and missing sandboxes", () => {
    expect(previewStatus(makeFragment(), NOW)).toBe("running");
    expect(previewStatus(makeFragment({ sandboxId: null }), NOW)).toBe("unavailable");
    expect(previewStatus(makeFragment({ pausedAt: NOW }), NOW)).toBe("paused");
    expect(
      previewStatus(
        makeFragment({ sandboxExpiresAt: new Date("2026-12-11T11:59:59.000Z") }),
        NOW,
      ),
    ).toBe("expired");
  });

  it("treats anything but a running sandbox as needing a wake", () => {
    const now = NOW;
    expect(previewNeedsWake(makeFragment(), now)).toBe(false);
    expect(previewNeedsWake(makeFragment({ pausedAt: now }), now)).toBe(true);
    expect(previewNeedsWake(makeFragment({ sandboxId: null }), now)).toBe(true);
  });
});

describe("ensurePreview", () => {
  it("restores reviewed dependencies when a managed-starter preview is rebuilt", async () => {
    const port=createFakeSandboxPort();
    const fragment=makeFragment({sandboxId:null,files:{"app/page.tsx":"page","package.json":starterFiles()["package.json"]}});
    const deps={
      ...makeDeps({findFirst:vi.fn().mockResolvedValue(fragment),findMany:vi.fn().mockResolvedValue([]),updateMany:vi.fn().mockResolvedValue({count:1})}),
      sandboxPort:port,
    };
    const state=await ensurePreview({fragmentId:fragment.id,userId:"user-1",deps});
    expect(state?.status).toBe("running");
    expect(port.filesOf(port.created[0])["/home/user/package-lock.json"]).toBe(starterFiles()["package-lock.json"]);
    expect(port.filesOf(port.created[0])["/home/user/app/page.tsx"]).toBe("page");
  });
  it("does not claim a preview is ready when its server responds with errors", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const deps = {
      ...makeDeps({
        findFirst: vi.fn().mockResolvedValue(makeFragment({ sandboxId: sandbox.id })),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      }),
      sandboxPort: port,
      checkHealth: async () => false,
    };
    const state = await ensurePreview({ fragmentId: "fragment-1", userId: "user-1", deps });
    expect(state?.status).toBe("unavailable");
    expect(port.created).toHaveLength(1);
  });
  it("does not create a replacement after a transient provider failure", async () => {
    const port = createFakeSandboxPort();
    vi.spyOn(port, "connect").mockRejectedValue(new Error("provider unavailable"));
    const deps = {
      ...makeDeps({
        findFirst: vi.fn().mockResolvedValue(makeFragment()),
        findMany: vi.fn().mockResolvedValue([]),
      }),
      sandboxPort: port,
    };
    await expect(ensurePreview({
      fragmentId: "fragment-1", userId: "user-1", deps,
    })).rejects.toThrow("provider unavailable");
    expect(port.created).toEqual([]);
  });

  it("does not relaunch after a database write fails during resume", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const deps = {
      ...makeDeps({
        findFirst: vi.fn().mockResolvedValue(makeFragment({ sandboxId: sandbox.id })),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockRejectedValue(new Error("database unavailable")),
      }),
      sandboxPort: port,
    };
    await expect(ensurePreview({
      fragmentId: "fragment-1", userId: "user-1", deps,
    })).rejects.toThrow("database unavailable");
    expect(port.created).toHaveLength(1);
  });
  it("returns null when the fragment is not owned by the user", async () => {
    const deps = {
      ...makeDeps({ findFirst: vi.fn().mockResolvedValue(null) }),
      sandboxPort: createFakeSandboxPort(),
    };

    await expect(
      ensurePreview({ fragmentId: "fragment-1", userId: "user-1", deps }),
    ).resolves.toBeNull();
  });

  it("resumes a paused sandbox and refreshes its lifetime", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    await port.pause(sandbox.id);

    const fragment = makeFragment({
      sandboxId: sandbox.id,
      sandboxUrl: sandbox.getUrl(3000),
      pausedAt: new Date("2026-12-11T11:00:00.000Z"),
    });
    const findFirst = vi.fn().mockResolvedValue(fragment);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const deps = {
      ...makeDeps({
        findFirst,
        findMany: vi.fn().mockResolvedValue([]),
        updateMany,
      }),
      sandboxPort: port,
    };

    const state = await ensurePreview({
      fragmentId: fragment.id,
      userId: "user-1",
      deps,
    });

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: "fragment-1",
        message: { project: { userId: "user-1" } },
      },
    });
    expect(port.pausedIds).toEqual([sandbox.id]);
    expect(port.sandboxes.get(sandbox.id)?.paused).toBe(false);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: fragment.id, sandboxId: sandbox.id },
      data: {
        pausedAt: null,
        sandboxExpiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
      },
    });
    expect(state).toMatchObject({
      sandboxId: sandbox.id,
      status: "running",
      pausedAt: null,
    });
  });

  it("relaunches from stored files when the sandbox is gone", async () => {
    const port = createFakeSandboxPort();
    const dead = await port.create("template");
    await port.kill(dead.id);

    const fragment = makeFragment({
      sandboxId: dead.id,
      files: { "app/page.tsx": "page", "lib/theme.ts": "theme" },
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const deps = {
      ...makeDeps({
        findFirst: vi.fn().mockResolvedValue(fragment),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany,
      }),
      sandboxPort: port,
    };

    const state = await ensurePreview({
      fragmentId: fragment.id,
      userId: "user-1",
      deps,
    });

    const relaunchedId = port.created[1];
    expect(port.created).toHaveLength(2);
    expect(port.filesOf(relaunchedId)).toEqual({
      "/home/user/app/page.tsx": "page",
      "/home/user/lib/theme.ts": "theme",
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: fragment.id, sandboxId: dead.id },
      data: {
        sandboxId: relaunchedId,
        sandboxUrl: `https://${relaunchedId}-3000.fake.e2b.test`,
        sandboxExpiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
        pausedAt: null,
      },
    });
    expect(state).toMatchObject({
      sandboxId: relaunchedId,
      status: "running",
    });
  });

  it("reports unavailable when there is nothing to rebuild from", async () => {
    const port = createFakeSandboxPort();
    const dead = await port.create("template");
    await port.kill(dead.id);

    const deps = {
      ...makeDeps({
        findFirst: vi.fn().mockResolvedValue(
          makeFragment({ sandboxId: dead.id, files: {} }),
        ),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      }),
      sandboxPort: port,
    };

    const state = await ensurePreview({
      fragmentId: "fragment-1",
      userId: "user-1",
      deps,
    });

    expect(state?.status).toBe("unavailable");
    expect(port.created).toHaveLength(1);
  });

  it("kills its sandbox when another caller already relaunched", async () => {
    const port = createFakeSandboxPort();
    const dead = await port.create("template");
    await port.kill(dead.id);

    const winner = makeFragment({
      sandboxId: "winner-sandbox",
      sandboxUrl: "https://winner-sandbox.e2b.test",
    });
    const deps = {
      ...makeDeps({
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(makeFragment({ sandboxId: dead.id }))
          .mockResolvedValueOnce(winner),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      }),
      sandboxPort: port,
    };

    const state = await ensurePreview({
      fragmentId: "fragment-1",
      userId: "user-1",
      deps,
    });

    const discarded = port.created[1];
    expect(port.killed).toContain(discarded);
    expect(state).toMatchObject({
      sandboxId: "winner-sandbox",
      status: "running",
    });
  });
});

describe("pauseOtherPreviews", () => {
  it("pauses the user's other running previews and ignores the current one", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findMany = vi.fn().mockResolvedValue([
      { id: "fragment-2", sandboxId: sandbox.id },
    ]);
    const deps = {
      ...makeDeps({ findMany, updateMany }),
      sandboxPort: port,
    };

    const paused = await pauseOtherPreviews({
      userId: "user-1",
      exceptFragmentId: "fragment-1",
      deps,
    });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        sandboxId: { not: null },
        pausedAt: null,
        id: { not: "fragment-1" },
        message: { project: { userId: "user-1" } },
      },
      select: { id: true, sandboxId: true },
    });
    expect(paused).toEqual(["fragment-2"]);
    expect(port.pausedIds).toEqual([sandbox.id]);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "fragment-2", sandboxId: sandbox.id },
      data: { pausedAt: NOW },
    });
  });

  it("keeps going when one sandbox cannot be paused", async () => {
    const port = createFakeSandboxPort();
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const deps = {
      ...makeDeps({
        findMany: vi.fn().mockResolvedValue([
          { id: "fragment-2", sandboxId: "missing" },
        ]),
        updateMany,
      }),
      sandboxPort: port,
    };

    const paused = await pauseOtherPreviews({ userId: "user-1", deps });

    expect(paused).toEqual([]);
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe("prunePreviews", () => {
  it("reserves a retention slot for a reopened preview", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const deps = {
      ...makeDeps({ findMany }),
      sandboxPort: createFakeSandboxPort(),
    };
    await prunePreviews({ userId: "user-1", exceptFragmentId: "opened", deps });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 2,
      where: expect.objectContaining({ id: { not: "opened" } }),
    }));
  });
  it("retains tracking when the provider cannot release a sandbox", async () => {
    const port = createFakeSandboxPort();
    vi.spyOn(port, "kill").mockRejectedValue(new Error("provider unavailable"));
    const updateMany = vi.fn();
    const deps = {
      ...makeDeps({
        findMany: vi.fn().mockResolvedValue([{ id: "old", sandboxId: "sandbox-old" }]),
        updateMany,
      }),
      sandboxPort: port,
    };
    expect(await prunePreviews({ userId: "user-1", deps })).toEqual([]);
    expect(updateMany).not.toHaveBeenCalled();
  });
  it("releases sandboxes past the retention limit but keeps the fragments", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findMany = vi.fn().mockResolvedValue([
      { id: "fragment-4", sandboxId: sandbox.id },
    ]);
    const deps = {
      ...makeDeps({ findMany, updateMany }),
      sandboxPort: port,
    };

    const released = await prunePreviews({ userId: "user-1", deps });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        sandboxId: { not: null },
        message: { project: { userId: "user-1" } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: 3,
      select: { id: true, sandboxId: true },
    });
    expect(released).toEqual(["fragment-4"]);
    expect(port.killed).toEqual([sandbox.id]);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "fragment-4", sandboxId: sandbox.id },
      data: {
        sandboxId: null,
        sandboxUrl: null,
        sandboxExpiresAt: null,
        pausedAt: null,
      },
    });
  });
});

describe("releaseProjectPreviews", () => {
  it("blocks deletion rather than losing tracking after a provider failure", async () => {
    const port = createFakeSandboxPort();
    vi.spyOn(port, "kill").mockRejectedValue(new Error("provider unavailable"));
    const deps = {
      ...makeDeps({
        findMany: vi.fn().mockResolvedValue([{ id: "fragment-1", sandboxId: "sandbox" }]),
      }),
      sandboxPort: port,
    };
    await expect(releaseProjectPreviews({ projectId: "project-1", deps }))
      .rejects.toThrow("Preview cleanup failed");
  });
  it("kills every sandbox in the project", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const other = await port.create("template");
    const deps = {
      ...makeDeps({
        findMany: vi.fn().mockResolvedValue([
          { id: "fragment-1", sandboxId: sandbox.id },
          { id: "fragment-2", sandboxId: other.id },
        ]),
      }),
      sandboxPort: port,
    };

    await releaseProjectPreviews({ projectId: "project-1", deps });

    expect(port.killed).toEqual([sandbox.id, other.id]);
  });
});

describe("settleGenerationPreviews", () => {
  it("sleeps older previews and then enforces retention", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: "fragment-old", sandboxId: sandbox.id }])
      .mockResolvedValueOnce([]);
    const deps = {
      ...makeDeps({ findMany, updateMany: vi.fn().mockResolvedValue({ count: 1 }) }),
      sandboxPort: port,
    };

    await settleGenerationPreviews({
      userId: "user-1",
      fragmentId: "fragment-new",
      deps,
    });

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(port.pausedIds).toEqual([sandbox.id]);
  });
});
