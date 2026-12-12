import type { SandboxHandle } from "@/lib/ports/sandbox";

// Probe inside the sandbox rather than fetching a URL read from the database.
// There is no user-controlled address, shell interpolation or SSRF target.
export const PREVIEW_HEALTH_COMMAND =
  "curl --silent --output /dev/null --write-out '%{http_code}' --max-time 15 --retry 4 --retry-delay 1 --retry-max-time 60 --retry-connrefused http://127.0.0.1:3000";

export async function checkPreviewHealth(
  sandbox: Pick<SandboxHandle, "run">,
): Promise<boolean> {
  try {
    const result = await sandbox.run(PREVIEW_HEALTH_COMMAND, { timeoutMs: 90000 });
    return result.exitCode === 0 && /^[23]\d{2}$/.test(result.stdout.trim());
  } catch {
    return false;
  }
}
