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

interface WalletContextValue {
  wallets: WalletInfo[];
  session: WalletSession | null;
  connecting: boolean;
  error: string | null;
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

  const disconnect = useCallback(() => {
    clearSession();
    setSession(null);
    setError(null);
  }, []);

  const value = useMemo<WalletContextValue>(
    () => ({
      wallets,
      session,
      connecting,
      error,
      connect,
      disconnect,
      dismissError: () => setError(null),
    }),
    [wallets, session, connecting, error, connect, disconnect],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error('useWallet must be used inside <WalletProvider>.');
  return value;
}
