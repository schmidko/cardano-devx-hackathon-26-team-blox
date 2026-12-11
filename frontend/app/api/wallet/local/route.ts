import { NextResponse } from 'next/server';
import { localAddress, localSignerEnabled } from '@/lib/local-signer';

/**
 * GET /api/wallet/local
 *
 * Tells the UI whether a local devnet signer exists, and its address. Null when
 * the feature is off (the default, and the only state on preprod).
 */
export async function GET() {
  if (!localSignerEnabled()) return NextResponse.json({ enabled: false, address: null });

  try {
    return NextResponse.json({ enabled: true, address: await localAddress() });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ enabled: true, address: null, error: message }, { status: 503 });
  }
}
