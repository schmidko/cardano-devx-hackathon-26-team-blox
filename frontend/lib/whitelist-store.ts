/**
 * Server-side whitelist store.
 *
 * The creator pastes addresses and is done: the tree's leaves are kept here, next
 * to the deployment, keyed by the Merkle root that the campaign carries on-chain.
 * This is a courier, not an authority — a claim is only paid if its proof matches
 * the root in the campaign's datum, so a wrong or tampered file cannot mint a
 * claim. It also means the creator never has to download or hand out a list.
 *
 * Storage is one small JSON file per root under `data/whitelists/`; swap it for a
 * database later without touching the routes.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const STORE_DIR = process.env.WHITELIST_DIR ?? resolve(process.cwd(), 'data/whitelists');

export interface Whitelist {
  root: string;
  /** Payment key hashes in tree order. Raw addresses are not stored. */
  leaves: string[];
  createdAt: string;
}

function pathFor(root: string): string {
  if (!/^[0-9a-f]{64}$/i.test(root)) throw new Error(`Not a Merkle root: ${root}`);
  return join(STORE_DIR, `${root.toLowerCase()}.json`);
}

export async function saveWhitelist(root: string, leaves: string[]): Promise<void> {
  await mkdir(STORE_DIR, { recursive: true });
  const record: Whitelist = { root: root.toLowerCase(), leaves, createdAt: new Date().toISOString() };
  await writeFile(pathFor(root), JSON.stringify(record, null, 2), 'utf8');
}

export async function loadWhitelist(root: string): Promise<Whitelist | null> {
  try {
    const raw = await readFile(pathFor(root), 'utf8');
    return JSON.parse(raw) as Whitelist;
  } catch {
    return null;
  }
}
