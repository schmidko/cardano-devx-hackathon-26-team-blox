'use client';

import { Alert, Button, Dropdown, Modal, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { formatAda, shorten } from '@/lib/domain';
import { useWallet } from './wallet-context';

const { Text } = Typography;

/** Connect button with a wallet picker; shows the shortened address once connected. */
export function WalletButton() {
  const { wallets, session, connecting, error, balance, connect, disconnect, dismissError } =
    useWallet();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [localSigner, setLocalSigner] = useState<string | null>(null);

  useEffect(() => {
    // The local devnet signer is optional and off by default.
    fetch('/api/wallet/local')
      .then((response) => (response.ok ? response.json() : Promise.resolve({ enabled: false })))
      .then((body: { enabled?: boolean; address?: string | null }) => {
        setLocalSigner(body.enabled === true ? (body.address ?? null) : null);
      })
      .catch(() => setLocalSigner(null));
  }, []);

  if (session) {
    return (
      <Space size={8} align="center">
        {/* Own frame, left of the address: the amount is a different kind of fact
            than the identity, so it reads better separated. */}
        <span className="balance-chip" title="Balance of the connected wallet">
          {balance === null ? '— ADA' : `${formatAda(balance.lovelace)} ADA`}
        </span>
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
          <Button style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {session.name} · {shorten(session.address, 6, 4)}
          </Button>
        </Dropdown>
      </Space>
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
        {localSigner !== null && (
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message="Local devnet wallet"
            description={`No extension can join a private devnet. The server's wallet ${localSigner.slice(0, 12)}… signs for this demo.`}
            action={
              <Button
                size="small"
                type="primary"
                onClick={() => {
                  setPickerOpen(false);
                  void connect('local');
                }}
              >
                Use it
              </Button>
            }
          />
        )}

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
