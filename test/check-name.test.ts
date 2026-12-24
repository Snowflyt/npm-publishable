import { gunzipSync, gzipSync } from "node:zlib";

import { expect, test, vi } from "vitest";

import { checkName } from "../src/index.ts";

const snapshot = JSON.stringify({
  dependents: { axios: 257245, sitemap: 534, "socket.io-client": 16968 },
  likely: 700,
  refusals: [
    { name: "plough", similarTo: ["plugh"], date: "2026-12-24", url: "https://example.com" },
  ],
});

const published = ["react", "socket.io-client", "foo-widget-kit"];
const unpublished = ["bar-widget"];

vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
  if (url.endsWith("/snapshot.json.gz")) return Promise.resolve(new Response(gzipSync(snapshot)));
  if (init?.method === "HEAD") {
    const name = url.slice("https://registry.npmjs.org/".length);
    const status = published.includes(name) || unpublished.includes(name) ? 200 : 404;
    return Promise.resolve(new Response(null, { status }));
  }
  const { keys } = JSON.parse(gunzipSync(init!.body as Buffer).toString()) as { keys: string[] };
  const rows = keys.filter((key) => published.includes(key)).map((id) => ({ id }));
  return Promise.resolve(Response.json({ rows }));
});

test.for([
  ["react", "taken", []],
  ["fs", "refused", ["Name of a Node.js module"]],
  ["Foo", "refused", [expect.stringMatching(/^Not a valid name/)]],
  ["plough", "refused", ["Refused on 2026-12-24 for plugh: https://example.com"]],
  ["foowidget-kit", "refused", ["Same as foo-widget-kit apart from punctuation"]],
  ["socketio-client", "refused", ["Same as socket.io-client apart from punctuation"]],
  ["barwidget", "refused", ["Same as bar-widget apart from punctuation"]],
  ["bar-widget", "clear", []],
  ["plughs", "refused", ["Edit distance 1 from plugh, which blocked plough"]],
  ["patios", "likely", ["Edit distance 2 from axios, which has 257245 dependents"]],
  ["sitemaqz", "maybe", ["Edit distance 2 from sitemap, which has 534 dependents"]],
  ["npm-publishable", "clear", []],
  ["@you/react", "clear", ["npm doesn’t compare scoped names"]],
] as const)("%s is %s", async ([name, verdict, reasons]) => {
  expect(await checkName(name)).toEqual({ name, verdict, reasons });
});
