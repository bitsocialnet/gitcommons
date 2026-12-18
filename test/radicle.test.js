import test from "node:test";
import assert from "node:assert/strict";
import { isSeedHost, parseRadicleInput, parseRepo, unifiedDiff } from "../src/radicle/api.ts";
import { parseRadRoute, radHref, radPathHref } from "../src/radicle/route.ts";
import { bundleFromPack, demuxPack, parseAdvertisement, pktLine } from "../src/radicle/clone.ts";

const rid = "rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5";
const sha = "77171ed57c8a6a2e36690a9685bebe1bd074adc4";
const bytes = (...parts) => {
  const chunks = parts.map((p) => (typeof p === "string" ? new TextEncoder().encode(p) : p));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) out.set(c, (offset += c.length) - c.length);
  return out;
};
const band = (n, payload) => {
  const data = bytes(new Uint8Array([n]), payload);
  return bytes((data.length + 4).toString(16).padStart(4, "0"), data);
};

test("opens Radicle IDs and explorer links", () => {
  assert.deepEqual(parseRadicleInput(rid), { rid });
  assert.deepEqual(parseRadicleInput(" z3gqcJUoA1n9HaHKufZs5FCSGazv5 "), { rid });
  assert.deepEqual(parseRadicleInput("https://radicle.network/nodes/seed.radicle.garden/" + rid), {
    rid,
    seed: "seed.radicle.garden",
  });
  assert.deepEqual(parseRadicleInput("https://app.radicle.xyz/nodes/rosa.radicle.xyz/" + rid + "/issues"), {
    rid,
    seed: "rosa.radicle.xyz",
  });
  assert.equal(parseRadicleInput("bitsocialnet/gitcommons"), undefined);
  assert.equal(parseRadicleInput("rad:notarid"), undefined);
});

test("accepts public seed hosts only", () => {
  assert.ok(isSeedHost("seed.radicle.garden"));
  assert.ok(isSeedHost("seed.example.org:8443"));
  for (const bad of ["localhost", "printer.local", "a b.org", "evil.com/path", "https://seed.radicle.garden"])
    assert.equal(isSeedHost(bad), false, bad);
});

test("routes Radicle pages and rejects unsafe paths", () => {
  assert.deepEqual(parseRadRoute("#/rad"), { kind: "explore", seed: "seed.radicle.garden" });
  assert.deepEqual(parseRadRoute("#/rad/oak.radicle.garden"), { kind: "explore", seed: "oak.radicle.garden" });
  assert.deepEqual(parseRadRoute(radHref("seed.radicle.garden", rid)), {
    kind: "repo",
    seed: "seed.radicle.garden",
    rid,
    tab: "files",
    path: "",
  });
  assert.equal(parseRadRoute(radPathHref("seed.radicle.garden", rid, "crates/radicle node/a.rs")).path, "crates/radicle node/a.rs");
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "issues", sha)).id, sha);
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "issues", "nope")), null);
  assert.equal(parseRadRoute("#/rad/seed.radicle.garden/" + rid + "/files/%2E%2E"), null);
  assert.equal(parseRadRoute("#/radicle/heartwood/files"), null);
  assert.equal(parseRadRoute("#/rad/localhost/" + rid), null);
});

test("reads both httpd repository payload shapes", () => {
  const current = parseRepo({
    rid,
    delegates: [{ id: "did:key:z6Mkabc", alias: "alice" }],
    threshold: 1,
    seeding: 25,
    payloads: {
      "xyz.radicle.project": {
        data: { name: "heartwood", description: "Radicle", defaultBranch: "main" },
        meta: { head: sha, issues: { open: 2 }, patches: { open: 1 } },
      },
    },
  });
  assert.equal(current.name, "heartwood");
  assert.equal(current.head, sha);
  assert.equal(current.issues.open, 2);
  const search = parseRepo({
    rid,
    delegates: ["did:key:z6Mkabc"],
    seeds: 13,
    payloads: { "xyz.radicle.project": { name: "heartwood", description: "", defaultBranch: "trunk" } },
  });
  assert.equal(search.defaultBranch, "trunk");
  assert.equal(search.seeding, 13);
  assert.deepEqual(search.delegates, [{ id: "did:key:z6Mkabc" }]);
  assert.equal(search.head, undefined);
});

test("turns httpd diffs into unified diffs", () => {
  const text = unifiedDiff({
    files: [
      {
        status: "modified",
        path: "a.txt",
        diff: {
          type: "plain",
          hunks: [
            {
              header: "@@ -1,2 +1,2 @@\n",
              lines: [
                { line: "same\n", type: "context" },
                { line: "old\n", type: "deletion" },
                { line: "new\n", type: "addition" },
              ],
            },
          ],
        },
      },
    ],
  });
  assert.equal(text, "diff modified a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n same\n-old\n+new");
});

test("parses a seed's ref advertisement", () => {
  const advert = bytes(
    pktLine("# service=git-upload-pack\n"),
    "0000",
    pktLine(`${sha} HEAD\0multi_ack side-band-64k ofs-delta symref=HEAD:refs/heads/main shallow\n`),
    pktLine(`${sha} refs/heads/main\n`),
    pktLine(`${"a".repeat(40)} refs/namespaces/z6Mk/refs/cobs/xyz.radicle.issue/${"b".repeat(40)}\n`),
    "0000",
  );
  const refs = parseAdvertisement(advert);
  assert.equal(refs.head, sha);
  assert.equal(refs.symref, "refs/heads/main");
  assert.equal(refs.refs.get("refs/heads/main"), sha);
  assert.ok(refs.capabilities.has("side-band-64k"));
  assert.equal(refs.refs.size, 3);
});

test("collects the pack from side-band data and reports seed errors", () => {
  const pack = bytes("PACK", new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0]));
  const response = bytes(pktLine("NAK\n"), band(2, "Counting objects\n"), band(1, pack.subarray(0, 6)), band(1, pack.subarray(6)), "0000");
  const progress = [];
  assert.deepEqual(demuxPack(response, (m) => progress.push(m)), pack);
  assert.deepEqual(progress, ["Counting objects\n"]);
  assert.throws(() => demuxPack(bytes(pktLine("NAK\n"), band(3, "upload-pack: not our ref\n"))), /not our ref/);
  assert.throws(() => demuxPack(bytes(pktLine("ERR access denied\n"))), /access denied/);
});

test("wraps a fetched pack as a one-branch bundle", async () => {
  const bundle = bundleFromPack(sha, "main", bytes("PACK"));
  assert.equal(await bundle.text(), `# v2 git bundle\n${sha} refs/heads/main\n\nPACK`);
});
