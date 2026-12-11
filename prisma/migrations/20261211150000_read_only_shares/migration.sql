CREATE TABLE "FragmentShare" (
  "id" TEXT NOT NULL,
  "fragmentId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "files" JSONB NOT NULL,
  "snapshotComplete" BOOLEAN NOT NULL,
  "omittedFiles" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FragmentShare_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FragmentShare_fragmentId_key" ON "FragmentShare"("fragmentId");
CREATE UNIQUE INDEX "FragmentShare_tokenHash_key" ON "FragmentShare"("tokenHash");
ALTER TABLE "FragmentShare" ADD CONSTRAINT "FragmentShare_fragmentId_fkey"
  FOREIGN KEY ("fragmentId") REFERENCES "Fragment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
