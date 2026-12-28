// Client for a repository host, shared by the browser and git-remote-gitcommons.
// A host only stores signed revisions. Callers name the publisher key they
// expect, and nothing a host returns is used before its signature is checked.
import { isRepo } from "../project.ts";
import { compatible, descriptor, digest, parseDescriptor, verify, type Origin } from "./identity.ts";
import { check, headerEnd, HEADS, MAX_HEADER, MAX_REFS, parseRefList, type Ref } from "./pack.ts";
import { deltaPlan, missingBytes, recordsStart, type Seed } from "./sync.ts";

export type Hosted = { host: string; publicKey: string; repo: string };

// The names that the page's security policy lets a browser reach without TLS.
const isLoopback = (name: string) => name === "localhost" || name === "127.0.0.1";
export function hostOrigin(value: string) {
  const text = value.trim();
  const named = /^https?:\/\//i.test(text);
  check(named || !text.includes("://"), "Use an https:// address for the repository host.");
  const url = URL.parse(named ? text : "https://" + text);
  check(url?.hostname, "Enter a repository host such as git.example.org.");
  if (!named && isLoopback(url.hostname)) url.protocol = "http:";
  check(
    (url.protocol === "https:" || isLoopback(url.hostname)) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/",
    "Use an https:// address without a path or credentials for the repository host.",
  );
  return url.origin;
}
export const hostName = (host: string) => new URL(host).host;
const base = ({ host, publicKey, repo }: Hosted) => host + "/" + publicKey + "/" + repo;
export const cloneUrl = (target: Hosted) => base(target) + ".git";
export function hostRoute({ host, publicKey, repo }: Hosted) {
  // A bare name means HTTPS, or HTTP on this computer. Spell out any other origin.
  const name = hostName(host);
  const shown = hostOrigin(name) === host ? name : encodeURIComponent(host);
  return "#/host/" + shown + "/" + publicKey + "/" + repo;
}

// Git's own addresses end in .git, so a host cannot serve a name that does.
export const canHost = (repo: string) => isRepo(repo) && !repo.endsWith(".git");
function hosted(host: string, publicKey: string, path: string): Hosted | undefined {
  const repo = path.toLowerCase();
  return canHost(repo)
    ? { host: hostOrigin(host), publicKey, repo }
    : undefined;
}
// A clone address, with or without the remote helper's prefix.
export function parseHosted(text: string) {
  const match =
    /^(?:gitcommons::)?(https?:\/\/[^/?#]+)\/([0-9a-f]{64})\/([^/?#]+\/[^/?#]+?)(?:\.git)?\/?$/.exec(
      text.trim(),
    );
  return match ? hosted(match[1], match[2], match[3]) : undefined;
}
export function parseHostRoute(hash: string) {
  const match = /^#\/host\/([^/?#]+)\/([0-9a-f]{64})\/([^/?#]+\/[^/?#]+)$/.exec(hash);
  return match ? hosted(decodeURIComponent(match[1]), match[2], match[3]) : undefined;
}

async function request(url: string, init: RequestInit) {
  try {
    return await fetch(url, { credentials: "omit", cache: "no-store", redirect: "error", ...init });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new Error("Could not reach the repository host at " + new URL(url).host + ".", { cause });
  }
}
async function read(response: Response, limit: number, progress?: (bytes: number) => void) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const stream = response.body?.getReader();
  while (stream) {
    const { done, value } = await stream.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await stream.cancel().catch(() => {});
      throw new Error("The repository host sent more data than expected.");
    }
    parts.push(value);
    progress?.(length);
  }
  return new Blob(parts);
}
async function accepted(response: Response) {
  if (response.ok) return;
  // This text reaches a terminal or a page. Keep one printable line.
  const text = await read(response, 2048).then((body) => body.text(), () => "");
  const reason = text.replace(/[^\x20-\x7e]+/g, " ").trim();
  throw new Error(reason || "The repository host returned HTTP " + response.status + ".");
}

export async function readBranch(target: Hosted, signal?: AbortSignal): Promise<Origin | undefined> {
  const response = await request(base(target) + "/branch", { signal });
  if (response.status === 404) return undefined;
  await accepted(response);
  const origin = await verify(parseDescriptor((await (await read(response, 8193)).text()).trim()));
  check(
    origin.publicKey === target.publicKey && origin.repo === target.repo,
    "The host returned a repository signed by another publisher.",
  );
  return origin;
}

/**
 * Every branch and tag of a signed revision, or nothing when the host has moved on
 * to another one. The list is checked against the signature.
 */
export async function readRefs(
  target: Hosted,
  { refs, head, branch }: Origin,
  signal?: AbortSignal,
): Promise<Ref[] | undefined> {
  if (!refs) return [{ name: HEADS + branch, id: head, commit: head }];
  const response = await request(base(target) + "/refs/" + refs.digest, { signal });
  if (response.status === 404) return undefined;
  await accepted(response);
  // An annotated tag takes one line in the bundle header and two here. The second
  // is 3 bytes longer, so every list that fits the header can be read.
  const list = await (await read(response, 2 * MAX_HEADER + 3 * MAX_REFS)).arrayBuffer();
  check(
    (await digest(list)) === refs.digest,
    "The host returned branches and tags that the publisher did not sign.",
  );
  return parseRefList(new TextDecoder("utf-8", { fatal: true }).decode(list));
}

async function range(
  target: Hosted,
  { digest, size }: Origin,
  start: number,
  end: number,
  signal?: AbortSignal,
  progress?: (bytes: number) => void,
) {
  const response = await request(base(target) + "/bundles/" + digest, {
    signal,
    headers: { Range: "bytes=" + start + "-" + (end - 1) },
  });
  await accepted(response);
  check(
    response.status === 206 &&
      response.headers.get("Content-Range") === "bytes " + start + "-" + (end - 1) + "/" + size,
    "The host returned a different part of the bundle.",
  );
  const part = await read(response, end - start, progress);
  check(part.size === end - start, "The download was interrupted. Try again.");
  return part;
}
// The bundle header and the 12-byte pack header after it, usually a few lines.
// A long list of tags takes a second request.
async function opening(target: Hosted, origin: Origin, signal?: AbortSignal) {
  const first = await range(target, origin, 0, Math.min(16384, origin.size), signal);
  const end = headerEnd(new Uint8Array(await first.arrayBuffer()));
  if (end && end + 12 <= first.size) return first;
  return range(target, origin, 0, Math.min(MAX_HEADER + 12, origin.size), signal);
}

// The result is unverified. Pass it to checkedBundle or the import worker.
export async function readHosted(
  target: Hosted,
  origin: Origin,
  saved?: Seed,
  signal?: AbortSignal,
  progress: (bytes: number, expected: number) => void = () => {},
) {
  const { reuse, restore } = await deltaPlan(saved, origin);
  const expected = origin.size - reuse;
  if (!expected) return { bundle: saved!.bundle, wireBytes: 0 };
  if (!reuse) {
    const bundle = await range(target, origin, 0, origin.size, signal, (n) => progress(n, expected));
    return { bundle, wireBytes: expected };
  }
  // The new records follow the ones already saved here. Fetch the bundle and
  // pack headers, then everything after the shared records.
  const head = await opening(target, origin, signal);
  const start = await recordsStart(head);
  const rest = await range(target, origin, start + reuse, origin.size, signal, (n) =>
    progress(start + n, expected),
  );
  return { bundle: await restore(new Blob([head.slice(0, start), rest])), wireBytes: expected };
}

// Uploads only the records the host lacks. The signature authorizes the
// upload, so there is nothing to sign in to.
export async function publish(target: Hosted, { origin, bundle }: Seed, signal?: AbortSignal) {
  const current = await readBranch(target, signal);
  let reuse = 0;
  if (current) {
    compatible(current, origin);
    if (current.seq === origin.seq) return { created: false, wireBytes: 0 };
    if (current.seq >= (origin.refs?.records ?? 1))
      reuse = current.size - (await recordsStart(await opening(target, current, signal))) - 20;
  }
  const wire = await missingBytes(bundle, reuse);
  const response = await request(base(target) + (reuse ? "?base=" + current!.digest : ""), {
    method: "PUT",
    signal,
    body: new Blob([descriptor(origin) + "\n", wire]),
  });
  await accepted(response);
  return { created: !current, wireBytes: wire.size };
}
