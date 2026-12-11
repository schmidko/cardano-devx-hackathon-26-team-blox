import { NextResponse } from 'next/server';
import { chainInfo } from '@/lib/chain';

/**
 * GET /api/environment
 *
 * Names the chain the server actually talks to (`devnet` when a local indexer is
 * configured, otherwise the public network) so the header badge cannot claim
 * something the transactions do not do.
 */
export async function GET() {
  try {
    return NextResponse.json(chainInfo());
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
