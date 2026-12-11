import { NextResponse } from 'next/server';
import { localSignerEnabled, signAndSubmitLocally } from '@/lib/local-signer';
import { buildTokenSendTx } from '@/lib/chain';

/**
 * POST /api/token/send
 *
 * Body: { unit, recipient, quantity, payer: { changeAddress } }.
 * Returns the UNSIGNED transfer; the wallet signs and posts to /api/campaign/submit.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      unit?: string;
      recipient?: string;
      quantity?: string;
      payer?: { changeAddress?: string; utxos?: unknown[] };
    };

    if (!body.unit || !body.recipient || !body.quantity || !body.payer?.changeAddress) {
      return NextResponse.json(
        { error: 'unit, recipient, quantity and payer {changeAddress} are required' },
        { status: 400 },
      );
    }

    const built = await buildTokenSendTx({
      unit: body.unit,
      recipient: body.recipient,
      quantity: body.quantity,
      payer: { changeAddress: body.payer.changeAddress, utxos: body.payer.utxos },
    });

    if (localSignerEnabled() && built.tx !== undefined) {
      const txHash = await signAndSubmitLocally(built.tx);
      return NextResponse.json({ ...built, txHash, locallySigned: true });
    }

    return NextResponse.json(built);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
