/**
 * Token model for campaign rewards and requirements.
 *
 * On Cardano a native token needs no contract: what a "launch" really needs is a
 * minting policy (one-shot), the mint transaction and metadata. The domain model
 * here is deliberately policy-agnostic — it describes *what* the token is, not
 * *how* it is minted, so the demo adapter and the chain adapter can share it.
 */

import type { Network } from './domain';
import { formatUnits } from './domain';

export interface Token {
  /** Stable key: `policyId.assetName` on chain, a local id in demo mode. */
  id: string;
  name: string;
  symbol: string;
  decimals: number;
  /** Raw units (supply × 10^decimals), as a decimal string. */
  supply: string;
  /**
   * Raw units still held by the demo treasury. On chain this is the wallet's
   * balance (sum of its UTxOs), read from a provider — never stored here.
   */
  balance?: string;
  description?: string;
  imageUrl?: string;
  /** Set once a real minting policy exists. */
  policyId?: string;
  assetName?: string;
  createdAt: string;
  network: Network;
}

export interface TokenDraft {
  name: string;
  symbol: string;
  decimals: number;
  /** Raw units. */
  supply: string;
  description?: string;
  imageUrl?: string;
}

/** Ticker: 1–9 characters, uppercased letters and digits, starting with a letter. */
export function isValidSymbol(symbol: string): boolean {
  return /^[A-Z][A-Z0-9]{0,8}$/.test(symbol);
}

export function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

/** "1,500,000" for display; never uses floating point. */
export function formatSupply(raw: string, decimals: number): string {
  const formatted = formatUnits(raw, decimals);
  const [whole, fraction] = formatted.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/** Human label for a token amount, e.g. "1.5 BLOX". */
export function formatTokenAmount(raw: string, token: Pick<Token, 'symbol' | 'decimals'>): string {
  return `${formatUnits(raw, token.decimals)} ${token.symbol}`;
}

export function tokenLabel(token: Pick<Token, 'symbol' | 'name'>): string {
  return `${token.symbol} · ${token.name}`;
}

/**
 * Cheap sanity check for a Cardano *payment* address. Not a full bech32 / CRC
 * validation — that belongs to the wallet and the chain — but it catches the
 * expensive mistakes: stake addresses, truncated pastes, wrong prefixes.
 */
export function isLikelyPaymentAddress(value: string): boolean {
  const address = value.trim();
  if (!/^addr(_test)?1[02-9ac-hj-np-z]{20,}$/i.test(address)) return false;
  return address.length >= 29 && address.length <= 120;
}

/** Short label for a payment address, keeping both ends readable. */
export function shortenAddress(address: string, head = 12, tail = 6): string {
  const value = address.trim();
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
