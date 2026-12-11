'use client';

// antd v5 was written against React 16–18; React 19 needs this patch for its
// static APIs (message, notification, Modal.confirm) and stops antd from logging
// its "antd v5 support React is 16 ~ 18" warning. Must be imported before antd
// components render.
import '@ant-design/v5-patch-for-react-19';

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
