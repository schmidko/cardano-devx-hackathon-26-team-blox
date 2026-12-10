import { beforeEach, describe, expect, it } from 'vitest';
import { createDemoAdapter, DEMO_STORAGE_KEY, seedCampaigns, type StorageLike } from './campaign-adapter';
import type { CampaignDraft } from './domain';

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

const draft: CampaignDraft = {
  name: 'Test drop',
  condition: { kind: 'pool', poolId: 'pool1testpool' },
  reward: { unit: 'lovelace', amount: '1000000', symbol: 'ADA' },
  maxClaims: 10,
  startsAt: '2026-12-10T12:00:00.000Z',
  endsAt: '2026-12-13T18:00:00.000Z',
};

describe('demo adapter', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
  });

  it('seeds a store on first read', async () => {
    const adapter = createDemoAdapter(storage);
    const campaigns = await adapter.list();
    expect(campaigns).toHaveLength(seedCampaigns().length);
    expect(storage.dump()[DEMO_STORAGE_KEY]).toBeTruthy();
  });

  it('falls back to an empty list on malformed data', async () => {
    storage = memoryStorage({ [DEMO_STORAGE_KEY]: '{not json' });
    const adapter = createDemoAdapter(storage);
    await expect(adapter.list()).resolves.toEqual([]);
    await expect(adapter.get('nope')).resolves.toBeNull();
  });

  it('creates a campaign and returns it from list/get', async () => {
    const adapter = createDemoAdapter(storage);
    const created = await adapter.create(draft);

    expect(created.id).toMatch(/^demo-/);
    expect(created.claimCount).toBe(0);
    expect(created.network).toBe('demo');
    await expect(adapter.get(created.id)).resolves.toMatchObject({ name: 'Test drop' });

    const listed = await adapter.list();
    expect(listed.some((campaign) => campaign.id === created.id)).toBe(true);
  });

  it('counts claims and refuses a second claim from the same wallet', async () => {
    const adapter = createDemoAdapter(storage);
    const created = await adapter.create(draft);

    await adapter.claim(created.id, { address: 'addr_test1alice' });
    const after = await adapter.get(created.id);
    expect(after?.claimCount).toBe(1);

    await expect(adapter.claim(created.id, { address: 'addr_test1alice' })).rejects.toThrow(/already claimed/);
    await expect(adapter.claim(created.id, { address: 'addr_test1bob' })).resolves.toHaveProperty('txId');
  });

  it('refuses claims on an exhausted campaign', async () => {
    const adapter = createDemoAdapter(storage);
    const created = await adapter.create({ ...draft, maxClaims: 1 });
    await adapter.claim(created.id, { address: 'addr_test1alice' });
    await expect(adapter.claim(created.id, { address: 'addr_test1bob' })).rejects.toThrow(/no claims left/);
  });

  it('throws for unknown campaigns', async () => {
    const adapter = createDemoAdapter(storage);
    await expect(adapter.claim('missing', { address: 'addr_test1alice' })).rejects.toThrow(/not found/);
  });
});
