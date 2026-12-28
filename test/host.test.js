import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createPrivateKey, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, get, request } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { createRepository } from "../src/git/create.ts";
import {
  cloneUrl,
  hostOrigin,
  hostRoute,
  parseHosted,
  parseHostRoute,
  publish,
  readBranch,
  readHosted,
} from "../src/git/host.ts";
import { descriptor, digest, signBranch } from "../src/git/identity.ts";
import { checkedBundle, seedFile } from "../src/git/sync.ts";

const root = resolve(import.meta.dirname, "..");
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "gitcommons-host-"));
  const children = new Set();
  t.after(() => {
    for (const child of children) child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  async function host(...args) {
    const child = spawn(
      process.execPath,
      ["scripts/host.js", "--store", join(dir, "store"), "--port", "0", ...args],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stderr.pipe(process.stderr);
    children.add(child);
    for await (const line of createInterface({ input: child.stdout }))
      if (line.startsWith("Host: ")) return { address: line.slice(6), child };
    throw new Error("The host did not start");
  }
  // Each person has a separate configuration directory and signing key.
  function person(name) {
    const home = join(dir, name);
    const env = {
      PATH: join(root, "bin") + delimiter + process.env.PATH,
      HOME: home,
      GITCOMMONS_HOME: home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    const run = (command, args) =>
      new Promise((done) =>
        execFile(command, args, { cwd: dir, env, timeout: 15000 }, (error, stdout, stderr) =>
          done({ code: error ? (error.code ?? error.signal) : 0, out: stdout.trim(), err: stderr }),
        ),
      );
    const tryGit = (...args) =>
      run("git", ["-c", "user.name=" + name, "-c", "user.email=a@example.invalid", ...args]);
    async function git(...args) {
      const { code, out, err } = await tryGit(...args);
      assert.equal(code, 0, err);
      return out;
    }
    async function commit(repo, text) {
      writeFileSync(join(dir, repo, "README.md"), text);
      await git("-C", repo, "add", ".");
      await git("-C", repo, "commit", "-qm", "Write " + text.length + " bytes");
      return git("-C", repo, "rev-parse", "HEAD");
    }
    return {
      git,
      tryGit,
      commit,
      key: async () => (await run("git-remote-gitcommons", ["key"])).out,
      signer: () =>
        crypto.subtle.importKey(
          "pkcs8",
          createPrivateKey(readFileSync(join(home, "key.pem"))).export({
            type: "pkcs8",
            format: "der",
          }),
          "Ed25519",
          false,
          ["sign"],
        ),
    };
  }
  return { dir, host, person };
}
const put = async (target, body, query = "") => {
  const response = await fetch(cloneUrl(target).slice(0, -4) + query, { method: "PUT", body });
  return { status: response.status, text: (await response.text()).trim() };
};
async function hosted(target) {
  const origin = await readBranch(target);
  const { bundle } = await readHosted(target, origin);
  await checkedBundle(bundle, origin);
  return { origin, bundle };
}

test("git push publishes signed commits that ordinary Git can clone after the host restarts", async (t) => {
  const { dir, host, person } = setup(t);
  const alice = person("alice");
  const key = await alice.key();
  assert.match(key, /^[0-9a-f]{64}$/);
  const server = await host("--allow", key);
  const target = { host: server.address, publicKey: key, repo: "alice/grove" };
  const remote = "gitcommons::" + cloneUrl(target);

  await alice.git("init", "-q", "-b", "main", "work");
  const text = randomBytes(40000).toString("hex");
  const first = await alice.commit("work", text);
  await alice.git("-C", "work", "remote", "add", "origin", remote);
  assert.equal((await alice.tryGit("-C", "work", "push", "--dry-run", "origin", "main")).code, 0);
  assert.equal(await readBranch(target), undefined);
  const pushed = await alice.tryGit("-C", "work", "push", "-u", "origin", "main");
  assert.equal(pushed.code, 0, pushed.err);
  assert.match(pushed.err, /git clone http.*alice\/grove\.git/);
  const one = await hosted(target);
  assert.deepEqual([one.origin.seq, one.origin.head], [1, first]);

  // Without the helper, Git reads through its own protocol.
  const bob = person("bob");
  await bob.git("clone", "-q", cloneUrl(target), "plain");
  assert.equal(await bob.git("-C", "plain", "rev-parse", "HEAD"), first);
  await bob.git("clone", "-q", remote, "checked");
  assert.equal(await bob.git("-C", "checked", "rev-parse", "HEAD"), first);

  const second = await alice.commit("work", text + "\nA second commit.\n");
  await alice.git("-C", "work", "push");
  const two = await hosted(target);
  assert.deepEqual([two.origin.seq, two.origin.head], [2, second]);
  assert.equal(two.origin.publicKey, key);
  const update = await readHosted(target, two.origin, one);
  assert.ok(update.wireBytes < 2000 && two.origin.size > 40000, "only new records are sent");
  assert.deepEqual(await update.bundle.arrayBuffer(), await two.bundle.arrayBuffer());

  server.child.kill();
  const restarted = await host("--allow", key);
  target.host = restarted.address;
  await bob.git("-C", "plain", "pull", "-q", cloneUrl(target), "main");
  await bob.git("-C", "checked", "pull", "-q", "gitcommons::" + cloneUrl(target), "main");
  await bob.git("clone", "-q", "--depth", "1", cloneUrl(target), "shallow");
  for (const copy of ["plain", "checked", "shallow"]) {
    assert.equal(await bob.git("-C", copy, "rev-parse", "HEAD"), second);
    assert.equal(await bob.git("-C", copy, "fsck", "--full"), "");
  }
  assert.equal(readFileSync(join(dir, "plain/README.md"), "utf8"), text + "\nA second commit.\n");
  assert.equal(existsSync(join(dir, "store/.incoming/wire")), false);

  // The key can continue from another checkout with a damaged local cache.
  writeFileSync(join(dir, "alice/repos", key, "alice/grove.gcseed"), "damaged\n");
  await alice.git("clone", "-q", "gitcommons::" + cloneUrl(target), "laptop");
  const third = await alice.commit("laptop", "Written elsewhere\n");
  await alice.git("-C", "laptop", "push", "-q");
  assert.deepEqual([(await hosted(target)).origin.seq, (await hosted(target)).origin.head], [3, third]);
  // The first checkout has to fetch before it can push again.
  await alice.commit("work", "Diverged\n");
  await alice.git("-C", "work", "remote", "set-url", "origin", "gitcommons::" + cloneUrl(target));
  assert.match((await alice.tryGit("-C", "work", "push")).err, /Fetch the published commits first/);
});

test("a host refuses other keys, altered revisions, rollbacks and rewritten history", async (t) => {
  const { dir, host, person } = setup(t);
  const { address } = await host("--open");
  const alice = person("alice");
  const mallory = person("mallory");
  const key = await alice.key();
  const target = { host: address, publicKey: key, repo: "alice/grove" };
  const remote = "gitcommons::" + cloneUrl(target);
  await alice.git("init", "-q", "-b", "main", "work");
  await alice.commit("work", "One\n");
  await alice.git("-C", "work", "push", remote, "main");
  const one = await hosted(target);
  await alice.commit("work", "Two\n");
  await alice.git("-C", "work", "push", remote, "main");
  const two = await hosted(target);
  const { repo, branch, head, digest: hash, size } = two.origin;
  const same = { repo, branch, head, digest: hash, size };
  const unchanged = async () => {
    assert.deepEqual((await hosted(target)).origin, two.origin);
    const copy = "after-" + randomBytes(4).toString("hex");
    await alice.git("clone", "-q", cloneUrl(target), copy);
    assert.equal(await alice.git("-C", copy, "rev-parse", "HEAD"), head);
  };

  // Another key, first through Git and then straight to the host.
  await mallory.key();
  await mallory.git("clone", "-q", cloneUrl(target), "stolen");
  await mallory.commit("stolen", "Mine now\n");
  const stolen = await mallory.tryGit("-C", "stolen", "push", remote, "main");
  assert.notEqual(stolen.code, 0);
  assert.match(stolen.err, /no signing key for publisher/);
  const other = await signBranch(same);
  assert.equal((await put(target, seedFile({ ...two, origin: other.origin }))).status, 403);
  const forged = await signBranch(same, two.origin, other.privateKey).catch((e) => e);
  assert.match(forged.message, /signature/);
  const altered = { ...two.origin, seq: 3 };
  const refused = await put(target, seedFile({ ...two, origin: altered }));
  assert.deepEqual(refused, { status: 403, text: "Invalid repository signature." });
  await unchanged();

  // An older signed revision, and different content under a used number.
  const rollback = await put(target, seedFile(one));
  assert.equal(rollback.status, 409);
  assert.match(rollback.text, /older signed revision/);
  const signer = await alice.signer();
  const conflict = await signBranch({ ...same, head: one.origin.head }, one.origin, signer);
  assert.equal(conflict.origin.seq, two.origin.seq);
  assert.equal((await put(target, seedFile({ ...two, origin: conflict.origin }))).status, 409);
  await unchanged();

  // The right key cannot drop published commits, even with a newer number.
  const replacement = await createRepository("# Rewritten\n", "Alice");
  const fresh = await checkedBundle(replacement);
  const rewritten = await signBranch(
    { repo, branch, head: fresh.graph.head, digest: fresh.hash, size: replacement.size },
    two.origin,
    signer,
  );
  const rewrite = await put(target, seedFile({ origin: rewritten.origin, bundle: replacement }));
  assert.equal(rewrite.status, 422);
  assert.match(rewrite.text, /discard the saved branch history/);
  await alice.git("-C", "work", "commit", "-q", "--amend", "-m", "Rewritten");
  const forced = await alice.tryGit("-C", "work", "push", "--force", remote, "main");
  assert.notEqual(forced.code, 0);
  assert.match(forced.err, /cannot be rewritten/);

  // Damaged, short and long uploads under a valid signature.
  await alice.git("-C", "work", "reset", "-q", "--hard", head);
  const next = await signBranch(same, two.origin, signer);
  const bytes = new Uint8Array(await two.bundle.arrayBuffer());
  const damaged = bytes.slice();
  damaged[damaged.length - 30] ^= 1;
  const upload = (body) => put(target, new Blob([descriptor(next.origin) + "\n", body]));
  assert.match((await upload(damaged)).text, /checksum mismatch/);
  assert.equal((await upload(bytes.slice(0, -1))).status, 400);
  assert.equal((await upload(new Blob([bytes, "more"]))).status, 400);
  assert.equal((await put(target, "not a branch\n")).status, 400);
  assert.equal((await put(target, new Uint8Array(20000).fill(97))).status, 400);
  const stale = await put(target, seedFile({ ...two, origin: next.origin }), "?base=" + one.origin.digest);
  assert.equal(stale.status, 409);
  await unchanged();
  assert.equal((await put(target, seedFile(two))).text, "Already has revision 2.");

  // Only signed uploads can write. Git's own push is refused with instructions.
  const plain = await alice.tryGit("-C", "work", "push", cloneUrl(target), "main");
  assert.notEqual(plain.code, 0);
  assert.match(plain.err, /git-remote-gitcommons/);
  for (const ref of ["HEAD:refs/tags/v1", ":main", "HEAD:refs/heads/other"])
    assert.notEqual((await alice.tryGit("-C", "work", "push", remote, ref)).code, 0, ref);
  await unchanged();
  assert.equal(existsSync(join(dir, "store", other.origin.publicKey)), false);
});

test("a host admits named publishers only and applies its quota", async (t) => {
  const { host, person } = setup(t);
  const alice = person("alice");
  const publicKey = await alice.key();
  const { address } = await host("--allow", publicKey, "--quota", "1");
  async function seed(repo, privateKey) {
    const bundle = await createRepository("# " + repo + "\n", "Alice");
    const { graph, hash } = await checkedBundle(bundle);
    const data = { repo, branch: graph.branch, head: graph.head, digest: hash, size: bundle.size };
    const key = "ab".repeat(24);
    const current = privateKey && { ...data, publicKey, key, seq: 0, signature: "" };
    const { origin } = await signBranch(data, current, privateKey);
    return { bundle, origin };
  }
  const stranger = await seed("eve/grove");
  const other = { host: address, publicKey: stranger.origin.publicKey, repo: "eve/grove" };
  await assert.rejects(publish(other, stranger), /does not accept pushes from publisher/);
  assert.equal(await readBranch(other), undefined);
  const signer = await alice.signer();
  const target = (repo) => ({ host: address, publicKey, repo });
  const first = await publish(target("alice/one"), await seed("alice/one", signer));
  assert.equal(first.created, true);
  // Every repository counts as at least 1 MiB.
  await assert.rejects(
    publish(target("alice/two"), await seed("alice/two", signer)),
    /used its quota of 1 MiB/,
  );
});

test("readers refuse a host that substitutes a publisher, a commit or an older revision", async (t) => {
  const { host, person } = setup(t);
  const alice = person("alice");
  const publicKey = await alice.key();
  const { address } = await host("--open");
  const honest = { host: address, publicKey, repo: "alice/grove" };
  await alice.git("init", "-q", "-b", "main", "work");
  await alice.commit("work", "One\n");
  await alice.git("-C", "work", "push", "gitcommons::" + cloneUrl(honest), "main");
  const one = await hosted(honest);
  await alice.commit("work", "Two\n");
  await alice.git("-C", "work", "push", "gitcommons::" + cloneUrl(honest), "main");
  const two = await hosted(honest);

  let answer;
  const dishonest = createServer((req, res) => {
    if (req.url.endsWith("/branch")) return res.end(answer.branch + "\n");
    const bytes = answer.bytes ?? Buffer.alloc(two.origin.size);
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range);
    res.writeHead(206, { "Content-Range": "bytes " + start + "-" + end + "/" + bytes.length });
    res.end(bytes.subarray(Number(start), Number(end) + 1));
  });
  await new Promise((done) => dishonest.listen(0, "127.0.0.1", done));
  t.after(() => dishonest.close());
  const target = { ...honest, host: "http://127.0.0.1:" + dishonest.address().port };
  const remote = "gitcommons::" + cloneUrl(target);

  const { repo, branch, head, size } = two.origin;
  const impostor = await signBranch({ repo, branch, head, digest: two.origin.digest, size });
  answer = { branch: descriptor(impostor.origin) };
  await assert.rejects(readBranch(target), /another publisher/);
  const bob = person("bob");
  assert.match((await bob.tryGit("clone", remote, "impostor")).err, /another publisher/);
  answer = { branch: descriptor({ ...two.origin, head: one.origin.head }) };
  await assert.rejects(readBranch(target), /Invalid repository signature/);
  answer = { branch: descriptor(two.origin) };
  const { bundle } = await readHosted(target, await readBranch(target));
  assert.notEqual(await digest(await bundle.arrayBuffer()), two.origin.digest);
  await assert.rejects(checkedBundle(bundle, two.origin), /checksum mismatch/);

  // Bob has seen revision 2. A correctly signed revision 1 is now a rollback.
  await bob.git("clone", "-q", "gitcommons::" + cloneUrl(honest), "copy");
  answer = { branch: descriptor(one.origin) };
  assert.match((await bob.tryGit("-C", "copy", "fetch", remote)).err, /older than revision 2/);
  // Listing alone counts as seeing it, because Git skips a fetch it does not need.
  const carol = person("carol");
  await carol.git("ls-remote", "gitcommons::" + cloneUrl(honest));
  assert.match((await carol.tryGit("ls-remote", remote)).err, /older than revision 2/);
});

test("pushes do not disturb downloads and clones in progress", async (t) => {
  const { dir, host, person } = setup(t);
  const { address } = await host("--open");
  const alice = person("alice");
  const target = { host: address, publicKey: await alice.key(), repo: "alice/grove" };
  const remote = "gitcommons::" + cloneUrl(target);
  await alice.git("init", "-q", "-b", "main", "work");
  // Larger than the buffers between the host and a client that stops reading.
  writeFileSync(join(dir, "work", "noise.bin"), randomBytes(24 * 1024 * 1024));
  const first = await alice.commit("work", "One\n");
  await alice.git("-C", "work", "push", remote, "main");
  const origin = await readBranch(target);

  const bundle = await new Promise((done, fail) =>
    get(cloneUrl(target).slice(0, -4) + "/bundles/" + origin.digest, done).on("error", fail),
  );
  // Git has started, but its request is not complete yet.
  const listing = request(cloneUrl(target) + "/git-upload-pack", {
    method: "POST",
    headers: { "Git-Protocol": "version=2" },
  });
  const listed = new Promise((done, fail) => listing.on("response", done).on("error", fail));
  listing.write("0014command=ls-refs\n");
  await new Promise((done) => setTimeout(done, 300));

  for (const text of ["Two\n", "Three\n"]) {
    await alice.commit("work", text);
    await alice.git("-C", "work", "push", remote, "main");
  }
  const parts = [];
  for await (const part of bundle) parts.push(part);
  assert.equal(await digest(Buffer.concat(parts)), origin.digest);
  listing.end("0000");
  let refs = "";
  for await (const part of await listed) refs += part;
  assert.match(refs, new RegExp(first + " refs/heads/main"));

  // The same content under a newer number keeps the copy that clones are using.
  const three = await hosted(target);
  const copy = join(dir, "store", target.publicKey, "alice", "grove", "git", three.origin.digest);
  const before = statSync(copy).ino;
  const { repo, branch, head, digest: hash, size } = three.origin;
  const again = await signBranch({ repo, branch, head, digest: hash, size }, three.origin, await alice.signer());
  assert.equal((await put(target, await seedFile({ origin: again.origin, bundle: three.bundle }))).status, 200);
  assert.equal((await readBranch(target)).seq, three.origin.seq + 1);
  assert.equal(statSync(copy).ino, before);
});

test("a host tries peers again after they could not be reached", async (t) => {
  const { host, person } = setup(t);
  const { address, child } = await host("--open", "--peers", "--tracker", "invalid");
  let failures = 0;
  const twice = new Promise((done) =>
    child.stderr.on("data", (text) => {
      failures += String(text).split("Peers unavailable").length - 1;
      if (failures === 2) done();
    }),
  );
  const alice = person("alice");
  const target = { host: address, publicKey: await alice.key(), repo: "alice/grove" };
  await alice.git("init", "-q", "-b", "main", "work");
  for (const text of ["One\n", "Two\n"]) {
    await alice.commit("work", text);
    await alice.git("-C", "work", "push", "gitcommons::" + cloneUrl(target), "main");
  }
  await twice;
});

test("a push without the signing key fails and leaves no new key behind", async (t) => {
  const { dir, host, person } = setup(t);
  const { address } = await host("--open");
  const alice = person("alice");
  const target = { host: address, publicKey: await alice.key(), repo: "alice/grove" };
  const remote = "gitcommons::" + cloneUrl(target);
  await alice.git("init", "-q", "-b", "main", "work");
  await alice.commit("work", "One\n");
  await alice.git("-C", "work", "push", remote, "main");

  // The same publisher on a new computer, before copying the key over.
  const laptop = person("laptop");
  await laptop.git("clone", "-q", remote, "copy");
  await laptop.commit("copy", "Two\n");
  for (const dryRun of [["--dry-run"], []]) {
    const { code, err } = await laptop.tryGit("-C", "copy", "push", ...dryRun, remote, "main");
    assert.notEqual(code, 0);
    assert.match(err, /no signing key for publisher/);
    assert.doesNotMatch(err, /Created/);
    assert.equal(existsSync(join(dir, "laptop", "key.pem")), false);
  }
  copyFileSync(join(dir, "alice", "key.pem"), join(dir, "laptop", "key.pem"));
  await laptop.git("-C", "copy", "push", remote, "main");
});

test("host addresses always carry a publisher key", () => {
  const publicKey = "ab".repeat(32);
  const target = { host: "https://git.example.org", publicKey, repo: "alice/grove" };
  assert.deepEqual(parseHosted(cloneUrl(target)), target);
  assert.deepEqual(parseHosted("gitcommons::https://git.example.org/" + publicKey + "/Alice/Grove"), target);
  assert.deepEqual(parseHostRoute(hostRoute(target)), target);
  for (const host of ["http://127.0.0.1:8420", "https://localhost:8443", "https://127.0.0.1", "https://git.example.org:8443"]) {
    const other = { ...target, host };
    assert.deepEqual(parseHosted(cloneUrl(other)), other);
    assert.deepEqual(parseHostRoute(hostRoute(other)), other);
  }
  for (const invalid of [
    "https://git.example.org/alice/grove.git",
    "https://git.example.org/" + publicKey + "/grove",
    "https://git.example.org/" + publicKey + "/alice/..",
    "https://git.example.org/" + publicKey.toUpperCase() + "/alice/grove",
  ])
    assert.equal(parseHosted(invalid), undefined, invalid);
  assert.equal(hostOrigin(" git.example.org "), "https://git.example.org");
  assert.equal(hostOrigin("localhost:8420"), "http://localhost:8420");
  for (const invalid of ["http://git.example.org", "https://a:b@git.example.org", "https://git.example.org/x", "http://[::1]:8420", "ftp://a.example", ""])
    assert.throws(() => hostOrigin(invalid), /repository host/, invalid);
});
