import type { Campaign, CampaignDraft } from './domain';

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
  create(draft: CampaignDraft): Promise<Campaign>;
  /** Returns the transaction id that would confirm the claim. */
  claim(id: string, address: string): Promise<{ txId: string }>;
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

    async claim(id, address) {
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

const NOT_WIRED =
  'Chain mode is not wired yet: the campaign validator and the preprod deployment land before submission. Use NEXT_PUBLIC_CLAIM_MODE=demo to explore the UI.';

/** Fails loudly on every call — never pretends a transaction was submitted. */
export const chainAdapter: CampaignAdapter = {
  mode: 'chain',
  async list() {
    throw new Error(NOT_WIRED);
  },
  async get() {
    throw new Error(NOT_WIRED);
  },
  async create() {
    throw new Error(NOT_WIRED);
  },
  async claim() {
    throw new Error(NOT_WIRED);
  },
};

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
