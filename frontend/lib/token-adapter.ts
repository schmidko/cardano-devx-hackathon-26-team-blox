import type { StorageLike } from './campaign-adapter';
import { addTokenToRegistry, loadTokenRegistry, type TokenRegistryEntry } from './token-registry';
import { enableWallet } from './wallet';
import { completeResponse, resolvePayer } from './payer';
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
  /** `walletKey` is required in chain mode: it pays and signs the mint. */
  create(
    draft: TokenDraft,
    options?: { walletKey?: string; address?: string },
  ): Promise<Token>;
  send(
    input: SendInput,
    options?: { walletKey?: string; address?: string },
  ): Promise<{ txId: string }>;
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

/**
 * Chain mode: a token is minted for real under a native script locked to a slot,
 * so the supply freezes when the window closes. The list comes from the browser
 * registry (with the chain as the source of truth for the supply itself).
 */
export const chainTokenAdapter: TokenAdapter = {
  mode: 'chain',

  async list() {
    return loadTokenRegistry(window.localStorage).map(toToken);
  },

  async create(draft, options) {
    const walletKey = options?.walletKey;
    if (walletKey === undefined) throw new Error('Connect a wallet before minting a token.');

    // The local devnet signer is not a browser wallet: the server signs and
    // submits, and only the address comes from the session.
    const local = walletKey === 'local';
    if (local && options?.address === undefined) {
      throw new Error('The local signer needs the devnet address.');
    }
    const wallet = local ? null : await enableWallet(walletKey);
    const changeAddress = local ? options!.address! : await wallet!.getChangeAddress();

    const response = await fetch('/api/token/mint', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: draft.name,
        symbol: draft.symbol,
        decimals: draft.decimals,
        supply: draft.supply,
        payer: { changeAddress },
      }),
    });
    const minted = (await response.json()) as {
      tx?: string;
      policyId?: string;
      assetName?: string;
      unit?: string;
      frozenAfterSlot?: number;
      locallySigned?: boolean;
      error?: string;
    };
    if (!response.ok || minted.tx === undefined || minted.unit === undefined) {
      throw new Error(minted.error ?? 'The mint transaction could not be built.');
    }

    if (minted.locallySigned !== true) {
      if (wallet === null) throw new Error('The local signer did not sign the mint.');
      const signed = await wallet.signTx(minted.tx, true);
      const submitResponse = await fetch('/api/campaign/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tx: signed }),
      });
      const submitted = (await submitResponse.json()) as { txHash?: string; error?: string };
      if (!submitResponse.ok || submitted.txHash === undefined) {
        throw new Error(submitted.error ?? 'The mint transaction was rejected.');
      }
    }

    const entry = {
      unit: minted.unit,
      policyId: minted.policyId ?? '',
      assetName: minted.assetName ?? '',
      name: draft.name,
      symbol: normalizeSymbol(draft.symbol),
      decimals: draft.decimals,
      supply: draft.supply,
      frozenAfterSlot: minted.frozenAfterSlot ?? 0,
    };
    addTokenToRegistry(window.localStorage, entry);
    return toToken(entry);
  },

  async send(input, options) {
    const payer = await resolvePayer(options?.walletKey, options?.address);

    const response = await fetch('/api/token/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        unit: input.tokenId,
        recipient: input.recipient,
        quantity: input.amount,
        payer: { changeAddress: payer.changeAddress },
      }),
    });

    return { txId: await completeResponse(payer, response) };
  },
};

function toToken(entry: TokenRegistryEntry): Token {
  return {
    id: entry.unit,
    name: entry.name,
    symbol: entry.symbol,
    decimals: entry.decimals,
    supply: entry.supply,
    balance: entry.supply,
    policyId: entry.policyId,
    assetName: entry.assetName,
    createdAt: new Date().toISOString(),
    network: 'preprod',
  };
}

/** Demo unless the deployment explicitly asks for chain mode. */
export function getTokenAdapter(): TokenAdapter {
  if (process.env.NEXT_PUBLIC_CLAIM_MODE === 'chain') return chainTokenAdapter;
  if (typeof window === 'undefined') {
    return createDemoTokenAdapter({ getItem: () => null, setItem: () => undefined });
  }
  return createDemoTokenAdapter(window.localStorage);
}
