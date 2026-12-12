import { describe, expect, it, vi } from "vitest";
import { createVercelPublishingPort } from "../adapters/vercel-publishing";
import { starterFiles } from "../starter";
import { preparePublishBundle } from "../publish-bundle";

const name = "bloom-site-123456781234123412341234567890ab-0";
const project = { id: "prj_generated", name, accountId: "team_sites", autoExposeSystemEnvs: false, oidcTokenConfig: { enabled: false } };
function setup(responses: Array<{ body?: unknown; status?: number }>) {
  const fetcher = vi.fn().mockImplementation(async () => {
    const response = responses.shift();
    if (!response) throw new Error("unexpected network request");
    return new Response(JSON.stringify(response.body ?? {}), { status: response.status ?? 200 });
  });
  const port = createVercelPublishingPort({ token: "PRIVATE_PROVIDER_TOKEN", teamId: "team_sites", controlProjectId: "prj_bloom", fetcher });
  return { port, fetcher };
}
describe("isolated Vercel adapter", () => {
  it("tells Vercel the managed starter's actual Next.js output directory", async () => {
    const files: Record<string,string>={...starterFiles(),"app/page.tsx":"export default function Page(){return null}"};
    const source=Object.fromEntries(Object.entries(files).filter(([path])=>path!=="package-lock.json"));
    const bundle=preparePublishBundle({source,snapshotComplete:true,entries:Object.entries(files).map(([file,text])=>({file,data:Buffer.from(text).toString("base64")}))});
    const runId="12345678-1234-1234-1234-1234567890ab";
    const {port,fetcher}=setup([
      {body:project},{body:{envs:[]}},{body:{data:[]}},
      {body:{id:"dpl_site",projectId:project.id,readyState:"BUILDING",url:"site.vercel.app",meta:{bloomRunId:runId},alias:[]}},
    ]);
    await port.deploy(project.id,name,runId,bundle);
    const body=JSON.parse(fetcher.mock.calls[3][1].body);
    expect(body.projectSettings.outputDirectory).toBe("dist");
    expect(files["next.config.ts"]).toContain('distDir: "dist"');
  });
  it("creates a separate project with no git connection or application secrets", async () => {
    const { port, fetcher } = setup([{ body: project }]);
    expect(await port.createProject(name)).toEqual({ id: "prj_generated", name });
    const [url, request] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://api.vercel.com/v11/projects?teamId=team_sites");
    const body = JSON.parse(request.body);
    expect(body).not.toHaveProperty("gitRepository");
    expect(body.oidcTokenConfig.enabled).toBe(false);
    expect(body.installCommand).toContain("--ignore-scripts");
    expect(body.buildCommand).toBe("node node_modules/next/dist/bin/next build");
    expect(JSON.stringify(body)).not.toContain("PRIVATE_PROVIDER_TOKEN");
    expect(request.redirect).toBe("error");
  });
  it("refuses to touch Bloom's control-plane project", async () => {
    const { port, fetcher } = setup([]);
    await expect(port.auditProject("prj_bloom", name)).rejects.toMatchObject({ code: "ISOLATION_FAILED" });
    await expect(port.deleteProject("prj_bloom", name)).rejects.toMatchObject({ code: "ISOLATION_FAILED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("blocks builds if project or shared team environment contains credentials", async () => {
    const { port } = setup([
      { body: project }, { body: { envs: [{ key: "DATABASE_URL", value: "DO_NOT_EXPOSE" }] } },
    ]);
    await expect(port.auditProject(project.id, name)).rejects.toMatchObject({ code: "ISOLATION_FAILED" });
    const shared = setup([{ body: project }, { body: { envs: [] } }, { body: { data: [{ key: "SHARED_SECRET" }] } }]);
    await expect(shared.port.auditProject(project.id, name)).rejects.toMatchObject({ code: "ISOLATION_FAILED" });
  });
  it("never retries an uncertain write or leaks arbitrary provider errors", async () => {
    const { port, fetcher } = setup([{ status: 500, body: { error: { message: "PRIVATE_PROVIDER_TOKEN" } } }]);
    await expect(port.createProject(name)).rejects.toMatchObject({ code: "PROVIDER_UNCERTAIN", uncertain: true });
    expect(fetcher).toHaveBeenCalledOnce();
    const limited = setup([{ status: 429 }]);
    await expect(limited.port.createProject(name)).rejects.toMatchObject({ code: "PROVIDER_LIMIT", uncertain: false });
  });
  it("rejects forged deployment identity, URL injection and unknown states", async () => {
    const { port } = setup([{ body: { id: "dpl_site", projectId: "prj_other", readyState: "READY", url: "site.vercel.app", meta: { bloomRunId: "run" }, alias: [] } }]);
    await expect(port.deployment(project.id, "dpl_site", "run")).rejects.toMatchObject({ code: "ISOLATION_FAILED" });
    const invalid = setup([]);
    expect(await invalid.port.verifyContent("http://127.0.0.1/secret", "run", "hash")).toBe(false);
    expect(await invalid.port.verifyContent("https://example.vercel.app.attacker.test", "run", "hash")).toBe(false);
    expect(invalid.fetcher).not.toHaveBeenCalled();
  });
});
