<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/gitcommons-mark-on-dark.png" />
  <img src="design/logo/gitcommons-mark-on-light.png" alt="GitCommons logo" width="90" />
</picture>

# GitCommons

Open a Git project from a link, fix something and send a signed patch, all in your browser. No account, nothing to install and no company in charge.

[Run the prototype](#run-gitcommons) · [Try a patch review](#contribute-in-the-browser) · [Product plan](docs/product-plan.md) · [Launch notes](docs/launch.md) · [Architecture brief](architecture-brief.md) · [Radicle research](radicle-research.md) · [Master plan context](master-plan-context.md)

</div>

![A change to the Seedit README in GitCommons, shown as a diff that is ready to submit as a signed patch](design/preview/patch.png)

Where it is going: a Git-native peer-to-peer code layer combined with Bitsocial profiles, communities, discovery, reputation, funding and competing infrastructure services.

- **Profiles are nodes.** Each developer's profile is a Bitsocial full node, hosted over public RPC for most people and movable to their own machine at any time.
- **Discussions are communities.** Each repository's Discussions tab is a Bitsocial community, the peer-to-peer primitive 5chan and Seedit already ship.
- **CI is a market.** Any runner service can offer CI over public RPC, so providers compete on price, speed and trust.
- **Code stays Git.** Repositories replicate peer to peer, Radicle-style, and existing projects can start by mirroring from GitHub.

> [!NOTE]
> **Prototype.** Today you can read public projects and Radicle repositories, star them and follow their activity, send and review signed patches, create repositories, copy them between browsers and join a project's Bitsocial discussion. Ordinary `git push` works only with a [repository host you run yourself](#push-to-a-repository-host), and a repository is only online while someone seeds or hosts it. [Launch notes](docs/launch.md) list what is missing. The larger forge belongs in [Phase 5 of the Bitsocial master plan](https://bitsocial.net/#master-plan-phase-5).

> [!IMPORTANT]
> GitCommons is a working name (see [Naming](#naming)). This project is independent and is not affiliated with or endorsed by GitHub, Inc. or the Git project.

## Run GitCommons

Use the Node version in `.nvmrc` and Corepack to run GitCommons.

```sh
corepack yarn install --immutable
corepack yarn start
```

The dev server runs via [Portless](https://github.com/vercel-labs/portless). Open the URL it prints. On `main` or `master` that is https://gitcommons.localhost while the route is free. Other branches, or a busy route, get a different `.localhost` hostname, which is a separate origin. To bypass Portless and use plain Vite, run `PORTLESS=0 corepack yarn start`.

The default app needs no Git server, GitHub API, repository registry or prebuilt mirror. Each browser origin has its own IndexedDB library. The app works on HTTPS or localhost.

### Explore the public projects

Choose **Explore projects**, then a project, to browse its public source. A full checkout includes a pinned public commit by default. A shallow checkout or source archive can still run the peer tools. To refresh all three pilots from GitHub, run `corepack yarn projects` before starting the development server, or `corepack yarn build:public` followed by `corepack yarn preview`. For local testing with existing public checkouts, `corepack yarn projects --local ..` reads the three sibling repositories’ `origin/master` refs. Use that option only with trusted public clones.

The public build fetches GitCommons, 5chan and Seedit anonymously and verifies complete Git bundles before replacing the generated catalog. No credentials, webhooks or runtime GitHub requests are required for those files. A fresh build trusts the public upstream. Later builds with the catalog on disk fetch missing history into temporary clones of the verified bundles. If the refresh fails, `corepack yarn build` still works with the previous catalog.

Files show line numbers and syntax highlighting, and Markdown opens rendered. Press **T** in a project to find a file by name and **/** anywhere to open another repository.

Browsing uses byte ranges from the static host to read individual Git objects. **Save offline** verifies the full default branch in a worker and stores it separately from personal repositories and keys. **Update copy** downloads a full replacement bundle. Both a catalog refresh and a saved copy update require the old commit to be reachable. If a local repository already has the same name, it takes precedence. The portable ZIP includes small public projects up to 8 MiB per bundle. Export larger copies separately.

**Share this snapshot** lets browsers seed the public copy across visits or download a read-only seeder file. A second visitor can choose **Get from peers** for the same snapshot. A project page counts connections to this browser only. The site selects the revision. Each export uses a one-time snapshot signing key, separate from any maintainer identity. Keeping the generated catalog between builds preserves the peer group for unchanged tips. A clean build can create a new group for the same Git commit. Use **Update copy** to move to it. Personal signed branches and their long-lived invites still work independently.

### Replicate a repository

1. Choose **New repository** to create a real local Git commit. To bring an existing branch, choose **Import a repository**. The page gives the exact command for a project on GitHub. In a checkout you already have, run the following and select the resulting file.

   ```sh
   git bundle create project.bundle HEAD "$(git symbolic-ref HEAD)"
   ```

   Add `--tags` or `--branches --tags` to the end to bring releases and other branches. The checked-out branch becomes the default.

2. Select **Share with peers**. **Pair directly** exchanges two one-time codes with no tracker, STUN, TURN, repository server or registry. It works best on a shared network. NATs and firewalls can prevent connections. **Start seeding** uses public WebTorrent trackers and STUN for connection setup while that page stays open. Git data travels between peers over WebRTC.
3. On another device, paste the invite in **Get from a peer**. Compare the publisher key with a trusted source on first use. That device remembers the key for this name and branch. Peers can see network addresses. Anyone with an invite can fetch and reshare the entire branch history while a seeder is reachable.
4. On the publisher’s device, choose **Edit file → Preview changes → Commit to local branch** or import a newer complete bundle under the same name. Followers can **Commit to a fork** under a new name and key or send a patch. Diverging histories need a Git merge outside the app.
5. Select **Keep seeding & syncing** on each browser that should share automatically. It resumes when the app reopens. To fetch once, choose **Check for updates** on a following device. Automatic discovery uses a stable room across signed revisions. Direct pairing needs fresh codes for each transfer.

New repositories get an Ed25519 key pair. The browser signs the repository label, default branch, public key, room secret, revision number, Git tip, byte length and SHA-256 of the bundle. With tags or other branches it also signs a SHA-256 of their list. Receivers check the signature, Git objects, ancestry and checksum before replacing their copy. They reject key changes, conflicting revisions, rollbacks, history rewrites and moved tags. A signature establishes continuity with a publisher key. It cannot establish who owns a name or authenticate individual Git authors.

### Back up and restore publishing access

1. In a repository where you are the publisher, select **Back up signing key**. Enter a long, unique passphrase twice and download the encrypted `.gckey` file. It includes the signing credential, peer discovery secret and complete signed branch at the displayed revision. Save a fresh backup after important commits.
2. Keep the file and passphrase separate. Use **Check backup** to reopen it before clearing site data. Anyone with both can publish. There is no account, recovery server, passphrase reset or revocation of older backups. Keep the original installation until you have verified recovery.
3. In a trusted installation, choose **Restore signing key** on the homepage. Select the file, enter the passphrase, review the publisher fingerprint and confirm. This works offline. Restoration checks the signature, key, bundle checksum and Git history. It keeps a newer verified local fast-forward and refuses unrelated repositories or an existing local signing key.
4. Check for newer commits under **Share with peers → Check for updates** or pair directly before publishing. An offline backup cannot tell whether another device published later. Use one publishing device at a time to avoid conflicting revisions.

New repositories use a non-exportable active Ed25519 key and a locally wrapped copy. IndexedDB also holds the non-exportable wrapping key, so code running under this origin can create backups. Only use an installation you trust. The backup passphrase protects the downloaded file. The app does not store the passphrase. The v1 file uses AES-256-GCM, a random 96-bit IV and a key derived with PBKDF2-HMAC-SHA-256, 600,000 iterations and a fresh 128-bit salt. Git bundles, seeder files and peer invites never include signing credentials.

A publisher created before backup support has no wrapped copy. While that browser still has its original key, it can authorize a recovery signer for the same repository, branch and discovery room. Updated peers verify its certificate against the original publisher key. Update older apps and seeders before using that recovery path. An already lost key cannot be recreated from a public copy. Pre-signature copies can create an independent identity under **Share with peers**.

### Keep a repository online

A browser can seed while the app is running. To keep a copy available when browsers close, choose **Share with peers → Seed with the browser closed → Download seeder file**. Treat this file and the printed invite as private share links. Both include the room secret. Neither includes a signing key.

On a machine with a GitCommons checkout and dependencies installed, run the first command once. On later starts use the second command. Give each repository a separate private directory outside the web root and run one writer per directory.

```sh
corepack yarn seed --store ~/gc/alice/grove ~/Downloads/alice-grove.gcseed
corepack yarn seed --store ~/gc/alice/grove
```

The foreground process checks the saved copy on startup, follows signed fast-forwards, saves updates by atomic rename and serves peers over WebRTC. Leave it running or use your own process supervisor. Any number of independent machines can do this. At least one updated copy must be reachable for a new peer to catch up.

Append `--direct` for tracker-free serving. Paste the recipient’s reply into the terminal and enter `new` for the next invite. In this mode, restart with a newer seeder file to update the store. For automatic discovery with a specific tracker and no STUN, use `--tracker ws://127.0.0.1:9000/` with a compatible WebTorrent tracker reachable by your peers.

The reader supports complete v2/v3 SHA-1 bundles with up to 2,000 branches and tags, UTF-8 paths, up to 128 MiB per bundle, 64 MiB per object and 150,000 objects. Additional expansion and traversal limits protect the browser. Thin bundles, LFS payloads and submodule repositories are outside this transfer. Export your repository using **Download Git bundle** before clearing site data or moving to another origin.

### Push to a repository host

A repository host accepts signed pushes and serves browsers and `git clone` after every tab is closed. The signing key stays on your computer. This is a localhost prototype and there is no public host yet. From a checkout with dependencies installed, run the following. `key` prints your publisher key and creates it on first use.

```sh
ln -s "$PWD/bin/git-remote-gitcommons" ~/.local/bin/
git-remote-gitcommons key
corepack yarn host --store ~/gc-host --allow <key>
```

In any Git repository, push branches and tags to a `gitcommons::` address. The first branch you push becomes the default for good. Anyone who can reach the host can clone it with ordinary Git.

```sh
git remote add gitcommons gitcommons::http://127.0.0.1:8420/<key>/alice/grove
git push gitcommons main
git push gitcommons --tags
git clone http://127.0.0.1:8420/<key>/alice/grove.git
```

Paste the clone address into **Open repository** to read it in a browser. Files and History have a switcher for its branches and tags. Published branches only move forward and published tags do not move, but you can delete either with `git push --delete`. Older versions of GitCommons cannot open a repository once it has a tag or a second branch. To publish a repository created in a browser, choose the host under **Settings → Repository host**, then use **Share with peers → Publish to …**. Publishing makes the repository and its peer invite public. See [the host design](docs/git-host.md) for trust, limits and what is missing.

### Use Bitsocial discussions

Open the URL Vite prints. Choose **Open repository → bitsocialnet/5chan → Discussions** for live feedback or **bitsocialnet/seedit → Discussions** for AskSeedit. Use **New discussion** or **Reply** to publish publicly with the Bitsocial account stored in this browser on this origin. To post as the same person you are on Seedit, log in with your Bitsocial account first. A reachable community peer is needed to read current conversations and accept posts. Review the destination and local account before posting.

### Explore and star projects

**Explore** lists the public projects and the repositories on a public [Radicle](https://radicle.dev) seed, with search. Paste a Radicle ID (`rad:z…`) or a radicle.network link into **Open repository** to go straight to one. GitCommons reads files, history, issues, patches, reviews and diffs from the seed's HTTP API. `seed.radicle.at` answers first and `oak.radicle.garden` is the fallback when it fails or takes longer than five seconds. Repository links keep the seed they were opened from.

**Star** a project to follow it. **Starred** shows recent commits, issues and patches from those projects and marks what is new since your last visit. Stars are saved in this browser and are not published or counted. The browser reads the activity directly from the site and the seeds, so a seed can tell which of its repositories you follow. [Discovery and providers](docs/discovery-and-providers.md) explains how stars and follows could become public without one service in charge.

**Copy into GitCommons** fetches the canonical default branch with its full history over Git smart HTTP (protocol v0) and imports it through the same verifier as a bundle. The copy is signed by a new key in your browser and can be shared with peers like any other repository. The 128 MiB bundle limit applies.

Opening issues, commenting, reviewing and sending patches publish signed objects to the Radicle network. Seeds have had no write API since 2024 and nodes only speak Noise over TCP, so the pages show the matching `rad` command instead. Writing from the browser needs a bridge node or the user's own node.

### Sign in with a Bitsocial account

> [!NOTE]
> The default account service has not opened to gitcommons.org yet, and the dialog says so. Everything except a shared profile works without an account.

**Log in** in the header opens the Bitsocial account dialog, the same [BSIP-26](https://github.com/bitsocialnet/BSIPs) flow Seedit uses. One email and password unlock the same account key and profile in both apps. The password derives the login secret and the key that unwraps the account key in the browser (Argon2id), so the service stores only an encrypted copy. Sign-up creates the account's profile node: a BSIP-14 community anchored at the account key, run by the account host and signed locally.

Accounts use `wss://rpc.bitsocialforge.com` by default. Set `VITE_FORGE_RPC_URL` to another host, or to `off` to hide accounts. Sign-up needs the app's hostname on the service's Turnstile widget. The **Account service** field in the dialog or in **Settings** selects another BSIP-26 service.

### Choose the services you use

**Settings** lists the services you can replace and what each one can see: the Radicle seed, the peer trackers, the repository host and the account service. If your seed has no answer, the public seeds are asked next unless you turn that off. Two people find each other only when they share a tracker, so agree on one before changing it. **Use defaults** restores the public ones.

Reading a public project needs only the site. [What the app contacts](docs/discovery-and-providers.md#what-the-app-contacts) lists every other connection, including the ones that cannot be changed yet.

### Contribute in the browser

**Try both roles locally.** After installing dependencies, run `corepack yarn demo:reviews`. Open the printed address, then choose **Open contributor tab**. This creates a disposable repository in two separate browser stores with local peer discovery. No public account, real repository or patch link is needed. Use sample text only. Ctrl+C stops the demo servers. Browser data stays on those local origins.

1. **Contributor** — open a regular UTF-8 file up to 1 MiB. Choose **Edit file → Preview changes → Submit patch**. The name is optional. A signed patch stays queued in this browser until another peer reports a copy. Keep GitCommons open while it connects.
2. **Maintainer** — on a signed project choose **Patches → Connect inbox** once. The demo already did this. Select the incoming change and inspect the diff recreated from the original Git blob. Leave a note and choose **Request changes**, or choose **Accept patch**, enter a committer name and confirm **Accept and commit**.
3. **Contributor** — open the inbox icon for replies. After a change request, choose **Revise patch** and submit a revision. The maintainer can compare it with the previous submission. Acceptance creates a real commit on the maintainer’s GitCommons branch and sends back the signed decision and commit ID. To exchange the updated branch, the publisher can choose **Seed updated branch** and a follower can choose **Sync and seed branch**.

Public mirrors need a designated GitCommons maintainer for acceptance. Without one, people can still review changes and apply them to independent forks. Neither action writes to GitHub or Radicle. See [Set up a patch inbox](docs/patch-inbox.md) for public keys, an always-on peer, privacy and limits.

To let readers fix a page of your project, link straight to its editor with `/#/OWNER/REPO/edit/PATH`, for example `https://gitcommons.org/#/bitsocialnet/gitcommons/edit/README.md`. The link always opens the latest version the site has, and nothing is sent until the reader previews and submits the change. It works for the public projects on a site.

On Seedit and 5chan, choose **Patches → Suggest a translation**, then search for a phrase by wording or key. The form checks the original formatting, tags and placeholders. To link directly to the Italian editor, append `#/bitsocialnet/seedit/patches/translate/it` to the app URL. Use the corresponding language directory for other languages.

**Download or share manually** still provides a Git patch and, for small changes, a review link containing the proposed text. Anyone with that link and the base commit can read the proposal. **Save for review** bookmarks one in this browser. To use Git locally, inspect the diff, check out the displayed base in a clean checkout, then run `git apply --check <patch-file>` and `git apply <patch-file>`.

On projects with a contribution community, **Submit to …** opens a separate public Bitsocial post for small changes. **Publish patch** starts the normal community challenge flow. Submitting through the inbox never posts to a discussion. AskSeedit is a general question forum.

### Run offline

The static React app uses Vite, strict TypeScript and React Strict Mode. Production builds cache the application and Git worker on HTTPS or localhost. **Settings → Peer-to-peer statistics** separates direct WebRTC Git transfers from Bitsocial browser libp2p connections. Saved Git data is independent of the service worker cache. The worker loads the page itself from the network first and falls back to its cached copy offline, so a new deployment or a rollback takes effect on the next visit. Browser storage can still be evicted.

The Bitsocial client is most of the app's size, so it loads only for discussions, accounts and bug reports, and is kept after its first use. Every production build carries a content security policy, because signing keys live under the app's address: only the app's own files and Cloudflare's Turnstile check can run scripts there.

**Download app** provides the app ZIP with instructions in `START.txt`. Browser repositories, drafts and accounts are excluded. Use a Git bundle for a portable repository copy.

### Optional static mirror export

From this checkout, run the following with one or more public repositories. The homepage lists every included mirror.

```sh
corepack yarn mirror bitsocialnet/gitcommons bitsocialnet/seedit bitsocialnet/5chan
corepack yarn preview
```

The command anonymously fetches each default branch and builds a static site in `dist/`. Re-run it to refresh. Budget about 2.3 GB for these three projects including the downloadable ZIP, plus temporary space. The exporter writes individual objects for the browser, so check file count and size limits before choosing a host. The examples alone are much larger than the default build.

**Download Git bundle** saves a cloneable copy of the selected branch with its full history. Run the displayed command in your download folder. For example, `git clone ./gitcommons.bundle` works with the network disconnected. A bundle is a point-in-time copy. It excludes other refs, Git LFS payloads, submodule repositories, forge records and build dependencies. After cloning, configure a writable remote before pushing.

For a public project already replicated in your Radicle store, run `corepack yarn mirror OWNER/REPO rad:z…` with the real project ID. The label determines the browser route. The exporter reads the repository and collaboration records from the local Radicle node. Update the replica and rebuild to refresh it. For live records, use **Explore** instead. Creating a signed Radicle patch, reviewing it on Radicle and merging it still require a node and the CLI.

### Connect your repository

Add `gitcommons.json` at the root of your default branch.

```json
{ "community": "your-project.bso" }
```

Use the community's actual `.bso` name or its `12D3KooW…` public key. Link to `/#/OWNER/REPO/discussions`. The [5chan example](examples/5chan/gitcommons.json) links a thread CID to an implementation commit, release label and release commit. Use full commit IDs from the mirrored branch. The optional `title` identifies the request in **Shipped from feedback**. These links are curated by the project or the pilot catalog. They do not imply that GitCommons handled the original merge.

The default client reads manifests and READMEs from local Git objects. The 5chan and Seedit discussion examples include community bindings and dated metadata. Only the optional mirror build can look up additional projects on GitHub by name.

### Try an isolated contribution

On macOS with the tools below, run the demo and its preview.

```sh
corepack yarn mirror --demo
corepack yarn preview --outDir dist-demo
```

This creates temporary loopback-only Radicle nodes, verifies a fresh clone, opens an issue, sends a patch between peers, records a review and merges in a disposable copy. It checks that the contributor received the merge, approval and issue closure. Open **Issues** and follow the link to the merged patch. The preview includes the current local branch's history. Keep `dist-demo/` local. The temporary node homes are discarded. Append public project names after `--demo` to browse their mirrors alongside the isolated example.

### Verify a Radicle mirror

On macOS, with Python 3.9+, Git and the [Radicle 1.10.3 CLI and node](https://radicle.dev/download) on your path, run this from the worktree:

```sh
python3 scripts/verify-radicle-mirror.py .radicle
```

Pass `--patch /path/to/README.md.patch` to exercise a browser-created recovery documentation patch against this branch in the isolated replica. The verifier records the checked-out branch’s commit, imports all local branches and tags into a private seed, and clones by Radicle ID from a fresh peer. macOS restricts both nodes to loopback. The peer checks that GitHub is unreachable and that it cannot read the source Git database or seed files. The proof compares the clone’s HEAD and all received branch and tag IDs with the source, then runs `git fsck --full` on the checkout and the receiving object store.

Pass `--collaboration` to also run the contribution check and save the record IDs in `collaboration.json`. Both nodes stop after the check. The ignored `.radicle/` directory retains `result.json`, the verified `clone/`, and the local identities and stores. Each run takes a new output directory and creates a new private RID.

### Verify the browser build

Run `corepack yarn type-check`, `corepack yarn test`, `corepack yarn build` and `corepack yarn test:p2p` with GitCommons' full public history available. The last command needs Chrome or `CHROMIUM_PATH` pointing to Chromium. It verifies public browsing, peer delivery, offline patch review, native Git clones and forks. Include the full catalog with `corepack yarn build:public` to also test a one-line Seedit translation. Six more isolated browser profiles exercise signed updates, forks, encrypted backups, recovery, seeder restarts and automatic sync over real WebRTC with the HTTP server shut down. A loopback tracker handles test offers and answers. Use `corepack yarn preview` to try the app.

The same suite pushes from the command line to a local repository host and opens the result in new browser profiles. After a build, `node scripts/test-browser.js --host-only` runs just that part.

After a normal build, `corepack yarn test:reviews` runs just the review scenarios from that suite. It checks the two-tab demo, a queued submission, change requests, concurrent reviews, interrupted commits, Git synchronization, independent forks and a public maintainer’s integration branch. With Seedit available it also checks a translation through two seeder restarts and verifies the accepted one-line diff using native Git.

## Documents

| Document | Contents |
| --- | --- |
| [Product plan](docs/product-plan.md) | The first projects, contribution workflow, adoption experiments and launch criteria |
| [Launching GitCommons](docs/launch.md) | What must be true before an announcement, similar projects, and honest answers to likely questions |
| [Discovery and providers](docs/discovery-and-providers.md) | How stars, follows, feeds, search and CI can work with services anyone can replace, and why directories and passes are not needed yet |
| [Patch inbox](docs/patch-inbox.md) | Maintainer setup, signed reviews, peer availability and pilot limits |
| [Repository host](docs/git-host.md) | Signed pushes, clone addresses, browser delivery, provider choice and limits for an always-on host |
| [architecture-brief.md](architecture-brief.md) | A second architecture synthesis covering project pages, identity, discussions, issues, CI and a minimal prototype |
| [radicle-research.md](radicle-research.md) | A deep dive on Radicle: its peer-to-peer architecture, Collaborative Objects, CI broker, social-layer gap and collaboration options |
| [master-plan-context.md](master-plan-context.md) | The relevant Bitsocial master plan phases and the protocol primitives this project depends on |
| [funded-issues.md](funded-issues.md) | A plan for funded issues and agent bounties paid out on signed merges, and how project tokens relate to Bitsocial Chain community tokens |
| [design/logo](design/logo/README.md) | The logo, its files and how it is built |

## The idea in one paragraph

GitHub is three products stacked together: a **code host** (git), a **collaboration layer** (issues, pull requests, discussions, reviews) and a **social network** (profiles, follows, stars, feeds, Explore, Sponsors). The social network is what makes open source thrive, through reputation, discovery and network effects, and it is the part nobody has decentralized well. [Radicle](https://radicle.dev/) decentralizes the code and collaboration layers (git replicated peer to peer, issues and PRs as signed git objects) but has almost no social layer, and its onboarding asks every user to run a node. Bitsocial has spent its entire existence building the decentralized social layer Radicle lacks: profiles, communities, feeds, discovery, anti-spam, and non-custodial RPC so that normal users never have to run a server. So the thesis is simple:

> **Decentralized GitHub = a code-collaboration layer (Radicle-style, git over p2p) plus Bitsocial's social, community, profile and discovery layer, running on profile nodes (Phase 2), served to most users via Forge RPC, with a competitive marketplace of CI runner services instead of one mandatory CI.**

Each developer's profile is a Bitsocial full node (a "profile node"). Most are hosted via public RPC (Forge RPC) so people don't have to self-host, and anyone can move to their own node at any time. Each repo's Discussions tab is a Bitsocial community. CI, GitHub's most important lock-in, becomes a set of competing runner services reachable over public RPC.

## The original vision

Tom, 2026-06-02:

> What if we could decentralize GitHub too? At Phase 5 of the master plan. Maybe it would be like Radicle but with the "Discussion" tab on GitHub being a Bitsocial community — so a pure p2p Bitsocial node. Also there would be profiles like on GitHub, so **profile nodes** (which we imagine we'll have during Phase 3 [now Phase 2]), so each profile is a Bitsocial full node, most of them via public RPC (**Forge RPC**).
>
> Also to decentralize CI — which is probably GitHub's most important feature — we'd probably use **centralized CI runner services via public RPC**, but the difference with GitHub is that on GitHub you're forced to use theirs, whereas on our GitHub-alternative Bitsocial client you'd be able to use **any CI runner service via public RPC, so there will be competition**.
>
> Most importantly, the social layer of GitHub is very good and valuable for open source to thrive, so Bitsocial can decentralize that fully. We could probably do a **hybrid, maybe even collab with Radicle**, who knows. It's not possible before Phase 3 [now Phase 2] at least, since it would require profile nodes as well as public RPC.

Everything below is research and structure built on top of that.

## Why GitHub's social layer is the real prize

You can already self-host git (Gitea, GitLab, cgit) and you can already replicate git peer to peer (Radicle). What has never been decentralized is the social graph of open source:

- **Profiles and reputation.** A developer's identity, contribution history and credibility.
- **Following, stars, feeds.** How people discover what to work on and whom to trust.
- **Explore, Trending, Topics.** How projects find contributors and users. The Bitsocial workspace already has a `github-explore-bitsocial-topic/` repo, a fork of GitHub's Explore and Topics data.
- **Discussions.** The open-ended community conversation around a project, separate from issues.
- **Sponsors.** Funding flowing to maintainers.

This is the layer Bitsocial is built to decentralize. Bitsocial communities, profiles, follows, feeds, discovery services, tipping, awards and anti-spam challenges map almost one-to-one onto GitHub's social surfaces. Code hosting is the solved problem: git is already content-addressed, and Radicle already did the p2p replication. The social part is where Bitsocial is uniquely positioned, and where a centralized incumbent is most vulnerable, because a captured social layer is what platform lock-in is made of.

## Where this fits in the master plan

The full text and dependency analysis are in [master-plan-context.md](master-plan-context.md).

| Phase | What it delivers | What it means here |
| --- | --- | --- |
| 1 | Decentralized imageboards and forums (5chan, Seedit) and the first non-custodial RPC service (Forge). In progress | Public RPC makes always-on p2p communities practical from mobile |
| 2 | The flagship profile-based app: profiles, follows, feeds, communities and profile nodes | **The unlock.** GitHub-style profiles are profile nodes; without them there is no decentralized GitHub |
| 3 | Bitsocial Network: appchain financial rails (`.bso` domains, tipping, awards, monetization) | Funds a Sponsors equivalent and grants |
| 4 | Infrastructure pluralism: competing RPCs, media hosts, discovery, moderation and profile-node hosting | The CI runner marketplace is this model applied to compute |
| 5 | The long tail of clients, including tools that make existing communities easier to run | A developer-collaboration client lives here |

So this is a Phase 5 client that is only possible because of Phase 2's profile nodes and RPC, and is economically shaped by Phase 4's service competition.

It is technically more than a social client. It is a collaboration client, but it is built entirely from primitives the first four phases already produce: profile nodes, communities, public RPC, competing services and financial rails. It needs no new protocol; it needs the protocol to exist.

## Radicle: the only existing pure-p2p forge

The full deep dive is in [radicle-research.md](radicle-research.md).

**Radicle is pure p2p, not federated.** Its current protocol, Heartwood, has "no clients or servers, only nodes", and every user runs one. Nodes are identified by public keys and replicate git repos via a gossip protocol plus git's own protocol. There are no instances or accounts as in ActivityPub. What looks federated is seed nodes: always-on nodes that keep repos available, the role Bitsocial calls a seeder or full node. That is structurally close to Bitsocial.

What Radicle does well, and should not be reinvented:

- **Git-over-p2p replication** that works. This is hard, and they have shipped it.
- **Collaborative Objects (COBs).** Issues, patches (their PRs) and reviews stored as signed git objects using CRDTs, offline-capable and independently verifiable.
- **Self-certifying repos** with per-repo delegates and a signature threshold, a built-in multisig-style governance for who can authorize changes.
- **A CI broker spec** (see [Decentralized CI](#decentralized-ci)).

Where Radicle is weak, and Bitsocial is strong:

- **Identity is bare.** A public key plus an optional, non-unique alias. No rich profile, social graph or reputation surface.
- **No consumer social layer.** COBs are great for code, but there is no following, feeds, Explore or Discussions-as-community experience for people.
- **High onboarding friction.** Every user runs a node. There is no mainstream non-custodial hosted path, which is what Bitsocial's Forge RPC provides.
- **Niche adoption.** Strong tech, small user base.

Radicle has a code layer and no social layer. Bitsocial has a social layer and no code layer.

## Proposed architecture

### The mapping

| GitHub feature | Centralized today | Decentralized on Bitsocial |
| --- | --- | --- |
| **Profile** (repos, followers, contribution graph) | GitHub account | A **profile node**: a Bitsocial full node (Phase 2). Identity is a keypair. Served via Forge RPC for people who don't self-host; movable to your own machine at any time |
| **Code and repo hosting** | GitHub servers | Git objects replicated p2p. Git is already a content-addressed Merkle DAG, so it fits either Radicle's Heartwood (gossip plus git) or Bitsocial's IPFS content-addressing. Seeded by profile nodes, Forge and competing seeders |
| **Discussions tab** | GitHub Discussions | **A Bitsocial community**: pure p2p, the primitive 5chan and Seedit already ship |
| **Issues** | GitHub Issues | Radicle COBs, or Bitsocial threads attached to the repo's community |
| **Pull requests** | GitHub PRs | Radicle patches (COBs) for merge mechanics; Bitsocial threads for review and discussion |
| **Stars, follows, feed, notifications** | GitHub social graph | Bitsocial's native social graph (flagship-app primitives, Phase 2) |
| **Achievements** | GitHub decides the rules and who gets credit | Calculated by each app from signed roles and contributions (see [Achievements and credit](#achievements-and-credit)) |
| **Explore, Trending, Topics** | GitHub Explore | Competing Bitsocial discovery and indexing services (Phase 4). The `github-explore-bitsocial-topic` data is a head start |
| **CI/CD (Actions)** | GitHub Actions: mandatory, theirs only | **Competing CI runner services over public RPC**: use any provider (see [Decentralized CI](#decentralized-ci)) |
| **Packages and releases** | GitHub Packages | Content-addressed artifacts seeded p2p, plus competing media hosts (Phase 4) |
| **Sponsors and funding** | GitHub Sponsors | Tipping and awards, Bitsocial Network rails (Phase 3) and decentralized grants (Phase 4 and 5) |
| **Org and governance** | GitHub org and permissions | Radicle per-repo delegates and threshold, plus Bitsocial community ownership (keypair-controlled) |

### The code layer

There are three options, and the choice is a real decision for build time.

| Option | How | Trade-off |
| --- | --- | --- |
| 1. Adopt Radicle for code | Use Heartwood (or a fork) for repo replication, patches and issues. Wrap it in a Bitsocial client that adds profiles, Discussions as communities, feeds, discovery and RPC onboarding. Bridge Radicle node keys to Bitsocial profile-node keys | Least reinvention, fastest to a real forge |
| 2. Build git-on-IPFS natively | Store git objects via IPFS content-addressing, discover via HTTP routers, seed like any community. Reimplement patches and issues as Bitsocial content types | Most cohesive with the existing stack, but it reinvents Radicle's git-over-p2p work. It is also the only option where Bitsocial's content-fade model would touch code, so a durable pinned-seeding tier would have to be built (see [Open questions](#open-questions)) |
| 3. Bridge and collaborate with Radicle | Treat Radicle as the code substrate and Bitsocial as the social substrate, with an explicit interop layer, and talk to Radworks | Potentially grant-fundable and mutually beneficial. Radworks ran an open RFP for CI integrations, so it wants integrators |

**Lean:** don't reinvent git over p2p (option 1 or 3), and own the social layer outright, since that is the differentiated and defensible part. Decide at build time, based on how Heartwood has evolved by then.

### Decentralized CI

This is the sharpest part of the idea.

| | How CI works |
| --- | --- |
| **GitHub** | CI (Actions) is bundled, and you are locked into GitHub's runners and billing. It is arguably GitHub's deepest lock-in |
| **Radicle** | CI is self-hosted per node. A broker listens for repo-change events on your node and launches adapters (Concourse, a generic webhook adapter, or the standalone "Ambient" adapter). Sovereign, but high-friction and with no marketplace |
| **GitCommons** | CI runner services compete via public RPC, like Bitsocial's non-custodial community-hosting RPC model. A repo, or its delegates, points at one or more runner services. Anyone can offer one, and they compete on price, speed, hardware (GPU, ARM, large runners), trust model and policy |

The hard part of someone else running your CI is trusting the result:

- Runners return **signed attestations** of build and test results.
- **Reproducible builds** let anyone independently re-verify a result.
- Delegates can require **N-of-M independent runners to agree** before a green check counts toward a merge. This generalizes Radicle's "delegates run CI to gain merge confidence" into a market of runners, and makes trust a tunable policy instead of a platform decree.
- Runners that want to sell stronger guarantees can offer hardened execution (TEEs).

This is Phase 4's infrastructure pluralism applied to compute. CI is one more service category beside RPCs, media hosts and discovery services.

### Identity and anti-spam

Bitsocial already solves both.

- **Identity.** One keypair is your profile node and your Radicle-style code identity. Bitsocial already treats identity as keypair-controlled and portable. Radicle already maps Node ID = Peer ID = Public Key and supports DID compatibility, so unification is plausible.
- **Spam on public repos.** Issue and PR spam is a real GitHub pain, and Bitsocial's per-community challenge model maps directly onto it. A repo can require a challenge (captcha, rate limit, token gate, allowlist, payment, custom code) before an outside identity can open an issue or submit a patch. Challenges are local and operator-defined, with no platform-level super-admin.

### Achievements and credit

GitHub's Starstruck badge rewards the stars on "a repository you created". For a repo owned by an organization, it [appears to go to whoever created the repo](https://github.com/miniex/who-gets-the-starstruck), and that can't be changed later. If someone creates a repo with only a license file and another person builds and maintains the project for years, the first person gets the credit, even after leaving. GitHub alone sets the rule and holds the records, so the maintainer has nowhere else to go.

Moving the same rule to a p2p network would repeat the mistake. GitCommons should do this instead:

- **Creating a repo earns nothing.** It is a historical fact, like the first commit.
- **Credit follows signed roles.** The project's delegates sign who maintains it and from when, and that person accepts with their own key. When someone leaves, the role gets an end date, and they keep the credit for the time they worked.
- **Several people can earn the same milestone.** Every maintainer active when a project reaches it is credited, with their role and contributions shown.
- **Achievements are calculated, not granted.** Each one links to the signed records behind it, so anyone can check it. Apps can use different rules on the same records.
- **No single key owns a project.** Delegates and a signature threshold let a project replace someone who leaves or loses their key.

Badges can wait, but signed roles should come early. They are hard to add later, and they also decide who can merge and release.

Two problems remain. Stars are cheap to fake when anyone can create keys, so raw star counts can't drive achievements, and each app has to weigh them. And when maintainers disagree about credit, no neutral authority settles it: apps can show the competing signed claims, or the project can fork.

### GitHub mirroring as the onboarding path

Asking a project to migrate is the hardest sell. Asking it to mirror costs nothing: the repository stays on GitHub, a mirror keeps a p2p copy in sync, and the team keeps pushing where it already pushes. [open-git](https://open-git.com/home), a self-hosted (not decentralized) code host, leads its pitch with this, and the idea transfers directly.

- **No migration step.** It is plain git on both ends, so every commit, branch and tag is identical. Stopping the mirror loses nothing, because the repository is whole in both places.
- **The social layer arrives first.** A mirrored repo gets a project page, a Discussions community and profile links on day one, before anyone moves issues, pull requests or CI.
- **Mirrors are one more replaceable service.** A mirror can run on the maintainer's own node or be offered over public RPC by competing providers, like seeders and CI runners.
- **One side is canonical per ref.** Two-way sync needs a rule for diverging pushes. The simplest is fast-forward only, with GitHub canonical until the maintainers flip it. The flip is the actual migration, and by then it is a setting, not a project.
- **Code first.** Mirroring refs is easy. Mirroring issues and pull requests means two canonical states (see [Open questions](#open-questions)), so those stay on GitHub until a project switches.

### Agent session records that travel with the code

A growing share of commits is written by coding agents, and review then depends on what the agent was told as much as on the diff. open-git captures the agent session (prompts, transcript, tool calls) and stores it on a metadata branch inside the repository, in a format compatible with [Entire](https://entire.io), then shows it in the pull request timeline.

This fits a p2p forge better than a hosted one, because a metadata branch is ordinary git data:

- It replicates with the repository over the code layer, so no forge database holds the record and no provider can withhold it.
- It can be signed by the same key as the commits, so "this agent session produced this commit" is verifiable by anyone.
- Any client can render it. A client that ignores the branch still works.

Session transcripts can contain secrets and private context, so capture should be opt-in per repository and off by default for public ones, as open-git does.

## Collaborating with Radicle

There is a concrete hook for collaboration. **Radworks** (Radicle's funding DAO, formerly Radicle DAO, backed by the RAD token treasury) funds ecosystem work via grants and has issued open RFPs, including for CI integrations. A Bitsocial social and onboarding layer on top of Radicle's code substrate is:

- **Complementary, not competitive.** Bitsocial brings the social layer and mainstream RPC onboarding Radicle lacks; Radicle brings the git-over-p2p substrate and COBs Bitsocial would otherwise reinvent.
- **Potentially grant-fundable** through Radworks.
- **A way to bootstrap a network.** Existing Radicle repos could appear in the Bitsocial client on day one.

This is worth a conversation before committing to a fully native build. The decision can wait until Phase 2 to 5; the ecosystem will have moved by then.

## Open questions

These are the hard problems to settle at build time.

1. **Durability is the code layer's job, not Bitsocial's.** Bitsocial's "old content can fade" trade-off applies only to Bitsocial-hosted content, which is the social layer (discussions, profiles, feeds), where fade is normal social-media behavior. Code never lives in Bitsocial. It lives on the Radicle or git-over-p2p layer, which is built for durability: git keeps full history in every clone, and seed nodes keep it available. Durability only becomes this project's problem under [option 2](#the-code-layer), git-on-IPFS, which is an argument against that option. A rare long-lived discussion that deserves code-like permanence, such as a design rationale or an accepted answer, could be pinned with the same code-layer durability.
2. **CI result trust.** Signed attestations, reproducible builds, N-of-M runner consensus and optional TEEs (see [Decentralized CI](#decentralized-ci)). What is the default policy, and who sets it per repo?
3. **Code layer choice.** Adopt Radicle, build git-on-IPFS, or bridge (see [The code layer](#the-code-layer))?
4. **Identity unification.** One key across the Bitsocial profile node, the Radicle code identity and a DID? How do key rotation and recovery work for a developer identity people depend on?
5. **Code search at scale.** Search is heavy and centralizing by nature. It is likely a competing indexing-service category (Phase 4), not a protocol feature.
6. **Large binaries, LFS and release artifacts.** Content-addressed storage plus competing media hosts, but it needs a real design.
7. **Funding the commons.** Who pays for durable seeding and CI for unfunded open source? Candidates are Bitsocial Network rails, Sponsors and decentralized grants (Phase 3, 4 and 5).
8. **Scope of v1.** A read-only mirror plus Discussions first, or full collaboration from the start? (See [A staged path](#a-staged-path).)

## A staged path

This is the original architecture sequence. The [product plan](docs/product-plan.md) sets the current order of work and puts public projects and contributions first.

Pieces can ship as the protocol matures, instead of waiting for everything.

| Stage | Needs | What ships |
| --- | --- | --- |
| **v0: Discussions** | Nothing new | A Bitsocial community attachable to any existing repo, even a GitHub or Radicle one, as its Discussions. The social layer is buildable earliest and is valuable on its own |
| **v1: Profiles** | Phase 2 | Profile nodes show a developer's repos and activity (mirrored, read-only), with follows and feeds |
| **v2: Real p2p repos** | A code-layer decision | Radicle or git-on-IPFS, with patches and issues. Existing projects arrive through [GitHub mirroring](#github-mirroring-as-the-onboarding-path) instead of a migration, and [agent session records](#agent-session-records-that-travel-with-the-code) ride along as a metadata branch |
| **v3: CI marketplace** | Phase 4 economics | Competing runner services over public RPC, with the trust model above |
| **v4: Sponsors and grants** | Phase 3 rails | Funding flows to maintainers, and to durable seeding and CI for the commons |

## Naming

The working name is **GitCommons**: the shared place for git that nobody owns. It is descriptive (git), it states the difference from GitHub (a commons has no owner, a hub has one), and it reads as the universal place for code, not as a niche alternative.

**Bitsocial Forge** already names the operator and RPC service, so "forge" stays out of the product name.

The name uses "Git", which is a trademark of the Git project. The project is fully decentralized and GPL-3.0-or-later free software, so the name is used for now, and it can change if the Git project ever objects.

## Prerequisites

Before this is buildable, the network needs:

- [ ] **Profile nodes** (Phase 2): the flagship profile-based client and profile-node infrastructure shipped.
- [ ] **Public and Forge RPC at scale** (Phase 2): non-custodial hosted nodes, so developers don't have to self-host.
- [ ] **A competing-services economy** (Phase 4): the marketplace pattern that makes the CI runner market real.
- [ ] **Bitsocial Network rails** (Phase 3): for Sponsors, grants and durable-seeding funding. Nice to have, not strictly blocking v0 to v2.
- [ ] **A code-layer decision**: adopt or bridge Radicle, or build git-on-IPFS natively.
- [ ] **A code-layer durability tier**: handled by the code layer (Radicle or git seed nodes), not by Bitsocial. It only needs solving under git-on-IPFS.

## License

[GPL-3.0-or-later](LICENSE)
