import test from "node:test";
import assert from "node:assert/strict";
import { RadicleError, SEEDS, currentSeed, exploreDirectory, isSeedHost, onSeed, parseRadicleInput, parseRepo, unifiedDiff } from "../src/radicle/api.ts";
import { parseRadRoute, radHref, radLink, radPathHref, resolveRepoPath } from "../src/radicle/route.ts";
import {
  bundleFromPack,
  demuxPack,
  fetchRadicleBranch,
  parseAdvertisement,
  pktLine,
  rawPack,
  readPktLines,
} from "../src/radicle/clone.ts";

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
    seed: "oak.radicle.garden",
  });
  assert.deepEqual(parseRadicleInput("https://app.radicle.xyz/nodes/rosa.radicle.xyz/" + rid + "/issues"), {
    rid,
    seed: "rosa.radicle.xyz",
  });
  assert.equal(parseRadicleInput("bitsocialnet/gitcommons"), undefined);
  assert.equal(parseRadicleInput("rad:notarid"), undefined);
});

test("opens the seed Git URL the sidebar shows", () => {
  const z = rid.slice(4);
  assert.deepEqual(parseRadicleInput(`https://seed.radicle.at/${z}.git`), { rid, seed: "seed.radicle.at" });
  assert.deepEqual(parseRadicleInput(`https://seed.example.org:8443/${z}.git/`), { rid, seed: "seed.example.org:8443" });
  for (const bad of [
    `http://seed.radicle.garden/${z}.git`,
    `https://localhost/${z}.git`,
    `https://user:pw@seed.radicle.garden/${z}.git`,
    `https://seed.radicle.garden/${z}0OIl.git`,
    `https://seed.radicle.garden/x/${z}.git`,
  ])
    assert.equal(parseRadicleInput(bad), undefined, bad);
});

test("accepts public seed hosts only", () => {
  assert.ok(isSeedHost("seed.radicle.garden"));
  assert.ok(isSeedHost("seed.example.org:8443"));
  for (const bad of ["localhost", "printer.local", "a b.org", "evil.com/path", "https://seed.radicle.garden"])
    assert.equal(isSeedHost(bad), false, bad);
});

test("routes Radicle pages and rejects unsafe paths", () => {
  assert.deepEqual(parseRadRoute("#/rad"), { kind: "explore", seed: SEEDS[0] });
  assert.deepEqual(parseRadRoute("#/rad/seed.radicle.at"), { kind: "explore", seed: "seed.radicle.at" });
  assert.deepEqual(parseRadRoute(radLink(rid)), { kind: "find", rid });
  // Links saved while a moved host still answered open on its replacement.
  assert.equal(currentSeed("Seed.radicle.garden"), "oak.radicle.garden");
  assert.deepEqual(parseRadRoute(radHref("seed.radicle.garden", rid)), {
    kind: "repo",
    seed: "oak.radicle.garden",
    rid,
    tab: "files",
    path: "",
  });
  assert.equal(parseRadRoute(radPathHref("seed.radicle.garden", rid, "crates/radicle node/a.rs")).path, "crates/radicle node/a.rs");
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "issues", sha)).id, sha);
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "history", sha)).id, sha);
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "history", "nope")), null);
  assert.equal(parseRadRoute(radHref("seed.radicle.garden", rid, "issues", "nope")), null);
  assert.equal(parseRadRoute("#/rad/seed.radicle.garden/" + rid + "/files/%2E%2E"), null);
  assert.equal(parseRadRoute("#/radicle/heartwood/files"), null);
  assert.equal(parseRadRoute("#/rad/localhost/" + rid), null);
});

test("opening the directory retries a failed seed and pins subsequent searches to the working seed", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const host = new URL(url).hostname;
    seen.push(host);
    if (host === SEEDS[0]) throw new TypeError("unreachable");
    if (url.includes("search")) return new Response(null, { status: 429 });
    return Response.json([{ rid }]);
  });
  const signal = new AbortController().signal;
  const { seed, rows } = await exploreDirectory({ query: "", page: 0 }, signal);
  assert.equal(seed, SEEDS[1]);
  assert.equal(rows[0].rid, rid);
  await assert.rejects(exploreDirectory({ seed, query: "my project", page: 0 }, signal), /rate limiting/);
  await assert.rejects(exploreDirectory({ seed: SEEDS[0], query: "", page: 0 }, signal), /unreachable/);
  assert.deepEqual(seen, [SEEDS[0], seed, seed, SEEDS[0]]);
});

test("automatic seed selection stops immediately on cancellation and bounds failures", async (t) => {
  const controller = new AbortController();
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    attempts++;
    assert.ok(signal);
    if (attempts === 1) controller.abort();
    return new Response(null, { status: 503 });
  });
  const initial = { query: "", page: 0 };
  await assert.rejects(exploreDirectory(initial, controller.signal), { name: "AbortError" });
  assert.equal(attempts, 1);
  await assert.rejects(exploreDirectory(initial, new AbortController().signal), /No Radicle seed answered/);
  assert.equal(attempts, SEEDS.length + 1);
});

test("a link without a seed finds one that has the repository", async () => {
  const { signal } = new AbortController();
  let missing = [SEEDS[0]];
  const read = async (seed) => {
    if (missing.includes(seed)) throw new RadicleError(404, "missing");
    return seed;
  };
  assert.deepEqual(await onSeed(read, signal), { seed: SEEDS[1], value: SEEDS[1] });
  missing = SEEDS;
  await assert.rejects(onSeed(read, signal), /None of your seeds has this repository/);
});

test("resolves Markdown links from the containing file", () => {
  assert.equal(resolveRepoPath("setup.md"), "setup.md");
  assert.equal(resolveRepoPath("setup.md", "README.md"), "setup.md");
  assert.equal(resolveRepoPath("setup.md", "docs/guide.md"), "docs/setup.md");
  assert.equal(resolveRepoPath("./images/a b.png", "docs/guide.md"), "docs/images/a b.png");
  assert.equal(resolveRepoPath("../README.md", "docs/guide.md"), "README.md");
  assert.equal(resolveRepoPath("/setup.md", "docs/guide.md"), "setup.md");
  assert.equal(resolveRepoPath("../../../x.md", "docs/guide.md"), "x.md");
  assert.equal(resolveRepoPath("next.md?plain=1#top", "my docs/100%.md"), "my docs/next.md");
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

test("rejects malformed and truncated pkt-line headers", () => {
  const lines = (...input) => [...readPktLines(bytes(...input))].map(({ data }) => data && new TextDecoder().decode(data));
  assert.deepEqual(lines(pktLine("NAK\n"), "0000"), ["NAK\n", null]);
  assert.throws(() => lines(pktLine("NAK\n"), "00"), /Truncated/);
  assert.throws(() => lines("00zzNAK\n"), /Invalid/);
  assert.throws(() => lines("0g08NAK\n"), /Invalid/);
});

test("finds the pack in a response without side-band", () => {
  const pack = bytes("PACK", new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0]));
  assert.deepEqual(rawPack(bytes(pktLine("NAK\n"), pack)), pack);
  assert.throws(() => rawPack(bytes(pktLine("ERR upload-pack: not our ref\n"))), /refused the fetch: upload-pack: not our ref/);
  assert.throws(() => rawPack(bytes(pktLine("NAK\n"))), /did not send a Git pack/);
  assert.throws(() => rawPack(bytes(pktLine("NAK\n"), "garbage")), /Invalid Git response/);
});

test("wraps a fetched pack as a one-branch bundle", async () => {
  const bundle = bundleFromPack(sha, "main", bytes("PACK"));
  assert.equal(await bundle.text(), `# v2 git bundle\n${sha} refs/heads/main\n\nPACK`);
});

test("keeps the finished bundle within the 128 MiB import limit", () => {
  const limit = 128 * 1024 * 1024;
  const header = `# v2 git bundle\n${sha} refs/heads/main\n\n`.length;
  const pack = new Uint8Array(limit);
  assert.equal(bundleFromPack(sha, "main", pack.subarray(0, limit - header)).size, limit);
  assert.throws(() => bundleFromPack(sha, "main", pack.subarray(0, limit - header + 1)), /larger than 128 MiB/);
});

test("stops reading a ref advertisement past its budget", async (t) => {
  const chunk = new Uint8Array(1024 * 1024).fill(0x30);
  let reads = 0;
  let cancelled = false;
  t.mock.method(globalThis, "fetch", async () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          reads++;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }),
    ),
  );
  await assert.rejects(fetchRadicleBranch("seed.radicle.garden", rid, "main", sha), /advertises more refs/);
  assert.ok(cancelled);
  assert.ok(reads <= 34, String(reads));
});
