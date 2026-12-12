import type { PublishStatus } from "@prisma/client";
import { REVIEWED_STARTER_LOCK_HASH } from "./starter-approval";

export const ACTIVE_PUBLISH_STATUSES: PublishStatus[] = [
  "QUEUED", "PREPARING", "SUBMITTING", "BUILDING", "VERIFYING", "UNKNOWN", "UNPUBLISHING",
];
export class PublishError extends Error {
  constructor(public readonly code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST" | "PRECONDITION_FAILED", message: string) {
    super(message);
  }
}
export const PUBLISH_ERRORS: Record<string, string> = {
  CAPTURE_FAILED: "This version could not be packaged. Generate a new version and try again.",
  REVIEW_REQUIRED: "This version's dependencies need a hosting security review before they can run.",
  DEPENDENCIES_VULNERABLE: "This version has dependency security findings. Generate an updated version before publishing.",
  DEPENDENCY_CHECK_UNAVAILABLE: "Dependency security checks are temporarily unavailable. Please try again later.",
  CONFIGURATION_REQUIRED: "Website hosting has not been configured yet.",
  BUILD_FAILED: "Vercel could not build this version. Your previous published website is unchanged.",
  PROVIDER_LIMIT: "Vercel's hosting limit was reached. Your previous published website is unchanged.",
  PROVIDER_REJECTED: "Vercel rejected this deployment. Your previous published website is unchanged.",
  PROVIDER_UNCERTAIN: "The hosting request needs reconciliation before another deployment can start.",
  ISOLATION_FAILED: "The website's hosting isolation could not be verified.",
  VERIFICATION_FAILED: "The published version could not be verified. Check again before sharing a URL.",
  DISPATCH_FAILED: "Publishing could not be started. Please try again.",
};
export function publishingConfig() {
  const token = process.env.BLOOM_VERCEL_PUBLISH_TOKEN;
  const teamId = process.env.BLOOM_VERCEL_TEAM_ID;
  const controlProjectId = process.env.BLOOM_VERCEL_CONTROL_PROJECT_ID;
  const configured = process.env.BLOOM_PUBLISHING_ENABLED === "1" && Boolean(token && teamId && controlProjectId);
  return {
    configured, token, teamId, controlProjectId,
    approvedLocks: new Set([REVIEWED_STARTER_LOCK_HASH, ...(process.env.BLOOM_PUBLISH_APPROVED_LOCKS ?? "").split(",").filter(hash => /^[a-f0-9]{64}$/.test(hash))]),
  };
}
export function providerProjectName(siteId: string, resourceVersion: number) {
  if (!/^[a-f0-9-]{36}$/.test(siteId) || !Number.isSafeInteger(resourceVersion) || resourceVersion < 0) {
    throw new Error("Invalid hosting resource identity");
  }
  return `bloom-site-${siteId.replaceAll("-", "")}-${resourceVersion}`;
}
