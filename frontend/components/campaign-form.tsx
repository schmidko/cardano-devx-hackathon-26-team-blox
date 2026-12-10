'use client';

import {
  Alert,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { adapterMode, getAdapter } from '@/lib/campaign-adapter';
import { toRawUnits, type CampaignDraft, type ConditionKind } from '@/lib/domain';
import { useWallet } from './wallet-context';
import { getTokenAdapter } from '@/lib/token-adapter';
import { formatSupply, tokenLabel, type Token } from '@/lib/token';

const { Text } = Typography;
const { RangePicker } = DatePicker;

interface FormValues {
  name: string;
  kind: ConditionKind;
  poolId?: string;
  drepId?: string;
  requirementTokenId?: string;
  minAmount?: string;
  root?: string;
  unit: 'lovelace' | 'asset';
  rewardTokenId?: string;
  amount: string;
  maxClaims: number;
  window: [Dayjs, Dayjs];
}

/**
 * Create-campaign form. Fields mirror the on-chain datum one-to-one; rewards and
 * requirements are picked from the token list instead of typed as hex, which is
 * also how token creation feeds back into campaigns.
 */
export function CampaignForm() {
  const router = useRouter();
  const search = useSearchParams();
  const [form] = Form.useForm<FormValues>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const { session } = useWallet();
  const chainMode = adapterMode() === 'chain';

  const kind = Form.useWatch('kind', form);
  const unit = Form.useWatch('unit', form);
  const preselect = search.get('token');

  useEffect(() => {
    getTokenAdapter()
      .list()
      .then(setTokens)
      .catch(() => setTokens([]));
  }, []);

  useEffect(() => {
    if (preselect && tokens.some((token) => token.id === preselect)) {
      form.setFieldsValue({ unit: 'asset', rewardTokenId: preselect });
    }
  }, [preselect, tokens, form]);

  const tokenOptions = tokens.map((token) => ({
    value: token.id,
    label: `${tokenLabel(token)} · supply ${formatSupply(token.supply, token.decimals)}`,
  }));

  const tokenById = (id?: string) => tokens.find((token) => token.id === id);

  const submit = async (values: FormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      const rewardToken = tokenById(values.rewardTokenId);
      if (values.unit === 'asset' && !rewardToken) {
        throw new Error('Pick a token to pay out, or create one first.');
      }
      const decimals = values.unit === 'lovelace' ? 6 : (rewardToken?.decimals ?? 0);

      const condition =
        values.kind === 'pool'
          ? { kind: 'pool' as const, poolId: values.poolId!.trim() }
          : values.kind === 'drep'
            ? { kind: 'drep' as const, drepId: values.drepId!.trim() }
            : values.kind === 'token'
              ? (() => {
                  const requirementToken = tokenById(values.requirementTokenId);
                  if (!requirementToken) throw new Error('Pick the token a claimant must hold.');
                  return {
                    kind: 'token' as const,
                    policyId: requirementToken.policyId ?? requirementToken.id,
                    assetName: requirementToken.assetName ?? requirementToken.symbol,
                    minAmount: toRawUnits(values.minAmount ?? '0', requirementToken.decimals),
                  };
                })()
              : { kind: 'allowlist' as const, root: values.root!.trim() };

      const draft: CampaignDraft = {
        name: values.name.trim(),
        condition,
        reward: {
          unit: values.unit,
          amount: toRawUnits(values.amount, decimals),
          symbol: values.unit === 'lovelace' ? 'ADA' : rewardToken!.symbol,
          decimals,
          // Chain creates need the unit; demo mode ignores these.
          policyId: values.unit === 'asset' ? (rewardToken?.policyId ?? undefined) : undefined,
          assetName: values.unit === 'asset' ? (rewardToken?.assetName ?? undefined) : undefined,
        },
        maxClaims: values.maxClaims,
        startsAt: values.window[0].toISOString(),
        endsAt: values.window[1].toISOString(),
      };

      const created = await getAdapter().create(draft, { walletKey: session?.key });
      router.push(`/claim/${created.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSubmitting(false);
    }
  };

  return (
    <Card title="Create a claim campaign" style={{ maxWidth: 780 }}>
      {tokens.length === 0 && (
        <Alert
          style={{ marginBottom: 20 }}
          type="info"
          showIcon
          message="No tokens yet"
          description="You can pay out ADA right away. For a token reward, create the token under Tokens first — the list here updates automatically."
        />
      )}

      <Form<FormValues>
        form={form}
        layout="vertical"
        initialValues={{
          kind: 'pool',
          unit: 'lovelace',
          maxClaims: 100,
          window: [dayjs().startOf('hour'), dayjs().add(7, 'day').endOf('day')],
        }}
        onFinish={submit}
        requiredMark="optional"
      >
        <Form.Item name="name" label="Campaign name" rules={[{ required: true, min: 3 }]}>
          <Input placeholder="Pool Blox delegator drop" maxLength={80} />
        </Form.Item>

        <Form.Item name="kind" label="Requirement">
          <Radio.Group optionType="button" buttonStyle="solid">
            <Radio.Button value="pool">Pool delegation</Radio.Button>
            <Radio.Button value="drep">DRep delegation</Radio.Button>
            <Radio.Button value="token">Token holding</Radio.Button>
            <Radio.Button value="allowlist">Guest list</Radio.Button>
          </Radio.Group>
        </Form.Item>

        {kind === 'pool' && (
          <Form.Item name="poolId" label="Pool id" rules={[{ required: true, message: 'Pool id is required' }]}>
            <Input placeholder="pool1…" />
          </Form.Item>
        )}

        {kind === 'drep' && (
          <Form.Item name="drepId" label="DRep id" rules={[{ required: true, message: 'DRep id is required' }]}>
            <Input placeholder="drep1…" />
          </Form.Item>
        )}

        {kind === 'token' && (
          <Space size={12} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="requirementTokenId"
              label="Token the claimant must hold"
              rules={[{ required: true, message: 'Pick a token' }]}
              style={{ flex: 2 }}
            >
              <Select placeholder="Select a token" options={tokenOptions} />
            </Form.Item>
            <Form.Item
              name="minAmount"
              label="Minimum amount"
              rules={[{ required: true }]}
              style={{ flex: 1 }}
            >
              <Input placeholder="1000" inputMode="decimal" />
            </Form.Item>
          </Space>
        )}

        {kind === 'allowlist' && (
          <Form.Item
            name="root"
            label="Guest list Merkle root"
            rules={chainMode ? [] : [{ required: true, message: 'Publish the root of the guest list first' }]}
            extra={
              chainMode
                ? 'Leave empty: the campaign is then claimable by the wallet that creates it.'
                : undefined
            }
          >
            <Input placeholder="32-byte hex root" />
          </Form.Item>
        )}

        <Space size={12} style={{ display: 'flex' }} align="start">
          <Form.Item name="unit" label="Reward currency" style={{ minWidth: 170 }}>
            <Select
              options={[
                { value: 'lovelace', label: 'ADA' },
                { value: 'asset', label: 'Native token' },
              ]}
            />
          </Form.Item>

          {unit === 'asset' ? (
            <Form.Item
              name="rewardTokenId"
              label="Reward token"
              rules={[{ required: true, message: 'Pick the token to pay out' }]}
              style={{ flex: 2 }}
            >
              <Select placeholder="Select a token" options={tokenOptions} />
            </Form.Item>
          ) : null}

          <Form.Item
            name="amount"
            label={unit === 'lovelace' ? 'Reward per claim (₳)' : 'Reward per claim (token units)'}
            rules={[{ required: true }]}
            style={{ flex: 1 }}
          >
            <Input placeholder={unit === 'lovelace' ? '2' : '25'} inputMode="decimal" />
          </Form.Item>

          <Form.Item
            name="maxClaims"
            label="Maximum claims"
            rules={[{ required: true }]}
            style={{ minWidth: 160 }}
          >
            <InputNumber min={1} max={100000} style={{ width: '100%' }} />
          </Form.Item>
        </Space>

        <Form.Item name="window" label="Claim window" rules={[{ required: true }]}>
          <RangePicker showTime style={{ width: '100%' }} />
        </Form.Item>

        <Text type="secondary">
          The reward is deposited into the campaign vault; window, claim count and requirement are
          enforced by the validator. Claims are paid from the vault, never from this app.
        </Text>

        <Form.Item style={{ marginTop: 24, marginBottom: 0 }}>
          <Space>
            <Button type="primary" htmlType="submit" loading={submitting} className="btn-accent">
              Create campaign
            </Button>
            <Button onClick={() => router.push('/')}>Cancel</Button>
          </Space>
        </Form.Item>

        {error && <Alert style={{ marginTop: 16 }} type="error" showIcon message={error} />}
      </Form>
    </Card>
  );
}
