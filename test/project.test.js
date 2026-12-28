import assert from "node:assert/strict";
import test from "node:test";
import {
  isCommunity,
  loadManifest,
  loadCommit,
  loadReadme,
  parseManifest,
  parseRoute,
  resolveReadmeRef,
  seeditUrl,
} from "../src/project.ts";
import { fromPeer, isProjectPost, isProjectReply, safeLink } from "../src/comments.ts";

const cid = "QmVZ62VuHYXavTwe9UN2kSMGy9SxxvYDn6jBfg4FpRPrfi";
const replyCid = "Qmcw1B7GmPfm5WAXJQPG4EUrVC2rY5K8btsAZG8PqV2bob";
const address = "askseedit.bso";

test("rate limits can use the labeled last known commit while missing projects fail", async (t) => {
  let respond = () =>
    new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
  t.mock.method(globalThis, "fetch", async () => respond());
  const read = (repo) => loadCommit(repo, new AbortController().signal);
  const pilot = await read("bitsocialnet/seedit");
  assert.ok(pilot.cachedAt && pilot.sha);
  await assert.rejects(read("other/repo"), /request limit/);
  respond = () => Response.json([{ sha: "fresh" }]);
  assert.deepEqual(await read("other/repo"), { sha: "fresh" });
  respond = () => new Response(null, { status: 429 });
  assert.equal((await read("other/repo")).sha, "fresh");
  respond = () => new Response(null, { status: 404 });
  await assert.rejects(read("bitsocialnet/seedit"), /404/);
});

test("README links and images resolve within the selected repo and revision", () => {
  const raw = "https://raw.githubusercontent.com/other/repo/main/";
  const blob = "https://github.com/other/repo/blob/main/";
  const readme = "docs/README.md";
  assert.equal(resolveReadmeRef("/assets/logo.png", raw, readme).href, raw + "assets/logo.png");
  assert.equal(resolveReadmeRef("/docs/guide.md", blob, readme).href, blob + "docs/guide.md");
  assert.equal(resolveReadmeRef("guide.md", blob, readme).href, blob + "docs/guide.md");
  assert.equal(
    resolveReadmeRef("//example.org/logo.png", raw, readme).href,
    "https://example.org/logo.png",
  );
});

test("root Markdown loads without spending a GitHub API request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("# Project"));
  assert.deepEqual(await loadReadme("other/repo", new AbortController().signal), {
    markdown: "# Project",
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(
    fetch.mock.calls[0].arguments[0],
    "https://raw.githubusercontent.com/other/repo/HEAD/README.md",
  );
});

test("thread permalinks carry both the community and the original CID to Seedit", () => {
  const route = parseRoute("#/bitsocialnet/seedit/discussions/" + address + "/" + cid);
  assert.equal(
    seeditUrl(route.address, route.cid),
    "https://seedit.app/#/s/askseedit.bso/comments/" + cid,
  );
  assert.equal(parseRoute("#/bitsocialnet/seedit/readme/" + address + "/" + cid), null);
  assert.equal(parseRoute("#/bitsocialnet/seedit/discussions/" + address), null);
  assert.equal(parseRoute("#/bitsocialnet/../discussions"), null);
  assert.equal(
    parseRoute("#/bitsocialnet/seedit/discussions/" + address + "/" + cid + "/extra"),
    null,
  );
});

test("manifests accept supported names and public keys", () => {
  assert.deepEqual(parseManifest({ community: address }), { community: address });
  assert.ok(isCommunity("12D3KooWSoiSsECHbZESPmehhUpBZJQcYvnJH3HivjYJFY4iVxfE"));
  assert.throws(() => parseManifest({ community: "../wrong" }));
  assert.throws(() => parseManifest(null));
});

test("community routes and manifests normalize names while preserving public keys", () => {
  for (const [input, expected] of [
    ["AskSeedit.BSO", "askseedit.bso"],
    ["12D3KooW" + "Ab".repeat(22), "12D3KooW" + "Ab".repeat(22)],
  ]) {
    assert.equal(parseManifest({ community: input }).community, expected);
    assert.equal(parseRoute("#/owner/project/discussions/" + input + "/" + cid).address, expected);
  }
});

test("a second repository onboards with its remote root manifest, with no registry entry", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ community: "other.bso" }),
  );
  assert.deepEqual(await loadManifest("maintainer/second", new AbortController().signal), {
    community: "other.bso",
    example: false,
  });
  assert.equal(
    mock.mock.calls[0].arguments[0],
    "https://raw.githubusercontent.com/maintainer/second/HEAD/gitcommons.json",
  );
});

test("upstream manifests override pilots and invalid responses never select an example", async (t) => {
  let response = () => Response.json({ community: "project.bso" });
  t.mock.method(globalThis, "fetch", async () => response());
  const read = (repo) => loadManifest(repo, new AbortController().signal);
  assert.equal((await read("bitsocialnet/seedit")).community, "project.bso");
  response = () => new Response(null, { status: 404 });
  assert.deepEqual(await read("bitsocialnet/seedit"), { community: address, example: true });
  assert.equal(await read("other/repo"), null);
  response = () => Response.json(null);
  await assert.rejects(read("bitsocialnet/seedit"), /gitcommons.json/);
  response = () => new Response(null, { status: 503 });
  await assert.rejects(read("bitsocialnet/seedit"), /HTTP 503/);
});
test("a deep link cannot silently display a reply, another community, or an unrelated thread", () => {
  const post = fromPeer({ cid, depth: 0, title: "Example" }, address);
  assert.ok(isProjectPost(post, address, cid));
  assert.equal(isProjectPost(post, "other.bso", cid), false);
  const reply = fromPeer({ cid: replyCid, postCid: cid, depth: 1 }, address);
  assert.equal(isProjectPost(reply, address, replyCid), false);
  assert.ok(isProjectReply(reply, post));
  assert.equal(isProjectReply({ ...reply, root: replyCid }, post), false);
});

test("a hierarchical reply distinguishes embedded children from unloaded pages", () => {
  const row = { cid: replyCid, postCid: cid, depth: 1, replyCount: 1 };
  const reply = (replies) => fromPeer({ ...row, replies }, address);
  assert.equal(reply({ pages: { new: { comments: [{}] } } }).hasUnloadedReplies, false);
  assert.equal(
    reply({ pages: { new: { comments: [{}], nextCid: cid } } }).hasUnloadedReplies,
    true,
  );
  assert.equal(reply({ pageCids: { new: cid } }).hasUnloadedReplies, true);
  assert.equal(reply(undefined).hasUnloadedReplies, true);
});

test("removed content and non-web post links stay out of rendered contributions", () => {
  const hidden = fromPeer(
    {
      removed: true,
      content: "Example",
      title: "Example",
      author: { displayName: "Author" },
      link: "https://example.org",
    },
    address,
  );
  assert.equal(hidden.content, null);
  assert.equal(hidden.author, null);
  assert.equal(hidden.link, null);
  assert.equal(safeLink("file:///tmp/example"), undefined);
  assert.equal(safeLink("https://example.org"), "https://example.org/");
});

test("pilot discussions and dated metadata survive an unreachable GitHub without guessing other bindings", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Network down");
  });
  const signal = new AbortController().signal;
  const { resolutions, ...pilot } = await loadManifest("bitsocialnet/5chan", signal);
  assert.deepEqual(pilot, { community: "5chan-feedback.bso", example: true, offline: true });
  assert.equal(Object.values(resolutions)[0].release, "v0.10.4");
  assert.ok((await loadCommit("bitsocialnet/5chan", signal)).cachedAt);
  await assert.rejects(loadManifest("unknown/project", signal), /Unable to reach/);
  await assert.rejects(loadManifest("bitsocialnet/5chan", AbortSignal.abort()), /Network down/);
});

test("discussion release links require valid CIDs and full commit IDs", () => {
  const record = { commit: "a".repeat(40), release: "v1.0", releaseCommit: "b".repeat(40) };
  const config = { community: address, resolutions: { [cid]: record } };
  assert.deepEqual(parseManifest(config), config);
  const titled = { community: address, resolutions: { [cid]: { ...record, title: "Image paste" } } };
  assert.deepEqual(parseManifest(titled), titled);
  for (const bad of [
    { ...record, title: {} },
    { ...record, title: "label\nnext" },
    { ...record, title: "a".repeat(161) },
    { ...record, release: "../test" },
    { ...record, commit: "main" },
    { ...record, releaseCommit: "xyz" },
  ])
    assert.throws(
      () => parseManifest({ ...config, resolutions: { [cid]: bad } }),
      /Invalid resolution/,
    );
  assert.throws(
    () => parseManifest({ ...config, resolutions: { unrelated: record } }),
    /Invalid resolution/,
  );
});

test("a response body that fails after the headers keeps the offline fallback", async (t) => {
  const broken = (reason = new TypeError("network error")) =>
    new Response(new ReadableStream({ start: (stream) => stream.error(reason) }));
  let respond = () => broken();
  t.mock.method(globalThis, "fetch", async () => respond());
  const read = (repo, signal = new AbortController().signal) => loadManifest(repo, signal);
  assert.deepEqual(await read("bitsocialnet/seedit"), {
    community: address,
    example: true,
    offline: true,
  });
  await assert.rejects(read("other/repo"), /Unable to reach/);
  respond = () => new Response("{");
  await assert.rejects(read("bitsocialnet/seedit"), SyntaxError);
  const controller = new AbortController();
  const cancelled = new DOMException("Cancelled", "AbortError");
  respond = () => {
    controller.abort(cancelled);
    return broken(cancelled);
  };
  await assert.rejects(
    read("bitsocialnet/seedit", controller.signal),
    (error) => error === cancelled,
  );
});
