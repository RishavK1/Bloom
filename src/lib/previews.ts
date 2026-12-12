import type { Fragment, PrismaClient } from "@prisma/client";

import { e2bSandboxPort } from "@/lib/adapters/e2b-sandbox";
import { prisma } from "@/lib/db";
import { fragmentFiles } from "@/lib/fragments";
import { restoreFragment } from "@/lib/restore-fragment";
import { createLogger, type Logger } from "@/lib/logger";
import type { SandboxHandle, SandboxPort } from "@/lib/ports/sandbox";
import { checkPreviewHealth } from "@/lib/preview-health";
import { SandboxNotFoundError } from "@/lib/ports/sandbox";
import { installStarter, isStarterManifest, startStarterPreview } from "@/lib/starter";
import {
  previewStatus,
  type PreviewState,
  type PreviewStatus,
} from "@/lib/preview-status";
import {
  cleanupTemplateArtifacts,
  SANDBOX_TEMPLATE,
  SANDBOX_TIMEOUT_MS,
} from "@/lib/sandbox-template";

export type { PreviewState, PreviewStatus };
export { previewStatus };

export interface PreviewDeps {
  db: Pick<PrismaClient, "fragment">;
  sandboxPort: SandboxPort;
  logger: Logger;
  now: () => Date;
  checkHealth?: (sandbox: SandboxHandle) => Promise<boolean>;
}

/** How many paused sandboxes a user may keep before the oldest are released. */
export const KEPT_PREVIEWS_PER_USER = 3;

const defaultDeps: PreviewDeps = {
  db: prisma,
  sandboxPort: e2bSandboxPort,
  logger: createLogger({ base: { module: "previews" } }),
  now: () => new Date(),
};

/**
 * A preview is only worth resuming while its sandbox still exists. Paused
 * sandboxes persist, running ones expire after their timeout, and fragments
 * without a sandbox have to be relaunched from their stored files.
 */
function toPreviewState(
  fragment: Pick<
    Fragment,
    "id" | "sandboxId" | "sandboxUrl" | "sandboxExpiresAt" | "pausedAt"
  >,
  now: Date,
): PreviewState {
  return {
    fragmentId: fragment.id,
    sandboxId: fragment.sandboxId,
    sandboxUrl: fragment.sandboxUrl,
    sandboxExpiresAt: fragment.sandboxExpiresAt,
    pausedAt: fragment.pausedAt,
    status: previewStatus(fragment, now),
  };
}

async function findOwnedFragment({
  fragmentId,
  userId,
  deps,
}: {
  fragmentId: string;
  userId: string;
  deps: PreviewDeps;
}) {
  return deps.db.fragment.findFirst({
    where: {
      id: fragmentId,
      message: {
        project: {
          userId,
        },
      },
    },
  });
}

/**
 * Resumes a paused preview, or relaunches a dead one from the fragment's
 * stored files. Returns null when the fragment does not belong to the user.
 *
 * Waking one preview puts the user's other running previews to sleep first.
 * This is a resource-saving policy, not a cross-request concurrency lock.
 */
export async function ensurePreview({
  fragmentId,
  userId,
  deps = defaultDeps,
}: {
  fragmentId: string;
  userId: string;
  deps?: PreviewDeps;
}): Promise<PreviewState | null> {
  const fragment = await findOwnedFragment({ fragmentId, userId, deps });

  if (!fragment) {
    return null;
  }

  await pauseOtherPreviews({
    userId,
    exceptFragmentId: fragmentId,
    deps,
  });

  const state = await tryResume(fragment, deps) ?? await relaunchPreview(fragment, deps);
  // Reopening a retained fragment must not silently grow the user's sandbox
  // count beyond three. Reserve one slot for the preview just opened.
  if (state.status === "running") {
    await prunePreviews({ userId, exceptFragmentId: fragmentId, deps });
  }
  return state;
}

/**
 * Reconnects to a sandbox that should still exist and refreshes its lifetime.
 * Returns null when the sandbox is gone, so the caller can relaunch it.
 */
async function tryResume(
  fragment: Fragment,
  deps: PreviewDeps,
): Promise<PreviewState | null> {
  if (!fragment.sandboxId) {
    return null;
  }

  try {
    const handle = await deps.sandboxPort.connect(fragment.sandboxId, {
      timeoutMs: SANDBOX_TIMEOUT_MS,
    });
    await handle.setTimeout(SANDBOX_TIMEOUT_MS);
    const healthy = await (deps.checkHealth ?? checkPreviewHealth)(handle);

    const sandboxExpiresAt = new Date(deps.now().getTime() + SANDBOX_TIMEOUT_MS);

    const updated = await deps.db.fragment.updateMany({
      where: {
        id: fragment.id,
        sandboxId: fragment.sandboxId,
      },
      data: {
        pausedAt: null,
        sandboxExpiresAt,
      },
    });
    if (updated.count === 0) {
      const current = await deps.db.fragment.findFirst({ where: { id: fragment.id } });
      return current ? toPreviewState(current, deps.now()) : {
        ...toPreviewState(fragment, deps.now()), status: "unavailable",
      };
    }

    deps.logger.info("preview resumed", {
      fragmentId: fragment.id,
      sandboxId: fragment.sandboxId,
    });

    const state = toPreviewState(
      {
        ...fragment,
        pausedAt: null,
        sandboxExpiresAt,
      },
      deps.now(),
    );
    return healthy ? state : { ...state, status: "unavailable" };
  } catch (error) {
    if (!(error instanceof SandboxNotFoundError)) throw error;
    deps.logger.warn("preview resume failed; relaunching from snapshot", {
      fragmentId: fragment.id,
      sandboxId: fragment.sandboxId,
      error: error instanceof Error ? error.message : String(error),
    });

    return null;
  }
}

/**
 * Builds a new sandbox from the fragment's stored files. Parallel opens are
 * resolved with a compare-and-swap on `sandboxId`: the loser kills the sandbox
 * it just created and reports the winner's state.
 */
async function relaunchPreview(
  fragment: Fragment,
  deps: PreviewDeps,
): Promise<PreviewState> {
  const files = fragmentFiles(fragment);

  if (Object.keys(files).length === 0) {
    deps.logger.warn("preview cannot be relaunched without files", {
      fragmentId: fragment.id,
    });

    return {
      ...toPreviewState(fragment, deps.now()),
      status: "unavailable",
    };
  }

  const sandbox = await deps.sandboxPort.create(SANDBOX_TEMPLATE, {
    timeoutMs: SANDBOX_TIMEOUT_MS,
  });

  try {
    await sandbox.prepareManagedWorkspace();
    await cleanupTemplateArtifacts(sandbox, deps.logger);
    await restoreFragment(sandbox, fragment);
    if (isStarterManifest(files["package.json"])) {
      await installStarter(sandbox);
    }
    await startStarterPreview(sandbox);
    const healthy = await (deps.checkHealth ?? checkPreviewHealth)(sandbox);

    const sandboxUrl = sandbox.getUrl(3000);
    const sandboxExpiresAt = new Date(deps.now().getTime() + SANDBOX_TIMEOUT_MS);

    const claimed = await deps.db.fragment.updateMany({
      where: {
        id: fragment.id,
        sandboxId: fragment.sandboxId,
      },
      data: {
        sandboxId: sandbox.id,
        sandboxUrl,
        sandboxExpiresAt,
        pausedAt: null,
      },
    });

    if (claimed.count === 0) {
      await deps.sandboxPort.kill(sandbox.id).catch(() => undefined);

      const current = await deps.db.fragment.findFirst({
        where: { id: fragment.id },
      });

      deps.logger.info("preview relaunch lost a race; kept the current sandbox", {
        fragmentId: fragment.id,
      });

      return toPreviewState(current ?? fragment, deps.now());
    }

    deps.logger.info("preview relaunched from snapshot", {
      fragmentId: fragment.id,
      sandboxId: sandbox.id,
      fileCount: Object.keys(files).length,
    });

    const state = toPreviewState(
      {
        ...fragment,
        sandboxId: sandbox.id,
        sandboxUrl,
        sandboxExpiresAt,
        pausedAt: null,
      },
      deps.now(),
    );
    return healthy ? state : { ...state, status: "unavailable" };
  } catch (error) {
    await deps.sandboxPort.kill(sandbox.id).catch(() => undefined);
    throw error;
  }
}

/**
 * Pauses every other running preview the user owns. Failures are logged and
 * ignored: a preview that cannot be paused must not break generation.
 */
export async function pauseOtherPreviews({
  userId,
  exceptFragmentId,
  deps = defaultDeps,
}: {
  userId: string;
  exceptFragmentId?: string;
  deps?: PreviewDeps;
}): Promise<string[]> {
  const paused: string[] = [];

  try {
    const others = await deps.db.fragment.findMany({
      where: {
        sandboxId: { not: null },
        pausedAt: null,
        ...(exceptFragmentId ? { id: { not: exceptFragmentId } } : {}),
        message: {
          project: {
            userId,
          },
        },
      },
      select: {
        id: true,
        sandboxId: true,
      },
    });

    for (const other of others) {
      if (!other.sandboxId) {
        continue;
      }

      try {
        await deps.sandboxPort.pause(other.sandboxId);
        await deps.db.fragment.updateMany({
          where: {
            id: other.id,
            sandboxId: other.sandboxId,
          },
          data: {
            pausedAt: deps.now(),
          },
        });
        paused.push(other.id);
      } catch (error) {
        deps.logger.warn("preview pause failed", {
          fragmentId: other.id,
          sandboxId: other.sandboxId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } catch (error) {
    deps.logger.warn("preview pause query failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return paused;
}

/**
 * Releases sandboxes beyond the newest N for a user. The fragments keep their
 * files, so a released preview is still relaunchable from its snapshot.
 */
export async function prunePreviews({
  userId,
  keep = KEPT_PREVIEWS_PER_USER,
  exceptFragmentId,
  deps = defaultDeps,
}: {
  userId: string;
  keep?: number;
  exceptFragmentId?: string;
  deps?: PreviewDeps;
}): Promise<string[]> {
  const released: string[] = [];

  try {
    const stale = await deps.db.fragment.findMany({
      where: {
        sandboxId: { not: null },
        ...(exceptFragmentId ? { id: { not: exceptFragmentId } } : {}),
        message: {
          project: {
            userId,
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: Math.max(0, keep - (exceptFragmentId ? 1 : 0)),
      select: {
        id: true,
        sandboxId: true,
      },
    });

    for (const fragment of stale) {
      if (!fragment.sandboxId) {
        continue;
      }

      try {
        await deps.sandboxPort.kill(fragment.sandboxId);
      } catch (error) {
        if (!(error instanceof SandboxNotFoundError)) {
          deps.logger.warn("preview release failed", {
            fragmentId: fragment.id,
            sandboxId: fragment.sandboxId,
            error: error instanceof Error ? error.message : String(error),
          });
          // Preserve the id so a later cleanup can retry the release.
          continue;
        }
      }

      await deps.db.fragment.updateMany({
        where: {
          id: fragment.id,
          sandboxId: fragment.sandboxId,
        },
        data: {
          sandboxId: null,
          sandboxUrl: null,
          sandboxExpiresAt: null,
          pausedAt: null,
        },
      });
      released.push(fragment.id);
    }
  } catch (error) {
    deps.logger.warn("preview prune query failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return released;
}

/** Kills every sandbox belonging to a project, used before deleting it. */
export async function releaseProjectPreviews({
  projectId,
  deps = defaultDeps,
}: {
  projectId: string;
  deps?: PreviewDeps;
}): Promise<void> {
  let releaseFailed = false;
  try {
    const fragments = await deps.db.fragment.findMany({
      where: {
        sandboxId: { not: null },
        message: {
          projectId,
        },
      },
      select: {
        id: true,
        sandboxId: true,
      },
    });

    for (const fragment of fragments) {
      if (!fragment.sandboxId) {
        continue;
      }

      try {
        await deps.sandboxPort.kill(fragment.sandboxId);
      } catch (error) {
        if (error instanceof SandboxNotFoundError) continue;
        releaseFailed = true;
        deps.logger.warn("project preview release failed", {
          projectId,
          sandboxId: fragment.sandboxId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } catch (error) {
    deps.logger.warn("project preview release query failed", {
      projectId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  if (releaseFailed) throw new Error("Preview cleanup failed. Please retry deleting the project.");
}

/** Runs after a successful generation: sleep the old preview, keep only N. */
export async function settleGenerationPreviews({
  userId,
  fragmentId,
  deps = defaultDeps,
}: {
  userId: string;
  fragmentId: string;
  deps?: PreviewDeps;
}): Promise<void> {
  await pauseOtherPreviews({ userId, exceptFragmentId: fragmentId, deps });
  await prunePreviews({ userId, deps });
}
