import { NextResponse } from 'next/server';
import { readCampaign, toWire } from '@/lib/chain';
import { getCampaign } from '@/lib/store';

/**
 * GET /api/campaign?address=addr_test…
 *
 * Returns the live campaign state (datum + locked value) for one vault. The
 * provider key stays on the server; the browser only ever sees this JSON.
 */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get('address')?.trim();
  if (!address) {
    return NextResponse.json({ error: 'address is required' }, { status: 400 });
  }

  try {
    const campaign = await readCampaign(address);
    if (campaign === null) {
      return NextResponse.json({ error: 'no campaign at this address' }, { status: 404 });
    }
    // The chain does not know the display name; the directory does.
    const record = await getCampaign(address).catch(() => null);
    return NextResponse.json({
      ...toWire(campaign),
      name: record?.name,
      rewardDecimals: record?.rewardDecimals ?? 0,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
