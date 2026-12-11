'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  clearSession,
  connectWallet,
  detectWallets,
  loadSession,
  saveSession,
  type WalletInfo,
  type WalletSession,
} from '@/lib/wallet';

/** Chain balance of the connected wallet: lovelace plus every native asset. */
export interface WalletBalance {
  lovelace: string;
  assets: Array<{ unit: string; quantity: string }>;
}

interface WalletContextValue {
  wallets: WalletInfo[];
  session: WalletSession | null;
  connecting: boolean;
  error: string | null;
  /** Null while unknown or when nothing is connected. */
  balance: WalletBalance | null;
  balanceError: string | null;
  refreshBalance(): Promise<void>;
  connect(key: string): Promise<void>;
  disconnect(): void;
  dismissError(): void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [session, setSession] = useState<WalletSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<WalletBalance | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);

  useEffect(() => {
    setWallets(detectWallets());
    setSession(loadSession());
  }, []);

  const connect = useCallback(async (key: string) => {
    setConnecting(true);
    setError(null);
    try {
      const next = await connectWallet(key);
      saveSession(next);
      setSession(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setConnecting(false);
    }
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!session) {
      setBalance(null);
      setBalanceError(null);
      return;
    }
    try {
      const response = await fetch(`/api/wallet/balance?address=${encodeURIComponent(session.address)}`);
      const body = (await response.json()) as WalletBalance & { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'The balance could not be read.');
      setBalance({ lovelace: body.lovelace, assets: body.assets ?? [] });
      setBalanceError(null);
    } catch (cause) {
      setBalanceError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [session]);

  // Poll while connected: a transaction submitted elsewhere must show up without
  // a reload, and the provider indexer lags a block or two behind.
  useEffect(() => {
    if (!session) {
      setBalance(null);
      return;
    }
    void refreshBalance();
    const timer = setInterval(() => void refreshBalance(), 20_000);
    const onFocus = () => void refreshBalance();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [session, refreshBalance]);

  const disconnect = useCallback(() => {
    clearSession();
    setSession(null);
    setError(null);
    setBalance(null);
  }, []);

  const value = useMemo<WalletContextValue>(
    () => ({
      wallets,
      session,
      connecting,
      error,
      balance,
      balanceError,
      refreshBalance,
      connect,
      disconnect,
      dismissError: () => setError(null),
    }),
    [wallets, session, connecting, error, balance, balanceError, refreshBalance, connect, disconnect],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error('useWallet must be used inside <WalletProvider>.');
  return value;
}
