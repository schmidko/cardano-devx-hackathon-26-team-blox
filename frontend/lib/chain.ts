/**
 * Server-side chain access for the campaign routes.
 *
 * Runs only in Node (route handlers): it resolves the connection through the
 * project's single `.env` seam and never exposes the provider key to the
 * browser. The decoder comes from the off-chain package, so the UI and the
 * validators agree on the datum shape by construction.
 */

import {
  createProvider,
  loadProviderEnv,
  type ProviderConfig,
} from 'cardano-devx-hackathon-26-team-blox-off-chain/node';
import {
  decodeCampaignDatum,
  type CampaignDatum,
} from 'cardano-devx-hackathon-26-team-blox-off-chain';
import { deserializeDatum } from '@meshsdk/core';

/**
 * What the API route sends to the browser: the same campaign, with every bigint
 * as a decimal string so `JSON.stringify` can carry it.
 */
export interface WireCampaign {
  address: string;
  unit: string;
  lovelace: string;
  datum: {
    creator: { kind: 'key' | 'script'; hash: string };
    reward: { kind: 'lovelace' } | { kind: 'token'; policy: string; name: string };
    perClaim: string;
    maxClaims: number;
    claimed: string[];
    startsAt: string;
    endsAt: string;
    closed: boolean;
    condition:
      | { kind: 'pool'; poolId: string }
      | { kind: 'drep'; drep: { kind: 'key' | 'script'; hash: string } }
      | { kind: 'token'; policy: string; name: string; minAmount: string }
      | { kind: 'allowlist' };
    root: string;
  };
}

export function toWire(campaign: ChainCampaign): WireCampaign {
  const { datum } = campaign;
  return {
    address: campaign.address,
    unit: campaign.unit,
    lovelace: campaign.lovelace,
    datum: {
      creator: datum.creator,
      reward: datum.reward,
      perClaim: datum.perClaim.toString(),
      maxClaims: datum.maxClaims,
      claimed: datum.claimed,
      startsAt: datum.startsAt.toString(),
      endsAt: datum.endsAt.toString(),
      closed: datum.closed,
      condition:
        datum.condition.kind === 'token'
          ? { ...datum.condition, minAmount: datum.condition.minAmount.toString() }
          : datum.condition,
      root: datum.root,
    },
  };
}

export interface ChainCampaign {
  address: string;
  datum: CampaignDatum;
  /** Lovelace currently locked in the vault. */
  lovelace: string;
  /** `policyId + assetName` of the identity NFT. */
  unit: string;
  datumHash?: string;
}

let cached: { config: ProviderConfig; provider: ReturnType<typeof createProvider> } | null = null;

function provider() {
  if (cached) return cached;
  const resolved = loadProviderEnv();
  if (!resolved.ok) {
    throw new Error(
      `Chain is not configured: ${resolved.missing.join('; ')}. ` +
        'Set DEMETER_API_KEY or BLOCKFROST_URL in .env, or start a local devnet.',
    );
  }
  cached = { config: resolved.env.provider, provider: createProvider(resolved.env.provider) };
  return cached;
}

/** Which chain the server is talking to, for the UI badge. */
export function chainInfo(): { kind: 'local' | 'remote'; url: string } {
  const { config } = provider();
  return { kind: config.kind === 'yaci' ? 'local' : 'remote', url: config.url };
}

/**
 * Read a campaign vault by its address: the UTxO carrying the identity NFT and
 * an inline datum. Returns null when nothing is locked there.
 */
export async function readCampaign(address: string): Promise<ChainCampaign | null> {
  const { provider: fetcher } = provider();
  const utxos = await fetcher.fetchAddressUTxOs(address);

  for (const utxo of utxos) {
    const nft = utxo.output.amount.find((asset) => asset.unit !== 'lovelace');
    const lovelace = utxo.output.amount.find((asset) => asset.unit === 'lovelace');
    if (nft === undefined || lovelace === undefined) continue;
    if (utxo.output.plutusData === undefined) continue;

    const datum = decodeCampaignDatum(deserializeDatum(utxo.output.plutusData));
    return {
      address,
      datum,
      lovelace: lovelace.quantity,
      unit: nft.unit,
      datumHash: utxo.output.dataHash,
    };
  }

  return null;
}
