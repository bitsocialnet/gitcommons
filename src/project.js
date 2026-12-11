import seedit from "../examples/seedit/gitcommons.json" with { type: "json" };
import fivechan from "../examples/5chan/gitcommons.json" with { type: "json" };
import snapshots from "../examples/repository-snapshots.json" with { type: "json" };

export const examples = { "bitsocialnet/seedit": seedit, "bitsocialnet/5chan": fivechan };
export const mirrorRepo = "bitsocialnet/gitcommons";
export const defaultRepo = mirrorRepo;
export function mirrorHref(tab = "files", rev, path = "") {
  const base = "#/" + mirrorRepo + "/" + tab;
  if (!rev && !path) return base;
  return [base, rev || "HEAD", ...path.split("/").filter(Boolean).map(encodeURIComponent)].join(
    "/",
  );
}
export const repoPattern = /^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9_.-]{1,100}$/i;
export const isRepo = (text) => repoPattern.test(text) && ![".", ".."].includes(text.split("/")[1]);
export const isCommunity = (v) =>
  typeof v === "string" &&
  v.length <= 253 &&
  (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+bso$/i.test(v) ||
    /^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(v));
const normalizeCommunity = (address) => (address?.includes(".") ? address.toLowerCase() : address);
export const isCid = (v) =>
  typeof v === "string" && /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,100})$/.test(v);

export function parseRoute(hash) {
  if (hash === "" || hash === "#" || hash === "#/")
    return { repo: defaultRepo, tab: "files", path: "" };
  const [, owner, name, section, ...parts] = hash.replace(/\/$/, "").split("/");
  const repo = (owner + "/" + name).toLowerCase();
  if (!hash.startsWith("#/") || !isRepo(repo) || !owner || !name) return null;
  const tab = section ?? (repo === mirrorRepo ? "files" : "discussions");
  if (repo === mirrorRepo && (tab === "files" || tab === "history")) {
    const [rev, ...segments] = parts;
    if (rev !== undefined && rev !== "HEAD" && !/^[0-9a-f]{40}$/.test(rev)) return null;
    try {
      const decoded = segments.map(decodeURIComponent);
      if (decoded.some((s) => !s || s === "." || s === ".." || s.includes("/") || s.includes("\0")))
        return null;
      return { repo, tab, rev, path: decoded.join("/") };
    } catch {
      return null;
    }
  }
  const [address, cid, ...rest] = parts;
  if (rest.length) return null;
  if (tab !== "readme" && tab !== "discussions") return null;
  if (address !== undefined && !(tab === "discussions" && isCommunity(address) && isCid(cid)))
    return null;
  return { repo, tab, address: normalizeCommunity(address), cid };
}
export function seeditUrl(address, cid) {
  return (
    "https://seedit.app/#/s/" +
    encodeURIComponent(address) +
    (cid ? "/comments/" + encodeURIComponent(cid) : "")
  );
}

export function parseManifest(value) {
  if (!isCommunity(value?.community))
    throw new Error("gitcommons.json needs a .bso community name or a community public key.");
  return { community: normalizeCommunity(value.community) };
}
export async function request(url, signal, options = {}) {
  const { allowMissing, asText, headers } = options;
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers,
    credentials: "omit",
  });
  if (allowMissing && response.status === 404) return undefined;
  if (!response.ok) {
    if (
      response.status === 429 ||
      (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")
    ) {
      const error = new Error("GitHub’s anonymous request limit has been reached.");
      error.rateLimited = true;
      throw error;
    }
    throw new Error(new URL(url).hostname + " returned HTTP " + response.status + ".");
  }
  return asText ? response.text() : response.json();
}

export async function loadManifest(repo, signal) {
  const data = await request(
    "https://raw.githubusercontent.com/" + repo + "/HEAD/gitcommons.json",
    signal,
    { allowMissing: true },
  );
  if (data !== undefined) return { ...parseManifest(data), example: false };
  if (Object.hasOwn(examples, repo)) return { ...parseManifest(examples[repo]), example: true };
  return null;
}
const lastSeen = new Map();
async function githubRecord(repo, field, signal) {
  const key = repo + "/" + field;
  const suffix = field === "commit" ? "/commits?per_page=1" : "";
  try {
    const result = await request("https://api.github.com/repos/" + repo + suffix, signal);
    const record = field === "commit" ? result[0] : result;
    lastSeen.set(key, { ...record, cachedAt: new Date().toISOString() });
    return record;
  } catch (error) {
    const snapshot = snapshots[repo];
    const cached =
      lastSeen.get(key) || (snapshot && { ...snapshot[field], cachedAt: snapshot.checkedAt });
    if (error.rateLimited && cached) return cached;
    throw error;
  }
}
export const loadRepo = (repo, signal) => githubRecord(repo, "repository", signal);
export const loadCommit = (repo, signal) => githubRecord(repo, "commit", signal);
export function resolveReadmeRef(ref, repositoryRoot, readmePath) {
  // A single leading slash in a README refers to the root of the selected revision.
  if (ref.startsWith("/") && !ref.startsWith("//")) return new URL("." + ref, repositoryRoot);
  return new URL(ref, new URL(readmePath, repositoryRoot));
}

export async function loadReadme(repo, signal) {
  const markdown = await request(
    "https://raw.githubusercontent.com/" + repo + "/HEAD/README.md",
    signal,
    { asText: true, allowMissing: true },
  );
  if (markdown !== undefined) return { markdown };
  const html = await request("https://api.github.com/repos/" + repo + "/readme", signal, {
    headers: { Accept: "application/vnd.github.html+json" },
    asText: true,
    allowMissing: true,
  });
  return html ? { html } : null;
}
