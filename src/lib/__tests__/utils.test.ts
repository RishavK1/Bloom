import { describe, expect, it } from "vitest";

import { convertFilesToTreeItems } from "../utils";

describe("convertFilesToTreeItems", () => {
  it("returns an empty tree for no files", () => {
    expect(convertFilesToTreeItems({})).toEqual([]);
  });

  it("keeps flat files at the root", () => {
    expect(
      convertFilesToTreeItems({
        "README.md": "# hi",
        "package.json": "{}",
      }),
    ).toEqual(["README.md", "package.json"]);
  });

  it("nests files under their folders", () => {
    expect(
      convertFilesToTreeItems({
        "app/page.tsx": "page",
        "app/layout.tsx": "layout",
        "components/ui/button.tsx": "button",
      }),
    ).toEqual([
      ["app", ["layout.tsx", "page.tsx"]],
      ["components", [["ui", ["button.tsx"]]]],
    ]);
  });

  it("sorts paths deterministically", () => {
    const first = convertFilesToTreeItems({
      "src/b.ts": "",
      "src/a.ts": "",
      "src/nested/c.ts": "",
    });
    const second = convertFilesToTreeItems({
      "src/nested/c.ts": "",
      "src/a.ts": "",
      "src/b.ts": "",
    });

    expect(first).toEqual(second);
  });
});
