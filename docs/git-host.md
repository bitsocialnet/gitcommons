# Repository host

A repository host is an always-on machine that accepts signed pushes, serves `git clone` and keeps a repository reachable by browsers after every tab is closed. It stores what the publisher signed. It never holds a signing key, and anyone can run one with the same command.

This is a design with a working localhost prototype. Nothing is deployed. [Try the prototype](#try-it-on-localhost) or see [what is missing before a public host](#before-a-public-host).

## Decisions

| Question | Decision |
| --- | --- |
| Who authorizes a push | The publisher's signature on the new revision. A `git-remote-gitcommons` helper signs on the developer's machine and uploads the signed bundle. |
| What a URL names | A publisher key, then a name under that key. No route resolves a name alone. |
| How browsers read | HTTPS first, with the checks used for a peer transfer. WebRTC stays available through the same process. |
| Who can host | Anyone. The app has a default, custom or off setting. The host has one code path for every operator. |
| What limits use | The existing bundle limits, a publisher allowlist, and quotas per publisher and per host. |

## 1. Authorizing a push

Every GitCommons revision already carries an Ed25519 signature over the repository name, branch, publisher key, revision number, Git commit, and the size and SHA-256 of the bundle. A host can check that signature without any account or shared secret.

| | Signing helper | Smart HTTP receive-pack, then sign |
| --- | --- | --- |
| Command | `git push`, after installing one executable | `git push`, then a second command or a browser visit |
| Credential sent to the host | None. The signature is the authorization | A password, token or SSH key that the host can misuse |
| What the publisher signs | Bytes built and checked on their machine | Bytes the host assembled, which have to be downloaded and checked first |
| Between push and signature | No gap. One request carries both | The host holds an unsigned tip that browsers must refuse and clones might serve |
| Moving to another host | Upload the same signed revision | Create a credential there and sign again |
| Install cost | Node and the helper | None for the push itself |

**Recommendation: the helper.** The second design puts a weaker credential in front of a stronger one, and a push that succeeds in Git can still be missing in GitCommons. Git's own signed pushes (`git push --signed`) do not close that gap: the certificate signs a ref update, not the bundle digest that browsers and seeders check.

The helper handles `gitcommons::https://…` remotes, so `git push`, `git pull` and `git clone` keep their usual meaning.

1. It reads the host's current signed revision and checks it against the key in the URL.
2. It packs the new commits, appends them to the previous bundle and runs the same verification a browser runs. Appending keeps earlier compressed records in place, so followers download only what is new.
3. It records the revision number it is about to use, signs, and uploads the signed line followed by the missing bytes.
4. The host verifies the signature before reading the body, rebuilds the bundle, and checks the digest, every Git object and that the previous commit is still in the history. Then it replaces its copy in one rename.

The host applies these rules to every upload, whoever sends it.

| Upload | Result |
| --- | --- |
| Signed by another key, or altered after signing | Refused, `403` |
| An older revision, or a different revision with the same number | Refused, `409` |
| History that drops the published commit | Refused, `422` |
| Damaged, incomplete or oversized data | Refused, `400` or `422` |
| The revision it already has | Accepted, nothing changes |

A plain `git push https://…` is refused with instructions for installing the helper.

**The signature is enough to upload.** Anyone holding a signed revision can give it to a host, as anyone with an invite can already reshare a repository. They can only reproduce what the publisher signed, and cannot move it backwards. This lets a follower rescue a repository onto a new host. The cost is that a publisher cannot prevent a copy from appearing on a host that accepts their key.

**Keys.** The browser creates one key per repository. The helper creates one key per person and signs any number of repositories with it, because the repository name is part of every signature. That gives a developer one address to share and gives a host one key to allow. The key is a PKCS #8 file readable only by its owner, like an unencrypted SSH key.

## 2. Cloning and trust

```text
https://host.example/<publisher key>/alice/grove.git
```

The 64-character key is part of the path. A host has no route for `alice/grove` alone, does not list repositories, and stores two publishers' `alice/grove` separately. A name that itself ends in `.git` cannot be hosted, because Git's own addresses use that ending.

The three ways to read a repository check different things.

| Reader | Checks the publisher's signature |
| --- | --- |
| `git clone https://…` | No. Git checks object hashes. The host is trusted to report the right commit |
| `git clone gitcommons::https://…` | Yes. The helper verifies the signed commit against the key in the URL, then asks Git for exactly that commit. It refuses a revision older than one it has seen |
| GitCommons in a browser | Yes, along with the bundle digest, every object and the history |

Plain Git cannot check the signature, so the host must not be presented as proof of authorship to someone who clones without the helper. A signature shows continuity with a key. It does not show who owns the name.

Readable addresses can come later from a name the client resolves itself, such as a `.bso` name with a publisher key record. A host must not assign them.

## 3. Branches and tags

A repository has one default branch, and can also publish other branches and tags. `git push origin main v1.0` and `git push --tags` publish everything they name as one signed revision.

### Signed format

A repository with one branch and no tags keeps the format it has today, `gitcommons/branch/2`, so older apps can still open it. The first extra branch or tag switches it to `gitcommons/repository/1`. It never switches back.

```text
["gitcommons/repository/1", repo, default branch, publisher key, room secret, revision,
 default branch commit, refs, refsSince, recordsSince, bundle SHA-256, bundle size, signature]
```

| Field | Meaning |
| --- | --- |
| `refs` | SHA-256 of the list of every branch and tag |
| `refsSince` | The first revision after which no branch or tag was deleted |
| `recordsSince` | The first revision after which the bundle only grew at its end |

A key restored from a backup adds its certificate, as before, and uses the name `gitcommons/recovered-repository/1`.

**The list is signed by its digest.** The signed line stays under 400 characters plus names, so invites and backups do not grow with the number of tags. The list needs no file of its own, because every Git bundle already starts with one. Its text is exactly what `git show-ref --dereference` prints, in Git's own order:

```text
<commit> refs/heads/main
<tag object> refs/tags/v1.0
<commit> refs/tags/v1.0^{}
```

A reader with the bundle rebuilds the list from the objects. The helper reads the list alone from `/refs/<sha256>` and compares its digest, so a host cannot hide, add or change a name.

**The default branch is part of the repository's identity.** It is the same field as the one branch in the older format. Patch inboxes, recovery certificates and invites depend on it, so it cannot change after the first push.

### Rules for updates

The helper, the host and every saved copy apply the same rules. `--force` does not change them.

| Change | Result |
| --- | --- |
| A new branch or tag | Accepted |
| A branch moves forward | Accepted |
| A branch loses published commits | Refused |
| A tag points to something else | Refused |
| Another branch or a tag is deleted | Accepted as a new revision, with `refsSince` set to it |
| The default branch is deleted | Refused |
| A name disappears without a new `refsSince` | Refused |
| The older format after the newer one | Refused |

A deleted name can be used again. Otherwise a mistaken tag or a rebased topic branch would block its name forever. Someone whose copy is older than the deletion cannot tell a reused name from a moved one, so `refsSince` tells them that names may have changed since their copy. The default branch is checked in every case. Git keeps a tag that a clone already has.

Deleting a name also removes the objects that only it reached. When there are any, the helper rebuilds the bundle and sets `recordsSince`, and followers download it in full once. Deleting a merged branch keeps the bundle's records.

### Limits

- 2,000 branches and tags, with a list of up to 256 KiB and names of up to 1,024 bytes. The limits for bundles and objects cover all of them together.
- Tags must lead to a commit, directly or through up to 8 tag objects. Git also allows tags on files and directories, which are refused.
- Notes, pull request refs and other namespaces are refused.
- Tag objects are stored byte for byte, so `git tag -v` still works on a clone. GitCommons does not check or show those signatures.

### Older apps

An older app or helper stops at the format name with "Expected a signed GitCommons branch." and keeps the copy it has. Someone following a repository from an open tab of an older app gets no updates until they reload. From this version on, an unknown format says that GitCommons needs an update.

### Links

`#/alice/grove/files/tag:v1.0/README.md` and `#/alice/grove/history/branch:next` follow a name. Slashes inside a name are written as `%2F`. Git does not allow `:` in names, so these cannot be confused with a commit. Links to a commit work for every published branch and tag. Patches still go to the default branch, so files opened from another branch or a tag are read-only.

## 4. Serving browsers

| Request | Response |
| --- | --- |
| `GET /<key>/<owner>/<repo>/branch` | The signed revision, never cached |
| `GET /<key>/<owner>/<repo>/refs/<sha256>` | The signed list of branches and tags, immutable |
| `GET /<key>/<owner>/<repo>/bundles/<sha256>` | The signed bundle, immutable, with byte ranges |
| `PUT /<key>/<owner>/<repo>` | Upload a signed revision |
| `GET /<key>/<owner>/<repo>.git/…` | Git's own read-only smart HTTP |

**HTTPS is the default path.** It needs no tracker, STUN or peer negotiation and it works behind firewalls that block WebRTC. A browser with an older copy asks for the bundle header and the bytes after the records it already has, using two ordinary range requests. The result goes through the same worker as a peer transfer, so a host cannot substitute a key, a commit or a file. All reads allow any origin and use no cookies, so any GitCommons installation can use any host.

**WebRTC reuses the seeder.** With `--peers`, the host joins each repository's existing room, serves it and follows signed updates. Existing invites keep working, and a repository published from a browser reaches the host without an upload. Each room keeps a tracker subscription and an open connection offer, so this suits a personal host with a few repositories. The option stops at 16.

The signed revision contains the room secret used in peer invites. **Publishing to a host makes the repository and its invite public.**

## 5. Choosing a host

**Settings → Repository host** sits next to the other replaceable services and is stored with them in the browser. It offers three choices.

- **Default**, an empty field, uses the host set by `VITE_GIT_HOST_URL` when the site was built. No default exists yet, so an ordinary build shows that none is configured.
- **Custom** takes any HTTPS origin, or HTTP on `localhost` and `127.0.0.1`. The page's security policy allows nothing else.
- **Off**, the cleared checkbox, removes host actions and stops host links from contacting anything. It keeps a custom address for later. Peer transfers keep working.

The chosen host is where **Publish to host** sends a repository and where an existing copy looks for updates. A host link names its own host, and the page shows that host and the publisher key before downloading the repository.

The default host has no special position.

- The app and helper have no host names in their logic. They depend only on the routes above.
- Every host runs the same `corepack yarn host`. A paid or managed host may add billing in front of it, but cannot add a route that the app needs.
- The signature covers the publisher, not the host. The same revision is valid on several hosts, and moving means pushing to a different URL.

## 6. Limits, abuse and deletion

| Limit | Value | Where it applies |
| --- | --- | --- |
| Bundle | 128 MiB | Checked in the signed line, before the upload |
| Object | 64 MiB | Existing verifier |
| Objects per repository | 150,000 | Existing verifier |
| Expanded history | 4 GiB | Existing verifier |
| Verification | 180 seconds, one at a time | Separate thread, stopped when it runs over |
| Uploads in progress | 4 | Counted after the signature check. Later ones get `503` |
| Git clone processes | 16, for 10 minutes each | Later ones get `503` |
| Per publisher | 1 GiB, `--quota` | Before the upload |
| Per host | 10 GiB, `--capacity` | Before the upload |

Quotas count bundle bytes. The host also keeps a Git copy of the current and previous revision for clones, so plan for about three times that on disk.

**Admission.** Keys are free, so a per-key quota does not limit someone who makes many keys. A host therefore refuses every upload unless the operator names the publisher with `--allow <key>` or starts it with `--open`. A public host needs a real admission step, such as a Bitsocial account or payment, plus per-address rate limits at its proxy.

**Deleting a whole repository is designed but not built.** `git push --delete` removes a branch or tag, never the repository. Removing that should sign a statement naming the host, the repository and the last revision. The host then deletes the files and keeps that revision number, because the signature alone authorizes uploads and an old copy could otherwise be uploaded again. A newer revision would publish the repository again. An operator needs a separate block that the publisher cannot lift. Neither can recall copies that peers already hold.

In the prototype an operator stops the host, deletes `<store>/<key>/<owner>/<repo>` and starts it without that key.

## Try it on localhost

Use a checkout with dependencies installed. Put the helper on your path once.

```sh
ln -s "$PWD/bin/git-remote-gitcommons" ~/.local/bin/
```

Print your publisher key. The first run creates it in `~/.config/gitcommons`.

```sh
git-remote-gitcommons key
```

Start a host for that key.

```sh
corepack yarn host --store ~/gc-host --allow <key>
```

Push from any Git repository, then clone it without the helper.

```sh
git remote add gitcommons gitcommons::http://127.0.0.1:8420/<key>/alice/grove
git push gitcommons main
git clone http://127.0.0.1:8420/<key>/alice/grove.git
```

Publish a release and another branch in one push. Delete the branch when it is merged.

```sh
git tag -a v1.0 -m "First release"
git push gitcommons main v1.0 topic
git push gitcommons --delete topic
```

The first push also prints a `#/host/…` link. Append it to the address of any GitCommons installation to open the repository in a browser. Browsers block a public HTTPS site from reading a host on your own computer, or ask first, so use a local build.

`test/host.test.js` and `test/host-refs.test.js` cover pushes, clones and refused uploads. `corepack yarn test:p2p` opens a pushed repository in new browser profiles with no publisher online and switches between its branches and tags.

## Before a public host

- **Key protection and backup.** The helper's key is a plain file. Add a passphrase, and import and export the browser's `.gckey` backup so one publisher can use both. Until then, a repository created in a browser can be published to a host from the browser only.
- **Deletion of repositories and operator blocks**, as above.
- **Admission and rate limits** for a host open to strangers.
- **Install without a checkout.** The helper needs Node and this repository. Package it separately.
- **Patches.** The host does not carry the [patch inbox](patch-inbox.md). `corepack yarn seed --patches` still does.
- **Faster checks.** Each push re-checks the whole history on both sides. On a laptop with 5chan's 4,401 commits (73 MB), the first push took 12 seconds, a one-line update sent 536 bytes but took 16 seconds, and a clone took 1 second. The host used about 900 MB of memory. Checking only new objects against an already verified copy would fix this.
- **Isolation.** Run the host as its own user behind a TLS proxy. It runs Git on data that strangers signed.
