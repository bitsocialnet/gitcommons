import { openDB, type DBSchema } from "idb";
import type { Index } from "./pack.ts";
import type { Commit, Mirror } from "../types.ts";
import { mirrors, replicas } from "../project.ts";

import { checkAdvance } from "./sync.ts";
import type { Origin, Vault } from "./identity.ts";
export type { Origin } from "./identity.ts";
export type Replica = {
  project: Mirror;
  bundle: Blob;
  index: Index;
  roots: Map<string, string>;
  history: Commit[];
};
interface Library extends DBSchema {
  vaults: { key: string; value: Vault };
  owners: { key: string; value: CryptoKey };
  pinned: { key: string; value: boolean };
  projects: { key: string; value: Mirror };
  copies: { key: string; value: Replica };
}
function database() {
  return openDB<Library>("gitcommons.local", 3, {
    upgrade(db, old) {
      if (old < 1) {
        db.createObjectStore("projects");
        db.createObjectStore("copies");
      }
      if (old < 2) {
        db.createObjectStore("owners");
        db.createObjectStore("pinned");
      }
      if (old < 3) db.createObjectStore("vaults");
    },
  });
}
export async function remember() {
  const db = await database();
  try {
    for (const p of await db.getAll("projects")) {
      if (p.replica && !mirrors.includes(p.replica.repo)) replicas.set(p.replica.repo, p);
    }
  } finally {
    db.close();
  }
}
export async function hasVault(repo: string) {
  const db = await database();
  try {
    return Boolean(await db.getKey("vaults", repo));
  } finally {
    db.close();
  }
}
export async function state(repo: string) {
  const db = await database();
  try {
    const tx = db.transaction(["copies", "owners", "vaults"]);
    const [copy, owner, vault] = await Promise.all([
      tx.objectStore("copies").get(repo),
      tx.objectStore("owners").get(repo),
      tx.objectStore("vaults").get(repo),
    ]);
    return { copy, owner, vault };
  } finally {
    db.close();
  }
}

export async function save(
  repo: string,
  copy: Replica,
  previous: Replica | undefined,
  privateKey?: CryptoKey,
  vault?: Vault,
) {
  const db = await database();
  try {
    const tx = db.transaction(["projects", "copies", "owners", "vaults"], "readwrite");
    const projects = tx.objectStore("projects");
    const current = (await projects.get(repo))?.replica;
    const next = copy.project.replica!;
    if (
      current?.publisher !== previous?.project.replica?.publisher ||
      current?.signature !== previous?.project.replica?.signature ||
      current?.digest !== previous?.project.replica?.digest
    )
      throw new Error("This copy changed during verification. Reload and retry.");
    if (current?.signature) checkAdvance(current, next, copy.roots);
    if (
      current &&
      (!copy.roots.has(current.head) ||
        current.repo !== repo ||
        previous?.project.defaultBranch !== copy.project.defaultBranch)
    )
      throw new Error("This update would replace unrelated history.");
    await Promise.all([
      projects.put(copy.project, repo),
      tx.objectStore("copies").put(copy, repo),
      vault && tx.objectStore("vaults").put(vault, repo),
      privateKey && tx.objectStore("owners").put(privateKey, repo),
      tx.done,
    ]);
  } finally {
    db.close();
  }
}
export async function pinnedRepos() {
  const db = await database();
  try {
    return await db.getAllKeys("pinned");
  } finally {
    db.close();
  }
}
export async function pin(repo: string, enabled: boolean) {
  const db = await database();
  try {
    if (enabled) await db.put("pinned", true, repo);
    else await db.delete("pinned", repo);
  } finally {
    db.close();
  }
}
// The digest names the bundle bytes. A publisher can sign a newer revision of
// the same bytes, so the signature and publisher flag identify the record.
let loaded:
  | {
      repo: string;
      digest: string;
      signature?: string;
      publisher?: boolean;
      copy: Promise<Replica>;
    }
  | undefined;
export function getReplica(repo: string) {
  const { digest, signature, publisher } = replicas.get(repo)?.replica ?? {};
  if (!digest) throw new Error("Repository is not saved on this device.");
  if (
    loaded?.digest !== digest ||
    loaded.repo !== repo ||
    loaded.signature !== signature ||
    loaded.publisher !== publisher
  ) {
    const copy = database().then(async (db) => {
      try {
        const record = await db.get("copies", repo);
        const saved = record?.project.replica;
        if (
          saved?.digest !== digest ||
          saved.signature !== signature ||
          saved.publisher !== publisher
        )
          throw new Error("The saved copy changed. Reload to open it.");
        return record!;
      } finally {
        db.close();
      }
    });
    loaded = { repo, digest, signature, publisher, copy };
    copy.catch(() => {
      if (loaded?.copy === copy) loaded = undefined;
    });
  }
  return loaded.copy;
}
