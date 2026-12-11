#!/usr/bin/env node
/**
 * Print what an address holds on the running devnet: ADA plus every native asset.
 *
 *   node scripts/address-balance.mjs addr_test1…
 */
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { YaciProvider } from "@meshsdk/core";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const address = process.argv[2];
if (!address) {
  console.error("Usage: node scripts/address-balance.mjs <address>");
  process.exit(1);
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
if (indexerUrl === "") {
  console.error("No devnet: INDEXER_URL is empty. Start one with `just -f devnet/Justfile dev`.");
  process.exit(1);
}

const provider = new YaciProvider(indexerUrl, adminUrl);
const utxos = await provider.fetchAddressUTxOs(address);

const totals = new Map();
for (const utxo of utxos) {
  for (const asset of utxo.output.amount) {
    totals.set(asset.unit, (totals.get(asset.unit) ?? 0n) + BigInt(asset.quantity));
  }
}

const lovelace = totals.get("lovelace") ?? 0n;
totals.delete("lovelace");

console.log(`address:   ${address}`);
console.log(`utxos:     ${utxos.length}`);
console.log(`lovelace:  ${lovelace.toString()} (${Number(lovelace) / 1e6} ADA)`);

if (totals.size === 0) {
  console.log("assets:    none");
} else {
  console.log("assets:");
  for (const [unit, quantity] of totals) {
    console.log(`  ${unit.slice(0, 56)}…${unit.slice(-8).padStart(8)}  ${quantity.toString()}`);
  }
}
