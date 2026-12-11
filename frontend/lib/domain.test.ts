import { describe, expect, it } from 'vitest';
import {
  formatAda,
  campaignStatus,
  claimState,
  claimsLeft,
  conditionLabel,
  depositNeeded,
  formatReward,
  formatUnits,
  progressPercent,
  shorten,
  summarizeCampaigns,
  toRawUnits,
  formatDuration,
  type Campaign,
} from './domain';

const NOW = Date.parse('2026-12-10T18:00:00Z');

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'demo-1',
    name: 'Pool Blox delegator drop',
    creator: 'addr_test1creator',
    condition: { kind: 'pool', poolId: 'pool1abcdefghijklmnopqrstuvwxyz0123456789' },
    reward: { unit: 'lovelace', amount: '1000000', symbol: 'ADA' },
    maxClaims: 100,
    claimCount: 23,
    startsAt: '2026-12-10T12:00:00Z',
    endsAt: '2026-12-13T18:00:00Z',
    createdAt: '2026-12-10T11:00:00Z',
    network: 'demo',
    ...overrides,
  };
}

describe('campaignStatus', () => {
  it('is active inside the window', () => {
    expect(campaignStatus(campaign(), NOW)).toBe('active');
  });

  it('is upcoming before the start', () => {
    expect(campaignStatus(campaign(), Date.parse('2026-12-10T09:00:00Z'))).toBe('upcoming');
  });

  it('is ended at and after the end', () => {
    expect(campaignStatus(campaign(), Date.parse('2026-12-13T18:00:00Z'))).toBe('ended');
  });

  it('is exhausted when all claims are used, even inside the window', () => {
    expect(campaignStatus(campaign({ claimCount: 100 }), NOW)).toBe('exhausted');
  });

  it('paused wins over everything', () => {
    expect(campaignStatus(campaign({ paused: true, claimCount: 100 }), NOW)).toBe('paused');
  });
});

describe('claimState', () => {
  const ready = { now: NOW, connected: true };

  it('asks to connect before anything else usable', () => {
    expect(claimState(campaign(), { now: NOW, connected: false })).toBe('connect');
  });

  it('is ready for a connected wallet inside the window', () => {
    expect(claimState(campaign(), ready)).toBe('ready');
  });

  it('blocks a second claim', () => {
    expect(claimState(campaign(), { ...ready, alreadyClaimed: true })).toBe('already-claimed');
  });

  it('mirrors the campaign status', () => {
    expect(claimState(campaign({ paused: true }), ready)).toBe('paused');
    expect(claimState(campaign(), { now: Date.parse('2026-12-01T00:00:00Z'), connected: true })).toBe('upcoming');
    expect(claimState(campaign(), { now: Date.parse('2026-12-20T00:00:00Z'), connected: true })).toBe('ended');
    expect(claimState(campaign({ claimCount: 100 }), ready)).toBe('exhausted');
  });
});

describe('derived numbers', () => {
  it('counts claims left, never negative', () => {
    expect(claimsLeft(campaign())).toBe(77);
    expect(claimsLeft(campaign({ claimCount: 140 }))).toBe(0);
  });

  it('computes the deposit from reward and max claims', () => {
    expect(depositNeeded(campaign())).toBe(100_000_000n);
  });

  it('rounds and clamps progress', () => {
    expect(progressPercent(campaign())).toBe(23);
    expect(progressPercent(campaign({ claimCount: 0 }))).toBe(0);
    expect(progressPercent(campaign({ claimCount: 300 }))).toBe(100);
    expect(progressPercent({ claimCount: 1, maxClaims: 0 })).toBe(0);
  });
});

describe('formatting', () => {
  it('formats lovelace rewards as ADA', () => {
    expect(formatReward({ unit: 'lovelace', amount: '1234567', symbol: 'ADA' })).toBe('1.234567 ₳');
    expect(formatReward({ unit: 'lovelace', amount: '2000000', symbol: 'ADA' })).toBe('2 ₳');
  });

  it('formats asset rewards with their own decimals', () => {
    expect(formatReward({ unit: 'asset', amount: '1500000', symbol: 'BLOX', decimals: 6 })).toBe('1.5 BLOX');
    expect(formatReward({ unit: 'asset', amount: '42', symbol: 'NFT' })).toBe('42 NFT');
  });

  it('formats raw units without floating point', () => {
    expect(formatUnits('1', 6)).toBe('0.000001');
    expect(formatUnits('1000000', 6)).toBe('1');
    expect(formatUnits('-1500000', 6)).toBe('-1.5');
    expect(formatUnits('7', 0)).toBe('7');
  });

  it('shortens long identifiers only', () => {
    expect(shorten('abc')).toBe('abc');
    expect(shorten('0123456789abcdef', 4, 2)).toBe('0123…ef');
  });

  it('describes every condition kind', () => {
    expect(conditionLabel({ kind: 'pool', poolId: 'pool1aaaa' })).toContain('Delegate your stake');
    expect(conditionLabel({ kind: 'drep', drepId: 'drep1bbbb' })).toContain('voting power');
    expect(conditionLabel({ kind: 'token', policyId: 'abc', assetName: 'TOK', minAmount: '5' })).toContain('Hold at least 5');
    expect(conditionLabel({ kind: 'allowlist', root: 'ff' })).toContain('whitelist');
    expect(conditionLabel({ kind: 'open' })).toContain('anyone can claim');
  });
});

describe('toRawUnits', () => {
  it('converts decimals to raw units without floating point', () => {
    expect(toRawUnits('1.5', 6)).toBe('1500000');
    expect(toRawUnits('2', 6)).toBe('2000000');
    expect(toRawUnits('0.000001', 6)).toBe('1');
    expect(toRawUnits(',5', 1)).toBe('5');
    expect(toRawUnits('42', 0)).toBe('42');
  });

  it('rejects garbage and too many decimals', () => {
    expect(() => toRawUnits('abc', 6)).toThrow(/positive decimal/);
    expect(() => toRawUnits('-1', 6)).toThrow(/positive decimal/);
    expect(() => toRawUnits('1.1234567', 6)).toThrow(/too many decimals/i);
  });
});

describe('formatDuration', () => {
  it('formats days, hours and minutes', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(-5)).toBe('0m');
    expect(formatDuration(59_000)).toBe('0m');
    expect(formatDuration(12 * 60_000)).toBe('12m');
    expect(formatDuration(3 * 3_600_000 + 5 * 60_000)).toBe('3h 05m');
    expect(formatDuration(2 * 86_400_000 + 14 * 3_600_000)).toBe('2d 14h');
  });
});

describe('summarizeCampaigns', () => {
  it('counts by status and sums claims', () => {
    const overview = summarizeCampaigns(
      [
        campaign(), // active, 23/100
        campaign({ id: 'b', startsAt: '2027-01-01T00:00:00Z', claimCount: 0 }),
        campaign({ id: 'c', endsAt: '2026-01-01T00:00:00Z', claimCount: 10 }),
        campaign({ id: 'd', paused: true, claimCount: 0 }),
      ],
      NOW,
    );

    expect(overview.total).toBe(4);
    expect(overview.active).toBe(1);
    expect(overview.upcoming).toBe(1);
    expect(overview.ended).toBe(2);
    expect(overview.claimsUsed).toBe(33);
    expect(overview.claimsMax).toBe(400);
    expect(overview.claimUtilisation).toBe(8);
  });

  it('handles an empty list without dividing by zero', () => {
    const overview = summarizeCampaigns([], NOW);
    expect(overview).toMatchObject({ total: 0, claimUtilisation: 0 });
  });
});

describe('formatAda', () => {
  it('always shows two decimals with thousands separators', () => {
    expect(formatAda('5001311982')).toBe('5,001.31');
    expect(formatAda('1000000')).toBe('1.00');
    expect(formatAda('1500000')).toBe('1.50');
    expect(formatAda('0')).toBe('0.00');
    expect(formatAda('999')).toBe('0.00');
  });

  it('handles large and negative amounts', () => {
    expect(formatAda('1000000000000000')).toBe('1,000,000,000.00');
    expect(formatAda('-2500000')).toBe('-2.50');
  });
});
