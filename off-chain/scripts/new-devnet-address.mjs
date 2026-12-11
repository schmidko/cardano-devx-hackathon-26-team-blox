#!/usr/bin/env node
/**
 * Create a funded address on the running devnet — the second party you need to
 * try a transfer.
 *
 *   node scripts/new-devnet-address.mjs [ada]
 *
 * Prints the bech32 address and the mnemonic, so you can get the same address
 * back later: run it again with that mnemonic in `DEVNET_MNEMONIC`.
 */
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
if (indexerUrl === "") {
  console.error("No devnet: INDEXER_URL is empty. Start one with `just -f devnet/Justfile dev`.");
  process.exit(1);
}

const ada = process.argv[2] ?? "1000";
const provider = new YaciProvider(indexerUrl, adminUrl);
const words = (process.env.DEVNET_MNEMONIC ?? "").trim().split(/\s+/).filter(Boolean);
const mnemonic = words.length >= 12 ? words : MeshWallet.brew();

const wallet = new MeshWallet({
  networkId: 0,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: mnemonic },
});
await wallet.init();
const address = await wallet.getChangeAddress();

// The local cluster faucet: POST /local-cluster/api/addresses/topup.
await provider.addressTopup(address, ada).catch((cause) => {
  console.warn(`Topup failed: ${cause instanceof Error ? cause.message : String(cause)}`);
});

for (let i = 0; i < 30; i += 1) {
  const utxos = await provider.fetchAddressUTxOs(address);
  if (utxos.length > 0) {
    const lovelace = utxos
      .flatMap((utxo) => utxo.output.amount)
      .filter((asset) => asset.unit === "lovelace")
      .reduce((sum, asset) => sum + BigInt(asset.quantity), 0n);
    console.log(`address:   ${address}`);
    console.log(`balance:   ${Number(lovelace) / 1e6} ADA`);
    console.log(`mnemonic:  ${mnemonic.join(" ")}`);
    console.log("");
    console.log("Reuse this address later by passing the mnemonic:");
    console.log(`  DEVNET_MNEMONIC="${mnemonic.join(" ")}" node scripts/new-devnet-address.mjs`);
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

console.error(`Funded address, but no UTxOs after 30s: ${address}`);
process.exit(1);
