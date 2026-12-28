import assert from "node:assert/strict";
import test from "node:test";
import { arrange, loadFeed } from "../src/feed.ts";
import { MAX_STARS, parseStars } from "../src/stars.ts";

const rid = "rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5";
const star = { id: rid, name: "heartwood", at: 1 };
const day = 86400000;
const noon = new Date(2026, 10, 20, 12).getTime();
const commit = (at, title, repo = star) => ({
  star: repo,
  kind: "commit",
  title,
  by: "A",
  at,
  href: "#" + title,
});

test("stored stars drop anything that is not a repository", () => {
  assert.deepEqual(parseStars(null), []);
  assert.deepEqual(parseStars("{broken"), []);
  assert.deepEqual(parseStars('{"id":"a"}'), []);
  assert.deepEqual(
    parseStars(
      JSON.stringify([
        star,
        star,
        null,
        { id: "javascript:alert(1)", name: "x", at: 1 },
        { id: "../..", at: 1 },
        { id: "bitsocialnet/seedit", name: 5, description: 7, at: "soon" },
      ]),
    ),
    [star, { id: "bitsocialnet/seedit", name: "bitsocialnet/seedit", description: "", at: 0 }],
  );
  assert.ok(MAX_STARS > 0);
});

test("the feed is newest first and folds a day of commits into one row", () => {
  const other = { id: "bitsocialnet/seedit", name: "seedit", at: 1 };
  const rows = arrange(
    [
      commit(noon - 2000, "older"),
      commit(noon, "newest"),
      commit(noon - 1000, "middle"),
      commit(noon - day, "yesterday"),
      commit(noon - 500, "elsewhere", other),
      { ...commit(noon - 1500, "bug"), kind: "issue" },
      commit(NaN, "undated"),
      commit(0, "epoch"),
    ],
    noon + 1,
  );
  assert.deepEqual(
    rows.map(({ title, more }) => [title, more]),
    [
      ["newest", 2],
      ["elsewhere", undefined],
      ["bug", undefined],
      ["yesterday", undefined],
    ],
  );
  // A clock set in the future cannot pin a row to the top. One that is a minute fast is fine.
  const clocks = arrange(
    [commit(noon + 400 * day, "future"), commit(noon - day, "old"), commit(noon + 60000, "fast")],
    noon,
  );
  assert.deepEqual(
    clocks.map(({ title, at, undated }) => [title, at, undated]),
    [
      ["fast", noon, undefined],
      ["old", noon - day, undefined],
      ["future", noon, true],
    ],
  );
  // Rows that were already arranged keep their counts when more repositories arrive.
  assert.deepEqual(arrange(rows, noon + 1), rows);
});

test("a repository that fails or hangs does not hide the others", async (t) => {
  const head = "77171ed57c8a6a2e36690a9685bebe1bd074adc4";
  const hung = { id: "rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5", name: "hung" };
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    const { pathname } = new URL(url);
    if (decodeURIComponent(pathname).includes(hung.id))
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    if (!decodeURIComponent(pathname).includes(rid)) return new Response(null, { status: 404 });
    if (pathname.endsWith("/commits"))
      return Response.json([
        { id: head, summary: "Fix it", author: { name: "Ada" }, committer: { time: noon / 1000 } },
      ]);
    if (/\/(?:issues|patches)$/.test(pathname)) return Response.json([]);
    return Response.json({
      rid,
      payloads: { "xyz.radicle.project": { data: { name: "heartwood" }, meta: { head } } },
    });
  });
  const lost = { id: "rad:z2vj8AW1HqtMjqPBxTT85NJHKys1P", name: "gone" };
  const reports = [];
  const { signal } = new AbortController();
  const feed = await loadFeed([hung, lost, star], signal, (next) => reports.push(next), 200);
  // The answer that arrived is shown while the other is still being waited for.
  const early = reports.find(({ entries }) => entries.length);
  assert.ok(early.waiting > 0);
  assert.deepEqual(
    feed.entries.map(({ title, by }) => [title, by]),
    [["Fix it", "Ada"]],
  );
  assert.deepEqual(
    feed.failed.map((failure) => failure.star.name),
    ["gone", "hung"],
  );
});
