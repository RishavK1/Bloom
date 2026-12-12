import { z } from "zod";
import { validatePublishBundle } from "@/lib/publish-bundle";
import type { HostingDeployment, PublishingPort } from "@/lib/ports/publishing";
import { HostingError } from "@/lib/ports/publishing";
import { REVIEWED_STARTER_LOCK_HASH, STARTER_OUTPUT_DIRECTORY } from "@/lib/starter-approval";

const INSTALL_COMMAND = "npm ci --ignore-scripts --no-audit --no-fund";
const BUILD_COMMAND = "node node_modules/next/dist/bin/next build";
const hostingEnv = [
  { key: "NEXT_TELEMETRY_DISABLED", value: "1", type: "plain", target: ["production", "preview"] },
  { key: "NPM_CONFIG_IGNORE_SCRIPTS", value: "true", type: "plain", target: ["production", "preview"] },
];
const projectSchema = z.object({
  id: z.string(), name: z.string(), accountId: z.string(),
  autoExposeSystemEnvs: z.boolean().optional(),
  oidcTokenConfig: z.object({ enabled: z.boolean() }).optional(),
  link: z.unknown().optional(), ssoProtection: z.unknown().optional(), passwordProtection: z.unknown().optional(),
}).passthrough();

export function publicHostingUrl(value: string): string | null {
  try {
    const url = new URL(value.startsWith("https://") ? value : `https://${value}`);
    if (url.protocol !== "https:" || !/^[a-z0-9][a-z0-9-]*\.vercel\.app$/.test(url.hostname) ||
      url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}
export const publicationMarkerPath = (runId: string) => `/.well-known/bloom-publication/${encodeURIComponent(runId)}.txt`;
export const publicationMarker = (runId: string, hash: string) => `bloom-publication:${runId}:${hash}`;

async function limitedText(response: Response, maxBytes = 2 * 1024 * 1024) {
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("Oversized provider response");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw new Error("Oversized provider response");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally { await reader.cancel().catch(() => undefined); }
}

export function createVercelPublishingPort(config: {
  token: string; teamId: string; controlProjectId: string; fetcher?: typeof fetch;
}): PublishingPort {
  const fetcher = config.fetcher ?? fetch;
  if (!config.token || !/^team_[a-zA-Z0-9]+$/.test(config.teamId) || !/^prj_[a-zA-Z0-9]+$/.test(config.controlProjectId)) {
    throw new HostingError("CONFIGURATION_REQUIRED");
  }
  function assertProject(id: string) {
    if (!/^prj_[a-zA-Z0-9]+$/.test(id) || id === config.controlProjectId) throw new HostingError("ISOLATION_FAILED");
  }
  function assertName(name: string) {
    if (!/^bloom-site-[a-f0-9]{32}-\d+$/.test(name)) throw new HostingError("ISOLATION_FAILED");
  }
  async function request(path: string, method = "GET", body?: unknown, allow404 = false): Promise<unknown> {
    const url = new URL(path, "https://api.vercel.com");
    url.searchParams.set("teamId", config.teamId);
    const write = method !== "GET";
    try {
      const response = await fetcher(url.href, {
        method, headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
      });
      if (response.status === 404 && allow404) { await response.body?.cancel(); return null; }
      if (!response.ok) {
        await response.body?.cancel();
        if ([429, 402, 413].includes(response.status)) throw new HostingError("PROVIDER_LIMIT");
        if (write && (response.status >= 500 || response.status === 408)) throw new HostingError("PROVIDER_UNCERTAIN", true);
        throw new HostingError("PROVIDER_REJECTED");
      }
      if (response.status === 204) return {};
      const text = await limitedText(response);
      return text ? JSON.parse(text) : {};
    } catch (error) {
      if (error instanceof HostingError) throw error;
      // No blind retries, and no raw upstream error/source/token in UI or logs.
      throw new HostingError(write ? "PROVIDER_UNCERTAIN" : "PROVIDER_REJECTED", write);
    }
  }
  async function getProject(id: string, name: string) {
    assertProject(id); assertName(name);
    const parsed = projectSchema.safeParse(await request(`/v9/projects/${encodeURIComponent(id)}`));
    if (!parsed.success || parsed.data.id !== id || parsed.data.name !== name || parsed.data.accountId !== config.teamId) {
      throw new HostingError("ISOLATION_FAILED");
    }
    return parsed.data;
  }
  function deployment(value: unknown, projectId: string, runId: string): HostingDeployment {
    const parsed = z.object({
      id: z.string().regex(/^dpl_[a-zA-Z0-9]+$/), projectId: z.string(), readyState: z.string(),
      url: z.string(), alias: z.array(z.string()).optional(),
      meta: z.object({ bloomRunId: z.string() }).passthrough(),
    }).safeParse(value);
    if (!parsed.success || parsed.data.projectId !== projectId || parsed.data.meta.bloomRunId !== runId) {
      throw new HostingError("ISOLATION_FAILED", true);
    }
    const data = parsed.data;
    const url = publicHostingUrl(data.url);
    if (!url) throw new HostingError("ISOLATION_FAILED", true);
    if (!["QUEUED", "INITIALIZING", "BUILDING", "READY", "ERROR", "CANCELED"].includes(data.readyState)) {
      throw new HostingError("PROVIDER_UNCERTAIN", true);
    }
    return {
      id: data.id, projectId, runId, url,
      status: data.readyState === "READY" ? "ready" : ["ERROR", "CANCELED"].includes(data.readyState) ? "failed" : "pending",
      aliases: (data.alias ?? []).map(publicHostingUrl).filter((alias): alias is string => Boolean(alias)),
    };
  }
  const port: PublishingPort = {
    async createProject(name) {
      assertName(name);
      const response = await request("/v11/projects", "POST", {
        name, framework: "nextjs", installCommand: INSTALL_COMMAND, buildCommand: BUILD_COMMAND,
        oidcTokenConfig: { enabled: false }, ssoProtection: null,
        environmentVariables: hostingEnv, skipGitConnectDuringLink: true,
        enablePreviewFeedback: false, enableProductionFeedback: false,
      });
      const parsed = projectSchema.safeParse(response);
      if (!parsed.success || parsed.data.name !== name || parsed.data.accountId !== config.teamId ||
        parsed.data.id === config.controlProjectId) throw new HostingError("PROVIDER_UNCERTAIN", true);
      assertProject(parsed.data.id);
      return { id: parsed.data.id, name };
    },
    async secureProject(id, name) {
      await getProject(id, name);
      await request(`/v9/projects/${encodeURIComponent(id)}`, "PATCH", {
        autoExposeSystemEnvs: false, oidcTokenConfig: { enabled: false },
        ssoProtection: null, passwordProtection: null, nodeVersion: "22.x",
        installCommand: INSTALL_COMMAND, buildCommand: BUILD_COMMAND,
        outputDirectory: null,
        enablePreviewFeedback: false, enableProductionFeedback: false,
      });
    },
    async auditProject(id, name) {
      const project = await getProject(id, name);
      if (project.autoExposeSystemEnvs !== false || project.oidcTokenConfig?.enabled !== false ||
        project.link || project.ssoProtection || project.passwordProtection) throw new HostingError("ISOLATION_FAILED");
      const env = z.object({
        envs: z.array(z.object({ key: z.string(), value: z.string().optional(), type: z.string().optional() })),
        hiddenProductionEnvCount: z.number().optional(),
        pagination: z.object({ next: z.unknown().nullable() }).optional(),
      }).safeParse(await request(`/v10/projects/${encodeURIComponent(id)}/env?decrypt=false`));
      if (!env.success || env.data.hiddenProductionEnvCount || env.data.pagination?.next ||
        env.data.envs.some(variable => !hostingEnv.some(allowed =>
          allowed.key === variable.key && allowed.value === variable.value && variable.type === "plain"))) {
        throw new HostingError("ISOLATION_FAILED");
      }
      // Shared variables are deliberately forbidden on the hosting team. Never
      // decrypt them or assume that "new project" implies "no inherited secrets".
      const shared = z.object({ data: z.array(z.unknown()), pagination: z.object({ next: z.unknown().nullable() }).optional() })
        .safeParse(await request("/v1/env"));
      if (!shared.success || shared.data.data.length || shared.data.pagination?.next) throw new HostingError("ISOLATION_FAILED");
    },
    async deploy(id, name, runId, value) {
      assertProject(id); assertName(name);
      if (!/^[a-f0-9-]{36}$/.test(runId)) throw new HostingError("ISOLATION_FAILED");
      const bundle = validatePublishBundle(value);
      await port.auditProject(id, name);
      const marker = {
        file: `public${publicationMarkerPath(runId)}`,
        data: Buffer.from(publicationMarker(runId, bundle.hash)).toString("base64"), encoding: "base64",
      };
      const response = await request("/v13/deployments", "POST", {
        name, project: id, target: "production", meta: { bloomRunId: runId, bloomContentHash: bundle.hash },
        projectSettings: {
          framework: "nextjs", nodeVersion: "22.x", installCommand: INSTALL_COMMAND, buildCommand: BUILD_COMMAND,
          outputDirectory: bundle.lockHash === REVIEWED_STARTER_LOCK_HASH ? STARTER_OUTPUT_DIRECTORY : null,
        },
        files: [...bundle.files.map(file => ({ ...file, encoding: "base64" })), marker],
      });
      return deployment(response, id, runId);
    },
    async deployment(projectId, deploymentId, runId) {
      assertProject(projectId);
      if (!/^dpl_[a-zA-Z0-9]+$/.test(deploymentId)) throw new HostingError("ISOLATION_FAILED");
      const result = deployment(await request(`/v13/deployments/${encodeURIComponent(deploymentId)}`), projectId, runId);
      if (result.id !== deploymentId) throw new HostingError("ISOLATION_FAILED");
      return result;
    },
    async verifyAlias(projectId, deploymentId, alias) {
      assertProject(projectId);
      const url = publicHostingUrl(alias);
      if (!url) return false;
      const value = z.object({
        projectId: z.string(), deploymentId: z.string().optional(),
        deployment: z.object({ id: z.string() }).nullable().optional(), alias: z.string(),
      }).safeParse(await request(`/v4/aliases/${new URL(url).hostname}`, "GET", undefined, true));
      return value.success && value.data.projectId === projectId &&
        (value.data.deploymentId ?? value.data.deployment?.id) === deploymentId &&
        publicHostingUrl(value.data.alias) === url;
    },
    async verifyContent(value, runId, hash) {
      const url = publicHostingUrl(value);
      if (!url || !/^[a-f0-9-]{36}$/.test(runId) || !/^[a-f0-9]{64}$/.test(hash)) return false;
      try {
        // Deliberately no Authorization header, cookies or automatic redirects.
        const response = await fetcher(`${url}${publicationMarkerPath(runId)}`, {
          cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
        });
        return response.status === 200 && (await limitedText(response, 1024)) === publicationMarker(runId, hash);
      } catch { return false; }
    },
    async deleteProject(id, name) {
      await getProject(id, name);
      await request(`/v9/projects/${encodeURIComponent(id)}`, "DELETE");
    },
    async isProjectDeleted(id) {
      assertProject(id);
      return await request(`/v9/projects/${encodeURIComponent(id)}`, "GET", undefined, true) === null;
    },
    async isUrlOffline(value) {
      const url = publicHostingUrl(value);
      if (!url) return false;
      try {
        const response = await fetcher(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) });
        await response.body?.cancel();
        return response.status === 404 || response.status === 410;
      } catch { return false; }
    },
  };
  return port;
}
