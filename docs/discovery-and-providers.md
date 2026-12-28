# Discovery and providers

How people should find projects without a company deciding what they see, and which outside services GitCommons may use. Written 2026-12-28. Sections marked **Today** describe the current app. The rest is a plan.

## The rule for every service

GitCommons has no company behind it, so no service gets a permanent place in it. Anything that needs an always-on machine follows the same rules.

1. **It is a setting.** The person using the app can choose another provider or turn it off.
2. **The app checks what it returns.** A provider can order, find or store signed things. It cannot create or change them.
3. **It works without it.** Losing a provider costs convenience, never a repository, a key or an identity.
4. **Settings say what it learns.** Each entry names what the provider sees about you.
5. **The interface is documented and has an open source implementation.** A default is only fair when others can replace it.

| Service | Used for | Status |
| --- | --- | --- |
| Radicle seed | Reading Radicle repositories | **Today.** Chosen in settings, with other public seeds as fallback |
| Peer trackers | Introducing browsers to each other | **Today.** Chosen in settings. Direct pairing needs none |
| Account service | Email sign-up and an encrypted copy of the key ([BSIP-26](https://github.com/bitsocialnet/BSIPs)) | **Today**, chosen in settings. The default service has not opened to this site yet |
| [Repository host](git-host.md) | `git push`, `git clone` and staying online | Localhost prototype, chosen in settings. No default host yet |
| Feed and trending | Ranking projects and activity beyond the people you follow | Planned |
| Search | Finding code and projects | Planned. Today search covers the public projects and one Radicle seed |
| CI runners | Running checks on patches | Planned |
| Graph | Star and follow totals across everyone | Planned, with [records anyone can check](#totals-come-from-a-graph-provider) |
| Media | Images in discussions and READMEs | Planned, in the way other Bitsocial apps let people choose an image host |

Bitsocial Forge may run some of these. It gets a line in the list like anyone else.

### What the app contacts

**Today.** Every connection the app makes, checked against the code on 2026-12-28. Each service also sees the visitor's network address.

| When | Service | What it learns | Can you change it? |
| --- | --- | --- | --- |
| Always | The site that serves the app | The public projects and files you open | Download the app and serve it yourself |
| Explore, a Radicle repository, Starred | `seed.radicle.at`, then `oak.radicle.garden` | The Radicle repositories you open, search for or star | Settings, with the public seeds on or off |
| Sharing, following or sending a patch | Public WebTorrent trackers | That two browsers want to meet, not what they exchange | Settings |
| The same | Google and Cloudflare STUN servers | Nothing more than the address | Not yet. **Pair directly** uses none |
| Opening a host link, or getting from or publishing to a host | The [repository host](git-host.md) in the link or in settings. There is no default yet | The repositories you open or publish, never a signing key | Settings, with hosts on or off |
| Discussions, a profile, being logged in | Bitsocial peers and their public routers, plus public Ethereum gateways that look up `.bso` and `.eth` names | The communities and profiles you read | Not yet |
| Logging in or signing up | The account service, and Cloudflare's bot check | Your email, a login secret made from your password, and an encrypted copy of your key | Settings |
| Peer-to-peer statistics | Public IP location services | The addresses of the peers on the map | Leave the panel closed |
| Report a bug | The spam check, Cloudflare's bot check, and an image host if you attach one | The report, which is public | Report somewhere else |

Images in a README come from the repository itself. An image on another site becomes a link or its description, so opening a page tells no one else about it.

## Stars and follows

### Why they matter

GitHub works as a social network because of a chain: you follow people whose judgment you trust, they star something, and it shows up for you. A popular list helps newcomers, but the people you follow are what make discovery good.

### Today

- **Star** any public project or Radicle repository. Stars are saved in this browser only, up to 200.
- **Starred** shows recent commits, issues and patches from those repositories, with what is new since the last visit. The browser reads them directly. There is no server and no account.
- Stars are not published or counted. A Radicle seed can tell which of its repositories a browser asks for.

This is useful alone, before any network exists, which is why it came first.

### Next: stars that travel with a profile

A star and a follow should be public statements signed by a person's own key and stored with their Bitsocial profile, a [BSIP-14](https://github.com/bitsocialnet/BSIPs) author community. Then any client can read them, no provider can add or remove one, and they survive GitCommons.

**Stars and follows should be one shared format for every Bitsocial app.** A follow points at a person and a star points at a thing, but both are signed the same way, stored in the same place and removed the same way. One graph provider can then serve GitCommons, the Bitsocial social app and the rest, and a follow made in one app counts in the others.

That format does not exist yet. [bitsocial-graph](https://github.com/bitsocialnet/bitsocial-graph/blob/master/DECISION.md#stars) plans it for profiles, follows and stars, and GitCommons should use it and not invent its own. **Each profile publishes its stars as one signed list, and each newer list replaces the one before.** One point is still open there: the first follow format will not require timestamps, while stars need them, as described below.

What each star in the list has to contain:

| Field | Why |
| --- | --- |
| What was starred | A Radicle ID, a GitCommons publisher key with the repository name, or the address of the original forge. **Never a bare `owner/name`**, because two people can publish the same one |
| When | To build "recently starred" and to spot bursts |

Removing a star means publishing a newer list without it.

Stars saved today identify a public project by `owner/name`. The app has to resolve them to one of the forms above before it publishes them, and ask first. Someone who starred privately did not agree to a public list.

### What appears on screen, in order

1. **"Starred by Ana and 3 others you follow."** This cannot be bought, because it only counts people the reader chose.
2. **Activity from followed developers:** projects they started, stars they gave, patches accepted.
3. **One step further out:** projects starred by several people followed by those you follow.
4. **Totals from a [graph provider](#totals-come-from-a-graph-provider),** labeled with who counted and how.

Ranking by raw totals comes last because keys are free. One person can create a thousand and star their own project. A provider can reduce that by weighing an account's age, its accepted patches and who follows it. It can publish the method. It cannot make the number objective.

### Totals come from a graph provider

A star lives in the profile of the person who gave it. Counting the stars of one project means reading every profile, which a browser cannot do. A graph provider reads them all and answers "how many".

**A provider must supply the signed records behind each count.** A number alone is not enough. With the records:

- Anyone can check that a provider did not invent a star. A valid signature shows that the person gave the star, not that it still stands: a provider could keep serving an old list after a star was removed. To check that, the app has to compare the list with the newest one in the person's profile.
- A provider that misses some can be caught, and its answer can be combined with another's. The app or provider doing this must look up the newest signed list of every person in any answer, because a provider that saw a star removed just leaves that person out. Then a removed star does not come back.
- Every answer says who counted, when, by which rules and how much of the network was read. This matches the [bitsocial-graph decision](https://github.com/bitsocialnet/bitsocial-graph/blob/master/DECISION.md#counts-and-inverse-indexing).

The app checks a sample, both the signatures and whether those lists are still the newest, or asks for the full list when someone opens it. It does not download every record to show a number.

**On screen there is one number,** from a good default. The provider is a setting that most people never open. Two honest providers with the same rules should show nearly the same raw count. They differ when they decide which accounts look fake, so a filtered count is labeled as one.

A provider can be a company, a community or a program someone runs at home. It can choose its own storage, except Bitsocial Chain, as long as it returns the same signed records. One that uses another chain should say so, because records there cannot be removed. The stars themselves live in profiles.

Later, people could pick a graph from a public list, as planned for feeds. A graph answers "who starred this". A feed decides what to show first. They are separate choices, and a feed can be built on any graph.

**View counts are different.** A star is a signed statement. A view is not, so nobody can check a view count from outside. An app that shows views has to say whose number it is.

### New people who follow nobody

This is where decentralized apps usually feel empty. Offer three starts, all optional:

- Follow maintainers of the projects already starred or copied.
- Pick from a few lists published by people, with a name on each.
- Use a feed provider, and say which one.

### Feeds

[bitsocial-feed-provider](https://github.com/bitsocialnet/bitsocial-feed-provider) already defines what is needed: a provider returns an ordered list of references, and the client loads and verifies each item. Reuse that contract with repositories, patches and releases as items. The planned Bitsocial social app uses the same approach, so one setting and one habit can serve both.

GitCommons should ship with "people I follow" as a chronological feed that needs no provider, and add ranked feeds as a choice.

## Directories

**Decision: not needed.** [BSIP-19](https://github.com/bitsocialnet/BSIPs) directories settle who gets a contested place, such as which community appears as `/biz/` when several want it. A repository has no such place. Its identity is a key, and two projects with one name can both exist.

Two cases could change this:

- **Topics.** If GitCommons gets pages such as "Databases", someone has to decide what is listed first. A directory with votes would fit there. Lists published by people, and a feed provider, are simpler and come first.
- **Readable names.** `gitcommons.org/#/alice/grove` is only unambiguous inside one site. A `.bso` name that points to a publisher key solves this without a directory.

## Passes

**Decision: not for launch.** A pass, such as one from mintpass, shows that an account cost something to create. It would sit in front of the one thing GitCommons does better than others: contributing without an account.

Passes could help later, always as a choice by whoever receives the traffic:

- A provider may count stars from pass holders separately.
- A busy project may ask for one before a stranger's patch reaches its inbox, next to free options.
- A host may accept one as a way to limit uploads.

## CI

Projects need checks before they can move, but CI does not decide whether a first contribution happens. It comes after push and reviews work.

- A project lists its runners in `gitcommons.json`. A runner has a key.
- A runner returns a signed result that names the repository, the commit, the check, the outcome and a hash of the log. The app verifies it and shows who ran it.
- Start with one open source runner that people host themselves, then let services offer the same interface for money.
- A project may require two independent runners to agree. This only helps when the build gives the same output every time.
- **Never run a stranger's patch with a project's secrets.** A runner gets the code and nothing else unless a maintainer approves that commit.

A project that stays on GitHub can keep using Actions. Showing those results on the public project page is a small first step that needs no new service.
