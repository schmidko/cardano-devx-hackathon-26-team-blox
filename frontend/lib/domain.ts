/**
 * Domain model for claim campaigns — deliberately free of React, chain and UI
 * concerns so it can be unit-tested and reused by route handlers.
 *
 * The single most important idea: everything a claim page shows is a *derived*
 * value of (campaign, clock, wallet). Keeping these derivations pure is what
 * makes the UI testable and keeps it honest once the chain adapter replaces the
 * demo one.
 */

/** What a claimant has to prove, inside the claiming transaction. */
export type ConditionKind = 'pool' | 'drep' | 'token' | 'allowlist' | 'open';

export type Condition =
  | { kind: 'pool'; poolId: string }
  | { kind: 'drep'; drepId: string }
  | { kind: 'token'; policyId: string; assetName: string; minAmount: string }
  | { kind: 'allowlist'; root: string }
  /** No proof at all: anyone may claim while the window is open. */
  | { kind: 'open' };

/** Reward paid per claim. `amount` is raw units (lovelace or token units). */
export interface Reward {
  unit: 'lovelace' | 'asset';
  amount: string;
  symbol: string;
  decimals?: number;
  /** Set for `asset` rewards so a chain create can name the unit. */
  policyId?: string;
  assetName?: string;
}

export type Network = 'demo' | 'preprod' | 'mainnet';

export interface Campaign {
  /** URL slug: a chain address on preprod, a local id in demo mode. */
  id: string;
  name: string;
  creator: string;
  condition: Condition;
  reward: Reward;
  maxClaims: number;
  claimCount: number;
  /** ISO-8601, inclusive. */
  startsAt: string;
  endsAt: string;
  createdAt: string;
  network: Network;
  /** Set once a real campaign UTxO exists. */
  contractAddress?: string;
  /** Protocol-level pause flag (contracts-library Settings). */
  paused?: boolean;
  /** Campaign stopped early by its creator; the vault keeps its identity. */
  closed?: boolean;
  /** Assets currently in the vault (remaining reward), from chain mode. */
  vaultAssets?: Array<{ unit: string; quantity: string }>;
  /** Lovelace in the vault, from chain mode. */
  vaultLovelace?: string;
  /** Spam floor the campaign was created with (lovelace, string). */
  minHolderAda?: string;
  /** Created by the wallet this browser knows about (informational only). */
  mine?: boolean;
  /**
   * Demo-mode bookkeeping only. On chain this is a claim bitmap inside the
   * campaign datum, never a list of addresses.
   */
  claimedBy?: string[];
}

export interface CampaignDraft {
  name: string;
  /** Spam floor for the claiming wallet, in lovelace (raw). */
  minHolderAda?: string;
  condition: Condition;
  reward: Reward;
  maxClaims: number;
  startsAt: string;
  endsAt: string;
}

export type CampaignStatus = 'upcoming' | 'active' | 'ended' | 'exhausted' | 'paused';

export type ClaimState =
  | 'connect'
  | 'paused'
  | 'upcoming'
  | 'ended'
  | 'exhausted'
  | 'already-claimed'
  | 'ready';

export interface ClaimContext {
  now: number;
  connected: boolean;
  alreadyClaimed?: boolean;
}

export function campaignStatus(campaign: Campaign, now: number = Date.now()): CampaignStatus {
  if (campaign.paused) return 'paused';
  if (campaign.closed) return 'ended';
  if (now < Date.parse(campaign.startsAt)) return 'upcoming';
  if (now >= Date.parse(campaign.endsAt)) return 'ended';
  if (campaign.claimCount >= campaign.maxClaims) return 'exhausted';
  return 'active';
}

/** What the claim button should offer next — the whole state machine in one place. */
export function claimState(campaign: Campaign, ctx: ClaimContext): ClaimState {
  const status = campaignStatus(campaign, ctx.now);
  if (status === 'paused') return 'paused';
  if (status === 'upcoming') return 'upcoming';
  if (status === 'ended') return 'ended';
  if (status === 'exhausted') return 'exhausted';
  if (!ctx.connected) return 'connect';
  if (ctx.alreadyClaimed) return 'already-claimed';
  return 'ready';
}

export function claimsLeft(campaign: Campaign): number {
  return Math.max(0, campaign.maxClaims - campaign.claimCount);
}

/** Raw units the creator has to deposit to fund every possible claim. */
export function depositNeeded(campaign: Pick<Campaign, 'reward' | 'maxClaims'>): bigint {
  return BigInt(campaign.reward.amount) * BigInt(campaign.maxClaims);
}

export function progressPercent(campaign: Pick<Campaign, 'claimCount' | 'maxClaims'>): number {
  if (campaign.maxClaims <= 0) return 0;
  const pct = Math.round((campaign.claimCount / campaign.maxClaims) * 100);
  return Math.min(100, Math.max(0, pct));
}

/** Human-readable requirement sentence for the claim page. */
export function conditionLabel(condition: Condition): string {
  switch (condition.kind) {
    case 'pool':
      return `Delegate your stake to pool ${shorten(condition.poolId)} — the delegation is proven in the claim transaction.`;
    case 'drep':
      return `Delegate your voting power to DRep ${shorten(condition.drepId)} — proven in the claim transaction.`;
    case 'token':
      return `Hold at least ${condition.minAmount} of ${shorten(condition.policyId)}${condition.assetName ? `.${condition.assetName}` : ''} when you claim.`;
    case 'allowlist':
      return `Your key must be on the published whitelist (Merkle root ${shorten(condition.root)}, proven in the claim transaction).`;
    case 'open':
      return 'Open to everyone: no proof, no snapshot — anyone can claim while the window is open.';
  }
}

export function conditionKindLabel(kind: ConditionKind): string {
  switch (kind) {
    case 'pool':
      return 'Pool delegation';
    case 'drep':
      return 'DRep vote delegation';
    case 'token':
      return 'Token holding';
    case 'allowlist':
      return 'Whitelist';
    case 'open':
      return 'Open';
  }
}

export function formatReward(reward: Reward): string {
  if (reward.unit === 'lovelace') return `${formatUnits(reward.amount, 6)} ₳`;
  const decimals = reward.decimals ?? 0;
  return `${formatUnits(reward.amount, decimals)} ${reward.symbol}`;
}

/** Format raw units with `decimals`, trimming trailing zeros. */
export function formatUnits(raw: string, decimals: number): string {
  const value = BigInt(raw);
  if (decimals <= 0) return value.toString();
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const divisor = BigInt(10) ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = (abs % divisor).toString().padStart(decimals, '0').replace(/0+$/, '');
  const body = fraction.length > 0 ? `${whole}.${fraction}` : `${whole}`;
  return negative ? `-${body}` : body;
}

/**
 * Lovelace as ADA with exactly two decimals and thousands separators, e.g.
 * `5001311982` → `5,001.31`. Display only: never feed this back into a transaction.
 */
export function formatAda(rawLovelace: string): string {
  const value = BigInt(rawLovelace);
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = Number(abs / 1_000_000n);
  const cents = Number((abs % 1_000_000n) / 10_000n);
  const body = `${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
  return negative ? `-${body}` : body;
}

export function shorten(value: string, head = 8, tail = 6): string {
  const trimmed = value.trim();
  if (trimmed.length <= head + tail + 1) return trimmed;
  return `${trimmed.slice(0, head)}…${trimmed.slice(-tail)}`;
}

/** Parse a human decimal ("1.5", "42") into raw units for `decimals`. */
export function toRawUnits(input: string, decimals: number): string {
  const value = input.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(value)) {
    throw new Error(`Not a positive decimal: "${input}"`);
  }
  const [whole = '0', fraction = ''] = value.split('.');
  if (fraction.length > decimals) {
    throw new Error(`Too many decimals for ${decimals} places: "${input}"`);
  }
  const padded = fraction.padEnd(decimals, '0');
  return (BigInt(whole || '0') * BigInt(10) ** BigInt(decimals) + BigInt(padded || '0')).toString();
}

/** "2d 14h", "3h 05m", "12m" — for countdowns. Negative durations clamp to zero. */
export function formatDuration(ms: number): string {
  if (ms <= 0) return '0m';
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(rest).padStart(2, '0')}m`;
  return `${rest}m`;
}

export interface CampaignOverview {
  total: number;
  active: number;
  upcoming: number;
  ended: number;
  claimsUsed: number;
  claimsMax: number;
  /** Share of all possible claims already used, 0–100. */
  claimUtilisation: number;
}

/** Dashboard summary — pure, so the numbers are testable and never drift from the list. */
export function summarizeCampaigns(campaigns: Campaign[], now: number = Date.now()): CampaignOverview {
  const overview: CampaignOverview = {
    total: campaigns.length,
    active: 0,
    upcoming: 0,
    ended: 0,
    claimsUsed: 0,
    claimsMax: 0,
    claimUtilisation: 0,
  };

  for (const campaign of campaigns) {
    const status = campaignStatus(campaign, now);
    if (status === 'active') overview.active += 1;
    else if (status === 'upcoming') overview.upcoming += 1;
    else overview.ended += 1;
    overview.claimsUsed += campaign.claimCount;
    overview.claimsMax += campaign.maxClaims;
  }

  overview.claimUtilisation =
    overview.claimsMax > 0 ? Math.round((overview.claimsUsed / overview.claimsMax) * 100) : 0;

  return overview;
}
