import { NextResponse } from 'next/server';
import { localSignerEnabled, signAndSubmitLocally } from '@/lib/local-signer';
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
      whitelist?: string[];
    };

    if (!body.address || !body.action || !body.payer?.changeAddress) {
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
      whitelist: body.whitelist,
    });

    // Local-only demo: sign with the server's devnet wallet so a browser without
    // a devnet-capable wallet can still click the flow end to end.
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
