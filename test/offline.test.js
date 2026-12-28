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
    LATER: ["assets/online.js"],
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

test("the entry point loads from the network first and falls back to the cache offline", async () => {
  const scope = "https://local.example/";
  const handlers = {};
  const self = {
    registration: { scope },
    addEventListener: (key, fn) => {
      handlers[key] = fn;
    },
  };
  let online = true;
  const fetched = [];
  const cache = { match: async (url) => "cached " + url, put: async () => {} };
  runInNewContext(readFileSync("scripts/service-worker.js", "utf8"), {
    self,
    URL,
    VERSION: "test",
    PRECACHE: ["index.html", "assets/code.js"],
    LATER: ["assets/online.js"],
    caches: { open: async () => cache },
    fetch: async (request) => {
      fetched.push(request.url);
      if (!online) throw new TypeError("offline");
      return { ok: true, body: "network " + request.url };
    },
  });
  function match(path, mode) {
    let response;
    const request = { url: new URL(path, scope).href, method: "GET", mode, headers: new Headers() };
    handlers.fetch({ request, respondWith: (result) => (response = result) });
    return response;
  }
  assert.equal((await match("./", "navigate")).body, "network " + scope);
  assert.equal(await match("assets/code.js", "cors"), "cached " + scope + "assets/code.js");
  assert.deepEqual(fetched, [scope]);
  online = false;
  assert.equal(await match("./", "navigate"), "cached " + scope + "index.html");
});

test("installing skips online-only files, which are kept once something loads them", async () => {
  const scope = "https://local.example/";
  const handlers = {};
  const stored = new Map();
  const cache = {
    addAll: async (requests) => requests.forEach(({ url }) => stored.set(url, "installed")),
    match: async (url) => stored.get(url),
    put: async (url) => stored.set(url, "kept"),
  };
  runInNewContext(readFileSync("scripts/service-worker.js", "utf8"), {
    self: { registration: { scope }, addEventListener: (key, fn) => (handlers[key] = fn) },
    URL,
    Request,
    VERSION: "test",
    PRECACHE: ["index.html", "assets/code.js"],
    LATER: ["assets/online.js"],
    caches: { open: async () => cache },
    fetch: async () => ({
      ok: true,
      // Hosts leave out the length of compressed files.
      headers: new Headers({ "content-type": "text/javascript" }),
      clone: () => ({}),
    }),
  });
  let work;
  handlers.install({ waitUntil: (promise) => (work = promise) });
  await work;
  assert.deepEqual([...stored.keys()], [scope + "index.html", scope + "assets/code.js"]);
  const request = { url: scope + "assets/online.js", method: "GET", mode: "cors", headers: new Headers() };
  handlers.fetch({ request, respondWith: (response) => (work = response) });
  assert.equal((await work).ok, true);
  assert.equal(stored.get(request.url), "kept");
});
