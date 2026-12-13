#!/usr/bin/env node
/**
 * Seed a running chain-mode app with tokens and campaigns, so a reviewer who
 * starts the local devnet sees a populated app instead of "No campaigns yet".
 *
 * It talks to the app's own API — the server builds and (on a devnet, with the
 * local signer) signs and submits the transactions. Nothing here knows about
 * Mesh or the blueprint, so it cannot drift from the real flow.
 *
 *   just -f devnet/Justfile dev                 # devnet up, .env points at it
 *   just -f off-chain/Justfile settings-init    # settings deployment
 *   just -f frontend/Justfile dev-chain         # app in chain mode
 *   just -f frontend/Justfile seed              # this script
 */
const APP = (process.env.APP_URL ?? 'http://127.0.0.1:6222').replace(/\/$/, '');
const DAY = 86_400_000;

const fail = (message, hint) => {
  console.error(`\n✗ ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The devnet indexer needs a moment to show a submitted transaction. Back-to-back
 * transactions otherwise reuse an input that is already spent, which the node
 * rejects with "All inputs are spent". Retry instead of ordering the caller around.
 */
const retrying = async (operation, tries = 5) => {
  let last;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      return await operation();
    } catch (cause) {
      last = cause;
      const transient = /inputs are spent|already been included|BadInputs/i.test(cause.message ?? '');
      if (!transient || attempt === tries) throw cause;
      await sleep(4_000);
    }
  }
  throw last;
};

const api = async (path, body) => {
  const response = await fetch(`${APP}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error ?? `${response.status} ${response.statusText}`);
    error.status = response.status;
    throw error;
  }
  return payload;
};

// ---------------------------------------------------------------- preflight --

let signer;
try {
  signer = await api('/api/wallet/local');
} catch {
  fail(
    `The app does not answer at ${APP}.`,
    'Start it with `just -f frontend/Justfile dev-chain` (chain mode).',
  );
}

if (signer.enabled !== true || !signer.address) {
  fail(
    'No local signer: this app cannot sign for you on a private devnet.',
    'Put LOCAL_SIGNER_MNEMONIC=<any 24 words> in frontend/.env.local and restart dev-chain. ' +
      'The devnet faucet funds it automatically.',
  );
}

const address = signer.address;
console.log(`Seeding through ${APP}`);
console.log(`Signer    ${address}`);
console.log('');

const now = Date.now();
const window = { startsAt: new Date(now - 3_600_000).toISOString(), endsAt: new Date(now + 7 * DAY).toISOString() };

const existing = await api('/api/campaigns').then((body) => body.campaigns ?? []).catch(() => []);
const known = new Set(existing.map((campaign) => campaign.name));
const created = [];

// ------------------------------------------------------------------- tokens --

const tokens = [];
for (const token of [
  { name: 'Reward token', symbol: 'RWD', decimals: 6, supply: '1000000' },
  { name: 'Test token', symbol: 'TKN', decimals: 6, supply: '1000000' },
]) {
  try {
    const minted = await retrying(() => api('/api/token/mint', {
      ...token,
      supply: String(BigInt(token.supply) * 10n ** BigInt(token.decimals)),
      payer: { changeAddress: address },
    }));
    tokens.push({ ...token, ...minted });
    await sleep(4_000);
    console.log(`✓ token  ${token.symbol.padEnd(4)} ${token.supply} minted  ${minted.unit.slice(0, 16)}…`);
  } catch (cause) {
    console.log(`✗ token  ${token.symbol}: ${cause.message}`);
  }
}

const reward = tokens[0];
const holding = tokens[1];

// ---------------------------------------------------------------- campaigns --

const plans = [
  {
    name: 'Open airdrop',
    condition: { kind: 'open' },
    perClaim: '2000000',
    maxClaims: 5,
    minHolderAda: '5000000',
  },
  {
    name: 'No-floor giveaway',
    condition: { kind: 'open' },
    perClaim: '1000000',
    maxClaims: 10,
    minHolderAda: '0',
  },
  {
    name: 'Whitelist drop',
    condition: { kind: 'allowlist' },
    perClaim: '2000000',
    maxClaims: 3,
    minHolderAda: '5000000',
    whitelist: true,
  },
  reward && {
    name: `Reward drop (${reward.symbol})`,
    condition: { kind: 'open' },
    perClaim: String(100n * 10n ** BigInt(reward.decimals)),
    maxClaims: 5,
    minHolderAda: '5000000',
    token: reward,
  },
  holding && {
    name: `Hold ${holding.symbol} to claim`,
    condition: { kind: 'token', policy: holding.policyId, name: holding.assetName, minAmount: String(1n) },
    perClaim: '1000000',
    maxClaims: 5,
    minHolderAda: '5000000',
  },
].filter(Boolean);

for (const plan of plans) {
  if (known.has(plan.name)) {
    console.log(`• skip   ${plan.name} (already there)`);
    continue;
  }
  try {
    let condition = plan.condition;
    if (plan.whitelist) {
      const tree = await api('/api/campaign/whitelist', { addresses: [address] });
      condition = { kind: 'allowlist', root: tree.root };
    }
    const body = {
      name: plan.name,
      perClaim: plan.perClaim,
      maxClaims: plan.maxClaims,
      minHolderAda: plan.minHolderAda,
      ...window,
      condition,
      reward: plan.token
        ? {
            kind: 'token',
            policy: plan.token.policyId,
            name: plan.token.assetName,
            decimals: plan.token.decimals,
          }
        : { kind: 'lovelace' },
      payer: { changeAddress: address },
    };
    const campaign = await retrying(() => api('/api/campaign/create', body));
    await sleep(4_000);
    created.push({ name: plan.name, address: campaign.address, txHash: campaign.txHash });
    console.log(`✓ campaign ${plan.name.padEnd(22)} ${campaign.address}`);
  } catch (cause) {
    const hint = /settings/i.test(cause.message)
      ? '\n  Deploy the Settings contract first: just -f off-chain/Justfile settings-init'
      : '';
    console.log(`✗ campaign ${plan.name}: ${cause.message}${hint}`);
  }
}

// ------------------------------------------------------------------ summary --

console.log('');
if (created.length === 0) {
  console.log('Nothing new was created.');
} else {
  console.log('Claim pages (open them in the browser):');
  for (const campaign of created) console.log(`  ${APP}/claim/${campaign.address}  ${campaign.name}`);
}
console.log('');
console.log('The app signs these transactions with the local signer — the same path a');
console.log('browser wallet takes on preprod, just without a wallet prompt.');
