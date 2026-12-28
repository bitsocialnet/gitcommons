import { save, saveSnapshot, state, storeVerified, type Origin } from "./library.ts";
import { check, mergeRefs, readObject } from "./pack.ts";
import { signBranch, compatible, verify, checkOwner, type Owner } from "./identity.ts";
import { checkedBundle, checkAdvance, checkNames, describe, preservesRecords } from "./sync.ts";
import { commitEdit, repackUpdate } from "./create.ts";
import { savedRefs } from "../refs.ts";
import type { Acceptance } from "./import.ts";
import { branchTarget, publicTarget, canReview, decide, readMessage } from "../inbox/messages.ts";
import type { Mirror } from "../types.ts";
import { parseTree, reaches } from "./graph.ts";

self.onmessage = async ({
  data,
}: {
  data: {
    repo: string;
    bundle?: Blob;
    review?: Acceptance;
    invite?: Origin;
    anchor?: Origin;
    recovery?: Owner;
    create?: boolean;
    snapshot?: Origin;
  };
}) => {
  try {
    const { repo, invite, anchor, recovery, create, review } = data;
    if (data.snapshot) {
      check(data.bundle);
      const origin = await verify(data.snapshot);
      check(origin.repo === repo, "Wrong public project.");
      const { bytes, graph } = await checkedBundle(data.bundle, origin, (progress) =>
        self.postMessage({ progress }),
      );
      const { history, index, roots, images, config, latest } = graph;
      const root = roots.get(latest.sha)!;
      const entries = parseTree(readObject(new Uint8Array(bytes), index, root), index);
      const project: Mirror = {
        name: repo.split("/")[1],
        defaultBranch: graph.branch,
        ...(origin.refs && { refs: graph.refs }),
        images,
        config,
        head: latest,
        snapshot: { origin, count: graph.count, root, entries },
      };
      await storeVerified(bytes, (bundle) =>
        saveSnapshot({ bundle, project, history, index, roots }),
      );
      self.postMessage({ project });
      return;
    }
    const { copy, owner, vault } = await state(repo);
    // save() rejects the write if a copy appears after this read.
    check(!create || !copy, "This name is already in use on this device. Choose another.");
    const previous = copy?.project.replica;
    const current = previous?.signature ? previous : undefined;
    let origin: Origin | undefined;
    let signingKey: CryptoKey | undefined;
    let newVault;
    if (recovery) {
      check(invite, "Missing signed branch.");
      check(
        !owner && !previous?.publisher,
        "This browser already holds the signing key. Your current key was kept.",
      );
    }
    let bundle = data.bundle;
    if (review) {
      check(
        copy && owner && current?.publisher && !invite && !recovery && !create && !bundle,
        "Only this branch's publisher can accept patches.",
      );
      check(
        current.signature === review.expected,
        "The branch changed. Reload and review the patch again.",
      );
      const { target } = review;
      const expected = target.origin
        ? branchTarget(current)
        : publicTarget(target.repo, target.branch);
      check(target.id === expected.id && canReview(target, current), "Wrong patch destination.");
      const patch = await readMessage(target, JSON.stringify(review.patch));
      check(patch.kind === "patch", "Expected a signed patch.");
      bundle = await commitEdit(copy, patch.edit, review.committer, patch);
    }
    check(bundle, "Missing Git bundle.");
    if (invite) {
      origin = await verify(invite);
      check(origin.repo === repo, "Invite names another repository.");
      check(!previous || current, "Sign your existing local copy before receiving peer updates.");
      if (current) {
        if (recovery && current.seq > origin.seq) compatible(origin, current);
        else compatible(current, origin);
      }
    } else {
      check(
        !current || owner,
        "Only the publisher can update this branch. Choose a new fork name.",
      );
    }
    // An update of a saved copy keeps its default branch.
    const known = invite ? undefined : copy?.project.defaultBranch;
    let result = await checkedBundle(
      bundle,
      invite,
      (progress) => self.postMessage({ progress }),
      invite?.branch ?? known,
    );
    if (anchor && origin) checkAdvance(await verify(anchor), origin, result.graph);
    if (recovery && origin) {
      await checkOwner(origin, recovery.privateKey, recovery.vault.certificate);
      if (current && copy && current.seq > origin.seq) {
        // Reattach authority without replacing a newer local fast-forward.
        const latest = await verify(current);
        const local = await checkedBundle(copy.bundle, latest);
        checkAdvance(origin, latest, local.graph);
        origin = latest;
        bundle = copy.bundle;
        result = local;
      }
      signingKey = recovery.privateKey;
      newVault = recovery.vault;
    }
    if (!origin) {
      if (copy) {
        const { graph } = result;
        check(
          reaches(graph.commits, graph.head, copy.project.head.sha),
          "This update would replace unrelated history.",
        );
        // A bundle can leave out names that this copy already publishes.
        const saved = savedRefs(copy.project);
        const refs = mergeRefs(saved, graph.refs);
        checkNames(saved, { refs, commits: graph.commits });
        if (current && refs.length === saved.length && refs.every((r, i) => r.id === saved[i].id)) {
          // Nothing to save. Report only a snapshot that is still current.
          const latest = (await state(repo)).copy?.project;
          check(
            latest?.replica?.signature === current.signature &&
              latest.replica.publisher === current.publisher,
            "This copy changed during verification. Reload and retry.",
          );
          self.postMessage({ project: latest, unchanged: true });
          return;
        }
        const bytes = new Uint8Array(result.bytes);
        const complete = graph.refs.length === refs.length && (graph.tip ?? graph.head) === graph.head;
        if (current && !(complete && (await preservesRecords(copy.bundle, bytes)))) {
          bundle = await repackUpdate(copy, bytes, { ...graph, refs });
          result = await checkedBundle(bundle, undefined, undefined, known);
          check(result.graph.head === graph.head, "Unexpected branch after packing.");
        }
      }
      const signed = await signBranch(
        await describe(repo, result, current),
        current,
        owner,
        vault?.certificate,
      );
      if (!current) {
        signingKey = signed.privateKey;
        newVault = signed.vault;
      }
      origin = signed.origin;
    }
    const { bytes, graph } = result;
    const { head, branch, images, config, index, roots, history } = graph;
    const project: Mirror = {
      name: repo.split("/")[1],
      defaultBranch: branch,
      ...(origin.refs && { refs: graph.refs }),
      head: graph.latest,
      images,
      config,
      replica: { ...origin, publisher: Boolean(owner || signingKey), count: graph.count },
    };
    self.postMessage({ progress: 0.95 });
    const decision =
      review && owner
        ? await decide(
            review.target,
            origin,
            owner,
            review.patch.id,
            review.note,
            head,
            vault?.certificate,
          )
        : undefined;
    // Store the verified bytes, independent of the selected file and its metadata.
    await storeVerified(bytes, (bundle) =>
      save(repo, { bundle, index, roots, history, project }, copy, signingKey, newVault, decision),
    );
    self.postMessage({ project });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Unable to save the Git bundle." });
  }
};
