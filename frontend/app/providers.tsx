'use client';

import type { ReactNode } from 'react';
import { AntdThemeProvider, ThemeProvider } from '@/components/theme-provider';

/**
 * Root providers, outermost first:
 *  1. ThemeProvider  — mode (system/light/dark) + pre-paint `data-theme`
 *  2. AntdThemeProvider — Ant Design tokens for that mode + wallet session
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AntdThemeProvider>{children}</AntdThemeProvider>
    </ThemeProvider>
  );
}
