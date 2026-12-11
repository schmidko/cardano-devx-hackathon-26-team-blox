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

/** Wallets injected into the page, in the order the browser exposes them. */
export function detectWallets(): WalletInfo[] {
  if (typeof window === 'undefined') return [];
  const injected = (window as CardanoWindow).cardano ?? {};
  return Object.entries(injected)
    .filter(([, wallet]) => wallet && typeof wallet.enable === 'function')
    .map(([key, wallet]) => ({
      key,
      name: wallet?.name?.trim() || key,
      icon: wallet?.icon,
    }));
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
