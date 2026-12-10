'use client';

import { Result, Skeleton } from 'antd';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { SendForm } from '@/components/send-form';
import { getTokenAdapter } from '@/lib/token-adapter';
import type { Token } from '@/lib/token';

export default function SendTokenPage({ params }: { params: Promise<{ tokenId: string }> }) {
  const { tokenId } = use(params);
  const [token, setToken] = useState<Token | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getTokenAdapter()
      .list()
      .then((tokens) => setToken(tokens.find((entry) => entry.id === tokenId) ?? null))
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, [tokenId]);

  if (loading) return <Skeleton active paragraph={{ rows: 5 }} />;

  if (!token) {
    return (
      <Result
        status="404"
        title="Token not found"
        subTitle="This token does not exist on this deployment."
        extra={<Link href="/tokens">All tokens</Link>}
      />
    );
  }

  return <SendForm token={token} />;
}
