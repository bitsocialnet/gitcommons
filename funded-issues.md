# Funded issues and agent bounties

A plan for letting anyone pay for an issue to be fixed, with the payment released when the project merges a fix, whether a person or an AI agent wrote it. Written 2026-12-18.

**Status: plan, not a design commitment.** No contract, fee or token is decided. Token questions belong to [Bitsocial Chain](https://github.com/bitsocialnet/bitsocial-chain), not to GitCommons.

## The idea

Balaji Srinivasan [proposed in 2020](https://x.com/balajis/status/1326313315044192256) that an open source project issue its own token: contributors earn it, and companies buy it to get features prioritized. In [December 2026](https://farcaster.xyz/balajis.eth/0xcb3d770f) he updated it for agents: people buy or stake a project's token to prioritize requests, AI agents complete them for tokens, and he notes this is more doable on GitLab or Radicle than on GitHub. [Gökhan's reply](https://farcaster.xyz/gokhan/0x6cec95bd) points to existing payment work (Drips from Radworks, Merit Systems), settling across forges, and the need to absorb a flood of bot contributions, with stablecoins alongside tokens.

The useful part does not need a token. It needs a way to pay for accepted work without a platform deciding what was accepted.

## Why GitCommons can do it

A payout depends on two facts: who wrote the change, and whether the project accepted it.

- **On Radicle** both are signed. Each patch revision is signed by its author's key. Merges are recorded by delegates, and the repository's signed identity document says which delegates count and how many must agree on the canonical branch.
- **In GitCommons repositories** the publisher key signs every update. A commit reachable from a signed update was accepted.
- **On GitHub** both facts are rows in GitHub's database. A bounty service there has to trust GitHub's API and accounts.

An AI agent is one more key sending patches. Nothing in the flow treats it differently from a person.

GitCommons already reads Radicle patches, revisions, reviews and merges in the browser, signs its own repository updates, and gives users a portable key through Bitsocial accounts. What is missing is the money: an escrow, a payout address and a release rule.

## Proposed design

Each funded issue is its own escrow. There is no pooled treasury.

1. **Fund.** Anyone deposits ETH, BSO or a stablecoin against a repository ID, an issue ID, a set of release keys with a threshold, and a deadline. Several funders can add to the same issue.
2. **Release keys.** The app copies them from the repository's delegate set (Radicle) or its publisher key (GitCommons) when the issue is funded, and shows them to the funder. The funder picks the judge by picking the project. The protocol never decides what counts as a fix.
3. **Payee.** The patch author signs a payout address with the same key that signs the patch. A fresh address per patch keeps payouts from linking all of one person's work to one wallet.
4. **Release.** The threshold of release keys signs "issue I is resolved by patch P, revision R, commit C; pay the address its author signed". The escrow verifies the signatures and pays.
5. **Refund.** If nothing is released by the deadline, each funder withdraws their share.

An open escrow doubles as a priority signal. The app can sort issues by funded amount, a fixed rule with no curator, and because unspent funds come back, funding an issue works like Balaji's stake: it pays out only if the work is delivered.

## Known problems

- **Signature verification.** Radicle and GitCommons keys are Ed25519, and Ethereum has no Ed25519 precompile, so verifying them in a contract is expensive. Options: verify in Solidity and measure the cost, or have each release key sign a one-time binding to an Ethereum key and verify that instead.
- **Delegate changes.** Keys are fixed when the issue is funded. If a project rotates delegates before releasing, the old keys must sign or the funders must re-point the escrow.
- **Self-dealing.** Maintainers can merge their own sock puppet's patch and pay it. Funders accept that risk by choosing the project. Every payout is public, so a project's history is visible before anyone funds it.
- **Bot floods.** Bounties attract automated patches, and review time is the scarce resource. Candidates: the author claims an issue before working on it, or patches from new keys carry a small refundable deposit.
- **Privacy.** A payout links a patch to an address. Follow the [Bitsocial Chain privacy rules](https://github.com/bitsocialnet/bitsocial-chain/blob/master/DESIGN.md#privacy-compatibility-is-a-design-requirement): no required `.bso` name or profile in escrow state, fresh addresses, and hashes instead of plain references where they suffice.

## Where it runs

**First, without Bitsocial Chain.** Escrows can run on Ethereum today with ETH, BSO (an Ethereum ERC-20) or stablecoins. Bounties are large and infrequent, unlike tips, so Ethereum fees are acceptable. This matches how the Bitsocial Chain [creator-token research](https://github.com/bitsocialnet/bitsocial-chain/blob/master/RESEARCH_CREATOR_TOKENS.md) suggests testing its curation half on an existing EVM chain before any token exists.

**Later, on Bitsocial Chain.** Payouts can use the chain's payment primitive, and bounty revenue becomes on-chain revenue history for the project's community.

## Project tokens

Every GitCommons project has a Bitsocial community, so Balaji's project token is a Bitsocial community token. Those follow the rules recorded in Bitsocial Chain's [ECONOMICS_DISCUSSION.md](https://github.com/bitsocialnet/bitsocial-chain/blob/master/ECONOMICS_DISCUSSION.md): monetary rules frozen at deployment, launch by batch or Dutch auction, revenue that burns at settlement, no treasury in the value path, and no mechanism that needs a judge.

- **The demand side fits.** Paying to prioritize work is revenue. A template could burn a share of it as the project's token.
- **The supply side does not, as the rules stand.** Minting tokens to contributors needs either a judge or an issuance budget, and whether any template issues at all is still open (question 19). One candidate answer: issuance weighted by bounty payouts received through on-chain escrows. Funders paid real money for that work, so it is costly to fake, apart from self-dealing.
- **Funded issues come first.** The leading answer to issuance gating (question 11) is revenue settled through a community's own contracts over time. A project's bounty history is that signal, so tokens would only reach projects that already have paying demand.
- **Treasuries.** If a template keeps a community treasury (the 51/49 model, question 12), it would be the natural bounty budget. That model is not settled.

None of this commits GitCommons to a token.

## Open questions

- Should escrows take a fee? If so, how much, and does it burn?
- Which network for the first version: Ethereum, or an existing L2?
- One payout per issue, or splits across several merged patches?
- Can a funder cancel before the deadline if no patch exists yet?
- Does running a release message format or interface create legal exposure, even though the contract holds the funds and not GitCommons? This needs legal review before launch.

## Steps

1. Define the payout-address message an author signs with a patch, with test vectors.
2. Define the release message for Radicle delegates and GitCommons publishers, with test vectors.
3. Prototype the escrow on Sepolia and measure the cost of each verification option.
4. In GitCommons, show funded amounts and deadlines on issues, and add the fund, release and refund flows.
5. Get an independent audit before mainnet.
