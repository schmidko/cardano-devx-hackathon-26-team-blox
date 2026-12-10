'use client';

import { Button, Card, Col, Empty, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAdapter } from '@/lib/campaign-adapter';
import {
  campaignStatus,
  formatReward,
  summarizeCampaigns,
  type Campaign,
  type CampaignStatus,
} from '@/lib/domain';
import { getTokenAdapter } from '@/lib/token-adapter';
import { formatSupply, type Token } from '@/lib/token';

const { Title, Paragraph, Text } = Typography;

const STATUS_COLOR: Record<CampaignStatus, string> = {
  upcoming: 'default',
  active: 'green',
  ended: 'red',
  exhausted: 'orange',
  paused: 'gold',
};

/**
 * Dashboard rule: dense tables for scanning and comparing; the detail pages use
 * boxes for acting. Both read the same demo/chain adapters, so the numbers can
 * never disagree — only the presentation differs by job.
 */
export default function DashboardPage() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [tokens, setTokens] = useState<Token[] | null>(null);

  useEffect(() => {
    let active = true;
    getAdapter()
      .list()
      .then((list) => active && setCampaigns(list))
      .catch(() => active && setCampaigns([]));
    getTokenAdapter()
      .list()
      .then((list) => active && setTokens(list))
      .catch(() => active && setTokens([]));
    return () => {
      active = false;
    };
  }, []);

  const overview = summarizeCampaigns(campaigns ?? []);

  const campaignColumns: ColumnsType<Campaign> = [
    {
      title: 'Campaign',
      dataIndex: 'name',
      render: (_, campaign) => (
        <Space direction="vertical" size={0}>
          <Link href={`/claim/${campaign.id}`}>{campaign.name}</Link>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {formatReward(campaign.reward)}
          </Text>
        </Space>
      ),
    },
    {
      title: 'Status',
      dataIndex: 'status',
      width: 96,
      render: (_, campaign) => {
        const status = campaignStatus(campaign);
        return <Tag color={STATUS_COLOR[status]}>{status}</Tag>;
      },
    },
    {
      title: 'Claims',
      dataIndex: 'claimCount',
      align: 'right',
      width: 84,
      render: (_, campaign) => (
        <Text type="secondary">
          {campaign.claimCount}/{campaign.maxClaims}
        </Text>
      ),
    },
  ];

  const tokenColumns: ColumnsType<Token> = [
    {
      title: 'Token',
      dataIndex: 'symbol',
      render: (_, token) => (
        <Space direction="vertical" size={0}>
          <Text strong>{token.symbol}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {token.name}
          </Text>
        </Space>
      ),
    },
    {
      title: 'Supply',
      dataIndex: 'supply',
      align: 'right',
      render: (_, token) => formatSupply(token.supply, token.decimals),
    },
    {
      title: '',
      key: 'send',
      align: 'right',
      width: 72,
      render: (_, token) => (
        <Link href={`/tokens/${encodeURIComponent(token.id)}/send`}>
          <Button size="small" type="text">
            Send
          </Button>
        </Link>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={28} style={{ width: '100%' }}>
      <div>
        <Title level={1} style={{ marginBottom: 8 }}>
          Claim a reward by proving it on-chain
        </Title>
        <Paragraph type="secondary" style={{ maxWidth: 720, fontSize: 16 }}>
          A campaign vault pays out when the claiming transaction itself proves the requirement —
          stake delegated to a pool, votes delegated to a DRep, a token held, or a stake key on the
          published guest list. No snapshot service, no server, no node to run.
        </Paragraph>
        <Space wrap>
          <Link href="/create">
            <Button type="primary" size="large" className="btn-accent">
              New campaign
            </Button>
          </Link>
          <Link href="/tokens/create">
            <Button size="large" className="btn-accent">Create a token</Button>
          </Link>
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Active campaigns" value={overview.active} suffix={`/ ${overview.total}`} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Claims used" value={overview.claimsUsed} suffix={`/ ${overview.claimsMax}`} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Tokens" value={tokens?.length ?? 0} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Upcoming" value={overview.upcoming} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title="Campaigns"
            extra={<Link href="/campaigns">All campaigns →</Link>}
            styles={{ body: { padding: 0 } }}
          >
            <Table<Campaign>
              size="small"
              rowKey="id"
              loading={campaigns === null}
              dataSource={(campaigns ?? []).slice(0, 5)}
              columns={campaignColumns}
              pagination={false}
              scroll={{ x: 'max-content' }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="No campaigns yet"
                    style={{ margin: '8px 0' }}
                  >
                    <Link href="/create">
                      <Button type="primary" size="small" className="btn-accent">
                        Create one
                      </Button>
                    </Link>
                  </Empty>
                ),
              }}
            />
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            size="small"
            title="Tokens"
            extra={<Link href="/tokens">All tokens →</Link>}
            styles={{ body: { padding: 0 } }}
          >
            <Table<Token>
              size="small"
              rowKey="id"
              loading={tokens === null}
              dataSource={(tokens ?? []).slice(0, 5)}
              columns={tokenColumns}
              pagination={false}
              scroll={{ x: 'max-content' }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="No tokens yet"
                    style={{ margin: '8px 0' }}
                  >
                    <Link href="/tokens/create">
                      <Button type="primary" size="small" className="btn-accent">
                        Create one
                      </Button>
                    </Link>
                  </Empty>
                ),
              }}
            />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
