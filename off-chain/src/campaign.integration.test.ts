import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: "src/none" }); // no-op, keeps the import order obvious
for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

import { MeshWallet, resolvePaymentKeyHash, resolveStakeKeyHash, YaciProvider } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";
import {
  merkleProof,
  merkleRoot,
  type CampaignDatum,
} from "./campaign.js";
import { CampaignContract } from "./campaign-tx.js";
import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork, waitForTx } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

/**
 * Campaign vault end to end on a live Yaci devnet: create (one-shot NFT + deposit),
 * claim once (allowlist condition), and refuse a second claim by the same key.
 *
 * Skips when no devnet is running, exactly like the gift-card integration test:
 * `INDEXER_URL` is written into ../.env by `just -f devnet/Justfile dev`.
 */

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (value: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i += 1) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}


describe("campaign integration environment", () => {
  it("either runs on a devnet or is skipped", () => {
    if (requireDevnet && !canRun) {
      throw new Error(
        "CARDANO_INIT_REQUIRE_DEVNET is set but no devnet is reachable — start one with `just -f devnet/Justfile dev`.",
      );
    }
    expect(true).toBe(true);
  });
});

(canRun ? describe : describe.skip)("Campaign vault on a Yaci devnet", () => {
  let provider: YaciProvider;
  let wallet: MeshWallet;
  let address: string;
  let contract: CampaignContract;
  let datum: CampaignDatum;
  let vaultAddress: string;
  let policyId: string;
  let claimerKey: string;
  const reserve = 2_000_000n;

  beforeAll(async () => {
    provider = new YaciProvider(indexerUrl, adminUrl);

    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    address = await wallet.getChangeAddress();

    // The devnet faucet rejects concurrent topups; keep them few and retry.
    const topup = async (ada: string) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          await provider.addressTopup(address, ada);
          return;
        } catch (cause) {
          if (attempt === 4) throw cause;
          await wait(1500);
        }
      }
    };
    await topup("10");
    await topup("5000");
    await topup("5000");
    await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length >= 2);

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: words,
      },
      provider,
    );

    const settingsInput = { provider, wallet, network };
    const launch = await launchSettings({ ...settingsInput, applyDelay: 0 });
    await launch.built.sign();
    await launch.built.submit();
    await waitForTx(provider, launch.built.txHash);
    const settings = new ProtocolSettings({ ...settingsInput, deployment: launch.deployment });

    contract = new CampaignContract({
      provider,
      network,
      wallet,
      settings: settings.ref,
    });

    claimerKey = resolvePaymentKeyHash(address);
    const now = Date.now();
    datum = {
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
      minHolderAda: 5_000_000n,
    };
  }, 600_000);

  it("creates a campaign vault with its identity NFT", async () => {
    const create = await contract.createCampaign({ datum, lovelace: 20_000_000n, vaultReserve: reserve });
    vaultAddress = create.scripts.address;
    policyId = create.scripts.policyId;

    await create.built.sign();
    await create.built.submit();
    await waitForTx(provider, create.built.txHash);

    const utxo = await poll(
      () => contract.getCampaignUtxo(create.built.txHash),
      (candidate) => candidate !== undefined,
      60,
      1000,
    );

    expect(utxo).toBeDefined();
    expect(utxo!.output.address).toBe(vaultAddress);
    const units = utxo!.output.amount.map((asset) => asset.unit);
    expect(units).toContain("lovelace");
    expect(units).toContain(`${policyId}${Buffer.from("campaign").toString("hex")}`);
  }, 300_000);

  it("pays one claim and continues the vault", async () => {
    // The vault UTxO the previous test created, found by its address.
    const vaultUtxos = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const campaignUtxo = vaultUtxos[0];

    const claim = await contract.claimCampaign({
      utxo: campaignUtxo,
      datum,
      policyId,
      action: {
        kind: "claim",
        claimer: claimerKey,
        proof: merkleProof([claimerKey], 0),
        index: 0,
      },
      payoutAddress: address,
      vaultReserve: reserve,
    });

    await claim.sign();
    await claim.submit();
    await waitForTx(provider, claim.txHash);

    // The vault continues with a smaller value.
    const after = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const lovelace = after[0].output.amount.find((asset) => asset.unit === "lovelace");
    expect(BigInt(lovelace!.quantity)).toBe(18_000_000n);
  }, 300_000);

  it("claims a pool campaign by delegating inside the transaction", async () => {
    // A second campaign whose condition is a delegation certificate, not a list.
    // Delegation must target a *registered* pool, so take the devnet's block
    // producer — `slot_leader` is its pool key hash.
    const latest = (await provider.get("blocks/latest")) as { slot_leader?: string };
    const poolId = latest.slot_leader ?? "";
    expect(poolId).toMatch(/^[0-9a-f]{56}$/);
    const rewardAddresses = await wallet.getRewardAddresses();
    const stakeKeyHash = resolveStakeKeyHash(rewardAddresses[0]);

    const now = Date.now();
    const poolDatum: CampaignDatum = {
      ...datum,
      condition: { kind: "pool", poolId },
      root: "",
      minHolderAda: 5_000_000n,
      claimed: [],
    };

    const createPool = await contract.createCampaign({
      datum: poolDatum,
      lovelace: 20_000_000n,
      vaultReserve: reserve,
    });
    await createPool.built.sign();
    await createPool.built.submit();
    await waitForTx(provider, createPool.built.txHash);

    const vaultUtxos = await poll(
      () => provider.fetchAddressUTxOs(createPool.scripts.address),
      (list) => list.length >= 1,
      60,
      1000,
    );

    const claim = await contract.claimCampaign({
      utxo: vaultUtxos[0],
      datum: poolDatum,
      policyId: createPool.scripts.policyId,
      action: { kind: "claim", claimer: stakeKeyHash, proof: [], index: 0 },
      payoutAddress: address,
      vaultReserve: reserve,
      delegation: { stakeCredential: stakeKeyHash, poolId, register: true },
      // The certificate needs the stake key; the payout needs the payment key.
      signers: [resolvePaymentKeyHash(address), stakeKeyHash],
    });
    await claim.sign();
    await claim.submit();
    await waitForTx(provider, claim.txHash);

    const after = await poll(
      () => provider.fetchAddressUTxOs(createPool.scripts.address),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const lovelace = after[0].output.amount.find((asset) => asset.unit === "lovelace");
    expect(BigInt(lovelace!.quantity)).toBe(18_000_000n);
    void now;
  }, 300_000);

  it("closes the campaign without paying anything out", async () => {
    const vaultUtxos = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const before = vaultUtxos[0].output.amount.find((asset) => asset.unit === "lovelace");

    const close = await contract.closeCampaign({
      utxo: vaultUtxos[0],
      datum: { ...datum, claimed: [claimerKey] },
      policyId,
      vaultReserve: reserve,
    });
    await close.sign();
    await close.submit();
    await waitForTx(provider, close.txHash);

    const after = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const vaultLovelace = after[0].output.amount.find((asset) => asset.unit === "lovelace");
    expect(vaultLovelace!.quantity).toBe(before!.quantity);
  }, 300_000);

  it("returns the remainder to the creator after close", async () => {
    const vaultUtxos = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );

    const withdraw = await contract.withdrawRemaining({
      utxo: vaultUtxos[0],
      datum: { ...datum, claimed: [claimerKey], closed: true },
      policyId,
      vaultReserve: reserve,
      creatorAddress: address,
    });
    await withdraw.sign();
    await withdraw.submit();
    await waitForTx(provider, withdraw.txHash);

    const after = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );
    const vaultLovelace = after[0].output.amount.find((asset) => asset.unit === "lovelace");
    expect(vaultLovelace!.quantity).toBe(reserve.toString());
  }, 300_000);

  it("refuses a second claim by the same key", async () => {
    const vaultUtxos = await poll(
      () => provider.fetchAddressUTxOs(vaultAddress),
      (list) => list.length >= 1,
      60,
      1000,
    );

    const claimedDatum: CampaignDatum = { ...datum, claimed: [claimerKey] };
    await expect(
      contract.claimCampaign({
        utxo: vaultUtxos[0],
        datum: claimedDatum,
        policyId,
        action: {
          kind: "claim",
          claimer: claimerKey,
          proof: merkleProof([claimerKey], 0),
          index: 0,
        },
        payoutAddress: address,
      }),
    ).rejects.toThrow();
  }, 300_000);
});
