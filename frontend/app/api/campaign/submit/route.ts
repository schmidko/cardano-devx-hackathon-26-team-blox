import { NextResponse } from 'next/server';
import { submitSignedTx } from '@/lib/chain';

/**
 * POST /api/campaign/submit
 *
 * Body: { tx: <signed CBOR hex> } — submits through the same provider the read
 * routes use. The browser never holds the provider key.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { tx?: string };
    if (!body.tx || !/^[0-9a-fA-F]+$/.test(body.tx)) {
      return NextResponse.json({ error: 'tx (hex CBOR) is required' }, { status: 400 });
    }

    const txHash = await submitSignedTx(body.tx);
    return NextResponse.json({ txHash });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
