import { describe, expect, it, vi } from "vitest";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";
import { installStarter, starterFiles, STARTER_LOCK_HASH } from "../starter";
import { createHash } from "node:crypto";
import { preparePublishBundle } from "../publish-bundle";
vi.mock("../dependency-audit", () => ({auditDependencies:vi.fn(async () => undefined)}));

describe("platform-managed starter", () => {
  it("pins the exact manifest and every artifact, with no root lifecycle hooks", () => {
    const files = starterFiles();
    const pkg = JSON.parse(files["package.json"]);
    const lock = JSON.parse(files["package-lock.json"]);
    expect(createHash("sha256").update(files["package-lock.json"]).digest("hex")).toBe(STARTER_LOCK_HASH);
    expect(pkg.dependencies.next).toBe("16.5.1");
    expect(pkg.scripts).toEqual({dev:"next dev --turbopack",build:"next build",start:"next start",typecheck:"tsc --noEmit"});
    expect(lock.packages[""].dependencies).toEqual(pkg.dependencies);
    for (const entry of Object.values(lock.packages).slice(1) as {resolved:string;integrity:string;inBundle?:boolean}[]) {
      if (entry.inBundle) continue;
      expect(entry.resolved).toMatch(/^https:\/\/registry\.npmjs\.org\//);
      expect(entry.integrity).toMatch(/^sha512-/);
    }
    const source: Record<string,string> = {...files,"app/page.tsx":"export default function Page(){return null}"};
    const storedSource = Object.fromEntries(Object.entries(source).filter(([file]) => file !== "package-lock.json"));
    expect(preparePublishBundle({source:storedSource,snapshotComplete:true,entries:Object.entries(source).map(([file,text]) => ({
      file,data:Buffer.from(text).toString("base64"),
    }))}).lockHash).toBe(STARTER_LOCK_HASH);
  });
  it("allows only the sandbox's exact external dev hostname, without broad origin bypasses", async () => {
    const sandbox=await createFakeSandboxPort().create("template");
    const run=vi.spyOn(sandbox,"run").mockResolvedValue({exitCode:0,stdout:"",stderr:""});
    const {startStarterPreview}=await import("../starter");
    await startStarterPreview(sandbox);
    expect(starterFiles()["next.config.ts"]).toContain("allowedDevOrigins");
    expect(starterFiles()["next.config.ts"]).toContain("BLOOM_PREVIEW_HOST");
    expect(run).toHaveBeenCalledWith(expect.stringContaining(new URL(sandbox.getUrl(3000)).hostname));
    expect(starterFiles()["next.config.ts"]).not.toContain("*.e2b");
  });
  it("replaces legacy dependency/build files without changing application code", async () => {
    const sandbox = await createFakeSandboxPort().create("template");
    await sandbox.writeFiles({"app/page.tsx":"user source","next.config.js":"legacy config"});
    const run = vi.spyOn(sandbox,"run").mockResolvedValue({exitCode:0,stdout:"",stderr:""});
    await installStarter(sandbox);
    expect(await sandbox.readFile("/home/user/app/page.tsx")).toBe("user source");
    expect(await sandbox.readFile("/home/user/package.json")).toBe(starterFiles()["package.json"]);
    expect(run).toHaveBeenCalledWith(expect.stringContaining("npm ci --ignore-scripts"),expect.anything());
    expect(run).toHaveBeenCalledWith(expect.stringContaining("--userconfig=/dev/null"),expect.anything());
  });
  it("fails closed when installation fails", async () => {
    const sandbox = await createFakeSandboxPort().create("template");
    vi.spyOn(sandbox,"run").mockResolvedValue({exitCode:1,stdout:"private output",stderr:"private output"});
    await expect(installStarter(sandbox)).rejects.toThrow("starter");
  });
});
