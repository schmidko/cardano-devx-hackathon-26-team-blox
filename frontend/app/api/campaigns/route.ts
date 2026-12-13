import { NextResponse } from 'next/server';
import { listCampaigns, removeCampaign, storeConfigured } from '@/lib/store';
import { readCampaign, toWire } from '@/lib/chain';

/**
 * GET /api/campaigns
 *
 * The directory: every campaign this deployment knows, with its live state. Each
 * entry is verified against the chain before it is returned — a row whose vault
 * is gone is dropped (and pruned), so the list can only under-report, never
 * invent. The chain remains the authority for everything a claim depends on.
 */
export async function GET(request: Request) {
  if (!storeConfigured()) {
    return NextResponse.json(
      {
        error:
          'No comfort store configured. Set DATABASE_URL (see docker-compose.yml); pool, token and open claims still work without it.',
        campaigns: [],
      },
      { status: 503 },
    );
  }

  try {
    const records = await listCampaigns();
    const environment = new URL(request.url).searchParams.get('environment') ?? undefined;

    const verified = await Promise.all(
      records.map(async (record) => {
        try {
          const campaign = await readCampaign(record.address);
          if (campaign === null) {
            // A brand-new campaign may not be indexed yet. Keep it (and say so)
            // for ten minutes; only then treat the vault as gone and prune.
            const ageMs = Date.now() - Date.parse(record.createdAt);
            if (Number.isFinite(ageMs) && ageMs < 10 * 60_000) {
              return {
                address: record.address,
                name: record.name,
                createdAt: record.createdAt,
                conditionKind: record.condition,
                rewardDecimals: record.rewardDecimals ?? 0,
                pending: true,
              };
            }
            await removeCampaign(record.address).catch(() => undefined);
            return null;
          }
          const wire = toWire(campaign);
          return {
            ...wire,
            address: record.address,
            name: record.name,
            createdAt: record.createdAt,
            conditionKind: record.condition,
            rewardDecimals: record.rewardDecimals ?? 0,
          };
        } catch {
          // A provider hiccup must not turn a campaign into a lie: skip it.
          return null;
        }
      }),
    );

    return NextResponse.json({
      environment: environment ?? undefined,
      campaigns: verified.filter((entry) => entry !== null),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message, campaigns: [] }, { status: 502 });
  }
}
