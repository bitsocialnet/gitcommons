# GitCommons product plan

Give an open source project a public home that its users can copy, improve and keep online. A maintainer should be able to try it alongside an existing Git remote. A contributor should be able to fix something from a link, even without a GitHub account.

## Where it stands

As of 2026-12-28, the parts that work well are reading a real project quickly, sending a signed patch without an account, reviewing it, and keeping a verified copy. The app also reads any repository on public Radicle seeds.

It is ready for a quiet release and not for an announcement. A project cannot push to it with Git, nothing stays online by itself, and no maintainer is set up to answer patches on the public projects. [Launching GitCommons](launch.md) explains what has to change first and answers the questions people will ask. [Discovery and providers](discovery-and-providers.md) covers stars, follows, feeds, CI and why directories and passes are not needed yet.

## What to test first

Small projects already hear from people who will explain a bug or fix a translation but rarely open pull requests. Will more of those people contribute if they can edit directly from the application? Will maintainers keep the link if those contributions fit their existing review workflow?

Start with two concrete journeys.

- A visitor opens GitCommons' own source, finds a file, checks the diff of the last change, saves a copy and reopens it offline. A second browser can get the repository from that copy.
- A Seedit user follows a link beside the language setting, corrects a translation and submits a patch. The maintainer reviews it against the original file and accepts it in GitCommons. The contributor sees the decision and can later find the release that includes it.

Look for a repeated exchange between independent people. A successful demo proves technical feasibility. A returning contributor and a maintainer who keeps using the workflow are evidence of demand.

## Build order

| Priority | Goal | How to tell it works | Status |
| --- | --- | --- | --- |
| 1 | Host GitCommons on GitCommons | A fresh browser can open the project without an invite, inspect real files, history and diffs, keep a verified copy offline, share it and see actual peer connections. A seeder can serve it after the original browser closes. | Done |
| 2 | Mirror existing projects | Start with GitCommons, 5chan and Seedit. Refresh the default branch from the public upstream without a migration. Show the revision, source and freshness. Keep the last usable copy through outages. | Done. Refreshes when the site is built |
| 3 | Close the contribution loop | A person can send a reviewable patch from a browser. A second person can verify the base, review, request changes or accept it, and see the result in Git. Support live issues and discussions. Link a resolved request to its implementation and release. | Patches and reviews done. Needs a real maintainer on each pilot, and issues |
| 4 | Accept `git push` | A maintainer adds a remote and pushes. The project stays online after every tab closes. `git clone` works for anyone. Anyone can run the host, and it never holds a publishing key. | Localhost prototype, with branches and tags. No public host yet, which blocks an announcement |
| 5 | Give people a reason to return | Follow the activity of starred projects. Add a maintainer inbox and notifications for relevant replies, reviews, merges and releases. Avoid requiring another inbox to check manually. | Private stars, a feed and an inbox done |
| 6 | Make contributions discoverable | Build on the Bitsocial account beta. Show projects, contributions, public stars, follows and activity on portable developer profiles. | Waits for account sign-up and a shared follow format |
| 7 | Help projects find users | Add search, topics, project discovery and trending based on meaningful activity, from providers people choose. | Explore and Radicle search done |
| 8 | Run checks and fund useful work | Competing CI runners, [funded issues and agent bounties](../funded-issues.md) and sponsorship once review and acceptance are dependable. | Planned |

Priorities 1 to 5 need no company to run anything except a default repository host. Search, trending, totals and CI need always-on services, so they come later and always as a [choice of provider](discovery-and-providers.md#the-rule-for-every-service).

Keep Git portable throughout. Make the trust source visible, protect local copies and publisher keys, and keep peer participation explicit. Never imply that one saved copy guarantees availability or that a mirror includes every branch, issue or release artifact.

## First review checkpoint

Run `corepack yarn build:public` and `corepack yarn preview` in a full checkout. The [setup guide](../README.md#explore-the-public-projects) also covers using existing clones. Open the URL printed by Vite. The GitCommons snapshot shows published source. Local development changes stay out of the public catalog.

1. **Follow a change.** Choose **Explore projects → bitsocialnet/gitcommons**, open the README, then inspect its history and a diff. Choose **Save offline**, disconnect and reload. Download the Git bundle and clone it with Git. Reconnect and try **Share this snapshot** with a second browser that has the same catalog.
2. **Try a small contribution.** Open **Seedit → Patches** and select a language, or append `#/bitsocialnet/seedit/patches/translate/it` to the preview URL. Change one phrase and preview the diff. Open the review link in a second browser profile on the same machine. Save it for review and try a local fork or the [Git patch workflow](../README.md#contribute-in-the-browser).
3. **Trace shipped feedback.** Open **5chan → Shipped from feedback**. Compare the image paste request, the six changed files and the release. The links are curated. The original merge happened upstream.

This first checkpoint covered the first two priorities and part of the third. It used manual review links and local bookmarks. The next checkpoint adds direct submission. Public snapshots still refresh when the site is built. The links inside Seedit and 5chan are still proposed.

For a technical baseline, three cold Chrome profiles opened each direct link against a local production build with simulated 10 Mbps download and 65 ms latency. Median time to visible content was 0.83 s for the GitCommons README (`f56c82bd`), 1.47 s for the 5chan README (`28ab473b`), 1.46 s for the Italian Seedit editor (`5387723d`) and 3.97 s for the first file in the 5chan image paste diff (`697956cd`). These timings exclude human navigation and the public hosting network.

## Second review checkpoint

**Goal** — a contributor submits a change, gets a response and sees the resulting Git commit without sending anyone a patch URL. The exchange must work even when the two people are online at different times.

Run `corepack yarn demo:reviews` and open the printed address. This local exercise sets up separate browser stores for the two roles. The [inbox guide](patch-inbox.md) describes how to use a real project.

1. From the maintainer tab, open the contributor tab. Edit the sample README, preview and submit. Switch back and find the patch in the project inbox.
2. Request a specific change. On the contributor side, open the reply, revise and resubmit. On the maintainer side, compare revisions and accept the full patch.
3. Open the new commit. Seed the branch and sync it from the contributor tab. Confirm the same Git revision appears on both sides.

The browser suite also checks restart delivery through a standalone peer, conflicting files, an interruption on either side of the commit, two competing tabs and the exported clone with Git. It exercises a configured public integration branch and, when Seedit is in the catalog, verifies a one-line Italian correction.

**Before a public pilot** — select a real maintainer, verify the publisher key, back it up, designate it in the site build and run an inbox peer. Acceptance on a public mirror updates the designated GitCommons branch. Pushing to the upstream forge and linking the release remain separate work. The header inbox reports unread activity while the app is open. There are no background push notifications.

## Next experiment

Use a build both participants can reach. Get consent and give a contributor a link in their language and one prompt.

> Find a phrase you would change and send a correction to the maintainer.

Have the maintainer return later without receiving a direct patch link. Observe whether they notice the incoming change, understand the diff and accept or request changes. Check whether the contributor discovers the reply unaided. Record time to the first peer copy separately from time to a maintainer response. If people stall before a copy, address availability. If patches arrive but go unnoticed, test a notification the maintainer prefers. If the exchange works, repeat with an independent project before expanding discovery.

## Pilots and distribution

- **GitCommons** — use the project to review its own documentation and development. Make the source the first thing a visitor can try.
- **5chan** — connect feedback from /q/ to fixes and releases. The [image paste request](https://gitcommons.org/#/bitsocialnet/5chan/discussions/5chan-feedback.bso/QmepqvqoE4imRfZCE4kQ3Ue7NproUy8zj2251khYr1hcAa) led to [a fix](https://github.com/bitsocialnet/5chan/commit/697956cd041541e31bc7c09cd71667045a9a0296) in v0.10.4 and follow-up feedback. Make that hand-linked example repeatable.
- **Seedit** — test contribution links beside translations and feedback. Use a project-specific destination for reports. AskSeedit is a general question forum.
- **Bitsocial** — use development discussions and proposals to test participation across clients.
- **Radicle** — make it easy to open, inspect and copy real projects from the browser. Distinguish a local fork from a contribution published to Radicle.

After the internal pilots, invite five to ten independent maintainers who have experienced friction with their current forge. Observe them trying their own project. Ask about the last contribution they lost, how they handle it today, and what they would keep using. Avoid coaching until the first attempt ends.

For each willing pilot, record where they entered, time to first file and first shared change, where they got stuck, whether the maintainer reviewed or merged it, and who returned without prompting the following week. Track outcomes with consent and avoid collecting source text, private links or keys. If people copy repositories but never contribute, test whether the stronger use case is resilient distribution. If submissions arrive but maintainers ignore them, improve review and delivery first.

## Before Show HN

These are launch targets, not a claim of product-market fit.

- [ ] A stranger can explore a real project in under five seconds on a cold visit.
- [ ] A first-time contributor can send a useful change in under two minutes without registering.
- [ ] A visitor can replicate a repository, disconnect, inspect it and recover a clone with ordinary Git.
- [ ] A maintainer can push to it with ordinary Git, and the project stays online.
- [ ] At least three independent projects use GitCommons beyond the internal pilots.
- [ ] External contributors return voluntarily.

Measure the first two with people on ordinary connections. Keep automated timings separate. [Launching GitCommons](launch.md) has the release steps, the title, the first comment and answers to likely questions. The project owner handles the announcement.
