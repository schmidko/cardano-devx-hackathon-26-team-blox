'use client';

import { CheckOutlined, CopyOutlined } from '@ant-design/icons';
import { Button, Space, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { shorten } from '@/lib/domain';

const { Text } = Typography;

/**
 * A transaction id with its copy button on the same line.
 *
 * The hash is long and unbroken, so `Text copyable` pushed its icon onto a second
 * line. Here the id is shortened, the full value lives in the tooltip, and the
 * copy button is a sibling instead of a wrapper.
 */
export function TxId({ txId }: { txId: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(txId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the tooltip still shows the full id.
      setCopied(false);
    }
  };

  return (
    <Space size={6} align="center" wrap={false}>
      <Text type="secondary">Transaction ID:</Text>
      <Tooltip title={txId}>
        <Text code style={{ whiteSpace: 'nowrap' }}>
          {shorten(txId, 10, 8)}
        </Text>
      </Tooltip>
      <Tooltip title={copied ? 'Copied' : 'Copy transaction ID'}>
        <Button
          size="small"
          type="text"
          aria-label="Copy transaction ID"
          icon={copied ? <CheckOutlined /> : <CopyOutlined />}
          onClick={() => void copy()}
        />
      </Tooltip>
    </Space>
  );
}
