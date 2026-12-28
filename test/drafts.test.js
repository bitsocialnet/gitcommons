import assert from "node:assert/strict";
import test from "node:test";
import { draftKey, otherDraft, readDraft } from "../src/drafts.ts";

const id = (letter) => letter.repeat(40);
const base = (sha, oid, path = "README.md", repo = "a/b") => ({
  repo,
  sha: id(sha),
  path,
  oid: id(oid),
});
const draft = JSON.stringify({ title: "Fix", body: "text" });
function storage(entries) {
  const map = new Map(entries);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

test("a draft follows its file to a newer commit that left the file alone", () => {
  const store = storage([[draftKey(base("1", "a")), draft]]);
  const next = base("2", "a");
  assert.equal(otherDraft(next, undefined, store), undefined);
  assert.deepEqual(readDraft(draftKey(next), store), { title: "Fix", body: "text" });
  assert.equal(readDraft(draftKey(base("1", "a")), store), undefined);
});

test("a draft of a file that changed is offered with the version it started from", () => {
  const old = base("1", "a");
  const store = storage([
    [draftKey(old), draft],
    [draftKey(base("1", "a", "OTHER.md")), draft],
    [draftKey(base("1", "a", "README.md", "c/d")), draft],
    ["gitcommons.draft:{broken", draft],
    ["unrelated", "1"],
  ]);
  assert.deepEqual(otherDraft(base("2", "b"), undefined, store), old);
  assert.equal(store.length, 5);
});

test("an existing draft is never replaced by an older one", () => {
  const next = base("2", "a");
  const newer = JSON.stringify({ title: "Newer", body: "kept" });
  const store = storage([
    [draftKey(base("1", "a")), draft],
    [draftKey(next), newer],
  ]);
  assert.deepEqual(otherDraft(next, undefined, store), base("1", "a"));
  assert.equal(readDraft(draftKey(next), store).title, "Newer");
});

test("drafts of an edit and of a patch revision stay apart", () => {
  const store = storage([[draftKey(base("1", "a"), "patch1"), draft]]);
  assert.equal(otherDraft(base("2", "b"), undefined, store), undefined);
  assert.equal(otherDraft(base("2", "b"), "patch2", store), undefined);
  assert.deepEqual(otherDraft(base("2", "b"), "patch1", store), base("1", "a"));
});
