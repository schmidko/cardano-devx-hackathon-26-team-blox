import { describe, expect, it } from 'vitest';
import { wireToCampaign, type WireCampaign } from './campaign-adapter';

/** The API returns bigints as strings; the UI model must come out typed. */
const wire: WireCampaign = {
  address: 'addr_test1wzcampaign',
  unit: 'aa'.repeat(28) + '63616d706169676e',
  lovelace: '20000000',
  datum: {
    creator: { kind: 'key', hash: 'bb'.repeat(28) },
    reward: { kind: 'lovelace' },
    perClaim: '2000000',
    maxClaims: 3,
    claimed: ['cc'.repeat(28)],
    startsAt: '1796937466892',
    endsAt: '1796941126892',
    closed: false,
    condition: { kind: 'pool', poolId: 'dd'.repeat(28) },
    root: '',
  },
};

describe('wireToCampaign', () => {
  it('maps ids, reward, claims and dates', () => {
    const campaign = wireToCampaign(wire, 'Pool Blox drop');

    expect(campaign.id).toBe(wire.address);
    expect(campaign.name).toBe('Pool Blox drop');
    expect(campaign.claimCount).toBe(1);
    expect(campaign.maxClaims).toBe(3);
    expect(campaign.reward).toEqual({ unit: 'lovelace', amount: '2000000', symbol: 'ADA' });
    expect(campaign.startsAt).toBe(new Date(1796937466892).toISOString());
    expect(campaign.condition).toEqual({ kind: 'pool', poolId: 'dd'.repeat(28) });
    expect(campaign.closed).toBe(false);
  });

  it('falls back to a shortened address when no name is known', () => {
    const campaign = wireToCampaign(wire);
    expect(campaign.name).toBe('Campaign addr_test1…mpaign');
  });

  it('decodes a token reward symbol from its asset name', () => {
    const campaign = wireToCampaign({
      ...wire,
      datum: { ...wire.datum, reward: { kind: 'token', policy: 'ee'.repeat(28), name: '424c4f58' } },
    });
    expect(campaign.reward).toEqual({
      unit: 'asset',
      amount: '2000000',
      symbol: 'BLOX',
      // The unit travels with the reward so the claim page can find the vault's
      // remaining balance for it.
      policyId: 'ee'.repeat(28),
      assetName: '424c4f58',
    });
  });

  it('maps every condition kind', () => {
    const allowlist = wireToCampaign({
      ...wire,
      datum: { ...wire.datum, condition: { kind: 'allowlist' }, root: 'ff'.repeat(32) },
    });
    expect(allowlist.condition).toEqual({ kind: 'allowlist', root: 'ff'.repeat(32) });

    const token = wireToCampaign({
      ...wire,
      datum: {
        ...wire.datum,
        condition: { kind: 'token', policy: 'aa'.repeat(28), name: '41', minAmount: '1000' },
      },
    });
    expect(token.condition).toEqual({
      kind: 'token',
      policyId: 'aa'.repeat(28),
      assetName: '41',
      minAmount: '1000',
    });

    const drep = wireToCampaign({
      ...wire,
      datum: { ...wire.datum, condition: { kind: 'drep', drep: { kind: 'key', hash: 'bb'.repeat(28) } } },
    });
    expect(drep.condition).toEqual({ kind: 'drep', drepId: 'bb'.repeat(28) });
  });
});
