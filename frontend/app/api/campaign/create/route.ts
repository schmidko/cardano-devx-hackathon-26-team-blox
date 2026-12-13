import { NextResponse } from 'next/server';
import { localSignerEnabled, signAndSubmitLocally } from '@/lib/local-signer';
import { createCampaignTx } from '@/lib/chain';

/**
 * POST /api/campaign/create
 *
 * Body: { perClaim, maxClaims, startsAt, endsAt, condition, payer }.
 * Returns the UNSIGNED create transaction (mint + deposit) plus the address the
 * campaign will live at, so the client can register and link to it.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      perClaim?: string;
      maxClaims?: number;
      startsAt?: string;
      endsAt?: string;
      condition?: {
        kind: string;
        poolId?: string;
        drepId?: string;
        root?: string;
        policy?: string;
        name?: string;
        minAmount?: string;
      };
      reward?: { kind: string; policy?: string; name?: string; decimals?: number };
      minHolderAda?: string;
      payer?: { changeAddress?: string; utxos?: unknown[] };
    };

    if (
      !body.name ||
      !body.perClaim ||
      !body.maxClaims ||
      !body.startsAt ||
      !body.endsAt ||
      !body.condition ||
      !body.payer?.changeAddress
    ) {
      return NextResponse.json(
        { error: 'name, perClaim, maxClaims, startsAt, endsAt, condition and payer are required' },
        { status: 400 },
      );
    }

    const condition =
      body.condition.kind === 'pool' && body.condition.poolId
        ? { kind: 'pool' as const, poolId: body.condition.poolId }
        : body.condition.kind === 'drep' && body.condition.drepId
          ? { kind: 'drep' as const, drepId: body.condition.drepId }
          : body.condition.kind === 'token' && body.condition.policy && body.condition.name
            ? {
                kind: 'token' as const,
                policy: body.condition.policy,
                name: body.condition.name,
                minAmount: body.condition.minAmount ?? '0',
              }
            : body.condition.kind === 'open'
              ? { kind: 'open' as const }
              : { kind: 'allowlist' as const, root: body.condition.root };

    const reward =
      body.reward?.kind === 'token' && body.reward.policy && body.reward.name
        ? { kind: 'token' as const, policy: body.reward.policy, name: body.reward.name }
        : { kind: 'lovelace' as const };

    const created = await createCampaignTx({
      name: body.name,
      reward,
      perClaim: body.perClaim,
      maxClaims: Number(body.maxClaims),
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      condition,
      rewardDecimals: body.reward?.decimals ?? 0,
      minHolderAda: body.minHolderAda,
      payer: { changeAddress: body.payer.changeAddress, utxos: body.payer.utxos },
    });

    // Local-only demo: sign with the server's devnet wallet so a browser without
    // a devnet-capable wallet can still click the flow end to end.
    if (localSignerEnabled() && created.tx !== undefined) {
      const txHash = await signAndSubmitLocally(created.tx);
      return NextResponse.json({ ...created, txHash, locallySigned: true });
    }

    return NextResponse.json(created);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
