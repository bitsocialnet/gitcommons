// A command-line push, then new browser profiles that read it from the host.
// No publisher page is open while they do. Runs as part of test-browser.js.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { cloneUrl, hostRoute, publish, readBranch, readHosted } from "../src/git/host.ts";
import { readSeed } from "../src/git/sync.ts";
import { invitePath } from "../src/git/transfer.ts";

const run = promisify(execFile);
const button = (page, name) => page.getByRole("button", { name, exact: true });

export async function hostTests({ browser, client, click, url, dir, local, processes, errors }) {
  const child = spawn(
    process.execPath,
    ["scripts/host.js", "--store", join(dir, "host"), "--port", "0", "--open", "--peers", "--tracker", local],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  processes.add(child);
  let host;
  for await (const line of createInterface({ input: child.stdout }))
    if (line.startsWith("Host: ")) {
      host = line.slice(6);
      break;
    }
  child.stdout.resume();
  const name = new URL(host).host;

  const home = join(dir, "publisher");
  const work = join(home, "work");
  await mkdir(work, { recursive: true });
  const env = {
    PATH: resolve("bin") + delimiter + process.env.PATH,
    HOME: home,
    GITCOMMONS_HOME: home,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = async (...args) =>
    (
      await run("git", ["-c", "user.name=Alice", "-c", "user.email=a@example.invalid", ...args], {
        cwd: work,
        env,
        timeout: 20000,
      })
    ).stdout.trim();
  async function push(text) {
    await writeFile(join(work, "README.md"), text);
    await git("add", ".");
    await git("commit", "-qm", "Update the guide");
    await git("push", "-q", "gitcommons::" + cloneUrl(target), "main");
    return git("rev-parse", "HEAD");
  }
  const publicKey = (await run("git-remote-gitcommons", ["key"], { env })).stdout.trim();
  const target = { host, publicKey, repo: "alice/grove" };
  await git("init", "-q", "-b", "main");
  const first = await push("# Grove\n\nPushed from the command line.\n");

  // These profiles use real cross-origin requests, without test interception.
  async function visitor(route) {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (request) => {
      const { origin } = new URL(request.url());
      if (/^http/.test(origin) && origin !== new URL(url).origin && origin !== host) errors.push(request.url());
    });
    await page.goto(url + route);
    return page;
  }
  async function fetchFrom(page, target, head) {
    await page.locator(".peer-info code").filter({ hasText: target.publicKey }).first().waitFor();
    await button(page, "Get from " + name).waitFor();
    if (process.env.GITCOMMONS_HOST_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.GITCOMMONS_HOST_SCREENSHOTS, "get.png"), fullPage: true });
    await button(page, "Get from " + name).click();
    const status = await page.getByText(/Verified and saved/).innerText();
    await page.getByRole("link", { name: "Open repository", exact: true }).click();
    await page.waitForSelector(".file-list");
    await page.locator(".peer-bar code").filter({ hasText: head.slice(0, 8) }).waitFor();
    return status;
  }
  async function chooseHost(page, value) {
    await button(page, "Settings").click();
    const use = page.getByLabel(/^Use repository hosts/);
    if (value === "off") await use.uncheck();
    else await page.getByLabel("Repository host", { exact: true }).fill(value);
    await button(page, "Save services").click();
    await page.getByRole("status").filter({ hasText: /^Saved/ }).waitFor();
    assert.equal(await use.isChecked(), value !== "off");
    const shots = process.env.GITCOMMONS_HOST_SCREENSHOTS;
    if (shots) await page.locator("dialog.settings").screenshot({ path: join(shots, "setting-" + (value === "off" ? "off" : "on") + ".png") });
    await button(page, "Close settings").click();
  }

  const reader = await visitor(hostRoute(target));
  // Both the account and Git workers build as worker-*.js. Reuse the one
  // that verifies the first download instead of guessing from the filename.
  const [gitWorker] = await Promise.all([
    reader.waitForEvent("worker"),
    fetchFrom(reader, target, first),
  ]);
  await click(reader, "README.md");
  await reader.locator("article").filter({ hasText: "Pushed from the command line." }).waitFor();

  const second = await push("# Grove\n\nA second commit.\n");
  await reader.goto(url + hostRoute(target));
  await reader.reload();
  assert.match(await fetchFrom(reader, target, second), /Received \d+ B · Reused [\d.]+ K?i?B/);
  await click(reader, "History");
  await reader.waitForSelector(".history-list li");
  assert.equal(await reader.locator(".history-list li").count(), 2);

  // The same name under another key is a different repository.
  await reader.goto(url + hostRoute({ ...target, publicKey: "ab".repeat(32) }));
  await reader.getByRole("alert").filter({ hasText: /no copy of alice\/grove from this publisher/ }).waitFor();
  // Off means no request at all, even for a link that names a host.
  await chooseHost(reader, "off");
  const requests = [];
  reader.on("request", (request) => requests.push(request.url()));
  await reader.goto(url + hostRoute(target));
  await reader.getByText(/Repository hosts are off/).waitFor();
  assert.deepEqual(requests.filter((address) => address.startsWith(host)), []);
  await reader.context().close();
  console.log("Passed command-line pushes opened from the host in a fresh browser");

  // A branch and a tag, read in a new profile that never saw the older format.
  const remote = "gitcommons::" + cloneUrl(target);
  await git("tag", "-a", "v1.0", "-m", "First release", first);
  await git("switch", "-qc", "topic/next");
  await mkdir(join(work, "docs"));
  await writeFile(join(work, "docs/next.md"), "# Next\n\nOnly on the branch. See [the guide](../README.md).\n");
  await writeFile(join(work, "README.md"), "# Grove\n\nThe next version.\n");
  await git("add", ".");
  await git("commit", "-qm", "Start the next version");
  const next = await git("rev-parse", "HEAD");
  await git("switch", "-q", "main");
  await git("push", "-q", remote, "topic/next", "v1.0");
  // Saving a public project offline uses the same worker. No public project has tags yet.
  {
    const offline = await visitor("");
    const origin = await readBranch(target);
    const { bundle } = await readHosted(target, origin);
    const commits = await offline.evaluate(
      ({ workerUrl, origin, bytes }) => {
        const worker = new Worker(workerUrl, { type: "module" });
        let timer;
        return new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Git snapshot worker timed out")), 15000);
          worker.onerror = () => reject(new Error("The worker did not start."));
          worker.onmessage = ({ data }) => {
            if (data?.error) reject(new Error(data.error));
            if (data?.project) resolve(data.project.snapshot.count);
          };
          const bundle = new Blob([new Uint8Array(bytes)]);
          worker.postMessage({ repo: origin.repo, snapshot: origin, bundle });
        }).finally(() => {
          clearTimeout(timer);
          worker.terminate();
        });
      },
      {
        workerUrl: gitWorker.url(),
        origin,
        bytes: [...new Uint8Array(await bundle.arrayBuffer())],
      },
    );
    assert.equal(commits, 2, "only the default branch counts");
    await offline.goto(url + "#/alice/grove");
    await offline.reload();
    await offline.getByText("Saved offline").first().waitFor();
    const saved = offline.getByLabel("Branch or tag", { exact: true });
    assert.deepEqual(await saved.locator("option").allTextContents(), ["main", "topic/next", "v1.0"]);
    await offline.goto(url + "#/alice/grove/files/" + next + "/docs/next.md");
    await offline.locator("article").filter({ hasText: "Only on the branch." }).waitFor();
    await offline.waitForTimeout(300);
    assert.equal(await button(offline, "Edit file").count(), 0);
    await offline.context().close();
  }
  const switching = await visitor(hostRoute(target));
  await fetchFrom(switching, target, second);
  const picker = switching.getByLabel("Branch or tag", { exact: true });
  const at = (text) => switching.locator("article").filter({ hasText: text }).waitFor();
  const path = () => new URL(switching.url()).hash;
  const shot = async (name) => {
    const shots = process.env.GITCOMMONS_HOST_SCREENSHOTS;
    if (!shots) return;
    for (const [size, width] of [["desktop", 1280], ["phone", 390]])
      for (const colorScheme of ["light", "dark"]) {
        await switching.setViewportSize({ width, height: 900 });
        // The app follows the system only when it loads.
        await switching.evaluate((theme) => (document.documentElement.dataset.theme = theme), colorScheme);
        await switching.screenshot({ path: join(shots, ["refs", name, size, colorScheme].join("-") + ".png") });
        const wide = await switching.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(wide <= 0, name + " is wider than the window at " + width);
      }
    await switching.setViewportSize({ width: 1280, height: 720 });
  };
  assert.deepEqual(await picker.locator("option").allTextContents(), ["main", "topic/next", "v1.0"]);
  assert.equal(await picker.inputValue(), "branch:main");
  await switching.getByText("2 branches and 1 tag").waitFor();
  await at("A second commit.");
  await shot("main");
  await picker.selectOption({ label: "topic/next" });
  await at("The next version.");
  assert.equal(path(), "#/alice/grove/files/branch:topic%2Fnext");
  await shot("branch");
  await click(switching, "docs");
  await click(switching, "next.md");
  await at("Only on the branch.");
  assert.equal(path(), "#/alice/grove/files/branch:topic%2Fnext/docs/next.md");
  // Patches go to the default branch, so this file is only shown.
  assert.equal(await button(switching, "Edit file").count(), 0);
  await shot("file");
  await switching.getByRole("link", { name: "the guide" }).click();
  await at("The next version.");
  // Another tag shows the same file. History and Files stay on it.
  await picker.selectOption({ label: "v1.0" });
  await at("Pushed from the command line.");
  assert.equal(path(), "#/alice/grove/files/tag:v1.0/README.md");
  await switching.reload();
  await at("Pushed from the command line.");
  await click(switching, "History");
  await switching.waitForSelector(".history-list li");
  assert.equal(path(), "#/alice/grove/history/tag:v1.0");
  assert.equal(await switching.locator(".history-list li").count(), 1);
  await picker.focus();
  await picker.selectOption({ label: "topic/next" });
  await switching.locator(".history-list li").nth(2).waitFor();
  assert.ok(await picker.evaluate((select) => select === document.activeElement));
  await shot("history");
  // A commit that only the branch has keeps its own address.
  await switching.locator(".history-list li").first().getByText("Files", { exact: true }).click();
  await switching.locator(".revision").getByText("Historical commit").waitFor();
  assert.equal(path(), "#/alice/grove/files/" + next);
  assert.equal(await picker.locator("option:checked").textContent(), "Commit " + next.slice(0, 8));
  await click(switching, "README.md");
  await at("The next version.");
  await switching.waitForTimeout(300);
  assert.equal(await button(switching, "Edit file").count(), 0);
  await picker.selectOption({ label: "main" });
  await at("A second commit.");
  await button(switching, "Edit file").waitFor();
  // The saved copy is an ordinary bundle with every name.
  await switching.goto(url + "#/alice/grove");
  const saving = switching.waitForEvent("download");
  await click(switching, "Download Git bundle");
  await (await saving).saveAs(join(home, "grove.bundle"));
  await git("clone", "-q", join(home, "grove.bundle"), "saved");
  assert.equal(await git("-C", "saved", "cat-file", "tag", "v1.0"), await git("cat-file", "tag", "v1.0"));
  assert.equal(await git("-C", "saved", "rev-parse", "origin/topic/next"), next);
  assert.equal(await git("-C", "saved", "fsck", "--full"), "");
  // A deleted branch leaves this copy when it updates, and its links say so.
  await git("push", "-q", remote, ":topic/next");
  await switching.goto(url + hostRoute(target));
  await switching.reload();
  await fetchFrom(switching, target, second);
  assert.deepEqual(await picker.locator("option").allTextContents(), ["main", "v1.0"]);
  await switching.goto(url + "#/alice/grove/files/branch:topic%2Fnext/docs/next.md");
  await switching.getByText(/This copy has no branch topic\/next/).waitFor();
  await switching.getByRole("link", { name: "Open main" }).click();
  await at("A second commit.");
  await switching.context().close();
  console.log("Passed switching between two branches and a tag in a fresh browser");

  // Bundles bring tags into the browser. A later one may leave them out.
  const importer = await visitor("");
  async function bring(...refs) {
    const file = join(home, "import.bundle");
    await git("bundle", "create", "-q", file, "HEAD", "refs/heads/main", ...refs);
    await importer.goto(url + "#/import");
    await importer.locator("[name=repo]").fill("ivy/hedge");
    await importer.locator("[name=bundle]").setInputFiles(file);
    await button(importer, "Import bundle").click();
  }
  const listed = importer.getByLabel("Branch or tag", { exact: true }).locator("option");
  await bring("--tags");
  await listed.getByText("v1.0").waitFor({ state: "attached" });
  await writeFile(join(work, "README.md"), "# Grove\n\nA third commit.\n");
  await git("commit", "-qam", "Update the guide again");
  await bring();
  await importer.locator("article").filter({ hasText: "A third commit." }).waitFor();
  assert.deepEqual(await listed.allTextContents(), ["main", "v1.0"]);
  await git("tag", "-f", "v1.0", "main");
  await bring("--tags");
  await importer.getByRole("alert").filter({ hasText: /tag v1\.0 cannot be moved/ }).waitFor();
  // An edit in the browser moves the default branch and keeps the tag.
  await importer.goto(url + "#/ivy/hedge/files/HEAD/README.md");
  await click(importer, "Edit file");
  await importer.getByLabel("File contents").fill("# Grove\n\nEdited in the browser.\n");
  await click(importer, "Preview changes");
  await click(importer, "Commit to local branch");
  await importer.locator("[name=author]").fill("Ivy");
  await click(importer, "Save local commit");
  await button(importer, "Edit file").waitFor();
  await importer.goto(url + "#/ivy/hedge/files/tag:v1.0/README.md");
  await importer.locator("article").filter({ hasText: "Pushed from the command line." }).waitFor();
  await importer.goto(url + "#/ivy/hedge");
  await importer.locator("article").filter({ hasText: "Edited in the browser." }).waitFor();
  await importer.context().close();
  console.log("Passed importing, updating and editing a repository with a tag");

  // A repository, invite and backup that a released version made.
  const older = JSON.parse(await readFile("test/fixtures/single-branch.json", "utf8"));
  const saved = await readSeed(new Blob([Buffer.from(older.seed, "base64")]));
  const orchard = { host, publicKey: saved.origin.publicKey, repo: saved.origin.repo };
  await publish(orchard, saved);
  const invitee = await visitor(older.invite);
  await chooseHost(invitee, host);
  await fetchFrom(invitee, orchard, saved.origin.head);
  assert.equal(await invitee.getByLabel("Branch or tag", { exact: true }).count(), 0);
  await invitee.context().close();
  const owner = await visitor("");
  await owner.locator(".directory-head").getByText("Restore signing key").click();
  await owner.getByLabel("Signing backup").setInputFiles({
    name: "orchard.gckey",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(older.backup, "base64"),
  });
  await owner.getByLabel("Backup passphrase").fill(older.password);
  await click(owner, "Review backup");
  await click(owner, "Restore on this device");
  await owner.getByRole("link", { name: "Open repository", exact: true }).click();
  await click(owner, "README.md");
  await click(owner, "Edit file");
  await owner.getByLabel("File contents").fill("# Orchard\n\nEdited after an update.\n");
  await click(owner, "Preview changes");
  await click(owner, "Commit to local branch");
  await owner.locator("[name=author]").fill("Orla");
  await click(owner, "Save local commit");
  await button(owner, "Edit file").waitFor();
  await owner.goto(url + "#/" + orchard.repo);
  await chooseHost(owner, host);
  await click(owner, "Share with peers");
  await button(owner, "Publish to " + name).click();
  await owner.getByLabel("Browser link").waitFor();
  await owner.context().close();
  const updated = await readBranch(orchard);
  assert.deepEqual([updated.seq, updated.refs], [2, undefined]);
  console.log("Passed an existing repository, invite and signing backup with one branch");

  // A repository made in a browser outlives that browser's last tab.
  const author = await visitor("#/new");
  await author.locator("[name=repo]").fill("robin/meadow");
  await author.locator("[name=author]").fill("Robin");
  await author.locator("[name=readme]").fill("# Meadow\n");
  await click(author, "Create repository");
  await author.waitForSelector(".file-list");
  await chooseHost(author, host);
  await click(author, "Share with peers");
  await button(author, "Publish to " + name).click();
  const link = await author.getByLabel("Browser link").inputValue();
  const command = await author.getByLabel("Clone with Git").inputValue();
  if (process.env.GITCOMMONS_HOST_SCREENSHOTS)
    await author.screenshot({ path: join(process.env.GITCOMMONS_HOST_SCREENSHOTS, "publish.png"), fullPage: true });
  await author.context().close();
  assert.match(command, /^git clone http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}\/robin\/meadow\.git$/);
  await git(...command.split(" ").slice(1), "meadow");
  const meadow = await git("-C", "meadow", "rev-parse", "HEAD");
  // Git's own addresses end in .git, so a host cannot serve a name that does.
  const suffixed = await visitor("#/new");
  await suffixed.locator("[name=repo]").fill("robin/notes.git");
  await suffixed.locator("[name=author]").fill("Robin");
  await suffixed.locator("[name=readme]").fill("# Notes\n");
  await click(suffixed, "Create repository");
  await suffixed.waitForSelector(".file-list");
  await chooseHost(suffixed, host);
  await click(suffixed, "Share with peers");
  await suffixed.getByText(/cannot serve a name that ends in/).waitFor();
  assert.equal(await button(suffixed, "Publish to " + name).count(), 0);
  await suffixed.context().close();
  const [, , , publisher] = link.slice(link.indexOf("#")).split("/");
  const later = await visitor(link.slice(url.length));
  await fetchFrom(later, { publicKey: publisher }, meadow);
  await later.context().close();
  console.log("Passed a browser repository published to the host after its last tab closed");

  // Turning hosts off also stops a download that has already started.
  const invited = await visitor(invitePath(await readBranch(target)));
  await chooseHost(invited, host);
  let release;
  const held = new Promise((done) => (release = done));
  await invited.route(host + "/**/branch", async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await button(invited, "Get from " + name).click();
  await invited.getByText("Checking " + name + "…").waitFor();
  await chooseHost(invited, "off");
  const late = [];
  invited.on("request", (request) => late.push(request.url()));
  release();
  await button(invited, "Connect to peers").waitFor();
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(late, []);
  await invited.context().close();
  console.log("Passed turning hosts off during a download");

  // Existing peer invites reach the same host over WebRTC, without HTTPS.
  const peer = await client();
  await peer.goto(url + invitePath(await readBranch(target)));
  await click(peer, "Connect to peers");
  await peer.getByText(/Verified and saved/).waitFor({ timeout: 35000 });
  await peer.context().close();
  console.log("Passed the host as a WebRTC peer for an ordinary invite");
  processes.delete(child);
  child.kill();
}
