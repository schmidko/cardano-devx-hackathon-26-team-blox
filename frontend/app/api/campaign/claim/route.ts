import { NextResponse } from 'next/server';
import { buildClaimTx } from '@/lib/chain';

/**
 * POST /api/campaign/claim
 *
 * Body: { address, action, payer: { changeAddress, utxos }, payoutAddress? }
 *
 * Builds the UNSIGNED claim transaction. The browser wallet signs it and posts
 * the signed CBOR to `/api/campaign/submit`; the provider key never leaves here.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      address?: string;
      action?: { kind: string; claimer?: string; proof?: string[]; index?: number };
      payer?: { changeAddress?: string; utxos?: unknown[] };
      payoutAddress?: string;
      delegation?: { stakeCredential: string; poolId?: string; drep?: string; register?: boolean };
      signers?: string[];
    };

    if (!body.address || !body.action || !body.payer?.changeAddress || !body.payer.utxos) {
      return NextResponse.json(
        { error: 'address, action and payer {changeAddress, utxos} are required' },
        { status: 400 },
      );
    }

    const action =
      body.action.kind === 'claim'
        ? {
            kind: 'claim' as const,
            claimer: body.action.claimer ?? '',
            proof: body.action.proof ?? [],
            index: Number(body.action.index ?? 0),
          }
        : body.action.kind === 'close'
          ? ({ kind: 'close' } as const)
          : ({ kind: 'withdraw' } as const);

    const built = await buildClaimTx({
      address: body.address,
      action,
      payer: { changeAddress: body.payer.changeAddress, utxos: body.payer.utxos },
      payoutAddress: body.payoutAddress ?? body.payer.changeAddress,
      delegation: body.delegation,
      signers: body.signers,
    });

    return NextResponse.json(built);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
