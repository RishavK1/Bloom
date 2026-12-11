import { randomUUID, createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSharesService } from "../shares";

const url = process.env.DATABASE_URL_TEST;
describe.skipIf(!url)("read-only shares", () => {
  const db = new PrismaClient({ datasources: { db: { url: url ?? "postgresql://unused@127.0.0.1:1/unused" } } });
  const service = createSharesService(db);
  const userId = `shares-${randomUUID()}`;
  let fragmentId: string;
  beforeEach(async () => {
    const project = await db.project.create({
      data: { userId, name: "Private project", messages: { create: {
        content: "Private prompt", role: "ASSISTANT", type: "RESULT",
        fragments: { create: {
          title: "Page", files: { "app/page.tsx": "hello", ".env": "SECRET" }, snapshotComplete: true,
        } },
      } } },
      include: { messages: { include: { fragments: true } } },
    });
    fragmentId = project.messages[0].fragments!.id;
  });
  afterEach(() => db.project.deleteMany({ where: { userId } }));
  afterAll(() => db.$disconnect());

  it("requires ownership to create, inspect or revoke a share", async () => {
    expect(await service.create(fragmentId, "stranger")).toBeNull();
    expect(await service.status(fragmentId, "stranger")).toBeNull();
    expect(await service.revoke(fragmentId, "stranger")).toBe(false);
    expect(await db.fragmentShare.count({ where: { fragmentId } })).toBe(0);
  });
  it("stores only the token hash and exposes only the selected source snapshot", async () => {
    const link = (await service.create(fragmentId, userId))!;
    const token = link.path.split("/").pop()!;
    const stored = await db.fragmentShare.findUniqueOrThrow({ where: { fragmentId } });
    expect(stored.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    const publicView = await service.read(token);
    expect(publicView?.files).toEqual({ "app/page.tsx": "hello" });
    expect(publicView).not.toHaveProperty("prompt");
    expect(publicView).not.toHaveProperty("sandboxId");
    expect(publicView).not.toHaveProperty("userId");
    expect(publicView?.omittedFiles).toBe(1);
    expect(JSON.stringify(publicView)).not.toContain("Private");
  });
  it("revokes immediately and rotating the link invalidates the old token", async () => {
    const first = (await service.create(fragmentId, userId))!.path.split("/").pop()!;
    const second = (await service.create(fragmentId, userId))!.path.split("/").pop()!;
    expect(await service.read(first)).toBeNull();
    expect(await service.read(second)).not.toBeNull();
    await service.revoke(fragmentId, userId);
    expect(await service.read(second)).toBeNull();
  });
  it("rejects expired/malformed links and invalidates links on project deletion", async () => {
    const token = (await service.create(fragmentId, userId))!.path.split("/").pop()!;
    expect(await service.read("bad-token")).toBeNull();
    await db.fragmentShare.update({ where: { fragmentId }, data: { expiresAt: new Date(0) } });
    expect(await service.read(token)).toBeNull();
    await db.project.deleteMany({ where: { userId } });
    expect(await db.fragmentShare.count({ where: { fragmentId } })).toBe(0);
  });
});
