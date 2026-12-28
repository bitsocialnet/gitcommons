import { createTwoFilesPatch } from "diff";
import { isRepo } from "./project.ts";
import { objectId } from "./git/pack.ts";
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
export function validEdit(repo: string, edit: Edit) {
  return (
    isRepo(repo) &&
    edit?.repo === repo &&
    [edit.sha, edit.oid].every((v) => typeof v === "string" && /^[0-9a-f]{40}$/.test(v)) &&
    validPath(edit.path) &&
    validTitle(edit.title) &&
    typeof edit.insert === "string" &&
    Number.isSafeInteger(edit.start) &&
    Number.isSafeInteger(edit.end) &&
    edit.start >= 0 &&
    edit.start <= edit.end
  );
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
      if (validEdit(repo, edit)) return edit;
    } catch {
      /* Malformed or truncated links never reach the mirror. */
    }
  }
  throw new Error("Invalid or incomplete review link.");
}
export function applyEdit(before: string, edit: Edit) {
  const oid = objectId("blob", encoder.encode(before));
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
  return after;
}
export async function createPatch(before: string, edit: Edit) {
  return compareText(edit.path, before, applyEdit(before, edit));
}
export function compareText(path: string, before: string, after: string) {
  const a = "a/" + path,
    b = "b/" + path;
  const diff = createTwoFilesPatch(a, b, before, after, "", "", {
    timeout: 600,
    maxEditLength: 5000,
  });
  if (!diff) throw new Error("Too many changes to preview. Try a smaller edit.");
  return "diff --git " + a + " " + b + "\n" + diff.slice(diff.indexOf("\n") + 1);
}

// Only parse the locally generated unified diff for display. Keep the original
// bytes for download, including CRLF and "no newline" markers.
export function numberedDiff(diff: string) {
  let left = 0,
    right = 0,
    added = 0,
    removed = 0;
  const lines = diffLines(diff)
    .slice(3)
    .map((text) => {
      const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (header) {
        left = Number(header[1]);
        right = Number(header[2]);
        return { text, kind: "hunk" };
      }
      if (text.startsWith("\\")) return { text, kind: "marker" };
      if (text.startsWith("+")) {
        added++;
        return { text, kind: "added", right: right++ };
      }
      if (text.startsWith("-")) {
        removed++;
        return { text, kind: "removed", left: left++ };
      }
      return { text, kind: "context", left: left++, right: right++ };
    });
  return { lines, added, removed };
}
