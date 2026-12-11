import { NextResponse } from 'next/server';
import { buildWhitelist } from '@/lib/chain';
import { loadWhitelist, saveWhitelist } from '@/lib/whitelist-store';

/** 10k leaves is 280 kB on disk and ~14 hashes of proof — far beyond a campaign. */
const MAX_WHITELIST = 10_000;

/**
 * POST /api/campaign/whitelist
 *
 * Body: { addresses: string[] } — one payment address per line in the form.
 * Returns the Merkle root for the datum and the ordered key hashes, which the
 * creator's browser keeps so claimants can build their proof later.
 */
/**
 * GET /api/campaign/whitelist?root=<64 hex>
 *
 * Reads a stored list back. This is the only download path that works on every
 * host: `public/` is baked into the build on platforms like Vercel, while this
 * route reads the file at request time and needs no rebuild or redeploy.
 */
export async function GET(request: Request) {
  const root = new URL(request.url).searchParams.get('root')?.trim();
  if (!root) {
    return NextResponse.json({ error: 'root is required' }, { status: 400 });
  }

  try {
    const stored = await loadWhitelist(root);
    if (stored === null) {
      return NextResponse.json({ error: 'no whitelist stored for this root' }, { status: 404 });
    }
    return NextResponse.json(stored);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { addresses?: unknown };
    if (!Array.isArray(body.addresses)) {
      return NextResponse.json({ error: 'addresses must be an array' }, { status: 400 });
    }
    // The tree is cheap, but an unbounded request is not: cap what one call may
    // store, so a public deployment cannot be filled with junk in a loop.
    if (body.addresses.length > MAX_WHITELIST) {
      return NextResponse.json(
        { error: `at most ${MAX_WHITELIST} addresses per whitelist` },
        { status: 413 },
      );
    }

    const { root, leaves } = buildWhitelist(body.addresses.map(String));
    // Keep the leaves server-side so a claim can build its proof later; the
    // creator does not have to export or distribute anything.
    await saveWhitelist(root, leaves);
    return NextResponse.json({ root, leaves, count: leaves.length });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
