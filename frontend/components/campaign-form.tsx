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
import { InfoCircleOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import { FieldLabel } from './field-label';
import { toRawUnits, type CampaignDraft, type ConditionKind } from '@/lib/domain';
import { parseAddressLines } from '@/lib/whitelist';
import { useWallet } from './wallet-context';
import { getTokenAdapter } from '@/lib/token-adapter';
import { formatSupply, tokenLabel, type Token } from '@/lib/token';

const { Text } = Typography;
const { RangePicker } = DatePicker;

/**
 * What a campaign can require as proof, in the words a creator thinks in. The
 * summary stays visible next to the radio; the tooltip explains the mechanism.
 */
const REQUIREMENTS: Array<{
  value: ConditionKind;
  label: string;
  summary: string;
  hint: string;
}> = [
  {
    value: 'pool',
    label: 'Pool delegation',
    summary: 'the claiming wallet delegates to your pool',
    hint: 'The claiming wallet has to include a delegation certificate to your pool in the transaction. It keeps the delegation afterwards — that is the point of the reward. No snapshot, no delegator list to maintain.',
  },
  {
    value: 'drep',
    label: 'DRep delegation',
    summary: 'the claiming wallet delegates its vote to your DRep',
    hint: 'Same mechanism as pool delegation, for governance: the claiming wallet includes a vote-delegation certificate to your DRep. The DRep has to be registered on the network.',
  },
  {
    value: 'token',
    label: 'Token holding',
    summary: 'the claiming wallet holds your token',
    hint: 'The claiming wallet spends an output that carries at least the given amount of your token. The balance is checked at claim time, not from a snapshot — selling before claiming makes a wallet ineligible.',
  },
  {
    value: 'allowlist',
    label: 'Whitelist',
    summary: 'only the wallets you list may claim',
    hint: 'You paste the eligible addresses; they become a Merkle tree and only its 32-byte root goes on chain. A claiming wallet proves membership with a short sibling path, so the list itself stays off-chain and private.',
  },
  {
    value: 'open',
    label: 'Open',
    summary: 'any wallet may claim while the window is open',
    hint: 'No proof at all: whichever wallet claims inside the window gets paid, until the cap is reached. Useful for airdrops, tests and community giveaways.',
  },
];

interface FormValues {
  name: string;
  kind: ConditionKind;
  poolId?: string;
  drepId?: string;
  requirementTokenId?: string;
  minAmount?: string;
  /** One payment address per line; turned into a Merkle tree on submit. */
  whitelist?: string;
  /** `lovelace` for ADA, otherwise the id of the token that pays out. */
  rewardUnit: string;
  amount: string;
  maxClaims: number;
  /** ADA the claiming wallet must hold; stored as lovelace in the datum. */
  minHolderAda: number;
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
  const rewardUnit = Form.useWatch('rewardUnit', form) ?? 'lovelace';
  const isAda = rewardUnit === 'lovelace';
  const preselect = search.get('token');

  useEffect(() => {
    getTokenAdapter()
      .list()
      .then(setTokens)
      .catch(() => setTokens([]));
  }, []);

  useEffect(() => {
    if (preselect && tokens.some((token) => token.id === preselect)) {
      form.setFieldsValue({ rewardUnit: preselect });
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
      // Derive from the submitted values, not from the watched state: the watch
      // can lag one render behind a quick change.
      const paysAda = values.rewardUnit === 'lovelace';
      const rewardToken = tokenById(values.rewardUnit);
      if (!paysAda && !rewardToken) {
        throw new Error('Pick a token to pay out, or create one first.');
      }
      const decimals = paysAda ? 6 : (rewardToken?.decimals ?? 0);

      // A pasted whitelist becomes a tree: the server hashes the addresses and
      // returns the root for the datum plus the leaf order, which we keep in the
      // browser so claimants can prove membership later.
      const addresses = values.kind === 'allowlist' ? parseAddressLines(values.whitelist ?? '') : [];
      let allowlistRoot = '';

      if (values.kind === 'allowlist' && addresses.length > 0) {
        const response = await fetch('/api/campaign/whitelist', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ addresses }),
        });
        const body = (await response.json()) as { root?: string; count?: number; error?: string };
        if (!response.ok || body.root === undefined) {
          throw new Error(body.error ?? 'The whitelist could not be built.');
        }
        allowlistRoot = body.root;
      }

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
              : values.kind === 'open'
                ? { kind: 'open' as const }
                : { kind: 'allowlist' as const, root: allowlistRoot };

      const draft: CampaignDraft = {
        name: values.name.trim(),
        condition,
        reward: {
          unit: paysAda ? 'lovelace' : 'asset',
          amount: toRawUnits(values.amount, decimals),
          symbol: paysAda ? 'ADA' : rewardToken!.symbol,
          decimals,
          // Chain creates need the unit; demo mode ignores these.
          policyId: paysAda ? undefined : (rewardToken?.policyId ?? undefined),
          assetName: paysAda ? undefined : (rewardToken?.assetName ?? undefined),
        },
        maxClaims: values.maxClaims,
        // The floor is a per-campaign choice: 0 disables it.
        minHolderAda: toRawUnits(String(values.minHolderAda ?? 0), 6),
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
          rewardUnit: 'lovelace',
          maxClaims: 100,
          minHolderAda: 5,
          window: [dayjs().startOf('hour'), dayjs().add(7, 'day').endOf('day')],
        }}
        onFinish={submit}
        requiredMark="optional"
      >
        <Form.Item
          name="name"
          label={<FieldLabel hint="Shown on the dashboard and the claim page. Stored off-chain; the campaign itself lives at its own address.">Campaign name</FieldLabel>}
          rules={[{ required: true, min: 3 }]}
        >
          <Input placeholder="Pool Blox delegator drop" maxLength={80} />
        </Form.Item>

        <Form.Item
          name="kind"
          label={<FieldLabel hint="What the claiming transaction has to prove. The proof travels inside the transaction, so no snapshot and no verifier are needed.">Requirement</FieldLabel>}
        >
          <Radio.Group style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {REQUIREMENTS.map((requirement) => (
              <Radio key={requirement.value} value={requirement.value}>
                <Space size={6} align="center">
                  <span style={{ fontWeight: 500 }}>{requirement.label}</span>
                  <Tooltip title={requirement.hint} placement="right">
                    <InfoCircleOutlined
                      tabIndex={0}
                      role="img"
                      aria-label={requirement.hint}
                      style={{ color: 'var(--text-muted)', fontSize: 12, cursor: 'help' }}
                    />
                  </Tooltip>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {requirement.summary}
                  </Text>
                </Space>
              </Radio>
            ))}
          </Radio.Group>
        </Form.Item>

        {kind === 'pool' && (
          <Form.Item
            name="poolId"
            label={<FieldLabel hint="The claim must contain a delegation certificate to this pool. The delegation stays after the claim — that is the point.">Pool id</FieldLabel>}
            rules={[{ required: true, message: 'Pool id is required' }]}
          >
            <Input placeholder="pool1…" />
          </Form.Item>
        )}

        {kind === 'drep' && (
          <Form.Item
            name="drepId"
            label={<FieldLabel hint="The claim must contain a vote-delegation certificate to this DRep.">DRep id</FieldLabel>}
            rules={[{ required: true, message: 'DRep id is required' }]}
          >
            <Input placeholder="drep1…" />
          </Form.Item>
        )}

        {kind === 'token' && (
          <Space size={12} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="requirementTokenId"
              label={
                <FieldLabel hint="The claim must spend a UTxO holding at least the minimum amount of this token — the balance is checked at claim time, not from a snapshot.">
                  Token the claimant must hold
                </FieldLabel>
              }
              rules={[{ required: true, message: 'Pick a token' }]}
              style={{ flex: 2 }}
            >
              <Select placeholder="Select a token" options={tokenOptions} />
            </Form.Item>
            <Form.Item
              name="minAmount"
              label={<FieldLabel hint="Raw units the claimant must hold when the claim is submitted.">Minimum amount</FieldLabel>}
              rules={[{ required: true }]}
              style={{ flex: 1 }}
            >
              <Input placeholder="1000" inputMode="decimal" />
            </Form.Item>
          </Space>
        )}

        {kind === 'allowlist' && (
          <Form.Item
            name="whitelist"
            label={
              <FieldLabel hint="One payment address per line. The root of the Merkle tree goes into the campaign; the addresses themselves stay off-chain, and each claim sends only its sibling path. Leave empty to allow just the wallet that creates the campaign.">
                Whitelist
              </FieldLabel>
            }
            extra="One payment address per line (addr_test1…). Blank lines and # comments are ignored. Duplicates collapse."
          >
            <Input.TextArea
              rows={5}
              placeholder={'addr_test1v…\naddr_test1v…'}
              style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 12 }}
            />
          </Form.Item>
        )}

        <Space size={12} style={{ display: 'flex' }} align="start">
          <Form.Item
            name="rewardUnit"
            label={
              <FieldLabel hint="What one claim pays. ADA is listed with the tokens because the vault holds both the same way — it is just not a native token on the ledger.">
                Reward
              </FieldLabel>
            }
            rules={[{ required: true }]}
            style={{ flex: 2 }}
          >
            <Select
              placeholder="ADA or a token"
              options={[
                { value: 'lovelace', label: 'ADA' },
                ...tokenOptions,
              ]}
            />
          </Form.Item>

          <Form.Item
            name="amount"
            label={
              <FieldLabel hint="Amount handed to each successful claim, in the reward currency.">
                {isAda ? 'Reward per claim (₳)' : 'Reward per claim (token units)'}
              </FieldLabel>
            }
            rules={[{ required: true }]}
            style={{ flex: 1 }}
          >
            <Input placeholder={isAda ? '2' : '25'} inputMode="decimal" />
          </Form.Item>

          <Form.Item
            name="maxClaims"
            label={<FieldLabel hint="After this many claims the vault stops paying out, whatever is left goes back to you on withdraw.">Maximum claims</FieldLabel>}
            rules={[{ required: true }]}
            style={{ minWidth: 160 }}
          >
            <InputNumber min={1} max={100000} style={{ width: '100%' }} />
          </Form.Item>

          <Form.Item
            name="minHolderAda"
            label={
              <FieldLabel hint="The claiming wallet must spend an input of its own worth at least this much ADA. It is a cost of entry, not a Sybil proof — the ADA comes back as change. 0 turns the floor off.">
                Min. ADA per claimer
              </FieldLabel>
            }
            rules={[{ required: true }]}
            style={{ minWidth: 150 }}
          >
            <InputNumber min={0} max={100000} step={1} style={{ width: '100%' }} />
          </Form.Item>
        </Space>

        <Form.Item
          name="window"
          label={<FieldLabel hint="Claims are only valid inside this window; outside it the validator refuses the transaction.">Claim window</FieldLabel>}
          rules={[{ required: true }]}
        >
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
