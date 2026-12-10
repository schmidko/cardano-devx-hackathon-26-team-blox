'use client';

import { ConfigProvider } from 'antd';
import { ThemeProvider as NextThemesProvider, useTheme } from 'next-themes';
import type { ReactNode } from 'react';
import { WalletProvider } from '@/components/wallet-context';
import { antdThemeFor, type ThemeMode } from '@/lib/theme';

/**
 * `next-themes` owns the *mode*: system preference, persistence and the
 * pre-paint script that sets `data-theme` on <html> before the first paint, so
 * the light/dark CSS variables in `globals.css` never flash. Ant Design only
 * receives the resolved mode. Keeping the two concerns apart is what makes the
 * toggle reliable in server-rendered pages.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider
      attribute="data-theme"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}

export function useThemeMode(): ThemeMode {
  const { resolvedTheme } = useTheme();
  return resolvedTheme === 'light' ? 'light' : 'dark';
}

export function AntdThemeProvider({ children }: { children: ReactNode }) {
  const mode = useThemeMode();

  return (
    <ConfigProvider theme={antdThemeFor(mode)}>
      <WalletProvider>{children}</WalletProvider>
    </ConfigProvider>
  );
}
