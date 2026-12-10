'use client';

import { Button, Empty, Space, Typography } from 'antd';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CampaignCard } from '@/components/campaign-card';
import { getAdapter } from '@/lib/campaign-adapter';
import type { Campaign } from '@/lib/domain';

const { Title, Paragraph, Text } = Typography;

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);

  useEffect(() => {
    let active = true;
    getAdapter()
      .list()
      .then((list) => {
        if (active) setCampaigns(list);
      })
      .catch(() => {
        if (active) setCampaigns([]);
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
            All campaigns
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Every campaign is a vault. The claim page is public and linkable — that link is the
            product a pool or DRep shares.
          </Paragraph>
        </div>
        <Link href="/create">
          <Button type="primary" className="btn-accent">New campaign</Button>
        </Link>
      </Space>

      {campaigns === null ? (
        <Text type="secondary">loading…</Text>
      ) : campaigns.length === 0 ? (
        <Empty description="No campaigns yet">
          <Link href="/create">
            <Button type="primary" className="btn-accent">Create the first campaign</Button>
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
          {campaigns.map((campaign) => (
            <CampaignCard key={campaign.id} campaign={campaign} />
          ))}
        </div>
      )}
    </Space>
  );
}
