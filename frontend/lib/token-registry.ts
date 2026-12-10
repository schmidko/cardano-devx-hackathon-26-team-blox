'use client';

/**
 * Tokens this browser minted. The chain holds the real supply; this only
 * remembers which units belong to the user (a UTxO set cannot be enumerated as
 * "my tokens" without an indexer), mirroring the campaign registry.
 */

export interface TokenRegistryEntry {
  unit: string;
  policyId: string;
  assetName: string;
  name: string;
  symbol: string;
  decimals: number;
  supply: string;
  frozenAfterSlot: number;
}

export const TOKEN_REGISTRY_KEY = 'blox-token-registry:v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function loadTokenRegistry(storage: StorageLike): TokenRegistryEntry[] {
  const raw = storage.getItem(TOKEN_REGISTRY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as TokenRegistryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addTokenToRegistry(storage: StorageLike, entry: TokenRegistryEntry): void {
  const entries = loadTokenRegistry(storage).filter((candidate) => candidate.unit !== entry.unit);
  storage.setItem(TOKEN_REGISTRY_KEY, JSON.stringify([entry, ...entries]));
}
