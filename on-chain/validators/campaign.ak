//// Campaign vault — the spending validator behind AdaVaults.
////
//// One campaign is one UTxO at this address, identified by a one-shot NFT, with
//// an inline `CampaignDatum`. A claim pays a fixed reward to a claimant who
//// proves the campaign's condition **inside the transaction**: a delegation
//// certificate, a held token, or Merkle inclusion in the published guest list.
//// No snapshot service, no server, no trusted verifier participates.
////
//// See `spec/claim-campaign.md` for the normative description. The numbered
//// comments in `validate_claim` match that document's rules 1-8.

use aiken/collection/dict
use aiken/collection/list
use aiken/interval
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address
use cardano/address.{Address, Credential, Inline, VerificationKey}
use cardano/assets.{
  AssetName, Assets, PolicyId, add, difference, from_asset, from_lovelace, is_zero,
  lovelace_of, merge, quantity_of, tokens,
}
use cardano/certificate.{
  Certificate, Delegate, DelegateBlockProduction, DelegateBoth, DelegateCredential,
  DelegateVote, RegisterAndDelegateCredential, Registered,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/authorization
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
  with_settings,
}
use merkle
use protocol_settings

// ---------------------------------------------------------------- types ------

/// What is paid out, per successful claim.
pub type Reward {
  Lovelace
  Token { policy: PolicyId, name: AssetName }
}

/// What a claimant has to prove. Exactly one condition per campaign.
pub type Condition {
  DelegateToPool { pool_id: ByteArray }
  DelegateToDRep { drep: Credential }
  HoldToken { policy: PolicyId, name: AssetName, min_amount: Int }
  AllowList
  /// No proof required: anyone may claim while the window is open. Appended last
  /// so the constructor indices of the existing conditions stay stable.
  Anyone
}

/// Immutable campaign state, except `claimed`, `closed` and (before the start)
/// `root`, which the campaign's own rules govern.
pub type CampaignDatum {
  creator: Credential,
  reward: Reward,
  per_claim: Int,
  max_claims: Int,
  /// Claimer keys (28 bytes) already paid. Grows by one per claim.
  claimed: List<ByteArray>,
  starts_at: Int,
  ends_at: Int,
  closed: Bool,
  condition: Condition,
  /// 32-byte Merkle root of the whitelist; ignored unless `condition` is `AllowList`.
  root: ByteArray,
  /// Lovelace the claiming wallet must spend in one of its own inputs. Set by the
  /// creator at funding time; 0 disables the floor. A cost of entry, not a Sybil
  /// proof — the ADA returns as change.
  min_holder_ada: Int,
}

pub type CampaignAction {
  Claim { claimer: ByteArray, proof: List<ByteArray>, index: Int }
  Close
  WithdrawRemaining
  UpdateRoot { root: ByteArray }
}

// -------------------------------------------------------------- helpers ------

/// The campaign's own input, located by reference (never by position).
fn own_input(tx: Transaction, own_ref: OutputReference) -> Output {
  expect Some(found) = list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
  found.output
}

/// Exactly one unit of exactly one name under the campaign NFT policy.
fn carries_campaign_nft(value: Assets, policy: PolicyId) -> Bool {
  when tokens(value, policy) |> dict.to_pairs() is {
    [Pair(_, 1)] -> True
    _ -> False
  }
}

/// The NFT unit alone — used to make sure a withdrawal leaves nothing behind.
fn nft_unit(value: Assets, policy: PolicyId) -> Assets {
  expect [Pair(name, 1)] = tokens(value, policy) |> dict.to_pairs()
  from_asset(policy, name, 1)
}

/// Value equality that ignores representation (zero entries, ordering).
fn same_value(left: Assets, right: Assets) -> Bool {
  is_zero(difference(left, right)) && is_zero(difference(right, left))
}

/// The reward asset for a given amount, as a value.
fn reward_value(reward: Reward, amount: Int) -> Assets {
  when reward is {
    Lovelace -> from_lovelace(amount)
    Token { policy, name } -> from_asset(policy, name, amount)
  }
}

/// How much of the reward asset a value holds.
fn reward_quantity(value: Assets, reward: Reward) -> Int {
  when reward is {
    Lovelace -> lovelace_of(value)
    Token { policy, name } -> quantity_of(value, policy, name)
  }
}

/// "Now" is the lower bound of the validity range: the earliest slot the
/// transaction can be included in. Reading the upper bound would let a claimant
/// claim rewards that had not vested yet at inclusion time.
fn now_of(tx: Transaction) -> Int {
  expect Finite(now) = tx.validity_range.lower_bound.bound_type
  now
}

/// Outputs that continue this campaign (same script address).
fn continuations(outputs: List<Output>, address: Address) -> List<Output> {
  list.filter(outputs, fn(output) { output.address == address })
}

fn has_datum(output: Output, expected: CampaignDatum) -> Bool {
  when output.datum is {
    InlineDatum(raw) -> {
      expect actual: CampaignDatum = raw
      actual == expected
    }
    _ -> False
  }
}

// --------------------------------------------------- eligibility checks ------

fn delegate_matches_pool(delegate: Delegate, pool_id: ByteArray) -> Bool {
  when delegate is {
    DelegateBlockProduction { stake_pool } -> stake_pool == pool_id
    DelegateBoth { stake_pool, .. } -> stake_pool == pool_id
    _ -> False
  }
}

fn delegate_matches_drep(delegate: Delegate, drep: Credential) -> Bool {
  when delegate is {
    DelegateVote { delegate_representative: Registered(credential) } -> credential == drep
    DelegateBoth { delegate_representative: Registered(credential), .. } -> credential == drep
    _ -> False
  }
}

/// A certificate that delegates `claimer`'s stake credential, and whose delegate
/// part satisfies `want`.
fn has_delegation_certificate(
  certificates: List<Certificate>,
  claimer: ByteArray,
  want: fn(Delegate) -> Bool,
) -> Bool {
  list.any(
    certificates,
    fn(certificate) {
      when certificate is {
        DelegateCredential { credential: VerificationKey(hash), delegate } ->
          hash == claimer && want(delegate)
        RegisterAndDelegateCredential {
          credential: VerificationKey(hash),
          delegate,
          ..
        } -> hash == claimer && want(delegate)
        _ -> False
      }
    },
  )
}

/// Does the claimer spend an input of their own worth at least `minimum` lovelace?
///
/// Ownership is checked on both credentials: a payment-key condition matches the
/// payment credential, a delegation condition matches the stake credential of a
/// base address, so any normal wallet clears the floor.
fn holds_min_ada(inputs: List<Input>, claimer: ByteArray, minimum: Int) -> Bool {
  minimum <= 0
    || list.any(
      inputs,
      fn(input) {
        let address = input.output.address
        let pays = when address.payment_credential is {
          VerificationKey(hash) -> hash == claimer
          _ -> False
        }
        let stakes = when address.stake_credential is {
          Some(Inline(VerificationKey(hash))) -> hash == claimer
          _ -> False
        }
        (pays || stakes) && lovelace_of(input.output.value) >= minimum
      },
    )
}

/// A UTxO consumed by the transaction, owned by `claimer`, holding enough of the token.
fn holds_token(
  inputs: List<Input>,
  claimer: ByteArray,
  policy: PolicyId,
  name: AssetName,
  min_amount: Int,
) -> Bool {
  list.any(
    inputs,
    fn(input) {
      when input.output.address.payment_credential is {
        VerificationKey(hash) ->
          hash == claimer && quantity_of(input.output.value, policy, name) >= min_amount
        _ -> False
      }
    },
  )
}

fn is_eligible(
  condition: Condition,
  claimer: ByteArray,
  proof: List<ByteArray>,
  index: Int,
  root: ByteArray,
  inputs: List<Input>,
  certificates: List<Certificate>,
) -> Bool {
  when condition is {
    DelegateToPool { pool_id } ->
      has_delegation_certificate(
        certificates,
        claimer,
        fn(delegate) { delegate_matches_pool(delegate, pool_id) },
      )
    DelegateToDRep { drep } ->
      has_delegation_certificate(
        certificates,
        claimer,
        fn(delegate) { delegate_matches_drep(delegate, drep) },
      )
    HoldToken { policy, name, min_amount } ->
      holds_token(inputs, claimer, policy, name, min_amount)
    AllowList -> merkle.verify(claimer, proof, index, root)
    Anyone -> True
  }
}

/// Exactly one output pays at least `per_claim` to a key that signed the
/// transaction — the claimant's own address.
fn pays_claimant(
  outputs: List<Output>,
  reward: Reward,
  per_claim: Int,
  signers: List<ByteArray>,
) -> Bool {
  list.any(
    outputs,
    fn(output) {
      when output.address.payment_credential is {
        VerificationKey(hash) ->
          list.has(signers, hash) && reward_quantity(output.value, reward) >= per_claim
        _ -> False
      }
    },
  )
}


// --------------------------------------------------------------- claim --------

fn validate_claim(
  datum: CampaignDatum,
  own: Output,
  tx: Transaction,
  claimer: ByteArray,
  proof: List<ByteArray>,
  index: Int,
  campaign_nft_policy: PolicyId,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  let Transaction { inputs, outputs, extra_signatories, certificates, .. } = tx
  let now = now_of(tx)
  let settings = protocol_settings.read(tx, settings_policy, settings_token_name)

  // 1. identity: this input is a campaign.
  let identity = carries_campaign_nft(own.value, campaign_nft_policy)
  // 2. time window.
  let in_window = now >= datum.starts_at && now < datum.ends_at
  // 3. protocol pause.
  let not_paused = !settings.pause_protocol
  // 4. hard cap.
  let under_cap = list.length(datum.claimed) < datum.max_claims
  // 5. eligibility, proven in this transaction.
  let eligible =
    is_eligible(
      datum.condition,
      claimer,
      proof,
      index,
      datum.root,
      inputs,
      certificates,
    )
  // 6. one claim per claimer key — and the claimer must prove that key. Without
  //    the signature an open campaign could be drained by inventing a fresh key
  //    per claim, which is exactly the list the next rule grows.
  let first_claim = !list.has(datum.claimed, claimer)
  let claimer_signed = list.has(extra_signatories, claimer)
  // 7. exactly one continuation, worth exactly the reward less one claim, with
  //    the claimer appended and nothing else changed.
  let continuations = continuations(outputs, own.address)
  expect [continuation] = continuations
  let expected_datum =
    CampaignDatum { ..datum, claimed: list.push(datum.claimed, claimer) }
  let value_ok =
    same_value(
      continuation.value,
      difference(own.value, reward_value(datum.reward, datum.per_claim)),
    )
  let datum_ok = has_datum(continuation, expected_datum)
  let nft_ok = carries_campaign_nft(continuation.value, campaign_nft_policy)
  // 8. the reward reaches the claimant.
  let paid = pays_claimant(outputs, datum.reward, datum.per_claim, extra_signatories)

  identity
    && in_window
    && not_paused
    && under_cap
    && eligible
    && first_claim
    && claimer_signed
    && value_ok
    && datum_ok
    && nft_ok
    && paid
    && holds_min_ada(inputs, claimer, datum.min_holder_ada)
}


// ------------------------------------------------------- creator actions -----

fn validate_close(
  datum: CampaignDatum,
  own: Output,
  tx: Transaction,
  campaign_nft_policy: PolicyId,
) -> Bool {
  let Transaction { outputs, extra_signatories, withdrawals, .. } = tx
  let authorized = authorization.is_authorized(datum.creator, extra_signatories, withdrawals)
  let first_close = !datum.closed
  let continuations = continuations(outputs, own.address)
  expect [continuation] = continuations
  let datum_ok = has_datum(continuation, CampaignDatum { ..datum, closed: True })
  let value_ok = same_value(continuation.value, own.value)
  let nft_ok = carries_campaign_nft(continuation.value, campaign_nft_policy)
  authorized && first_close && datum_ok && value_ok && nft_ok
}

fn validate_withdraw(
  datum: CampaignDatum,
  own: Output,
  tx: Transaction,
  campaign_nft_policy: PolicyId,
  vault_reserve: Int,
) -> Bool {
  let Transaction { outputs, extra_signatories, withdrawals, .. } = tx
  let authorized = authorization.is_authorized(datum.creator, extra_signatories, withdrawals)
  // Either the campaign ran its course, or the creator closed it early.
  let ended = datum.closed || now_of(tx) >= datum.ends_at
  let reward_qty = reward_quantity(own.value, datum.reward)
  let payout =
    when datum.reward is {
      Lovelace -> reward_qty - vault_reserve
      Token { .. } -> reward_qty
    }
  let enough_for_reserve =
    when datum.reward is {
      Lovelace -> reward_qty >= vault_reserve
      Token { .. } -> True
    }
  let continuations = continuations(outputs, own.address)
  expect [continuation] = continuations
  // The vault keeps its identity plus the lovelace reserve; the reward leaves in full.
  let keeps_identity =
    same_value(
      continuation.value,
      kept_value(own.value, datum.reward, reward_qty, campaign_nft_policy, vault_reserve),
    )
  let datum_ok = has_datum(continuation, datum)
  let pays_out = rewards_creator(outputs, datum, payout)
  authorized && ended && enough_for_reserve && keeps_identity && datum_ok && pays_out
}

/// What a campaign vault keeps when the creator withdraws the remaining reward:
/// the identity NFT, and — for lovelace campaigns — enough ADA to stay valid.
fn kept_value(
  own_value: Assets,
  reward: Reward,
  reward_qty: Int,
  nft_policy: PolicyId,
  reserve: Int,
) -> Assets {
  when reward is {
    Lovelace -> merge(nft_unit(own_value, nft_policy), from_lovelace(reserve))
    Token { .. } ->
      difference(own_value, reward_value(reward, reward_qty))
  }
}

/// The creator receives the whole remaining reward of the campaign's asset.
fn rewards_creator(outputs: List<Output>, datum: CampaignDatum, remaining: Int) -> Bool {
  list.any(
    outputs,
    fn(output) {
      authorizes(output, datum.creator) && reward_quantity(output.value, datum.reward) >= remaining
    },
  )
}

fn authorizes(output: Output, credential: Credential) -> Bool {
  when output.address.payment_credential is {
    VerificationKey(hash) ->
      when credential is {
        VerificationKey(expected) -> hash == expected
        _ -> False
      }
    _ -> False
  }
}

fn validate_update_root(
  datum: CampaignDatum,
  own: Output,
  tx: Transaction,
  new_root: ByteArray,
  campaign_nft_policy: PolicyId,
) -> Bool {
  let Transaction { outputs, extra_signatories, withdrawals, .. } = tx
  let authorized = authorization.is_authorized(datum.creator, extra_signatories, withdrawals)
  let allowlist =
    when datum.condition is {
      AllowList -> True
      _ -> False
    }
  let before_start = now_of(tx) < datum.starts_at
  let untouched = list.length(datum.claimed) == 0
  let well_formed = bytearray.length(new_root) == 32
  let continuations = continuations(outputs, own.address)
  expect [continuation] = continuations
  let datum_ok = has_datum(continuation, CampaignDatum { ..datum, root: new_root })
  let value_ok = same_value(continuation.value, own.value)
  let nft_ok = carries_campaign_nft(continuation.value, campaign_nft_policy)
  authorized
    && allowlist
    && before_start
    && untouched
    && well_formed
    && datum_ok
    && value_ok
    && nft_ok
}

// ------------------------------------------------------------- validator -----

validator campaign(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  campaign_nft_policy: PolicyId,
  /// Lovelace the vault keeps when it is emptied, so the identity NFT stays in a
  /// valid UTxO instead of an unspendable one with no ADA.
  vault_reserve: Int,
) {
  spend(
    _datum: Option<Data>,
    redeemer: Data,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect action: CampaignAction = redeemer
    let own = own_input(tx, own_ref)
    // A UTxO at this address without the campaign NFT is not a campaign.
    let is_campaign = carries_campaign_nft(own.value, campaign_nft_policy)
    expect InlineDatum(raw) = own.datum
    expect datum: CampaignDatum = raw

    is_campaign
      && when action is {
      Claim { claimer, proof, index } ->
        validate_claim(
          datum,
          own,
          tx,
          claimer,
          proof,
          index,
          campaign_nft_policy,
          settings_policy,
          settings_token_name,
        )
      Close -> validate_close(datum, own, tx, campaign_nft_policy)
      WithdrawRemaining ->
        validate_withdraw(datum, own, tx, campaign_nft_policy, vault_reserve)
      UpdateRoot { root } ->
        validate_update_root(datum, own, tx, root, campaign_nft_policy)
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------
// Fixtures for one 10 ADA campaign paying 2 ADA per claim, open from 1000 to
// 2000 ms. The vault address is any script address; identity comes from the NFT,
// not from the address.

const test_nft_policy: PolicyId =
  #"22222222222222222222222222222222222222222222222222222222"

const test_nft_name: AssetName = "campaign"

const test_creator: ByteArray =
  #"33333333333333333333333333333333333333333333333333333333"

const test_claimer: ByteArray =
  #"44444444444444444444444444444444444444444444444444444444"

const test_other_claimer: ByteArray =
  #"66666666666666666666666666666666666666666666666666666666"

const test_pool: ByteArray =
  #"55555555555555555555555555555555555555555555555555555555"

const vault_ada: Int = 10_000_000

/// A token the claimant holds in a wallet — unrelated to the campaign NFT.
const test_token_policy: PolicyId =
  #"77777777777777777777777777777777777777777777777777777777"

const test_token_name: AssetName = #"484f4c44"

const test_reserve: Int = 2_000_000

/// Default spam floor in the fixtures; tests override it through the datum.
const test_min_holder: Int = 5_000_000

fn vault_address() -> Address {
  address.from_script(test_nft_policy)
}

fn nft_value(ada: Int) -> Assets {
  add(from_lovelace(ada), test_nft_policy, test_nft_name, 1)
}

fn base_datum(condition: Condition) -> CampaignDatum {
  CampaignDatum {
    creator: VerificationKey(test_creator),
    reward: Lovelace,
    per_claim: 2_000_000,
    max_claims: 10,
    claimed: [],
    starts_at: 1000,
    ends_at: 2000,
    closed: False,
    condition,
    root: "",
    min_holder_ada: test_min_holder,
  }
}

fn pool_datum() -> CampaignDatum {
  base_datum(DelegateToPool { pool_id: test_pool })
}

fn pool_certificate() -> Certificate {
  DelegateCredential {
    credential: VerificationKey(test_claimer),
    delegate: DelegateBlockProduction { stake_pool: test_pool },
  }
}

fn vault_input(own_ref: OutputReference, value: Assets, datum: CampaignDatum) -> Input {
  Input {
    output_reference: own_ref,
    output: Output {
      address: vault_address(),
      value,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn continuation(value: Assets, datum: CampaignDatum) -> Output {
  Output {
    address: vault_address(),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn payout_output(value: Assets, key: ByteArray) -> Output {
  Output {
    address: address.from_verification_key(key),
    value,
    datum: NoDatum,
    reference_script: None,
  }
}

/// A claim transaction for `datum`, at `now`, with the given continuation value
/// and certificate list.
/// A UTxO the claimant owns, holding `ada` lovelace — the spam-floor fixture.
fn holder_input(ada: Int) -> Input {
  Input {
    output_reference: mock_output_reference(9),
    output: Output {
      address: address.from_verification_key(test_claimer),
      value: from_lovelace(ada),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn claim_tx(
  datum: CampaignDatum,
  now: Int,
  cont_value: Assets,
  certificates: List<Certificate>,
  own_value: Assets,
) -> Transaction {
  claim_tx_holding(datum, now, cont_value, certificates, own_value, 10_000_000)
}

/// The same claim, with the claimant's own ADA input worth `held` lovelace.
fn claim_tx_holding(
  datum: CampaignDatum,
  now: Int,
  cont_value: Assets,
  certificates: List<Certificate>,
  own_value: Assets,
  held: Int,
) -> Transaction {
  let own_ref = mock_output_reference(0)
  let expected_datum =
    CampaignDatum { ..datum, claimed: list.push(datum.claimed, test_claimer) }
  Transaction {
    ..placeholder,
    inputs: [vault_input(own_ref, own_value, datum), holder_input(held)],
    outputs: [
      continuation(cont_value, expected_datum),
      payout_output(from_lovelace(2_000_000), test_claimer),
    ],
    certificates,
    extra_signatories: [test_claimer],
    validity_range: interval.between(now, now + 100),
  }
}

/// A UTxO that belongs to the claimant and holds `amount` of the requirement token.
fn holding_input(amount: Int) -> Input {
  Input {
    output_reference: mock_output_reference(7),
    output: Output {
      address: address.from_verification_key(test_claimer),
      value: add(from_lovelace(3_000_000), test_token_policy, test_token_name, amount),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn token_holding_datum(min_amount: Int) -> CampaignDatum {
  base_datum(
    HoldToken {
      policy: test_token_policy,
      name: test_token_name,
      min_amount,
    },
  )
}

/// A claim whose inputs include the claimant's token UTxO.
fn token_claim_tx(min_amount: Int, held: Int) -> Transaction {
  let base =
    claim_tx(
      token_holding_datum(min_amount),
      1500,
      nft_value(8_000_000),
      [],
      nft_value(vault_ada),
    )
  Transaction { ..base, inputs: list.concat(base.inputs, [holding_input(held)]) }
}

fn drep_datum(drep: ByteArray) -> CampaignDatum {
  base_datum(DelegateToDRep { drep: VerificationKey(drep) })
}

fn vote_certificate(drep: ByteArray) -> Certificate {
  DelegateCredential {
    credential: VerificationKey(test_claimer),
    delegate: DelegateVote { delegate_representative: Registered(VerificationKey(drep)) },
  }
}

fn happy_path(now: Int) -> Transaction {
  claim_tx(
    pool_datum(),
    now,
    nft_value(8_000_000),
    [pool_certificate()],
    nft_value(vault_ada),
  )
    |> with_settings(False)
}

fn run_claim(tx: Transaction) -> Bool {
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Claim {
      claimer: test_claimer,
      proof: [],
      index: 0,
    },
    mock_output_reference(0),
    tx,
  )
}

test success_claim_with_pool_delegation() {
  run_claim(happy_path(1500))
}

test fail_when_protocol_paused() fail {
  claim_tx(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
    |> with_settings(True)
    |> run_claim
}

test fail_before_start() fail {
  run_claim(happy_path(500))
}

test fail_at_end() fail {
  run_claim(happy_path(2000))
}

test fail_without_delegation_certificate() fail {
  claim_tx(pool_datum(), 1500, nft_value(8_000_000), [], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test fail_with_wrong_pool() fail {
  let wrong =
    DelegateCredential {
      credential: VerificationKey(test_claimer),
      delegate: DelegateBlockProduction { stake_pool: test_other_claimer },
    }
  claim_tx(pool_datum(), 1500, nft_value(8_000_000), [wrong], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test fail_second_claim_by_same_key() fail {
  let datum = CampaignDatum { ..pool_datum(), claimed: [test_claimer] }
  claim_tx(datum, 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test fail_when_cap_reached() fail {
  let datum =
    CampaignDatum { ..pool_datum(), max_claims: 1, claimed: [test_other_claimer] }
  claim_tx(datum, 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test fail_when_continuation_keeps_too_much() fail {
  claim_tx(pool_datum(), 1500, nft_value(8_500_000), [pool_certificate()], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test fail_when_vault_has_no_campaign_nft() fail {
  claim_tx(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], from_lovelace(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test success_open_claim_needs_no_proof() {
  let tx =
    claim_tx(base_datum(Anyone), 1500, nft_value(8_000_000), [], nft_value(vault_ada))
      |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Claim {
      claimer: test_claimer,
      proof: [],
      index: 0,
    },
    mock_output_reference(0),
    tx,
  )
}

test success_open_claim_ignores_a_root() {
  // A leftover root must not gate an open campaign: `Anyone` never reads it.
  let datum = CampaignDatum { ..base_datum(Anyone), root: merkle.hash_leaf(test_other_claimer) }
  let tx =
    claim_tx(datum, 1500, nft_value(8_000_000), [], nft_value(vault_ada))
      |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Claim {
      claimer: test_claimer,
      proof: [],
      index: 0,
    },
    mock_output_reference(0),
    tx,
  )
}

test success_claim_with_token_holding() {
  token_claim_tx(5_000, 5_000)
    |> with_settings(False)
    |> run_claim
}

test success_token_holding_above_the_minimum() {
  token_claim_tx(5_000, 12_345)
    |> with_settings(False)
    |> run_claim
}

test fail_when_token_balance_is_below_the_minimum() fail {
  token_claim_tx(5_000, 4_999)
    |> with_settings(False)
    |> run_claim
}

test fail_when_the_token_utxo_stays_in_the_wallet() fail {
  // Same holder, but the transaction does not consume the token UTxO: a claim
  // must prove holding *in this transaction*, not from a snapshot.
  claim_tx(token_holding_datum(5_000), 1500, nft_value(8_000_000), [], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test success_claim_with_drep_delegation() {
  claim_tx(
    drep_datum(test_other_claimer),
    1500,
    nft_value(8_000_000),
    [vote_certificate(test_other_claimer)],
    nft_value(vault_ada),
  )
    |> with_settings(False)
    |> run_claim
}

test fail_with_wrong_drep() fail {
  claim_tx(
    drep_datum(test_other_claimer),
    1500,
    nft_value(8_000_000),
    [vote_certificate(test_pool)],
    nft_value(vault_ada),
  )
    |> with_settings(False)
    |> run_claim
}

test success_when_the_wallet_holds_exactly_the_floor() {
  claim_tx_holding(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada), test_min_holder)
    |> with_settings(False)
    |> run_claim
}

test fail_when_the_wallet_holds_less_than_the_floor() fail {
  claim_tx_holding(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada), test_min_holder - 1)
    |> with_settings(False)
    |> run_claim
}

test success_when_the_campaign_sets_no_floor() {
  // A campaign created with `min_holder_ada: 0` accepts a claimer with almost no
  // ADA — the floor is a per-campaign choice, not a protocol constant.
  let datum = CampaignDatum { ..pool_datum(), min_holder_ada: 0 }
  claim_tx_holding(datum, 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada), 1)
    |> with_settings(False)
    |> run_claim
}

test fail_when_the_campaign_asks_for_more_than_the_wallet_holds() fail {
  let datum = CampaignDatum { ..pool_datum(), min_holder_ada: 50_000_000 }
  claim_tx_holding(datum, 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada), 10_000_000)
    |> with_settings(False)
    |> run_claim
}

test fail_when_no_input_belongs_to_the_claimer() fail {
  // The claimer appears only as a certificate witness: no input of their own, so
  // the floor cannot be met.
  let tx = claim_tx(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
  let own_ref = mock_output_reference(0)
  let without_holder =
    Transaction { ..tx, inputs: [vault_input(own_ref, nft_value(vault_ada), pool_datum())] }
  with_settings(without_holder, False)
    |> run_claim
}

test success_second_claim_by_another_key() {
  // The vault already paid one claimer; another key claims afterwards. This is
  // the case the preprod demos hit second.
  let datum = CampaignDatum { ..pool_datum(), claimed: [test_other_claimer] }
  claim_tx(datum, 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
    |> with_settings(False)
    |> run_claim
}

test success_second_claim_open_campaign() {
  // The exact shape of the preprod demo: 1 ADA per claim, cap 5, one claimer
  // already paid, anybody may claim, no floor.
  let datum =
    CampaignDatum {
      ..base_datum(Anyone),
      per_claim: 1_000_000,
      max_claims: 5,
      claimed: [test_other_claimer],
      min_holder_ada: 0,
    }
  claim_tx(datum, 1500, nft_value(5_000_000), [], nft_value(6_000_000))
    |> with_settings(False)
    |> run_claim
}

test fail_when_the_claimer_does_not_sign() fail {
  // Someone else signs: the claimer key is not witnessed, so the claim would add
  // a key nobody controls to `claimed`.
  let tx = claim_tx(pool_datum(), 1500, nft_value(8_000_000), [pool_certificate()], nft_value(vault_ada))
  let signed_by_another = Transaction { ..tx, extra_signatories: [test_other_claimer] }
  with_settings(signed_by_another, False)
    |> run_claim
}

test success_allowlist_claim() {
  let root = merkle.hash_leaf(test_claimer)
  let datum = CampaignDatum { ..base_datum(AllowList), root }
  let tx =
    claim_tx(datum, 1500, nft_value(8_000_000), [], nft_value(vault_ada))
      |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Claim {
      claimer: test_claimer,
      proof: [],
      index: 0,
    },
    mock_output_reference(0),
    tx,
  )
}

test fail_allowlist_with_wrong_root() fail {
  let datum =
    CampaignDatum { ..base_datum(AllowList), root: merkle.hash_leaf(test_other_claimer) }
  let tx =
    claim_tx(datum, 1500, nft_value(8_000_000), [], nft_value(vault_ada))
      |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Claim {
      claimer: test_claimer,
      proof: [],
      index: 0,
    },
    mock_output_reference(0),
    tx,
  )
}

test success_close_by_creator() {
  let datum = pool_datum()
  let own_ref = mock_output_reference(0)
  let closed = CampaignDatum { ..datum, closed: True }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [continuation(nft_value(vault_ada), closed)],
      extra_signatories: [test_creator],
      validity_range: interval.between(1500, 1600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Close,
    own_ref,
    tx,
  )
}

test fail_close_by_stranger() fail {
  let datum = pool_datum()
  let own_ref = mock_output_reference(0)
  let closed = CampaignDatum { ..datum, closed: True }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [continuation(nft_value(vault_ada), closed)],
      extra_signatories: [test_claimer],
      validity_range: interval.between(1500, 1600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    Close,
    own_ref,
    tx,
  )
}

test fail_withdraw_before_end() fail {
  let datum = pool_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [
        continuation(nft_value(0), datum),
        payout_output(from_lovelace(vault_ada), test_creator),
      ],
      extra_signatories: [test_creator],
      validity_range: interval.between(1500, 1600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    WithdrawRemaining,
    own_ref,
    tx,
  )
}

test success_withdraw_after_end() {
  let datum = pool_datum()
  let own_ref = mock_output_reference(0)
  let keep = add(from_lovelace(test_reserve), test_nft_policy, test_nft_name, 1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [
        continuation(keep, datum),
        payout_output(from_lovelace(vault_ada - test_reserve), test_creator),
      ],
      extra_signatories: [test_creator],
      validity_range: interval.between(2500, 2600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    WithdrawRemaining,
    own_ref,
    tx,
  )
}

test success_withdraw_after_close() {
  let datum = CampaignDatum { ..pool_datum(), closed: True }
  let own_ref = mock_output_reference(0)
  let keep = add(from_lovelace(test_reserve), test_nft_policy, test_nft_name, 1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [
        continuation(keep, datum),
        payout_output(from_lovelace(vault_ada - test_reserve), test_creator),
      ],
      extra_signatories: [test_creator],
      validity_range: interval.between(1500, 1600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    WithdrawRemaining,
    own_ref,
    tx,
  )
}

test fail_withdraw_keeps_no_reserve() fail {
  let datum = pool_datum()
  let own_ref = mock_output_reference(0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [vault_input(own_ref, nft_value(vault_ada), datum)],
      outputs: [
        // NFT only, no ADA: not a valid UTxO on Cardano, and not what the rule allows.
        continuation(add(from_lovelace(0), test_nft_policy, test_nft_name, 1), datum),
        payout_output(from_lovelace(vault_ada), test_creator),
      ],
      extra_signatories: [test_creator],
      validity_range: interval.between(2500, 2600),
    }
    |> with_settings(False)
  campaign.spend(
    test_settings_policy,
    test_settings_token_name,
    test_nft_policy,
    test_reserve,
    None,
    WithdrawRemaining,
    own_ref,
    tx,
  )
}
