'use client';

/**
 * Who pays and signs a transaction: the connected browser wallet, or — in the
 * local devnet demo — the server's own wallet, which signs inside the route.
 * Shared by the campaign and token adapters so both behave the same.
 */

import { enableWallet } from './wallet';

export interface Payer {
  changeAddress: string;
  local: boolean;
  wallet?: Awaited<ReturnType<typeof enableWallet>>;
}

export async function resolvePayer(
  walletKey: string | undefined,
  address?: string,
): Promise<Payer> {
  if (walletKey === 'local') {
    if (address === undefined) throw new Error('Local signer needs the devnet address.');
    return { changeAddress: address, local: true };
  }
  if (walletKey === undefined) throw new Error('Connect a wallet first.');
  const wallet = await enableWallet(walletKey);
  return { changeAddress: await wallet.getChangeAddress(), local: false, wallet };
}

export type BuildResult = {
  tx?: string;
  txHash?: string;
  locallySigned?: boolean;
  error?: string;
};

/**
 * Finish a build: the local signer already submitted (the route says so), a
 * browser wallet signs the returned CBOR and posts it to the submit route.
 */
export async function complete(payer: Payer, ok: boolean, body: BuildResult): Promise<string> {
  if (!ok) throw new Error(body.error ?? 'The transaction could not be built.');

  if (body.locallySigned === true && body.txHash !== undefined) return body.txHash;
  if (payer.local) throw new Error('The local signer did not sign the transaction.');
  if (body.tx === undefined) throw new Error('The server returned no transaction.');
  if (payer.wallet === undefined) throw new Error('Connect a wallet first.');

  const signed = await payer.wallet.signTx(body.tx, true);
  const submitResponse = await fetch('/api/campaign/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx: signed }),
  });
  const submitted = (await submitResponse.json()) as { txHash?: string; error?: string };
  if (!submitResponse.ok || submitted.txHash === undefined) {
    throw new Error(submitted.error ?? 'The transaction was rejected.');
  }
  return submitted.txHash;
}

export async function completeResponse(payer: Payer, response: Response): Promise<string> {
  return complete(payer, response.ok, (await response.json()) as BuildResult);
}
