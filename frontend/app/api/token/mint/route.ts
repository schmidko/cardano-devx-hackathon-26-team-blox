import { NextResponse } from 'next/server';
import { localSignerEnabled, signAndSubmitLocally } from '@/lib/local-signer';
import { mintTokenTx } from '@/lib/chain';

/**
 * POST /api/token/mint
 *
 * Body: { name, symbol, decimals, supply, payer: { changeAddress } }.
 * Returns the UNSIGNED mint transaction plus the policy id and unit, so the
 * client can sign, submit and register the token.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      symbol?: string;
      decimals?: number;
      supply?: string;
      payer?: { changeAddress?: string; utxos?: unknown[] };
    };

    if (!body.name || !body.symbol || !body.supply || !body.payer?.changeAddress) {
      return NextResponse.json(
        { error: 'name, symbol, supply and payer {changeAddress} are required' },
        { status: 400 },
      );
    }

    const minted = await mintTokenTx({
      name: body.name,
      symbol: body.symbol,
      decimals: Number(body.decimals ?? 0),
      supply: body.supply,
      payer: { changeAddress: body.payer.changeAddress, utxos: body.payer.utxos },
    });

    // Local-only demo: sign with the server's devnet wallet so a browser without
    // a devnet-capable wallet can still click the flow end to end.
    if (localSignerEnabled() && minted.tx !== undefined) {
      const txHash = await signAndSubmitLocally(minted.tx);
      return NextResponse.json({ ...minted, txHash, locallySigned: true });
    }

    return NextResponse.json(minted);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
