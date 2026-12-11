'use client';

import { Alert, Button, Card, Form, Input, InputNumber, Space, Typography } from 'antd';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toRawUnits } from '@/lib/domain';
import { getTokenAdapter } from '@/lib/token-adapter';
import { useWallet } from './wallet-context';
import { isValidSymbol, normalizeSymbol, type TokenDraft } from '@/lib/token';

const { Text } = Typography;

interface FormValues {
  name: string;
  symbol: string;
  decimals: number;
  supply: string;
  description?: string;
  imageUrl?: string;
}

/**
 * Native-token creation. On Cardano the mint needs a one-shot policy plus a mint
 * transaction; in demo mode this records the token so campaigns can pick it.
 */
export function TokenForm() {
  const router = useRouter();
  const [form] = Form.useForm<FormValues>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { session } = useWallet();
  const decimals = Form.useWatch('decimals', form) ?? 6;

  const submit = async (values: FormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      const symbol = normalizeSymbol(values.symbol);
      if (!isValidSymbol(symbol)) {
        throw new Error('Ticker must be 1–9 characters: letters and digits, starting with a letter.');
      }
      const draft: TokenDraft = {
        name: values.name.trim(),
        symbol,
        decimals: Number(values.decimals),
        supply: toRawUnits(values.supply, Number(values.decimals)),
        description: values.description?.trim() || undefined,
        imageUrl: values.imageUrl?.trim() || undefined,
      };
      await getTokenAdapter().create(draft, {
        walletKey: session?.key,
        address: session?.address,
      });
      router.push('/tokens');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSubmitting(false);
    }
  };

  return (
    <Card title="Create a token" style={{ maxWidth: 720 }}>
      <Form<FormValues>
        form={form}
        layout="vertical"
        initialValues={{ decimals: 6 }}
        onFinish={submit}
        requiredMark="optional"
      >
        <Form.Item name="name" label="Token name" rules={[{ required: true, min: 3 }]}>
          <Input placeholder="Pool Blox" maxLength={64} />
        </Form.Item>

        <Space size={12} style={{ display: 'flex' }} align="start">
          <Form.Item
            name="symbol"
            label="Ticker"
            rules={[{ required: true, message: 'Ticker is required' }]}
            style={{ flex: 1 }}
            extra="1–9 characters, letters and digits, starts with a letter. Uppercased automatically."
          >
            <Input placeholder="BLOX" maxLength={9} />
          </Form.Item>
          <Form.Item name="decimals" label="Decimals" style={{ minWidth: 140 }}>
            <InputNumber min={0} max={19} style={{ width: '100%' }} />
          </Form.Item>
        </Space>

        <Form.Item
          name="supply"
          label="Total supply"
          rules={[{ required: true, message: 'Supply is required' }]}
          extra={`Raw units on chain: amount × 10^${decimals}. The supply is minted once and cannot change.`}
        >
          <Input placeholder="1000000" inputMode="decimal" />
        </Form.Item>

        <Form.Item name="description" label="Description" style={{ marginBottom: 12 }}>
          <Input.TextArea rows={2} maxLength={280} placeholder="What is this token for?" />
        </Form.Item>

        <Form.Item
          name="imageUrl"
          label="Logo URL"
          extra="Optional. The image stays off-chain; only the URI is recorded."
        >
          <Input placeholder="https://…/logo.png" />
        </Form.Item>

        <Text type="secondary">
          The token is minted to your wallet. In chain mode the policy is a signature script
          locked to a slot about six hours out: after that window the supply is frozen and can
          never be minted again. Campaigns can then pay it out or require holding it.
        </Text>

        <Form.Item style={{ marginTop: 24, marginBottom: 0 }}>
          <Space>
            <Button type="primary" htmlType="submit" loading={submitting} className="btn-accent">
              Create token
            </Button>
            <Button onClick={() => router.push('/tokens')}>Cancel</Button>
          </Space>
        </Form.Item>

        {error && <Alert style={{ marginTop: 16 }} type="error" showIcon message={error} />}
      </Form>
    </Card>
  );
}
