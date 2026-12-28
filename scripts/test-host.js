// A command-line push, then new browser profiles that read it from the host.
// No publisher page is open while they do. Runs as part of test-browser.js.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { cloneUrl, hostRoute, readBranch } from "../src/git/host.ts";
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
  await fetchFrom(reader, target, first);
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
