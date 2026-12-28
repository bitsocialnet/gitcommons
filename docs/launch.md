# Launching GitCommons

What has to be true before announcing GitCommons, what to say, and honest answers to the questions people will ask. Written 2026-12-28. The [product plan](product-plan.md) has the order of work and [discovery and providers](discovery-and-providers.md) has the design behind stars, feeds and services.

## Where it stands

The strongest thing here is that a stranger can open a link, fix something in the browser and send a signed patch a maintainer can review. No account, no install. None of the projects below offers that.

It is not yet a place to move a project to. Three gaps matter more than any missing feature.

| Gap | What a visitor runs into | What closes it |
| --- | --- | --- |
| No Git remote | They import a bundle by hand for every update | A [repository host](#release-in-two-steps) that accepts `git push` |
| Nothing stays online by itself | A repository disappears for others when the last tab or seeder closes | The same host, run by anyone |
| Nobody can accept a patch on the public projects | A visitor sends a fix and gets no answer | A maintainer key for each pilot project, and someone who checks the inbox |

Email sign-up is written but not usable on the public site yet, because the default account service has not opened. Everything except a shared profile works without it, and the dialog says so.

## Release in two steps

**1. A quiet release, now.** Put the current version on gitcommons.org and use it for real work on GitCommons itself. Send it to a few maintainers by hand. Nothing essential is missing for people who are told what it is.

**2. Show HN, after these.**

- [ ] `git push` and `git clone` work against a host that is online, and anyone can run that host with one command. A design and a localhost prototype exist.
- [ ] One default host is running, with a limit on who can upload, a way to remove content and a contact address.
- [ ] Each pilot project names a maintainer key, and a test patch from a stranger gets an answer within a day.
- [ ] The patch inbox can survive a bad day: a maintainer can block a sender and clear submissions, and one person cannot fill its [256 places](patch-inbox.md#review-and-limits).
- [ ] Sign-up works end to end on gitcommons.org, tested with a new address, or the log-in button is hidden.
- [ ] Someone outside the team has sent a patch that was accepted.
- [ ] A cold visit shows a real project in under five seconds on an ordinary phone, checked on a real iPhone and an Android phone. Reading, starring, editing, creating a repository, backing up a key and live discussions pass in WebKit 27.2, Firefox 156 and Chrome on a Mac (2026-12-28).
- [ ] The person posting can stay for the whole day to answer and fix.

Stars that other people can see, a feed ranked across projects, search and CI are **not** on this list. They make GitCommons better, but no one refuses to try a forge for lack of them. The first item is different: "can I push to it?" is the first thing a developer will try.

## What to say

Lead with what the reader can do in ten seconds, not with ownership. "Nobody owns it" is the reason to stay, not the reason to click.

> **Show HN: GitCommons – Fix a typo in a repo from a link, no account, peer to peer**

Alternatives, if the host has shipped by then:

> **Show HN: GitCommons – A Git forge that runs in your browser, with git push and no accounts**

Link to a real project page, not the landing page. In the first comment, cover five things in plain words:

1. What to try first, with a link that [opens the editor](../README.md#contribute-in-the-browser) on a real file.
2. What runs in the browser and what does not. Name the static site, the trackers, the Radicle seeds and the account service.
3. What it cannot do yet.
4. Why it exists: a clone keeps the code, but issues, reviews, stars and CI stay with the platform.
5. Who makes it, and that Bitsocial Forge, the company behind the default account service, comes from the same people.

Follow the [Show HN guidelines](https://news.ycombinator.com/showhn.html). Do not ask anyone to upvote or comment.

## Similar projects

Checked 2026-12-28. Look again before posting.

| Project | What it does well | How GitCommons differs |
| --- | --- | --- |
| [Radicle](https://radicle.dev) | Mature peer-to-peer Git with issues, patches and reviews as signed objects. [Discussed on Hacker News](https://news.ycombinator.com/item?id=48147603) | Radicle asks every contributor to run a node. GitCommons opens the same repositories in a browser and is meant to be a way into Radicle, not a replacement |
| [Tangled](https://tangled.org) | A social forge on AT Protocol with self-hosted Git servers, its own CI and vouching. Version 1.0 was [well received](https://news.ycombinator.com/item?id=50305573) in October 2026 | The closest competitor and further ahead on `git push` and CI. It needs an AT Protocol account to contribute. GitCommons takes a patch without one and can work with no server at all |
| [Forgejo](https://forgejo.org) and other self-hosted forges | A complete GitHub-style forge on your own machine | Each server has its own accounts and its own operator |
| Gitopia | Repositories and governance on a blockchain | GitCommons needs no chain, token or wallet |

Expect "how is this different from Tangled?" in the first hour. Do not answer it by listing features they already have.

## Questions people will ask

**Git is already decentralized. Why does this exist?**
Git is. The patches, reviews, issues, stars and CI around it are not. GitCommons makes those portable too, starting with patches and reviews.

**Can I push to it?**
Not yet on the public site. Today you import a branch as a bundle, with a command the import page gives you. A host that accepts `git push` is the next release.
*(Rewrite this answer when the host ships. If it has not shipped, do not post.)*

**What happens when everyone closes their tab?**
Others cannot reach the repository until someone with a copy comes back. Peers alone do not guarantee availability. Run the seeder on any machine that stays on, or use a host.

**So it does depend on servers.**
Some. The site is static files. Public trackers and STUN introduce browsers to each other, and Radicle pages come from public seeds. You can replace the trackers, the seed and the account service in settings, pair two browsers directly with no tracker or STUN, or download the app and serve it yourself. None of them can use your key or change a signed repository. If you sign up, the account service stores an encrypted copy of the key that only your password opens.

**Who runs this, and who pays for it?**
It is free software under GPL-3.0-or-later, developed by the Bitsocial project. Bitsocial Forge is a company from the same people. It runs the default account service and wants to earn money from optional hosted services that others can also offer.

**Is there a token? Is this crypto?**
GitCommons needs no token, wallet or chain, and none is planned for code, patches, stars or sign-up. The wider Bitsocial project plans a chain for names and payments. [Funded issues](../funded-issues.md) would use an escrow, and only for people who choose to pay for an issue.

**Why not use Radicle?**
Use it if you are happy to run a node. GitCommons reads Radicle repositories, issues and patches in the browser and can copy a repository. It cannot write to Radicle, because its nodes speak a protocol browsers cannot.

**Why not ActivityPub or AT Protocol?**
Both tie an account to a server that can refuse to serve it. Here a key signs everything, so the same repository and patches are valid wherever a copy is found. Other clients could still read this data through a bridge.

**Where are issues?**
A project uses its Bitsocial community for questions and bug reports, and GitCommons shows Radicle issues. It has no native issues with labels, assignees or closing references yet. Linking a report to the patch and release that fixed it is part of the [current plan](product-plan.md#build-order).

**How do I know who wrote a commit?**
You know which key published the branch and that later updates come from the same key. That does not prove who owns the name, and it does not verify each author. Compare the publisher key with a source you trust the first time.

**Is it safe to keep a signing key in a browser?**
It is as safe as the site that serves the app. The key is stored as non-exportable, and a content security policy stops injected scripts. Whoever controls the address could still serve code that uses the key or creates a backup of it. If that is not acceptable, download the app and serve it from an address you control.

**Do you expose my IP address?**
Peer connections do, as in any WebRTC app. Peers can see it, and so can the trackers and STUN servers that introduce them. Reading a public project uses only the site. Reading a Radicle repository contacts a seed. The full list is in [what the app contacts](discovery-and-providers.md#what-the-app-contacts).

**What about malware or illegal content?**
There is no global upload. The site lists a short set of projects it chooses, a browser holds only what its user copied, and an invite is needed to find anything else. Each host decides what it accepts and can remove it. No one can delete copies that other people already hold.

**Can I have a private repository?**
No. Anyone with the invite can read and share it, and a repository on a host is public.

**How big can a repository be?**
128 MiB for the bundle, 64 MiB per file and 150,000 objects. It suits small and medium projects. A repository can have up to 2,000 branches and tags. LFS and submodule contents are not transferred, and the copies of GitHub projects on the site have the default branch only.

**You use SHA-1?**
Git object IDs do, because most repositories still use them. The publisher also signs a SHA-256 of the whole bundle, so a transfer cannot be swapped even if two objects share a SHA-1.

**Why should I trust star counts here?**
There are none. Stars are saved only in your browser today. Keys are free, so a raw count is easy to fake on any open network. Shared stars will start with the people you follow. See [discovery and providers](discovery-and-providers.md#stars-and-follows).

**What stops spam patches?**
Patches wait in the project's inbox and change nothing until the maintainer accepts one. Not much else yet. The app limits their size, but an inbox holds 256 submissions and has no moderation, so someone determined could fill it. The fix is a challenge each project picks, as Bitsocial communities already do, plus a way to clear submissions.

**Will you mirror pull requests and issues from GitHub?**
Not now. Copying the code is safe because Git makes both copies identical. Copying discussions would create two versions with no clear original.

**Was this written with AI?**
The person posting should answer this plainly and in their own words, including what they reviewed and what the tests cover. The browser suite runs real peers, restarts, conflicting reviews and clones with ordinary Git.

**What is missing compared with GitHub?**
Push from Git, native issues, CI, search across all projects, releases, teams, private repositories, and stars or follows that others can see. The comparison on the home page marks what is planned.

## Mistakes to avoid

- Do not call a saved copy "permanent", or say a repository is "hosted" when it is only seeded.
- Do not compare against GitHub on features. Compare on what a contributor needs before their first change.
- Do not announce with an empty patch inbox or an account button that fails.
- Do not claim users. Show one real exchange between two people instead.
