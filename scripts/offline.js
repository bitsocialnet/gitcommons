import { createHash } from "node:crypto";
import {
  copyFileSync,
  createWriteStream,
  mkdirSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { ZipFile } from "yazl";

const manifest = {
  name: "GitCommons",
  short_name: "GitCommons",
  id: "./",
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#f1f6eb",
  theme_color: "#165b3c",
  icons: [
    { src: "icon.svg", type: "image/svg+xml", sizes: "any", purpose: "any" },
    { src: "icon.png", type: "image/png", sizes: "1024x1024", purpose: "any maskable" },
  ],
};
const guide = `GitCommons
==========
Extract the entire archive. In the folder containing index.html run

    python3 -m http.server 8000 --bind 127.0.0.1

Open http://127.0.0.1:8000/ in a modern browser. No internet connection is
needed to create a project, import a Git bundle, browse saved repositories,
edit files or download patches. Before clearing site data, choose Back up
signing key in each project you publish. Keep your .gckey file and its
passphrase separately. To move publishing access and history, choose
Restore signing key on the homepage of a trusted installation. Check for
newer revisions before publishing. Git bundles and .gcseed files give
read access only. Use Share with peers > Seed with the browser closed
to create a file for a standalone seeder.
You may also serve this directory with any static HTTPS host. Direct file://
URLs do not support the browser modules and service worker.

Discussions need reachable Bitsocial peers. Direct pairing needs a reachable
WebRTC peer. Automatic discovery uses public trackers and STUN.
In Patches, choose Connect inbox to receive submissions and decisions.
Submit patch also enables sync for that project. Both use automatic discovery.
Keep a tab open until a peer has a copy. Disconnect in Patches to pause.
This archive excludes browser repositories, inboxes, personal drafts and accounts.
The portable app includes small public projects. Export larger branches
separately. Optional static mirror builds include the exported files and
history. Keep local demo archives private.
`;

export async function offline(directory, dev = false) {
  mkdirSync(directory, { recursive: true });
  const path = (name) => join(directory, name);
  for (const ext of ["png", "svg"])
    copyFileSync("design/logo/gitcommons-app-icon-square." + ext, path("icon." + ext));
  writeFileSync(path("manifest.webmanifest"), JSON.stringify(manifest));
  const projects = [];
  const portableProjects = [];
  const catalog = ".public-projects/catalog.json";
  if (existsSync(catalog) && !existsSync(path("mirror"))) {
    for (const { digest, size } of Object.values(JSON.parse(readFileSync(catalog)))) {
      if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid public project digest.");
      mkdirSync(path("projects/" + digest), { recursive: true });
      for (const filename of ["project.json", "history.json", "tip.json", "index.json", "branch.bundle"]) {
        const file = digest + "/" + filename;
        copyFileSync(".public-projects/" + file, path("projects/" + file));
        projects.push("projects/" + file);
        if (size <= 8 * 1048576) portableProjects.push("projects/" + file);
      }
    }
  }
  if (dev) return;
  const { assets, online } = JSON.parse(readFileSync(path("site-assets.json")));
  const shell = [
    "index.html",
    "icon.svg",
    "icon.png",
    "manifest.webmanifest",
    ...assets,
  ];
  const later = new Set(online);
  const precache = [...shell.filter((file) => !later.has(file)), ...projects.filter((file) => file.endsWith("/project.json"))];
  const files = [...shell, ...portableProjects];
  for (const root of ["mirror", "mirrors"]) {
    if (!existsSync(path(root))) continue;
    const groups = new Map();
    for (const entry of readdirSync(path(root), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = relative(directory, join(entry.parentPath, entry.name)).replaceAll("\\", "/");
      const project = file
        .split("/")
        .slice(0, root === "mirror" ? 1 : 3)
        .join("/");
      const group = groups.get(project) ?? [];
      group.push(file);
      groups.set(project, group);
    }
    for (const [project, group] of groups) {
      for (const file of group) files.push(file);
      const small =
        group.length <= 300 &&
        group.reduce((sum, file) => sum + statSync(path(file)).size, 0) <= 8 * 1024 * 1024;
      if (small) precache.push(...group);
      else {
        // Cover a first visit before the worker controls the page, without
        // downloading an entire large repository in the background.
        const metadata = project + "/project.json";
        const { head } = JSON.parse(readFileSync(path(metadata)));
        const commit = project + "/commits/" + head.sha + ".json";
        const tree = project + "/trees/" + JSON.parse(readFileSync(path(commit))).tree + ".json";
        precache.push(metadata, commit, tree);
        const readme = JSON.parse(readFileSync(path(tree))).find(
          (file) => file.name === "README.md" && file.type === "blob" && file.size <= 1048576,
        );
        if (readme) precache.push(project + "/blobs/" + readme.oid + ".bin");
      }
    }
  }
  const worker = readFileSync("scripts/service-worker.js", "utf8");
  const hash = createHash("sha256").update(worker);
  for (const file of precache.sort()) hash.update(file).update(readFileSync(path(file)));
  hash.update(JSON.stringify(online));
  const version = hash.digest("hex").slice(0, 20);
  const script = (version, urls) =>
    'const VERSION="' + version + '", PRECACHE=' + JSON.stringify(urls) + ", LATER=" + JSON.stringify(online) + ";\n" + worker;
  writeFileSync(path("sw.js"), script(version, precache));
  const zip = new ZipFile();
  zip.on("error", (e) => zip.outputStream.destroy(e));
  const done = pipeline(zip.outputStream, createWriteStream(path("gitcommons.zip")));
  zip.addBuffer(Buffer.from(guide), "START.txt");
  zip.addBuffer(Buffer.from(script(version + "-portable", precache.filter(
    file => !file.startsWith("projects/") || portableProjects.includes(file),
  ))), "sw.js");
  for (const file of files) {
    if (file === "index.html")
      zip.addBuffer(
        Buffer.from(readFileSync(path(file), "utf8").replace("<html ", "<html data-portable ")),
        file,
      );
    else zip.addFile(path(file), file, { compress: !file.endsWith(".bundle") });
  }
  zip.end();
  await done;
  console.log(
    "Offline cache:",
    precache.length,
    "files. Download:",
    files.length + 2,
    "files in gitcommons.zip",
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await offline(process.argv[2], process.argv.includes("--dev"));
