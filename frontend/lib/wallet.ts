'use client';

/**
 * Wallet integration on Mesh's `BrowserWallet`: CIP-30 discovery, bech32
 * addresses and signing. Keys never enter this module — the wallet signs.
 *
 * The wallet returns addresses hex-encoded; we keep them as-is for now and only
 * shorten them for display. Converting to bech32 happens with the MeshJS
 * integration when chain mode lands (see `notes/concept.md`).
 */

import type { BrowserWallet } from '@meshsdk/core';

export const WALLET_STORAGE_KEY = 'blox-wallet:v1';

export interface WalletInfo {
  key: string;
  name: string;
  icon?: string;
}

export interface WalletSession {
  key: string;
  name: string;
  /** Hex-encoded change address as reported by the wallet. */
  address: string;
  networkId?: number;
}

interface Cip30Api {
  getChangeAddress(): Promise<string>;
  getNetworkId?(): Promise<number>;
}

interface Cip30Wallet {
  name?: string;
  icon?: string;
  enable(options?: unknown): Promise<Cip30Api>;
}

type CardanoWindow = Window & { cardano?: Record<string, Cip30Wallet | undefined> };

/**
 * Wallets that inject a `window.cardano` entry without being Cardano wallets.
 * Midnight wallets (1AM and friends) do this, and some register under several
 * keys, which is why the list showed the same wallet twice.
 */
const NOT_A_CARDANO_WALLET = [/1am/i, /midnight/i];

/** `Lace` / `lace ` / `Lace-Wallet` all count as the same wallet. */
function fingerprint(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Wallets injected into the page: CIP-30 entries only, one per wallet.
 *
 * The filter is intentionally about *identity*, not about trusting the page: a
 * duplicate entry would let a user connect to the same wallet twice, and a
 * Midnight wallet's entry cannot sign Cardano transactions at all.
 */
export function detectWallets(): WalletInfo[] {
  if (typeof window === 'undefined') return [];
  const injected = (window as CardanoWindow).cardano ?? {};
  const seen = new Set<string>();
  const wallets: WalletInfo[] = [];

  for (const [key, wallet] of Object.entries(injected)) {
    if (!wallet || typeof wallet.enable !== 'function') continue;

    const name = wallet.name?.trim() || key;
    const identity = `${key} ${name}`;
    if (NOT_A_CARDANO_WALLET.some((pattern) => pattern.test(identity))) continue;

    const id = fingerprint(name);
    if (seen.has(id)) continue;
    seen.add(id);

    wallets.push({ key, name, icon: wallet.icon });
  }

  return wallets;
}

/**
 * Mesh `BrowserWallet` instances, kept for the session so signing does not have
 * to re-enable the wallet on every action. Never persisted: it holds the wallet's
 * live API connection.
 */
const enabled = new Map<string, BrowserWallet>();

/** Enable a CIP-30 wallet through Mesh and cache the instance for this page. */
export async function enableWallet(key: string): Promise<BrowserWallet> {
  const cached = enabled.get(key);
  if (cached) return cached;

  const { BrowserWallet } = await import('@meshsdk/core');
  const wallet = await BrowserWallet.enable(key);
  enabled.set(key, wallet);
  return wallet;
}

export async function connectWallet(key: string): Promise<WalletSession> {
  // Local devnet demo: there is no browser wallet on a private network, so the
  // server's own wallet stands in. Its addresses and signatures stay server-side.
  if (key === 'local') {
    const response = await fetch('/api/wallet/local');
    const body = (await response.json()) as { enabled?: boolean; address?: string | null; error?: string };
    if (!response.ok || body.address === undefined || body.address === null) {
      throw new Error(body.error ?? 'The local devnet signer is not available.');
    }
    return { key: 'local', name: 'Devnet wallet', address: body.address, networkId: 0 };
  }

  const injected = (window as CardanoWindow).cardano?.[key];
  if (!injected) throw new Error(`Wallet "${key}" is not available in this browser.`);

  // Mesh gives bech32 addresses (and later the signing API); keep the CIP-30
  // entry only for the wallet's display name.
  const wallet = await enableWallet(key);
  const address = await wallet.getChangeAddress();
  if (!address) throw new Error('The wallet did not return an address.');

  const networkId = await wallet.getNetworkId().catch(() => undefined);

  return { key, name: injected.name?.trim() || key, address, networkId };
}

export function loadSession(): WalletSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WALLET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WalletSession;
    return typeof parsed?.address === 'string' && parsed.address.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSession(session: WalletSession): void {
  window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  window.localStorage.removeItem(WALLET_STORAGE_KEY);
}
