import type { SandboxHandle } from "@/lib/ports/sandbox";
import { normalizeProjectPath } from "@/lib/fragments";

export interface SnapshotOptions {
  root?: string;
  maxFiles?: number;
  maxTotalBytes?: number;
  maxFileBytes?: number;
}

export interface SnapshotResult {
  files: Record<string, string>;
  complete: boolean;
  skipped: string[];
  totalBytes: number;
}

const DEFAULT_ROOT = "/home/user";
const DEFAULT_MAX_FILES = 500;
const DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;

const EXCLUDED_DIRECTORIES = [
  "node_modules",
  ".next",
  ".git",
  ".turbo",
  ".cache",
  ".npm",
  ".yarn",
  ".pnpm-store",
  ".vercel",
  ".vscode",
  ".idea",
  "dist",
  "build",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  // Stale duplicate left in the current E2B template build; the server runs
  // from /home/user, so this copy is never served.
  "nextjs-app",
] as const;

const EXCLUDED_SEGMENTS = new Set<string>(EXCLUDED_DIRECTORIES);

const EXCLUDED_BASENAMES = new Set([
  "AGENTS.md",
  "agents.md",
  "CLAUDE.md",
  "claude.md",
  ".DS_Store",
  ".bash_logout",
  ".bashrc",
  ".profile",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
]);

const EXCLUDED_EXTENSIONS = new Set([
  ".tsbuildinfo",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".mp3",
  ".mp4",
  ".mov",
  ".webm",
]);

function isEnvFile(name: string): boolean {
  return /^\.env(\..+)?$/.test(name);
}

export function shouldExcludeSnapshotPath(relativePath: string): boolean {
  const segments = relativePath.split("/").filter(Boolean);
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
    return true;
  }

  const basename = segments[segments.length - 1] ?? "";

  if (
    EXCLUDED_BASENAMES.has(basename) ||
    basename.startsWith(".wh.") ||
    isEnvFile(basename)
  ) {
    return true;
  }

  const extensionIndex = basename.lastIndexOf(".");
  if (extensionIndex > 0) {
    const extension = basename.slice(extensionIndex).toLowerCase();
    if (EXCLUDED_EXTENSIONS.has(extension)) {
      return true;
    }
  }

  return false;
}

function toRelativePath(absolutePath: string, root: string): string {
  const normalizedRoot = root.replace(/\/+$/, "");

  if (absolutePath === normalizedRoot) {
    return "";
  }

  if (absolutePath.startsWith(`${normalizedRoot}/`)) {
    return absolutePath.slice(normalizedRoot.length + 1);
  }

  return normalizeProjectPath(absolutePath);
}

/**
 * Captures the source tree of a sandbox after a generation.
 *
 * The snapshot is what later iterations, relaunches and exports build from, so
 * it excludes dependencies, build output, secrets and binaries, and is capped
 * so a single run cannot write an unbounded JSON document into Postgres.
 */
export async function captureSnapshot(
  sandbox: Pick<SandboxHandle, "listFiles" | "readFile">,
  options: SnapshotOptions = {},
): Promise<SnapshotResult> {
  const root = options.root ?? DEFAULT_ROOT;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

  const entries = await sandbox.listFiles(root, {
    excludeDirectories: EXCLUDED_DIRECTORIES,
  });

  const candidates = entries
    .filter((entry) => entry.type === "file")
    .map((entry) => ({
      absolutePath: entry.path,
      relativePath: toRelativePath(entry.path, root),
      size: entry.size,
    }))
    .filter(
      (entry) =>
        entry.relativePath.length > 0 &&
        !shouldExcludeSnapshotPath(entry.relativePath),
    )
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const files: Record<string, string> = {};
  const skipped: string[] = [];
  let totalBytes = 0;
  let fileCount = 0;
  let complete = true;

  for (const candidate of candidates) {
    if (fileCount >= maxFiles) {
      complete = false;
      skipped.push(candidate.relativePath);
      continue;
    }

    if (candidate.size !== undefined && candidate.size > maxFileBytes) {
      complete = false;
      skipped.push(candidate.relativePath);
      continue;
    }

    if (totalBytes + (candidate.size ?? 0) > maxTotalBytes) {
      complete = false;
      skipped.push(candidate.relativePath);
      continue;
    }

    try {
      const content = await sandbox.readFile(candidate.absolutePath);
      const bytes = Buffer.byteLength(content, "utf8");

      if (bytes > maxFileBytes || totalBytes + bytes > maxTotalBytes) {
        complete = false;
        skipped.push(candidate.relativePath);
        continue;
      }

      files[candidate.relativePath] = content;
      totalBytes += bytes;
      fileCount += 1;
    } catch {
      complete = false;
      skipped.push(candidate.relativePath);
    }
  }

  return {
    files,
    complete,
    skipped,
    totalBytes,
  };
}
