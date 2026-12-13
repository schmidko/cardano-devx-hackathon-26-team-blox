# AdaVaults

**A marketing instrument for stake pools and DReps:** pay the people who delegate
to you, in the transaction that proves they delegate.

Team Blox — Stephan Schmidt · [adavaults.com](https://adavaults.com) · preprod

## The problem

A pool or a DRep grows one way: someone decides to delegate. That decision is the
most valuable thing a delegate can give — and today there is no way to pay for it.

The tools that exist solve a different problem:

- **Snapshot and airdrop.** Someone takes a list at a moment in time, holds it,
  and sends tokens later. Between the snapshot and the payout the delegation may
  already be gone, and every round needs a script, a spreadsheet and a wallet that
  is trusted with the list.
- **"Delegate and DM us."** Trust, manual work, no proof, no scale.
- **Airdrop tools.** They pay an *address*, not a behaviour. They cannot express
  "only people who delegate to this pool", "only holders of this token", or "only
  these 200 wallets".

None of them settle in the same transaction as the proof, and every one of them
needs a server that decides who is eligible — the exact thing a claim should not
need.

## What AdaVaults does

A pool, DRep or token project funds a vault and sets **one condition**. Whoever
claims must prove that condition with the transaction that takes the money: a
delegation certificate, a token in the inputs, or a Merkle path against a root in
the vault. The claim *is* the proof, and the reward is paid in the same
transaction. There is no snapshot service, no eligibility API, and no server that
has to be trusted with a decision.

That turns a marketing budget into something a delegate can collect, and it makes
the campaign link the product: a pool posts one URL, and every delegate who opens
it can see the reward, claim it, and ends up delegated — in one signed
transaction.

### Who it is for

| Audience | What the vault buys them |
|---|---|
| **Stake pools** | "Delegate to us and claim 5 ADA" — acquisition that pays for the action, not for a promise. The claim transaction carries the delegation certificate, so the pool knows the delegation happened. |
| **DReps** | The same with a vote-delegation certificate: reach delegators, pay them for the decision, no off-chain registry of who voted for whom. |
| **Token projects** | Distribution to the people who hold a token, delegate to a pool or appear on a list — an airdrop that targets behaviour instead of a pasted address list. |
| **Communities** | Open or whitelisted giveaways with a hard cap, a time window and no custodian. |

The pool and DRep rows are the same idea applied to the two kinds of delegation;
the token row reuses the payout, the community row reuses the whitelist. What
makes it a marketing instrument is the first two: a campaign goes live today,
without asking anyone for permission and without running a backend of its own —
the vault is on chain, and the hosted app is enough to hand out the link.

### What a campaign does not buy

A claim proves a delegation **event**, not retention. Nothing on chain can stop a
claimant from re-delegating afterwards, and that is the honest trade: the pool pays
a small, capped amount for the decision to try it. The cap and the window bound the
spend; one-claim-per-key bounds it per wallet. Token gating has the same shape —
holding is checked in the claim transaction, so buying, claiming and selling is
possible. If retention or long-term holding is the goal, a whitelist (or a holding
threshold high enough to hurt) is the stronger instrument.

## How it works

A campaign is one UTxO at its own script address, identified by a one-shot NFT,
carrying an inline datum: creator, reward, reward per claim, claim cap, the keys
that already claimed, the time window, the condition, and a 32-byte Merkle root.

A claim is a transaction that spends that UTxO and proves the condition inside
itself. The claimant signs and pays the network fee (roughly 0.3–0.5 ADA, always
in ADA even when the reward is a token); the reward itself is paid in full. The
validator reads `txInfoCertificates`, `txInfoInputs` or a Merkle path and decides
on the spot. The vault is recreated with the claimant at the front of the
`claimed` list, so the state moves forward without an indexer.

| Condition | What the claim has to prove |
|---|---|
| Pool delegation | a delegation certificate to the pool, inside the transaction |
| DRep delegation | a vote-delegation certificate to the DRep |
| Token holding | an input carrying at least the required amount of the token |
| Whitelist | the claimant's key is a leaf of the Merkle root (sibling path) |
| Open | nothing — first come, first served until the cap |

Everything a claim depends on is on chain. The database holds only what a UTxO
cannot say: display names and the whitelist leaves.

### Built on contracts-library

The campaign is not a standalone script: it is wired into the
[contracts-library](https://github.com/input-output-hk/contracts-library) the
project was generated with, on both sides of the blueprint.

| Side | Package | What the campaign uses |
|---|---|---|
| On chain | `input-output-hk/contracts-library-aiken` `v0.1.0` | `settings::get_settings_datum` — every claim reads the Settings reference input and refuses when `pause_protocol` is true; `authorization::is_authorized` — the creator actions (`Close`, `WithdrawRemaining`, `UpdateRoot`) check the same credential type the library defines |
| Off chain | `@contracts-library/meshjs` `0.2.0` | launching and updating Settings (`just -f off-chain/Justfile settings-init|pause|unpause`), the `ProtocolSettings` wrapper, and the devnet E2E that presses pause and expects the claim to be refused |

Both are beta and pinned; `on-chain/aiken.toml` and `off-chain/package.json` carry
the versions and a note to bump them together. The Settings validator itself is not
in `blueprint/plutus.json` — it ships precompiled in the npm package, so the app and
the tests share one instance.

## If the app disappears

The site is a convenience, not the custodian. Split what a campaign needs:

| On chain — for as long as Cardano runs | In this deployment |
|---|---|
| the script, the vault UTxO, the reward, the condition, the claim list, the creator's authority | display names, whitelist leaves, transaction building, the UI |

Nothing in the right column can refuse a claim. The validator decides, and the
script plus its datum are public. Concretely, without adavaults.com:

**Claim.** The repository ships the same transaction builder the app uses:

```bash
# the wallet in .env signs; the provider in .env submits
node off-chain/scripts/claim-direct.mjs --address addr_test1… \
  --settings off-chain/settings.json          # devnet and preprod differ here
```

`--leaves list.json` adds the Merkle path for a whitelist campaign; a pool or DRep
campaign builds its delegation certificate on the spot; a token campaign needs the
token in the wallet. Verified on preprod against a live campaign — the claim above
was made with this script, no app involved (`676fb8a0…`).

**Creator exits.** The same script with `--action close` and then
`--action withdraw` returns the remaining reward. Both are the app's own rules —
the creator key, nothing else.

**The one piece the chain does not hold: the whitelist leaves.** Only the root is
on chain, so keep the list you pasted (or publish it with the campaign): without
it, nobody — including you — can produce a path for an allowlist campaign. Display
names are cosmetic; losing them costs a label, not a reward.

**Reading a vault without the app.** Any Blockfrost-compatible endpoint or
explorer shows the inline datum; `spec/claim-campaign.md` names every field and
every rule. The blueprint in `blueprint/plutus.json` is the script's interface, so
a different client — a script, a wallet integration, another frontend — can be
written against it without this codebase.

**What cannot happen.** No key held by this deployment can move a vault's funds.
The only administrative lever is the contracts-library Settings flag, and it can
pause claims — it cannot redirect a payout, mint a campaign, or take a reward.

## Live on preprod

Deployed with a Demeter Blockfrost port; the app runs in a container against
Postgres on the same host.

| Object | Value |
|---|---|
| Frontend | https://adavaults.com |
| Settings (contracts-library) | `addr_test1wzzan47fs0fgys2yaj0w8g6qxf4czz7pcue76ugxp5cfd4gjw6n6q` |
| Settings policy | `85d9d7c983d2824144ec9ee3a340326b810bc1c733ed71060d3096d5` |
| Settings launch tx | `d86e37afeeae5e6624f28dab7233fab50e8d850c58601f18c4858c09b8063a75` |
| Campaign NFT policies (one-shot, one per campaign) | `Open airdrop demo` `f260d95b5830fff32504494bd85755ce537b4d742001c49c6463dd58` · `Whitelist demo` `1bd6346c79218b4d9cf10bc94f2ae0e3c4f0bbe11c555881ba6b3884` · `Whitelist demo 2` `fd7ea9b164db4ba38be634a98a9640adf78cb0e1e6952b24ecd07e92` · `Pool delegation demo` `216d3e5751213bfde8ea827abee96deefcd94e91075703002dccb6c2` · `DRep delegation demo` `95c69b037c6a5d6869a4e6afe77e1a4b669e8c147595cd09e7059348` · `No-floor giveaway` `f6e519b16b8d2a09e6ab29764c4cd5998db5f250910ca2e45532ff69` |
| `Open airdrop demo` | `addr_test1wqkdtwmzs3zaww7cvnuwqq0st5qj0st4ujh9tyqkcyzqc9gw8a2u7` — floor 5 ADA |
| `Whitelist demo` | `addr_test1wr7rgh3wsyqfa2yca35y4rjk4j64kfvxdv0tx49yex9kw0q5pk044` — floor 5 ADA |
| `Whitelist demo 2` | `addr_test1wqggmtmf3htav900qd9ejjpf33v0qx68wu3cxgx9wac3eqcedpsd7` — floor 5 ADA |
| `Pool delegation demo` | `addr_test1wqkp5cqrcqg25mf35d60vxe4cvqlqvs82me5jtvp8kwjspgdjqfk6` — floor 5 ADA |
| `DRep delegation demo` | `addr_test1wrnuqnw4cxyr9s62tpm50tzdvpe0keqrn8et7smgjgckzwg9ccycn` — floor 5 ADA |
| `No-floor giveaway` | `addr_test1wplc3rdfu8ltdek0ps3h4jn3e5mxnf46pr8ty0cffl8z66gja6k8d` — floor **0** (self-serve) |
| Claim, open campaign | `f051f448bc952b96d75be90495af3e1ab7f5d71c00c5732b97a63b6a5ff5abf4` (8 → 6 ADA) |

The campaigns were recreated twice: once when the floor moved into the datum, once
when the validator started requiring the claimer's signature. Earlier deployments
of the same contracts are in the git history.

The Settings deployment record (`off-chain/settings.json`) is gitignored; it is
created per network with `just -f off-chain/Justfile settings-init` and mounted
into the container.

## Architecture

```
              ┌──────────────────────────────┐
   browser ──▶│ Next.js app (container)      │
              │  UI + routes that build      │
              │  UNSIGNED transactions       │──▶ Blockfrost-compatible API
              └──────────────┬───────────────┘        (Demeter port)
                             │
                   ┌─────────▼─────────┐        ┌──────────────────┐
                   │ Postgres          │        │ Cardano (preprod)│
                   │ names + whitelists│        │ vaults, datum,   │
                   │ per environment   │        │ claims, scripts  │
                   └───────────────────┘        └──────────────────┘
```

| Layer | Holds | Cannot |
|---|---|---|
| Chain | vault value, datum, claimed keys, conditions, Merkle root | be edited by anyone but the validator |
| Postgres | display names, whitelist leaves, partitioned by `environment` | authorise a claim: a proof is checked against the root on chain |
| Browser | wallet connection, its own campaign registry | sign anything the user did not approve |

The app never holds a signing key: routes build unsigned transactions, the wallet
signs, the route submits. The only exception is an opt-in local devnet signer
(`LOCAL_SIGNER_MNEMONIC`) so the flow is clickable on a private network where no
browser wallet can join.

## Try it

```bash
just build                                  # blueprint, off-chain dist, Next build
just test                                   # Aiken, off-chain, frontend, devnet E2E
```

Demo mode needs nothing else — no wallet, no key, no chain:

```bash
just -f frontend/Justfile dev               # http://localhost:6222
```

Chain mode, in one command, against whatever `.env` resolves to:

```bash
cp .env.example .env        # then set DEMETER_API_KEY (or BLOCKFROST_URL)
just -f frontend/Justfile dev-chain
```

The comfort store is optional; claims for pool, token and open campaigns work
without it. To enable the campaign directory and whitelist proofs:

```bash
docker compose up -d db     # postgres:16 with a volume
# DATABASE_URL=postgres://adavaults:adavaults@localhost:5432/adavaults
```

`frontend/.env.example` documents the frontend's own switches
(`NEXT_PUBLIC_CLAIM_MODE`, the provider keys) with the resolution order.

### A seeded local devnet

A fresh devnet is empty — every campaign and token is created by someone. To get a
populated app for a walkthrough, run the seed once the app is up:

```bash
just -f devnet/Justfile dev                 # 1. devnet; writes INDEXER_URL into .env
just -f off-chain/Justfile settings-init    # 2. the Settings contract (pause flag)
just -f frontend/Justfile dev-chain         # 3. the app in chain mode

just -f frontend/Justfile seed              # 4. tokens + five campaigns
```

Step 3 needs a signer, and a browser wallet cannot join a private devnet: put any
24 words into `frontend/.env.local` as `LOCAL_SIGNER_MNEMONIC` and the server signs
for you (the devnet faucet funds it). The seed script then mints two tokens and
creates an open airdrop, a no-floor giveaway, a whitelist drop, a token-reward
campaign and a token-holding campaign, printing their claim links. Running it
twice is safe: campaigns whose name already exists are skipped.

## Testing

| Suite | What it covers |
|---|---|
| `on-chain` (58 checks) | every validator rule: window, cap, pause, per-condition eligibility, continuation value, NFT, payout, close/withdraw, Merkle edge cases |
| `off-chain` (39 unit, 7 E2E) | datum and action encoding, Merkle tree, script derivation, env resolution; E2E creates, claims, closes and withdraws on a real devnet |
| `frontend` (66) | domain maths, adapters, wallet detection, Postgres store contract |

The devnet E2E tests skip when Yaci DevKit is absent, so `just test` stays green
without it. With a devnet the full run takes around ten minutes — the gift-card
pause test waits for the devnet to cross an epoch boundary — and it needs ports
8080, 8090, 10000 and 3001 free. `spec/claim-campaign.md` is the normative
description, including a coverage table for each condition.

## Repository map

```
on-chain/      Aiken: campaign (spend), campaign NFT (one-shot mint), Merkle library
off-chain/     Mesh v2: datum codecs, transaction builders, E2E tests, CLI
frontend/      Next.js app: UI, UNSIGNED-transaction routes, Postgres store
devnet/        Yaci DevKit wrapper (local chain + integration smoke test)
spec/          protocol specification and API notes
deploy/        nginx vhost for the hosted instance
blueprint/     CIP-57 blueprint produced by the on-chain build
```

### What is new, and what came from the scaffold

This repository started from `cardano-init` (first commit `967f449`) and had to
keep the generated gift-card example building. Work done during the hackathon:

- **On chain (new):** `campaign.ak` (vault + 9 claim rules + creator actions),
  `campaign_nft.ak` (one-shot identity policy), `lib/merkle.ak` (positional
  proofs), 58 Aiken checks.
- **Off chain (new):** campaign datum/redeemer codecs, Merkle root and proof
  builders, script derivation, `CampaignContract` (create, claim, close,
  withdraw, update root), devnet E2E suite, settings CLI integration.
- **Frontend (new):** the whole app — dashboard, campaign list, create form,
  claim page, token pages, wallet integration, API routes, Postgres store,
  Dockerfile, nginx vhost.
- **From the scaffold (kept, not claimed as ours):** the gift-card example, the
  contracts-library Settings integration, the Yaci devnet wrapper, the Justfile
  orchestration, the `.env` seam, and the blueprint wiring. The campaign reads that
  Settings instance in every claim (see *Built on contracts-library*) instead of
  replacing it. `spec/` and the
  component layout follow the scaffold's structure.

## Why this is a developer-experience project

The product is one use of the mechanism, not the mechanism's limit:

- The campaign validator is **one generic script**. The condition is a datum
  variant, so a new requirement is one case in `Condition` plus one branch in the
  off-chain decoder — not a new contract.
- `blueprint/plutus.json` plus `spec/claim-campaign.md` are the contract between
  components. Three independent clients already speak it: the Next.js app, the
  seed script and `claim-direct.mjs`.
- contracts-library Settings is the only shared dependency, wired the way the
  scaffold intends: a reference input, no admin key, pause-only powers.
- `just build` and `just test` are the gate. `just test` runs the validators, the
  codecs, the frontend and a devnet round trip (create → claim → second claim →
  close → withdraw) in about ten minutes, on a machine with no chain configured.

## Security notes

- Validation is on chain. The database and the routes can refuse a claim, never
  approve a wrong one.
- The app never sees a signing key in production. The local devnet signer is
  opt-in, logs which store is active, and is absent from the hosted deployment.
- A campaign cannot be emptied by its creator while the window is open: close
  and withdraw are separate rules with their own conditions, and claims are
  one-per-key.
- Contract addresses are derived from the settings policy and the campaign NFT
  policy; the blueprint is the only channel between on-chain and off-chain code.
- The Merkle library hashes leaves before combining them, binds siblings to
  positions (no sorted pairs), and rejects wrong index, missing, extra and
  tampered siblings in its tests.
- Every campaign carries a spam floor (`min_holder_ada`): the claimer must spend
  an input of their own worth at least that much ADA. The creator sets it, 5 ADA
  is the default, `0` turns it off. It is a cost of entry, not a Sybil proof — the
  ADA returns as change, so a funded attacker can still claim; it stops scripted
  wallet farming and junk claims.

## Costs and business model

Revenue comes from the thing the protocol already does: funding campaigns.

| | |
|---|---|
| Fee | **1 % of the funded reward total**, capped at 25 ADA, **free below 100 ADA** |
| Who pays | the **campaign creator**, once, when the campaign is funded — **not** the claimant, and **not** per claim |
| When | one normal output in the create transaction; no custody, no subscription, nothing deducted at claim time |
| Examples | 100 ADA drop → free · 1,000 ADA → 10 ADA · 5,000 ADA → 25 ADA |
| Costs | one Blockfrost port, one small VPS, one Postgres ≈ 60 ADA/month |
| Break-even | ~6,000 ADA of funded rewards per month, or ~6 mid-size campaigns |

Pools and DReps pay for a campaign, not for infrastructure: the fee is small
enough that a community drop stays free, and it scales with the campaign that
benefits from it. Optional later: white-label vault pages for pools that want the
claim link on their own site — the campaign link is the marketing asset.

## Pitch

[`deploy/pitch/AdaVaults-pitch.pdf`](deploy/pitch/AdaVaults-pitch.pdf) — 11 slides:
problem, the in-transaction proof, the live preprod deployment, architecture,
evidence, and the fee model. The source is `deploy/pitch/deck.html`.

## Licence and independence

MIT (see [LICENSE](LICENSE)). This project is an independent hackathon entry by
Team Blox; it is not affiliated with, endorsed by, or sponsored by the Cardano
Foundation. "Cardano" and "ADA" are trademarks of their respective owners and are
used here only to describe the network and its currency.

## Prerequisites

| Tool | Version used | Install |
|---|---|---|
| `just` | 1.59 | `brew install just`, or `cargo install just` |
| Node.js | 24 (22+ works) | `brew install node` |
| Aiken | 1.1.24 | `curl -sSfL https://install.aiken-lang.org \| bash` |

Yaci DevKit (optional, for the devnet E2E): [devkit.yaci.xyz](https://devkit.yaci.xyz).

## Deployment

The app ships as an image and keeps no state of its own:

```bash
docker compose up -d db
docker build --build-arg NEXT_PUBLIC_CLAIM_MODE=chain -t adavaults .
docker run -d --name adavaults-web --restart unless-stopped \
  --network adavaults -p 127.0.0.1:6222:6222 \
  -v ./off-chain/settings.json:/repo/off-chain/settings.json:ro \
  --env-file .env adavaults
```

`deploy/nginx-adavaults.conf` is the vhost that fronts it; `certbot --nginx`
adds TLS. `NEXT_PUBLIC_CLAIM_MODE` is a build argument (Next inlines it), so demo
and chain images are two builds from one source.

Rows in Postgres are partitioned by `environment` (`devnet`, `preprod`,
`mainnet`), derived from the same resolution that picks the chain, so networks
cannot mix in one database. A wipe-and-redeploy of the app container loses
nothing: the volume holds the data.
