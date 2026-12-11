import type { Fragment } from "@prisma/client";
import { seedSandboxFromFragment } from "@/lib/fragments";
import type { SandboxHandle } from "@/lib/ports/sandbox";
import { captureSnapshot } from "@/lib/snapshot";

/**
 * Restore into a fresh template, preserving intentional source deletions only
 * when the stored snapshot is complete. Legacy/touched-only fragments must
 * retain template files. Dependencies and excluded assets are never removed.
 */
export async function restoreFragment(
  sandbox: SandboxHandle,
  fragment: Pick<Fragment, "files" | "snapshotComplete"> | null,
): Promise<Record<string, string>> {
  let templateFiles: string[] = [];
  if (fragment?.snapshotComplete) {
    const template = await captureSnapshot(sandbox);
    if (!template.complete) {
      throw new Error("Cannot safely reconcile an incomplete template snapshot");
    }
    templateFiles = Object.keys(template.files);
  }
  const files = await seedSandboxFromFragment(sandbox, fragment);
  if (fragment?.snapshotComplete) {
    await sandbox.removeFiles(
      templateFiles.filter((path) => !Object.hasOwn(files, path))
        .map((path) => `/home/user/${path}`),
    );
  }
  return files;
}
