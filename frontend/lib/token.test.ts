import { beforeEach, describe, expect, it } from 'vitest';
import type { StorageLike } from './campaign-adapter';
import {
  createDemoTokenAdapter,
  seedTokens,
  TOKEN_STORAGE_KEY,
} from './token-adapter';
import {
  formatSupply,
  formatTokenAmount,
  isLikelyPaymentAddress,
  isValidSymbol,
  normalizeSymbol,
  tokenLabel,
} from './token';

function memoryStorage(initial?: Record<string, string>): StorageLike & { dump(): Record<string, string> } {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    dump: () => Object.fromEntries(data),
  };
}

const draft = {
  name: 'Lake Token',
  symbol: 'lake',
  decimals: 6,
  supply: '500000000000',
  description: 'A test token',
};

describe('token validation helpers', () => {
  it('accepts a sane ticker and rejects the rest', () => {
    expect(isValidSymbol('BLOX')).toBe(true);
    expect(isValidSymbol('A1')).toBe(true);
    expect(isValidSymbol('LONGTICKER')).toBe(false);
    expect(isValidSymbol('1BLX')).toBe(false);
    expect(isValidSymbol('blx')).toBe(false);
    expect(isValidSymbol('B L')).toBe(false);
  });

  it('normalises to upper case', () => {
    expect(normalizeSymbol(' blx ')).toBe('BLX');
  });

  it('formats supply with grouping and without floating point', () => {
    expect(formatSupply('1500000000000', 6)).toBe('1,500,000');
    expect(formatSupply('1500000', 6)).toBe('1.5');
    expect(formatSupply('1', 6)).toBe('0.000001');
  });

  it('formats amounts and labels', () => {
    expect(formatTokenAmount('1500000', { symbol: 'BLOX', decimals: 6 })).toBe('1.5 BLOX');
    expect(tokenLabel({ symbol: 'BLOX', name: 'Blox Token' })).toBe('BLOX · Blox Token');
  });
});

describe('demo token adapter', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
  });

  it('seeds three tokens on first read, newest first', async () => {
    const adapter = createDemoTokenAdapter(storage);
    const tokens = await adapter.list();
    expect(tokens).toHaveLength(seedTokens().length);
    expect(tokens.map((token) => token.symbol)).toEqual(['EMBR', 'REEF', 'BLOX']);
    expect(storage.dump()[TOKEN_STORAGE_KEY]).toBeTruthy();
  });

  it('creates a token with an upper-case symbol and a demo policy id', async () => {
    const adapter = createDemoTokenAdapter(storage);
    const created = await adapter.create(draft);

    expect(created.symbol).toBe('LAKE');
    expect(created.policyId).toMatch(/^demo-policy-/);
    expect(created.network).toBe('demo');
    await expect(adapter.list()).resolves.toHaveLength(seedTokens().length + 1);
  });

  it('refuses a duplicate ticker', async () => {
    const adapter = createDemoTokenAdapter(storage);
    await expect(adapter.create({ ...draft, symbol: 'blox' })).rejects.toThrow(/already exists/);
  });

  it('survives a malformed store', async () => {
    const broken = memoryStorage({ [TOKEN_STORAGE_KEY]: 'nope' });
    await expect(createDemoTokenAdapter(broken).list()).resolves.toEqual([]);
  });
});

describe('payment address check', () => {
  it('accepts testnet and mainnet payment addresses', () => {
    expect(isLikelyPaymentAddress('addr_test1' + 'vq' + 'q'.repeat(40))).toBe(true);
    expect(isLikelyPaymentAddress('addr1' + 'vq' + 'q'.repeat(40))).toBe(true);
  });

  it('rejects stake addresses, truncations and junk', () => {
    expect(isLikelyPaymentAddress('stake1' + 'uy' + 'q'.repeat(40))).toBe(false);
    expect(isLikelyPaymentAddress('addr_test1')).toBe(false);
    expect(isLikelyPaymentAddress('')).toBe(false);
    expect(isLikelyPaymentAddress('0x1234')).toBe(false);
  });
});

describe('demo token transfer', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
  });

  const recipient = 'addr_test1' + 'vq' + 'q'.repeat(40);

  it('moves raw units out of the balance', async () => {
    const adapter = createDemoTokenAdapter(storage);
    const token = (await adapter.list()).find((entry) => entry.symbol === 'BLOX')!;

    await adapter.send({ tokenId: token.id, recipient, amount: '1500000' });
    const after = (await adapter.list()).find((entry) => entry.id === token.id)!;

    expect(BigInt(after.balance!)).toBe(BigInt(token.balance!) - BigInt(1500000));
    await expect(adapter.send({ tokenId: token.id, recipient, amount: '1' })).resolves.toHaveProperty('txId');
  });

  it('refuses to overspend', async () => {
    const adapter = createDemoTokenAdapter(storage);
    const token = (await adapter.list()).find((entry) => entry.symbol === 'BLOX')!;
    await expect(
      adapter.send({ tokenId: token.id, recipient, amount: (BigInt(token.balance!) + BigInt(1)).toString() }),
    ).rejects.toThrow(/Not enough/);
  });

  it('refuses a bad recipient, a non-positive amount and an unknown token', async () => {
    const adapter = createDemoTokenAdapter(storage);
    const token = (await adapter.list()).find((entry) => entry.symbol === 'BLOX')!;
    await expect(adapter.send({ tokenId: token.id, recipient: 'nope', amount: '1' })).rejects.toThrow(/payment address/);
    await expect(adapter.send({ tokenId: token.id, recipient, amount: '0' })).rejects.toThrow(/positive/);
    await expect(adapter.send({ tokenId: 'missing', recipient, amount: '1' })).rejects.toThrow(/not found/);
  });
});
