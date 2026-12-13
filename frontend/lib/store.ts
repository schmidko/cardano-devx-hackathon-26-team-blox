/**
 * The comfort store: what the chain does not hold.
 *
 * A campaign's state — value, claims, condition, root — lives in its vault on
 * chain and is read from there. Postgres keeps only the things a UTxO cannot
 * tell you: the display name and the whitelist leaves behind a Merkle root.
 *
 * The store is therefore a directory, not an authority: if it served a wrong
 * list, the claim's proof would not match the root in the datum and the script
 * would reject it. It can refuse a listing; it can never authorise a payment.
 *
 * Rows are partitioned by `environment`, derived from the same resolution that
 * picks the chain (a local indexer means `devnet`), so a devnet campaign can
 * never appear in a preprod listing even when both share one database.
 */

import { Pool } from 'pg';

export type Environment = 'devnet' | 'preview' | 'preprod' | 'mainnet';

export interface CampaignRecord {
  address: string;
  name: string;
  /** `pool` | `drep` | `token` | `allowlist` | `open`. */
  condition: string;
  /** `lovelace` or `policyId + assetName`. */
  rewardUnit: string;
  /** Display decimals of the reward token; `0` for ADA and unknown tokens. */
  rewardDecimals?: number;
  creator: string;
  createdAt: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS campaigns (
  environment TEXT NOT NULL,
  address     TEXT NOT NULL,
  name        TEXT NOT NULL,
  condition   TEXT NOT NULL,
  reward_unit TEXT NOT NULL,
  reward_decimals INTEGER NOT NULL DEFAULT 0,
  creator     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, address)
);

-- Added after the first deployment: the reward token's decimals are not part of
-- the on-chain datum, so the directory remembers them for display.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS reward_decimals INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS whitelists (
  environment TEXT NOT NULL,
  root        TEXT NOT NULL,
  leaves      JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, root)
);
`;

/** Which network the rows belong to. Derived, never hand-set per request. */
export function environment(): Environment {
  const override = (process.env.ENVIRONMENT ?? '').trim();
  if (override !== '') return override as Environment;

  const local = (process.env.INDEXER_URL ?? '').trim() !== '';
  if (local) return 'devnet';

  const network = (process.env.CARDANO_NETWORK ?? 'preprod').trim();
  return (['preview', 'preprod', 'mainnet'].includes(network) ? network : 'preprod') as Environment;
}

export function storeConfigured(): boolean {
  return (process.env.DATABASE_URL ?? '').trim() !== '';
}

let pool: Pool | null = null;

async function db(): Promise<Pool> {
  if (!storeConfigured()) {
    throw new Error(
      'No comfort store configured. Set DATABASE_URL (see docker-compose.yml) to list campaigns or store whitelists. Claims for pool, token and open campaigns work without it.',
    );
  }
  if (pool === null) {
    const created = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
    await created.query(SCHEMA);
    pool = created;
  }
  return pool;
}

export async function upsertCampaign(record: CampaignRecord): Promise<void> {
  const client = await db();
  await client.query(
    // Insert-only: a name is written once, when the campaign is created. Reusing
    // DO UPDATE would let a later build overwrite an existing row — which is what
    // happens when the same seed UTxO is still visible to the indexer and two
    // builds derive the same address.
    `INSERT INTO campaigns (environment, address, name, condition, reward_unit, reward_decimals, creator)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (environment, address) DO NOTHING`,
    [
      environment(),
      record.address,
      record.name,
      record.condition,
      record.rewardUnit,
      record.rewardDecimals ?? 0,
      record.creator,
    ],
  );
}

export async function listCampaigns(): Promise<CampaignRecord[]> {
  const client = await db();
  const result = await client.query<{
    address: string;
    name: string;
    condition: string;
    reward_unit: string;
    reward_decimals: number;
    creator: string;
    created_at: Date;
  }>(
    `SELECT address, name, condition, reward_unit, reward_decimals, creator, created_at
       FROM campaigns WHERE environment = $1
      ORDER BY created_at DESC`,
    [environment()],
  );

  return result.rows.map((row) => ({
    address: row.address,
    name: row.name,
    condition: row.condition,
    rewardUnit: row.reward_unit,
    rewardDecimals: row.reward_decimals,
    creator: row.creator,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function getCampaign(address: string): Promise<CampaignRecord | null> {
  const client = await db();
  const result = await client.query<{
    address: string; name: string; condition: string; reward_unit: string;
    reward_decimals: number; creator: string; created_at: Date;
  }>(
    `SELECT address, name, condition, reward_unit, reward_decimals, creator, created_at
       FROM campaigns WHERE environment = $1 AND address = $2`,
    [environment(), address],
  );
  const row = result.rows[0];
  return row === undefined
    ? null
    : {
        address: row.address,
        name: row.name,
        condition: row.condition,
        rewardUnit: row.reward_unit,
        rewardDecimals: row.reward_decimals,
        creator: row.creator,
        createdAt: row.created_at.toISOString(),
      };
}

export async function removeCampaign(address: string): Promise<void> {
  const client = await db();
  await client.query('DELETE FROM campaigns WHERE environment = $1 AND address = $2', [
    environment(),
    address,
  ]);
}

export async function saveWhitelist(root: string, leaves: string[]): Promise<void> {
  const client = await db();
  await client.query(
    `INSERT INTO whitelists (environment, root, leaves)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (environment, root) DO UPDATE SET leaves = EXCLUDED.leaves`,
    [environment(), root, JSON.stringify(leaves)],
  );
}

export async function loadWhitelist(root: string): Promise<{ root: string; leaves: string[] } | null> {
  const client = await db();
  const result = await client.query<{ root: string; leaves: string[] }>(
    'SELECT root, leaves FROM whitelists WHERE environment = $1 AND root = $2',
    [environment(), root],
  );
  const row = result.rows[0];
  return row === undefined ? null : { root: row.root, leaves: row.leaves };
}

/** Close the pool; used by tests so a run does not keep the process alive. */
export async function closeStore(): Promise<void> {
  if (pool !== null) {
    await pool.end();
    pool = null;
  }
}
