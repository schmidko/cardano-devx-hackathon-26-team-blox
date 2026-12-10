# Protocol specification

This folder holds the **specification** of cardano-devx-hackathon-26-team-blox: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `giftcard.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`claim-campaign.md`](claim-campaign.md): **the protocol this repository
  implements** — campaign vaults that pay a reward to claimants who prove the
  condition inside the claiming transaction (delegation, token holding, guest
  list). Drops the trusted snapshot service entirely.
- [`giftcard.md`](giftcard.md): the gift-card example protocol shipped with the
  generated project. Superseded by `claim-campaign.md`; kept until the validators
  are replaced.
