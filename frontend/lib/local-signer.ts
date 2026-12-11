/**
 * Local-only convenience signer.
 *
 * A normal browser wallet cannot join a private Yaci devnet, so a "click the
 * whole flow" demo against `localhost` has no signer. When
 * `LOCAL_SIGNER_MNEMONIC` is set **server-side**, this wallet signs the
 * transactions the routes build and submits them. It is off by default, never
 * reaches the browser, and exists for local demos only — the judged flow uses
 * the visitor's own wallet against preprod.
 */

import { MeshWallet } from '@meshsdk/core';
import { createProvider, loadProviderEnv } from 'cardano-devx-hackathon-26-team-blox-off-chain/node';
import { resolveTxHash } from '@meshsdk/core';

let cached: Promise<{ wallet: MeshWallet; address: string }> | null = null;

export function localSignerEnabled(): boolean {
  return (process.env.LOCAL_SIGNER_MNEMONIC ?? '').trim().length > 0;
}

async function wallet(): Promise<{ wallet: MeshWallet; address: string }> {
  if (cached) return cached;

  cached = (async () => {
    const words = (process.env.LOCAL_SIGNER_MNEMONIC ?? '').trim().split(/\s+/);
    const resolved = loadProviderEnv();
    if (!resolved.ok) throw new Error(`Chain is not configured: ${resolved.missing.join('; ')}`);
    const provider = createProvider(resolved.env.provider);

    const wallet = new MeshWallet({
      networkId: resolved.env.networkId,
      fetcher: provider,
      submitter: provider,
      key: { type: 'mnemonic', words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();

    // On a devnet the faucet can fund the wallet; elsewhere it must already hold funds.
    const withTopup = provider as unknown as { addressTopup?: (address: string, ada: string) => Promise<unknown> };
    if (typeof withTopup.addressTopup === 'function' && resolved.env.provider.kind === 'yaci') {
      const utxos = await provider.fetchAddressUTxOs(address);
      if (utxos.length === 0) {
        await withTopup.addressTopup(address, '10').catch(() => undefined);
        await withTopup.addressTopup(address, '5000').catch(() => undefined);
        for (let i = 0; i < 60; i += 1) {
          if ((await provider.fetchAddressUTxOs(address)).length > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }

    return { wallet, address };
  })();

  return cached;
}

export async function localAddress(): Promise<string> {
  return (await wallet()).address;
}

/** Sign with the local wallet and submit; returns the transaction hash. */
export async function signAndSubmitLocally(tx: string): Promise<string> {
  const { wallet: signer, address } = await wallet();
  const resolved = loadProviderEnv();
  if (!resolved.ok) throw new Error(`Chain is not configured: ${resolved.missing.join('; ')}`);
  const provider = createProvider(resolved.env.provider);

  const signed = await signer.signTx(tx, address !== undefined ? true : true);
  await provider.submitTx(signed);
  return resolveTxHash(signed);
}
