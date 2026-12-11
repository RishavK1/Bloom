import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), findFirst: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db", () => ({ prisma: { fragment: { findFirst: mocks.findFirst } } }));
import { GET } from "./route";
const get = () => GET(new Request("http://localhost/api/fragments/version/export"), {
  params: Promise.resolve({ fragmentId: "version" }),
});
describe("owner-only ZIP export", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it("requires sign-in without reading any version", async () => {
    mocks.auth.mockResolvedValue({ userId: null });
    expect((await get()).status).toBe(401);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
  it("scopes exports to the current owner", async () => {
    mocks.auth.mockResolvedValue({ userId: "owner" });
    mocks.findFirst.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "version", message: { project: { userId: "owner" } } },
    }));
  });
  it("returns a downloadable, non-cacheable ZIP and no excluded secrets", async () => {
    mocks.auth.mockResolvedValue({ userId: "owner" });
    mocks.findFirst.mockResolvedValue({
      files: { "app/page.tsx": "page", ".env": "SECRET" }, snapshotComplete: true,
    });
    const response = await get();
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Disposition")).toContain("attachment;");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.toString()).not.toContain("SECRET");
  });
});
