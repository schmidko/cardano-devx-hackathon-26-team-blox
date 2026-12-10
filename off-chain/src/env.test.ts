import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv, loadProviderEnv } from './node.js';

/**
 * Environment resolution is the project's connection seam, so it gets its own
 * tests: three environments (local devnet, preprod, mainnet), one provider
 * shape, and a deterministic precedence order.
 *
 * `loadProviderEnv([])` skips dotenv files on purpose — the repo's own `.env`
 * must never leak into these assertions.
 */

const KEYS = [
  'CARDANO_NETWORK',
  'INDEXER_URL',
  'YACI_ADMIN_URL',
  'DEMETER_API_KEY',
  'BLOCKFROST_API_KEY',
  'BLOCKFROST_URL',
  'MNEMONIC',
] as const;

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const key of KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('loadProviderEnv', () => {
  it('uses the local devnet when INDEXER_URL is set, without a key', () => {
    process.env.INDEXER_URL = 'http://localhost:8080/api/v1';
    process.env.CARDANO_NETWORK = 'mainnet'; // a running devnet still wins

    const result = loadProviderEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.env.network).toBe('local');
    expect(result.env.networkId).toBe(0);
    expect(result.env.provider).toEqual({
      kind: 'yaci',
      url: 'http://localhost:8080/api/v1',
      adminUrl: undefined,
    });
  });

  it('passes the faucet admin url through for the devnet', () => {
    process.env.INDEXER_URL = 'http://localhost:8080/api/v1';
    process.env.YACI_ADMIN_URL = 'http://localhost:10000';

    const result = loadProviderEnv([]);
    expect(result.ok && result.env.provider).toMatchObject({ adminUrl: 'http://localhost:10000' });
  });

  it('derives the Demeter preprod url from the key', () => {
    process.env.CARDANO_NETWORK = 'preprod';
    process.env.DEMETER_API_KEY = 'preprodSOMETHING';

    const result = loadProviderEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.env.network).toBe('preprod');
    expect(result.env.networkId).toBe(0);
    expect(result.env.provider).toEqual({
      kind: 'blockfrost',
      url: 'https://preprodSOMETHING.cardano-preprod.blockfrost-m1.demeter.run/api/v0',
    });
  });

  it('derives the mainnet url for CARDANO_NETWORK=mainnet', () => {
    process.env.CARDANO_NETWORK = 'mainnet';
    process.env.DEMETER_API_KEY = 'mainnetSOMETHING';

    const result = loadProviderEnv([]);
    expect(result.ok && result.env.networkId).toBe(1);
    expect(result.ok && result.env.provider).toEqual({
      kind: 'blockfrost',
      url: 'https://mainnetSOMETHING.cardano-mainnet.blockfrost-m1.demeter.run/api/v0',
    });
  });

  it('accepts BLOCKFROST_API_KEY as an alias for the Demeter key', () => {
    process.env.CARDANO_NETWORK = 'preprod';
    process.env.BLOCKFROST_API_KEY = 'ownKey';

    const result = loadProviderEnv([]);
    expect(result.ok && result.env.provider).toEqual({
      kind: 'blockfrost',
      url: 'https://ownKey.cardano-preprod.blockfrost-m1.demeter.run/api/v0',
    });
  });

  it('lets BLOCKFROST_URL override the derived host', () => {
    process.env.CARDANO_NETWORK = 'preprod';
    process.env.BLOCKFROST_URL = 'https://cardano-preprod.blockfrost.io/api/v0';

    const result = loadProviderEnv([]);
    expect(result.ok && result.env.provider).toEqual({
      kind: 'blockfrost',
      url: 'https://cardano-preprod.blockfrost.io/api/v0',
    });
  });

  it('defaults to preprod when nothing is configured', () => {
    const result = loadProviderEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(' ')).toMatch(/DEMETER_API_KEY/);
  });

  it('asks for INDEXER_URL when CARDANO_NETWORK=local and no devnet is running', () => {
    process.env.CARDANO_NETWORK = 'local';

    const result = loadProviderEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(' ')).toMatch(/INDEXER_URL/);
  });

  it('rejects an unknown network name', () => {
    process.env.CARDANO_NETWORK = 'testnet' as never;
    process.env.DEMETER_API_KEY = 'key';

    const result = loadProviderEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(' ')).toMatch(/CARDANO_NETWORK/);
  });
});

describe('loadEnv', () => {
  it('adds the mnemonic on top of the provider environment', () => {
    process.env.CARDANO_NETWORK = 'preprod';
    process.env.DEMETER_API_KEY = 'key';
    process.env.MNEMONIC = 'one two three';

    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.network).toBe('preprod');
    expect(result.env.mnemonic).toEqual(['one', 'two', 'three']);
  });

  it('requires a mnemonic but no key when a devnet is running', () => {
    process.env.INDEXER_URL = 'http://localhost:8080/api/v1';

    const withoutMnemonic = loadEnv([]);
    expect(withoutMnemonic.ok).toBe(false);
    if (withoutMnemonic.ok) return;
    expect(withoutMnemonic.missing).toEqual(['MNEMONIC']);

    process.env.MNEMONIC = 'one two three';
    const withMnemonic = loadEnv([]);
    expect(withMnemonic.ok && withMnemonic.env.network).toBe('local');
  });
});
