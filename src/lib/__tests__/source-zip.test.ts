import { describe, expect, it } from "vitest";
import { createSourceZip } from "../source-zip";

describe("source ZIP format", () => {
  it("emits UTF-8 stored files and a central directory with bounded source", () => {
    const zip = createSourceZip({ "app/page.tsx": "hello ✓", ".env": "SECRET" }, false);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.readUInt16LE(6)).toBe(0x0800);
    expect(zip.toString("utf8")).toContain("source/app/page.tsx");
    expect(zip.toString("utf8")).toContain("hello ✓");
    expect(zip.toString("utf8")).not.toContain("SECRET");
    expect(zip.toString("utf8")).toContain("Partial or legacy snapshot");
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2);
  });
});
