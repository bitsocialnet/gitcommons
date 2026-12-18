import { offline } from "./offline.js";
// Build a standalone site from one public Git project, or a throwaway loopback demonstration.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "vite";
import { isRepo } from "../src/project.ts";
import { exportSnapshot, git } from "./export-mirror.js";

function github(repo, temp) {
  // Never use stored credentials or local URL rewrites to fetch a public mirror.
  execFileSync(
    "git",
    [
      "clone",
      "--bare",
      "--template=",
      "--no-tags",
      "--single-branch",
      "https://github.com/" + repo + ".git",
      temp,
    ],
    {
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_ALLOW_PROTOCOL: "https",
      },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  return {
    repository: temp,
    project: {
      name: repo.split("/")[1],
      defaultBranch: git(temp, "symbolic-ref", "--short", "HEAD").toString().trim(),
    },
  };
}

function radicle(rid, demo) {
  if (!/^rad:z[1-9A-HJ-NP-Za-km-z]+$/.test(rid)) throw new Error("Invalid Radicle ID.");
  const rad = (...args) =>
    execFileSync("rad", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
  if (!demo && rad("inspect", "--visibility", rid) !== "public")
    throw new Error("Only public Radicle projects can be mirrored.");
  const repository = path.join(rad("path"), "storage", rid.slice(4));
  const { name, description, defaultBranch } = JSON.parse(rad("inspect", "--payload", rid))[
    "xyz.radicle.project"
  ];
  function items(kind) {
    const args = ["--repo", rid, "--type", "xyz.radicle." + kind];
    return rad("cob", "list", ...args)
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => {
        if (!/^[a-f0-9]{40}$/.test(id)) throw new Error("Unexpected Radicle object ID.");
        const data = JSON.parse(rad("cob", "show", ...args, "--object", id));
        const item = { id, title: data.title, status: data.state.status };
        if (kind === "issue") {
          const comments = data.thread.timeline
            .map((key) => data.thread.comments[key])
            .filter(Boolean)
            .map(({ author, body }) => ({ author, body }));
          return { ...item, comments };
        }
        const revisions = data.timeline
          .map((key) => data.revisions[key])
          .filter(Boolean)
          .map((rev) => {
            if (![rev.base, rev.oid].every((value) => /^[a-f0-9]{40}$/.test(value)))
              throw new Error("Invalid revision.");
            const diff = git(
              repository,
              "diff",
              "--no-ext-diff",
              "--no-textconv",
              "--no-color",
              rev.base,
              rev.oid,
              "--",
            ).toString();
            const reviews = Object.values(rev.reviews)
              .filter(Boolean)
              .map((r) => ({
                author: r.author.id,
                verdict: r.verdict,
                body: r.summary?.at(-1)?.body,
              }));
            return { oid: rev.oid, body: rev.description.at(-1)?.body, diff, reviews };
          });
        return { ...item, author: data.author.id, revisions, commit: data.state.commit };
      });
  }
  return {
    repository,
    project: {
      name,
      description,
      defaultBranch,
      rid,
      demo,
      issues: items("issue"),
      patches: items("patch"),
    },
  };
}

const inputs = process.argv.slice(2);
const demo = inputs[0] === "--demo";
const source = inputs.at(-1)?.startsWith("rad:") ? inputs.pop() : undefined;
if (!inputs.length || (source && (inputs.length > 1 || demo)))
  throw new Error("Usage: yarn mirror owner/repo [more repos or rad:z…] or yarn mirror --demo");
if (demo) inputs[0] = "bitsocialnet/gitcommons";
const repos = inputs.map((input) =>
  input
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/, "")
    .toLowerCase(),
);
if (!repos.every(isRepo) || new Set(repos).size !== repos.length)
  throw new Error("Expected distinct owner/repo names.");
// Keep serving the last working site if any upstream or the build fails.
const destination = demo ? "dist-demo" : "dist";
const stage = mkdtempSync(".gitcommons-build-");
const outDir = path.join(stage, "next");
const previous = path.join(stage, "previous");
try {
  await build({ define: { __MIRRORS__: JSON.stringify(repos) }, build: { outDir } });
  for (const [index, repo] of repos.entries()) {
    const temp = mkdtempSync(path.join(os.tmpdir(), "gc-"));
    try {
      let rid = index === 0 ? source : undefined;
      if (demo && index === 0) {
        const proof = path.join(temp, "proof");
        execFileSync("python3", ["scripts/verify-radicle-mirror.py", proof, "--collaboration"], {
          stdio: "inherit",
        });
        process.env.RAD_HOME = path.join(proof, "reader");
        rid = JSON.parse(readFileSync(path.join(proof, "result.json"))).rid;
      }
      const { repository, project } = rid ? radicle(rid, demo) : github(repo, temp);
      project.head = git(repository, "rev-parse", "--verify", "HEAD^{commit}").toString().trim();
      const directory =
        index === 0 ? path.join(outDir, "mirror") : path.join(outDir, "mirrors", repo);
      const count = exportSnapshot(repository, project, directory);
      console.log(
        "Mirrored",
        repo,
        project.head,
        "(" + count + " commits) in",
        path.relative(outDir, directory),
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }

  await offline(outDir);
  if (existsSync(destination)) renameSync(destination, previous);
  try {
    renameSync(outDir, destination);
  } catch (error) {
    if (existsSync(previous) && !existsSync(destination)) renameSync(previous, destination);
    throw error;
  }
  rmSync(previous, { recursive: true, force: true });
  console.log("Site ready in", destination);
} finally {
  if (!existsSync(previous)) rmSync(stage, { recursive: true, force: true });
}
