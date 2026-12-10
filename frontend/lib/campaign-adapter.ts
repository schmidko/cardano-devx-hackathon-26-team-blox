import type { Campaign, CampaignDraft } from './domain';
import { shorten } from './domain';
import { addToRegistry, loadRegistry } from './campaign-registry';
import { enableWallet } from './wallet';
import { resolvePaymentKeyHash, resolveStakeKeyHash } from '@meshsdk/core';

/**
 * The one seam between the UI and the chain.
 *
 * Two implementations exist on purpose:
 *  - `demo`  — localStorage; lets anyone (including a judge without a wallet or
 *              tADA) click through the whole flow.
 *  - `chain` — preprod, built on the off-chain builders + Blockfrost route
 *              handlers. Not wired yet; every call fails loudly instead of
 *              pretending to submit a transaction.
 *
 * The UI only ever talks to this interface, so replacing demo with chain is a
 * one-line switch (`NEXT_PUBLIC_CLAIM_MODE=chain`), not a rewrite.
 */
export interface CampaignAdapter {
  readonly mode: 'demo' | 'chain';
  list(): Promise<Campaign[]>;
  get(id: string): Promise<Campaign | null>;
  /** `walletKey` is required in chain mode: it pays the deposit and signs. */
  create(draft: CampaignDraft, options?: { walletKey?: string }): Promise<Campaign>;
  /**
   * Claim from the connected wallet. `walletKey` is the CIP-30 id the UI enabled;
   * demo mode ignores it, chain mode needs it to sign.
   */
  claim(id: string, input: { address: string; walletKey?: string }): Promise<{ txId: string }>;
  /** Creator: stop the campaign early. */
  close(id: string, options?: { walletKey?: string }): Promise<{ txId: string }>;
  /** Creator: take back the remaining reward (only after close or end). */
  withdraw(id: string, options?: { walletKey?: string }): Promise<{ txId: string }>;
}

/** The slice of `Storage` the demo adapter needs — injectable for tests. */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export const DEMO_STORAGE_KEY = 'blox-campaigns:v1';

const DAY = 24 * 60 * 60 * 1000;

function iso(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

/** Two or three plausible campaigns so an empty screen never greets a visitor. */
export function seedCampaigns(): Campaign[] {
  return [
    {
      id: 'demo-pool-blox',
      name: 'Pool Blox delegator drop',
      creator: 'addr_test1qzdemo0creator0blox0000000000000000000000000000000000000000',
      condition: {
        kind: 'pool',
        poolId: 'pool1z8m0q3w7xk4c5v6b7n8m9q0w1e2r3t4y5u6i7o8p9a0s1d2f3g4h5',
      },
      reward: { unit: 'lovelace', amount: '2000000', symbol: 'ADA' },
      maxClaims: 100,
      claimCount: 23,
      startsAt: iso(-6 * 60 * 60 * 1000),
      endsAt: iso(3 * DAY),
      createdAt: iso(-12 * 60 * 60 * 1000),
      network: 'demo',
    },
    {
      id: 'demo-drep-voltaire',
      name: 'DRep onboarding reward',
      creator: 'addr_test1qzdemo0creator0drep0000000000000000000000000000000000000000',
      condition: {
        kind: 'drep',
        drepId: 'drep1yt4sw4j0m0dq0u4m0drep0voltaire000000000000000000000',
      },
      reward: { unit: 'asset', amount: '25000000', symbol: 'BLOX', decimals: 6 },
      maxClaims: 250,
      claimCount: 0,
      startsAt: iso(2 * DAY),
      endsAt: iso(9 * DAY),
      createdAt: iso(-2 * 60 * 60 * 1000),
      network: 'demo',
    },
    {
      id: 'demo-guest-list',
      name: 'Community guest list',
      creator: 'addr_test1qzdemo0creator0list0000000000000000000000000000000000000000',
      condition: { kind: 'allowlist', root: '9f2c1d7e5a3b8c4d6e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d' },
      reward: { unit: 'asset', amount: '1', symbol: 'NFT' },
      maxClaims: 50,
      claimCount: 50,
      startsAt: iso(-10 * DAY),
      endsAt: iso(-1 * DAY),
      createdAt: iso(-11 * DAY),
      network: 'demo',
    },
  ];
}

export function createDemoAdapter(storage: StorageLike): CampaignAdapter {
  const read = (): Campaign[] => {
    const raw = storage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const seeded = seedCampaigns();
      storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    try {
      const parsed = JSON.parse(raw) as Campaign[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const write = (campaigns: Campaign[]): void => {
    storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(campaigns));
  };

  return {
    mode: 'demo',

    async list() {
      return read().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },

    async get(id) {
      return read().find((campaign) => campaign.id === id) ?? null;
    },

    async create(draft) {
      const campaign: Campaign = {
        ...draft,
        id: `demo-${Math.random().toString(36).slice(2, 10)}`,
        creator: 'addr_test1qzdemo0creator0new00000000000000000000000000000000000000000',
        claimCount: 0,
        createdAt: new Date().toISOString(),
        network: 'demo',
      };
      write([...read(), campaign]);
      return campaign;
    },

    async close(id) {
      const campaigns = read();
      const campaign = campaigns.find((entry) => entry.id === id);
      if (!campaign) throw new Error(`Campaign ${id} not found.`);
      write(campaigns.map((entry) => (entry.id === id ? { ...entry, closed: true } : entry)));
      return { txId: `demo_close_${Math.random().toString(16).slice(2, 10)}` };
    },

    async withdraw(id) {
      const campaigns = read();
      const campaign = campaigns.find((entry) => entry.id === id);
      if (!campaign) throw new Error(`Campaign ${id} not found.`);
      if (!campaign.closed && Date.now() < Date.parse(campaign.endsAt)) {
        throw new Error('Withdrawing is only allowed after the campaign ended or was closed.');
      }
      write(campaigns.filter((entry) => entry.id !== id));
      return { txId: `demo_withdraw_${Math.random().toString(16).slice(2, 10)}` };
    },

    async claim(id, { address }) {
      const campaigns = read();
      const campaign = campaigns.find((entry) => entry.id === id);
      if (!campaign) throw new Error(`Campaign ${id} not found.`);
      if (campaign.claimedBy?.includes(address)) {
        throw new Error('This wallet has already claimed from this campaign.');
      }
      if (campaign.claimCount >= campaign.maxClaims) {
        throw new Error('This campaign has no claims left.');
      }
      const updated: Campaign = {
        ...campaign,
        claimCount: campaign.claimCount + 1,
        claimedBy: [...(campaign.claimedBy ?? []), address],
      };
      write(campaigns.map((entry) => (entry.id === id ? updated : entry)));
      return { txId: `demo_${Math.random().toString(16).slice(2, 18)}` };
    },
  };
}

/**
 * Chain mode reads live campaign state through `/api/campaign`, which keeps the
 * provider key on the server. Building and signing transactions is the next
 * increment: `create` and `claim` fail loudly until then, they never pretend.
 */
const WRITE_NOT_WIRED =
  'Writing to chain is not wired yet: creating and claiming campaigns needs the signed-transaction route. ' +
  'Use NEXT_PUBLIC_CLAIM_MODE=demo to explore the UI.';

export interface WireCampaign {
  address: string;
  unit: string;
  lovelace: string;
  assets?: Array<{ unit: string; quantity: string }>;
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

function hexToText(hex: string): string {
  if (hex === '') return '';
  const bytes = hex.match(/.{2}/g) ?? [];
  return bytes.map((byte) => String.fromCharCode(parseInt(byte, 16))).join('');
}

/** Map the wire shape to the UI model. Names are off-chain, so they come from the registry. */
export function wireToCampaign(wire: WireCampaign, name?: string): Campaign {
  const { datum } = wire;
  const condition =
    datum.condition.kind === 'pool'
      ? { kind: 'pool' as const, poolId: datum.condition.poolId }
      : datum.condition.kind === 'drep'
        ? { kind: 'drep' as const, drepId: datum.condition.drep.hash }
        : datum.condition.kind === 'token'
          ? {
              kind: 'token' as const,
              policyId: datum.condition.policy,
              assetName: datum.condition.name,
              minAmount: datum.condition.minAmount,
            }
          : { kind: 'allowlist' as const, root: datum.root };

  const reward =
    datum.reward.kind === 'lovelace'
      ? { unit: 'lovelace' as const, amount: datum.perClaim, symbol: 'ADA' }
      : {
          unit: 'asset' as const,
          amount: datum.perClaim,
          symbol: hexToText(datum.reward.name) || shorten(datum.reward.policy, 6, 4),
          policyId: datum.reward.policy,
          assetName: datum.reward.name,
        };

  return {
    id: wire.address,
    name: name ?? `Campaign ${shorten(wire.address, 10, 6)}`,
    creator: datum.creator.hash,
    condition,
    reward,
    maxClaims: datum.maxClaims,
    claimCount: datum.claimed.length,
    startsAt: new Date(Number(datum.startsAt)).toISOString(),
    endsAt: new Date(Number(datum.endsAt)).toISOString(),
    createdAt: new Date(Number(datum.startsAt)).toISOString(),
    network: 'preprod',
    contractAddress: wire.address,
    closed: datum.closed,
    vaultAssets: wire.assets,
  };
}

async function fetchCampaign(address: string, name?: string): Promise<Campaign> {
  const response = await fetch(`/api/campaign?address=${encodeURIComponent(address)}`);
  const body = (await response.json()) as WireCampaign | { error?: string };
  if (!response.ok) {
    throw new Error('error' in body ? body.error ?? 'chain read failed' : 'chain read failed');
  }
  return wireToCampaign(body as WireCampaign, name);
}

export const chainAdapter: CampaignAdapter = {
  mode: 'chain',

  async list() {
    const entries = loadRegistry(window.localStorage);
    const campaigns = await Promise.all(
      entries.map(async (entry) => {
        try {
          return await fetchCampaign(entry.address, entry.name);
        } catch {
          return null;
        }
      }),
    );
    return campaigns.filter((campaign): campaign is Campaign => campaign !== null);
  },

  async get(id) {
    try {
      return await fetchCampaign(id);
    } catch {
      return null;
    }
  },

  async create(draft, options) {
    const walletKey = options?.walletKey;
    if (walletKey === undefined) {
      throw new Error('Connect a wallet before creating a campaign.');
    }

    const wallet = await enableWallet(walletKey);
    const changeAddress = await wallet.getChangeAddress();

    const response = await fetch('/api/campaign/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        // A token reward needs its unit; the token list carries policy + name.
        reward:
          draft.reward.unit === 'asset' && draft.reward.policyId !== undefined
            ? { kind: 'token', policy: draft.reward.policyId, name: draft.reward.assetName ?? '' }
            : { kind: 'lovelace' },
        perClaim: draft.reward.amount,
        maxClaims: draft.maxClaims,
        startsAt: draft.startsAt,
        endsAt: draft.endsAt,
        condition:
          draft.condition.kind === 'pool'
            ? { kind: 'pool', poolId: draft.condition.poolId }
            : draft.condition.kind === 'drep'
              ? { kind: 'drep', drepId: draft.condition.drepId }
              : draft.condition.kind === 'allowlist'
                ? { kind: 'allowlist', root: draft.condition.root }
                : { kind: 'allowlist' },
        payer: { changeAddress },
      }),
    });
    const created = (await response.json()) as {
      tx?: string;
      address?: string;
      policyId?: string;
      error?: string;
    };
    if (!response.ok || created.tx === undefined || created.address === undefined) {
      throw new Error(created.error ?? 'The campaign transaction could not be built.');
    }

    const signed = await wallet.signTx(created.tx, true);
    const submitResponse = await fetch('/api/campaign/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tx: signed }),
    });
    const submitted = (await submitResponse.json()) as { txHash?: string; error?: string };
    if (!submitResponse.ok || submitted.txHash === undefined) {
      throw new Error(submitted.error ?? 'The campaign transaction was rejected.');
    }

    const registered = addToRegistry(window.localStorage, {
      address: created.address,
      name: draft.name,
      policyId: created.policyId ?? '',
    });
    void registered;

    return wireToCampaign(
      {
        address: created.address,
        unit: `${created.policyId ?? ''}63616d706169676e`,
        lovelace: '0',
        assets: [],
        datum: {
          creator: { kind: 'key', hash: '' },
          reward: { kind: 'lovelace' },
          perClaim: draft.reward.amount,
          maxClaims: draft.maxClaims,
          claimed: [],
          startsAt: String(Date.parse(draft.startsAt)),
          endsAt: String(Date.parse(draft.endsAt)),
          closed: false,
          condition:
            draft.condition.kind === 'pool'
              ? { kind: 'pool', poolId: draft.condition.poolId }
              : draft.condition.kind === 'drep'
                ? { kind: 'drep', drep: { kind: 'key', hash: draft.condition.drepId } }
                : { kind: 'allowlist' },
          root: '',
        },
      },
      draft.name,
    );
  },

  async claim(id, { walletKey }) {
    const campaign = await fetchCampaign(id);
    if (walletKey === undefined) throw new Error('Connect a wallet before claiming.');

    const wallet = await enableWallet(walletKey);
    const [utxos, changeAddress] = await Promise.all([wallet.getUtxos(), wallet.getChangeAddress()]);
    const paymentKey = resolvePaymentKeyHash(changeAddress);

    // Who proves what: a guest list is keyed by payment key hashes; delegation
    // campaigns are keyed by the stake key, proven by a certificate in the tx.
    let claimer = paymentKey;
    let delegation: { stakeCredential: string; poolId?: string; drep?: string; register?: boolean } | undefined;
    const condition = campaign.condition;

    if (condition.kind === 'pool' || condition.kind === 'drep') {
      const stakeKey = resolveStakeKeyHash((await wallet.getRewardAddresses())[0]);
      claimer = stakeKey;
      delegation =
        condition.kind === 'pool'
          ? { stakeCredential: stakeKey, poolId: condition.poolId }
          : { stakeCredential: stakeKey, drep: condition.drepId };
    } else if (condition.kind !== 'allowlist') {
      throw new Error('Holding a token is checked at claim time, but the claim builder does not support it yet.');
    }

    const buildResponse = await fetch('/api/campaign/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        address: id,
        action: { kind: 'claim', claimer, proof: [], index: 0 },
        // UTxOs are read by the server: a wallet's cache goes stale as soon as
        // another transaction is submitted from elsewhere.
        payer: { changeAddress },
        payoutAddress: changeAddress,
        delegation,
        signers: delegation === undefined ? [paymentKey] : [paymentKey, claimer],
      }),
    });
    const built = (await buildResponse.json()) as { tx?: string; error?: string };
    if (!buildResponse.ok || built.tx === undefined) {
      throw new Error(built.error ?? 'The claim transaction could not be built.');
    }

    const signed = await wallet.signTx(built.tx, true);

    const submitResponse = await fetch('/api/campaign/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tx: signed }),
    });
    const submitted = (await submitResponse.json()) as { txHash?: string; error?: string };
    if (!submitResponse.ok || submitted.txHash === undefined) {
      throw new Error(submitted.error ?? 'The claim transaction was rejected.');
    }

    return { txId: submitted.txHash };
  },

  async close(id, options) {
    return creatorAction('/api/campaign/claim', id, 'close', options?.walletKey);
  },

  async withdraw(id, options) {
    return creatorAction('/api/campaign/claim', id, 'withdraw', options?.walletKey);
  },
};

/**
 * Creator actions share one path: the server builds with the wallet as payer,
 * the wallet signs, the server submits. `close`/`withdraw` pay nothing to the
 * caller except `withdraw`, which returns the remainder to the creator.
 */
async function creatorAction(
  endpoint: string,
  campaignAddress: string,
  kind: 'close' | 'withdraw',
  walletKey: string | undefined,
): Promise<{ txId: string }> {
  if (walletKey === undefined) throw new Error('Connect the creator wallet first.');

  const wallet = await enableWallet(walletKey);
  const changeAddress = await wallet.getChangeAddress();

  const buildResponse = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      address: campaignAddress,
      action: { kind },
      payer: { changeAddress },
      payoutAddress: changeAddress,
      signers: [resolvePaymentKeyHash(changeAddress)],
    }),
  });
  const built = (await buildResponse.json()) as { tx?: string; error?: string };
  if (!buildResponse.ok || built.tx === undefined) {
    throw new Error(built.error ?? 'The transaction could not be built.');
  }

  const signed = await wallet.signTx(built.tx, true);
  const submitResponse = await fetch('/api/campaign/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx: signed }),
  });
  const submitted = (await submitResponse.json()) as { txHash?: string; error?: string };
  if (!submitResponse.ok || submitted.txHash === undefined) {
    throw new Error(submitted.error ?? 'The transaction was rejected.');
  }

  return { txId: submitted.txHash };
}

/** Demo unless the deployment explicitly asks for chain mode. */
export function adapterMode(): 'demo' | 'chain' {
  return process.env.NEXT_PUBLIC_CLAIM_MODE === 'chain' ? 'chain' : 'demo';
}

export function getAdapter(): CampaignAdapter {
  if (adapterMode() === 'chain') return chainAdapter;
  if (typeof window === 'undefined') {
    // Server-side render of a client page: an empty demo store is enough.
    return createDemoAdapter({ getItem: () => null, setItem: () => undefined });
  }
  return createDemoAdapter(window.localStorage);
}
