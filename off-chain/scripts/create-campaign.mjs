#!/usr/bin/env node
/**
 * Create one campaign on the running devnet and print its claim URL.
 *
 * A manual counterpart to `campaign.integration.test.ts`: it leaves the campaign
 * on chain so you can open it in the UI or poke at `/api/campaign`. Run it while
 * `just -f devnet/Justfile dev` is up:
 *
 *   node scripts/create-campaign.mjs [lovelace] [perClaim] [maxClaims] [claimerAddress]
 *
 * Pass your own wallet address as `claimerAddress` to put *your* payment key on
 * the guest list — then the claim button works in the browser for that wallet.
 */
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider, resolvePaymentKeyHash } from "@meshsdk/core";
import { merkleRoot } from "../dist/campaign.js";
import { CampaignContract } from "../dist/campaign-tx.js";
import { resolveNetwork, waitForTx } from "../dist/node.js";
import { launchSettings, ProtocolSettings } from "../dist/settings.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
if (indexerUrl === "") {
  console.error("No devnet running: INDEXER_URL is empty. Start one with `just -f devnet/Justfile dev`.");
  process.exit(1);
}

const lovelace = BigInt(process.argv[2] ?? "20000000");
const perClaim = BigInt(process.argv[3] ?? "2000000");
const maxClaims = Number(process.argv[4] ?? "3");
const claimerAddress = process.argv[5];

const provider = new YaciProvider(indexerUrl, adminUrl);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const poll = async (fn, ok, tries = 60) => {
  for (let i = 0; i < tries; i += 1) {
    const value = await fn();
    if (ok(value)) return value;
    await sleep(1000);
  }
  throw new Error("timed out waiting for the devnet");
};

const words = MeshWallet.brew();
const wallet = new MeshWallet({
  networkId: 0,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words },
});
await wallet.init();
const address = await wallet.getChangeAddress();

for (const ada of ["10", "5000"]) {
  await provider.addressTopup(address, ada).catch(() => undefined);
}
await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length >= 1);

const network = await resolveNetwork(
  { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words },
  provider,
);
const settingsInput = { provider, wallet, network };
const launch = await launchSettings({ ...settingsInput, applyDelay: 0 });
await launch.built.sign();
await launch.built.submit();
await waitForTx(provider, launch.built.txHash);
const settings = new ProtocolSettings({ ...settingsInput, deployment: launch.deployment });

const contract = new CampaignContract({ provider, network, wallet, settings: settings.ref });
// The guest list is a set of payment key hashes: by default the script's own
// wallet, so the campaign can be claimed end to end without a second wallet.
const claimerKey = resolvePaymentKeyHash(claimerAddress ?? address);
const now = Date.now();

const create = await contract.createCampaign({
  datum: {
    creator: { kind: "key", hash: claimerKey },
    reward: { kind: "lovelace" },
    perClaim,
    maxClaims,
    claimed: [],
    startsAt: BigInt(now - 60_000),
    endsAt: BigInt(now + 3_600_000),
    closed: false,
    condition: { kind: "allowlist" },
    root: merkleRoot([claimerKey]),
  },
  lovelace,
});
await create.built.sign();
await create.built.submit();
await waitForTx(provider, create.built.txHash);

console.log(`campaign:     ${create.scripts.address}`);
console.log(`policy:       ${create.scripts.policyId}`);
console.log(`create tx:    ${create.built.txHash}`);
console.log(`claim page:   http://localhost:6222/claim/${create.scripts.address}`);
console.log(`api:          http://localhost:6222/api/campaign?address=${create.scripts.address}`);
