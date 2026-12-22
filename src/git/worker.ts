import { save, saveSnapshot, state, storeVerified, type Origin } from "./library.ts";
import { check, readObject } from "./pack.ts";
import { signBranch, compatible, verify, checkOwner, type Owner } from "./identity.ts";
import { checkedBundle, checkAdvance, preservesRecords } from "./sync.ts";
import { commitEdit, repackUpdate } from "./create.ts";
import type { Acceptance } from "./import.ts";
import { branchTarget, publicTarget, canReview, decide, readMessage } from "../inbox/messages.ts";
import type { Mirror } from "../types.ts";
import { parseTree } from "./graph.ts";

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
      const { history, index, roots, images, config } = graph;
      const { sha, author, date, subject } = history[0];
      const root = roots.get(sha)!;
      const entries = parseTree(readObject(new Uint8Array(bytes), index, root), index);
      const project: Mirror = {
        name: repo.split("/")[1],
        defaultBranch: graph.branch,
        images,
        config,
        head: { sha, author, date, subject },
        snapshot: { origin, count: history.length, root, entries },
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
    let result = await checkedBundle(bundle, invite, (progress) => self.postMessage({ progress }));
    if (anchor && origin) checkAdvance(await verify(anchor), origin, result.graph.roots);
    if (recovery && origin) {
      await checkOwner(origin, recovery.privateKey, recovery.vault.certificate);
      if (current && copy && current.seq > origin.seq) {
        // Reattach authority without replacing a newer local fast-forward.
        const latest = await verify(current);
        const local = await checkedBundle(copy.bundle, latest);
        checkAdvance(origin, latest, local.graph.roots);
        origin = latest;
        bundle = copy.bundle;
        result = local;
      }
      signingKey = recovery.privateKey;
      newVault = recovery.vault;
    }
    if (!origin) {
      const { graph } = result;
      if (copy) {
        check(
          graph.roots.has(copy.project.head.sha) && graph.branch === copy.project.defaultBranch,
          "This update would replace unrelated history.",
        );
        if (current && graph.head === current.head) {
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
        if (current && !(await preservesRecords(copy.bundle, new Uint8Array(result.bytes)))) {
          bundle = await repackUpdate(copy, new Uint8Array(result.bytes), graph);
          result = await checkedBundle(bundle);
          check(result.graph.head === graph.head, "Unexpected branch after packing.");
        }
      }
      const signed = await signBranch(
        { repo, head: graph.head, branch: graph.branch, digest: result.hash, size: bundle.size },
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
    const {
      bytes,
      graph: { head, branch, images, config, index, roots, history },
    } = result;
    const { author, subject, date } = history[0];
    const project: Mirror = {
      name: repo.split("/")[1],
      defaultBranch: branch,
      head: { sha: head, author, subject, date },
      images,
      config,
      replica: { ...origin, publisher: Boolean(owner || signingKey), count: history.length },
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
