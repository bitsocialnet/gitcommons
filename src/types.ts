export type Route = {
  repo: string;
  tab: "files" | "history" | "issues" | "patches" | "readme" | "discussions";
  path?: string;
  rev?: string;
  /** Open the file in the editor. */
  edit?: true;
  id?: string;
  share?: string;
  review?: string;
  language?: string;
  address?: string;
  cid?: string;
};
export type Resolution = { title?: string; commit: string; release: string; releaseCommit: string };
export type Config = {
  community: string;
  resolutions?: Record<string, Resolution>;
  example?: boolean;
  offline?: boolean;
};
export type FileEntry = {
  name: string;
  mode: string;
  oid: string;
  size: number | null;
  type: "tree" | "blob" | "commit";
};
export type FileView =
  | { type: "tree"; entries: FileEntry[] }
  | (FileEntry & { type: "blob" | "commit"; text?: string });
export type Commit = {
  sha: string;
  subject: string;
  author: string;
  date: string;
  parents: string[];
  changes: string[][];
  deleted: string[];
  /** Paths that were a file on one side of this commit and a directory on the other. */
  replaced?: string[];
};
export type Revision = {
  oid: string;
  body?: string;
  diff: string;
  reviews: { author: string; verdict: string; body?: string }[];
};
export type RecordItem = {
  id: string;
  title: string;
  status: string;
  author?: string;
  comments?: { author: string; body: string }[];
  revisions?: Revision[];
  commit?: string;
};
export type Mirror = {
  snapshot?: {
    origin: import("./git/identity.ts").Origin;
    count: number;
    root: string;
    entries: FileEntry[];
  };
  replica?: import("./git/library.ts").Origin & { count: number; publisher: boolean };
  name: string;
  description?: string;
  defaultBranch: string;
  /** Every branch and tag, when there can be more than the default branch. */
  refs?: import("./git/pack.ts").Ref[];
  head: Pick<Commit, "sha" | "author" | "date" | "subject">;
  images: Record<string, string>;
  config?: Config;
  demo?: boolean;
  rid?: string;
  issues?: RecordItem[];
  patches?: RecordItem[];
};
export type Meta = {
  name: string;
  default_branch: string;
  description?: string;
  language?: string;
  license?: { name: string; spdx_id: string };
  homepage?: string;
  cachedAt?: string;
};
export type Latest = {
  sha: string;
  html_url: string;
  commit: { author: { name: string }; message: string; committer: { date: string } };
  cachedAt?: string;
};
export type ReadmeData = { markdown?: string; html?: string; cachedAt?: string };
export type Resource<T> = { data?: T; loading?: boolean; error?: string; retry: () => void };
