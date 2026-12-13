'use client';

import { Alert, Button, Card, Progress, Space, Statistic, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { getAdapter } from '@/lib/campaign-adapter';
import {
  formatUnits,
  campaignStatus,
  claimState,
  claimsLeft,
  conditionLabel,
  conditionKindLabel,
  formatDuration,
  formatReward,
  progressPercent,
  type Campaign,
  type CampaignStatus,
} from '@/lib/domain';
import { TxId } from './tx-id';
import { useWallet } from './wallet-context';

const { Text, Title } = Typography;

const STATUS_COLOR: Record<CampaignStatus, string> = {
  upcoming: 'default',
  active: 'green',
  ended: 'red',
  exhausted: 'orange',
  paused: 'gold',
};

const BUTTON_LABEL = {
  connect: 'Connect wallet to claim',
  paused: 'Protocol paused',
  upcoming: 'Not started yet',
  ended: 'Campaign ended',
  exhausted: 'No rewards left',
  'already-claimed': 'Already claimed',
  ready: 'Claim now',
} as const;

interface Props {
  campaign: Campaign;
  onChanged: () => void;
}

/** Public claim view: status, requirement, remaining rewards, one action. */
export function ClaimPanel({ campaign, onChanged }: Props) {
  const { session, connect, wallets, connecting } = useWallet();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; txId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const status = campaignStatus(campaign, now);
  const alreadyClaimed = useMemo(
    () => Boolean(session && campaign.claimedBy?.includes(session.address)),
    [campaign.claimedBy, session],
  );
  const state = claimState(campaign, { now, connected: Boolean(session), alreadyClaimed });

  // Mesh is imported on demand so it stays out of the first-load bundle.
  const [isCreator, setIsCreator] = useState(false);
  useEffect(() => {
    if (!session) {
      setIsCreator(false);
      return;
    }
    let active = true;
    void import('@meshsdk/core')
      .then(({ resolvePaymentKeyHash }) => {
        if (active) setIsCreator(resolvePaymentKeyHash(session.address) === campaign.creator);
      })
      .catch(() => {
        if (active) setIsCreator(false);
      });
    return () => {
      active = false;
    };
  }, [campaign.creator, session]);

  const creatorAction = async (kind: 'close' | 'withdraw') => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const adapter = getAdapter();
      const { txId } =
        kind === 'close'
          ? await adapter.close(campaign.id, { walletKey: session.key, address: session.address })
          : await adapter.withdraw(campaign.id, { walletKey: session.key, address: session.address });
      setNotice({
        text: kind === 'close' ? 'Campaign closed' : 'Remainder withdrawn',
        txId,
      });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const claim = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { txId } = await getAdapter().claim(campaign.id, {
        address: session.address,
        walletKey: session.key,
      });
      setNotice({ text: 'Claim confirmed', txId });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const endsIn = formatDuration(Date.parse(campaign.endsAt) - now);

  // What is actually left in the vault, in the campaign's reward asset.
  const rewardUnit =
    campaign.reward.unit === 'lovelace'
      ? 'lovelace'
      : `${campaign.reward.policyId ?? ''}${campaign.reward.assetName ?? ''}`;
  const remaining =
    campaign.reward.unit === 'lovelace'
      ? campaign.vaultLovelace
      : campaign.vaultAssets?.find((asset) => asset.unit === rewardUnit)?.quantity;

  return (
    <Card style={{ maxWidth: 620 }}>
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <div>
          <Space size={8} style={{ marginBottom: 8 }}>
            <Tag color={STATUS_COLOR[status]}>{status.toUpperCase()}</Tag>
            <Text type="secondary">{conditionKindLabel(campaign.condition.kind)}</Text>
          </Space>
          <Title level={2} style={{ margin: 0 }}>
            {campaign.name}
          </Title>
        </div>

        {notice && (
          <Alert
            type="success"
            showIcon
            message={notice.text}
            description={<TxId txId={notice.txId} />}
          />
        )}
        {error && <Alert type="error" showIcon message={error} />}

        <Space size={40} wrap>
          <Statistic title="Reward" value={formatReward(campaign.reward)} />
          <Statistic title="Claims left" value={claimsLeft(campaign)} suffix={`/ ${campaign.maxClaims}`} />
          <Statistic title={status === 'active' ? 'Ends in' : 'Window'} value={status === 'active' ? endsIn : status} />
          {remaining !== undefined && (
            <Statistic
              title="Remaining in vault"
              value={formatUnits(remaining, campaign.reward.unit === 'lovelace' ? 6 : (campaign.reward.decimals ?? 0))}
              suffix={campaign.reward.symbol}
            />
          )}
        </Space>

        <div>
          <Text type="secondary">Claimed</Text>
          <Progress percent={progressPercent(campaign)} size="small" />
        </div>

        <Alert
          type="info"
          showIcon
          message="Requirement"
          description={
            <Space direction="vertical" size={4}>
              <span>{conditionLabel(campaign.condition)}</span>
              {campaign.minHolderAda !== undefined && BigInt(campaign.minHolderAda) > 0n && (
                <Text type="secondary" style={{ fontSize: 13 }}>
                  Your wallet needs at least{' '}
                  {formatUnits(campaign.minHolderAda, 6)} ADA in one input to claim.
                </Text>
              )}
            </Space>
          }
        />

        {campaign.paused && (
          <Alert
            type="warning"
            showIcon
            message="Protocol paused"
            description="The contracts-library Settings flag has paused claims for every campaign."
          />
        )}

        <Text type="secondary" style={{ fontSize: 13 }}>
          The reward is paid in full. Your wallet pays the network fee — around 0.3–0.5 ADA,
          always in ADA even when the reward is a token.
        </Text>

        <Button
          type="primary"
          size="large"
          block
          className={state === 'connect' ? 'btn-accent' : undefined}
          loading={busy || connecting}
          disabled={state !== 'ready' && state !== 'connect'}
          onClick={() => {
            if (state === 'connect') {
              if (wallets.length === 1) void connect(wallets[0].key);
              return;
            }
            void claim();
          }}
        >
          {state === 'connect' && wallets.length !== 1 ? 'Connect wallet to claim' : BUTTON_LABEL[state]}
        </Button>

        {isCreator && (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Text type="secondary">Creator actions</Text>
            <Space>
              <Button
                onClick={() => void creatorAction('close')}
                disabled={campaign.closed || busy}
              >
                {campaign.closed ? 'Already closed' : 'Close campaign'}
              </Button>
              <Button
                onClick={() => void creatorAction('withdraw')}
                disabled={(!campaign.closed && status !== 'ended') || busy}
              >
                Withdraw remaining
              </Button>
            </Space>
          </Space>
        )}

        {session && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            Connected as {session.name}. You approve every transaction in your wallet.
          </Text>
        )}
      </Space>
    </Card>
  );
}
