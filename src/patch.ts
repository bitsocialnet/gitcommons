import { createTwoFilesPatch } from "diff";
import { isRepo } from "./project.ts";
import type { FileView } from "./types.ts";

export type Base = { repo: string; sha: string; path: string; oid: string };
export type Edit = Base & { title: string; start: number; end: number; insert: string };
const limit = 1024 * 1024;
const encoder = new TextEncoder();
function validPath(path: string) {
  return (
    typeof path === "string" &&
    path.length < 4096 &&
    !/[\x00-\x1f\x7f\\"]/.test(path) &&
    path
      .split("/")
      .every((p) => p && ![".", "..", ".git"].includes(p.toLowerCase()) && p.trim() === p)
  );
}
export function editable(
  file: FileView,
  path: string,
): file is Extract<FileView, { oid: string }> & { text: string } {
  return (
    file.type === "blob" &&
    ["100644", "100755"].includes(file.mode) &&
    validPath(path) &&
    typeof file.text === "string" &&
    !/\r(?!\n)/.test(file.text) &&
    !(file.text.includes("\r") && /(?<!\r)\n/.test(file.text))
  );
}
// The editor and the review link decoder share one title rule.
export function validTitle(title: unknown): title is string {
  return (
    typeof title === "string" &&
    Boolean(title.trim()) &&
    title.length <= 100 &&
    !/[\x00-\x1f]/.test(title)
  );
}
// Split a unified diff into display lines, keeping trailing blank context lines.
export function diffLines(diff: string) {
  return diff.replace(/\n$/, "").split("\n");
}
export function change(base: Base, before: string, after: string, title: string): Edit {
  if (!validTitle(title.trim()))
    throw new Error("Use a patch title of up to 100 characters without tabs or line breaks.");
  let start = 0,
    end = before.length,
    tail = after.length;
  while (start < end && before[start] === after[start]) start++;
  while (end > start && tail > start && before[end - 1] === after[tail - 1]) {
    end--;
    tail--;
  }
  return { ...base, title: title.trim(), start, end, insert: after.slice(start, tail) };
}

// A review transports only a text replacement. The recipient generates the Git headers
// and diff locally, using the exact original blob, never a supplied patch or command.
export function reviewHash(edit: Edit) {
  const bytes = encoder.encode(JSON.stringify(edit));
  if (bytes.length > 24000) return;
  const token = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return "#/" + edit.repo + "/patches/share/" + token;
}
export function readEdit(repo: string, token: string): Edit {
  if (token.length <= 32000 && /^[A-Za-z0-9_-]+$/.test(token)) {
    try {
      const raw = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
      const edit: Edit = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          Uint8Array.from(raw, (c) => c.charCodeAt(0)),
        ),
      );
      if (
        isRepo(repo) &&
        edit.repo === repo &&
        [edit.sha, edit.oid].every((v) => typeof v === "string" && /^[0-9a-f]{40}$/.test(v)) &&
        validPath(edit.path) &&
        validTitle(edit.title) &&
        typeof edit.insert === "string" &&
        Number.isSafeInteger(edit.start) &&
        Number.isSafeInteger(edit.end) &&
        edit.start >= 0 &&
        edit.start <= edit.end
      )
        return edit;
    } catch {
      /* Malformed or truncated links never reach the mirror. */
    }
  }
  throw new Error("Invalid or incomplete review link.");
}
export async function createPatch(before: string, edit: Edit) {
  const bytes = encoder.encode(before);
  const blob = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-1",
      await new Blob(["blob " + bytes.length + "\0", bytes]).arrayBuffer(),
    ),
  );
  const oid = Array.from(blob, (b) => b.toString(16).padStart(2, "0")).join("");
  if (!validPath(edit.path) || oid !== edit.oid || edit.end > before.length)
    throw new Error("The original file does not match this proposal.");
  const after = before.slice(0, edit.start) + edit.insert + before.slice(edit.end);
  if (
    after === before ||
    after.includes("\0") ||
    encoder.encode(after).length > limit ||
    /[\ud800-\udfff]/u.test(after)
  )
    throw new Error("Change the file and keep it valid UTF-8 text under 1 MiB.");
  const a = "a/" + edit.path,
    b = "b/" + edit.path;
  const diff = createTwoFilesPatch(a, b, before, after, "", "", {
    timeout: 600,
    maxEditLength: 5000,
  });
  if (!diff) throw new Error("Too many changes to preview. Try a smaller edit.");
  return "diff --git " + a + " " + b + "\n" + diff.slice(diff.indexOf("\n") + 1);
}
