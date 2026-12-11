import type { Logger } from "@/lib/logger";
import type { SandboxHandle } from "@/lib/ports/sandbox";

/** E2B template every Bloom sandbox is built from. */
export const SANDBOX_TEMPLATE = "vibe-test-rishav2";

/** Sandbox lifetime, refreshed whenever a preview is opened. */
export const SANDBOX_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * The current template build still carries a `nextjs-app/` copy of the app
 * plus the overlay whiteout used to delete it. The dev server runs from
 * /home/user, so the copy is dead weight in snapshots and disk usage. Remove
 * it only when the real app is present at the root.
 */
export async function cleanupTemplateArtifacts(
  sandbox: SandboxHandle,
  logger: Logger,
): Promise<void> {
  try {
    const result = await sandbox.run(
      "if [ -f /home/user/package.json ] && [ -f /home/user/nextjs-app/package.json ]; then rm -rf /home/user/nextjs-app /home/user/.wh.nextjs-app; fi",
    );

    if (result.exitCode !== 0) {
      logger.warn("template cleanup exited non-zero", {
        exitCode: result.exitCode,
        stderr: result.stderr,
      });
    }
  } catch (error) {
    logger.warn("template cleanup failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
