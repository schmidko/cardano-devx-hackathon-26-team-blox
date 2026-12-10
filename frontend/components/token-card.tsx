'use client';

import { Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import Link from 'next/link';
import { shorten } from '@/lib/domain';
import { formatSupply, type Token } from '@/lib/token';

const { Text } = Typography;

/**
 * A token as a box: identity, supply/balance, and the two things you can do with
 * it. Both actions are equal-sized primary buttons — sending and starting a
 * campaign are peer actions in this flow, not a main one and a footnote.
 */
export function TokenCard({ token, balance: held }: { token: Token; balance?: string }) {
  // `held` comes from the chain (wallet balance); demo mode falls back to the
  // token's own bookkeeping.
  const balance = held ?? token.balance ?? token.supply;

  return (
    <Card
      style={{ height: '100%' }}
      title={
        <Space size={8} align="baseline">
          <Text strong style={{ fontSize: 18 }}>
            {token.symbol}
          </Text>
          <Text type="secondary" style={{ fontWeight: 400 }}>
            {token.name}
          </Text>
        </Space>
      }
      extra={
        token.policyId ? (
          <Tag style={{ fontFamily: 'ui-monospace, monospace' }}>{shorten(token.policyId, 8, 6)}</Tag>
        ) : (
          <Tag color="gold">not minted</Tag>
        )
      }
    >
      <Descriptions
        size="small"
        column={1}
        colon={false}
        styles={{ label: { color: 'var(--text-muted)', width: 90 } }}
        items={[
          { key: 'supply', label: 'Supply', children: formatSupply(token.supply, token.decimals) },
          { key: 'balance', label: 'Balance', children: formatSupply(balance, token.decimals) },
          { key: 'decimals', label: 'Decimals', children: token.decimals },
        ]}
      />

      <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
        <Link href={`/tokens/${encodeURIComponent(token.id)}/send`} style={{ flex: 1 }}>
          <Button type="primary" block>
            Send {token.symbol}
          </Button>
        </Link>
        <Link href={`/create?token=${encodeURIComponent(token.id)}`} style={{ flex: 1 }}>
          <Button type="primary" block>
            Use in a campaign
          </Button>
        </Link>
      </div>
    </Card>
  );
}
