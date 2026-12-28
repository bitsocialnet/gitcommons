import { HEADS, TAGS, type Ref } from "./git/pack.ts";
import type { Mirror } from "./types.ts";

type Project = Pick<Mirror, "refs" | "defaultBranch" | "head">;
/** Every branch and tag of a saved copy or snapshot. */
export const savedRefs = ({ refs, defaultBranch, head }: Project): Ref[] =>
  refs ?? [{ name: HEADS + defaultBranch, id: head.sha, commit: head.sha }];

export type Named = { rev: string; label: string; tag: boolean; commit: string };
const named = ({ name, commit }: Ref): Named => {
  const tag = name.startsWith(TAGS);
  const label = name.slice((tag ? TAGS : HEADS).length);
  // Git does not allow a colon in a name, so this cannot be confused with a commit.
  return { rev: (tag ? "tag:" : "branch:") + label, label, tag, commit };
};
export const isNamed = (rev?: string) => !!rev && /^(?:branch|tag):/.test(rev);

/** Branches with the default one first, then tags with the highest version first. */
export function listRefs(project: Project) {
  const all = savedRefs(project).map(named);
  const first = "branch:" + project.defaultBranch;
  const compare = new Intl.Collator("en", { numeric: true }).compare;
  return {
    branches: all
      .filter((ref) => !ref.tag)
      .sort(
        (a, b) =>
          Number(b.rev === first) - Number(a.rev === first) || compare(a.label, b.label),
      ),
    tags: all.filter((ref) => ref.tag).sort((a, b) => compare(b.label, a.label)),
  };
}
export const findRef = (project: Project, rev: string) =>
  savedRefs(project)
    .map(named)
    .find((ref) => ref.rev === rev);
