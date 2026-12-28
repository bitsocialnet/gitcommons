import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { cloneUrl, publish, readBranch, readHosted, readRefs } from "../src/git/host.ts";
import { digest, signBranch } from "../src/git/identity.ts";
import { bundleHeader, MAX_HEADER, MAX_REFS, refList, writeHeader } from "../src/git/pack.ts";
import { checkedBundle, seedFile } from "../src/git/sync.ts";
import { hosted, put, setup } from "./host-setup.js";

async function project(t, ...args) {
  const { dir, host, person } = setup(t);
  const { address } = await host("--open", ...args);
  const alice = person("alice");
  const target = { host: address, publicKey: await alice.key(), repo: "alice/grove" };
  const remote = "gitcommons::" + cloneUrl(target);
  await alice.git("init", "-q", "-b", "main", "work");
  await alice.git("-C", "work", "remote", "add", "origin", remote);
  const work = (...rest) => alice.git("-C", "work", ...rest);
  const refused = async (reason, ...rest) => {
    const { code, err } = await alice.tryGit("-C", "work", "push", "origin", ...rest);
    assert.notEqual(code, 0, rest.join(" "));
    assert.match(err, reason);
  };
  const commit = (text) => alice.commit("work", text);
  const names = async () => refList(await readRefs(target, await readBranch(target)));
  return { dir, host, person, alice, target, remote, work, refused, commit, names };
}

test("pushed branches and tags reach every kind of clone", async (t) => {
  const { person, target, remote, work, commit, names } = await project(t);
  await commit("One\n");
  await work("push", "-qu", "origin", "main");
  assert.equal((await readBranch(target)).refs, undefined, "one branch keeps the older format");

  // Several names in one push are one signed revision.
  const release = await commit("Two\n");
  await work("tag", "v1.0");
  await work("push", "-q", "origin", "main", "v1.0");
  const two = await hosted(target);
  assert.deepEqual([two.origin.seq, two.origin.head, two.origin.refs.since], [2, release, 1]);
  await work("tag", "-a", "v1.1", "-m", "Annotated 🌲");
  await work("switch", "-qc", "topic/next");
  await commit("Three, on a branch\n");
  await work("push", "-q", "--tags");
  await work("push", "-q", "origin", "topic/next");
  await work("switch", "-q", "main");
  const four = await hosted(target);
  assert.equal(four.origin.seq, 4);
  assert.equal(four.origin.head, release);
  const local = (await work("show-ref", "--dereference", "--branches", "--tags")) + "\n";
  assert.equal(await names(), local);
  assert.equal(await digest(new TextEncoder().encode(local)), four.origin.refs.digest);
  // Naming an existing commit sends its name, not its files.
  assert.ok((await readHosted(target, four.origin, two)).wireBytes < 1500);

  const bob = person("bob");
  const tags = async (copy) => (await bob.git("-C", copy, "tag")).split("\n");
  for (const [copy, address] of [["plain", cloneUrl(target)], ["checked", remote]]) {
    await bob.git("clone", "-q", address, copy);
    assert.deepEqual(await tags(copy), ["v1.0", "v1.1"]);
    assert.equal(await bob.git("-C", copy, "rev-parse", "--abbrev-ref", "HEAD"), "main");
    assert.equal(await bob.git("-C", copy, "cat-file", "tag", "v1.1"), await work("cat-file", "tag", "v1.1"));
    await bob.git("-C", copy, "switch", "-q", "topic/next");
    assert.equal(await bob.git("-C", copy, "rev-parse", "HEAD"), await work("rev-parse", "topic/next"));
    assert.equal(await bob.git("-C", copy, "fsck", "--full", "--strict"), "");
    await bob.git("-C", copy, "switch", "-q", "main");
  }

  // Git follows a new annotated tag by itself, with and without the helper.
  await commit("Four\n");
  await work("tag", "-a", "v1.2", "-m", "Another release");
  await work("push", "-q", "--follow-tags", "origin", "main");
  assert.equal((await readBranch(target)).seq, 5);
  for (const copy of ["plain", "checked"]) {
    await bob.git("-C", copy, "pull", "-q");
    assert.deepEqual(await tags(copy), ["v1.0", "v1.1", "v1.2"]);
    assert.equal(await bob.git("-C", copy, "fsck", "--full"), "");
  }

  // A computer that has only one branch keeps the others published.
  const alice = person("alice");
  await alice.git("clone", "-q", "--single-branch", "--no-tags", remote, "laptop");
  await alice.commit("laptop", "Five\n");
  await alice.git("-C", "laptop", "push", "-q");
  assert.equal((await names()).split("\n").length, local.split("\n").length + 2);
  await hosted(target);
});

test("published branches and tags cannot be rewritten, moved or dropped", async (t) => {
  const { alice, target, work, refused, commit, names } = await project(t);
  await commit("One\n");
  await refused(/Push a branch first/, "HEAD:refs/tags/v0");
  await work("tag", "v1.0");
  await work("branch", "next");
  await work("push", "-q", "origin", "main", "next", "v1.0");
  const one = await hosted(target);
  assert.equal(one.origin.branch, "main", "the branch that is checked out becomes the default");
  const before = await names();

  await commit("Two\n");
  await work("tag", "-f", "v1.0");
  await work("switch", "-q", "next");
  await work("commit", "-q", "--amend", "-m", "Rewritten");
  await work("switch", "-q", "main");
  await refused(/cannot be moved/, "--force", "v1.0");
  await refused(/cannot be rewritten.*or delete it first/, "--force", "next");
  await refused(/default branch cannot be deleted/, ":main");
  await refused(/lead to a commit/, "HEAD^{tree}:refs/tags/files");
  await refused(/Only branches and tags/, "HEAD:refs/notes/commits");
  await refused(/Git cannot store both/, "HEAD:refs/heads/next/more");
  await refused(/another branch or tag was refused/, "--force", "--atomic", "main", "v1.0");
  assert.equal(await names(), before);
  // Without --atomic, Git publishes what it can.
  await refused(/cannot be moved/, "--force", "main", "v1.0");
  const two = await hosted(target);
  assert.equal(two.origin.head, await work("rev-parse", "main"));

  // The host applies the rules itself, even to the right key.
  const signer = await alice.signer();
  const { repo, branch, head } = two.origin;
  const bytes = new Uint8Array(await two.bundle.arrayBuffer());
  const { refs, offset } = bundleHeader(bytes, "main");
  async function upload(refs, changes) {
    const bundle = new Blob([writeHeader(head, refs), bytes.subarray(offset)]);
    const { graph, hash } = await checkedBundle(bundle, undefined, undefined, "main");
    const list = changes && {
      digest: await digest(new TextEncoder().encode(refList(graph.refs))),
      ...changes,
    };
    const data = { repo, branch, head, digest: hash, size: bundle.size, refs: list };
    const current = changes ? two.origin : { ...two.origin, refs: undefined };
    const { origin } = await signBranch(data, current, signer);
    return put(target, seedFile({ origin, bundle }));
  }
  const moved = refs.map((ref) => (ref.name === "refs/tags/v1.0" ? { ...ref, id: head } : ref));
  assert.match((await upload(moved, {})).text, /tag v1\.0 cannot be moved/);
  const fewer = refs.filter((ref) => ref.name !== "refs/tags/v1.0");
  assert.match((await upload(fewer, {})).text, /drop refs\/tags\/v1\.0 without a signed deletion/);
  const older = await upload(refs.slice(0, 1), undefined);
  assert.equal(older.status, 409);
  assert.match(older.text, /drop the repository's other branches and tags/);
  assert.deepEqual((await hosted(target)).origin, two.origin);
});

test("a name that cannot be published does not hold back the others", async (t) => {
  const { target, work, refused, commit, names } = await project(t);
  await commit("One\n");
  await work("branch", "feature");
  await work("push", "-q", "origin", "main", "feature");
  const next = await commit("Two\n");
  const push = ["main", "main:refs/heads/feature/x", "main:refs/tags/a", "main:refs/tags/a/b"];
  // A dry run reports what the push would.
  await refused(/feature\/x \(Git cannot store both/, "--dry-run", ...push);
  assert.equal((await hosted(target)).origin.seq, 1);
  await refused(/another branch or tag was refused/, "--atomic", ...push);
  assert.equal((await hosted(target)).origin.seq, 1);
  await refused(/feature\/x \(Git cannot store both/, ...push);
  const list = await names();
  assert.deepEqual(list.match(/refs\/.*/g), ["refs/heads/feature", "refs/heads/main", "refs/tags/a"]);
  assert.equal((await hosted(target)).origin.head, next);
  // Deleting a branch makes room for names under it in the same push.
  await work("push", "-q", "origin", "main:refs/heads/feature/x", ":feature");
  assert.deepEqual((await names()).match(/refs\/heads.*/g), ["refs/heads/feature/x", "refs/heads/main"]);
});

test("a deleted name leaves with the objects that only it reached", async (t) => {
  const { dir, person, alice, target, remote, work, commit, names } = await project(t);
  await commit("One\n");
  await work("branch", "merged");
  await work("switch", "-qc", "topic");
  const secret = await commit("Only on topic\n");
  await work("tag", "-a", "v1.0", "-m", "Mistake");
  await work("switch", "-q", "main");
  await commit("Two\n");
  await work("push", "-q", "origin", "main", "merged", "topic", "v1.0");
  const one = await hosted(target);
  const bob = person("bob");
  await bob.git("clone", "-q", remote, "copy");

  // Deleting a merged branch keeps the published records.
  await work("push", "-q", "origin", ":merged");
  const two = await hosted(target);
  assert.deepEqual([two.origin.refs.since, two.origin.refs.records], [2, 1]);
  assert.ok((await readHosted(target, two.origin, one)).wireBytes < 1000);

  await work("push", "-q", "origin", ":topic", ":v1.0");
  const three = await hosted(target);
  assert.deepEqual([three.origin.refs.since, three.origin.refs.records], [3, 3]);
  assert.equal(await names(), (await work("rev-parse", "main")) + " refs/heads/main\n");
  const copy = join(dir, "store", target.publicKey, "alice", "grove", "git", three.origin.digest);
  assert.notEqual((await alice.tryGit("-C", copy, "cat-file", "-e", secret)).code, 0);
  assert.equal(await alice.git("-C", copy, "fsck", "--full"), "");
  // Followers with the old records download the new bundle in full.
  const again = await readHosted(target, three.origin, one);
  assert.equal(again.wireBytes, three.origin.size);
  await checkedBundle(again.bundle, three.origin);
  await bob.git("-C", "copy", "fetch", "-q", "--prune");
  assert.equal(await bob.git("-C", "copy", "branch", "-r"), "origin/HEAD -> origin/main\n  origin/main");

  // The name is free again, and later pushes are small.
  await work("tag", "-f", "v1.0", "main");
  await work("push", "-q", "origin", "v1.0");
  const four = await hosted(target);
  assert.deepEqual([four.origin.seq, four.origin.refs.since, four.origin.refs.records], [4, 3, 3]);
  assert.equal((await readHosted(target, four.origin, three)).wireBytes < 1000, true);
});

test("a long list of tags updates in small steps and moves to another host unchanged", async (t) => {
  const { dir, host, target, work, alice, commit } = await project(t);
  const head = await commit("One\n");
  writeFileSync(
    join(dir, "tags"),
    Array.from({ length: 1500 }, (_, i) => "create refs/tags/release-" + i + " " + head + "\n").join(""),
  );
  await alice.git("-C", "work", "-c", "alias.tags=!git update-ref --stdin <" + join(dir, "tags"), "tags");
  await work("push", "-q", "--tags", "origin", "main");
  const one = await hosted(target);
  assert.equal(one.origin.size > 90000, true);
  await commit("Two\n");
  await work("push", "-q", "origin", "main");
  const two = await hosted(target);
  assert.equal(two.origin.refs.records, 1);
  await checkedBundle((await readHosted(target, two.origin, one)).bundle, two.origin);

  // Any host can take the signed revision. The names come with it.
  const other = await host("--open", "--store", join(dir, "other"));
  const moved = { ...target, host: other.address };
  await work("push", "-q", "gitcommons::" + cloneUrl(moved), "main");
  assert.deepEqual((await hosted(moved)).origin, two.origin);
  await alice.git("clone", "-q", cloneUrl(moved), "moved");
  assert.equal((await alice.git("-C", "moved", "tag")).split("\n").length, 1500);
  await assert.rejects(publish(moved, one), /older signed revision/);

  // Going over the limit is refused as a whole, and a dry run says so too.
  writeFileSync(
    join(dir, "tags"),
    Array.from({ length: 500 }, (_, i) => "create refs/tags/more-" + i + " " + head + "\n").join(""),
  );
  await alice.git("-C", "work", "-c", "alias.tags=!git update-ref --stdin <" + join(dir, "tags"), "tags");
  for (const dry of [["--dry-run"], []]) {
    const { code, err } = await alice.tryGit("-C", "work", "push", ...dry, "--tags", "origin");
    assert.notEqual(code, 0);
    assert.match(err, /up to 2,000 branches and tags/);
  }
  assert.deepEqual((await hosted(target)).origin, two.origin);
});

test("the longest lists that can be signed can also be read and updated", async (t) => {
  const id = "a".repeat(40);
  const main = { name: "refs/heads/main", id, commit: id };
  // Annotated tags whose names make the bundle header exactly this long.
  const listed = (size, tags) => {
    let left = size - writeHeader(id, [main]).length;
    return [main, ...Array.from({ length: tags }, (_, i) => {
      const line = Math.ceil(left / (tags - i));
      left -= line;
      const name = ("refs/tags/" + String(i).padStart(4, "0")).padEnd(line - 42, "x");
      return { name, id: "b".repeat(40), commit: id };
    })];
  };
  let body;
  const server = createServer((req, res) => {
    const [start, end] = (/^bytes=(\d+)-(\d+)$/.exec(req.headers.range) ?? [0, 0, body.length - 1]).slice(1).map(Number);
    res.writeHead(req.headers.range ? 206 : 200, {
      "Content-Range": "bytes " + start + "-" + end + "/" + body.length,
    });
    res.end(body.subarray(start, end + 1));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const target = {
    host: "http://127.0.0.1:" + server.address().port,
    publicKey: "c".repeat(64),
    repo: "alice/grove",
  };

  const refs = listed(MAX_HEADER, MAX_REFS - 1);
  const header = (refs) => bundleHeader(new TextEncoder().encode(writeHeader(id, refs)));
  assert.equal(header(refs).refs.length, MAX_REFS);
  assert.throws(() => header(listed(MAX_HEADER + 1, MAX_REFS - 1)), /Choose a complete|too many/);
  body = Buffer.from(refList(refs));
  assert.deepEqual(await readRefs(target, { refs: { digest: await digest(body) } }), refs);

  // An update needs the 12-byte pack header too, wherever the bundle header ends.
  const pack = (records) => "PACK".padEnd(12, "0") + records + "checksum".padEnd(20, "0");
  const origin = { ...target, branch: "main", key: "d".repeat(48) };
  const old = Buffer.from(writeHeader(id, [main]) + pack("old records"));
  const saved = { origin: { ...origin, seq: 1, size: old.length }, bundle: new Blob([old]) };
  for (const size of [16372, 16373, 16384, 16385, MAX_HEADER - 12, MAX_HEADER - 11, MAX_HEADER]) {
    body = Buffer.from(writeHeader(id, listed(size, size > 20000 ? 1500 : 80)) + pack("old records, new records"));
    const next = { ...origin, seq: 2, size: body.length, refs: { records: 1 } };
    const { bundle } = await readHosted(target, next, saved);
    assert.equal(Buffer.from(await bundle.arrayBuffer()).equals(body), true, size + " bytes");
  }
});

test("the helper refuses a host that hides or invents a branch or tag", async (t) => {
  const { person, target, work, commit, names } = await project(t);
  await commit("One\n");
  await work("tag", "v1.0");
  await work("tag", "v1.1");
  await work("push", "-q", "--tags", "origin", "main");
  let alter;
  const dishonest = createServer(async (req, res) => {
    const answer = await fetch(target.host + req.url);
    const text = await answer.text();
    if (!req.url.includes("/refs/")) return res.end(text);
    const list = alter(text);
    res.writeHead(list ? 200 : 404).end(list);
  });
  await new Promise((done) => dishonest.listen(0, "127.0.0.1", done));
  t.after(() => dishonest.close());
  const host = "http://127.0.0.1:" + dishonest.address().port;
  const remote = "gitcommons::" + cloneUrl({ ...target, host });
  const bob = person("bob");
  const read = async () => (await bob.tryGit("ls-remote", remote)).err;
  const head = (await names()).slice(0, 40);
  for (alter of [
    (list) => list.replace(/^.*v1\.1\n/m, ""),
    (list) => list.replace("v1.1", "v1.2"),
    (list) => list + head + " refs/tags/v9\n",
  ])
    assert.match(await read(), /branches and tags that the publisher did not sign/);
  alter = () => undefined;
  assert.match(await read(), /does not have the signed list/);
  alter = (list) => list;
  assert.equal(await read(), "");
});
