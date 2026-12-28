import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { authority, checkSignature, sign, type Certificate, type Origin } from "../git/identity.ts";
import { check } from "../git/pack.ts";
import { isRepo } from "../project.ts";
import { validEdit, type Edit } from "../patch.ts";

// A personal branch keeps its room across signed revisions. A public mirror
// keeps its inbox across builds, independent of one-use download keys.
export type Target = {
  id: string;
  repo: string;
  branch: string;
  origin?: Origin;
  maintainer?: string;
};
const encoder = new TextEncoder();
const hash = (value: string) => bytesToHex(sha256(encoder.encode(value)));
export const validId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export function branchTarget(origin: Origin): Target {
  const { repo, branch, publicKey, key } = origin;
  return {
    id: hash(JSON.stringify(["gitcommons/inbox/1", repo, branch, publicKey, key])),
    repo,
    branch,
    origin,
    maintainer: publicKey,
  };
}
export function publicTarget(repo: string, branch: string, maintainer?: string): Target {
  check(isRepo(repo) && (!maintainer || validId(maintainer)), "Invalid public inbox.");
  return {
    id: hash(JSON.stringify(["gitcommons/github-inbox/1", repo, branch])),
    repo,
    branch,
    maintainer,
  };
}
export const MAX_MESSAGE = 96 * 1024;
// Leave room for a maintainer decision on every patch, even if independent
// forks or new contributors have filled their own share of the inbox.
export const capacity = { patch: 256, review: 256, apply: 128 };
export const MAX_MESSAGES = capacity.patch + capacity.review + capacity.apply;
export const category = (m: Message) =>
  m.kind === "patch" || m.kind === "apply" ? m.kind : "review";
export function checkCapacity(message: Message, used: number) {
  check(
    used < capacity[category(message)],
    "No room for more " +
      (message.kind === "patch"
        ? "patches. Download the patch to keep a copy."
        : "replies in this inbox."),
  );
}
export type Signer = { publicKey: string; privateKey: CryptoKey };
type Signed = { scope: string; id: string; signature: string; signer: string };
export type Submission = Signed & {
  kind: "patch";
  edit: Edit;
  name: string;
  previous: string;
};
export type Decision = Signed & {
  kind: "accept" | "apply" | "changes";
  patch: string;
  destination: string;
  commit: string;
  note: string;
  certificate?: Certificate;
};
export type Message = Submission | Decision;
export type Row = {
  message: Message;
  bucket: string;
  seen: number;
  local: boolean;
  shared: boolean;
  opened?: boolean;
  // Indexed uniquely. A signer gets one decision on an immutable submission.
  decisionKey?: string;
};
export function row(message: Message, local: boolean): Row {
  return {
    message,
    bucket: message.scope + "/" + category(message),
    seen: Date.now(),
    local,
    shared: !local,
    ...(message.kind === "patch"
      ? {}
      : { decisionKey: [message.scope, message.patch, message.signer].join("/") }),
  };
}

// Sign a closed set of fields, never arbitrary JSON or a Git command.
// Deterministic per device and edit, so resending cannot create a second patch.
function payload(m: Message) {
  const common = ["gitcommons/patch/1", m.scope, m.kind, m.signer];
  if (m.kind === "patch") {
    const { repo, sha, oid, path, title, start, end, insert } = m.edit;
    return JSON.stringify([
      ...common,
      m.name,
      m.previous,
      repo,
      sha,
      oid,
      path,
      title,
      start,
      end,
      insert,
    ]);
  }
  return JSON.stringify([
    ...common,
    m.patch,
    m.destination,
    m.commit,
    m.note,
    m.certificate?.signer ?? "",
    m.certificate?.authorization ?? "",
  ]);
}
export function canReview(
  target: Target,
  publisher: Pick<Origin, "publicKey" | "branch" | "repo">,
) {
  return (
    publisher.branch === target.branch &&
    (!target.origin || publisher.repo === target.repo) &&
    (!target.maintainer || publisher.publicKey === target.maintainer)
  );
}
function validName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    !!name.trim() &&
    name.length <= 80 &&
    !/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name)
  );
}

export async function readMessage(target: Target, text: string): Promise<Message> {
  check(
    typeof text === "string" &&
      text.length <= MAX_MESSAGE &&
      encoder.encode(text).length <= MAX_MESSAGE,
    "This patch exceeds 96 KiB. Try a smaller edit.",
  );
  const m: Message = JSON.parse(text);
  check(
    m?.scope === target.id &&
      validId(m.signer) &&
      validId(m.id) &&
      typeof m.signature === "string" &&
      /^[a-f0-9]{128}$/.test(m.signature),
    "Invalid patch identity.",
  );
  let key = m.signer;
  let data: Message;
  const { scope, id, signature, signer, kind } = m;
  const common = { scope, id, signature, signer };
  if (kind === "patch") {
    const { edit, name, previous } = m;
    check(validEdit(target.repo, edit) && (previous === "" || validId(previous)), "Invalid patch.");
    check(
      validName(name),
      "Enter a name or pseudonym without angle brackets or control characters.",
    );
    const { repo, sha, oid, path, title, start, end, insert } = edit;
    data = {
      ...common,
      kind,
      name,
      previous,
      edit: { repo, sha, oid, path, title, start, end, insert },
    };
  } else {
    const { patch, destination, commit, note, certificate } = m;
    check(
      validId(patch) &&
        typeof destination === "string" &&
        isRepo(destination) &&
        typeof note === "string" &&
        note.length <= 2000 &&
        typeof commit === "string" &&
        (((kind === "accept" || kind === "apply") && /^[a-f0-9]{40}$/.test(commit)) ||
          (kind === "changes" && !commit && note.trim())),
      "Invalid patch decision.",
    );
    if (target.origin) {
      check(
        kind !== "apply" && destination === target.repo && signer === target.origin.publicKey,
        "Unknown publisher.",
      );
      key = await authority(target.origin, certificate);
    } else {
      check(!certificate, "Unexpected delegated key on a public mirror.");
      check(kind === "apply" || target.maintainer === signer, "Unknown maintainer.");
    }
    data = {
      ...common,
      kind,
      patch,
      destination,
      commit,
      note,
      ...(certificate
        ? { certificate: { signer: certificate.signer, authorization: certificate.authorization } }
        : {}),
    };
  }
  const body = payload(data);
  check(hash(body) === id, "The patch changed in transit.");
  await checkSignature(key, signature, encoder.encode(body));
  return data;
}

async function signed<T extends Message>(target: Target, m: T, privateKey: CryptoKey): Promise<T> {
  const body = payload(m);
  const signature = await sign(privateKey, encoder.encode(body));
  return (await readMessage(target, JSON.stringify({ ...m, id: hash(body), signature }))) as T;
}

export function submit(target: Target, signer: Signer, edit: Edit, name: string, previous = "") {
  return signed<Submission>(
    target,
    {
      kind: "patch",
      scope: target.id,
      signer: signer.publicKey,
      name: name.trim() || "Contributor",
      edit,
      previous,
      id: "",
      signature: "",
    },
    signer.privateKey,
  );
}

export function decide(
  target: Target,
  publisher: Origin,
  owner: CryptoKey,
  patch: string,
  note: string,
  commit = "",
  certificate?: Certificate,
) {
  check(canReview(target, publisher), "This device does not hold the maintainer key.");
  check(commit || target.maintainer, "Only a designated maintainer can request changes.");
  // Checking a certificate takes the repository's room secret, which must stay out of a public inbox.
  check(
    target.origin || !certificate,
    "Public projects cannot verify this restored key. Review from the browser that created the repository.",
  );
  return signed<Decision>(
    target,
    {
      kind: commit ? (target.maintainer ? "accept" : "apply") : "changes",
      scope: target.id,
      signer: publisher.publicKey,
      destination: publisher.repo,
      patch,
      commit,
      note: note.trim(),
      certificate,
      id: "",
      signature: "",
    },
    owner,
  );
}
