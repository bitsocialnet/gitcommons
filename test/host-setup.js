// Runs real hosts and separate people for the repository host tests.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { cloneUrl, readBranch, readHosted } from "../src/git/host.ts";
import { checkedBundle } from "../src/git/sync.ts";

const root = resolve(import.meta.dirname, "..");
export function setup(t) {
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
export const put = async (target, body, query = "") => {
  const response = await fetch(cloneUrl(target).slice(0, -4) + query, { method: "PUT", body });
  return { status: response.status, text: (await response.text()).trim() };
};
export async function hosted(target) {
  const origin = await readBranch(target);
  const { bundle } = await readHosted(target, origin);
  await checkedBundle(bundle, origin);
  return { origin, bundle };
}
