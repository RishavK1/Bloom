import { describe, expect, it } from "vitest";
import { assertBuilderPath, BUILDER_INSTRUCTIONS } from "../builder-policy";
import { PROMPT } from "../../prompt";

describe("builder boundary", () => {
  it.each(["app/page.tsx", "app/components/task-card.tsx", "lib/utils.ts", "app/globals.css"])("allows application source %s", path => {
    expect(() => assertBuilderPath(path)).not.toThrow();
  });
  it.each([
    "package.json", "package-lock.json", "next.config.ts", "postcss.config.mjs", "tsconfig.json",
    ".env", "app/.env.local", ".npmrc", "vercel.json", "../package.json",
    "node_modules/next/index.js", "app/../../package.json", "/home/user/app/page.tsx",
    "app/api/package.json", "app/malware.sh", "app\\page.tsx",
  ])("rejects dependency, execution and private files %s", path => {
    expect(() => assertBuilderPath(path)).toThrow();
  });
  it("makes preview versus public deployment and browser-only persistence explicit", () => {
    expect(BUILDER_INSTRUCTIONS).toContain("Only the Publish");
    expect(BUILDER_INSTRUCTIONS).toContain("localStorage");
    expect(BUILDER_INSTRUCTIONS).toContain("Never install");
    expect(BUILDER_INSTRUCTIONS).toContain("Do not claim");
  });
  it("does not contradict the builder contract with old install or decorative UI examples", () => {
    expect(PROMPT).not.toContain("npm install");
    expect(PROMPT).not.toContain("terminal(");
    expect(PROMPT).not.toContain("bg-gradient");
    expect(PROMPT).not.toContain("Use emojis");
    expect(PROMPT).not.toContain("15.3.3");
  });
});
