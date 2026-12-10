'use client';

import { Button, Card, Progress, Space, Tag, Typography } from 'antd';
import Link from 'next/link';
import {
  campaignStatus,
  claimsLeft,
  conditionKindLabel,
  formatReward,
  progressPercent,
  type Campaign,
  type CampaignStatus,
} from '@/lib/domain';

const { Text, Title } = Typography;

const STATUS_LABEL: Record<CampaignStatus, string> = {
  upcoming: 'upcoming',
  active: 'active',
  ended: 'ended',
  exhausted: 'exhausted',
  paused: 'paused',
};

const STATUS_COLOR: Record<CampaignStatus, string> = {
  upcoming: 'default',
  active: 'green',
  ended: 'red',
  exhausted: 'orange',
  paused: 'gold',
};

/** A campaign as a box: what it pays, how far it is, and the one link that matters. */
export function CampaignCard({ campaign }: { campaign: Campaign }) {
  const status = campaignStatus(campaign);
  const left = claimsLeft(campaign);

  return (
    <Card
      hoverable
      style={{ height: '100%' }}
      title={
        <Space size={8} align="baseline">
          <Text strong style={{ fontSize: 17 }}>
            {campaign.name}
          </Text>
          <Tag color={STATUS_COLOR[status]}>{STATUS_LABEL[status]}</Tag>
        </Space>
      }
      extra={<Text type="secondary">{conditionKindLabel(campaign.condition.kind)}</Text>}
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div>
          <Text type="secondary">Reward per claim</Text>
          <Title level={3} style={{ margin: 0 }}>
            {formatReward(campaign.reward)}
          </Title>
        </div>

        <div>
          <Space style={{ justifyContent: 'space-between', width: '100%' }}>
            <Text type="secondary">
              {campaign.claimCount} / {campaign.maxClaims} claimed
            </Text>
            <Text type="secondary">{left} left</Text>
          </Space>
          <Progress percent={progressPercent(campaign)} size="small" showInfo={false} />
        </div>

        <Space style={{ justifyContent: 'space-between', width: '100%' }}>
          <Text type="secondary">Ends</Text>
          <Text>{new Date(campaign.endsAt).toLocaleString()}</Text>
        </Space>

        <Link href={`/claim/${campaign.id}`} style={{ display: 'block' }}>
          <Button type="primary" block>
            Open claim page
          </Button>
        </Link>
      </Space>
    </Card>
  );
}
