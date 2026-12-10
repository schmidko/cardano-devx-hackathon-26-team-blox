'use client';

/**
 * Minimal CIP-30 wallet integration — no SDK, no keys in the app.
 *
 * The wallet returns addresses hex-encoded; we keep them as-is for now and only
 * shorten them for display. Converting to bech32 happens with the MeshJS
 * integration when chain mode lands (see `notes/concept.md`).
 */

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

export async function connectWallet(key: string): Promise<WalletSession> {
  const wallet = (window as CardanoWindow).cardano?.[key];
  if (!wallet) throw new Error(`Wallet "${key}" is not available in this browser.`);

  const api = await wallet.enable();
  const address = await api.getChangeAddress();
  if (!address) throw new Error('The wallet did not return an address.');

  const networkId = api.getNetworkId ? await api.getNetworkId().catch(() => undefined) : undefined;

  return { key, name: wallet.name?.trim() || key, address, networkId };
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
