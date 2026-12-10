import type { StorageLike } from './campaign-adapter';
import type { Token, TokenDraft } from './token';
import { isLikelyPaymentAddress, normalizeSymbol } from './token';

/**
 * Token creation seam, mirroring the campaign adapter: `demo` keeps tokens in
 * localStorage so the flow is clickable, `chain` will mint a real one-shot
 * policy transaction and is not wired yet — it fails loudly instead.
 */
export interface SendInput {
  tokenId: string;
  recipient: string;
  /** Raw units. */
  amount: string;
}

export interface TokenAdapter {
  readonly mode: 'demo' | 'chain';
  list(): Promise<Token[]>;
  create(draft: TokenDraft): Promise<Token>;
  send(input: SendInput): Promise<{ txId: string }>;
}

/**
 * Bumped whenever the seeded demo tokens change, so an existing browser store
 * picks up the new demo data instead of silently keeping an old seed. Demo data
 * only — user-created tokens live under the same key and are reset with it.
 */
export const TOKEN_STORAGE_KEY = 'blox-tokens:v2';

/** The demo token the seeded campaigns already pay out. */
export function seedTokens(): Token[] {
  const day = 24 * 60 * 60 * 1000;
  return [
    {
      id: 'token-ember-seed',
      name: 'Ember Points',
      symbol: 'EMBR',
      decimals: 0,
      supply: '1000000',
      balance: '1000000',
      description: 'Whole-number loyalty points for community campaigns.',
      policyId: 'demo-policy-embr',
      assetName: 'EMBR',
      createdAt: new Date(Date.now() - 1 * day).toISOString(),
      network: 'demo',
    },
    {
      id: 'token-reef-seed',
      name: 'Reef Rewards',
      symbol: 'REEF',
      decimals: 6,
      supply: '50000000000000',
      balance: '50000000000000',
      description: 'Pool alliance token used for delegator campaigns.',
      policyId: 'demo-policy-reef',
      assetName: 'REEF',
      createdAt: new Date(Date.now() - 2 * day).toISOString(),
      network: 'demo',
    },
    {
      id: 'token-blox-seed',
      name: 'Blox Token',
      symbol: 'BLOX',
      decimals: 6,
      supply: '1000000000000',
      balance: '1000000000000',
      description: 'Reward token for Pool Blox delegator campaigns.',
      policyId: 'demo-policy-blo',
      assetName: 'BLOX',
      createdAt: new Date(Date.now() - 3 * day).toISOString(),
      network: 'demo',
    },
  ];
}

export function createDemoTokenAdapter(storage: StorageLike): TokenAdapter {
  const read = (): Token[] => {
    const raw = storage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) {
      const seeded = seedTokens();
      storage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    try {
      const parsed = JSON.parse(raw) as Token[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  return {
    mode: 'demo',
    async list() {
      return read().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },
    async create(draft) {
      const symbol = normalizeSymbol(draft.symbol);
      const existing = read();
      if (existing.some((token) => token.symbol === symbol)) {
        throw new Error(`A token with the ticker ${symbol} already exists in this demo store.`);
      }
      const token: Token = {
        ...draft,
        symbol,
        id: `demo-${Math.random().toString(36).slice(2, 10)}`,
        balance: draft.supply,
        policyId: `demo-policy-${Math.random().toString(16).slice(2, 10)}`,
        assetName: symbol,
        createdAt: new Date().toISOString(),
        network: 'demo',
      };
      storage.setItem(TOKEN_STORAGE_KEY, JSON.stringify([...existing, token]));
      return token;
    },
    async send({ tokenId, recipient, amount }) {
      const tokens = read();
      const token = tokens.find((entry) => entry.id === tokenId);
      if (!token) throw new Error(`Token ${tokenId} not found.`);
      if (!isLikelyPaymentAddress(recipient)) throw new Error('That does not look like a Cardano payment address.');
      const value = BigInt(amount);
      if (value <= BigInt(0)) throw new Error('Amount must be positive.');
      const balance = BigInt(token.balance ?? token.supply);
      if (value > balance) {
        throw new Error(`Not enough ${token.symbol}: balance is ${token.balance ?? token.supply} raw units.`);
      }
      const updated: Token = { ...token, balance: (balance - value).toString() };
      storage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify(tokens.map((entry) => (entry.id === tokenId ? updated : entry))),
      );
      return { txId: `demo_${Math.random().toString(16).slice(2, 18)}` };
    },
  };
}

const NOT_WIRED =
  'Token minting is not wired yet: the one-shot minting policy and the preprod deployment land before submission. Use NEXT_PUBLIC_CLAIM_MODE=demo to explore the UI.';

/** Never pretends a mint happened. */
export const chainTokenAdapter: TokenAdapter = {
  mode: 'chain',
  async list() {
    throw new Error(NOT_WIRED);
  },
  async create() {
    throw new Error(NOT_WIRED);
  },
  async send() {
    throw new Error(NOT_WIRED);
  },
};

/** Demo unless the deployment explicitly asks for chain mode. */
export function getTokenAdapter(): TokenAdapter {
  if (process.env.NEXT_PUBLIC_CLAIM_MODE === 'chain') return chainTokenAdapter;
  if (typeof window === 'undefined') {
    return createDemoTokenAdapter({ getItem: () => null, setItem: () => undefined });
  }
  return createDemoTokenAdapter(window.localStorage);
}
