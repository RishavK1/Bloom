import { normalizeProjectPath } from "@/lib/fragments";
import { shouldExcludeSnapshotPath } from "@/lib/snapshot";

const PRIVATE_SEGMENTS = new Set([".ssh", ".aws", ".config", ".gnupg"]);
const PRIVATE_FILES = new Set([".npmrc", ".pypirc", ".netrc", "id_rsa", "id_ed25519", "credentials"]);

/** Bounded, source-only boundary shared by ZIP exports and public snapshots. */
export function selectSourceFiles(
  value: unknown,
  options: { maxFiles?: number; maxFileBytes?: number; maxTotalBytes?: number } = {},
) {
  // Dangerous prototype keys are rejected below. Keep a plain object so the
  // public source snapshot can cross React's server/client boundary.
  const files: Record<string, string> = {};
  let omittedFiles = 0;
  let totalBytes = 0;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { files, omittedFiles, totalBytes };
  }
  const seen = new Set<string>();
  for (const [rawPath, content] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
    try {
      const path = normalizeProjectPath(rawPath);
      const segments = path.split("/");
      const lowerSegments = segments.map((segment) => segment.toLowerCase());
      const bytes = typeof content === "string" ? Buffer.byteLength(content, "utf8") : Infinity;
      if (
        typeof content !== "string" || Buffer.byteLength(path, "utf8") > 1024 ||
        /[\x00-\x1f\x7f:]/.test(path) ||
        segments.some((segment) => !segment || /[. ]$/.test(segment) || segment === "__proto__" || segment === "constructor" || segment === "prototype") ||
        shouldExcludeSnapshotPath(path.toLowerCase()) ||
        lowerSegments.some((segment) => PRIVATE_SEGMENTS.has(segment) || PRIVATE_FILES.has(segment)) ||
        /\.(pem|key|p12|pfx)$/i.test(path) || seen.has(path.toLowerCase()) ||
        Object.keys(files).length >= (options.maxFiles ?? 500) ||
        bytes > (options.maxFileBytes ?? 512 * 1024) ||
        totalBytes + bytes > (options.maxTotalBytes ?? 2 * 1024 * 1024)
      ) {
        omittedFiles++;
        continue;
      }
      files[path] = content;
      seen.add(path.toLowerCase());
      totalBytes += bytes;
    } catch { omittedFiles++; }
  }
  return { files, omittedFiles, totalBytes };
}
