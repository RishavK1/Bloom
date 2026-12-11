import { describe, expect, it } from "vitest";
import { checkPreviewHealth, PREVIEW_HEALTH_COMMAND } from "../preview-health";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";

describe("preview health", () => {
  it.each(["200", "204", "302"])("accepts an HTTP %s response", async (stdout) => {
    const port = createFakeSandboxPort({ commands: {
      [PREVIEW_HEALTH_COMMAND]: { stdout, stderr: "", exitCode: 0 },
    } });
    expect(await checkPreviewHealth(await port.create("template"))).toBe(true);
  });
  it.each(["000", "500", "502", "garbage"])("rejects HTTP %s without loading a broken iframe", async (stdout) => {
    const port = createFakeSandboxPort({ commands: {
      [PREVIEW_HEALTH_COMMAND]: { stdout, stderr: "", exitCode: 0 },
    } });
    expect(await checkPreviewHealth(await port.create("template"))).toBe(false);
  });
});
