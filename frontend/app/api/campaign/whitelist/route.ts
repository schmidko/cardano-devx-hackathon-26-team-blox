import { NextResponse } from 'next/server';
import { buildWhitelist } from '@/lib/chain';

/**
 * POST /api/campaign/whitelist
 *
 * Body: { addresses: string[] } — one payment address per line in the form.
 * Returns the Merkle root for the datum and the ordered key hashes, which the
 * creator's browser keeps so claimants can build their proof later.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { addresses?: unknown };
    if (!Array.isArray(body.addresses)) {
      return NextResponse.json({ error: 'addresses must be an array' }, { status: 400 });
    }

    const { root, leaves } = buildWhitelist(body.addresses.map(String));
    return NextResponse.json({ root, leaves, count: leaves.length });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
