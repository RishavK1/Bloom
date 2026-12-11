-- Additive ledger fields. Nullable request IDs preserve legacy rows/events.
ALTER TABLE "GenerationRun"
  ADD COLUMN "creditWindowExpiresAt" TIMESTAMP(3),
  ADD COLUMN "inputMessageId" TEXT,
  ADD COLUMN "prompt" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "requestId" TEXT,
  ADD COLUMN "requestFingerprint" TEXT,
  ADD COLUMN "retryIndex" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "retryRootId" TEXT;

CREATE UNIQUE INDEX "GenerationRun_inputMessageId_key" ON "GenerationRun"("inputMessageId");
CREATE INDEX "GenerationRun_baseFragmentId_idx" ON "GenerationRun"("baseFragmentId");
CREATE UNIQUE INDEX "GenerationRun_userId_requestId_key" ON "GenerationRun"("userId", "requestId");
CREATE UNIQUE INDEX "GenerationRun_retryRootId_retryIndex_key" ON "GenerationRun"("retryRootId", "retryIndex");
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_inputMessageId_fkey"
  FOREIGN KEY ("inputMessageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_retryRootId_fkey"
  FOREIGN KEY ("retryRootId") REFERENCES "GenerationRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
