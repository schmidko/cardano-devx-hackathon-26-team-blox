'use client';

import { Alert, Button, Dropdown, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { shorten } from '@/lib/domain';
import { useWallet } from './wallet-context';

const { Text } = Typography;

/** Connect button with a wallet picker; shows the shortened address once connected. */
export function WalletButton() {
  const { wallets, session, connecting, error, connect, disconnect, dismissError } = useWallet();
  const [pickerOpen, setPickerOpen] = useState(false);

  if (session) {
    return (
      <Dropdown
        menu={{
          items: [
            { key: 'address', label: <Text code>{shorten(session.address, 10, 8)}</Text>, disabled: true },
            { type: 'divider' },
            { key: 'disconnect', label: 'Disconnect', onClick: disconnect },
          ],
        }}
        trigger={['click']}
      >
        <Button>{session.name} · {shorten(session.address, 6, 4)}</Button>
      </Dropdown>
    );
  }

  return (
    <>
      <Button
        type="primary"
        className="btn-accent"
        onClick={() => setPickerOpen(true)}
        loading={connecting}
      >
        Connect wallet
      </Button>

      <Modal
        title="Choose a wallet"
        open={pickerOpen}
        onCancel={() => setPickerOpen(false)}
        footer={null}
      >
        {wallets.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="No CIP-30 wallet detected"
            description="Install a Cardano wallet such as Eternl, Lace or Nami, then reload this page. The demo campaigns remain fully clickable without one."
          />
        ) : (
          <Space direction="vertical" style={{ width: '100%' }}>
            {wallets.map((wallet) => (
              <Button
                key={wallet.key}
                block
                onClick={() => {
                  setPickerOpen(false);
                  void connect(wallet.key);
                }}
              >
                {wallet.name}
              </Button>
            ))}
          </Space>
        )}

        {error && (
          <Alert
            style={{ marginTop: 16 }}
            type="error"
            showIcon
            closable
            onClose={dismissError}
            message="Connection failed"
            description={error}
          />
        )}
      </Modal>
    </>
  );
}
