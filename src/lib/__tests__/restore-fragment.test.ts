import { describe, expect, it } from "vitest";
import { restoreFragment } from "../restore-fragment";
import { createFakeSandboxPort } from "@/test/fakes/sandbox";

describe("restoreFragment", () => {
  it("preserves source deletions without deleting dependencies or excluded assets", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    await sandbox.writeFiles({
      "app/page.tsx": "template",
      "app/deleted.tsx": "removed in selected version",
      "node_modules/react/index.js": "dependency",
      "public/logo.png": "excluded asset",
    });
    await restoreFragment(sandbox, {
      files: { "app/page.tsx": "selected" }, snapshotComplete: true,
    });
    expect(port.filesOf(sandbox.id)).toEqual({
      "/home/user/app/page.tsx": "selected",
      "/home/user/node_modules/react/index.js": "dependency",
      "/home/user/public/logo.png": "excluded asset",
    });
  });

  it("keeps template files when restoring legacy touched-only fragments", async () => {
    const port = createFakeSandboxPort();
    const sandbox = await port.create("template");
    await sandbox.writeFiles({ "app/layout.tsx": "layout" });
    await restoreFragment(sandbox, {
      files: { "app/page.tsx": "page" }, snapshotComplete: false,
    });
    expect(await sandbox.readFile("app/layout.tsx")).toBe("layout");
  });
});
