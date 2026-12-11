# AdaVaults — campaign UI

Next.js 15 (App Router) · React 19 · TypeScript · Ant Design · CIP-30 wallets.

> **Independence.** AdaVaults is an independent community project. It is not
> affiliated with, sponsored or endorsed by the Cardano Foundation. “ADA” refers
> to the Cardano native asset. The Cardano Foundation owns the ADA and Cardano
> word marks; this project does not use the Cardano logo and does not claim to be
> official.

This component is the **view and transaction-building surface** of the project. It
reads the same two seams as everything else (see `../AGENTS.md`): the CIP-57
blueprint in `../blueprint/plutus.json` and the connection variables in `../.env`.
Nothing here imports on-chain or devnet source.

## Run

```bash
just -f frontend/Justfile dev      # http://localhost:6222
```

The port is **6222** (set in `package.json`, not Next's default 3000 — 3000 is
often taken by another dev server).

`dev` is intentionally **not** aggregated at the top level — `just build`,
`just test` and `just clean` are the only composed targets.

## Commands

| Command | What it does |
|---|---|
| `just -f frontend/Justfile dev` | Next.js dev server on 6222 |
| `just -f frontend/Justfile build` | production build (also typechecks) |
| `just -f frontend/Justfile test` | unit tests (Vitest) |
| `just -f frontend/Justfile typecheck` | `tsc --noEmit` |
| `just -f frontend/Justfile clean` | remove build output and dependencies |

## Routes

| Route | Purpose |
|---|---|
| `/` | dashboard: product intro, key numbers, latest campaigns, tokens, status |
| `/campaigns` | all campaigns, status, claims, reward |
| `/create` | create a campaign (name, requirement, reward, window, max claims); `?token=<id>` pre-selects a reward token |
| `/tokens` | native tokens created for campaigns, with supply and policy id |
| `/tokens/create` | create a token (name, ticker, decimals, supply, description, logo) |
| `/tokens/[tokenId]/send` | send tokens: recipient + amount, balance check, `Max` helper |
| `/claim/[campaignId]` | public claim page — the link a pool or DRep shares |

## Theming

Two curated palettes, both driven by one source and switchable at runtime:

| Mode | Name | Page | Surface | Accent |
|---|---|---|---|---|
| dark | **Midnight** | `#080c14` | `#0f1523` | emerald `#34d399` |
| light | **Porcelain** | `#f5f7fb` | `#ffffff` | emerald `#0e9f6e` |

- `lib/theme.ts` — palette tokens + `antdThemeFor(mode)` (Ant Design theme config,
  including component overrides for Card, Table, Button, Input).
- `app/globals.css` — the same palettes as CSS variables under
  `[data-theme='dark']` / `[data-theme='light']`, plus the page background glow.
- `components/theme-provider.tsx` — `next-themes` owns *mode* (system, persistence,
  the pre-paint `data-theme` script that prevents a flash); Ant Design receives the
  resolved mode.
- `components/theme-toggle.tsx` — System / Light / Dark switch in the header.

Add a colour to `palettes` **and** to `globals.css`; the two must stay in sync.

## Tokens

On Cardano a native token needs no contract — a launch is a minting policy plus
one mint transaction. The app therefore treats a token as a first-class object
(`lib/token.ts`) that campaigns consume in two places:

- **as the reward**: campaigns pay it out, `?token=<id>` links straight from the
  token row into the campaign form;
- **as the requirement**: the "token holding" condition picks the same token and
  converts a human amount to raw units with the token's own decimals.

`lib/token-adapter.ts` mirrors the campaign adapter (`demo` / `chain`), so the
flow is clickable now and mints for real once the one-shot policy exists.

**Not built yet:** the minting policy itself, metadata (CIP-25 label 721) and any
sale/liquidity step. Creating a token in demo mode records it locally and allocates
a placeholder policy id — it does not mint anything.

## Demo mode vs chain mode

`lib/campaign-adapter.ts` is the only seam between UI and chain:

- **demo** (default) — campaigns live in `localStorage` (`blox-campaigns:v1`) and are
  seeded with three examples, so the whole flow is clickable without a wallet or
  tADA. Claims are counted locally, a second claim from the same address is refused.
- **chain** — preprod, built on the off-chain builders + Blockfrost route handlers.
  **Not wired yet**: every call throws instead of pretending to submit a
  transaction. Switch with `NEXT_PUBLIC_CLAIM_MODE=chain` once the validator and the
  deployment exist.

Everything the UI shows is derived from `(campaign, clock, wallet)` by pure
functions in `lib/domain.ts` — status, claim state, remaining claims, deposit. That
is what makes the screens testable and keeps them honest when the chain adapter
replaces the demo one.

## Environment

Three environments, one resolution order. `NEXT_PUBLIC_CLAIM_MODE` decides
*whether* the UI uses the chain; the variables below decide *which* chain.

| Environment | Trigger | Provider | Notes |
|---|---|---|---|
| **local** | `INDEXER_URL` set | Yaci devnet (Blockfrost-compatible) | written into `../.env` by `just -f devnet/Justfile dev` |
| **preprod** | `CARDANO_NETWORK=preprod` + `DEMETER_API_KEY` | Demeter Blockfrost port | the judged environment |
| **mainnet** | `CARDANO_NETWORK=mainnet` + key | Demeter Blockfrost port | supported, not used for the hackathon |
| demo | `NEXT_PUBLIC_CLAIM_MODE=demo` | none | localStorage, no wallet needed |

Precedence (implemented once, in `off-chain/src/node.ts` → `loadProviderEnv`):

1. `INDEXER_URL` → local devnet, no key needed.
2. `BLOCKFROST_URL` → any Blockfrost-compatible endpoint (your own key/host).
3. `DEMETER_API_KEY` (alias `BLOCKFROST_API_KEY`) → Demeter URL derived from
   `CARDANO_NETWORK`.

```bash
cp .env.example .env
# edit DEMETER_API_KEY (or point BLOCKFROST_URL at your own provider)
```

Everything hosted goes through Demeter, so there is exactly one key and one URL
shape per network. The key is read by **server-side route handlers only** — no
`NEXT_PUBLIC_` prefix, so it is invisible to client code. A `MNEMONIC` is never
needed here: the browser wallet signs.

`NEXT_PUBLIC_CLAIM_MODE` is the one deliberate public variable: a mode flag, not
a secret.

## Layout

```
app/
├── layout.tsx              header + content shell
├── providers.tsx           ConfigProvider (theme) + WalletProvider
├── page.tsx                dashboard (numbers + campaign/token sections)
├── campaigns/page.tsx      table of all campaigns
├── create/page.tsx         campaign form (Suspense: reads ?token=)
├── tokens/page.tsx         token list
├── tokens/create/page.tsx  token form
├── tokens/[tokenId]/send/  send tokens (recipient, amount, balance)
└── claim/[campaignId]/     public claim page
components/
├── app-footer.tsx          domain + independence disclaimer (server-rendered)
├── app-header.tsx          nav, mode badge, wallet button
├── campaign-card.tsx       campaign box (reward, progress, claim link)
├── campaign-form.tsx       create form (mirrors the campaign datum)
├── claim-panel.tsx         status, requirement, claim button
├── wallet-button.tsx       CIP-30 picker
└── wallet-context.tsx      wallet session provider
lib/
├── domain.ts               campaign model + pure derivations (tested)
├── campaign-adapter.ts     demo + chain adapters (demo tested)
├── token.ts                token model + formatting (tested)
├── token-adapter.ts        demo + chain token adapters (demo tested)
├── wallet.ts               CIP-30 detection, session persistence
└── format.ts               ADA/hash/percent helpers (tested)
```

## Running against a chain

The UI defaults to demo mode. To read a real devnet/preprod campaign:

```bash
# 1. a devnet or a configured provider (see Environment above)
just -f devnet/Justfile dev

# 2. create one campaign on it; the script prints the claim URL
just -f off-chain/Justfile demo-campaign

# 3. switch this app to chain mode and restart the dev server
echo 'NEXT_PUBLIC_CLAIM_MODE=chain' >> .env.local
just -f frontend/Justfile dev
```

Open the printed `/claim/<address>` URL: the page now reads the vault through
`GET /api/campaign?address=…`, which resolves the connection from `../.env` and
keeps the provider key on the server.

Writing is split the same way — the server never holds a signing key:

| Route | Does |
|---|---|
| `POST /api/campaign/claim` | builds the **unsigned** claim for a payer snapshot `{ changeAddress, utxos }` |
| `POST /api/campaign/submit` | submits the CBOR the browser wallet signed |

The claim button uses that loop: it enables the connected wallet through Mesh,
posts the wallet's `{ changeAddress, utxos }` as the payer, signs the returned CBOR
in the wallet and submits it through the server.

**Guest-list campaigns only, for now.** A pool/DRep claim needs a delegation
certificate inside the transaction; the builder does not emit one yet, so those
campaigns refuse to claim with a clear message instead of failing on chain.

To create a campaign that *your* wallet can claim, pass your address:

```bash
node ../off-chain/scripts/create-campaign.mjs 20000000 2000000 3 addr_test1…
```

Its guest list then contains your payment key hash, and the printed claim URL
works with the wallet you connected.

## One dependency pin that matters

`package.json` overrides `@ant-design/cssinjs` to a single version on purpose.
`@ant-design/nextjs-registry` and `antd` otherwise install two copies, and the
registry then never sees the styles antd generates — the server-rendered HTML
ships unstyled markup and the browser paints a bare page before hydration
finishes. With one copy, every route carries its antd CSS inline in the first
response. If a future `npm install` reintroduces a second copy, the flash comes
back.

## Whitelists are data, not build output

A campaign with a whitelist stores only the 32-byte Merkle root on chain. The
addresses are hashed into leaves when the creator submits them; the leaves are
written to `data/whitelists/<root>.json` and read back at claim time, so a claim
carries nothing but the claimer's key.

| Route | Does |
|---|---|
| `POST /api/campaign/whitelist` | addresses → root + leaves, persisted under `data/whitelists/` |
| `GET /api/campaign/whitelist?root=…` | reads a stored list back |

Both run at request time: uploading or downloading a list needs no rebuild and no
redeploy, and the files are plain JSON — back them up by copying the directory.
The chain remains the authority: a proof that does not hash to the root in the
campaign's datum is rejected, so a wrong file can only fail, never pay.

`data/` is gitignored, and it lives **inside the project folder by default** —
which is the wrong place for state that must survive a wipe-and-deploy. Pick one:

| Deployment | Keep the lists |
|---|---|
| Container / VPS with a volume | `WHITELIST_DIR=/var/lib/adavaults/whitelists` and mount that path as a volume; the release directory can then be wiped freely |
| Anything else | `make whitelists-backup FILE=lists.tar.gz` before a deploy, `make whitelists-restore FILE=…` after — or move the store to object storage |
| Serverless (no disk) | replace `lib/whitelist-store.ts` with S3/R2/Blob calls; nothing else changes |

Files are named by Merkle root, so they are content-addressed: copying the
directory back and forth cannot create conflicting versions of the same list, and
a missing file can only make a claim fail, never succeed wrongly.

## Status

The UI runs end to end in demo mode. Missing before submission: the chain adapter
(Mesh transaction building + Blockfrost route handlers), campaign creation against a
real vault, and the guest-list root builder.

## Gotchas

- **TypeScript is pinned to 5.x, not 7.** With `typescript@7` installed, Next 15
  fails to apply the `@/*` path alias (`Can't resolve '@/lib/format'`). Keep
  `typescript@^5` until Next supports 7.
- **Ant Design must sit behind a `'use client'` boundary.** antd's modules have no
  `'use client'` directive of their own, so importing them from a server component
  fails at runtime. `app/providers.tsx` is that boundary.
- **Never let `next dev` and `next build` share a build directory.** They used to
  both write `.next`, so a production build during development replaced the chunks
  the dev server's client manifest pointed at: the next refresh failed with
  `TypeError: Cannot read properties of undefined (reading 'call')`, and a further
  refresh served the HTML with a 404 for the CSS chunk (unstyled page). Dev now
  writes `.next-dev` (`distDir` in `next.config.mjs`, set by the `dev` recipe), so
  the two can run side by side. If a stale cache ever breaks a page, run
  `just -f frontend/Justfile clean` and start again.
- **`Could not find the module … SegmentViewNode`** in the dev log is the same
  family of stale-bundle errors; clearing `.next-dev` fixes it.
- **No `NEXT_PUBLIC_` prefix on the provider key.** A prefixed variable is inlined
  into the browser bundle.
