import { loopback } from "./loopback.js";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { invitePath } from "../src/git/transfer.ts";
import { createBackup, openBackup } from "../src/git/backup.ts";
import { signBranch } from "../src/git/identity.ts";
import { readSeed } from "../src/git/sync.ts";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { reviewTests } from "./test-reviews.js";
import { hostTests } from "./test-host.js";

let announcements = 0;
const { tracker, local } = await loopback(
  (origin) => !origin,
  () => announcements++,
);
// Start six isolated browser profiles, then remove the HTTP origin entirely.
// This exercises actual WebRTC and the production service worker together.

const server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" },
);
const errors = [];
let stopped = false;
const click = (page, text) => page.getByText(text, { exact: true }).first().click();
async function client(base = url) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const RTC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends RTC {
      constructor(config) {
        super({ ...config, iceServers: [] });
      }
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) errors.push(message.text());
  });
  page.setDefaultTimeout(15000);
  await context.route("**/*", (route) => {
    const target = route.request().url();
    if (target.startsWith("blob:")) return route.continue();
    if (!target.startsWith(base) || /\/mirrors?\//.test(target)) {
      errors.push(target);
      return route.abort();
    }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, (socket) => {
    const relay = new WebSocket(local);
    const queue = [];
    socket.onMessage((data) => {
      if (relay.readyState === 1) relay.send(data);
      else queue.push(data);
    });
    relay.onopen = () => queue.forEach((data) => relay.send(data));
    relay.onmessage = ({ data }) => socket.send(data);
    socket.onClose(() => relay.close());
  });
  await page.goto(base);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  return page;
}
async function hash(page) {
  return page.locator(".clone a[download][href]").evaluate(async (el) => {
    const bytes = await (await fetch(el.href)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  });
}
async function replicate(sender, receiver) {
  const digest = await hash(sender);
  await click(sender, "Share with peers");
  await click(sender, "Pair directly");
  const link = await sender.getByLabel("Peer invite", { exact: true }).inputValue();
  await receiver.goto(link);
  await click(receiver, "Create reply");
  const reply = await receiver.getByLabel("Pairing reply").inputValue();
  await sender.getByLabel("Pairing reply").fill(reply);
  await click(sender, "Connect");
  const status = await receiver.getByText(/Verified and saved/).innerText();
  console.log(status);
  await receiver.getByRole("link", { name: "Open repository", exact: true }).click();
  await receiver.waitForSelector(".file-list");
  await receiver.reload();
  await receiver.waitForSelector(".file-list");
  assert.deepEqual(await hash(receiver), digest);
  return status;
}

const dir = await mkdtemp(join(tmpdir(), "gitcommons-seeder-"));
const store = join(dir, "store");
const earlier = join(dir, "v1.gcseed");
const file = join(dir, "project.gcseed");
const files = url + "#/local/grove/files";
const processes = new Set();
async function daemon(args, path = store, env = {}) {
  const child = spawn(process.execPath, ["scripts/seed.js", "--store", path, ...args], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
  processes.add(child);
  child.on("exit", () => processes.delete(child));
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill(), 20000);
  try {
    for await (const line of lines) {
      if (line.startsWith("Invite: ")) return { child, link: line.slice(8) };
      if (line.startsWith("Patch inbox: ") && args.includes("--public-patches")) return { child };
      console.log(line);
    }
    throw new Error("Seeder did not provide an invite");
  } finally {
    clearTimeout(timeout);
  }
}
async function stop(child) {
  const exited = once(child, "exit");
  child.kill();
  await exited;
}
async function edit(page, text, fork) {
  await page.goto(files);
  await click(page, "README.md");
  await click(page, "Edit file");
  await page.getByLabel("File contents").fill(text);
  await click(page, "Preview changes");
  await click(page, fork ? "Commit to a fork" : "Commit to local branch");
  await page.locator("[name=author]").fill(fork ? "Carol" : "Alice");
  if (fork) await page.getByLabel("Fork name").fill("carol/grove");
  await click(page, fork ? "Save fork" : "Save local commit");
  await page.getByRole("button", { name: "Edit file" }).waitFor();
}
async function inspect(page, repo = "local/grove") {
  return page.evaluate(async (repo) => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("gitcommons.local");
      r.onsuccess = () => resolve(r.result);
    });
    const read = (store) =>
      new Promise((resolve) => {
        const r = db.transaction(store).objectStore(store).get(repo);
        r.onsuccess = () => resolve(r.result);
      });
    const key = await read("owners");
    const project = await read("projects");
    db.close();
    return { key: key?.extractable, origin: project?.replica };
  }, repo);
}
const password = randomBytes(24).toString("base64url");
const keyFile = join(dir, "original.gckey"),
  legacyFile = join(dir, "legacy.gckey");
async function backupKey(page, path) {
  await click(page, "Back up signing key");
  await page.getByLabel("Backup passphrase").fill(password);
  await page.getByLabel("Confirm passphrase").fill(password);
  if (path === legacyFile) await page.getByText(/non-exportable key/).waitFor();
  const download = page.waitForEvent("download");
  await click(page, "Download encrypted backup");
  const item = await download;
  assert.ok(item.suggestedFilename().endsWith(".gckey"));
  await item.saveAs(path);
  await page.getByRole("link", { name: "Open repository", exact: true }).click();
  await page.waitForSelector(".file-list");
}
async function recover(page, path, expected, base = url) {
  const before = await inspect(page, expected.repo);
  await page.goto(base);
  await page.locator(".directory-head").getByText("Restore signing key").click();
  await page.getByLabel("Signing backup").setInputFiles(path);
  await page.getByLabel("Backup passphrase").fill(password + "-incorrect");
  await click(page, "Review backup");
  await page
    .getByRole("alert")
    .filter({ hasText: /Incorrect passphrase/ })
    .waitFor();
  assert.deepEqual(await inspect(page, expected.repo), before);
  await page.getByLabel("Backup passphrase").fill(password);
  await click(page, "Review backup");
  const confirm = page.getByText("Restore on this device", { exact: true });
  await confirm.waitFor();
  assert.deepEqual(await inspect(page, expected.repo), before);
  if (before.origin) await page.getByText(/newer local revision/).waitFor();
  await confirm.click();
  await page.getByRole("link", { name: "Open repository", exact: true }).click();
  await page.reload();
  await page.waitForSelector(".file-list");
  const restored = await inspect(page, expected.repo);
  assert.equal(restored.origin.publisher, true);
  assert.equal(restored.key, false);
  assert.equal(restored.origin.signature, expected.signature);
  assert.equal(restored.origin.publicKey, expected.publicKey);
}
// Run this when the three public projects are included. Keep the HTTP cache
// enabled so a full download after byte ranges exercises real Chrome behavior.
async function translation() {
  const writer = await browser.newPage();
  const reviewer = await browser.newPage();
  try {
    await writer.goto(url);
    await writer.locator(".directory").waitFor();
    const path = "#/bitsocialnet/seedit/patches";
    if (!(await writer.locator('.repo-title a[href="#/bitsocialnet/seedit/files"]').count())) return;
    const contribute = writer.locator('.directory a[href="' + path + '"]');
    await contribute.click();
    await writer.getByLabel("Suggest a translation").selectOption("it");
    await writer.locator(".phrase-search button").first().click();
    const phrase = writer.getByLabel("Suggested wording");
    await phrase.fill((await phrase.inputValue()) + " (fixture)");
    await click(writer, "Preview changes");
    const link = await writer.getByLabel("Review link").inputValue();
    assert.ok(link.startsWith(url + path + "/share/"));
    await reviewer.goto(link);
    await reviewer.locator(".proposal .changes").waitFor();
    const saving = reviewer.waitForEvent("download");
    await click(reviewer, "Download patch");
    const patch = join(dir, "italian.patch");
    await (await saving).saveAs(patch);
    await reviewer.getByRole("button", { name: /^Save offline/ }).click();
    await reviewer.getByText("Verified offline copy").waitFor({ timeout: 180000 });
    await reviewer.waitForFunction(() => navigator.serviceWorker.controller);
    await reviewer.context().setOffline(true);
    await reviewer.reload();
    assert.match(await reviewer.locator(".proposal .changes").innerText(), /\(fixture\)/);
    const getting = reviewer.waitForEvent("download");
    await click(reviewer, "Download Git bundle");
    const checkout = join(dir, "seedit");
    await (await getting).saveAs(checkout + ".bundle");
    execFileSync("git", ["clone", "--quiet", "--template=", checkout + ".bundle", checkout]);
    execFileSync("git", ["-C", checkout, "apply", "--check", patch]);
    execFileSync("git", ["-C", checkout, "apply", patch]);
    assert.equal(
      execFileSync("git", ["-C", checkout, "diff", "--numstat"], { encoding: "utf8" }).trim(),
      "1\t1\tpublic/translations/it/default.json",
    );
    console.log("Passed Seedit translation, offline review and one-line Git patch");

    await reviewer.goto(url + "#/bitsocialnet/seedit/readme");
    await reviewer.waitForFunction(() => {
      const logo = document.querySelector('.readme img[alt="Seedit"]');
      return logo?.naturalWidth && logo.src.startsWith("data:image/svg+xml");
    });
    const large = [];
    writer.on("request", (request) => {
      const bytes = request.headers().range?.match(/bytes=(\d+)-(\d+)/);
      if (bytes && Number(bytes[2]) - Number(bytes[1]) > 1048576) large.push(request.url());
    });
    await writer.goto(url + "#/bitsocialnet/seedit/files/HEAD/android/icons/icon.png");
    await writer.getByText("Download this file to view its contents.").waitFor();
    assert.equal(large.length, 0);
    const icon = writer.waitForEvent("download");
    await writer.locator(".blob-meta").getByText("Download", { exact: true }).click();
    const pathToIcon = await (await icon).path();
    assert.deepEqual(await readFile(pathToIcon), await readFile(join(checkout, "android/icons/icon.png")));
    await writer.goto(url + "#/bitsocialnet/5chan/files");
    const feedback = writer.locator(".feedback");
    const request = await feedback.getByText(/Pasting Images/).getAttribute("href");
    assert.match(request, /\/discussions\/5chan-feedback\.bso\/Qm/);
    await feedback.getByText("View fix").click();
    await writer.locator(".commit-view .changes").first().waitFor();
    assert.equal(await writer.locator(".commit-view details").count(), 6);
    const fix = writer.url();
    await feedback.getByText("Release v0.10.4").click();
    await writer.waitForURL(/\/commit\/40ebfceb/);
    await writer.getByRole("heading", { name: "chore(release): v0.10.4" }).waitFor();
    assert.equal(await feedback.getByText(/Pasting Images/).getAttribute("href"), request);
    await feedback.getByText("View fix").click();
    await writer.waitForURL(fix);
    await writer.getByRole("link", { name: "Browse files at 697956cd" }).waitFor();
    console.log("Passed two-way 5chan request, fix and release links");

    // An old README shows the logo and links of its own commit, not today's.
    const then = "4fb9644841511888f1723019fc978896da3d5fd0";
    await writer.goto(url + "#/bitsocialnet/5chan/files/" + then + "/README.md");
    const logo = writer.locator('.readme img[data-file="docs/assets/readme-logo.png"]').first();
    await writer.waitForFunction((img) => img.naturalWidth > 0, await logo.elementHandle());
    const shown = await logo.evaluate(async (img) =>
      Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())),
    );
    assert.equal(
      execFileSync("git", ["hash-object", "--stdin"], {
        input: Buffer.from(shown),
        encoding: "utf8",
      }).trim(),
      "e24056705dd926f3e5a3e3af5c127fb1efe966cf",
    );
    const own = await writer
      .locator(".readme a[href^='#/']")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    assert.ok(own.length && own.every((href) => href.includes(then)));
    console.log("Passed an old README with the images and links of its own commit");
  } finally {
    await writer.context().close();
    await reviewer.context().close();
  }
}

async function publicProjects() {
  const [source, reader] = await Promise.all([client(), client()]);
  const repo = "bitsocialnet/gitcommons";
  const project = url + "#/" + repo + "/files";
  const transfers = [];
  source.on("response", (response) => {
    if (response.url().endsWith("branch.bundle")) transfers.push(response.status());
  });
  // Explore asks the public Radicle seeds for their list. Nothing else may leave the site.
  await source.getByRole("link", { name: "Explore projects" }).click();
  while (errors.length < 2) await source.waitForEvent("requestfailed");
  assert.deepEqual(errors.splice(0), [
    "https://seed.radicle.at/api/v1/repos?show=pinned",
    "https://oak.radicle.garden/api/v1/repos?show=pinned",
  ]);
  await source.locator(".rad-repos a").filter({ hasText: repo }).click();
  await source.waitForSelector(".file-list");
  await source.locator(".rad-readme article").waitFor();
  // The README arrives as a small range, never as the whole bundle.
  assert.ok(transfers.every((status) => status === 206));
  // Stars and their activity need no account and no server.
  await source.getByRole("button", { name: "Star " + repo }).click();
  await source.getByRole("link", { name: "Starred" }).click();
  await source.locator(".feed li").first().waitFor();
  await source.locator(".starred-list a").click();
  await source.getByRole("button", { name: "Unstar " + repo }).click();
  // Press T to jump to a file by name.
  await source.waitForSelector(".file-list");
  await source.keyboard.press("t");
  await source.keyboard.type("settings.tsx");
  await source.locator(".find-results a").first().waitFor();
  await source.keyboard.press("Enter");
  await source.locator(".blob-source .hljs-keyword").first().waitFor();
  await source.locator(".file-path a").first().click();
  await source.waitForSelector(".file-list");
  await click(source, "README.md");
  await source.waitForSelector(".edit-start");
  await click(source, "Code");
  await source.waitForSelector(".blob-source");
  assert.ok(transfers.length && transfers.every((status) => status === 206));
  await source.getByRole("button", { name: /^Save offline/ }).click();
  await source.getByText("Verified offline copy").waitFor();
  assert.equal((await inspect(source, repo)).origin, undefined);
  const digest = await hash(source);
  await click(source, "Share this snapshot");
  const seederFile = join(dir, "public.gcseed");
  const gettingSeed = source.waitForEvent("download");
  await click(source, "Download seeder file");
  await (await gettingSeed).saveAs(seederFile);
  await click(source, "Start seeding");
  await source.getByText("Stop seeding").waitFor();
  await source.reload();
  await source.getByText("Stop seeding").waitFor();

  // No HTTP Git access for the recipient, even to a single pack record.
  const forbidden = [];
  await reader.context().route("**/projects/**", (route) => {
    forbidden.push(route.request().url());
    return route.abort();
  });
  await reader.goto(project);
  await reader.locator(".public-bar summary").click();
  await reader.getByRole("button", { name: /Connect to peers/ }).click();
  await reader.getByText("Verified offline copy").waitFor({ timeout: 35000 });
  // Opening the page asked the site for the README. The peer copy then supplies it.
  await reader.locator(".rad-readme article").waitFor();
  assert.ok(forbidden.every((request) => request.endsWith("/tip.json")));
  forbidden.length = 0;
  // The recipient disconnects before verifying the bytes.
  await source.getByText(/Seeding · \d+ connected · [1-9].* served/).waitFor();
  await click(source, "Stop seeding");
  // The author can send a small edit as a URL fragment without a server or an account.
  await click(source, "Patches");
  await click(source, "Improve the README");
  const editor = source.getByLabel("File contents");
  const before = await editor.inputValue();
  const after = before + "\nBrowser review fixture.\n";
  await editor.fill(after);
  await click(source, "Preview changes");
  const link = await source.getByLabel("Review link").inputValue();
  assert.ok(link.startsWith(url + "#/" + repo + "/patches/share/"));
  await source.context().close();
  await reader.context().setOffline(true);
  await reader.reload();
  await reader.waitForSelector(".file-list");
  assert.deepEqual(await hash(reader), digest);
  await click(reader, "README.md");
  await reader.waitForSelector(".edit-start");
  await click(reader, "History");
  await reader.waitForSelector(".history-list li");
  await reader.locator(".history-list li strong").first().click();
  await reader.waitForSelector(".commit-view details[open]");
  await reader.waitForSelector(".commit-view .changes");
  assert.equal(await reader.locator(".commit-view [role=alert]").count(), 0);
  assert.deepEqual(forbidden, []);

  const download = reader.waitForEvent("download");
  await click(reader, "Download Git bundle");
  const file = join(dir, "gitcommons.bundle");
  await (await download).saveAs(file);
  const clone = join(dir, "checkout");
  execFileSync("git", ["clone", "--quiet", "--template=", file, clone]);
  execFileSync("git", ["-C", clone, "fsck", "--full"]);
  const head = execFileSync("git", ["-C", clone, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(await reader.locator(".snapshot-summary code").getAttribute("title"), head);
  await reader.goto(link);
  await reader.getByText(/Shared proposal/).waitFor();
  await click(reader, "Save for review");
  await click(reader, "Patches");
  await reader.reload();
  await reader.locator(".topics a").filter({ hasText: "Update README.md" }).click();
  assert.equal(await reader.getByLabel("Review link").inputValue(), link);
  const patch = join(dir, "readme.patch");
  const saving = reader.waitForEvent("download");
  await click(reader, "Download patch");
  await (await saving).saveAs(patch);
  execFileSync("git", ["-C", clone, "apply", "--check", patch]);
  execFileSync("git", ["-C", clone, "apply", patch]);
  assert.equal(await readFile(join(clone, "README.md"), "utf8"), after);

  await click(reader, "Commit to a fork");
  await reader.getByLabel("Author name").fill("Reviewer");
  await reader.getByLabel("Fork name").fill("reader/accepted");
  await click(reader, "Save fork");
  await click(reader, "Code");
  assert.equal(await reader.locator(".blob-source").textContent(), after);
  const fork = join(dir, "accepted");
  const forkDownload = reader.waitForEvent("download");
  await click(reader, "Download Git bundle");
  await (await forkDownload).saveAs(fork + ".bundle");
  execFileSync("git", ["clone", "--quiet", "--template=", fork + ".bundle", fork]);
  execFileSync("git", ["-C", fork, "fsck", "--full"]);
  assert.equal(execFileSync("git", ["-C", fork, "rev-parse", "HEAD^"], { encoding: "utf8" }).trim(), head);
  assert.equal(await readFile(join(fork, "README.md"), "utf8"), after);
  await reader.goto(project);
  await click(reader, "README.md");
  await click(reader, "Code");
  assert.equal(await reader.locator(".blob-source").textContent(), before);
  assert.deepEqual(await hash(reader), digest);
  assert.deepEqual(forbidden, []);
  await reader.context().close();

  // Both browsers are gone. A third visitor has only the app and its
  // directory metadata. No Git data may come from the HTTP server.
  const hosted = await daemon([seederFile, "--tracker", local], join(dir, "public-seed"));
  const third = await client();
  await third.context().route("**/projects/**", (route) => {
    forbidden.push(route.request().url());
    return route.abort();
  });
  await third.goto(project);
  await third.locator(".public-bar summary").click();
  await third.getByRole("button", { name: /Connect to peers/ }).click();
  await third.getByText("Verified offline copy").waitFor({ timeout: 35000 });
  await stop(hosted.child);
  assert.deepEqual(await hash(third), digest);
  assert.ok(forbidden.every((request) => request.endsWith("/tip.json")));
  await third.context().close();
  console.log("Passed public branch recovery from a standalone seeder after both browsers closed");
  console.log("Passed public project, Range reads, WebRTC without HTTP Git, offline review, git apply and fork fsck", head);
}
// A lost connection, a second tab and a project that moves on must not cost anyone their work.
async function interruptions() {
  const page = await client();
  const context = page.context();
  // The account form and the discussion tools look for public services. None is needed here.
  await context.route("**/*", (route) =>
    route.request().url().startsWith(url) ? route.fallback() : route.abort(),
  );
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const logIn = page.getByRole("button", { name: "Log in" });
  // A plain build has only GitCommons, which takes no patches through discussions.
  await page.locator(".directory").waitFor();
  const discussed = await page.locator('.repo-title a[href="#/bitsocialnet/5chan/files"]').count();
  const project = discussed ? "5chan" : "gitcommons";
  await page.goto(url + "#/bitsocialnet/" + project + "/edit/README.md");
  const editor = page.getByLabel("File contents");
  await editor.fill("# Written before the connection dropped\n");
  await context.setOffline(true);
  await logIn.click();
  await page
    .getByRole("dialog")
    .getByText(/The account form could not load/)
    .waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await focused(), "Log in");
  await click(page, "Preview changes");
  await click(page, "Download or share manually");
  await page.getByRole("link", { name: "Download patch" }).waitFor();
  const posting = page.getByText(/The form for posting this patch could not load/);
  if (discussed) await posting.waitFor();
  await context.setOffline(false);
  if (discussed) await posting.getByRole("button", { name: "Try again" }).click();
  await posting.waitFor({ state: "detached" });
  await logIn.click();
  await page.locator("dialog.sign-in[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog.sign-in").waitFor({ state: "detached" });
  assert.equal(await focused(), "Log in");

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Radicle seed").fill("https://Seed.Example.org/");
  await page.getByLabel(/Ask the public seeds/).uncheck();
  await page.getByRole("button", { name: "Save services" }).click();
  await page.getByText(/^Saved\./).waitFor();
  assert.equal(await page.getByLabel("Radicle seed").inputValue(), "seed.example.org");
  assert.equal(await page.getByLabel(/Ask the public seeds/).isChecked(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Save services");
  await page.getByRole("button", { name: "Use defaults" }).click();
  assert.equal(await page.getByLabel("Radicle seed").inputValue(), "");
  await page.keyboard.press("Escape");

  await page.goto(url + "#/import/acme/issues");
  await page
    .getByText(/github\.com\/acme\/issues\.git/)
    .first()
    .waitFor();
  await page.goto(url + "#/new");
  await page.locator("[name=repo]").fill("receive/app");
  await page.locator("[name=author]").fill("Alice");
  await page.locator("[name=readme]").fill("First version");
  await click(page, "Create repository");
  await page.waitForSelector(".file-list");
  await page.goto(url + "#/receive/app/edit/README.md");
  await editor.fill("My unfinished draft");
  const other = await context.newPage();
  await other.goto(url + "#/receive/app/edit/README.md");
  // The other tab opens the same draft, so it starts over from the published text.
  await other.getByLabel("File contents").fill("Second version");
  await editor.fill("My unfinished draft, continued");
  await click(other, "Preview changes");
  await click(other, "Commit to local branch");
  await other.locator("[name=author]").fill("Alice");
  await click(other, "Save local commit");
  await other.getByText(/unfinished draft of this file/).waitFor();
  await page.getByText(/Your draft started from commit/).waitFor();
  assert.equal(await editor.inputValue(), "My unfinished draft, continued");
  await page.reload();
  await page.getByText(/Your draft started from commit/).waitFor();
  assert.equal(await editor.inputValue(), "My unfinished draft, continued");
  await page.getByRole("button", { name: "Use the version on this page" }).click();
  assert.equal(await editor.inputValue(), "Second version");
  await page.getByRole("button", { name: "Continue it" }).click();
  assert.equal(await editor.inputValue(), "My unfinished draft, continued");
  await context.close();
  console.log("Passed lost connection, kept drafts, focus and service choices");
}
async function suite() {
  await Promise.all([publicProjects(), interruptions()]);
  await translation();
  announcements = 0;
  const [a, b, c, d, e, f] = await Promise.all(Array.from({ length: 6 }, () => client()));
  await server.close();
  stopped = true;
  await a.reload();
  await a.locator(".intro a[href='#/new']").click();
  await a.locator("[name=repo]").fill("local/grove");
  await a.locator("[name=author]").fill("Alice");
  // Anyone can write a README, and signing keys live on this page. The policy check above reports
  // any script that gets this far.
  const hostile = [
    "<img src=x onerror=run()>",
    "<svg onload=run()><style>*{display:none}</style></svg>",
    "<form><math><mtext></form><form><mglyph><style></math><img src onerror=run()>",
    "<iframe srcdoc='<script>run()</script>'></iframe>",
    "<script>run()</script>",
    "[link](javascript:run())",
  ].join("\n\n");
  await a
    .locator("[name=readme]")
    .fill("# Offline Git\n\n" + hostile + "\n\n" + randomBytes(32000).toString("hex"));
  await click(a, "Create repository");
  await a.waitForSelector(".file-list");
  const page = a.locator(".rad-readme article");
  await page.getByRole("heading", { name: "Offline Git" }).waitFor();
  assert.equal(
    await page
      .locator("script, style, svg, iframe, form, [onerror], [onload], [href^=java]")
      .count(),
    0,
  );
  const first = await inspect(a);
  assert.equal(first.key, false);
  assert.equal(first.origin.seq, 1);
  await backupKey(a, keyFile);
  await replicate(a, b);

  assert.equal((await inspect(b)).key, undefined);
  await click(b, "Share with peers");
  await click(b, "Seed with the browser closed");
  const initial = b.waitForEvent("download");
  await click(b, "Download seeder file");
  await (await initial).saveAs(earlier);
  await b.goto(files);
  await replicate(b, c);
  await a.reload();
  await edit(a, "# Changed on A\n");
  const latest = await inspect(a);
  assert.equal(latest.origin.publicKey, first.origin.publicKey);
  assert.equal(latest.origin.seq, 2);
  // Simulate the previous release in this disposable profile. A v2 database
  // has a non-exportable owner key and no wrapped copy.
  await a.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("gitcommons.local");
      r.onsuccess = () => resolve(r.result);
    });
    const tx = db.transaction("vaults", "readwrite");
    tx.objectStore("vaults").delete("local/grove");
    await new Promise((resolve) => {
      tx.oncomplete = resolve;
    });
    db.close();
  });
  await backupKey(a, legacyFile);
  const digest = await hash(a);
  assert.match(await replicate(a, b), /Received \d+ B · Reused [\d.]+ KiB/);
  await a.context().close();
  assert.match(await replicate(b, c), /Received \d+ B · Reused [\d.]+ KiB/);
  await click(c, "History");
  await c.waitForSelector(".history-list li");
  assert.equal(await c.locator(".history-list li").count(), 2);
  await edit(c, "# Fork on C\n", true);
  const fork = await inspect(c, "carol/grove");
  assert.equal(fork.key, false);
  assert.notEqual(fork.origin.publicKey, first.origin.publicKey);
  assert.equal((await inspect(c)).origin.signature, latest.origin.signature);
  await c.context().close();
  await click(b, "Stop seeding");
  await click(b, "Seed with the browser closed");
  const downloaded = b.waitForEvent("download");
  await click(b, "Download seeder file");
  await (await downloaded).saveAs(file);
  await b.context().close();
  const saved = await readSeed(new Blob([await readFile(file)]));
  assert.equal(saved.origin.signature, latest.origin.signature);
  await stop((await daemon([file, "--direct"])).child);
  await rm(file);
  const { child, link } = await daemon(["--direct"]);
  await d.goto(url + link);
  await click(d, "Create reply");
  child.stdin.write((await d.getByLabel("Pairing reply").inputValue()) + "\n");
  try {
    await d.getByRole("link", { name: "Open repository", exact: true }).click();
  } catch (e) {
    console.log(await d.locator("body").innerText());
    throw e;
  }
  assert.deepEqual(await hash(d), digest);
  await stop(child);
  assert.equal(announcements, 0);
  for (const [invite, reason] of [
    [{ ...first.origin, offer: "obsolete" }, /older signed revision/],
    [{ ...latest.origin, size: latest.origin.size + 1 }, /Invalid repository signature/],
  ]) {
    await d.goto(url + invitePath(invite));
    await d.getByRole("alert").filter({ hasText: reason }).waitFor();
    assert.equal((await inspect(d)).origin.signature, latest.origin.signature);
    assert.equal(await d.getByText("Connect to peers", { exact: true }).count(), 0);
  }
  await d.goto(files);
  const autoStore = join(dir, "follow");
  const follower = await daemon([earlier, "--tracker", local], autoStore);
  await click(d, "Share with peers");
  await click(d, "Keep seeding & syncing");
  await click(d, "local/grove");
  await d.reload();
  await click(d, "Share with peers");
  await d.getByText("Stop automatic seeding").waitFor();
  let updated;
  for (let i = 0; i < 70; i++) {
    updated = await readSeed(new Blob([await readFile(join(autoStore, "repository.gcseed"))]));
    if (updated.origin.seq === 2) break;
    await delay(250);
  }
  console.log(
    "Rendezvous messages",
    announcements,
    " · ",
    await d.locator(".peer-page [role=status]").innerText(),
    errors,
  );
  assert.equal(updated.origin.signature, latest.origin.signature);
  const secondTab = await d.context().newPage();
  await secondTab.goto(url + "#/seed/local/grove");
  await secondTab.getByText("Stop automatic seeding").waitFor();
  await click(secondTab, "Stop automatic seeding");
  await d.getByText("Keep seeding & syncing").waitFor();
  await d.context().close();
  await e.goto(url + follower.link);
  await click(e, "Connect to peers");
  await e.getByRole("link", { name: "Open repository", exact: true }).click();
  assert.deepEqual(await hash(e), digest);
  await stop(follower.child);
  const restarted = await daemon(["--direct"], autoStore);
  assert.equal(restarted.link.startsWith(invitePath(latest.origin) + "/"), true);
  await stop(restarted.child);
  console.log(
    "Passed browser resume, automatic seeder catch-up and discovery from the original invite.",
  );
  const count = announcements;
  await recover(f, keyFile, first.origin);
  assert.equal(announcements, count);
  await replicate(e, f);
  await edit(f, "# Published from original backup\n");
  const restored = await inspect(f);
  assert.equal(restored.origin.seq, 3);
  assert.equal(restored.origin.publicKey, first.origin.publicKey);
  assert.equal(restored.origin.certificate, undefined);
  await replicate(f, e);
  assert.equal((await inspect(e)).key, undefined);
  // An independent signer can reuse the repository name and entire Git
  // history. That is not enough to acquire a follower's publishing access.
  const original = await openBackup(new Blob([await readFile(keyFile)]), password);
  const { repo, branch, head, digest: hashValue, size } = original.origin;
  const other = await signBranch({ repo, branch, head, digest: hashValue, size });
  const wrong = await createBackup(
    { origin: other.origin, bundle: original.bundle },
    other.privateKey,
    other.vault,
    password,
  );
  await e.goto(url + "#/recover");
  await e
    .getByLabel("Signing backup")
    .setInputFiles({
      name: "another.gckey",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(await wrong.arrayBuffer()),
    });
  await e.getByLabel("Backup passphrase").fill(password);
  await click(e, "Review backup");
  await e
    .getByRole("alert")
    .filter({ hasText: /identity mismatch/ })
    .waitFor();
  assert.equal((await inspect(e)).key, undefined);
  assert.equal((await inspect(e)).origin.signature, restored.origin.signature);
  await recover(e, legacyFile, restored.origin);
  await edit(e, "# Published from legacy signing recovery\n");
  const recovered = await inspect(e);
  assert.equal(recovered.origin.seq, 4);
  assert.equal(recovered.origin.publicKey, first.origin.publicKey);
  assert.ok(recovered.origin.certificate);
  await replicate(e, f);
  assert.equal((await inspect(f)).origin.signature, recovered.origin.signature);
  assert.equal(announcements, count);
  console.log(
    "Passed offline key recovery, live signing after reload, and older backup on newer history.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Signed A → B → C, incremental update, fork, independent seeder restart → D passed with HTTP offline.",
  );
}
try {
  // The review half and the rest are independent, so they can run side by side in two processes.
  const has = (flag) => process.argv.includes(flag);
  const hostOnly = has("--host-only");
  if (!hostOnly && !has("--skip-reviews"))
    await reviewTests({
      client, click, url, replicate, dir, daemon, stop, inspect, local, backupKey, recover, browser,
    });
  assert.deepEqual(errors, []);
  if (!has("--reviews-only")) {
    await hostTests({ browser, client, click, url, dir, local, processes, errors });
    assert.deepEqual(errors, []);
    if (!hostOnly) await suite();
  }
} finally {
  for (const child of processes) child.kill();
  if (!stopped) await server.close();
  await browser.close();
  tracker.close();
  await rm(dir, { recursive: true, force: true });
}
