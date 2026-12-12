import { z } from "zod";

export class DependencyAuditError extends Error {
  constructor(public readonly code: "DEPENDENCIES_VULNERABLE" | "DEPENDENCY_CHECK_UNAVAILABLE") {
    super(code === "DEPENDENCIES_VULNERABLE"
      ? "This version has dependency security findings. Update its dependencies before publishing."
      : "Dependency security checks are temporarily unavailable. Please try again later.");
  }
}
const lockSchema = z.object({ packages:z.record(z.object({version:z.string().optional()}).passthrough()) });
const responseSchema = z.record(z.array(z.object({
  severity:z.enum(["info","low","moderate","high","critical"]),
}).passthrough()));

/** Advisory lookup only. This is not a source-code review or malware scan. */
export async function auditDependencies(value: unknown, fetcher: typeof fetch = fetch): Promise<void> {
  try {
    const lock = lockSchema.parse(value);
    const versions: Record<string,string[]> = Object.create(null);
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path) continue;
      const name = path.split("node_modules/").pop()!;
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name) || !entry.version) throw Error("Invalid package");
      (versions[name] ??= []).push(entry.version);
    }
    const response = await fetcher("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(versions),
      signal:AbortSignal.timeout(15000),cache:"no-store",redirect:"error",
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > 1024*1024) {
      await response.body?.cancel();
      throw Error("Advisory lookup failed");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 1024*1024) throw Error("Oversized advisory response");
        chunks.push(part.value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const result = responseSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (Object.values(result).some(findings => findings.length)) throw new DependencyAuditError("DEPENDENCIES_VULNERABLE");
  } catch(error) {
    if (error instanceof DependencyAuditError) throw error;
    throw new DependencyAuditError("DEPENDENCY_CHECK_UNAVAILABLE");
  }
}
