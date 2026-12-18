import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("offline reloads at a nested mount share one index and ignore unrelated traffic", async () => {
  const scope = "https://local.example/gitcommons/";
  const handlers = {};
  const self = {
    registration: { scope },
    addEventListener: (key, fn) => {
      handlers[key] = fn;
    },
  };
  const cache = { match: async (url) => url };
  runInNewContext(readFileSync("scripts/service-worker.js", "utf8"), {
    self,
    URL,
    VERSION: "test",
    PRECACHE: ["index.html", "assets/code.js"],
    caches: { open: async () => cache },
  });
  function match(path, mode = "navigate", method = "GET") {
    let response;
    handlers.fetch({
      request: { url: new URL(path, scope).href, method, mode, headers: new Headers() },
      respondWith(result) {
        response = result;
      },
    });
    return response;
  }
  for (const link of [
    "./",
    "?test=1#/repo/project/files",
    "./index.html#/org/repo/patches/share/example",
    "#/org/repo/files/HEAD/README.md",
  ])
    assert.equal(await match(link), scope + "index.html");
  assert.equal(await match("mirror/trees/123.json", "cors"), scope + "mirror/trees/123.json");
  assert.equal(
    await match("mirrors/org/repo/blobs/abc.bin"),
    scope + "mirrors/org/repo/blobs/abc.bin",
  );
  for (const link of [
    "https://other.example/",
    "../",
    "gitcommons.zip",
    "api/data",
    "assets/code.js?q=1",
  ])
    assert.equal(match(link), undefined);
  assert.equal(match("mirror/project.json", "cors", "POST"), undefined);
});
