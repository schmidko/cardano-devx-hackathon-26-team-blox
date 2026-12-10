import { Skeleton } from 'antd';
import { Suspense } from 'react';
import { CampaignForm } from '@/components/campaign-form';

export default function CreateCampaignPage() {
  // The form reads `?token=` (campaign created from a token row), so it needs a
  // Suspense boundary to stay statically renderable.
  return (
    <Suspense fallback={<Skeleton active paragraph={{ rows: 8 }} />}>
      <CampaignForm />
    </Suspense>
  );
}
