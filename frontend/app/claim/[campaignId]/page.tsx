'use client';

import { Result, Skeleton } from 'antd';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { ClaimPanel } from '@/components/claim-panel';
import { getAdapter } from '@/lib/campaign-adapter';
import type { Campaign } from '@/lib/domain';

export default function ClaimPage({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = use(params);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    getAdapter()
      .get(campaignId)
      .then((found) => setCampaign(found))
      .catch(() => setCampaign(null))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  if (loading) return <Skeleton active paragraph={{ rows: 6 }} />;

  if (!campaign) {
    return (
      <Result
        status="404"
        title="Campaign not found"
        subTitle="This campaign does not exist on this deployment. Check the link, or open the campaign list."
        extra={
          <Link href="/campaigns">All campaigns</Link>
        }
      />
    );
  }

  return <ClaimPanel campaign={campaign} onChanged={load} />;
}
