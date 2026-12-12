import type { Fragment } from "@prisma/client";
import type { SandboxPort } from "@/lib/ports/sandbox";
import { preparePublishBundle, PUBLISH_MAX_BYTES, PUBLISH_MAX_FILE_BYTES, PUBLISH_MAX_FILES, assertPublishPath } from "@/lib/publish-bundle";
import { selectSourceFiles } from "@/lib/source-files";

/** Only reads bytes in the selected sandbox. No install, build, config evaluation or credential access. */
export async function capturePublishBundle(
  fragment: Pick<Fragment, "files" | "snapshotComplete" | "sandboxId">,
  sandboxPort: SandboxPort,
) {
  if (!fragment.snapshotComplete || !fragment.sandboxId) {
    throw new Error("This version has no complete retained sandbox. Generate a new version before publishing.");
  }
  const source = selectSourceFiles(fragment.files);
  if (source.omittedFiles || !Object.keys(source.files).length) throw new Error("This version contains unsupported source files.");
  Object.keys(source.files).forEach(assertPublishPath);
  const sandbox = await sandboxPort.connect(fragment.sandboxId);
  const script = `
const fs = require("node:fs"), path = require("node:path");
const root = "/home/user";
const names = new Set(${JSON.stringify([...Object.keys(source.files), "package-lock.json"])});
let visited = 0;
function check(name) {
  if (++visited > 2000 || name.length > 240 || name.split("/").length > 16 ||
      name.split("/").some(part => /^\\.env(?:\\.|$)/i.test(part) || [".npmrc", ".netrc", ".ssh", ".aws", ".config", ".gnupg", "credentials"].includes(part.toLowerCase())) ||
      /\\.(pem|key|p12|pfx)$/i.test(name)) throw Error("Private or unsupported file");
  const full = path.join(root, name);
  if (!full.startsWith(root + "/") || fs.realpathSync(full) !== full || fs.lstatSync(full).isSymbolicLink()) throw Error("Unsafe file");
  return full;
}
function walk(name) {
  const full = check(name), stat = fs.lstatSync(full);
  if (stat.isDirectory()) {
    for (const part of fs.readdirSync(full)) walk(name + "/" + part);
  } else if (stat.isFile()) {
    names.add(name);
    if (names.size > ${PUBLISH_MAX_FILES}) throw Error("Too many files");
  } else throw Error("Unsupported file");
}
if (fs.existsSync(root + "/public")) walk("public");
let total = 0;
const entries = [...names].sort().map(file => {
  const full = check(file), stat = fs.lstatSync(full);
  if (!stat.isFile() || stat.size > ${PUBLISH_MAX_FILE_BYTES} || (total += stat.size) > ${PUBLISH_MAX_BYTES}) throw Error("Bundle too large");
  const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const data = fs.readFileSync(fd);
    if (data.length !== stat.size) throw Error("File changed");
    return {file, data: data.toString("base64")};
  } finally { fs.closeSync(fd); }
});
process.stdout.write(JSON.stringify(entries));`;
  const result = await sandbox.run(`node -e '${script.replace(/'/g, "'\\''")}'`);
  if (result.exitCode !== 0 || result.stdout.length > 5 * 1024 * 1024) {
    // Do not expose arbitrary sandbox stderr (it may contain source or secrets).
    throw new Error("The deployment files could not be captured safely. Generate a new version and try again.");
  }
  return preparePublishBundle({ source: source.files, snapshotComplete: true, entries: JSON.parse(result.stdout) });
}
