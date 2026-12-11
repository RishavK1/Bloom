import type { Fragment, PrismaClient } from "@prisma/client";

import type { SandboxHandle } from "@/lib/ports/sandbox";

type FragmentDb = Pick<PrismaClient, "fragment">;

/**
 * Resolves the fragment a generation should build on.
 *
 * An explicit fragmentId is always scoped to the project, so a fragment from
 * another project can never be used as context. When no fragment is supplied,
 * the most recent fragment in the project wins.
 */
export async function resolveBaseFragment({
  db,
  projectId,
  fragmentId,
}: {
  db: FragmentDb;
  projectId: string;
  fragmentId?: string | null;
}): Promise<Fragment | null> {
  if (fragmentId) {
    return db.fragment.findFirst({
      where: {
        id: fragmentId,
        message: {
          projectId,
        },
      },
    });
  }

  return db.fragment.findFirst({
    where: {
      message: {
        projectId,
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/**
 * Converts a fragment's JSON `files` column into a plain path -> source map.
 * Invalid entries are ignored rather than failing a generation.
 */
export function fragmentFiles(
  fragment: Pick<Fragment, "files"> | null,
): Record<string, string> {
  const value = fragment?.files;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const files: Record<string, string> = {};

  for (const [path, content] of Object.entries(value)) {
    if (typeof content !== "string") {
      continue;
    }

    files[normalizeProjectPath(path)] = content;
  }

  return files;
}

/**
 * Normalizes sandbox absolute paths and legacy leading slashes to the relative
 * paths stored in `Fragment.files` and rendered by the file explorer.
 */
export function normalizeProjectPath(path: string): string {
  const normalized = path
    .replace(/^\/home\/user(?:\/|$)/, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
  if (
    !normalized || /[\0\\]/.test(normalized) ||
    normalized.split("/").some((segment) => segment === ".." || segment === ".")
  ) {
    throw new Error("Invalid project file path");
  }
  return normalized;
}

/**
 * Writes a base fragment's files into a freshly created sandbox. Returns the
 * normalized files that were written so callers can reuse them.
 */
export async function seedSandboxFromFragment(
  sandbox: Pick<SandboxHandle, "writeFiles">,
  fragment: Pick<Fragment, "files"> | null,
): Promise<Record<string, string>> {
  const files = fragmentFiles(fragment);

  if (Object.keys(files).length > 0) {
    await sandbox.writeFiles(files);
  }

  return files;
}
