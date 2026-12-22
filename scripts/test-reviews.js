import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { build, preview } from "vite";
import { offline } from "./offline.js";
import { demo } from "./demo-reviews.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const findPatch = (page, title) => page.locator(".patch-list a").filter({ hasText: title });
const received = (page, text) =>
  page.locator(".inbox-reply").filter({ hasText: text }).waitFor({ timeout: 30000 });
async function layout(page, name) {
  const size = page.viewportSize();
  const capture = process.env.GITCOMMONS_REVIEW_SCREENSHOTS;
  for (const width of [1280, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert.equal(overflow, 0, name + " at " + width);
    if (capture && width !== 320) {
      await page.screenshot({ path: join(capture, name + "-" + width + ".png"), fullPage: true });
    }
  }
  await page.setViewportSize(size);
}
async function compose(page, title, content) {
  await page.getByText("Improve the README", { exact: true }).click();
  await button(page, "Edit file").click();
  const file = page.getByLabel("File contents");
  await file.fill(content ?? (await file.inputValue()) + "\nA review from a second browser.\n");
  await page.getByLabel("Patch title").fill(title);
  await button(page, "Preview changes").click();
  await page.getByLabel("Display name").fill("Robin");
  await button(page, "Submit patch").click();
  await page.locator(".patch-detail").waitFor();
}
async function exportCommit(page, dir, name) {
  const checkout = join(dir, name);
  const download = page.waitForEvent("download");
  await page.locator(".clone a[download][href]").click();
  await (await download).saveAs(checkout + ".bundle");
  execFileSync("git", ["clone", "--quiet", "--template=", checkout + ".bundle", checkout]);
  const git = (...args) =>
    execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
  git("fsck", "--strict");
  return { git, readme: await readFile(join(checkout, "README.md"), "utf8") };
}
async function startReview(page) {
  await button(page, "Accept patch").click();
  await page.getByLabel("Committer name").fill("Alice");
}
async function confirmReview(page) {
  await startReview(page);
  await button(page, "Accept and commit").click();
  await received(page, "Accepted");
}

export async function reviewTests(ctx) {
  const { client, click, url, replicate, dir, inspect } = ctx;
  await twoTabs(ctx.browser);
  const [owner, writer] = await Promise.all([client(), client()]);
  const patches = url + "#/local/grove/patches";
  await owner.locator(".intro a[href='#/new']").click();
  await owner.locator("[name=repo]").fill("local/grove");
  await owner.locator("[name=author]").fill("Alice");
  await owner.locator("[name=readme]").fill("# Grove\n\nA shared field guide.\n");
  await click(owner, "Create repository");
  await owner.waitForSelector(".file-list");
  const initial = await inspect(owner);
  // Only pair the Git branch once. Neither profile sees the other's patch URL.
  await replicate(owner, writer);
  await owner.goto(patches);
  await click(writer, "Patches");
  try {
    const first = "Clarify the guide";
    await compose(writer, first, "# Grove\n\nAn illustrated guide.\n");
    await writer.getByText("Queued on this device.", { exact: true }).waitFor();
    assert.equal(await button(writer, "Accept patch").count(), 0);
    await writer.reload();
    await writer.getByText("Queued on this device.", { exact: true }).waitFor();
    const second = await writer.context().newPage();
    await second.goto(patches);
    await second.getByText("Syncing in another tab").waitFor();
    await findPatch(second, first).filter({ hasText: "Queued on this device" }).waitFor();
    await second.close();
    await button(owner, "Connect inbox").click();
    await findPatch(owner, first).click({ timeout: 30000 });
    await writer.getByText("A peer has a copy.", { exact: true }).waitFor();
    assert.match(await owner.locator(".changes").innerText(), /\+An illustrated guide\./);
    assert.ok(await button(owner, "Request changes").isDisabled());
    await writer.goto(url);
    await owner.getByLabel("Review note").fill("Please mention trees.");
    await button(owner, "Request changes").click();
    await writer.getByRole("link", { name: "Patch inbox, 1 unread" }).waitFor();
    await writer.reload();
    await writer.getByRole("link", { name: "Patch inbox, 1 unread" }).click();
    await writer.getByRole("button", { name: /Unread 1/ }).click();
    await layout(writer, "activity");
    await findPatch(writer, first).click();
    await received(writer, "Please mention trees.");
    await writer.getByRole("link", { name: "Patch inbox", exact: true }).waitFor();
    assert.equal((await inspect(owner)).origin.signature, initial.origin.signature);
    await button(writer, "Revise patch").click();
    assert.match(await writer.getByLabel("File contents").inputValue(), /An illustrated guide/);
    const revised = "# Grove\n\nAn illustrated guide to trees.\n";
    await writer.getByLabel("File contents").fill(revised);
    await button(writer, "Preview changes").click();
    await button(writer, "Submit revision").click();
    await click(owner, "View newer revision →");
    await writer.getByRole("link", { name: "Previous revision", exact: true }).waitFor();
    await button(owner, "Since previous revision").click();
    assert.match(await owner.locator(".changes pre").innerText(), /-An illustrated guide\./);
    await button(owner, "Full patch").click();
    assert.match(await owner.locator(".changes pre").innerText(), /-A shared field guide\./);
    const id = writer.url().split("/").at(-1);
    const ownerAccepted = owner.url();
    const writerAccepted = writer.url();
    await owner.getByLabel("Review note").fill("Ready for the guide.");
    await layout(owner, "review");
    // Hold one browser worker at its input while the second reviewer commits.
    // Releasing the older worker must not create a second commit or receipt.
    const other = await owner.context().newPage();
    await other.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (data, ...rest) {
        if (!data?.review) return post.call(this, data, ...rest);
        this.addEventListener("message", ({ data }) => {
          if (data.error) window.reviewError = data.error;
        });
        window.releaseReview = () => post.call(this, data, ...rest);
      };
    });
    await other.goto(patches);
    await findPatch(other, first).click();
    await startReview(other);
    await button(other, "Accept and commit").click();
    await other.waitForFunction(() => typeof window.releaseReview === "function");
    await confirmReview(owner);
    await other.evaluate(() => window.releaseReview());
    await other.waitForFunction(() => window.reviewError?.includes("branch changed"));
    await received(other, "Ready for the guide.");
    await other.close();
    await received(writer, "Ready for the guide.");
    await writer.reload();
    await received(writer, "Accepted");
    await layout(writer, "accepted");
    const saved = (await inspect(owner)).origin;
    assert.equal(saved.seq, initial.origin.seq + 1);
    assert.deepEqual(await localRecords(owner), ["accept", "changes", "patch", "patch"]);
    await owner
      .getByText(/View commit /)
      .first()
      .click();
    await owner.waitForURL("**/commit/" + saved.head);
    const { git, readme } = await exportCommit(owner, dir, "merged");
    assert.equal(git("rev-parse", "HEAD"), saved.head);
    assert.equal(git("rev-parse", "HEAD~1"), initial.origin.head);
    assert.equal(git("log", "-1", "--format=%an/%cn"), "Robin/Alice");
    assert.ok(git("log", "-1", "--format=%B").endsWith("GitCommons-Patch: " + id));
    assert.equal(readme, revised);
    console.log(
      "Passed queued submission → live review → request → signed revision → acceptance → clone and fsck",
      saved.head,
    );
    // The writer is still following the earlier Git revision. A second proposal
    // on the edited file must be visible but cannot silently change the branch.
    await writer.goto(patches);
    await compose(writer, "Edit an older base", "# Grove\n\nAnother suggestion.\n");
    await owner.goto(patches);
    await findPatch(owner, "Edit an older base").click({ timeout: 30000 });
    await owner.getByText(/permissions have changed/).waitFor();
    assert.ok(await button(owner, "Accept patch").isDisabled());
    assert.equal((await inspect(owner)).origin.signature, saved.signature);
    await button(owner, "Disconnect").click();
    await button(owner, "Connect inbox").waitFor();
    await owner.reload();
    await owner.locator(".patch-detail").waitFor();
    assert.ok(await button(owner, "Connect inbox").isEnabled());
    console.log("Passed stale file guard and offline review after disconnect");
    await owner.goto(ownerAccepted);
    await writer.goto(writerAccepted);
    await button(owner, "Seed updated branch").click();
    await button(writer, "Sync and seed branch").click();
    await writer
      .locator(".inbox-reply a")
      .filter({ hasText: saved.head.slice(0, 8) })
      .waitFor({ timeout: 30000 });
    assert.equal((await inspect(writer)).origin.signature, saved.signature);
    await button(owner, "Stop branch sync").click();
    await button(writer, "Stop branch sync").click();
    await button(owner, "Seed updated branch").waitFor();
    await button(writer, "Seed updated branch").waitFor();
    await writer.getByText(/This commit is on your device/).waitFor();
    console.log("Passed accepted branch delivery without a new invite");
    await interruptedReview(ctx, owner, writer, saved);
  } catch (error) {
    console.log("Maintainer:", (await owner.locator("body").innerText()).slice(0, 1500));
    console.log("Contributor:", (await writer.locator("body").innerText()).slice(0, 1500));
    throw error;
  } finally {
    await owner.context().close();
    await writer.context().close();
  }
  await publicReviews(ctx, "gitcommons");
  const catalog = JSON.parse(await readFile(".public-projects/catalog.json", "utf8"));
  if (catalog["bitsocialnet/seedit"]) await publicReviews(ctx, "seedit");
}

// Exercise the same local launcher used by someone trying both roles. This
// runs without the request interception used by the other browser fixtures.
async function twoTabs(browser) {
  const { owner, tracker, close } = await demo();
  const context = await browser.newContext();
  context.setDefaultTimeout(20000);
  const sockets = new Set();
  const issues = [];
  context.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("http") && !url.startsWith("http://127.0.0.1:")) issues.push(url);
  });
  context.on("page", (page) => {
    page.on("websocket", (socket) => sockets.add(socket.url()));
    page.on("pageerror", (e) => issues.push(e.message));
    page.on("console", (entry) => {
      if (entry.type() === "error") issues.push(entry.text());
    });
  });
  try {
    const maintainer = await context.newPage();
    await maintainer.goto(owner);
    await button(maintainer, "Disconnect").waitFor();
    const [writer] = await Promise.all([
      context.waitForEvent("page"),
      maintainer.getByRole("link", { name: /Open contributor tab/ }).click(),
    ]);
    await button(writer, "Edit file").click();
    const field = writer.getByLabel("File contents");
    await field.fill((await field.inputValue()).replace("field guide", "community field guide"));
    await writer.getByLabel("Patch title").fill("Describe the guide");
    await button(writer, "Preview changes").click();
    await button(writer, "Submit patch").click();
    await writer.locator(".patch-detail").waitFor();
    await maintainer.bringToFront();
    const proposal = findPatch(maintainer, "Describe the guide");
    await proposal.waitFor({ timeout: 35000 });
    await proposal.click();
    await confirmReview(maintainer);
    await writer.bringToFront();
    await received(writer, "Accepted");
    await writer.reload();
    await received(writer, "Accepted");
    assert.deepEqual([...sockets], [tracker]);
    assert.deepEqual(issues, []);
    console.log("Passed two-tab demo on the isolated local tracker");
  } finally {
    await context.close();
    await close();
  }
}

async function interruptedReview(
  { url, dir, click, inspect, daemon, local, stop },
  owner,
  writer,
  head,
) {
  const name = "Add a note on oaks";
  const path = url + "#/local/grove/patches";
  await click(owner, "Share with peers");
  await click(owner, "Seed with the browser closed");
  const download = owner.waitForEvent("download");
  await click(owner, "Download seeder file");
  const seed = join(dir, "reviews.gcseed");
  await (await download).saveAs(seed);
  const args = ["--patches", "--tracker", local];
  const storage = join(dir, "native-inbox");
  const first = await daemon([seed, ...args], storage);
  await writer.goto(path);
  await compose(writer, name, "# Grove\n\nOaks are trees.\n");
  await writer.getByText("A peer has a copy.", { exact: true }).waitFor({ timeout: 30000 });
  await writer.goto("about:blank");
  await stop(first.child);

  const second = await daemon(args, storage);
  // Stop only disposable test workers, first before input, then right after
  // the real transaction completes but before React learns it succeeded.
  await owner.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.review) {
        const cut = sessionStorage.getItem("interrupt");
        if (cut === "before") {
          window.interrupted = cut;
          return this.terminate();
        }
        if (cut === "after")
          this.addEventListener(
            "message",
            (event) => {
              if (event.data.project) {
                event.stopImmediatePropagation();
                this.terminate();
                window.interrupted = cut;
              }
            },
            true,
          );
      }
      return send.call(this, data, ...rest);
    };
  });
  await owner.goto(path);
  await owner.reload();
  await button(owner, "Connect inbox").click();
  await findPatch(owner, name).click({ timeout: 30000 });
  for (const cut of ["before", "after"]) {
    await owner.evaluate((cut) => sessionStorage.setItem("interrupt", cut), cut);
    await startReview(owner);
    await button(owner, "Accept and commit").click();
    await owner.waitForFunction((cut) => window.interrupted === cut, cut);
    await owner.reload();
    await owner.locator(".patch-detail").waitFor();
    const committed = cut === "after";
    assert.equal((await inspect(owner)).origin.seq, head.seq + Number(committed));
    assert.equal(
      (await localRecords(owner)).filter((k) => k === "accept").length,
      1 + Number(committed),
    );
  }
  await received(owner, "Accepted");
  await owner
    .locator(".inbox-reply")
    .getByText(/A peer has a copy/)
    .waitFor({ timeout: 30000 });
  await owner.goto("about:blank");
  await writer.goto(path);
  await writer.getByRole("button", { name: /Yours/ }).click();
  await findPatch(writer, name).click();
  await received(writer, "Accepted");
  await stop(second.child);
  console.log("Passed branch seeder restart and worker loss before and after the commit");
}

async function localRecords(page) {
  return page.evaluate(async () => {
    const query = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await query(indexedDB.open("gitcommons.local"));
    const rows = await query(db.transaction("messages").objectStore("messages").getAll());
    db.close();
    return rows.map((r) => r.message.kind).sort();
  });
}

async function publicReviews(ctx, project) {
  const { client, url, dir, inspect, daemon, stop, local, backupKey, recover } = ctx;
  const repo = "bitsocialnet/" + project;
  const fork = "review/" + project;
  const translation = project === "seedit";
  const path = "#/" + repo + "/patches";
  const keyFile = join(dir, project + ".gckey");
  const maintainer = await client();
  // Both public projects exercise a real bundle import, key backup and
  // recovery. The translation project includes thousands of commits.
  const timeout = translation ? 120000 : 45000;
  maintainer.setDefaultTimeout(timeout);
  let branch;
  try {
    await maintainer.goto(url + path);
    await maintainer.locator(".inbox-branch summary").click();
    await button(maintainer, "Create review fork").click();
    await maintainer.getByText("Your review fork · " + fork).waitFor();
    branch = (await inspect(maintainer, fork)).origin;
    assert.ok(branch.publisher);
    assert.equal((await inspect(maintainer, repo)).origin, undefined);
    await maintainer.goto(url + "#/" + fork + "/files");
    await backupKey(maintainer, keyFile);
    if (!translation) {
      await maintainer.goto(url + path);
      await compose(maintainer, "Try an independent application");
      assert.equal(await button(maintainer, "Accept patch").count(), 0);
      await button(maintainer, "Apply to my fork").click();
      await maintainer.getByLabel("Committer name").fill("Jo");
      await button(maintainer, "Commit to my fork").click();
      await received(maintainer, "Applied to an independent fork");
      assert.equal(await maintainer.locator(".patch-byline .patch-state").innerText(), "Open");
      assert.equal((await inspect(maintainer, fork)).origin.seq, 2);
      console.log("Passed independent application without granting maintainer authority");
    }
  } catch (error) {
    console.log("Review fork:", (await maintainer.locator("body").innerText()).slice(0, 1200));
    throw error;
  } finally {
    await maintainer.context().close();
  }
  // Rebuild only in this disposable directory. A catalog key is never a
  // maintainer. Exercise the real encrypted backup and enrollment workflow.
  const outDir = join(dir, "review-site-" + project);
  const mapping = JSON.stringify({ [repo]: branch.publicKey });
  await build({ logLevel: "error", build: { outDir }, define: { __MAINTAINERS__: mapping } });
  await offline(outDir);
  const site = await preview({
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  const base = site.resolvedUrls.local[0];
  const [author, reviewer] = await Promise.all([client(base), client(base)]);
  const seed = () =>
    daemon(["--public-patches", repo, "--tracker", local], join(dir, "public-inbox"), {
      GITCOMMONS_MAINTAINERS: mapping,
    });
  reviewer.setDefaultTimeout(timeout);
  author.setDefaultTimeout(timeout);
  let name = "Explain the review workflow";
  try {
    await author.goto(base + path);
    await author.getByText(/Reviews signed by maintainer/).waitFor();
    const first = await seed();
    if (translation) {
      await author.getByLabel("Suggest a translation").selectOption("it");
      await author.locator(".phrase-search button").first().click();
      const phrase = author.getByLabel("Suggested wording");
      await phrase.fill((await phrase.inputValue()) + " (revisione)");
      await button(author, "Preview changes").click();
      name = await author.locator(".proposal h2").innerText();
      await author.getByLabel("Display name").fill("Robin");
      await button(author, "Submit patch").click();
    } else await compose(author, name);
    await author.getByText("A peer has a copy.", { exact: true }).waitFor({ timeout: 35000 });
    const submitted = author.url();
    await author.goto("about:blank");
    await stop(first.child);

    await recover(reviewer, keyFile, branch, base);
    await reviewer.goto(base + path);
    await reviewer.getByText(/Reviewing into/).waitFor();
    const second = await seed();
    await button(reviewer, "Connect inbox").click();
    await findPatch(reviewer, name).click({ timeout: 35000 });
    if (translation) {
      await reviewer.locator(".patch-diff .added").filter({ hasText: "(revisione)" }).waitFor();
      await layout(reviewer, "italian");
    }
    await confirmReview(reviewer);
    await reviewer
      .locator(".inbox-reply")
      .getByText(/A peer has a copy/)
      .waitFor({ timeout: 35000 });
    const accepted = (await inspect(reviewer, fork)).origin;
    assert.equal(accepted.seq, branch.seq + 1);
    assert.equal((await inspect(reviewer, repo)).origin, undefined);
    await reviewer.goto(base + "#/" + fork + "/files");
    const { git, readme } = await exportCommit(reviewer, dir, "integration-" + project);
    assert.equal(git("rev-parse", "HEAD"), accepted.head);
    assert.equal(git("rev-parse", "HEAD~1"), branch.head);
    if (translation) {
      const file = "public/translations/it/default.json";
      assert.equal(git("diff", "--numstat", "HEAD~1", "HEAD"), "1\t1\t" + file);
      assert.ok(git("show", "HEAD:" + file).includes("(revisione)"));
    } else assert.ok(readme.includes("A review from a second browser."));
    await reviewer.goto("about:blank");
    await stop(second.child);

    const third = await seed();
    await author.goto(base + path);
    await author.getByRole("button", { name: /Yours/ }).click();
    await findPatch(author, name).click();
    assert.equal(author.url(), submitted);
    await received(author, "Accepted");
    await author.locator(".inbox-reply").getByText(accepted.head.slice(0, 8)).waitFor();
    assert.deepEqual(await localRecords(author), ["accept", "patch"]);
    await stop(third.child);
    console.log(
      "Passed",
      project,
      "review with no simultaneous browsers, two inbox restarts, and a signed integration commit",
      accepted.head,
    );
  } catch (error) {
    console.log("Public reviewer:", (await reviewer.locator("body").innerText()).slice(0, 1400));
    console.log("Public author:", (await author.locator("body").innerText()).slice(0, 1400));
    throw error;
  } finally {
    await author.context().close();
    await reviewer.context().close();
    await site.close();
  }
}
