import { afterAll, describe, expect, it } from 'vitest';

/**
 * Contract tests for the comfort store. They need a real Postgres: the store is
 * SQL, and an in-memory imitation would test the imitation.
 *
 *   docker compose up -d db
 *   DATABASE_URL=postgres://adavaults:adavaults@localhost:5432/adavaults npx vitest run
 *
 * Without DATABASE_URL the suite skips, so `just test` stays green on a machine
 * with no database.
 */
const configured = (process.env.DATABASE_URL ?? '').trim() !== '';
const suite = configured ? describe : describe.skip;

const suffix = Math.random().toString(16).slice(2, 10);
const address = `addr_test1wztest${suffix}`;
const root = suffix.padEnd(64, '0').slice(0, 64);

suite('comfort store (Postgres)', () => {
  it('writes and lists a campaign in the current environment', async () => {
    const store = await import('./store');
    await store.upsertCampaign({
      address,
      name: 'Store test drop',
      condition: 'open',
      rewardUnit: 'lovelace',
      creator: 'aa'.repeat(28),
      createdAt: new Date().toISOString(),
    });

    const rows = await store.listCampaigns();
    const row = rows.find((candidate) => candidate.address === address);
    expect(row?.name).toBe('Store test drop');
    expect(row?.condition).toBe('open');
  });

  it('keeps the first name when the same address is written twice', async () => {
    // Two builds racing on a stale seed UTxO derive the same address; the second
    // must not rename the campaign that already exists.
    const store = await import('./store');
    await store.upsertCampaign({
      address,
      name: 'Renamed drop',
      condition: 'open',
      rewardUnit: 'lovelace',
      creator: 'aa'.repeat(28),
      createdAt: new Date().toISOString(),
    });

    const rows = await store.listCampaigns();
    expect(rows.filter((candidate) => candidate.address === address)).toHaveLength(1);
    expect(rows.find((candidate) => candidate.address === address)?.name).toBe('Store test drop');
  });

  it('keeps environments apart', async () => {
    const store = await import('./store');
    await store.saveWhitelist(root, ['ab'.repeat(28), 'cd'.repeat(28)]);
    expect((await store.loadWhitelist(root))?.leaves).toHaveLength(2);
    expect(await store.loadWhitelist('ff'.repeat(32))).toBeNull();
  });

  it('removes a campaign', async () => {
    const store = await import('./store');
    await store.removeCampaign(address);
    const rows = await store.listCampaigns();
    expect(rows.some((candidate) => candidate.address === address)).toBe(false);
  });
});

afterAll(async () => {
  if (!configured) return;
  const store = await import('./store');
  await store.closeStore();
});
