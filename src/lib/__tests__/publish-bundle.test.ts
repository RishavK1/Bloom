import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { preparePublishBundle, validatePublishBundle } from "../publish-bundle";

const manifest = { name: "sample", dependencies: { next: "15.3.8", react: "19.0.0" } };
const lock = {
  lockfileVersion: 3,
  packages: {
    "": { dependencies: manifest.dependencies },
    "node_modules/next": { version: "15.3.8", resolved: "https://registry.npmjs.org/next/-/next-15.3.8.tgz", integrity: "sha512-YQ==" },
  },
};
const text = {
  "package.json": JSON.stringify(manifest),
  "app/page.tsx": "export default function Page(){return <h1>Site</h1>}",
  "app/layout.tsx": "export default function Layout({children}){return children}",
};
const entries = () => Object.entries({ ...text, "package-lock.json": JSON.stringify(lock) })
  .map(([file, content]) => ({ file, data: Buffer.from(content).toString("base64") }));
const input = () => ({ snapshotComplete: true, source: text, entries: entries() });

describe("immutable publishing bundle", () => {
  it("keeps binary assets and the lockfile separately from source-only sharing", () => {
    const value = input();
    value.entries.push({ file: "public/photo.png", data: Buffer.from([0, 255, 19]).toString("base64") });
    const bundle = preparePublishBundle(value);
    expect(bundle.files.find(f => f.file === "public/photo.png")?.data).toBe("AP8T");
    expect(bundle.lockHash).toBe(createHash("sha256").update(JSON.stringify(lock)).digest("hex"));
    expect(validatePublishBundle(bundle)).toEqual(bundle);
    expect(preparePublishBundle({ ...value, entries: [...value.entries].reverse() }).hash).toBe(bundle.hash);
  });
  it("never silently deploys a partial or changed version", () => {
    expect(() => preparePublishBundle({ ...input(), snapshotComplete: false })).toThrow("incomplete");
    const value = input();
    value.entries[0].data = Buffer.from("{}").toString("base64");
    expect(() => preparePublishBundle(value)).toThrow("changed");
    expect(() => preparePublishBundle({ ...input(), entries: entries().slice(0, -1) })).toThrow("lockfile");
  });
  it.each(["../outside", ".env", "public/.env.local", ".npmrc", ".vercel/project.json", "vercel.json", "node_modules/a.js", "public/private.key", "/etc/passwd"])("rejects unsafe deployment path %s", file => {
    expect(() => preparePublishBundle({ ...input(), entries: [...entries(), { file, data: "YQ==" }] })).toThrow();
  });
  it("rejects collisions, noncanonical base64, limits and tampered stored bundles", () => {
    expect(() => preparePublishBundle({ ...input(), entries: [...entries(), entries()[0]] })).toThrow();
    expect(() => preparePublishBundle({ ...input(), entries: [...entries(), { file: "public/a.png", data: "not base64!" }] })).toThrow();
    const bundle = preparePublishBundle(input());
    expect(() => validatePublishBundle({ ...bundle, hash: "0".repeat(64) })).toThrow();
  });
  it("rejects unpinned registry sources and lock/manifest disagreement", () => {
    const bad = structuredClone(lock);
    bad.packages["node_modules/next"].resolved = "https://attacker.test/dependency.tgz";
    const value = input();
    value.entries[value.entries.length - 1].data = Buffer.from(JSON.stringify(bad)).toString("base64");
    expect(() => preparePublishBundle(value)).toThrow("registry");
    const changed = { ...manifest, dependencies: { next: "latest" } };
    const source = { ...text, "package.json": JSON.stringify(changed) };
    const changedEntries = entries();
    changedEntries[0].data = Buffer.from(source["package.json"]).toString("base64");
    expect(() => preparePublishBundle({ ...input(), source, entries: changedEntries })).toThrow("match");
  });
  it("accepts bundled bytes only when an independently pinned parent explicitly covers them", () => {
    const parent = {
      ...lock.packages["node_modules/next"],bundleDependencies:["child"],
    };
    const bundled = {version:"1.0.0",inBundle:true};
    const make = (covered:boolean) => {
      const value = input();
      value.entries[value.entries.length-1].data = Buffer.from(JSON.stringify({
        ...lock,packages:{...lock.packages,"node_modules/next":covered?parent:lock.packages["node_modules/next"],
          "node_modules/next/node_modules/child":bundled},
      })).toString("base64");
      return value;
    };
    expect(() => preparePublishBundle(make(true))).not.toThrow();
    expect(() => preparePublishBundle(make(false))).toThrow("pinned parent");
  });
});
