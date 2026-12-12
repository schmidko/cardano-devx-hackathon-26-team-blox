import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { GiftCardContract } from "./contract.js";
import { chainTime, ProtocolSettings, type SettingsDeployment } from "./settings.js";

// Node-only helpers: reading configuration from the environment, persisting the
// Settings deployment, and wiring up a provider + wallet. Importing this in a
// browser bundle would pull in `node:fs` (via dotenv); frontends import the
// package root ("." → ./contract + ./settings), which already carries the
// bundled blueprint, and build their own BrowserWallet.

// `local` is the Yaci devnet: testnet-style addresses (id 0), reached through
// INDEXER_URL instead of a hosted provider. `preview` is kept because older
// .env files may still carry it.
const NETWORK_IDS = { local: 0, preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
// Everything hosted goes through Demeter: one key, one URL shape per network.
const demeterUrl = (network: Exclude<Network, "local">, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain. The choice is driven entirely by the
// shared ../.env, which is the cardano-init interface contract's connection
// seam — this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API; no API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • INDEXER_URL absent → Demeter's Blockfrost-compatible API, which needs
//     DEMETER_API_KEY.
export type ChainProvider = BlockfrostProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  /**
   * `projectId` is the Blockfrost `project_id` header. Mesh's URL constructor
   * sends no auth header, which hosted endpoints (Demeter) require — so the key
   * travels beside the URL and is attached when the provider is created.
   */
  | { kind: "blockfrost"; url: string; projectId?: string };

export type GiftCardEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: GiftCardEnv }
  | { ok: false; missing: string[] };

/** Environment without any signing material — what a browser app can use. */
export type ProviderEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
};

export type ProviderEnvResult =
  | { ok: true; env: ProviderEnv }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the given dotenv files (the
 * shared `../.env` for CARDANO_NETWORK + the infrastructure connection details,
 * and the gitignored `.env.local` for secrets) without overriding anything
 * already set in `process.env`.
 *
 * Connecting to a local devnet (INDEXER_URL set): requires MNEMONIC.
 * Connecting to Demeter (INDEXER_URL absent): requires DEMETER_API_KEY and
 * MNEMONIC. CARDANO_NETWORK is optional (preview | preprod | mainnet;
 * default preview).
 */
/**
 * Resolve the chain connection without any signing material.
 *
 * Resolution order (first match wins, never mixed):
 *   1. `INDEXER_URL`          → local Yaci devnet (no key, network becomes local)
 *   2. `BLOCKFROST_URL`       → any Blockfrost-compatible endpoint (own key/host)
 *   3. `DEMETER_API_KEY`      → Demeter URL derived from `CARDANO_NETWORK`
 *                               (`BLOCKFROST_API_KEY` is accepted as an alias)
 *
 * `CARDANO_NETWORK` is one of `local | preprod | mainnet` (default: preprod, or
 * local when a devnet is running). A frontend can call this; it never touches
 * `node:fs` beyond dotenv and never needs a mnemonic.
 */
export function loadProviderEnv(
  envFiles = ["../.env", ".env.local", ".env"],
): ProviderEnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const declared = (process.env.CARDANO_NETWORK ?? "").trim() as Network | "";
  const network: Network = declared || (indexerUrl ? "local" : "preprod");

  const missing: string[] = [];
  if (!(network in NETWORK_IDS)) {
    missing.push("CARDANO_NETWORK (one of local|preprod|mainnet)");
  }

  // 1. A running devnet wins: its connection details are written into ../.env by
  //    the devnet component, and no hosted provider is involved.
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    return {
      ok: true,
      env: {
        network: "local",
        networkId: NETWORK_IDS.local,
        provider: { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined },
      },
    };
  }

  if (network === "local") {
    return { ok: false, missing: ["INDEXER_URL (CARDANO_NETWORK=local needs a running devnet)"] };
  }

  // 2. An explicit endpoint — lets a reviewer point us at their own Blockfrost
  //    project (or any compatible host) without changing code.
  const explicitUrl = (process.env.BLOCKFROST_URL ?? "").trim().replace(/\/+$/, "");
  if (explicitUrl) {
    // Hosted endpoints such as Demeter require the key as a `project_id` header,
    // which Mesh's URL constructor does not send: carry it alongside the URL.
    const projectKey =
      (process.env.DEMETER_API_KEY ?? "").trim() ||
      (process.env.BLOCKFROST_API_KEY ?? "").trim() ||
      undefined;
    return {
      ok: true,
      env: {
        network,
        networkId: NETWORK_IDS[network],
        provider: { kind: "blockfrost", url: explicitUrl, projectId: projectKey },
      },
    };
  }

  // 3. Demeter, derived from the key and the network.
  const apiKey =
    (process.env.DEMETER_API_KEY ?? "").trim() ||
    (process.env.BLOCKFROST_API_KEY ?? "").trim();
  if (!apiKey) {
    missing.push(
      "DEMETER_API_KEY (or BLOCKFROST_URL, or start a local devnet: INDEXER_URL)",
    );
  }

  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider: { kind: "blockfrost", url: demeterUrl(network as Exclude<Network, "local">, apiKey) },
    },
  };
}

/** Full backend environment: the connection plus the signing wallet material. */
export function loadEnv(
  envFiles = ["../.env", ".env.local", ".env"],
): EnvResult {
  const resolved = loadProviderEnv(envFiles);
  if (!resolved.ok) return resolved;

  const mnemonicRaw = (process.env.MNEMONIC ?? "").trim();
  if (!mnemonicRaw) return { ok: false, missing: ["MNEMONIC"] };

  return {
    ok: true,
    env: {
      network: resolved.env.network,
      networkId: resolved.env.networkId,
      provider: resolved.env.provider,
      mnemonic: mnemonicRaw.split(/\s+/),
    },
  };
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  // A URL (not a project id) selects Mesh's custom-endpoint mode. That mode
  // sends no `project_id` header, so attach the key when we have one — without
  // it a hosted endpoint answers 401.
  const provider = new BlockfrostProvider(config.url);
  if (config.projectId !== undefined && config.projectId !== "") {
    const internal = provider as unknown as {
      _axiosInstance?: { defaults: { headers: Record<string, unknown> } };
    };
    if (internal._axiosInstance !== undefined) {
      internal._axiosInstance.defaults.headers.common = {
        ...(internal._axiosInstance.defaults.headers.common ?? {}),
        project_id: config.projectId,
      };
    }
  }
  return provider;
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: GiftCardEnv,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") {
    // Mesh knows the public networks by name. `local` always arrives with a Yaci
    // provider (see loadProviderEnv), so it cannot reach this branch — but the
    // type has to be narrowed explicitly.
    if (env.network === "mainnet") return "mainnet";
    if (env.network === "preprod") return "preprod";
    return "preview";
  }

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * Where the Settings deployment is persisted. It names public chain data (a
 * seed UTxO and a key hash), so committing it is safe; it is per network, and
 * a reset devnet needs a fresh `just settings-init`.
 */
export const DEPLOYMENT_FILE = "settings.json";

export function loadDeployment(path = DEPLOYMENT_FILE): SettingsDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as SettingsDeployment;
}

export function saveDeployment(
  deployment: SettingsDeployment,
  path = DEPLOYMENT_FILE,
): void {
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

/**
 * Wire up a provider (Yaci devnet or Demeter, per the environment) and a
 * mnemonic-backed MeshWallet. The wallet is initialized and ready to use.
 */
export async function createWalletFromEnv(env: GiftCardEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  // The wallet and the contracts share this one provider object on purpose:
  // MeshWallet reads its UTxOs through the provider's shared cache (kept for
  // 10 s), and a submit clears that cache, so the next build sees the UTxOs
  // the last one spent as gone.
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

/**
 * Wire up the provider, the wallet, the Settings instance in `deployment`, and
 * a GiftCardContract gated by it. Backend convenience; a frontend constructs
 * ProtocolSettings / GiftCardContract directly with its own wallet.
 */
export async function createGiftCardContractFromEnv(options: {
  env: GiftCardEnv;
  deployment: SettingsDeployment;
}): Promise<{
  contract: GiftCardContract;
  settings: ProtocolSettings;
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const { env, deployment } = options;
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);

  const settings = new ProtocolSettings({ provider, wallet, network, deployment });
  const contract = new GiftCardContract({
    provider,
    network,
    wallet,
    settings: settings.ref,
  });

  return { contract, settings, wallet, provider };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until a submitted tx is on chain (its outputs are queryable). Indexers
 * return 404 for a not-yet-included tx, so errors are retried. With `address`,
 * also wait until that address lists the tx's outputs: a public indexer can
 * serve a tx before its address index catches up, and the next command would
 * see a stale wallet.
 */
export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      )
        return;
    } catch {
      // not indexed yet
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/**
 * Wait until the chain (its latest block) reaches `time` (POSIX ms), so a
 * validity range starting there is accepted.
 */
export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on Demeter (use a pre-funded wallet
 * there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
