import { isSeedHost, isSha } from "./api.ts";

/**
 * Fetches one branch's full history from a Radicle seed with Git smart HTTP (protocol v0, which
 * passes CORS preflight; v2 needs a Git-Protocol header the seeds do not allow) and wraps the
 * pack as a Git bundle for the existing browser import, which verifies every object.
 */
// Matches MAX_BUNDLE in ../git/pack.ts, the import limit for the finished bundle. Kept local so the
// Radicle chunk does not load the pack parser.
const MAX_CLONE = 128 * 1024 * 1024;
// Radicle seeds advertise every delegate's refs and collaborative objects, not only branches.
const MAX_ADVERTISEMENT = 32 * 1024 * 1024;
const TOO_LARGE = "This repository is larger than 128 MiB, the browser import limit.";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function pktLine(text: string) {
  const bytes = encoder.encode(text);
  return encoder.encode((bytes.length + 4).toString(16).padStart(4, "0") + text);
}
const FLUSH = encoder.encode("0000");

/** Splits a pkt-line stream. Flush and delimiter packets are returned as null. */
export function* readPktLines(bytes: Uint8Array, start = 0): Generator<{ data: Uint8Array | null; end: number }> {
  let offset = start;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) throw new Error("Truncated Git response from the seed.");
    const header = decoder.decode(bytes.subarray(offset, offset + 4));
    if (!/^[0-9a-f]{4}$/i.test(header)) throw new Error("Invalid Git response from the seed.");
    const length = parseInt(header, 16);
    if (length < 4) {
      offset += 4;
      yield { data: null, end: offset };
      continue;
    }
    if (offset + length > bytes.length) throw new Error("Truncated Git response from the seed.");
    yield { data: bytes.subarray(offset + 4, offset + length), end: offset + length };
    offset += length;
  }
}

export type Advertisement = { refs: Map<string, string>; capabilities: Set<string>; head?: string; symref?: string };
export function parseAdvertisement(bytes: Uint8Array): Advertisement {
  const refs = new Map<string, string>();
  let capabilities = new Set<string>();
  let first = true;
  for (const { data } of readPktLines(bytes)) {
    if (!data) continue;
    let line = decoder.decode(data).replace(/\n$/, "");
    if (line.startsWith("# service=")) continue;
    if (first) {
      const nul = line.indexOf("\0");
      if (nul >= 0) {
        capabilities = new Set(line.slice(nul + 1).split(" ").filter(Boolean));
        line = line.slice(0, nul);
      }
      first = false;
    }
    const [sha, name] = line.split(" ");
    if (isSha(sha) && name) refs.set(name, sha);
  }
  const symref = [...capabilities].find((c) => c.startsWith("symref=HEAD:"))?.slice("symref=HEAD:".length);
  return { refs, capabilities, head: refs.get("HEAD"), symref };
}

/** Collects the pack from a side-band-64k upload-pack response. */
export function demuxPack(bytes: Uint8Array, progress?: (message: string) => void) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (const { data } of readPktLines(bytes)) {
    if (!data) continue;
    const text = data[0] === 1 || data[0] === 2 || data[0] === 3 ? null : decoder.decode(data);
    if (text !== null) {
      if (text.startsWith("NAK") || text.startsWith("ACK")) continue;
      if (text.startsWith("ERR ")) throw new Error("The seed refused the fetch: " + text.slice(4).trim());
      continue;
    }
    if (data[0] === 1) {
      chunks.push(data.subarray(1));
      size += data.length - 1;
      if (size > MAX_CLONE) throw new Error(TOO_LARGE);
    } else if (data[0] === 2) progress?.(decoder.decode(data.subarray(1)));
    else throw new Error("The seed reported an error: " + decoder.decode(data.subarray(1)).trim());
  }
  const pack = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    pack.set(chunk, offset);
    offset += chunk.length;
  }
  if (decoder.decode(pack.subarray(0, 4)) !== "PACK") throw new Error("The seed did not send a Git pack.");
  return pack;
}

/** Finds the pack in an upload-pack response without side-band: negotiation pkt-lines, then raw pack bytes. */
export function rawPack(bytes: Uint8Array) {
  let offset = 0;
  while (decoder.decode(bytes.subarray(offset, offset + 4)) !== "PACK") {
    const next = readPktLines(bytes, offset).next();
    if (next.done) throw new Error("The seed did not send a Git pack.");
    const text = next.value.data ? decoder.decode(next.value.data) : "";
    if (text.startsWith("ERR ")) throw new Error("The seed refused the fetch: " + text.slice(4).trim());
    offset = next.value.end;
  }
  return bytes.subarray(offset);
}

export function bundleFromPack(head: string, branch: string, pack: Uint8Array) {
  const header = encoder.encode(`# v2 git bundle\n${head} refs/heads/${branch}\n\n`);
  if (header.length + pack.length > MAX_CLONE) throw new Error(TOO_LARGE);
  return new Blob([header, pack as BlobPart]);
}

async function readLimited(response: Response, limit: number, tooLarge: string, onBytes?: (bytes: number) => void) {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) throw new Error(tooLarge);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error(tooLarge);
    }
    chunks.push(value);
    onBytes?.(size);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** Fetches the canonical default branch of a repository from a seed as a verified-on-import bundle. */
export async function fetchRadicleBranch(
  seed: string,
  rid: string,
  branch: string,
  expectedHead: string | undefined,
  { signal, onBytes }: { signal?: AbortSignal; onBytes?: (bytes: number) => void } = {},
) {
  if (!isSeedHost(seed)) throw new Error("Invalid Radicle seed address.");
  const base = `https://${seed}/${rid.replace(/^rad:/, "")}.git`;
  const init = { signal, credentials: "omit", redirect: "error" } as const;
  const advertised = await fetch(base + "/info/refs?service=git-upload-pack", init);
  if (!advertised.ok) throw new Error(seed + " cannot serve this repository over Git (" + advertised.status + ").");
  const refs = parseAdvertisement(
    await readLimited(advertised, MAX_ADVERTISEMENT, seed + " advertises more refs than the browser can read (over 32 MiB)."),
  );
  const head = refs.refs.get("refs/heads/" + branch) ?? (refs.symref === "refs/heads/" + branch ? refs.head : undefined);
  if (!head) throw new Error("The seed does not advertise the canonical " + branch + " branch.");
  if (expectedHead && head !== expectedHead)
    throw new Error("The seed's Git branch and its API disagree. Retry in a moment.");
  const caps = ["side-band-64k", "ofs-delta", "agent=gitcommons"].filter(
    (c) => c.startsWith("agent=") || refs.capabilities.has(c),
  );
  const body = new Blob([pktLine(`want ${head} ${caps.join(" ")}\n`), FLUSH, pktLine("done\n")]);
  const response = await fetch(base + "/git-upload-pack", {
    ...init,
    method: "POST",
    headers: { "content-type": "application/x-git-upload-pack-request" },
    body,
  });
  if (!response.ok) throw new Error(seed + " refused the Git fetch (" + response.status + ").");
  const bytes = await readLimited(response, MAX_CLONE + 1024 * 1024, TOO_LARGE, onBytes);
  const pack = caps.includes("side-band-64k") ? demuxPack(bytes) : rawPack(bytes);
  return { head, bundle: bundleFromPack(head, branch, pack) };
}
