import assert from "node:assert/strict";
import test from "node:test";
import { loadMirrorReadme, mirrorBase } from "../src/snapshot.ts";

function mirror(t, entries) {
  const base = mirrorBase("other/project");
  const files = new Map([
    [base + "commits/abc.json", JSON.stringify({ tree: "root" })],
    [base + "trees/root.json", JSON.stringify(entries)],
    [base + "blobs/upper.bin", "# Upper"],
    [base + "blobs/lower.bin", "# Lower"],
  ]);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.ok(files.has(url));
    return new Response(files.get(url));
  });
  return loadMirrorReadme(JSON.stringify(["other/project", "abc"]), new AbortController().signal);
}

test("a root readme.md is found when README.md is absent", async (t) => {
  const entries = [
    { name: "docs", type: "tree", oid: "docs" },
    { name: "readme.md", type: "blob", oid: "lower" },
  ];
  assert.deepEqual(await mirror(t, entries), { markdown: "# Lower" });
});

test("README.md wins over other README spellings and non-Markdown files are ignored", async (t) => {
  const entries = [
    { name: "README.md", type: "blob", oid: "upper" },
    { name: "readme.md", type: "blob", oid: "lower" },
  ];
  assert.deepEqual(await mirror(t, entries), { markdown: "# Upper" });
  t.mock.restoreAll();
  const other = [
    { name: "README.txt", type: "blob", oid: "upper" },
    { name: "readme.md", type: "tree", oid: "lower" },
  ];
  assert.equal(await mirror(t, other), null);
});
