-- Additive publishing ledger; independent of generation credits and source shares.
CREATE TYPE "PublishAction" AS ENUM ('PUBLISH', 'UNPUBLISH');
CREATE TYPE "PublishStatus" AS ENUM ('QUEUED', 'PREPARING', 'REVIEW_REQUIRED', 'SUBMITTING', 'BUILDING', 'VERIFYING', 'READY', 'FAILED', 'UNKNOWN', 'UNPUBLISHING', 'UNPUBLISHED');

CREATE TABLE "PublishedSite" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceVersion" INTEGER NOT NULL DEFAULT 0,
    "providerProjectId" TEXT,
    "liveUrl" TEXT,
    "liveFragmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PublishedSite_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PublishRun" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fragmentId" TEXT,
    "action" "PublishAction" NOT NULL,
    "status" "PublishStatus" NOT NULL DEFAULT 'QUEUED',
    "bundle" JSONB,
    "contentHash" TEXT,
    "lockHash" TEXT,
    "providerDeploymentId" TEXT,
    "deploymentUrl" TEXT,
    "errorCode" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PublishRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PublishedSite_projectId_key" ON "PublishedSite"("projectId");
CREATE UNIQUE INDEX "PublishedSite_providerProjectId_key" ON "PublishedSite"("providerProjectId");
CREATE UNIQUE INDEX "PublishRun_providerDeploymentId_key" ON "PublishRun"("providerDeploymentId");
CREATE INDEX "PublishRun_siteId_createdAt_idx" ON "PublishRun"("siteId", "createdAt");
CREATE INDEX "PublishRun_fragmentId_idx" ON "PublishRun"("fragmentId");
CREATE INDEX "PublishRun_status_updatedAt_idx" ON "PublishRun"("status", "updatedAt");
CREATE UNIQUE INDEX "PublishRun_userId_requestId_key" ON "PublishRun"("userId", "requestId");
-- Defence in depth: even an application bug cannot overlap remote mutations.
CREATE UNIQUE INDEX "PublishRun_one_active_per_site" ON "PublishRun"("siteId")
WHERE "status" IN ('QUEUED', 'PREPARING', 'SUBMITTING', 'BUILDING', 'VERIFYING', 'UNKNOWN', 'UNPUBLISHING');
ALTER TABLE "PublishedSite" ADD CONSTRAINT "PublishedSite_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublishRun" ADD CONSTRAINT "PublishRun_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "PublishedSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublishRun" ADD CONSTRAINT "PublishRun_fragmentId_fkey" FOREIGN KEY ("fragmentId") REFERENCES "Fragment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
