import type { PublishBundle } from "@/lib/publish-bundle";

export interface HostingProject {
  id: string;
  name: string;
}
export interface HostingDeployment {
  id: string;
  projectId: string;
  status: "pending" | "ready" | "failed";
  url: string;
  aliases: string[];
  runId: string;
}
export class HostingError extends Error {
  constructor(public readonly code: string, public readonly uncertain = false) {
    super(code);
  }
}
export interface PublishingPort {
  createProject(name: string): Promise<HostingProject>;
  secureProject(projectId: string, name: string): Promise<void>;
  auditProject(projectId: string, name: string): Promise<void>;
  deploy(projectId: string, name: string, runId: string, bundle: PublishBundle): Promise<HostingDeployment>;
  deployment(projectId: string, deploymentId: string, runId: string): Promise<HostingDeployment>;
  verifyAlias(projectId: string, deploymentId: string, alias: string): Promise<boolean>;
  verifyContent(url: string, runId: string, contentHash: string): Promise<boolean>;
  deleteProject(projectId: string, name: string): Promise<void>;
  isProjectDeleted(projectId: string): Promise<boolean>;
  isUrlOffline(url: string): Promise<boolean>;
}
