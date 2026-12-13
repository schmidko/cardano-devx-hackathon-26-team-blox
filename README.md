# AdaVaults

**Reward vaults that pay the people who prove they delegate — in the claim transaction itself.**

Team Blox · [adavaults.com](https://adavaults.com) · preprod

A pool, a DRep or a token project funds a vault and sets one condition. Whoever
claims must *prove* that condition with the transaction that takes the money: a
delegation certificate, a token in the inputs, or a Merkle path against a root in
the vault. There is no snapshot service, no eligibility API, and no server that
has to be trusted with a decision.

## Overview

A campaign is one UTxO at its own script address, identified by a one-shot NFT,
carrying an inline datum: creator, reward, reward per claim, claim cap, the keys
that already claimed, the time window, the condition, and a 32-byte Merkle root.

A claim is a transaction that spends that UTxO and proves the condition inside
itself. The claimant signs and pays the network fee (roughly 0.3–0.5 ADA, always
in ADA even when the reward is a token); the reward itself is paid in full. The validator reads `txInfoCertificates`, `txInfoInputs` or a Merkle path
and decides on the spot. The vault is recreated with the claimant appended, so
the state moves forward without an indexer.

| Condition | What the claim has to prove |
|---|---|
| Pool delegation | a delegation certificate to the pool, inside the transaction |
| DRep delegation | a vote-delegation certificate to the DRep |
| Token holding | an input carrying at least the required amount of the token |
| Whitelist | the claimant's key is a leaf of the Merkle root (sibling path) |
| Open | nothing — first come, first served until the cap |

Everything a claim depends on is on chain. The database holds only what a UTxO
cannot say: display names and the whitelist leaves.

## Live on preprod

Deployed with a Demeter Blockfrost port; the app runs in a container against
Postgres on the same host.

| Object | Value |
|---|---|
| Frontend | https://adavaults.com |
| Settings (contracts-library) | `addr_test1wzzan47fs0fgys2yaj0w8g6qxf4czz7pcue76ugxp5cfd4gjw6n6q` |
| Settings policy | `85d9d7c983d2824144ec9ee3a340326b810bc1c733ed71060d3096d5` |
| Settings launch tx | `d86e37afeeae5e6624f28dab7233fab50e8d850c58601f18c4858c09b8063a75` |
| Campaign NFT policies (one-shot, one per campaign) | `Open airdrop demo` `44386dbd0327f69fff45fa103194271aaa9d0a2dd9c119bcf485f83d` · `Whitelist demo` `035e3eb82c746fffbd71ab65db240f61afd49b15741672fde87eee75` · `Pool delegation demo` `f9d51807b7b37c77003d150e92cc9a91c9ac3cd0e31cfa84e9a5dc36` · `DRep delegation demo` `1e462ee4dcc35b938b53990d1334d28497d4e3a253581f8689faf474` · `No-floor giveaway` `9740f94d49cd81521c61381f70a0d9ebef0cd4dda2c629e20f51c7b1` |
| `Open airdrop demo` | `addr_test1wr3d2y7jr9274wvqfk0k50jdf0hwaerkjg2q4t28dma3t4q5jme8n` — floor 5 ADA |
| `Whitelist demo` | `addr_test1wqkrcekdqu7lgjxr5ucgylr3phfmtjy753zz95m0jtx0e3gg7anft` — floor 5 ADA |
| `Pool delegation demo` | `addr_test1wzh6lcgc7nd252vy79pc6360k3lt27plu4v7c9ym6kvjd4sc7nm9j` — floor 5 ADA |
| `DRep delegation demo` | `addr_test1wpgvsv4cfnc3pf3ncecf3xpc42ft7pwdt9nc4pd62vrhg4sprmg9m` — floor 5 ADA |
| `No-floor giveaway` | `addr_test1wqy6g5a94ae6p6t5wx7uslree0uc8dvnxszq07m5u3g66hcfgalpp` — floor **0** (self-serve) |
| Claim, open campaign | `a498b82216afd78cd606aed7a8068952026ecfccf46137e793a7d4a55b0129e6` (8 → 6 ADA, floor enforced) |
| Second claim, another wallet | `db3294eb587c13a395c447256b2ce7bee45661003b9e2306517209bbd59c3462` (8 → 6 ADA, `claimed` grows newest-first) |
| Claim from a browser wallet, as the second claim on a vault | `b41d71392d9745cd195784a0d7ca84d16bd9a32daef5d28ad94bd9f4343b24f8` (6 → 4 ADA, CIP-30 signature) |

The campaigns were recreated when the floor moved into the datum; earlier
deployments of the same contracts are in the git history.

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

## Testing

| Suite | What it covers |
|---|---|
| `on-chain` (50 checks) | every validator rule: window, cap, pause, per-condition eligibility, continuation value, NFT, payout, close/withdraw, Merkle edge cases |
| `off-chain` (37 unit, 7 E2E) | datum and action encoding, Merkle tree, script derivation, env resolution; E2E creates, claims, closes and withdraws on a real devnet |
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

- **On chain (new):** `campaign.ak` (vault + 8 claim rules + creator actions),
  `campaign_nft.ak` (one-shot identity policy), `lib/merkle.ak` (positional
  proofs), 50 Aiken checks.
- **Off chain (new):** campaign datum/redeemer codecs, Merkle root and proof
  builders, script derivation, `CampaignContract` (create, claim, close,
  withdraw, update root), devnet E2E suite, settings CLI integration.
- **Frontend (new):** the whole app — dashboard, campaign list, create form,
  claim page, token pages, wallet integration, API routes, Postgres store,
  Dockerfile, nginx vhost.
- **From the scaffold (kept, not claimed as ours):** the gift-card example, the
  contracts-library Settings integration, the Yaci devnet wrapper, the Justfile
  orchestration, the `.env` seam, and the blueprint wiring. `spec/` and the
  component layout follow the scaffold's structure.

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

Pools and DReps pay for distribution, not for infrastructure; the fee is small
enough that a community drop stays free, and it scales with the campaign that
benefits from it. Optional later: white-label vault pages for pools that want the
claim link on their own site.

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
