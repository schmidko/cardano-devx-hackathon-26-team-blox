#!/usr/bin/env node
/**
 * Prove the write path without a browser: build the claim through the frontend's
 * `/api/campaign/claim`, sign it with a Mesh wallet (what the browser wallet
 * does), and submit it through `/api/campaign/submit`.
 *
 *   node scripts/claim-via-api.mjs [apiBase] [webBase]
 *
 * Needs a running devnet (`just -f devnet/Justfile dev`) and the frontend in
 * chain mode is NOT required: the routes are independent of the UI mode.
 */
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider, resolvePaymentKeyHash } from "@meshsdk/core";
import { merkleRoot } from "../dist/campaign.js";
import { CampaignContract } from "../dist/campaign-tx.js";
import { resolveNetwork, saveDeployment, waitForTx } from "../dist/node.js";
import { launchSettings, ProtocolSettings } from "../dist/settings.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const apiBase = process.argv[2] ?? "http://127.0.0.1:6222";
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
if (indexerUrl === "") {
  console.error("No devnet: INDEXER_URL is empty. Start one with `just -f devnet/Justfile dev`.");
  process.exit(1);
}

const provider = new YaciProvider(indexerUrl, adminUrl);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const poll = async (fn, ok, tries = 60) => {
  for (let i = 0; i < tries; i += 1) {
    const value = await fn();
    if (ok(value)) return value;
    await sleep(1000);
  }
  throw new Error("timed out");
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
for (const ada of ["10", "5000"]) await provider.addressTopup(address, ada).catch(() => undefined);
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
// The frontend route reads the deployment from disk — the same seam settings-init uses.
saveDeployment(launch.deployment, "settings.json");
const settings = new ProtocolSettings({ ...settingsInput, deployment: launch.deployment });

const contract = new CampaignContract({ provider, network, wallet, settings: settings.ref });
const claimerKey = resolvePaymentKeyHash(address);
const now = Date.now();
const create = await contract.createCampaign({
  datum: {
    creator: { kind: "key", hash: claimerKey },
    reward: { kind: "lovelace" },
    perClaim: 2_000_000n,
    maxClaims: 3,
    claimed: [],
    startsAt: BigInt(now - 60_000),
    endsAt: BigInt(now + 3_600_000),
    closed: false,
    condition: { kind: "allowlist" },
    root: merkleRoot([claimerKey]),
  },
  lovelace: 20_000_000n,
});
await create.built.sign();
await create.built.submit();
await waitForTx(provider, create.built.txHash);
const campaignAddress = create.scripts.address;

const before = await provider.fetchAddressUTxOs(campaignAddress);
console.log(`campaign:  ${campaignAddress}`);
console.log(`vault before: ${before[0]?.output.amount.find((a) => a.unit === "lovelace")?.quantity}`);

// 1. ask the server to build the unsigned claim
const utxos = await wallet.getUtxos();
const buildResponse = await fetch(`${apiBase}/api/campaign/claim`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    address: campaignAddress,
    action: { kind: "claim", claimer: claimerKey, proof: [], index: 0 },
    payer: { changeAddress: address, utxos: utxos.map((utxo) => (typeof utxo === "string" ? utxo : utxo)) },
    payoutAddress: address,
  }),
});
const built = await buildResponse.json();
if (!buildResponse.ok) {
  console.error("build failed:", buildResponse.status, built);
  process.exit(1);
}
console.log(`unsigned tx: ${built.tx.slice(0, 40)}…`);

// 2. sign it the way a browser wallet would
const signed = await wallet.signTx(built.tx, true);

// 3. submit through the server
const submitResponse = await fetch(`${apiBase}/api/campaign/submit`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ tx: signed }),
});
const submitted = await submitResponse.json();
if (!submitResponse.ok) {
  console.error("submit failed:", submitResponse.status, submitted);
  process.exit(1);
}
await waitForTx(provider, submitted.txHash);

const after = await provider.fetchAddressUTxOs(campaignAddress);
console.log(`tx:        ${submitted.txHash}`);
console.log(`vault after:  ${after[0]?.output.amount.find((a) => a.unit === "lovelace")?.quantity}`);
