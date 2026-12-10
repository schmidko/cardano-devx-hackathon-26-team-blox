//// One-shot minting policy for a campaign's identity NFT.
////
//// Parameterized by an `OutputReference`: the mint transaction must spend that
//// exact UTxO, which makes the policy unique per campaign by construction — the
//// same parameters can only ever be consumed once.
////
//// Burning is deliberately impossible: the `expect` below only matches a
//// positive single unit, so any negative quantity (a burn) fails the policy. The
//// identity therefore stays in the campaign vault forever. That is what allows
//// the spending validator to use "has the NFT" as its identity test without a
//// circular dependency between the two validators, and it means nobody can
//// destroy a live campaign by burning its NFT.

use aiken/collection/dict
use aiken/collection/list
use cardano/assets
use cardano/assets.{AssetName, PolicyId, tokens}
use cardano/transaction.{OutputReference, Transaction, placeholder}
use helpers.{mock_input, mock_output_reference}

validator campaign_nft(seed_ref: OutputReference, asset_name: AssetName) {
  mint(_redeemer: Data, policy_id: PolicyId, tx: Transaction) {
    let Transaction { inputs, mint, .. } = tx

    // Exactly one positive unit, and it is ours.
    expect [Pair(name, 1)] = mint |> tokens(policy_id) |> dict.to_pairs()
    let right_name = name == asset_name

    // The seed UTxO is consumed, so this policy can only mint once.
    let seed_spent =
      list.any(inputs, fn(input) { input.output_reference == seed_ref })

    right_name && seed_spent
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const test_policy: PolicyId =
  #"77777777777777777777777777777777777777777777777777777777"

const test_name: AssetName = "campaign"

fn mint_tx(quantity: Int, spend_seed: Bool) -> Transaction {
  let seed = mock_output_reference(0)
  Transaction {
    ..placeholder,
    inputs: [mock_input(if spend_seed { seed } else { mock_output_reference(1) })],
    mint: assets.from_asset(test_policy, test_name, quantity),
  }
}

fn run_mint(tx: Transaction) -> Bool {
  campaign_nft.mint(
    mock_output_reference(0),
    test_name,
    "",
    test_policy,
    tx,
  )
}

test success_mint_one_unit() {
  run_mint(mint_tx(1, True))
}

test fail_mint_when_seed_not_spent() fail {
  run_mint(mint_tx(1, False))
}

test fail_mint_two_units() fail {
  run_mint(mint_tx(2, True))
}

test fail_mint_wrong_name() fail {
  Transaction {
    ..placeholder,
    inputs: [mock_input(mock_output_reference(0))],
    mint: assets.from_asset(test_policy, "other", 1),
  }
    |> run_mint
}

test fail_burn() fail {
  // No burn path: a negative quantity never matches the single positive unit.
  run_mint(mint_tx(-1, True))
}

test fail_mint_without_any_unit() fail {
  run_mint(Transaction {
    ..placeholder,
    inputs: [mock_input(mock_output_reference(0))],
    mint: assets.zero,
  })
}
