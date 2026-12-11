'use client';

import { Alert, Button, Card, Form, Input, Space, Statistic, Typography } from 'antd';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatUnits, toRawUnits } from '@/lib/domain';
import { getTokenAdapter } from '@/lib/token-adapter';
import { useWallet } from './wallet-context';
import { formatSupply, isLikelyPaymentAddress, type Token } from '@/lib/token';

const { Text } = Typography;

interface FormValues {
  recipient: string;
  amount: string;
}

/**
 * Send a native token from the wallet. On chain that is one transaction spending
 * the sender's UTxOs; in demo mode it only book-keeps a balance, which is enough
 * to walk through the flow without tADA.
 */
export function SendForm({ token, onSent }: { token: Token; onSent?: (balance: string) => void }) {
  const router = useRouter();
  const [form] = Form.useForm<FormValues>();
  const [balance, setBalance] = useState(token.balance ?? token.supply);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A notice carries the transaction id separately: the id is a fact the reader
  // needs to look the transfer up, not decoration in a sentence.
  const [notice, setNotice] = useState<{ text: string; txId: string } | null>(null);
  const { session } = useWallet();

  const submit = async (values: FormValues) => {
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      if (!isLikelyPaymentAddress(values.recipient)) {
        throw new Error('That does not look like a Cardano payment address (addr… / addr_test…).');
      }
      const raw = toRawUnits(values.amount, token.decimals);
      if (BigInt(raw) > BigInt(balance)) {
        throw new Error(`Not enough ${token.symbol} — balance is ${formatSupply(balance, token.decimals)}.`);
      }
      const { txId } = await getTokenAdapter().send({
        tokenId: token.id,
        recipient: values.recipient.trim(),
        amount: raw,
      }, {
        walletKey: session?.key,
        address: session?.address,
      });
      const nextBalance = (BigInt(balance) - BigInt(raw)).toString();
      setBalance(nextBalance);
      onSent?.(nextBalance);
      setNotice({ text: `Sent ${values.amount} ${token.symbol}.`, txId });
      form.resetFields(['amount']);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };

  return (
    <Card title={`Send ${token.symbol}`} style={{ maxWidth: 640 }}>
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        {notice && (
          <Alert
            type="success"
            showIcon
            message={notice.text}
            description={
              <Space size={6} wrap>
                <Text type="secondary">Transaction id</Text>
                <Text code copyable={{ text: notice.txId }}>
                  {notice.txId}
                </Text>
              </Space>
            }
          />
        )}
        {error && <Alert type="error" showIcon message={error} />}

        <Space size={40} wrap>
          <Statistic title="Balance" value={formatSupply(balance, token.decimals)} suffix={token.symbol} />
          <Statistic title="Decimals" value={token.decimals} />
          <Statistic title="Supply" value={formatSupply(token.supply, token.decimals)} suffix={token.symbol} />
        </Space>

        <Form<FormValues> form={form} layout="vertical" onFinish={submit} requiredMark="optional">
          <Form.Item
            name="recipient"
            label="Recipient address"
            rules={[{ required: true, message: 'Recipient is required' }]}
            extra="Payment address only — stake addresses cannot receive tokens."
          >
            <Input placeholder="addr_test1…" />
          </Form.Item>

          <Form.Item
            name="amount"
            label={`Amount (${token.symbol})`}
            rules={[{ required: true, message: 'Amount is required' }]}
            extra={`Balance: ${formatUnits(balance, token.decimals)} ${token.symbol}. The network fee is paid by your wallet.`}
          >
            {/* `suffix` instead of the deprecated `addonAfter`: it keeps the Form
                binding on the Input itself and still puts the Max button inside. */}
            <Input
              placeholder="100"
              inputMode="decimal"
              suffix={
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  onClick={() => form.setFieldsValue({ amount: formatUnits(balance, token.decimals) })}
                >
                  Max
                </Button>
              }
            />
          </Form.Item>

          <Space>
            <Button type="primary" htmlType="submit" loading={sending}>
              Send
            </Button>
            <Button onClick={() => router.push('/tokens')}>Back to tokens</Button>
          </Space>
        </Form>

        <Text type="secondary" style={{ fontSize: 12 }}>
          You approve every transaction in your wallet. This screen never sees your keys.
        </Text>
      </Space>
    </Card>
  );
}
