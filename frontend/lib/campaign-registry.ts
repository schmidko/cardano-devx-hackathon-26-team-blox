'use client';

/**
 * Which campaigns this browser created. The chain is the source of truth for a
 * campaign's *state*; this registry only remembers *which* addresses belong to
 * the user, because a UTxO set cannot be enumerated by "my campaigns" without an
 * indexer. Shared claim links need no registry at all — they carry the address.
 */

export interface RegistryEntry {
  address: string;
  name: string;
  policyId: string;
  /**
   * Whitelisted key hashes in tree order. Kept so this browser can build the
   * Merkle path for a claimant; the chain only ever holds the root.
   */
  whitelist?: string[];
}

export const REGISTRY_KEY = 'blox-campaign-registry:v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function loadRegistry(storage: StorageLike): RegistryEntry[] {
  const raw = storage.getItem(REGISTRY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as RegistryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRegistry(storage: StorageLike, entries: RegistryEntry[]): void {
  storage.setItem(REGISTRY_KEY, JSON.stringify(entries));
}

export function addToRegistry(storage: StorageLike, entry: RegistryEntry): RegistryEntry[] {
  const entries = loadRegistry(storage).filter((candidate) => candidate.address !== entry.address);
  const next = [entry, ...entries];
  saveRegistry(storage, next);
  return next;
}

export function removeFromRegistry(storage: StorageLike, address: string): RegistryEntry[] {
  const next = loadRegistry(storage).filter((candidate) => candidate.address !== address);
  saveRegistry(storage, next);
  return next;
}
