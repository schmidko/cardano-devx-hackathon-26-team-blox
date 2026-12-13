import { readFile } from 'node:fs/promises';
import { deserializeDatum, serializeData } from '@meshsdk/core';
import { describe, expect, it } from 'vitest';
import {
  campaignActionData,
  campaignAddress,
  decodeCampaignAction,
  decodeCampaignDatum,
  campaignDatumData,
  campaignNftPolicy,
  conditionData,
  credentialData,
  merkleProof,
  merkleRoot,
  rewardData,
  rootFromProof,
  type CampaignDatum,
  type CampaignScripts,
  type Condition,
} from './campaign.js';

/**
 * These tests pin the Aiken data encoding. If a validator's field order or
 * constructor alternative changes, one of them fails here — long before a
 * transaction is built against the wrong shape.
 */

const key = (n: string) => n.repeat(28).slice(0, 56); // 28-byte hex
const ALICE = 'aa'.repeat(28);
const BOB = 'bb'.repeat(28);
const CAROL = 'cc'.repeat(28);

const datum: CampaignDatum = {
  creator: { kind: 'key', hash: ALICE },
  reward: { kind: 'lovelace' },
  perClaim: 2_000_000n,
  maxClaims: 10,
  claimed: [],
  startsAt: 1000n,
  endsAt: 2000n,
  closed: false,
  condition: { kind: 'pool', poolId: '55'.repeat(28) },
  root: '',
  minHolderAda: 5_000_000n,
};

describe('credential and reward encoding', () => {
  it('encodes key and script credentials as alternatives 0 and 1', () => {
    expect(credentialData({ kind: 'key', hash: ALICE })).toEqual({ alternative: 0, fields: [ALICE] });
    expect(credentialData({ kind: 'script', hash: ALICE })).toEqual({ alternative: 1, fields: [ALICE] });
  });

  it('encodes lovelace and token rewards', () => {
    expect(rewardData({ kind: 'lovelace' })).toEqual({ alternative: 0, fields: [] });
    expect(rewardData({ kind: 'token', policy: 'aa', name: '424c4f58' })).toEqual({
      alternative: 1,
      fields: ['aa', '424c4f58'],
    });
  });
});

describe('condition encoding', () => {
  it('maps each condition to its constructor alternative', () => {
    expect(conditionData({ kind: 'pool', poolId: '55' })).toEqual({ alternative: 0, fields: ['55'] });
    expect(conditionData({ kind: 'drep', drep: { kind: 'key', hash: ALICE } })).toEqual({
      alternative: 1,
      fields: [{ alternative: 0, fields: [ALICE] }],
    });
    expect(conditionData({ kind: 'token', policy: 'aa', name: '42', minAmount: 5n })).toEqual({
      alternative: 2,
      fields: ['aa', '42', 5n],
    });
    expect(conditionData({ kind: 'allowlist' })).toEqual({ alternative: 3, fields: [] });
  });
});

describe('campaign datum encoding', () => {
  it('keeps the validator field order and the boolean encoding', () => {
    const data = campaignDatumData(datum) as { alternative: number; fields: unknown[] };

    expect(data.alternative).toBe(0);
    expect(data.fields).toHaveLength(11);
    expect(data.fields[0]).toEqual({ alternative: 0, fields: [ALICE] }); // creator
    expect(data.fields[1]).toEqual({ alternative: 0, fields: [] }); // reward
    expect(data.fields[2]).toBe(2_000_000n); // per_claim
    expect(data.fields[3]).toBe(10n); // max_claims
    expect(data.fields[4]).toEqual([]); // claimed
    expect(data.fields[6]).toBe(2000n); // ends_at
    expect(data.fields[7]).toEqual({ alternative: 0, fields: [] }); // closed = false
    expect(data.fields[8]).toEqual({ alternative: 0, fields: ['55'.repeat(28)] }); // condition
    expect(data.fields[9]).toBe(''); // root
  });

  it('encodes closed = true as alternative 1', () => {
    const data = campaignDatumData({ ...datum, closed: true }) as { fields: unknown[] };
    expect(data.fields[7]).toEqual({ alternative: 1, fields: [] });
  });
});

describe('campaign action encoding', () => {
  it('encodes claim as 0 [claimer, proof, index]', () => {
    expect(
      campaignActionData({ kind: 'claim', claimer: ALICE, proof: ['aa', 'bb'], index: 3 }),
    ).toEqual({ alternative: 0, fields: [ALICE, ['aa', 'bb'], 3n] });
  });

  it('encodes the creator actions as 1, 2 and 3', () => {
    expect(campaignActionData({ kind: 'close' })).toEqual({ alternative: 1, fields: [] });
    expect(campaignActionData({ kind: 'withdraw' })).toEqual({ alternative: 2, fields: [] });
    expect(campaignActionData({ kind: 'update-root', root: 'ff'.repeat(32) })).toEqual({
      alternative: 3,
      fields: ['ff'.repeat(32)],
    });
  });
});

describe('Merkle helpers', () => {
  it('hashes a single leaf as its own root, with an empty proof', () => {
    const root = merkleRoot([ALICE]);
    expect(merkleProof([ALICE], 0)).toEqual([]);
    expect(rootFromProof(ALICE, [], 0)).toBe(root);
  });

  it('builds a proof for every leaf of a four-leaf tree', () => {
    const leaves = [ALICE, BOB, CAROL, key('dd')];
    const root = merkleRoot(leaves);

    leaves.forEach((leaf, index) => {
      const proof = merkleProof(leaves, index);
      expect(proof).toHaveLength(2);
      expect(rootFromProof(leaf, proof, index)).toBe(root);
    });
  });

  it('rejects a proof used with the wrong leaf or index', () => {
    const leaves = [ALICE, BOB, CAROL, key('dd')];
    const root = merkleRoot(leaves);
    const proof = merkleProof(leaves, 0);

    expect(rootFromProof(BOB, proof, 0)).not.toBe(root);
    expect(rootFromProof(ALICE, proof, 1)).not.toBe(root);
  });

  it('pads odd leaf counts by duplicating the last leaf', () => {
    const leaves = [ALICE, BOB, CAROL];
    const root = merkleRoot(leaves);
    leaves.forEach((leaf, index) => {
      expect(rootFromProof(leaf, merkleProof(leaves, index), index)).toBe(root);
    });
  });

  it('refuses an index outside the tree or an empty tree', () => {
    expect(() => merkleProof([ALICE], 1)).toThrow(/outside the tree/);
    expect(() => merkleRoot([])).toThrow(/at least one leaf/);
  });
});

describe('script derivation', () => {
  // Any valid PlutusV3 CBOR will do for the derivation tests; the real code comes
  // from the blueprint at deploy time.
  const scripts: CampaignScripts = {
    campaign: '4e4d01000033222220051200120011',
    campaignNft: '4e4d01000033222220051200120011',
  };

  it('derives a different policy id for a different seed', () => {
    const a = campaignNftPolicy(scripts, { txHash: '11'.repeat(32), index: 0 });
    const b = campaignNftPolicy(scripts, { txHash: '22'.repeat(32), index: 0 });
    const c = campaignNftPolicy(scripts, { txHash: '11'.repeat(32), index: 1 });

    expect(a).toMatch(/^[0-9a-f]{56}$/);
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('derives a testnet address for networkId 0', () => {
    const params = {
      settingsPolicy: '11'.repeat(28),
      settingsTokenName: '73657474696e6773',
      campaignNftPolicy: '22'.repeat(28),
      vaultReserve: 2_000_000n,
    };
    const address = campaignAddress(scripts, params, 0);
    expect(address.startsWith('addr_test1')).toBe(true);

    // Deterministic: same parameters, same address.
    expect(campaignAddress(scripts, params, 0)).toBe(address);
  });
});

describe('datum round trip', () => {
  it('encodes, serializes and decodes back to the same campaign', () => {
    const original: CampaignDatum = {
      creator: { kind: 'script', hash: 'aa'.repeat(28) },
      reward: { kind: 'token', policy: 'bb'.repeat(28), name: '424c4f58' },
      perClaim: 25_000_000n,
      maxClaims: 250,
      claimed: ['cc'.repeat(28), 'dd'.repeat(28)],
      startsAt: 1_700_000_000_000n,
      endsAt: 1_700_100_000_000n,
      closed: true,
      condition: { kind: 'token', policy: 'ee'.repeat(28), name: '42', minAmount: 1_000_000n },
      root: 'ff'.repeat(32),
      minHolderAda: 0n,
    };

    const cbor = serializeData(campaignDatumData(original));
    const decoded = decodeCampaignDatum(deserializeDatum(cbor));
    expect(decoded).toEqual(original);
  });

  it('decodes every condition kind', () => {
    const conditions: Condition[] = [
      { kind: 'pool', poolId: '55'.repeat(28) },
      { kind: 'drep', drep: { kind: 'key', hash: '66'.repeat(28) } },
      { kind: 'token', policy: '77'.repeat(28), name: '41', minAmount: 7n },
      { kind: 'allowlist' },
      { kind: 'open' },
    ];
    for (const condition of conditions) {
      const cbor = serializeData(campaignDatumData({ ...datum, condition }));
      expect(decodeCampaignDatum(deserializeDatum(cbor)).condition).toEqual(condition);
    }
  });

  it('decodes a claim action', () => {
    const cbor = serializeData(
      campaignActionData({ kind: 'claim', claimer: '88'.repeat(28), proof: ['99'], index: 2 }),
    );
    expect(decodeCampaignAction(deserializeDatum(cbor))).toEqual({
      kind: 'claim',
      claimer: '88'.repeat(28),
      proof: ['99'],
      index: 2,
    });
  });
});


describe("claim continuation", () => {
  it("prepends the claimer, matching Aiken's list.push", async () => {
    // The validator compares against `list.push(claimed, claimer)`, which is
    // `[claimer, ..claimed]`. Appending matched while the list was empty and broke
    // on every later claim.
    const source = await readFile(new URL("./campaign-tx.ts", import.meta.url), "utf8");
    expect(source).toContain("[input.action.claimer, ...input.datum.claimed]");
    expect(source).not.toContain("[...input.datum.claimed, input.action.claimer]");
  });
});
