import assert from "node:assert/strict";
import test from "node:test";
import { parseServices, parseTrackers, publicHost } from "../src/services.ts";
import { parseRoute } from "../src/project.ts";
import { SEEDS, seedOrder } from "../src/radicle/api.ts";

test("a service is a public host, however it is pasted", () => {
  assert.equal(publicHost(" https://Seed.Example.org/ "), "seed.example.org");
  assert.equal(publicHost("wss://rpc.example.org:9000"), "rpc.example.org:9000");
  for (const bad of [
    "",
    "localhost",
    "printer.local",
    "seed.example.org/path",
    "user@example.org",
    "a b.org",
  ])
    assert.equal(publicHost(bad), undefined, bad);
});

test("trackers must be secure WebSocket addresses", () => {
  assert.deepEqual(
    parseTrackers("wss://one.example\nwss://two.example/announce, wss://one.example"),
    ["wss://one.example/", "wss://two.example/announce"],
  );
  assert.deepEqual(parseTrackers("  "), []);
  for (const bad of [
    "ws://one.example",
    "https://one.example",
    "one.example",
    "wss://u:p@one.example",
  ])
    assert.throws(() => parseTrackers(bad), /not a wss/, bad);
});

test("damaged choices return to the defaults", () => {
  assert.deepEqual(parseServices(null), {});
  assert.deepEqual(parseServices("{broken"), {});
  assert.deepEqual(parseServices("null"), {});
  assert.deepEqual(parseServices('{"seed":"localhost","trackers":["ws://x"],"accounts":5}'), {});
  assert.deepEqual(parseServices('{"seed":"seed.example.org","trackers":["wss://t.example"]}'), {
    seed: "seed.example.org",
    trackers: ["wss://t.example/"],
  });
});

test("the chosen seed answers alone when the public ones are left out", (t) => {
  const store = {};
  t.mock.getter(globalThis, "localStorage", () => ({ getItem: () => JSON.stringify(store) }));
  assert.deepEqual(seedOrder(), SEEDS);
  store.seed = "seed.example.org";
  assert.deepEqual(seedOrder(), ["seed.example.org", ...SEEDS]);
  store.onlySeed = true;
  assert.deepEqual(seedOrder(), ["seed.example.org"]);
  // This address only redirects, and requests refuse redirects.
  store.seed = "seed.radicle.garden";
  assert.deepEqual(seedOrder(), ["oak.radicle.garden"]);
  delete store.seed;
  assert.deepEqual(parseServices(JSON.stringify(store)), {});
});

test("an owner named import keeps its project pages", () => {
  assert.equal(parseRoute("#/import/tool/discussions")?.repo, "import/tool");
});
