import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { selectSourceFiles } from "@/lib/source-files";

const SHARE_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function createSharesService(db: PrismaClient) {
  const ownedFragment = (fragmentId: string, userId: string) =>
    db.fragment.findFirst({ where: { id: fragmentId, message: { project: { userId } } } });
  return {
    async status(fragmentId: string, userId: string) {
      if (!await ownedFragment(fragmentId, userId)) return null;
      const share = await db.fragmentShare.findUnique({
        where: { fragmentId },
        select: { expiresAt: true, revokedAt: true },
      });
      return {
        active: !!share && !share.revokedAt && share.expiresAt > new Date(),
        expiresAt: share?.expiresAt ?? null,
      };
    },
    async create(fragmentId: string, userId: string) {
      const fragment = await ownedFragment(fragmentId, userId);
      if (!fragment) return null;
      const source = selectSourceFiles(fragment.files);
      if (!Object.keys(source.files).length) throw new Error("This version has no source files available to share.");
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + SHARE_DURATION_MS);
      const data = {
        tokenHash: tokenHash(token), title: fragment.title, files: source.files,
        snapshotComplete: fragment.snapshotComplete, omittedFiles: source.omittedFiles,
        expiresAt, revokedAt: null,
      };
      await db.fragmentShare.upsert({
        where: { fragmentId }, create: { fragmentId, ...data }, update: data,
      });
      return { path: `/share/${token}`, expiresAt, omittedFiles: source.omittedFiles };
    },
    async revoke(fragmentId: string, userId: string) {
      if (!await ownedFragment(fragmentId, userId)) return false;
      await db.fragmentShare.updateMany({
        where: { fragmentId }, data: { revokedAt: new Date() },
      });
      return true;
    },
    async read(token: string) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const share = await db.fragmentShare.findFirst({
        where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: new Date() } },
        select: { title: true, files: true, snapshotComplete: true, omittedFiles: true, expiresAt: true },
      });
      if (!share) return null;
      // Defense in depth for snapshots written by older versions of the app.
      const source = selectSourceFiles(share.files);
      return { ...share, files: source.files, omittedFiles: share.omittedFiles + source.omittedFiles };
    },
  };
}
