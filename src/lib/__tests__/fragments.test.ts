import type { Fragment, PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  fragmentFiles,
  normalizeProjectPath,
  resolveBaseFragment,
  seedSandboxFromFragment,
} from "../fragments";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";

function fakeDb(result: Fragment | null) {
  const findFirst = vi.fn().mockResolvedValue(result);
  const db = { fragment: { findFirst } } as unknown as Pick<
    PrismaClient,
    "fragment"
  >;

  return { db, findFirst };
}

function makeFragment(overrides: Partial<Fragment> = {}): Fragment {
  return {
    id: "fragment-1",
    messageId: "message-1",
    sandboxUrl: null,
    sandboxId: null,
    sandboxExpiresAt: null,
    pausedAt: null,
    snapshotComplete: false,
    title: "Fragment",
    files: {},
    createdAt: new Date("2026-12-11T10:00:00.000Z"),
    updatedAt: new Date("2026-12-11T10:00:00.000Z"),
    ...overrides,
  };
}

describe("resolveBaseFragment", () => {
  it("uses an explicit fragment scoped to the project", async () => {
    const fragment = makeFragment({ id: "selected" });
    const { db, findFirst } = fakeDb(fragment);

    await expect(
      resolveBaseFragment({
        db,
        projectId: "project-1",
        fragmentId: "selected",
      }),
    ).resolves.toBe(fragment);

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: "selected",
        message: {
          projectId: "project-1",
        },
      },
    });
  });

  it("falls back to the latest fragment in the project", async () => {
    const fragment = makeFragment();
    const { db, findFirst } = fakeDb(fragment);

    await expect(
      resolveBaseFragment({ db, projectId: "project-1" }),
    ).resolves.toBe(fragment);

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        message: {
          projectId: "project-1",
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  });

  it("returns null when an explicit fragment is not in the project", async () => {
    const { db } = fakeDb(null);

    await expect(
      resolveBaseFragment({
        db,
        projectId: "project-1",
        fragmentId: "other-project-fragment",
      }),
    ).resolves.toBeNull();
  });
});

describe("fragmentFiles", () => {
  it("returns an empty map for a missing or malformed fragment", () => {
    expect(fragmentFiles(null)).toEqual({});
    expect(
      fragmentFiles(makeFragment({ files: ["not", "a", "map"] })),
    ).toEqual({});
  });

  it("keeps string files and normalizes sandbox paths", () => {
    expect(
      fragmentFiles(
        makeFragment({
          files: {
            "app/page.tsx": "page",
            "/home/user/lib/utils.ts": "utils",
            "/components/button.tsx": "button",
            "package.json": "{}",
            "invalid": 42,
          },
        }),
      ),
    ).toEqual({
      "app/page.tsx": "page",
      "lib/utils.ts": "utils",
      "components/button.tsx": "button",
      "package.json": "{}",
    });
  });
});

describe("normalizeProjectPath", () => {
  it("rejects traversal paths before they can be restored to a sandbox", () => {
    for (const path of ["../secret", "app/../../secret", "/home/user/../secret", "", "app\\..\\secret"]) {
      expect(() => normalizeProjectPath(path)).toThrow("Invalid project file path");
    }
    expect(normalizeProjectPath("/home/username/page.tsx")).toBe("home/username/page.tsx");
  });
  it("strips sandbox roots and leading slashes", () => {
    expect(normalizeProjectPath("/home/user/app/page.tsx")).toBe("app/page.tsx");
    expect(normalizeProjectPath("/app/page.tsx")).toBe("app/page.tsx");
    expect(normalizeProjectPath("./app/page.tsx")).toBe("app/page.tsx");
    expect(normalizeProjectPath("app/page.tsx")).toBe("app/page.tsx");
  });
});

describe("seedSandboxFromFragment", () => {
  it("writes every fragment file into the sandbox", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");

    await seedSandboxFromFragment(
      sandbox,
      makeFragment({
        files: {
          "app/page.tsx": "page",
          "/home/user/lib/utils.ts": "utils",
        },
      }),
    );

    expect(port.filesOf(sandbox.id)).toEqual({
      "/home/user/app/page.tsx": "page",
      "/home/user/lib/utils.ts": "utils",
    });
  });

  it("does nothing when there is no base fragment", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");

    await seedSandboxFromFragment(sandbox, null);

    expect(port.filesOf(sandbox.id)).toEqual({});
  });
});
