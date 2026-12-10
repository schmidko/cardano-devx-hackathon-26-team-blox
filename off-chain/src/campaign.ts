/**
 * Campaign domain, Plutus-data encoding and Merkle helpers.
 *
 * This module is deliberately free of providers and wallets: it turns typed
 * campaign data into the exact `Data` shape the Aiken validators expect
 * (`on-chain/validators/campaign.ak`, `campaign_nft.ak`) and builds the Merkle
 * tree the allowlist uses. Everything here is unit-tested offline, so a broken
 * encoding fails in `just test`, not on chain.
 *
 * Encoding rules (Aiken's declaration order, Constr alternatives from 0):
 *   Credential   key = 0 [hash] | script = 1 [hash]
 *   Reward       lovelace = 0 [] | token = 1 [policy, name]
 *   Condition    pool = 0 [pool_id] | drep = 1 [credential]
 *                | token = 2 [policy, name, min] | allowlist = 3 []
 *   Action       claim = 0 [claimer, proof, index] | close = 1 []
 *                | withdraw = 2 [] | update-root = 3 [root]
 *   Bool         false = 0 [] | true = 1 []
 */

import { blake2b } from '@cardano-sdk/crypto';
import { applyParamsToScript, resolvePlutusScriptAddress, resolveScriptHash } from '@meshsdk/core';
import type { Data } from '@meshsdk/common';

/** A Cardano hash/address fragment, hex-encoded. */
export type Hex = string;

export type Credential = { kind: 'key'; hash: Hex } | { kind: 'script'; hash: Hex };

export type Reward = { kind: 'lovelace' } | { kind: 'token'; policy: Hex; name: Hex };

export type Condition =
  | { kind: 'pool'; poolId: Hex }
  | { kind: 'drep'; drep: Credential }
  | { kind: 'token'; policy: Hex; name: Hex; minAmount: bigint }
  | { kind: 'allowlist' };

export interface CampaignDatum {
  creator: Credential;
  reward: Reward;
  perClaim: bigint;
  maxClaims: number;
  /** Claimer keys (28 bytes, hex) already paid. */
  claimed: Hex[];
  /** POSIX milliseconds. */
  startsAt: bigint;
  endsAt: bigint;
  closed: boolean;
  condition: Condition;
  /** 32-byte Merkle root; empty string unless the condition is allowlist. */
  root: Hex;
}

export type CampaignAction =
  | { kind: 'claim'; claimer: Hex; proof: Hex[]; index: number }
  | { kind: 'close' }
  | { kind: 'withdraw' }
  | { kind: 'update-root'; root: Hex };

// ------------------------------------------------------------------ data ------

const constr = (alternative: number, fields: Data[] = []): Data => ({ alternative, fields });
const bool = (value: boolean): Data => constr(value ? 1 : 0, []);

export function credentialData(credential: Credential): Data {
  return credential.kind === 'key' ? constr(0, [credential.hash]) : constr(1, [credential.hash]);
}

export function rewardData(reward: Reward): Data {
  return reward.kind === 'lovelace' ? constr(0, []) : constr(1, [reward.policy, reward.name]);
}

export function conditionData(condition: Condition): Data {
  switch (condition.kind) {
    case 'pool':
      return constr(0, [condition.poolId]);
    case 'drep':
      return constr(1, [credentialData(condition.drep)]);
    case 'token':
      return constr(2, [condition.policy, condition.name, BigInt(condition.minAmount)]);
    case 'allowlist':
      return constr(3, []);
  }
}

/** The full campaign datum, in the validator's field order. */
export function campaignDatumData(datum: CampaignDatum): Data {
  return constr(0, [
    credentialData(datum.creator),
    rewardData(datum.reward),
    BigInt(datum.perClaim),
    BigInt(datum.maxClaims),
    datum.claimed.map((key) => key as Data),
    BigInt(datum.startsAt),
    BigInt(datum.endsAt),
    bool(datum.closed),
    conditionData(datum.condition),
    datum.root,
  ]);
}

export function campaignActionData(action: CampaignAction): Data {
  switch (action.kind) {
    case 'claim':
      return constr(0, [
        action.claimer,
        action.proof.map((sibling) => sibling as Data),
        BigInt(action.index),
      ]);
    case 'close':
      return constr(1, []);
    case 'withdraw':
      return constr(2, []);
    case 'update-root':
      return constr(3, [action.root]);
  }
}

// ------------------------------------------------------------------ merkle ----

/** blake2b-256 of the leaf bytes — the same hash the validator applies. */
export function hashLeaf(leafHex: Hex): Hex {
  return blake2b.hash(Buffer.from(leafHex, 'hex'), 32);
}

export function hashPair(leftHex: Hex, rightHex: Hex): Hex {
  return blake2b.hash(
    Buffer.concat([Buffer.from(leftHex, 'hex'), Buffer.from(rightHex, 'hex')]),
    32,
  );
}

/**
 * Sibling path for `index`, bottom-up. The tree is padded to a power of two by
 * duplicating the last leaf, so the on-chain positional check (bit `i` of the
 * index decides the side) holds for any leaf count.
 */
function levels(leaves: Hex[]): Hex[][] {
  if (leaves.length === 0) throw new Error('A Merkle tree needs at least one leaf.');
  let level = leaves.map(hashLeaf);
  let size = 1;
  while (size < level.length) size *= 2;
  while (level.length < size) level.push(level[level.length - 1]);

  const all: Hex[][] = [level];
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(hashPair(level[i], level[i + 1]));
    all.push(next);
    level = next;
  }
  return all;
}

export function merkleRoot(leaves: Hex[]): Hex {
  const tree = levels(leaves);
  return tree[tree.length - 1][0];
}

export function merkleProof(leaves: Hex[], index: number): Hex[] {
  if (index < 0 || index >= leaves.length) throw new Error(`Index ${index} is outside the tree.`);
  const tree = levels(leaves);
  const proof: Hex[] = [];
  let cursor = index;
  for (let depth = 0; depth < tree.length - 1; depth += 1) {
    proof.push(tree[depth][cursor % 2 === 0 ? cursor + 1 : cursor - 1]);
    cursor = Math.floor(cursor / 2);
  }
  return proof;
}

/** Local re-computation, mirroring the validator's `root/3`. */
export function rootFromProof(leafHex: Hex, proof: Hex[], index: number): Hex {
  let hash = hashLeaf(leafHex);
  let cursor = index;
  for (const sibling of proof) {
    hash = cursor % 2 === 0 ? hashPair(hash, sibling) : hashPair(sibling, hash);
    cursor = Math.floor(cursor / 2);
  }
  return hash;
}

// ------------------------------------------------------------- scripts --------

export interface CampaignScripts {
  /** CBOR of the compiled `campaign.campaign` script. */
  campaign: string;
  /** CBOR of the compiled `campaign_nft.campaign_nft` script. */
  campaignNft: string;
}

export interface CampaignParams {
  settingsPolicy: Hex;
  settingsTokenName: Hex;
  campaignNftPolicy: Hex;
  vaultReserve: bigint;
}

export const CAMPAIGN_NFT_NAME = 'campaign';

/** One-shot policy id for a given seed UTxO. */
export function campaignNftPolicy(scripts: CampaignScripts, seed: { txHash: Hex; index: number }): Hex {
  const applied = applyParamsToScript(
    scripts.campaignNft,
    [
      { alternative: 0, fields: [seed.txHash, BigInt(seed.index)] } as Data,
      CAMPAIGN_NFT_NAME as Data,
    ],
    'Mesh',
  );
  return resolveScriptHash(applied, 'V3');
}

export function campaignScriptHash(scripts: CampaignScripts, params: CampaignParams): Hex {
  const applied = applyParamsToScript(
    scripts.campaign,
    [
      params.settingsPolicy as Data,
      params.settingsTokenName as Data,
      params.campaignNftPolicy as Data,
      params.vaultReserve as unknown as Data,
    ],
    'Mesh',
  );
  return resolveScriptHash(applied, 'V3');
}

export function campaignAddress(scripts: CampaignScripts, params: CampaignParams, networkId = 0): string {
  const applied = applyParamsToScript(
    scripts.campaign,
    [
      params.settingsPolicy as Data,
      params.settingsTokenName as Data,
      params.campaignNftPolicy as Data,
      params.vaultReserve as unknown as Data,
    ],
    'Mesh',
  );
  return resolvePlutusScriptAddress({ code: applied, version: 'V3' }, networkId);
}
