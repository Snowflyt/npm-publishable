import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterAll, expect, test, vi } from "vitest";

import { checkPackage } from "../src/index.ts";

const packages: Record<string, object> = {
  react: {
    time: { created: "", "18.0.0": "", "19.0.0": "" }, // 18.0.0 unpublished
    versions: { "19.0.0": {} },
    maintainers: [{ name: "fb" }],
  },
  "bar-widget": { time: { "1.0.0": "", unpublished: {} } }, // Every version unpublished
};

vi.stubGlobal("fetch", (url: string) => {
  if (url.endsWith("/snapshot.json.gz"))
    return Promise.resolve(
      new Response(gzipSync('{ "dependents": {}, "likely": 700, "refusals": [] }')),
    );
  if (url.includes("/unpublished/")) return Promise.resolve(new Response("bar-widget"));
  if (url.startsWith("https://replicate.npmjs.com/"))
    return Promise.resolve(Response.json({ rows: [] }));
  const found = packages[url.slice("https://registry.npmjs.org/".length)];
  return Promise.resolve(Response.json(found ?? {}, { status: found ? 200 : 404 }));
});

const directory = mkdtempSync(join(tmpdir(), "npm-publishable-"));
afterAll(() => {
  rmSync(directory, { recursive: true });
});

test.for([
  ["react", "19.1.0", "clear", ["Already on npm, maintained by fb"]],
  ["react", "19.0.0", "refused", ["19.0.0 has already been published"]],
  ["react", "18.0.0", "refused", ["18.0.0 has already been published"]],
  ["bar-widget", "1.0.0", "refused", ["1.0.0 has already been published"]],
  ["bar-widget", "2.0.0", "clear", []],
  ["fs", "1.0.0", "refused", ["Name of a Node.js module"]],
] as const)("%s %s is %s", async ([name, version, verdict, reasons]) => {
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name, version }));
  expect(await checkPackage(directory)).toEqual({ name, verdict, reasons });
});

test("private packages are refused unless ignorePrivate is set", async () => {
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ name: "react", version: "19.1.0", private: true }),
  );
  expect(await checkPackage(directory)).toEqual({
    name: "react",
    verdict: "refused",
    reasons: ["package.json has “private” set"],
  });
  expect(await checkPackage(directory, { ignorePrivate: true })).toEqual({
    name: "react",
    verdict: "clear",
    reasons: ["Already on npm, maintained by fb"],
  });
});
