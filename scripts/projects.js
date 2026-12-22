// Build immutable, publicly shareable default-branch snapshots. Only the public
// providers below can enter the catalog. No working files, tags or private refs.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { bundle, git, publicSnapshot } from "./export-mirror.js";
import { checkedBundle } from "../src/git/sync.ts";
import { digest, signBranch, verify } from "../src/git/identity.ts";
import { parseTree } from "../src/git/graph.ts";
import { readObject } from "../src/git/pack.ts";

const directory = ".public-projects";
const pilots = ["bitsocialnet/gitcommons", "bitsocialnet/5chan", "bitsocialnet/seedit"];
const pin = publicSnapshot(process.env);
const text = (repo, ...args) =>
  git(repo, ...args)
    .toString()
    .trim();

async function upstream(repo, dest, previous) {
  const url = "https://github.com/" + repo + ".git";
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ALLOW_PROTOCOL: "https",
    GIT_HTTP_LOW_SPEED_LIMIT: "512",
    GIT_HTTP_LOW_SPEED_TIME: "90",
  };
  const options = { env, cwd: tmpdir(), timeout: 600000, stdio: ["ignore", "inherit", "inherit"] };
  if (previous) await verify(previous);
  const cached = previous && resolve(directory, previous.digest, "branch.bundle");
  if (cached && existsSync(cached)) {
    // Fetch into a disposable bare clone of the verified branch. Unchanged
    // projects transfer no Git objects, and a rewrite cannot replace the tip.
    const bytes = readFileSync(cached);
    if (bytes.length !== previous.size || (await digest(bytes)) !== previous.digest)
      throw new Error("Cached public bundle checksum mismatch.");
    execFileSync("git", ["clone", "--bare", "--template=", "--no-tags", cached, resolve(dest)], {
      ...options,
      env: { ...env, GIT_ALLOW_PROTOCOL: "file" },
    });
    execFileSync(
      "git",
      [
        "-C",
        resolve(dest),
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        url,
        "refs/heads/master:refs/heads/master",
      ],
      options,
    );
  } else {
    execFileSync(
      "git",
      [
        "clone",
        "--bare",
        "--template=",
        "--no-tags",
        "--single-branch",
        "--branch",
        "master",
        url,
        resolve(dest),
      ],
      options,
    );
  }
  return { source: dest, head: text(dest, "rev-parse", "--verify", "refs/heads/master^{commit}") };
}

// A typical first visit needs only the current files. Preserve index order
// so the browser sees every delta base before any records that depend on it.
function tipObjects(bytes, index, root) {
  const tip = new Set();
  const seen = new Set();
  function visit(oid) {
    if (seen.has(oid)) return;
    seen.add(oid);
    for (let key = oid; key && !tip.has(key); key = index.get(key).base) tip.add(key);
    if (index.get(oid).type !== "tree") return;
    for (const child of parseTree(readObject(bytes, index, oid), index))
      if (child.type !== "commit") visit(child.oid);
  }
  visit(root);
  return tip;
}

export async function writeProject(repo, repository, head, dest, previous, previousRoot) {
  if (!pilots.includes(repo) || !/^[a-f0-9]{40}$/.test(head))
    throw new Error("Invalid public project.");
  if (text(repository, "rev-parse", "--is-shallow-repository") !== "false")
    throw new Error("Public projects require complete Git history.");
  if (previous) {
    await verify(previous);
    if (previous.repo !== repo || previous.branch !== "master")
      throw new Error("Unexpected project in the previous catalog.");
  }
  const temp = mkdtempSync(join(tmpdir(), "gc-bundle-"));
  try {
    const output = join(temp, "output");
    mkdirSync(output);
    // Git can pack the same history differently on two runs. Reusing an
    // unchanged, reverified bundle keeps existing browsers and seeders together.
    const existing =
      previousRoot &&
      previous?.head === head &&
      join(previousRoot, previous.digest, "branch.bundle");
    const reuse = existing && existsSync(existing);
    // Every extra delta base may require a separate HTTP range request.
    // Bound chains on new exports without repacking an existing peer group.
    const data = readFileSync(
      reuse ? existing : bundle(repository, "master", head, output, { depth: 12 }),
    );
    const { bytes, graph, hash } = await checkedBundle(
      new Blob([data]),
      reuse ? previous : undefined,
    );
    if (graph.head !== head || graph.branch !== "master") throw new Error("Unexpected Git branch.");
    if (previous && !graph.roots.has(previous.head))
      throw new Error(repo + " would discard published history. The old catalog was kept.");
    // This one-use key lets existing WebRTC clients and standalone seeders exchange
    // exactly this snapshot. It never acts as a maintainer or signs a later head.
    const origin =
      previous?.digest === hash
        ? previous
        : (
            await signBranch({
              repo,
              head,
              branch: graph.branch,
              digest: hash,
              size: data.length,
            })
          ).origin;
    const { history, index, roots, images, config } = graph;
    const { author, subject, date } = history[0];
    const root = roots.get(head);
    const path = join(dest, hash);
    mkdirSync(path, { recursive: true });
    const json = (name, value) => writeFileSync(join(path, name + ".json"), JSON.stringify(value));
    const entries = parseTree(readObject(new Uint8Array(bytes), index, root), index);
    json("project", {
      name: repo.split("/")[1],
      defaultBranch: graph.branch,
      head: { sha: head, author, subject, date },
      images,
      config,
      // One content URL may be shared by independent builds. The current
      // catalog supplies the signed peer descriptor separately.
      snapshot: { count: history.length, root, entries },
    });
    // The offset table is only needed below the root. A reader fetches the
    // compressed records of the selected object and its delta bases on demand.
    const records = [...index].map(([id, e]) => [
      id,
      e.type,
      e.start,
      e.end,
      e.rawSize,
      e.size,
      e.base,
    ]);
    const tip = tipObjects(new Uint8Array(bytes), index, root);
    json("tip", { roots: [[head, root]], records: records.filter(([id]) => tip.has(id)) });
    // Commit metadata is already in history.json and roots. Within a complete
    // table refer to delta bases by row instead of repeating their object IDs.
    const objects = records.filter(([, type]) => type !== "commit");
    const rows = new Map(objects.map(([id], i) => [id, i]));
    json("index", {
      roots: [...roots],
      records: objects.map(([id, type, start, end, raw, size, base]) => [
        id,
        type,
        start,
        end,
        raw,
        size,
        base ? rows.get(base) : null,
      ]),
    });
    json("history", history);
    writeFileSync(join(path, "branch.bundle"), data);
    console.log(repo, head, history.length, "commits,", data.length, "bytes");
    return origin;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function prepare({ local, pinned = false } = {}) {
  const stage = mkdtempSync(".gitcommons-build-");
  const next = join(stage, "next");
  const old = join(stage, "previous");
  const catalog = {};
  mkdirSync(next);
  try {
    const manifest = join(directory, "catalog.json");
    const previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
    if (existsSync(directory)) {
      const paths = new Set(Object.values(previous).map((origin) => origin.digest));
      if (!existsSync(manifest) || Object.keys(previous).some((name) => !pilots.includes(name)))
        throw new Error("Expected a generated project catalog.");
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.name === "catalog.json" && entry.isFile()) continue;
        if (!entry.isDirectory() || !paths.has(entry.name) || !/^[a-f0-9]{64}$/.test(entry.name))
          throw new Error("Unexpected content in " + directory + ". Leaving it untouched.");
        for (const file of readdirSync(join(directory, entry.name), { withFileTypes: true })) {
          if (
            !file.isFile() ||
            !["project.json", "index.json", "tip.json", "history.json", "branch.bundle"].includes(
              file.name,
            )
          )
            throw new Error("Unexpected content in the project snapshot. Leaving it untouched.");
        }
      }
    }
    for (const repo of pinned ? pilots.slice(0, 1) : pilots) {
      const name = repo.split("/")[1];
      let source, head;
      if (pinned) {
        source = process.cwd();
        head = pin.head;
      } else if (local) {
        source = resolve(local, name);
        const remote = text(source, "remote", "get-url", "origin");
        if (
          !["https://github.com/", "git@github.com:"].some(
            (base) => remote.replace(/\.git$/, "") === base + repo,
          )
        )
          throw new Error("Expected the public origin for " + repo);
        head = text(source, "rev-parse", "--verify", "refs/remotes/origin/master^{commit}");
      } else {
        try {
          ({ source, head } = await upstream(repo, join(stage, name + ".git"), previous[repo]));
        } catch (error) {
          console.error("Could not refresh " + repo + " from GitHub.");
          if (existsSync(manifest))
            console.error("The existing catalog is unchanged. Run yarn build to use it offline.");
          throw error;
        }
      }
      catalog[repo] = await writeProject(repo, source, head, next, previous[repo], directory);
    }
    writeFileSync(join(next, "catalog.json"), JSON.stringify(catalog));
    if (existsSync(directory)) renameSync(directory, old);
    try {
      renameSync(next, directory);
    } catch (error) {
      if (existsSync(old)) renameSync(old, directory);
      throw error;
    }
    if (existsSync(old)) rmSync(old, { recursive: true });
  } finally {
    if (!existsSync(old)) rmSync(stage, { recursive: true, force: true });
  }
}

// Keep ordinary development and offline builds independent of network access.
// The only implicitly included commit is the known public fallback pin.
export async function ensureProjects() {
  if (existsSync(join(directory, "catalog.json"))) return;
  try {
    if (text(".", "rev-parse", "--is-shallow-repository") !== "false") return;
    git(".", "cat-file", "-e", pin.head + "^{commit}");
  } catch {
    console.warn(
      "Public Git history unavailable. Run yarn projects to include the pilot projects.",
    );
    return;
  }
  await prepare({ pinned: true });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.length) await prepare();
  else if (args.length === 1 && args[0] === "--ensure") await ensureProjects();
  else if (args.length === 2 && args[0] === "--local") await prepare({ local: args[1] });
  else throw new Error("Usage: yarn projects [--local <parent of the three public checkouts>]");
}
