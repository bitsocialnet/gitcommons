import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  change,
  createPatch,
  diffLines,
  editable,
  readEdit,
  reviewHash,
  validTitle,
} from "../src/patch.ts";
import { parseRoute } from "../src/project.ts";

const repo = "bitsocialnet/gitcommons",
  sha = "1".repeat(40),
  path = "new file ü.md";
function base(text) {
  const oid = createHash("sha1")
    .update("blob " + Buffer.byteLength(text) + "\0" + text)
    .digest("hex");
  return { repo, sha, path, oid };
}
test("a clean browser can recreate a byte-exact Git patch from the link", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "gc-patch-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [before, after] of [
    ["", "First line\n"],
    ["a\r\nb\r\n", "a\r\nchanged\r\n"],
    ["a\nb", "a\nc"],
    ["last\n", "last"],
    ["🐈\n", "🐉\n"],
    ["\ufeffhéllo\n", "\ufeff你好\n"],
    ["a\nb\n", ""],
  ]) {
    const edit = change(base(before), before, after, "Test 🐱");
    const route = parseRoute(reviewHash(edit));
    assert.deepEqual(readEdit(route.repo, route.share), edit);
    const input = await createPatch(before, edit);
    writeFileSync(join(cwd, path), before);
    execFileSync("git", ["apply", "--check", "-"], { input, cwd });
    execFileSync("git", ["apply", "-"], { input, cwd });
    assert.equal(readFileSync(join(cwd, path), "utf8"), after);
  }
});
test("review data cannot select a different project, path traversal, or the wrong base", async () => {
  const edit = change(base("text"), "text", "new", "Change");
  const token = (obj) => reviewHash(obj).split("/").at(-1);
  const invalid = [
    { repo: "some/other" },
    { sha: "main" },
    { start: -1 },
    { end: 0.1 },
    { oid: "" },
    { path: "../test" },
    { path: ".GiT/config" },
    { path: "f\n--- b/extra" },
    { path: "a\\b" },
    { insert: 42 },
    { title: "" },
  ];
  for (const changes of invalid)
    assert.throws(() => readEdit(repo, token({ ...edit, ...changes })));
  assert.throws(() => readEdit(repo, "A".repeat(32001)));
  assert.throws(() => readEdit(repo, "truncated"));
  await assert.rejects(createPatch("other", edit), /original file/);
  await assert.rejects(createPatch("text", { ...edit, end: 90 }), /original file/);
  await assert.rejects(createPatch("text", { ...edit, insert: "\0" }), /valid UTF-8/);
  assert.equal(reviewHash({ ...edit, insert: "x".repeat(24001) }), undefined);
});
test("only safe regular text files can be edited", () => {
  const file = { type: "blob", mode: "100644", text: "hello" };
  assert.ok(editable(file, path));
  for (const change of [
    { type: "tree" },
    { mode: "120000" },
    { text: undefined },
    { text: "mixed\r\nlines\n" },
  ])
    assert.equal(editable({ ...file, ...change }, path), false);
});
test("the diff preview keeps a trailing blank context line", async () => {
  const before = "old\n\n",
    edit = change(base(before), before, "new\n\n", "Edit");
  const diff = await createPatch(before, edit);
  assert.ok(diff.endsWith("+new\n \n"));
  assert.deepEqual(diffLines(diff).slice(-3), ["-old", "+new", " "]);
  assert.deepEqual(diffLines("a\nb"), ["a", "b"]);
});
test("the editor rejects review titles the link decoder would refuse", () => {
  for (const title of ["Fix\treadme", "Fix\nreadme", "x".repeat(101), " "]) {
    assert.equal(validTitle(title), false);
    assert.throws(() => change(base("a"), "a", "b", title), /patch title/);
  }
  assert.ok(validTitle("Fix readme"));
  const edit = change(base("a"), "a", "b", "  Fix readme  ");
  const route = parseRoute(reviewHash(edit));
  assert.equal(readEdit(route.repo, route.share).title, "Fix readme");
  const token = reviewHash({ ...edit, title: "Fix\treadme" }).split("/").at(-1);
  assert.throws(() => readEdit(repo, token), /Invalid or incomplete/);
});
