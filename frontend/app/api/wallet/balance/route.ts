import { NextResponse } from 'next/server';
import { readBalance } from '@/lib/chain';

/**
 * GET /api/wallet/balance?address=addr_test…
 *
 * Aggregates the address's UTxOs into one balance: lovelace plus every native
 * asset. Keeps the provider key on the server and lets the token cards show the
 * real holding instead of the minted supply.
 */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get('address')?.trim();
  if (!address) {
    return NextResponse.json({ error: 'address is required' }, { status: 400 });
  }

  try {
    return NextResponse.json(await readBalance(address));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
