-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RunMode" AS ENUM ('TOOL', 'DIRECT');

-- AlterTable
ALTER TABLE "Fragment"
    ADD COLUMN "sandboxId" TEXT,
    ADD COLUMN "sandboxExpiresAt" TIMESTAMP(3),
    ADD COLUMN "pausedAt" TIMESTAMP(3),
    ADD COLUMN "snapshotComplete" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GenerationRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "baseFragmentId" TEXT,
    "messageId" TEXT,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "mode" "RunMode" NOT NULL DEFAULT 'TOOL',
    "sandboxId" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "creditsCharged" INTEGER NOT NULL DEFAULT 1,
    "refundedAt" TIMESTAMP(3),
    "inngestEventId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GenerationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GenerationRun_messageId_key" ON "GenerationRun"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationRun_inngestEventId_key" ON "GenerationRun"("inngestEventId");

-- CreateIndex
CREATE INDEX "GenerationRun_projectId_status_idx" ON "GenerationRun"("projectId", "status");

-- CreateIndex
CREATE INDEX "GenerationRun_userId_createdAt_idx" ON "GenerationRun"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "GenerationRun_status_createdAt_idx" ON "GenerationRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GenerationRun_sandboxId_idx" ON "GenerationRun"("sandboxId");

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_baseFragmentId_fkey" FOREIGN KEY ("baseFragmentId") REFERENCES "Fragment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- DropColumn
ALTER TABLE "Project" DROP COLUMN "order";
