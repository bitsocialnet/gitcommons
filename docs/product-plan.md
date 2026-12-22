# GitCommons product plan

Give an open source project a public home that its users can copy, improve and keep online. A maintainer should be able to try it alongside an existing Git remote. A contributor should be able to fix something from a link, even without a GitHub account.

## What to test first

Small projects already hear from people who will explain a bug or fix a translation but rarely open pull requests. Will more of those people contribute if they can edit directly from the application? Will maintainers keep the link if those contributions fit their existing review workflow?

Start with two concrete journeys.

- A visitor opens GitCommons' own source, finds a file, checks the diff of the last change, saves a copy and reopens it offline. A second browser can get the repository from that copy.
- A Seedit user follows a link beside the language setting, corrects a translation and shares a patch. The maintainer reviews it against the original file, accepts it through their usual Git workflow and links the shipped fix back to the user.

Look for a repeated exchange between independent people. A successful demo proves technical feasibility. A returning contributor and a maintainer who keeps using the workflow are evidence of demand.

## Build order

| Priority | Goal | How to tell it works |
| --- | --- | --- |
| 1 | Host GitCommons on GitCommons | A fresh browser can open the project without an invite, inspect real files, history and diffs, keep a verified copy offline, share it and see actual peer connections. A seeder can serve it after the original browser closes. |
| 2 | Mirror existing projects | Start with GitCommons, 5chan and Seedit. Refresh the default branch from the public upstream without a migration. Show the revision, source and freshness. Keep the last usable copy through outages. |
| 3 | Close the contribution loop | A person can send a reviewable patch from a browser. A second person can verify the base, review, request changes or accept it, and see the result in Git. Support live issues and discussions. Link a resolved request to its implementation and release. |
| 4 | Give people a reason to return | Add subscriptions, a maintainer inbox and notifications for relevant replies, reviews, merges and releases. Avoid requiring another inbox to check manually. |
| 5 | Make contributions discoverable | Build on the existing Bitsocial account beta. Show projects, contributions, follows and activity on portable developer profiles. |
| 6 | Help projects find users | Add search, topics, project discovery and trending based on meaningful activity. |
| 7 | Fund useful work | Explore [funded issues and agent bounties](../funded-issues.md), competing CI runners and sponsorship once review and acceptance are dependable. |

Keep Git portable throughout. Make the trust source visible, protect local copies and publisher keys, and keep peer participation explicit. Handle unreachable Radicle seeds automatically where possible. Never imply that one saved copy guarantees availability or that a mirror includes every branch, issue or release artifact.

## First review checkpoint

Run `corepack yarn build:public` and `corepack yarn preview` in a full checkout. The [setup guide](../README.md#explore-the-public-projects) also covers using existing clones. Open the URL printed by Vite. The GitCommons snapshot shows published source. Local development changes stay out of the public catalog.

1. **Follow a change.** Choose **Explore GitCommons**, open the README, then inspect its history and a diff. Choose **Save offline**, disconnect and reload. Download the Git bundle and clone it with Git. Reconnect and try **Share this snapshot** with a second browser that has the same catalog.
2. **Try a small contribution.** Open **Seedit → Patches** and select a language, or append `#/bitsocialnet/seedit/patches/translate/it` to the preview URL. Change one phrase and preview the diff. Open the review link in a second browser profile on the same machine. Save it for review and try a local fork or the [Git patch workflow](../README.md#contribute-in-the-browser).
3. **Trace shipped feedback.** Open **5chan → Shipped from feedback**. Compare the image paste request, the six changed files and the release. The links are curated. The original merge happened upstream.

This checkpoint covers the first two priorities and part of the third. Sharing a review link is a manual handoff. A local fork never updates upstream. The review list belongs to one browser and does not notify a maintainer. Public snapshots refresh when the site is built. The links inside Seedit and 5chan are still proposed.

For a technical baseline, three cold Chrome profiles opened each direct link against a local production build with simulated 10 Mbps download and 65 ms latency. Median time to visible content was 0.83 s for the GitCommons README (`f56c82bd`), 1.47 s for the 5chan README (`28ab473b`), 1.46 s for the Italian Seedit editor (`5387723d`) and 3.97 s for the first file in the 5chan image paste diff (`697956cd`). These timings exclude human navigation and the public hosting network.

## Next experiment

Use a build both participants can reach. Get consent and give a contributor a link in their language and one prompt.

> Find a phrase you would change and send a correction to the maintainer.

Let the maintainer use their normal tools. Observe whether they understand the diff, can apply it, and can tell the contributor what happened. If the contributor cannot find a phrase or send the change, fix that first. If review stalls after delivery, test a shared inbox and reply notifications. If both succeed, repeat with an independent project before expanding discovery.

## Pilots and distribution

- **GitCommons** — use the project to review its own documentation and development. Make the source the first thing a visitor can try.
- **5chan** — connect feedback from /q/ to fixes and releases. The [image paste request](https://gitcommons.org/#/bitsocialnet/5chan/discussions/5chan-feedback.bso/QmepqvqoE4imRfZCE4kQ3Ue7NproUy8zj2251khYr1hcAa) led to [a fix](https://github.com/bitsocialnet/5chan/commit/697956cd041541e31bc7c09cd71667045a9a0296) in v0.10.4 and follow-up feedback. Make that hand-linked example repeatable.
- **Seedit** — test contribution links beside translations and feedback. Use a project-specific destination for reports. AskSeedit is a general question forum.
- **Bitsocial** — use development discussions and proposals to test participation across clients.
- **Radicle** — make it easy to open, inspect and copy real projects from the browser. Distinguish a local fork from a contribution published to Radicle.

After the internal pilots, invite five to ten independent maintainers who have experienced friction with their current forge. Observe them trying their own project. Ask about the last contribution they lost, how they handle it today, and what they would keep using. Avoid coaching until the first attempt ends.

For each willing pilot, record where they entered, time to first file and first shared change, where they got stuck, whether the maintainer reviewed or merged it, and who returned without prompting the following week. Track outcomes with consent and avoid collecting source text, private links or keys. If people copy repositories but never contribute, test whether the stronger use case is resilient distribution. If submissions arrive but maintainers ignore them, improve review and delivery first.

## Before Show HN

- [ ] A stranger can explore a real project in under five seconds on a cold visit.
- [ ] A first-time contributor can send a useful change in under two minutes without registering.
- [ ] A visitor can replicate a repository, disconnect, inspect it and recover a clone with ordinary Git.
- [ ] At least three independent projects use GitCommons beyond the internal pilots.
- [ ] External contributors return voluntarily.

Measure the first two with people on ordinary connections. Keep automated timings separate. These are launch targets, not a claim of product-market fit.

Suggested title — **Show HN: GitCommons – A P2P GitHub alternative that runs entirely in your browser**

Link to something visitors can try immediately. Describe what runs locally, how projects stay available, what still depends on other services and what remains experimental. Follow the [Show HN guidelines](https://news.ycombinator.com/showhn.html). The project owner handles the announcement.
