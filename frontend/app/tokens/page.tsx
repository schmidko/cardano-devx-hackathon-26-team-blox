'use client';

import { Button, Empty, Space, Typography } from 'antd';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { TokenCard } from '@/components/token-card';
import { useWallet } from '@/components/wallet-context';
import { getTokenAdapter } from '@/lib/token-adapter';
import { formatUnits } from '@/lib/domain';
import type { Token } from '@/lib/token';

const { Title, Paragraph, Text } = Typography;

export default function TokensPage() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const { balance } = useWallet();
  const balances = Object.fromEntries(
    (balance?.assets ?? []).map((asset) => [asset.unit, asset.quantity]),
  );

  useEffect(() => {
    let active = true;
    getTokenAdapter()
      .list()
      .then((list) => {
        if (active) setTokens(list);
      })
      .catch(() => {
        if (active) setTokens([]);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }} align="start">
        <div>
          <Title level={2} style={{ marginBottom: 4 }}>
            Tokens
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Native tokens created for campaigns. A campaign can pay one out, or require holding one.
          </Paragraph>
          {balance !== null && (
            <Text type="secondary">
              Wallet: {formatUnits(balance.lovelace, 6)} ADA
              {balance.assets.length > 0
                ? ` · ${balance.assets.length} native asset${balance.assets.length === 1 ? '' : 's'}`
                : ''}
            </Text>
          )}
        </div>
        <Link href="/tokens/create">
          <Button type="primary" className="btn-accent">Create token</Button>
        </Link>
      </Space>

      {tokens === null ? (
        <Text type="secondary">loading…</Text>
      ) : tokens.length === 0 ? (
        <Empty description="No tokens yet">
          <Link href="/tokens/create">
            <Button type="primary" className="btn-accent">Create the first token</Button>
          </Link>
        </Empty>
      ) : (
        <div
          style={{
            display: 'grid',
            gap: 16,
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 420px), 1fr))',
            alignItems: 'stretch',
          }}
        >
          {tokens.map((token) => (
            <TokenCard
              key={token.id}
              token={token}
              balance={balances[token.id] ?? balances[`${token.policyId ?? ''}${token.assetName ?? ''}`]}
            />
          ))}
        </div>
      )}
    </Space>
  );
}
