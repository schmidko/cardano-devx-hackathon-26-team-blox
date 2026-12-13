/**
 * Server-side chain access for the campaign routes.
 *
 * Runs only in Node (route handlers): it resolves the connection through the
 * project's single `.env` seam and never exposes the provider key to the
 * browser. The decoder comes from the off-chain package, so the UI and the
 * validators agree on the datum shape by construction.
 */

import {
  resolveNetwork,
  createProvider,
  loadDeployment,
  loadProviderEnv,
  type ProviderConfig,
} from 'cardano-devx-hackathon-26-team-blox-off-chain/node';
import {
  CampaignContract,
  decodeCampaignDatum,
  merkleProof,
  merkleRoot,
  settingsRefFor,
  type CampaignDatum,
} from 'cardano-devx-hackathon-26-team-blox-off-chain';
import {
  TxBuilder,
  deserializeDatum,
  guard as guardIntent,
  mint,
  output,
  validity,
  resolveNativeScriptHash,
  resolveNativeScriptHex,
  resolvePaymentKeyHash,
  resolveTxHash,
  serializeRewardAddress,
  type UTxO,
} from '@meshsdk/core';

/** A native-script policy needs the payer's signature; state it explicitly so the
 * evaluator sees the witness and the script is satisfied. */
function guard0(address: string) {
  return guardIntent.pubKey({ address });
}

import { loadWhitelist, saveWhitelist, upsertCampaign } from './store';

/**
 * Whether the stake credential exists on chain. `null` means "could not tell" —
 * the builder then keeps the plain delegation certificate and the ledger answers.
 */
async function isStakeRegistered(
  fetcher: ReturnType<typeof createProvider>,
  stakeKeyHash: string,
  networkId: 0 | 1,
): Promise<boolean | null> {
  try {
    const stakeAddress = serializeRewardAddress(stakeKeyHash, false, networkId);
    // Blockfrost answers for every stake address it has seen, with a `registered`
    // flag — the existence of the account says nothing about registration.
    const account = (await fetcher.get(`accounts/${stakeAddress}`)) as
      | { registered?: boolean }
      | null;
    if (account === null || account === undefined) return false;
    return account.registered === true;
  } catch (cause) {
    const status = (cause as { response?: { status?: number } }).response?.status;
    if (status === 404) return false;
    return null;
  }
}

/** Lovelace the vault keeps for its identity NFT when the reward is withdrawn. */
const VAULT_RESERVE = 2_000_000n;

/**
 * Extra lovelace a token campaign must lock. The vault always keeps its NFT plus
 * whatever reward is left, and a token-bearing output has a higher min-UTxO than
 * the bare 2 ADA reserve — without this headroom the continuation output is
 * rejected before the script even runs.
 */
const TOKEN_VAULT_HEADROOM = 3_000_000n;

/**
 * What the API route sends to the browser: the same campaign, with every bigint
 * as a decimal string so `JSON.stringify` can carry it.
 */
export interface WireCampaign {
  address: string;
  /** Display decimals of the reward token, from the directory row. */
  rewardDecimals?: number;
  unit: string;
  lovelace: string;
  /** Every non-lovelace asset in the vault, i.e. the remaining reward. */
  assets: Array<{ unit: string; quantity: string }>;
  datum: {
    creator: { kind: 'key' | 'script'; hash: string };
    reward: { kind: 'lovelace' } | { kind: 'token'; policy: string; name: string };
    perClaim: string;
    maxClaims: number;
    claimed: string[];
    startsAt: string;
    endsAt: string;
    closed: boolean;
    minHolderAda: string;
    condition:
      | { kind: 'pool'; poolId: string }
      | { kind: 'drep'; drep: { kind: 'key' | 'script'; hash: string } }
      | { kind: 'token'; policy: string; name: string; minAmount: string }
      | { kind: 'allowlist' }
      | { kind: 'open' };
    root: string;
  };
}

export function toWire(campaign: ChainCampaign): WireCampaign {
  const { datum } = campaign;
  return {
    address: campaign.address,
    unit: campaign.unit,
    lovelace: campaign.lovelace,
    assets: campaign.assets,
    datum: {
      creator: datum.creator,
      reward: datum.reward,
      perClaim: datum.perClaim.toString(),
      maxClaims: datum.maxClaims,
      claimed: datum.claimed,
      startsAt: datum.startsAt.toString(),
      endsAt: datum.endsAt.toString(),
      closed: datum.closed,
      minHolderAda: datum.minHolderAda.toString(),
      condition:
        datum.condition.kind === 'token'
          ? { ...datum.condition, minAmount: datum.condition.minAmount.toString() }
          : datum.condition,
      root: datum.root,
    },
  };
}

export interface ChainCampaign {
  address: string;
  /** The vault UTxO itself (needed to spend it). Not part of the wire shape. */
  utxo: UTxO;
  /** Non-lovelace assets in the vault (the remaining reward). */
  assets: Array<{ unit: string; quantity: string }>;
  datum: CampaignDatum;
  /** Lovelace currently locked in the vault. */
  lovelace: string;
  /** `policyId + assetName` of the identity NFT. */
  unit: string;
  datumHash?: string;
}

let cached: { config: ProviderConfig; provider: ReturnType<typeof createProvider> } | null = null;

function provider() {
  if (cached) return cached;
  const resolved = loadProviderEnv();
  if (!resolved.ok) {
    throw new Error(
      `Chain is not configured: ${resolved.missing.join('; ')}. ` +
        'Set DEMETER_API_KEY or BLOCKFROST_URL in .env, or start a local devnet.',
    );
  }
  cached = { config: resolved.env.provider, provider: createProvider(resolved.env.provider) };
  return cached;
}

/**
 * Which chain the server is talking to, for the UI badge. Derived from the same
 * resolution the transactions use, so the label cannot drift from reality: a
 * local indexer means the devnet, otherwise the configured public network.
 */
export function chainInfo(): {
  label: 'devnet' | 'preview' | 'preprod' | 'mainnet';
  kind: 'local' | 'remote';
  url: string;
  networkId: number;
} {
  const { config } = provider();
  const resolved = loadProviderEnv();
  if (!resolved.ok) throw new Error(`Chain is not configured: ${resolved.missing.join('; ')}`);

  const local = config.kind === 'yaci';
  return {
    label: local ? 'devnet' : (resolved.env.network as 'preview' | 'preprod' | 'mainnet'),
    kind: local ? 'local' : 'remote',
    url: config.url,
    networkId: resolved.env.networkId,
  };
}

/**
 * Read a campaign vault by its address: the UTxO carrying the identity NFT and
 * an inline datum. Returns null when nothing is locked there.
 */
export async function readCampaign(address: string): Promise<ChainCampaign | null> {
  const { provider: fetcher } = provider();
  const utxos = await fetcher.fetchAddressUTxOs(address);

  for (const utxo of utxos) {
    // A token-reward vault holds the reward token next to its identity NFT, and
    // the amount list is not ordered by kind: pick the NFT by its shape (asset
    // name `campaign`, quantity 1), never "the first non-lovelace asset" — that
    // would feed the reward token's policy into the script derivation.
    const nonLovelace = utxo.output.amount.filter((asset) => asset.unit !== 'lovelace');
    const nft =
      nonLovelace.find((asset) => asset.unit.endsWith('63616d706169676e') && asset.quantity === '1') ??
      nonLovelace[0];
    const lovelace = utxo.output.amount.find((asset) => asset.unit === 'lovelace');
    if (nft === undefined || lovelace === undefined) continue;
    if (utxo.output.plutusData === undefined) continue;

    const datum = decodeCampaignDatum(deserializeDatum(utxo.output.plutusData));
    return {
      address,
      utxo,
      assets: utxo.output.amount
        .filter((asset) => asset.unit !== 'lovelace')
        .map((asset) => ({ unit: asset.unit, quantity: asset.quantity })),
      datum,
      lovelace: lovelace.quantity,
      unit: nft.unit,
      datumHash: utxo.output.dataHash,
    };
  }

  return null;
}

// --------------------------------------------------------------- writing ------

export interface ClaimBuildInput {
  address: string;
  action:
    | { kind: 'claim'; claimer: string; proof: string[]; index: number }
    | { kind: 'close' }
    | { kind: 'withdraw' };
  /** The browser wallet's change address; the server reads fresh UTxOs for it. */
  payer: { changeAddress: string; utxos?: unknown[] };
  /** Where the reward goes; must be the wallet's own address for a claim. */
  payoutAddress: string;
  /** Delegation proof for pool/DRep campaigns (see the builder's type). */
  delegation?: { stakeCredential: string; poolId?: string; drep?: string; register?: boolean };
  /** Key hashes that must sign (payment key, plus stake key for delegation). */
  signers?: string[];
  /**
   * The whitelist's key hashes in tree order. When present, the server derives
   * `index` and `proof` for the claimer — the browser never re-implements the
   * tree, and a claimant cannot get the path wrong.
   */
  whitelist?: string[];
  vaultReserve?: bigint;
}

/**
 * Build the unsigned claim transaction. The browser signs it with the wallet's
 * keys and posts it back to `/api/campaign/submit`; this server never sees a key.
 */
export async function buildClaimTx(input: ClaimBuildInput): Promise<{ tx: string; txHash: string }> {
  const campaign = await readCampaign(input.address);
  if (campaign === null) throw new Error('no campaign at this address');

  const deployment = loadSettingsDeployment();
  const { provider: fetcher } = provider();
  const env = loadProviderEnv();
  if (!env.ok) throw new Error(`Chain is not configured: ${env.missing.join('; ')}`);

  const network = await resolveNetwork(
    {
      network: env.env.network,
      networkId: env.env.networkId,
      provider: env.env.provider,
      mnemonic: [],
    },
    fetcher,
  );

  // A wallet's UTxO cache goes stale as soon as another client submits, so the
  // server reads them fresh unless the caller supplied a snapshot.
  const utxos = input.payer.utxos ?? (await fetcher.fetchAddressUTxOs(input.payer.changeAddress));

  const contract = new CampaignContract({
    provider: fetcher,
    network,
    wallet: { changeAddress: input.payer.changeAddress, utxos: utxos as never },
    settings: settingsRefFor(deployment, env.env.networkId),
  });

  // A whitelist claim proves membership with a sibling path; the server builds it
  // from the list the creator published, so the claimer only supplies their key.
  let action = input.action;
  if (campaign.datum.condition.kind === 'allowlist') {
    if (action.kind !== 'claim') {
      throw new Error('Only a claim proves whitelist membership.');
    }

    // The list lives with the deployment, keyed by the root the campaign carries.
    // The browser sends nothing; the creator only had to paste the addresses.
    const stored = await loadWhitelist(campaign.datum.root);
    if (stored === null) {
      throw new Error(
        'The whitelist for this campaign is not on this deployment. Recreate the campaign here, or pass the list explicitly.',
      );
    }
    const membership = whitelistProof(stored.leaves, action.claimer);
    if (membership === null) {
      throw new Error('This wallet is not on the whitelist of this campaign.');
    }
    action = { ...action, proof: membership.proof, index: membership.index };
  }

  // A token-holding campaign checks `txInfoInputs`: the transaction has to spend
  // a UTxO of the claimant that carries enough of the token, so pull those in
  // explicitly instead of hoping the fee selection picks them.
  let extraInputs: unknown[] = [];
  if (campaign.datum.condition.kind === 'token' && action.kind === 'claim') {
    const required = campaign.datum.condition;
    const unit = `${required.policy}${required.name}`;
    const holding = (utxos as Array<{ output: { amount: Array<{ unit: string; quantity: string }> } }>).filter(
      (utxo) => {
        const asset = utxo.output.amount.find((candidate) => candidate.unit === unit);
        return asset !== undefined && BigInt(asset.quantity) >= required.minAmount;
      },
    );
    if (holding.length === 0) {
      throw new Error('This wallet does not hold the token this campaign requires.');
    }
    extraInputs = holding;
  }

  // Refuse the cases the validator would reject anyway, but with a sentence a
  // claimant can act on instead of "script evaluation failed".
  if (action.kind === 'claim') {
    const now = Date.now();
    const claimed = campaign.datum.claimed.map((key) => key.toLowerCase());
    if (campaign.datum.closed) throw new Error('This campaign is closed.');
    if (now < Number(campaign.datum.startsAt)) throw new Error('This campaign has not started yet.');
    if (now >= Number(campaign.datum.endsAt)) throw new Error('This campaign has ended.');
    if (claimed.length >= campaign.datum.maxClaims) {
      throw new Error('All claims of this campaign are paid out.');
    }
    if (claimed.includes(action.claimer.toLowerCase())) {
      throw new Error('This wallet already claimed this campaign.');
    }
  }

  // A delegation certificate needs a registered stake credential. A fresh wallet
  // has none, so the registration is folded into the same certificate when the
  // account does not exist yet.
  let delegation = input.delegation;
  if (delegation !== undefined) {
    const registered = await isStakeRegistered(fetcher, delegation.stakeCredential, env.env.networkId);
    if (registered === false) delegation = { ...delegation, register: true };
  }

  let built;
  try {
    built = await contract.claimCampaign({
      utxo: campaign.utxo,
      datum: campaign.datum,
      policyId: campaign.unit.slice(0, 56),
      action,
      payoutAddress: input.payoutAddress,
      delegation,
      signers: input.signers,
      extraInputs: extraInputs as never[],
      vaultReserve: input.vaultReserve,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    // Everything else is our own bug and should stay verbatim.
    if (/script evaluation failed|Error evaluated/i.test(message)) {
      throw new Error(
        'The campaign rejected this claim. The requirement is not met, or this wallet already claimed.',
      );
    }
    throw cause;
  }

  return { tx: built.tx, txHash: built.txHash };
}

/**
 * Turn pasted addresses into a Merkle tree over their payment key hashes and
 * return the root plus the ordered leaf list. The leaves stay off-chain: the
 * campaign only stores the root, and a claim sends its own sibling path.
 */
export function buildWhitelist(addresses: string[]): { root: string; leaves: string[] } {
  const leaves: string[] = [];
  const invalid: string[] = [];

  for (const address of addresses) {
    const trimmed = address.trim();
    // Blank lines and `#` comments are part of the pasted format; the route must
    // tolerate them too, not only the textarea parser.
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    try {
      const keyHash = resolvePaymentKeyHash(trimmed);
      if (!leaves.includes(keyHash)) leaves.push(keyHash);
    } catch {
      invalid.push(trimmed);
    }
  }

  if (invalid.length > 0) {
    throw new Error(`Not a payment address: ${invalid.slice(0, 3).join(', ')}`);
  }
  if (leaves.length === 0) {
    throw new Error('The whitelist needs at least one address.');
  }

  return { root: merkleRoot(leaves), leaves };
}

/** The sibling path for a claimer, or null when the key is not on the list. */
export function whitelistProof(
  leaves: string[],
  claimer: string,
): { index: number; proof: string[] } | null {
  const index = leaves.indexOf(claimer);
  if (index === -1) return null;
  return { index, proof: merkleProof(leaves, index) };
}

export interface CreateCampaignInput {
  /** Display name; the chain knows nothing about it. */
  name: string;
  /** What one claim pays: lovelace or exactly one native token. */
  reward: {
    kind: 'lovelace' } | { kind: 'token'; policy: string; name: string; decimals?: number };
  perClaim: string;
  maxClaims: number;
  /** Display decimals of the reward token, remembered for the directory. */
  rewardDecimals?: number;
  startsAt: string;
  endsAt: string;
  /** Condition, with `poolId`/`drep` in hex as the validator stores them. */
  condition:
    | { kind: 'pool'; poolId: string }
    | { kind: 'drep'; drepId: string }
    | { kind: 'token'; policy: string; name: string; minAmount: string }
    | { kind: 'allowlist'; root?: string }
    | { kind: 'open' };
  /** Spam floor for the claiming wallet, in lovelace (default 5 ADA). */
  minHolderAda?: string;
  /** Who pays and gets the change; also the campaign's creator. */
  payer: { changeAddress: string; utxos?: unknown[] };
  vaultReserve?: bigint;
}

export interface CreatedCampaign {
  tx: string;
  txHash: string;
  address: string;
  policyId: string;
  lovelace: string;
}

/**
 * Build the unsigned create transaction: mint the identity NFT, lock the reward
 * and write the initial datum. The browser signs and posts to `/submit`.
 */
export async function createCampaignTx(input: CreateCampaignInput): Promise<CreatedCampaign> {
  const deployment = loadSettingsDeployment();
  const { provider: fetcher } = provider();
  const env = loadProviderEnv();
  if (!env.ok) throw new Error(`Chain is not configured: ${env.missing.join('; ')}`);

  const network = await resolveNetwork(
    {
      network: env.env.network,
      networkId: env.env.networkId,
      provider: env.env.provider,
      mnemonic: [],
    },
    fetcher,
  );

  // The creator is the payer's payment key; an allowlist campaign without a
  // published root defaults to exactly that key, so it is claimable at once.
  const paymentKey = resolvePaymentKeyHash(input.payer.changeAddress);
  const reserve = input.vaultReserve ?? VAULT_RESERVE;
  const perClaim = BigInt(input.perClaim);

  const reward =
    input.reward.kind === 'lovelace'
      ? { kind: 'lovelace' as const }
      : { kind: 'token' as const, policy: input.reward.policy, name: input.reward.name };

  const condition =
    input.condition.kind === 'pool'
      ? { kind: 'pool' as const, poolId: input.condition.poolId }
      : input.condition.kind === 'drep'
        ? { kind: 'drep' as const, drep: { kind: 'key' as const, hash: input.condition.drepId } }
        : input.condition.kind === 'token'
          ? {
              kind: 'token' as const,
              policy: input.condition.policy,
              name: input.condition.name,
              minAmount: BigInt(input.condition.minAmount),
            }
          : input.condition.kind === 'open'
            ? { kind: 'open' as const }
            : { kind: 'allowlist' as const };

  const root =
    input.condition.kind === 'allowlist'
      ? (input.condition.root?.trim() || merkleRoot([paymentKey]))
      : '';

  const utxos = input.payer.utxos ?? (await fetcher.fetchAddressUTxOs(input.payer.changeAddress));

  const contract = new CampaignContract({
    provider: fetcher,
    network,
    wallet: {
      changeAddress: input.payer.changeAddress,
      utxos: utxos as never,
    },
    settings: settingsRefFor(deployment, env.env.networkId),
  });

  const minHolderAda = BigInt(input.minHolderAda ?? '5000000');
  if (minHolderAda < 0n) throw new Error('The minimum ADA must not be negative.');

  const datum = {
    creator: { kind: 'key' as const, hash: paymentKey },
    reward,
    perClaim,
    maxClaims: input.maxClaims,
    claimed: [],
    startsAt: BigInt(Date.parse(input.startsAt)),
    endsAt: BigInt(Date.parse(input.endsAt)),
    closed: false,
    condition,
    root,
    minHolderAda,
  };

  // A lovelace campaign funds its own claims; a token campaign funds them with
  // the token and only needs lovelace for the NFT's min-UTxO plus the reserve.
  const total = perClaim * BigInt(input.maxClaims);
  const lovelace =
    reward.kind === 'lovelace' ? total + reserve : reserve + TOKEN_VAULT_HEADROOM;
  const assets =
    reward.kind === 'token' ? { [`${reward.policy}${reward.name}`]: total } : undefined;
  const created = await contract.createCampaign({ datum, lovelace, assets, vaultReserve: reserve });

  // The directory entry is written before the client signs: if the transaction
  // never lands, `/api/campaigns` drops the row because the vault is missing.
  await upsertCampaign({
    address: created.scripts.address,
    name: input.name.trim(),
    condition: input.condition.kind,
    rewardUnit:
      reward.kind === 'lovelace' ? 'lovelace' : `${reward.policy}${reward.name}`,
    rewardDecimals: input.rewardDecimals ?? 0,
    creator: paymentKey,
    createdAt: new Date().toISOString(),
  }).catch(() => undefined);

  return {
    tx: created.built.tx,
    txHash: created.built.txHash,
    address: created.scripts.address,
    policyId: created.scripts.policyId,
    lovelace: lovelace.toString(),
  };
}

export interface MintTokenInput {
  /** Display name; off-chain only. */
  name: string;
  /** Ticker, 1–9 characters. Its hex form is the asset name. */
  symbol: string;
  decimals: number;
  /** Raw units (supply × 10^decimals). */
  supply: string;
  payer: { changeAddress: string; utxos?: unknown[] };
}

export interface MintedToken {
  tx: string;
  txHash: string;
  policyId: string;
  assetName: string;
  unit: string;
  /** Slot after which the policy can no longer mint: the supply is frozen then. */
  frozenAfterSlot: number;
}

/**
 * Build the unsigned mint transaction for a native token.
 *
 * The policy is a signature script for the payer **locked until a slot**: minting
 * is possible only before that slot, so the supply is fixed once the window
 * closes. No Plutus script, no parameter application, nothing to deploy.
 */
export async function mintTokenTx(input: MintTokenInput): Promise<MintedToken> {
  const { provider: fetcher } = provider();
  const env = loadProviderEnv();
  if (!env.ok) throw new Error(`Chain is not configured: ${env.missing.join('; ')}`);

  const latest = (await fetcher.get('blocks/latest')) as { slot?: number };
  const currentSlot = Number(latest.slot ?? 0);
  if (!Number.isFinite(currentSlot) || currentSlot <= 0) {
    throw new Error('Could not read the current slot from the provider.');
  }
  const freezeSlot = currentSlot + 21_600; // ~6 h at one-second slots

  const assetName = Buffer.from(input.symbol.trim().toUpperCase(), 'utf8').toString('hex');
  const supply = BigInt(input.supply);
  if (supply <= 0n) throw new Error('The supply must be positive.');

  // Native script: the payer's signature AND a slot bound. Once the slot passes,
  // the policy can never mint again — the supply is frozen without any Plutus
  // deployment.
  const nativeScript = {
    type: 'all' as const,
    scripts: [
      { type: 'sig' as const, keyHash: resolvePaymentKeyHash(input.payer.changeAddress) },
      { type: 'before' as const, slot: String(freezeSlot) },
    ],
  };
  const scriptCbor = resolveNativeScriptHex(nativeScript);
  const policyId = resolveNativeScriptHash(nativeScript);

  const network = await resolveNetwork(
    {
      network: env.env.network,
      networkId: env.env.networkId,
      provider: env.env.provider,
      mnemonic: [],
    },
    fetcher,
  );

  const utxos = input.payer.utxos ?? (await fetcher.fetchAddressUTxOs(input.payer.changeAddress));
  const builder = new TxBuilder({ network, provider: fetcher });

  const built = await builder.build(
    [
      mint.native({ script: scriptCbor, assets: { [assetName]: supply } }),
      // `before` is an upper-bound predicate: the transaction's validity range
      // must end before the freeze slot, so state it explicitly (one hour short
      // of the freeze to absorb slot rounding).
      validity({ until: Date.now() + 5 * 3_600_000 }),
      guard0(input.payer.changeAddress),
    ],
    { payer: { changeAddress: input.payer.changeAddress, utxos: utxos as never } },
  );

  return {
    tx: built.tx,
    txHash: built.txHash,
    policyId,
    assetName,
    unit: `${policyId}${assetName}`,
    frozenAfterSlot: freezeSlot,
  };
}

/** Aggregate a wallet's balance: lovelace plus every native asset it holds. */
export async function readBalance(address: string): Promise<{
  lovelace: string;
  assets: Array<{ unit: string; quantity: string }>;
}> {
  const { provider: fetcher } = provider();
  const utxos = await fetcher.fetchAddressUTxOs(address);
  const totals = new Map<string, bigint>();

  for (const utxo of utxos) {
    for (const asset of utxo.output.amount) {
      totals.set(asset.unit, (totals.get(asset.unit) ?? 0n) + BigInt(asset.quantity));
    }
  }

  const lovelace = totals.get('lovelace') ?? 0n;
  totals.delete('lovelace');

  return {
    lovelace: lovelace.toString(),
    assets: [...totals.entries()].map(([unit, quantity]) => ({
      unit,
      quantity: quantity.toString(),
    })),
  };
}

export interface SendTokenInput {
  /** Policy id + asset name of the token to move. */
  unit: string;
  recipient: string;
  /** Raw units (already scaled by the token's decimals). */
  quantity: string;
  payer: { changeAddress: string; utxos?: unknown[] };
}

/**
 * Build the unsigned transfer: one output carrying the tokens plus the min-UTxO
 * in lovelace, the rest returns to the sender as change.
 */
export async function buildTokenSendTx(input: SendTokenInput): Promise<{ tx: string; txHash: string }> {
  const { provider: fetcher } = provider();
  const env = loadProviderEnv();
  if (!env.ok) throw new Error(`Chain is not configured: ${env.missing.join('; ')}`);

  const quantity = BigInt(input.quantity);
  if (quantity <= 0n) throw new Error('The amount must be positive.');

  const network = await resolveNetwork(
    {
      network: env.env.network,
      networkId: env.env.networkId,
      provider: env.env.provider,
      mnemonic: [],
    },
    fetcher,
  );
  const utxos = input.payer.utxos ?? (await fetcher.fetchAddressUTxOs(input.payer.changeAddress));
  const builder = new TxBuilder({ network, provider: fetcher });

  // 2 ADA covers the min-UTxO of a token-bearing output on every network.
  const built = await builder.build(
    [
      output({
        address: input.recipient,
        value: { lovelace: 2_000_000n, [input.unit]: quantity },
        label: 'recipient',
      }),
      guardIntent.pubKey({ address: input.payer.changeAddress }),
    ],
    { payer: { changeAddress: input.payer.changeAddress, utxos: utxos as never } },
  );

  return { tx: built.tx, txHash: built.txHash };
}

/** Submit a transaction the browser signed. */
export async function submitSignedTx(tx: string): Promise<string> {
  const { provider: fetcher } = provider();
  await fetcher.submitTx(tx);
  return resolveTxHash(tx);
}

/**
 * The Settings deployment this network uses. Written by
 * `just -f off-chain/Justfile settings-init`; overridable for preprod.
 */
function loadSettingsDeployment() {
  const path = process.env.SETTINGS_DEPLOYMENT ?? '../off-chain/settings.json';
  const deployment = loadDeployment(path);
  if (deployment === null) {
    throw new Error(
      `No Settings deployment at ${path}. Launch one with \`just -f off-chain/Justfile settings-init\`.`,
    );
  }
  return deployment;
}
