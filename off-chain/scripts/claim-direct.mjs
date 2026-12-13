#!/usr/bin/env node
/**
 * Claim a campaign without the app.
 *
 * The campaigns live in script UTxOs, not in the web app: this script builds the
 * same transaction the app would build, signs it with the wallet in `.env` and
 * submits it to whatever provider `.env` resolves to. It is the answer to "the
 * site is gone, how do I get my reward?".
 *
 *   node scripts/claim-direct.mjs --address addr_test1… \
 *     [--action claim|close|withdraw] [--leaves leaves.json] \
 *     [--pay-to addr_test1…] [--settings settings.json] [--dry-run]
 *
 * `--leaves` is only needed for a whitelist campaign: the Merkle root is on chain,
 * the leaves are not, so the claimant needs the list the creator published.
 * Pool and DRep campaigns build the delegation certificate on the spot; a token
 * campaign needs the token in the wallet.
 */
import { readFileSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { deserializeDatum, deserializeAddress, resolvePaymentKeyHash, MeshWallet } from "@meshsdk/core";
import { CampaignContract } from "../dist/campaign-tx.js";
import { decodeCampaignDatum, merkleProof } from "../dist/campaign.js";
import { settingsRefFor } from "../dist/settings.js";
import {
  createProvider,
  loadDeployment,
  loadProviderEnv,
  resolveNetwork,
  waitForTx,
} from "../dist/node.js";

loadDotenv({ path: "../.env", override: false });

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const flag = (name) => args.includes(`--${name}`);

const action = option("action") ?? "claim";
const address = option("address");
if (!address) {
  console.error("Usage: node scripts/claim-direct.mjs --address <campaign> [--leaves leaves.json]");
  process.exit(1);
}

const env = loadProviderEnv();
if (!env.ok) {
  console.error(`Chain is not configured: ${env.missing.join("; ")}`);
  process.exit(1);
}
const provider = createProvider(env.env.provider);
const network = await resolveNetwork(env.env, provider);
// The Settings instance is a deployment detail: a devnet and preprod have
// different ones, so the file is a flag rather than a constant.
const deployment = loadDeployment(option("settings") ?? "settings.json");
if (deployment === null) {
  console.error("No settings deployment found. Pass --settings <file> (see off-chain/Justfile settings-init).");
  process.exit(1);
}
const settings = settingsRefFor(deployment, env.env.networkId);

const mnemonic = (process.env.MNEMONIC ?? "").trim();
if (mnemonic === "") {
  console.error("No MNEMONIC in .env: the claim has to be signed by the wallet that claims.");
  process.exit(1);
}
const wallet = new MeshWallet({
  networkId: env.env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: mnemonic.split(/\s+/) },
});
await wallet.init();
const changeAddress = await wallet.getChangeAddress();
const payTo = option("pay-to") ?? changeAddress;
const rewardAddresses = await wallet.getRewardAddresses();
const stakeKey = deserializeAddress(rewardAddresses[0]).stakeCredentialHash;
const paymentKey = resolvePaymentKeyHash(changeAddress);

// The vault is the UTxO at the campaign address that carries the campaign NFT.
const utxos = await provider.fetchAddressUTxOs(address);
const vault = utxos.find((utxo) =>
  utxo.output.amount.some((asset) => asset.unit !== "lovelace" && asset.unit.endsWith("63616d706169676e")),
);
if (vault === undefined) {
  console.error(`No campaign vault at ${address}.`);
  process.exit(1);
}
const datum = decodeCampaignDatum(deserializeDatum(vault.output.plutusData));
const nft = vault.output.amount.find(
  (asset) => asset.unit !== "lovelace" && asset.unit.endsWith("63616d706169676e"),
);
const policyId = nft.unit.slice(0, 56);

console.log(`Campaign  ${datum.condition.kind} · ${datum.claimed.length}/${datum.maxClaims} claimed`);
console.log(`Vault     ${Number(vault.output.amount.find((a) => a.unit === "lovelace").quantity) / 1e6} ADA`);
console.log(`Claimer   ${changeAddress.slice(0, 24)}…`);

// The creator's two exits use the same wallet, and only the creator key can sign
// them: close ends the campaign, withdraw returns the remaining reward.
if (action === "close" || action === "withdraw") {
  const creator = datum.creator;
  if (creator.kind !== "key" || creator.hash !== paymentKey) {
    console.error("Only the campaign's creator can close or withdraw it.");
    process.exit(1);
  }
  const creatorContract = new CampaignContract({ provider, network, wallet, settings });
  const built =
    action === "close"
      ? await creatorContract.closeCampaign({ utxo: vault, datum, policyId })
      : await creatorContract.withdrawRemaining({ utxo: vault, datum, policyId, creatorAddress: payTo });
  if (flag("dry-run")) {
    console.log(`Built, not submitted: ${built.txHash}`);
    process.exit(0);
  }
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`${action === "close" ? "Closed" : "Withdrew"}: ${built.txHash}`);
  process.exit(0);
}

// What the claim has to prove decides which key is the claimer and what travels
// with the transaction.
let claimer = paymentKey;
let delegation;
let proof = [];
let index = 0;
let extraInputs = [];

if (datum.condition.kind === "pool" || datum.condition.kind === "drep") {
  claimer = stakeKey;
  delegation =
    datum.condition.kind === "pool"
      ? { stakeCredential: stakeKey, poolId: datum.condition.poolId }
      : { stakeCredential: stakeKey, drep: datum.condition.drepId };
} else if (datum.condition.kind === "allowlist") {
  const leavesPath = option("leaves");
  if (leavesPath === undefined) {
    console.error("This is a whitelist campaign: pass --leaves <file> with the creator's list.");
    process.exit(1);
  }
  const leaves = JSON.parse(readFileSync(leavesPath, "utf8"));
  index = leaves.indexOf(paymentKey);
  if (index === -1) {
    console.error("This wallet is not on the list.");
    process.exit(1);
  }
  proof = merkleProof(leaves, index);
} else if (datum.condition.kind === "token") {
  const unit = `${datum.condition.policy}${datum.condition.name}`;
  extraInputs = utxos.filter((utxo) => {
    const asset = utxo.output.amount.find((candidate) => candidate.unit === unit);
    return asset !== undefined && BigInt(asset.quantity) >= datum.condition.minAmount;
  });
  if (extraInputs.length === 0) {
    console.error("This wallet does not hold the token this campaign requires.");
    process.exit(1);
  }
}

// A wallet with a signing method, not an address snapshot: this script signs.
const contract = new CampaignContract({ provider, network, wallet, settings });
const claim = await contract.claimCampaign({
  utxo: vault,
  datum,
  policyId,
  action: { kind: "claim", claimer, proof, index },
  payoutAddress: payTo,
  delegation,
  signers: delegation === undefined ? [claimer] : [paymentKey, claimer],
  extraInputs,
});

if (flag("dry-run")) {
  console.log(`Built, not submitted: ${claim.txHash}`);
  process.exit(0);
}

await claim.sign();
await claim.submit();
await waitForTx(provider, claim.txHash);
console.log(`Claimed:  ${claim.txHash}`);
