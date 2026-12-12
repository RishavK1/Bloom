import { createHash } from "node:crypto";
import { z } from "zod";
import { selectSourceFiles } from "@/lib/source-files";

export const PUBLISH_MAX_BYTES = 3 * 1024 * 1024;
export const PUBLISH_MAX_FILE_BYTES = 512 * 1024;
export const PUBLISH_MAX_FILES = 500;
const entrySchema = z.object({
  file: z.string().min(1).max(240),
  data: z.string().max(Math.ceil(PUBLISH_MAX_FILE_BYTES / 3) * 4),
}).strict();
const bundleSchema = z.object({
  version: z.literal(1),
  files: z.array(entrySchema).min(1).max(PUBLISH_MAX_FILES),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  lockHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type PublishFile = z.infer<typeof entrySchema>;
export type PublishBundle = z.infer<typeof bundleSchema>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const privateNames = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|credentials|id_rsa|id_ed25519|vercel\.json)$/i;
const privateDirs = /^(?:node_modules|\.next|\.git|\.vercel|\.ssh|\.aws|\.config|\.gnupg|nextjs-app|dist|coverage)$/i;
const allowedDotNames = new Set([".gitignore", ".eslintrc.json", ".well-known"]);

export function assertPublishPath(path: string) {
  const segments = path.split("/");
  if (
    path.length > 240 || !/^[\p{L}\p{N}_@./()[\] -]+$/u.test(path) ||
    segments.some(segment => !segment || segment === "." || segment === ".." ||
      /[. ]$/.test(segment) || privateNames.test(segment) || privateDirs.test(segment) ||
      ["__proto__", "prototype", "constructor"].includes(segment) ||
      (segment.startsWith(".") && !allowedDotNames.has(segment))) ||
    /\.(?:pem|key|p12|pfx)$/i.test(path) ||
    path.toLowerCase().startsWith("public/.well-known/bloom-publication")
  ) throw new Error("This version contains a file that cannot be published safely.");
}

function parseFiles(value: unknown): PublishFile[] {
  const entries = z.array(entrySchema).min(1).max(PUBLISH_MAX_FILES).parse(value);
  let total = 0;
  const seen = new Set<string>();
  for (const entry of entries) {
    assertPublishPath(entry.file);
    const key = entry.file.toLowerCase();
    const bytes = Buffer.from(entry.data, "base64");
    if (seen.has(key) || bytes.toString("base64") !== entry.data ||
      bytes.length > PUBLISH_MAX_FILE_BYTES || (total += bytes.length) > PUBLISH_MAX_BYTES) {
      throw new Error("Invalid or oversized deployment bundle.");
    }
    seen.add(key);
  }
  return entries.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}

const stringMap = z.record(z.string());
function dependencyMaps(value: Record<string, unknown>) {
  return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].map(key => {
    const parsed = stringMap.parse(value[key] ?? {});
    return Object.fromEntries(Object.entries(parsed).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
}

function inspectLock(files: PublishFile[]): string {
  const text = (path: string) => {
    const entry = files.find(file => file.file === path);
    return entry ? Buffer.from(entry.data, "base64").toString("utf8") : null;
  };
  const rawLock = text("package-lock.json");
  const rawManifest = text("package.json");
  if (!rawLock || !rawManifest) throw new Error("A complete npm lockfile and package manifest are required for publishing.");
  const manifest = z.record(z.unknown()).parse(JSON.parse(rawManifest));
  const lock = z.object({
    lockfileVersion: z.literal(3),
    packages: z.record(z.record(z.unknown())),
  }).passthrough().parse(JSON.parse(rawLock));
  if (!lock.packages[""] || manifest.workspaces || manifest.overrides ||
    JSON.stringify(dependencyMaps(manifest)) !== JSON.stringify(dependencyMaps(lock.packages[""]))) {
    throw new Error("The package manifest and lockfile must match; workspaces and overrides are not supported.");
  }
  if (!text("app/page.tsx") && !text("src/app/page.tsx") && !text("app/page.jsx") && !text("src/app/page.jsx")) {
    throw new Error("This version does not contain a Next.js website entry page.");
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    if (entry.inBundle === true && !entry.resolved && !entry.integrity && !entry.link) {
      // npm bundles these bytes inside the parent artifact. They are covered
      // by that parent's pinned digest, not a separate download.
      const boundary = path.lastIndexOf("/node_modules/");
      const parent = boundary > 0 ? lock.packages[path.slice(0, boundary)] : null;
      const name = boundary > 0 ? path.slice(boundary + "/node_modules/".length) : "";
      if (parent && typeof parent.resolved === "string" && typeof parent.integrity === "string" &&
        Array.isArray(parent.bundleDependencies) && parent.bundleDependencies.includes(name) &&
        typeof entry.version === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(entry.version)) continue;
      throw new Error("Bundled dependencies must be covered by a pinned parent artifact.");
    }
    if (entry.link || typeof entry.resolved !== "string" || typeof entry.integrity !== "string") {
      throw new Error("Every dependency must have a pinned registry artifact and integrity digest.");
    }
    const url = new URL(entry.resolved);
    if (url.protocol !== "https:" || url.hostname !== "registry.npmjs.org" || url.port ||
      url.username || url.password || url.search || url.hash || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(entry.integrity)) {
      throw new Error("Only integrity-pinned packages from the official npm registry are supported.");
    }
  }
  // An operator must review this exact lock and its transitive package artifacts
  // before its hash is approved. This validator is NOT a malware/security scan.
  return sha(rawLock);
}

function buildBundle(files: PublishFile[]): PublishBundle {
  return { version: 1, files, hash: sha(JSON.stringify({ version: 1, files })), lockHash: inspectLock(files) };
}

/** Fails closed: never turn a partial source export into a production deployment. */
export function preparePublishBundle(input: { snapshotComplete: boolean; source: unknown; entries: unknown }): PublishBundle {
  if (!input.snapshotComplete) throw new Error("This source snapshot is incomplete. Generate a new version before publishing.");
  const selected = selectSourceFiles(input.source);
  if (selected.omittedFiles || !Object.keys(selected.files).length) throw new Error("This source snapshot contains unsupported or private files.");
  const files = parseFiles(input.entries);
  const byPath = new Map(files.map(file => [file.file, file.data]));
  for (const [path, content] of Object.entries(selected.files)) {
    if (byPath.get(path) !== Buffer.from(content).toString("base64")) {
      throw new Error("The sandbox source has changed since this version was saved. Generate a new version before publishing.");
    }
  }
  // Only the selected source, its lock, and bounded public assets may be added.
  for (const file of files) {
    if (!Object.hasOwn(selected.files, file.file) && file.file !== "package-lock.json" && !file.file.startsWith("public/")) {
      throw new Error("The sandbox contains source not present in the selected version.");
    }
  }
  return buildBundle(files);
}

/** Revalidates immutable database content immediately before provider submission. */
export function validatePublishBundle(value: unknown): PublishBundle {
  const stored = bundleSchema.parse(value);
  const current = buildBundle(parseFiles(stored.files));
  if (stored.hash !== current.hash || stored.lockHash !== current.lockHash) throw new Error("Deployment bundle integrity check failed.");
  return current;
}
