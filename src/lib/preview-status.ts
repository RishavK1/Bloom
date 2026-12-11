/**
 * Client-safe preview state helpers. This module deliberately has no database
 * or provider imports so the browser can reason about a fragment's preview.
 */
import type { Fragment } from "@prisma/client";

export type PreviewStatus = "running" | "paused" | "expired" | "unavailable";

export interface PreviewState {
  fragmentId: string;
  sandboxId: string | null;
  sandboxUrl: string | null;
  sandboxExpiresAt: Date | null;
  pausedAt: Date | null;
  status: PreviewStatus;
}

/**
 * A preview is only worth resuming while its sandbox still exists. Paused
 * sandboxes persist, running ones expire after their timeout, and fragments
 * without a sandbox have to be relaunched from their stored files.
 */
export function previewStatus(
  fragment: Pick<Fragment, "sandboxId" | "pausedAt" | "sandboxExpiresAt">,
  now: Date = new Date(),
): PreviewStatus {
  if (!fragment.sandboxId) {
    return "unavailable";
  }

  if (fragment.pausedAt) {
    return "paused";
  }

  if (
    fragment.sandboxExpiresAt &&
    fragment.sandboxExpiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }

  return "running";
}

/** True when the preview cannot be shown without waking the sandbox first. */
export function previewNeedsWake(
  fragment: Pick<Fragment, "sandboxId" | "pausedAt" | "sandboxExpiresAt">,
  now: Date = new Date(),
): boolean {
  return previewStatus(fragment, now) !== "running";
}
