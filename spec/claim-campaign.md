# Claim campaigns (AdaVaults)

**Status:** draft for implementation · **Owner:** Team Blox · **Replaces:** `giftcard.md`
as the protocol this repository actually implements.

A *claim campaign* is a vault that pays a fixed reward to every claimant who
proves, **inside the claiming transaction**, that they satisfy the campaign's
condition. There is no snapshot service, no server and no trusted verifier: the
condition is either present in the transaction (a delegation certificate, a held
token) or proven against a Merkle root the campaign owner published on-chain.

The point of the design is the negative space: nothing off-chain decides who is
eligible, so nothing off-chain can be bribed, stale, or down.

---

## Actors

| Actor | Wants | Trusts |
|---|---|---|
| **Creator** | to run a reward campaign: fund it, publish the condition, stop it early, recover the remainder | their own key or script |
| **Claimant** | to receive the reward once, without leaking which wallet they control beyond what the condition requires | the validator |
| **Protocol operator** | to pause all claims in an emergency | the Settings UTxO from `contracts-library` |
| **Observer** | to verify that a payout was legitimate | the chain only |

The creator is the only privileged actor, and only over their own vault: they can
stop a campaign and take back what is left. They can never take a reward that has
already been claimed, and they can never change the condition or the amount.

---

## Assets

- **Reward:** exactly one asset — lovelace or one native token — plus the
  campaign NFT. No other assets may sit in the vault.
- **Campaign NFT:** one unit minted by a one-shot policy at creation. It is the
  vault's identity: every spend requires it, every continuation preserves it, so
  a bare script address can never impersonate a campaign.
- **Settings NFT:** from `contracts-library`; carried in a **reference input**,
  never spent by the campaign.

---

## Validators

### `campaign` (spending validator)

**Parameters**

| Parameter | Meaning |
|---|---|
| `settings_policy` | policy id of the `contracts-library` Settings NFT |
| `settings_name` | asset name of that NFT |
| `campaign_nft_policy` | policy id of the one-shot campaign NFT (unique per campaign) |
| `vault_reserve` | lovelace the vault keeps when the creator withdraws the rest, so the NFT stays in a valid UTxO |

Parameters are constants fixed at deploy time. Nothing that decides *who may
claim* is read from the redeemer.

**Datum** (inline)

```aiken
pub type Reward {
  Lovelace
  Token { policy: PolicyId, name: AssetName }
}

pub type CampaignDatum {
  creator:    Credential,        // key or script; see contracts-library/authorization
  reward:     Reward,            // lovelace or exactly one native token
  per_claim:  Int,               // amount paid per successful claim
  max_claims: Int,               // hard cap
  claimed:    List<ByteArray>,   // 28-byte claimer keys already paid (bounded by max_claims)
  starts_at:  Int,               // POSIX milliseconds
  ends_at:    Int,
  closed:     Bool,              // set by Close; makes Close observable on-chain
  condition:  Condition,         // see below
  root:       ByteArray,         // 32-byte Merkle root; empty for non-allowlist campaigns
}
```

```aiken
pub type Condition {
  DelegateToPool { pool_id: ByteArray }      // 28 bytes
  DelegateToDRep { drep: Credential }        // registered DRep credential
  HoldToken { policy: PolicyId, name: AssetName, min_amount: Int }
  AllowList                                  // eligibility proven against `root`
  Anyone                                     // no proof: everyone may claim
}
```

**Redeemer**

```aiken
pub type CampaignAction {
  Claim {
    claimer: ByteArray,             // 28-byte key the rules 5-6 operate on
    proof:   List<ByteArray>,       // sibling path; empty unless condition is AllowList
    index:   Int,                   // leaf index, decides left/right at each level
  }
  Close                             // creator ends the campaign early (sets closed = true)
  WithdrawRemaining                 // creator takes the rest, only after ends_at or Close
  UpdateRoot { root: ByteArray }    // creator, allowlist only, only before starts_at
}
```

**Rules**

`Claim` must satisfy **all** of:

1. **Identity.** The spent input carries the campaign NFT; the continuing output
   keeps it. Exactly one campaign input and at most one continuation.
2. **Time.** `now = validity_range.lower_bound` is finite and
   `starts_at <= now < ends_at`.
3. **Not paused.** The Settings reference input resolves and
   `pause_protocol == False`.
4. **Not exhausted.** `length(claimed) < max_claims`.
5. **Eligibility** — exactly one of:
   - `DelegateToPool`: the transaction carries a delegation certificate for the
     claimer's stake credential to `pool_id`. The **claimer key** is that stake
     key hash.
   - `DelegateToDRep`: same, with the vote-delegation certificate to `drep`
     (`DelegateVote`, or the vote part of `DelegateBoth`).
   - `HoldToken`: an input consumed by the claimant's payment credential holds at
     least `min_amount` of the token. The claimer key is derived from that
     payment credential.
   - `AllowList`: `blake2b_256(claimer_key)` is a leaf of `root` under `proof`.
   - `Anyone`: no check at all — the campaign is open while the window is open.
6. **One claim per claimer key, and the claimer signs.** The claimer key is in
   `txInfoSignatories` — otherwise a client could invent a fresh key per claim
   and drain an open campaign, since only the whitelist, token and delegation
   conditions bind the key to something the claimant owns. The claimer key is not
   in `claimed`; the
   continuation stores it **at the front** of the list (Aiken's `list.push` is
   `[elem, ..self]`), so `claimed` reads newest first — an off-chain builder that
   appends matches only while the list is empty. The continuation stores exactly
   that key and nothing else.
7. **Payment.** The continuation loses exactly `per_claim` of the reward asset,
   paid to a single output whose address the claimant controls; the continuation
   keeps the same address, the same NFT and an otherwise byte-identical datum
   except `claimed`.
8. **Spam floor.** The claimer spends at least one input of their own — matched on
   the payment credential, or on the stake credential of a base address for
   delegation conditions — worth at least `min_holder_ada` from the datum. The
   creator chooses it at funding time (default 5 ADA, `0` disables it). It is a
   cost of entry, not a Sybil proof: the ADA returns as change.

9. **No leakage of other assets.** The continuation carries every non-reward
   asset that was in the input.

`Close` must satisfy: creator credential satisfied; the campaign is not already
closed; the continuation keeps the NFT and the input value, with the datum
changed only in `closed = True`; nothing paid out. The flag exists so that
`Close` is observable on-chain instead of being a no-op.

`WithdrawRemaining` must satisfy: creator credential satisfied; only allowed when
`now >= ends_at` **or** `closed` is true; the continuation keeps the NFT plus
`vault_reserve` lovelace (an NFT-only UTxO would be below the min-UTxO and
unspendable) and the datum is unchanged; the rest of the reward — every unit of a
token reward, or `lovelace − vault_reserve` — reaches an output owned by the
creator credential.

`UpdateRoot` must satisfy: creator credential satisfied; `condition` is
`AllowList` (a rotated whitelist is meaningless for an open campaign); `now <
starts_at`; the new root is 32 bytes; `claimed` is empty.

### `campaign_nft` (minting policy)

One-shot: parameterized by an `OutputReference` and an asset name; the mint must
consume that exact input and mint exactly one positive unit under that name.

**Burning is impossible.** The policy only matches a single positive unit, so any
negative quantity fails. That is a deliberate trade-off: it keeps the identity NFT
in the vault forever, which lets the spending validator treat "carries the NFT" as
its identity test without a circular dependency between the two validators (the
NFT policy cannot know the campaign script hash, which depends on the NFT policy
id). It also means nobody can grief a live campaign by burning its identity.

### Settings (from `contracts-library`)

Read-only via reference input, using
`contracts_library/settings/utils.get_settings_datum` and the project's typed
`ProtocolSettings` record (`pause_protocol: Bool`). The campaign never writes
Settings.

---

## Transactions

### Create

| | |
|---|---|
| Inputs | creator UTxO(s); one of them is the one-shot parameter |
| Mint | campaign NFT (1 unit) |
| Outputs | campaign vault: address of `campaign`, value = funding amount + NFT, inline `CampaignDatum` |
| Signers | creator |
| Checks | funding >= `per_claim × max_claims`; `starts_at < ends_at`; reward is a single asset |

### Claim

| | |
|---|---|
| Reference inputs | Settings UTxO |
| Inputs | campaign vault; claimant UTxO (if `HoldToken`); the certificate fee is paid by the claimant |
| Certificates | `DelegateToPool` / `DelegateToDRep`: delegation for the claimant's stake credential (a re-delegation, see *Trade-offs*) |
| Outputs | campaign continuation (value − `per_claim`, datum with the key appended); reward output to the claimant |
| Signers | claimant (payment key or stake key as the condition requires) |

### Close / WithdrawRemaining / UpdateRoot

Creator-signed, no claimant involved. `WithdrawRemaining` pays the remaining
reward to the creator's address and either keeps a zero-value continuation with
the NFT or burns the NFT.

---

## Invariants

1. **Conservation.** For every claim: `value(continuation) + per_claim = value(input)`
   in the reward asset; every other asset is untouched.
2. **Monotone claims.** `claimed` only grows; an existing entry is never removed
   or rewritten.
3. **Single spend.** No campaign input is spent twice in one transaction, and a
   continuation carries exactly one campaign NFT.
4. **Time is monotone.** Nothing is payed out before `starts_at` or at/after
   `ends_at`; `now` is the *lower* bound of the validity range, so a claimant
   cannot pick a later slot to jump a window.
5. **Authority.** `Close`, `WithdrawRemaining` and `UpdateRoot` require the
   creator credential; a claimant can never reach them.
6. **Pause.** While `pause_protocol` is `True`, no `Claim` validates; creator
   actions still do (the funder must be able to recover funds during an incident).
7. **Identity.** A UTxO at the campaign address without the campaign NFT is not a
   campaign and can never be spent by this validator.

---

## Trade-offs (explicit, for reviewers)

- **Single UTxO per campaign** means claims are serialised: two claims in one
  block conflict on the same input. Acceptable for campaigns up to a few hundred
  claims; the scaling path is *shard campaigns* (N vaults under one campaign
  identity) or ticket UTxOs, both out of scope here.
- **`claimed` grows with the number of claims.** Each entry is 28 bytes; a
  100-claim campaign rewrites a ~2.8 KB datum per claim. The practical cap for
  this implementation is **50 claims**; larger campaigns need the sharding path.
- **Delegation campaigns require a re-delegation certificate** in the claim
  transaction: a validator cannot read the ledger's current delegation, so the
  proof must be in the transaction. This costs the claimant a certificate fee but
  removes every trusted party — and it gives the pool a guaranteed delegation.
  (Whether re-delegating to the *same* pool is reward-neutral must be verified
  before it is claimed in the UI.)
- **The allowlist root is the creator's statement.** A creator can publish a root
  that omits someone; that is their prerogative, because it is their money. They
  cannot add someone who cannot prove inclusion.

---

## Out of scope

- Selling or transferring a campaign; secondary markets; refunds.
- Multiple reward assets per campaign.
- Milestone/escalating payouts, vesting schedules per claimant.
- Randomised draws (deliberately excluded: no game of chance).
- On-chain campaign metadata beyond the datum (name, logo live off-chain).

---

## Implementation notes

- `on-chain/validators/campaign.ak` — the spending validator (new work).
- `on-chain/validators/campaign_nft.ak` — one-shot minting policy (new work).
- `on-chain/lib/merkle.ak` — `blake2b_256` Merkle proof verification (new work,
  ~40 lines, unit-tested for wrong leaf, wrong index, wrong path length).
- Reused from `contracts-library`: `authorization.is_authorized`,
  `settings/utils.get_settings_datum`, `withdraw_zero.accept_registration`
  (only if a script creator registers a withdraw-0 credential).
- `off-chain/src/campaign.ts` — builders for Create / Claim / Close /
  WithdrawRemaining / UpdateRoot, plus a `DelegatorSource` for the Merkle root.
- `frontend` — reads campaigns through a server route that calls
  `loadProviderEnv()` from `off-chain`; never holds a key in the browser.

### What is already exercised

- **Unit (Aiken, 42 checks):** every rule of `Claim` on mocked transactions, all
  four conditions' encoders, the NFT policy's one-shot and no-burn behaviour, and
  the Merkle proof edge cases.
- **Unit (off-chain, 34 tests):** the Plutus-data encoding down to field order and
  constructor alternatives, the Merkle tree (including odd leaf counts), and the
  script/policy derivation.
- **End to end on a Yaci devnet** (`campaign.integration.test.ts`): create a
  campaign vault with its identity NFT; claim once under the allowlist condition
  (vault value drops by exactly `per_claim`); close the campaign (no payout, value
  unchanged); withdraw the remainder (the vault keeps exactly `vault_reserve`,
  the creator receives the rest); and a second claim by the same key is rejected
  by the script.

`updateRoot` has a builder and a validator rule but no E2E case yet — it needs a
campaign created with a future `starts_at`, which the test does not do.

### Test plan (one test per invariant, minimum)

`Claim` before `starts_at` · at `ends_at` · wrong pool · no certificate ·
second claim by the same key · claim when paused · claim over `max_claims` ·
continuation value off by one lovelace · missing NFT in continuation ·
`HoldToken` with insufficient balance · allowlist proof for a different key ·
`Close` by non-creator · `WithdrawRemaining` before `ends_at` ·
`UpdateRoot` after `starts_at` · Merkle proof tampering (leaf, index, depth).


## Requirement coverage

What each condition has actually been exercised against. "Unit" means the Aiken
tests in `on-chain/validators/campaign.ak`; "E2E" means a real transaction on the
Yaci devnet.

Which E2E runs are automated: pool, close and withdraw are in
`off-chain/src/campaign.integration.test.ts` (`just test`). Open, whitelist and
token holding were exercised through the app's own HTTP routes
(`/api/campaign/create`, `/api/campaign/claim`) against the devnet; they are not
part of the automated suite yet, because each needs a minted token or a stored
whitelist first.

| Condition | Unit | E2E on devnet | Notes |
|---|---|---|---|
| `Anyone` (open) | positive + leftover root ignored | create + claim, vault drops | no proof at all |
| `DelegateToPool` | positive, wrong pool, no certificate | create + claim with a delegation certificate to the devnet's registered pool | ledger needs a registered pool |
| `AllowList` | positive, wrong root, missing/extra sibling, wrong index | create with 2 addresses + claim with the server-built proof; non-member rejected | needs the list in the comfort store (`whitelists` table) |
| `HoldToken` | at minimum, above minimum, below minimum, token UTxO not consumed | create + claim with the token UTxO pulled into the transaction | claim must spend the holding UTxO, not rely on fee selection |
| `DelegateToDRep` | positive + wrong DRep | preprod: create + claim with a vote-delegation certificate | the DRep must be registered on chain; a fresh stake key needs its registration folded into the certificate |
