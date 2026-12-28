# Set up a patch inbox

[Try a review in two tabs](../README.md#contribute-in-the-browser) before using a real project. The local exercise keeps discovery on loopback. In the regular app, connecting or submitting starts WebRTC discovery through public WebTorrent trackers and STUN. Peers and connection services can see your network address.

## Choose who can accept

| Project | Who reviews | Where the commit goes |
| --- | --- | --- |
| Signed branch created or imported in GitCommons | Its publishing key holder | The same signed branch |
| Public project with a designated maintainer | The publisher whose public key the site pins | A separate GitCommons integration branch |
| Public project without a designated maintainer | Anyone can inspect or apply a patch | An independent fork. The submission stays open |
| Read-only Radicle or static mirror | Existing Radicle and manual workflows | Outside this inbox |

### Signed branches

Create or import the branch. [Back up the signing key](../README.md#back-up-and-restore-publishing-access) and give contributors access to the branch once through **Share with peers**. The branch identity includes its name, branch, publisher key and invite secret. Two unrelated projects called `alice/grove` have different inboxes. Anyone with the invite can read and relay patches and branch history.

Choose **Patches → Connect inbox** on the publishing device. That project continues syncing while you browse other projects and resumes on later visits to this installation. A contributor who already has the branch can submit directly from the editor. No new invite is needed as the branch advances.

### Public mirrors

Public inboxes follow the GitHub repository and branch across catalog refreshes. Anyone can read them. The temporary key used to sign downloads cannot establish maintainer identity.

1. In an unconfigured build, open the public project's **Patches** tab. Expand **Set up a review fork** and create the fork. This verifies a complete copy of the public Git bundle and creates an independent signing key in this browser. The name defaults to `review/<project>`.
2. Expand **Your review fork** and choose **Back up your publisher key**. Keep the encrypted backup and passphrase separate. If you later move to a different installation, use **Restore signing key** on that installation. A restored key can review here like the original. The exception is a key from a repository created before backups existed: only the browser that created it can review a public project.
3. The site operator verifies the public fingerprint with the intended maintainer. Copy the JSON shown under **Your review fork** into the `GITCOMMONS_MAINTAINERS` build setting. Only the 64-character public key belongs there. Never include a backup, a passphrase, a seeder file or an invite. The following example uses the GitCommons pilot. Replace the placeholder with the actual public key.

```sh
export GITCOMMONS_MAINTAINERS='{"bitsocialnet/gitcommons":"<64 lowercase hex characters>"}'
corepack yarn build
corepack yarn preview
```

4. On the configured site, the maintainer should see **Reviewing into** with their fork. Choose **Connect inbox**. Other browsers should see the maintainer fingerprint. Review from the original public project's **Patches** tab. The fork's own Patches tab is a separate inbox.
5. Confirm the result with **View commit** on the publishing device. Download the integration branch’s Git bundle to use the commit elsewhere. Updating GitHub and refreshing the public snapshot remain separate steps.

The setting accepts a JSON object with one public key per configured project among `bitsocialnet/gitcommons`, `bitsocialnet/seedit` and `bitsocialnet/5chan`. Keep it consistent across site builds and public seeders. Existing fork applications stay independent after enrollment. A change to the designated key changes which decisions are trusted. There is no automatic key rotation or reconciliation between divergent publishers. Use one active publishing device per branch.

## Keep the inbox reachable

Two open browsers are sufficient when they can reach each other. If they are online at different times, keep a third peer running. A seeder receives, verifies and stores signed messages, then offers them to later peers. It cannot sign a review. Use a separate private directory outside the web root for each project, with one process writing to it.

For a signed branch, download **Share with peers → Seed with the browser closed → Download seeder file**. Include `--patches` every time the seeder starts. On restart omit the initial file.

```sh
corepack yarn seed --store ~/gc/alice/grove ~/Downloads/alice-grove.gcseed --patches
corepack yarn seed --store ~/gc/alice/grove --patches
```

For a public mirror, use the same `GITCOMMONS_MAINTAINERS` environment setting as the site. The public inbox works independently of the Git download. No signing key or seeder file is needed.

```sh
corepack yarn seed --store ~/gc/public/gitcommons --public-patches bitsocialnet/gitcommons
```

These commands use automatic discovery. `--direct` remains a Git-only pairing mode. A firewall or NAT can still prevent a connection. The public pilots currently use `master`. A public snapshot's ordinary Git seeder serves only the snapshot unless the separate public inbox peer is running.

## Read delivery status

- **Queued on this device** means the signed patch is durable in this browser. A connected peer alone does not count as delivery.
- **A peer has a copy** means another peer listed the record in its inventory. This is a peer report. The maintainer may still be offline.
- **Changes requested** or **Accepted** requires a signed decision from the trusted key. A displayed author name is self-chosen. The key next to it identifies the signer in this project.
- **Disconnect** pauses exchange for this inbox across tabs of the same installation. It keeps the local records. Other peers may retain and redistribute anything already shared. Branch seeding has separate controls.

The header inbox shows new submissions and replies. Opening a review in a visible tab marks it read. Contributors sign with a per-project browser key, independent of Bitsocial sign-in. Returning to the same browser and site preserves the ability to revise a patch. Clearing site data can lose that key, unread state and any unshared work. The publisher backup covers the Git branch and signing authority only.

## Review and limits

Review the full diff before committing. When the original file and mode are unchanged, a patch can apply on top of intervening commits. If the file changed, request a revision based on current text. On a signed branch the contributor may need to sync first. A public contributor works against the published snapshot. If an integration branch has edited the same file, bring the public base up to date or reconcile the change in Git.

Each signed submission is immutable and gets one maintainer decision. Further edits arrive as linked revisions. The browser stores the accepted Git update and decision in one transaction. The Git commit names the contributor as author and reviewer as committer and records the submission ID in a `GitCommons-Patch` trailer. The publisher signs the branch tip and the decision. The commit itself is a regular Git commit.

The pilot supports a single regular UTF-8 file up to 1 MiB and a signed message up to 96 KiB. Use the patch download for larger proposals. Each local inbox reserves space for 256 submissions, 256 maintainer decisions and 128 independent fork replies. There is no automatic pruning, spam moderation, guaranteed delivery or server-side notification. Keep public trials small until those limits are addressed.
