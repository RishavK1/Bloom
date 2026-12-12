import { describe, expect, it, vi } from "vitest";
import { auditDependencies, DependencyAuditError } from "../dependency-audit";

const lock = { packages: { "": { name: "private-project" }, "node_modules/next": {version:"16.5.1"} } };
describe("dependency advisory gate", () => {
  it("sends only package versions and accepts a successful empty result", async () => {
    const fetcher = vi.fn(async () => new Response("{}",{status:200}));
    await expect(auditDependencies(lock,fetcher)).resolves.toBeUndefined();
    const [url,options] = fetcher.mock.calls[0] as unknown as [string,RequestInit];
    expect(url).toBe("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk");
    expect(JSON.parse(String(options.body))).toEqual({next:["16.5.1"]});
    expect(options.headers).not.toHaveProperty("Authorization");
  });
  it("blocks findings without returning raw provider text", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      next:[{severity:"critical",title:"untrusted private output"}],
    })));
    await expect(auditDependencies(lock,fetcher)).rejects.toMatchObject({code:"DEPENDENCIES_VULNERABLE"});
    try { await auditDependencies(lock,fetcher); } catch(error) {
      expect(error).toBeInstanceOf(DependencyAuditError);
      expect(String(error)).not.toContain("private output");
    }
  });
  it.each(["offline","non-json","bad-shape","oversized"])("fails closed on %s", async mode => {
    const fetcher = vi.fn(async () => {
      if (mode==="offline") throw Error("secret network detail");
      return new Response(mode==="non-json" ? "<html>upstream error</html>" : mode==="oversized" ? " ".repeat(1024*1024+1) : '{"next":{}}');
    });
    await expect(auditDependencies(lock,fetcher)).rejects.toMatchObject({code:"DEPENDENCY_CHECK_UNAVAILABLE"});
  });
});
