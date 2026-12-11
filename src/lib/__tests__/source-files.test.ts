import { describe, expect, it } from "vitest";
import { selectSourceFiles } from "../source-files";

describe("source export boundary", () => {
  it("keeps source but excludes secrets, dependencies, binaries and unsafe paths", () => {
    const result = selectSourceFiles({
      "app/page.tsx": "page", "/home/user/lib/theme.ts": "theme",
      ".env.local": "SECRET", ".npmrc": "TOKEN", ".ssh/id_rsa": "key",
      "node_modules/react/index.js": "dep", "../escape": "bad", "C:/file": "bad",
      "public/logo.png": "binary", ".git/config": "secret",
    });
    expect(result.files).toEqual({ "app/page.tsx": "page", "lib/theme.ts": "theme" });
    expect(result.omittedFiles).toBe(8);
  });
  it("bounds file count and bytes without silent truncation", () => {
    const result = selectSourceFiles({ "a.ts": "123", "b.ts": "456", "c.ts": "789" }, { maxFiles: 1 });
    expect(Object.keys(result.files)).toHaveLength(1);
    expect(result.omittedFiles).toBe(2);
    expect(selectSourceFiles({ "a.ts": "12345" }, { maxFileBytes: 4 }).omittedFiles).toBe(1);
  });
  it("does not allow prototype keys or ambiguous ZIP paths", () => {
    const input = JSON.parse('{"__proto__":"bad","foo.":"bad","a//b":"bad","app/page.tsx":"page"}');
    expect(selectSourceFiles(input).files).toEqual({ "app/page.tsx": "page" });
    expect(Object.getPrototypeOf(selectSourceFiles(input).files)).toBe(Object.prototype);
  });
});
