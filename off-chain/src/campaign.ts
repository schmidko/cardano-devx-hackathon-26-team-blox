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
  | { kind: 'allowlist' }
  /** No proof: anyone may claim inside the window. */
  | { kind: 'open' };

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
  /**
   * Lovelace the claiming wallet must spend in one of its own inputs. Set by the
   * creator at funding time; `0n` disables the floor.
   */
  minHolderAda: bigint;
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
    case 'open':
      // Appended after allowlist so the existing constructor indices stand.
      return constr(4, []);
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
    BigInt(datum.minHolderAda),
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

// ------------------------------------------------------------------ decode ----
// The chain gives back Plutus Data in the "JSON" shape Mesh's `deserializeDatum`
// produces: `{ constructor, fields }`, `{ int }`, `{ bytes }`, `{ list }`. These
// helpers turn that back into the typed model, so the UI never sees raw Data.

type RawData =
  | { constructor: bigint | number; fields: RawData[] }
  | { int: bigint | number }
  | { bytes: string }
  | { list: RawData[] };

const rawConstr = (data: RawData): { alternative: number; fields: RawData[] } => {
  if (!("constructor" in data)) throw new Error("Expected a constructor in the campaign datum.");
  const node = data as { constructor: bigint | number; fields?: RawData[] };
  return { alternative: Number(node.constructor), fields: node.fields ?? [] };
};

const rawInt = (data: RawData): bigint => {
  if (!("int" in data)) throw new Error("Expected an integer in the campaign datum.");
  return BigInt(data.int);
};

const rawBytes = (data: RawData): Hex => {
  if (!("bytes" in data)) throw new Error("Expected bytes in the campaign datum.");
  return data.bytes;
};

const rawList = (data: RawData): RawData[] => {
  if ("list" in data) return data.list;
  // Aiken's `List<a>` is a plain Plutus list; Mesh may also hand back an array.
  if (Array.isArray(data)) return data as unknown as RawData[];
  throw new Error("Expected a list in the campaign datum.");
};

export function decodeCredential(data: RawData): Credential {
  const { alternative, fields } = rawConstr(data);
  const hash = rawBytes(fields[0]);
  return alternative === 0 ? { kind: "key", hash } : { kind: "script", hash };
}

export function decodeReward(data: RawData): Reward {
  const { alternative, fields } = rawConstr(data);
  if (alternative === 0) return { kind: "lovelace" };
  return { kind: "token", policy: rawBytes(fields[0]), name: rawBytes(fields[1]) };
}

export function decodeCondition(data: RawData): Condition {
  const { alternative, fields } = rawConstr(data);
  switch (alternative) {
    case 0:
      return { kind: "pool", poolId: rawBytes(fields[0]) };
    case 1:
      return { kind: "drep", drep: decodeCredential(fields[0]) };
    case 2:
      return {
        kind: "token",
        policy: rawBytes(fields[0]),
        name: rawBytes(fields[1]),
        minAmount: rawInt(fields[2]),
      };
    case 3:
      return { kind: "allowlist" };
    case 4:
      return { kind: "open" };
    default:
      throw new Error(`Unknown campaign condition alternative ${alternative}.`);
  }
}

/** Turn a Plutus datum (as `deserializeDatum` returns it) into the typed model. */
export function decodeCampaignDatum(data: unknown): CampaignDatum {
  const { alternative, fields } = rawConstr(data as RawData);
  if (alternative !== 0) throw new Error("Not a campaign datum.");

  return {
    creator: decodeCredential(fields[0]),
    reward: decodeReward(fields[1]),
    perClaim: rawInt(fields[2]),
    maxClaims: Number(rawInt(fields[3])),
    claimed: rawList(fields[4]).map((entry) => rawBytes(entry)),
    startsAt: rawInt(fields[5]),
    endsAt: rawInt(fields[6]),
    closed: rawConstr(fields[7]).alternative === 1,
    condition: decodeCondition(fields[8]),
    root: rawBytes(fields[9]),
    minHolderAda: rawInt(fields[10]),
  };
}

/** Decode a campaign action (useful for explorers and tests). */
export function decodeCampaignAction(data: unknown): CampaignAction {
  const { alternative, fields } = rawConstr(data as RawData);
  switch (alternative) {
    case 0:
      return {
        kind: "claim",
        claimer: rawBytes(fields[0]),
        proof: rawList(fields[1]).map((entry) => rawBytes(entry)),
        index: Number(rawInt(fields[2])),
      };
    case 1:
      return { kind: "close" };
    case 2:
      return { kind: "withdraw" };
    case 3:
      return { kind: "update-root", root: rawBytes(fields[0]) };
    default:
      throw new Error(`Unknown campaign action alternative ${alternative}.`);
  }
}
