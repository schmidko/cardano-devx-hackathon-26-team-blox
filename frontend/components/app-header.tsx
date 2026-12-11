'use client';

import { Layout, Space, Tag, Typography } from 'antd';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { adapterMode } from '@/lib/campaign-adapter';
import { BrandMark } from './brand-mark';
import { ThemeToggle } from './theme-toggle';
import { WalletButton } from './wallet-button';

const { Header } = Layout;
const { Text } = Typography;

const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/campaigns', label: 'Campaigns' },
  { href: '/tokens', label: 'Tokens' },
];

export function AppHeader() {
  const pathname = usePathname();
  const mode = adapterMode();
  const [environment, setEnvironment] = useState<string | null>(null);

  useEffect(() => {
    // Name the chain from the server's own resolution, not from a constant.
    fetch('/api/environment')
      .then((response) => (response.ok ? response.json() : Promise.resolve({})))
      .then((body: { label?: string }) => setEnvironment(body.label ?? null))
      .catch(() => setEnvironment(null));
  }, []);

  return (
    <Header
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        paddingInline: 24,
        borderBottom: '1px solid var(--border)',
        background: 'var(--header)',
        position: 'sticky',
        top: 0,
        zIndex: 10,
        backdropFilter: 'blur(10px)',
      }}
    >
      <Space size={28}>
        <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BrandMark />
          <Text strong style={{ fontSize: 16, lineHeight: 1 }}>
            AdaVaults
          </Text>
        </Link>

        <Space size={4}>
          {NAV.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  color: active ? 'var(--primary)' : 'var(--text-muted)',
                  background: active ? 'color-mix(in srgb, var(--primary) 12%, transparent)' : 'transparent',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {item.label}
              </Link>
            );
          })}
        </Space>
      </Space>

      <Space size={10}>
        <Tag
          style={{
            borderRadius: 999,
            borderColor: 'var(--border)',
            background: 'transparent',
            color: 'var(--text-muted)',
          }}
        >
          {mode === 'demo' ? 'demo mode' : (environment ?? 'chain mode')}
        </Tag>
        <ThemeToggle />
        <WalletButton />
      </Space>
    </Header>
  );
}
