import { hash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { expect, test, vi } from "vitest";

import { checkName } from "../src/index.ts";

const snapshot = JSON.stringify({
  dependents: { axios: 257245, sitemap: 534, "socket.io-client": 16968 },
  likely: 700,
  refusals: [
    { name: "plough", similarTo: ["plugh"], date: "2026-12-24", url: "https://example.com" },
  ],
});

const published = ["react", "socket.io-client", "foo-widget-kit", "foo-bar.baz", "f__o.o--c_a-r."]
  .concat(
    // More than fit on one page, on both sides of the names to find
    Array.from({ length: 2500 }, (_, i) => `foo-${i}`),
    Array.from({ length: 2500 }, (_, i) => `foo-bar-${i}`),
  )
  .sort();
const unpublished = ["bar-widget", "one-two-three-four-five"];

vi.stubGlobal("fetch", (url: string) => {
  if (url.endsWith("/snapshot.json.gz")) return Promise.resolve(new Response(gzipSync(snapshot)));
  if (url.includes("/unpublished/")) {
    const names = unpublished.filter((name) =>
      url.endsWith(`/${hash("sha1", name.replace(/[-._]/g, "")).slice(0, 3)}.txt`),
    );
    return Promise.resolve(new Response(names.join("\n")));
  }
  const {
    key,
    startkey = key,
    endkey = key,
    limit = Infinity,
  } = Object.fromEntries(
    Array.from(new URL(url).searchParams, ([name, value]) => [name, JSON.parse(value) as unknown]),
  ) as { key?: string; startkey?: string; endkey?: string; limit?: number };
  const rows = published
    .filter((id) => id >= startkey! && id <= endkey!)
    .slice(0, limit)
    .map((id) => ({ id }));
  return Promise.resolve(Response.json({ rows }));
});

test.for([
  ["react", "taken", []],
  ["fs", "refused", ["Name of a Node.js module"]],
  ["Foo", "refused", [expect.stringMatching(/^Not a valid name/)]],
  ["plough", "refused", ["Refused on 2026-12-24 for plugh: https://example.com"]],
  ["foowidget-kit", "refused", ["Same as foo-widget-kit apart from punctuation"]],
  ["foobarbaz", "refused", ["Same as foo-bar.baz apart from punctuation"]],
  ["foocar", "refused", ["Same as f__o.o--c_a-r. apart from punctuation"]],
  ["socketio-client", "refused", ["Same as socket.io-client apart from punctuation"]],
  ["barwidget", "refused", ["Same as bar-widget apart from punctuation"]],
  ["onetwothreefourfive", "refused", ["Same as one-two-three-four-five apart from punctuation"]],
  ["bar-widget", "clear", []],
  ["plughs", "refused", ["Edit distance 1 from plugh, which blocked plough"]],
  ["patios", "likely", ["Edit distance 2 from axios, which has 257245 dependents"]],
  ["sitemaqz", "maybe", ["Edit distance 2 from sitemap, which has 534 dependents"]],
  ["npm-publishable", "clear", []],
  ["@you/react", "clear", ["npm doesn’t compare scoped names"]],
] as const)("%s is %s", async ([name, verdict, reasons]) => {
  expect(await checkName(name)).toEqual({ name, verdict, reasons });
});
