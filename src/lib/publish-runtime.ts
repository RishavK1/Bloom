import "server-only";
import { prisma } from "@/lib/db";
import { e2bSandboxPort } from "@/lib/adapters/e2b-sandbox";
import { createVercelPublishingPort } from "@/lib/adapters/vercel-publishing";
import { capturePublishBundle } from "@/lib/publish-capture";
import { publishingConfig } from "@/lib/publish-policy";
import { createPublishWorker } from "@/lib/publish-worker";

export function publishRuntime() {
  const config = publishingConfig();
  if (!config.configured || !config.token || !config.teamId || !config.controlProjectId) return null;
  return createPublishWorker({
    db: prisma, approvedLocks: config.approvedLocks,
    provider: createVercelPublishingPort({
      token: config.token, teamId: config.teamId, controlProjectId: config.controlProjectId,
    }),
    capture: async fragmentId => {
      const fragment = await prisma.fragment.findUniqueOrThrow({ where: { id: fragmentId } });
      return capturePublishBundle(fragment, e2bSandboxPort);
    },
  });
}
