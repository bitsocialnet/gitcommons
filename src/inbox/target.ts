import { publicProject, replicas } from "../project.ts";
import { branchTarget, publicTarget, type Target } from "./messages.ts";

declare const __MAINTAINERS__: Record<string, string>;

export function forProject(repo: string) {
  const branch = replicas.get(repo)?.replica;
  if (branch?.signature) return branchTarget(branch);
  const snapshot = publicProject(repo);
  if (snapshot)
    return publicTarget(
      repo,
      snapshot.branch,
      typeof __MAINTAINERS__ === "undefined" ? undefined : __MAINTAINERS__[repo],
    );
}

// Public copies are read-only. A named publisher integrates changes in a
// separate GitCommons repository. A personal fork can never close the inbox.
export function destination(target: Target, fork?: string) {
  if (target.origin) {
    const source = replicas.get(target.repo)?.replica;
    return source?.publisher && source.publicKey === target.maintainer ? source : undefined;
  }
  for (const project of replicas.values()) {
    const source = project.replica;
    if (!source?.publisher || source.branch !== target.branch) continue;
    if (target.maintainer ? source.publicKey === target.maintainer : source.repo === fork)
      return source;
  }
}
export function reviewHref(repo: string, id: string) {
  return "#/" + repo + "/patches/review/" + id;
}
