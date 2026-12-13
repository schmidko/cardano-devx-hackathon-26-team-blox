/**
 * Transaction builders for campaign vaults.
 *
 * Same shape as `contract.ts` (the gift-card bindings): a small class per
 * contract, Mesh's intent-style `TxBuilder`, and UNSIGNED transactions returned
 * as `BuiltTx` so the caller's wallet signs. No keys touch this module.
 *
 * Implemented today: create and claim (all conditions). Close, withdraw and
 * update-root are the next increment.
 */

import {
  applyParamsToScript,
  BuiltTx,
  certificate,
  guard,
  IFetcher,
  ISubmitter,
  mint,
  NetworkInput,
  Payer,
  output,
  referenceInput,
  resolveScriptHash,
  spend,
  stringToHex,
  validity,
  TxBuilder,
  TxWallet,
  UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";
import {
  campaignActionData,
  CAMPAIGN_NFT_NAME,
  campaignDatumData,
  campaignNftPolicy,
  type CampaignAction,
  type CampaignDatum,
  type CampaignScripts,
  type Hex,
} from "./campaign.js";
import {
  findSettingsUtxo,
  LANGUAGE_VERSION,
  type Blueprint,
  type SettingsRef,
} from "./contract.js";

export type CampaignProvider = IFetcher & ISubmitter;

/**
 * What the builders need from a wallet: anything Mesh can use as a payer plus
 * the UTxO list to pick a one-shot seed from. Both `MeshWallet` (backend) and
 * `BrowserWallet` (frontend) satisfy this.
 */
export type CampaignWallet = TxWallet & {
  getUtxos: () => Promise<UTxO[] | null>;
};

/** Both compiled scripts of this contract, read from the bundled blueprint. */
export function getCampaignValidators(): CampaignScripts {
  const blueprint = bundledBlueprint as Blueprint | null;
  if (blueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  const codeOf = (title: string): string => {
    const validator = blueprint.validators.find((entry) => entry.title === title);
    if (validator === undefined) {
      throw new Error(`The bundled blueprint has no validator "${title}".`);
    }
    return validator.compiledCode;
  };
  return {
    campaign: codeOf("campaign.campaign.spend"),
    campaignNft: codeOf("campaign_nft.campaign_nft.mint"),
  };
}

/** Everything derived from a campaign's seed and parameters. */
export interface CampaignScriptSet {
  /** One-shot policy id derived from the seed UTxO. */
  policyId: Hex;
  /** The campaign vault address for these parameters. */
  address: string;
  campaignScript: string;
  nftScript: string;
  /** `policyId + stringToHex("campaign")` — the identity NFT unit. */
  unit: Hex;
  vaultReserve: bigint;
}

export interface CreateCampaignInput {
  /** Full initial datum (empty `claimed`, `closed: false`). */
  datum: CampaignDatum;
  /** Lovelace locked into the vault, including the NFT's min-UTxO. */
  lovelace: bigint;
  /**
   * Optional native-token deposit for a token-reward campaign, e.g.
   * `{ [unit]: perClaim * maxClaims }`. The campaign NFT is added by the builder.
   */
  assets?: Record<string, bigint>;
  /** Seed UTxO for the one-shot policy; defaults to the wallet's first UTxO. */
  seed?: UTxO;
  vaultReserve?: bigint;
}

export interface ClaimCampaignInput {
  /** The campaign UTxO being spent. */
  utxo: UTxO;
  /** The datum that UTxO carries. */
  datum: CampaignDatum;
  /** The campaign's NFT policy id — part of the validator parameters. */
  policyId: Hex;
  action: CampaignAction;
  /**
   * The proof for pool/DRep campaigns: a delegation certificate inside the claim
   * transaction. The validator cannot read the ledger's delegation, so the proof
   * has to be in the transaction — and the pool gets the delegation either way.
   */
  delegation?: {
    /** The claimer's stake key hash (28 bytes, hex). */
    stakeCredential: string;
    /** Delegate to this pool id (28 bytes, hex) — required for pool campaigns. */
    poolId?: string;
    /** Or delegate the vote to this DRep — required for DRep campaigns. */
    drep?: string;
    /** Register the stake credential in the same certificate (fresh wallets). */
    register?: boolean;
  };
  /**
   * Key hashes the transaction must be signed by. Defaults to the claim action's
   * claimer; for a delegation campaign that key is the *stake* key, while the
   * payout goes to the payer's *payment* key — pass both.
   */
  signers?: string[];
  /**
   * Wallet UTxOs the transaction must consume. A token-holding claim needs the
   * UTxO with the requirement token among its inputs — the validator reads
   * `txInfoInputs`, so selecting it for fees by luck is not enough.
   */
  extraInputs?: UTxO[];
  /** Where the reward is paid. Must be controlled by a signer. */
  payoutAddress: string;
  vaultReserve?: bigint;
}

export interface CreatorActionInput {
  utxo: UTxO;
  datum: CampaignDatum;
  policyId: Hex;
  vaultReserve?: bigint;
  /** Where the creator receives the remainder (withdraw only). */
  creatorAddress?: string;
  /** New Merkle root (update-root only). */
  root?: Hex;
}

export interface CampaignContractInput {
  provider: CampaignProvider;
  network: NetworkInput;
  /**
   * Who pays and gets the change. A wallet can sign; a snapshot
   * (`{ changeAddress, utxos }`) builds an UNSIGNED transaction for a browser
   * wallet to sign — that is how the server route keeps keys out of Node.
   */
  wallet: Payer;
  settings: SettingsRef;
}

export class CampaignContract {
  private readonly provider: CampaignProvider;
  private readonly builder: TxBuilder;
  private readonly wallet: Payer;
  private readonly settings: SettingsRef;
  private readonly scripts: CampaignScripts;

  constructor(input: CampaignContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.scripts = getCampaignValidators();
  }

  /** Apply the spending validator's parameters (pure). */
  private campaignScriptFor(policyId: Hex, vaultReserve: bigint): string {
    return applyParamsToScript(
      this.scripts.campaign,
      [
        this.settings.policyId,
        this.settings.tokenName,
        policyId,
        vaultReserve as unknown as string,
      ],
      "Mesh",
    );
  }

  /** Pure derivation: policy id, vault address and applied scripts for a seed. */
  scriptsFor(
    seed: { txHash: string; outputIndex: number },
    vaultReserve = 2_000_000n,
  ): CampaignScriptSet {
    const policyId = campaignNftPolicy(this.scripts, {
      txHash: seed.txHash,
      index: seed.outputIndex,
    });
    const campaignScript = this.campaignScriptFor(policyId, vaultReserve);

    return {
      policyId,
      address: this.builder.scriptAddress({ code: campaignScript, version: LANGUAGE_VERSION }),
      campaignScript,
      nftScript: applyParamsToScript(
        this.scripts.campaignNft,
        [
          { alternative: 0, fields: [seed.txHash, BigInt(seed.outputIndex)] },
          CAMPAIGN_NFT_NAME,
        ],
        "Mesh",
      ),
      unit: `${policyId}${stringToHex(CAMPAIGN_NFT_NAME)}`,
      vaultReserve,
    };
  }

  /**
   * Mint the campaign NFT and lock the reward in one transaction. Spending the
   * seed UTxO here is what makes the policy one-shot.
   */
  createCampaign = async (
    input: CreateCampaignInput,
  ): Promise<{ built: BuiltTx; scripts: CampaignScriptSet }> => {
    // Mesh's wallet union types `getUtxos` loosely (UTxO | string); we need the
    // full UTxO, because the seed's tx hash and index parameterise the policy.
    // A wallet can list its UTxOs; a payer snapshot carries them. Either way the
    // seed must be a resolved UTxO, because its tx hash and index parameterise
    // the one-shot policy.
    const walletLike = this.wallet as Partial<CampaignWallet>;
    const snapshot = this.wallet as { utxos?: Array<UTxO | string> };
    const candidates = (
      typeof walletLike.getUtxos === "function"
        ? (((await walletLike.getUtxos()) as unknown as Array<UTxO | string> | null) ?? [])
        : (snapshot.utxos ?? [])
    ).filter(
      (candidate): candidate is UTxO =>
        typeof candidate !== "string" && typeof (candidate as UTxO).input === "object",
    );
    if (input.datum.minHolderAda < 0n) {
      throw new Error("minHolderAda must not be negative.");
    }
    const seed = input.seed ?? candidates[0];
    if (seed === undefined) throw new Error("No UTxOs found in wallet");

    const scripts = this.scriptsFor(
      { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
      input.vaultReserve,
    );
    const policyId = resolveScriptHash(scripts.nftScript, LANGUAGE_VERSION);
    if (policyId !== scripts.policyId) {
      throw new Error(`NFT policy mismatch: ${policyId} !== ${scripts.policyId}`);
    }

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: { code: scripts.nftScript, version: LANGUAGE_VERSION },
          redeemer: { data: { alternative: 0, fields: [] } },
          assets: { [stringToHex(CAMPAIGN_NFT_NAME)]: 1n },
        }),
        output({
          address: scripts.address,
          value: { ...(input.assets ?? {}), lovelace: input.lovelace, [scripts.unit]: 1n },
          datum: { type: "inline", data: campaignDatumData(input.datum) },
          label: "campaign",
        }),
      ],
      { payer: this.wallet },
    );

    return { built, scripts };
  }

  /**
   * Spend the campaign vault: pay one claim and continue the vault with the
   * reduced value and the claimer appended to `claimed`. The Settings UTxO is a
   * reference input, so a paused protocol fails script evaluation.
   */
  claimCampaign = async (input: ClaimCampaignInput): Promise<BuiltTx> => {
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (settingsUtxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. Launch the Settings instance first.`,
      );
    }

    const amounts = new Map(
      input.utxo.output.amount.map((asset) => [asset.unit, BigInt(asset.quantity)] as const),
    );
    // The identity NFT is the only token under the campaign's own policy.
    const nftUnit = [...amounts.keys()].find(
      (unit) => unit !== "lovelace" && unit.startsWith(input.policyId),
    );
    const lovelace = amounts.get("lovelace");
    if (nftUnit === undefined || lovelace === undefined) {
      throw new Error("The given UTxO is not a campaign vault (missing NFT or lovelace).");
    }

    const rewardUnit =
      input.datum.reward.kind === "lovelace"
        ? "lovelace"
        : `${input.datum.reward.policy}${input.datum.reward.name}`;
    const rewardBalance = amounts.get(rewardUnit) ?? 0n;
    const reserve = input.vaultReserve ?? 2_000_000n;

    // Each action changes the vault differently: a claim pays one reward and
    // records the claimer, a close only flips the flag, a withdrawal empties the
    // reward and leaves the identity NFT (plus the lovelace reserve).
    //
    // The claimer is PREPENDED: the validator builds its expected datum with
    // Aiken's `list.push`, which is `[elem, ..self]`. Appending matched only while
    // the list was empty, so the first claim worked and every later one failed.
    const continuation: CampaignDatum =
      input.action.kind === "claim"
        ? { ...input.datum, claimed: [input.action.claimer, ...input.datum.claimed] }
        : input.action.kind === "close"
          ? { ...input.datum, closed: true }
          : input.datum;

    const continuationValue: Record<string, bigint> = { ...Object.fromEntries(amounts) };
    const payouts: ReturnType<typeof output>[] = [];

    if (input.action.kind === "claim") {
      continuationValue[rewardUnit] = rewardBalance - input.datum.perClaim;
      payouts.push(
        output({
          address: input.payoutAddress,
          value: { [rewardUnit]: input.datum.perClaim },
          label: "payout",
        }),
      );
    } else if (input.action.kind === "withdraw") {
      if (input.datum.reward.kind === "lovelace") {
        continuationValue.lovelace = reserve;
        payouts.push(
          output({
            address: input.payoutAddress,
            value: { lovelace: rewardBalance - reserve },
            label: "creator",
          }),
        );
      } else {
        // Keep every lovelace; the whole token balance goes to the creator.
        delete continuationValue[rewardUnit];
        payouts.push(
          output({
            address: input.payoutAddress,
            value: { [rewardUnit]: rewardBalance },
            label: "creator",
          }),
        );
      }
    }

    for (const [unit, quantity] of Object.entries(continuationValue)) {
      if (quantity <= 0n) delete continuationValue[unit];
    }

    // The validator reads `txInfoSignatories` for the payout rule (and for the
    // creator actions), and "now" from the lower validity bound — both have to be
    // stated explicitly, the evaluator cannot infer them from the payer.
    const signers =
      input.signers ??
      (input.action.kind === "claim"
        ? [input.action.claimer]
        : input.datum.creator.kind === "key"
          ? [input.datum.creator.hash]
          : []);

    return this.builder.build(
      [
        spend.plutus({
          utxo: input.utxo,
          script: {
            code: this.campaignScriptFor(input.policyId, input.vaultReserve ?? 2_000_000n),
            version: LANGUAGE_VERSION,
          },
          redeemer: { data: campaignActionData(input.action) },
          label: "campaign",
        }),
        output({
          address: input.utxo.output.address,
          value: continuationValue,
          datum: { type: "inline", data: campaignDatumData(continuation) },
          label: "campaignContinuation",
        }),
        ...payouts,
        ...(input.extraInputs ?? []).map((utxo) => spend.pubKey({ utxo, label: "holding" })),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        ...this.delegationIntents(input.delegation),
        ...signers.map((keyHash) => guard.pubKey({ keyHash, label: "signer" })),
        validity({ from: Date.now() - 30_000 }),
      ],
      { payer: this.wallet },
    );
  };

  /** Stop the campaign early. Nothing is paid out; the flag makes it observable. */
  closeCampaign = async (input: CreatorActionInput): Promise<BuiltTx> => {
    const nft = input.utxo.output.amount.find((asset) => asset.unit !== "lovelace");
    const lovelace = input.utxo.output.amount.find((asset) => asset.unit === "lovelace");
    if (nft === undefined || lovelace === undefined) {
      throw new Error("The given UTxO is not a campaign vault (missing NFT or lovelace).");
    }

    return this.builder.build(
      [
        spend.plutus({
          utxo: input.utxo,
          script: {
            code: this.campaignScriptFor(input.policyId, input.vaultReserve ?? 2_000_000n),
            version: LANGUAGE_VERSION,
          },
          redeemer: { data: campaignActionData({ kind: "close" }) },
          label: "campaign",
        }),
        output({
          address: input.utxo.output.address,
          value: { lovelace: BigInt(lovelace.quantity), [nft.unit]: BigInt(nft.quantity) },
          datum: { type: "inline", data: campaignDatumData({ ...input.datum, closed: true }) },
          label: "campaignContinuation",
        }),
        ...this.creatorGuard(input.datum),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Take back what is left. The vault keeps its identity NFT plus the lovelace
   * reserve (an NFT-only UTxO would be below the min-UTxO and unspendable), and
   * the creator receives the rest. Only valid after `ends_at` or after `close`.
   */
  withdrawRemaining = async (input: CreatorActionInput): Promise<BuiltTx> => {
    if (input.datum.reward.kind !== "lovelace") {
      throw new Error("Withdrawing a token reward is not implemented yet.");
    }
    if (input.creatorAddress === undefined) {
      throw new Error("withdrawRemaining needs the creator's address.");
    }

    const nft = input.utxo.output.amount.find((asset) => asset.unit !== "lovelace");
    const lovelace = input.utxo.output.amount.find((asset) => asset.unit === "lovelace");
    if (nft === undefined || lovelace === undefined) {
      throw new Error("The given UTxO is not a campaign vault (missing NFT or lovelace).");
    }

    const reserve = input.vaultReserve ?? 2_000_000n;
    const total = BigInt(lovelace.quantity);
    if (total < reserve) throw new Error("The vault holds less than the reserve.");

    return this.builder.build(
      [
        spend.plutus({
          utxo: input.utxo,
          script: {
            code: this.campaignScriptFor(input.policyId, reserve),
            version: LANGUAGE_VERSION,
          },
          redeemer: { data: campaignActionData({ kind: "withdraw" }) },
          label: "campaign",
        }),
        output({
          address: input.utxo.output.address,
          value: { lovelace: reserve, [nft.unit]: BigInt(nft.quantity) },
          datum: { type: "inline", data: campaignDatumData(input.datum) },
          label: "campaignContinuation",
        }),
        output({
          address: input.creatorAddress,
          value: { lovelace: total - reserve },
          label: "creator",
        }),
        ...this.creatorGuard(input.datum),
      ],
      { payer: this.wallet },
    );
  };

  /** Replace the allowlist root. Only before the campaign starts, only once. */
  updateRoot = async (input: CreatorActionInput): Promise<BuiltTx> => {
    if (input.root === undefined) throw new Error("updateRoot needs the new root.");
    if (input.datum.condition.kind !== "allowlist") {
      throw new Error("Only allowlist campaigns publish a root.");
    }

    const nft = input.utxo.output.amount.find((asset) => asset.unit !== "lovelace");
    const lovelace = input.utxo.output.amount.find((asset) => asset.unit === "lovelace");
    if (nft === undefined || lovelace === undefined) {
      throw new Error("The given UTxO is not a campaign vault (missing NFT or lovelace).");
    }

    return this.builder.build(
      [
        spend.plutus({
          utxo: input.utxo,
          script: {
            code: this.campaignScriptFor(input.policyId, input.vaultReserve ?? 2_000_000n),
            version: LANGUAGE_VERSION,
          },
          redeemer: { data: campaignActionData({ kind: "update-root", root: input.root }) },
          label: "campaign",
        }),
        output({
          address: input.utxo.output.address,
          value: { lovelace: BigInt(lovelace.quantity), [nft.unit]: BigInt(nft.quantity) },
          datum: { type: "inline", data: campaignDatumData({ ...input.datum, root: input.root }) },
          label: "campaignContinuation",
        }),
        ...this.creatorGuard(input.datum),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * The delegation certificate the claim proves its eligibility with. `stake` is
   * the claimer's stake key hash; Mesh turns it into the certificate the ledger
   * carries, which is exactly what the validator matches.
   */
  private delegationIntents(delegation: ClaimCampaignInput['delegation']) {
    if (delegation === undefined) return [];
    const stake = { type: "KEY" as const, value: delegation.stakeCredential };

    if (delegation.poolId !== undefined && delegation.drep !== undefined) {
      return [
        certificate.stakeAndVoteDelegation({
          stake,
          pool: delegation.poolId,
          drep: delegation.drep,
        }),
      ];
    }
    if (delegation.poolId !== undefined) {
      return delegation.register === true
        ? [certificate.stakeRegistrationAndDelegation({ stake, pool: delegation.poolId })]
        : [certificate.stakeDelegation({ stake, pool: delegation.poolId })];
    }
    if (delegation.drep !== undefined) {
      // The campaign stores the DRep as a credential (a 28-byte key hash), while
      // Mesh also accepts a bech32 DRep id; pass whichever we were given.
      const drep = /^[0-9a-f]{56}$/i.test(delegation.drep)
        ? { type: "KEY" as const, value: delegation.drep }
        : delegation.drep;
      // A fresh wallet's stake key is not registered yet; registering it in the
      // same certificate is the only way such a wallet can prove a delegation.
      return delegation.register === true
        ? [certificate.voteRegistrationAndDelegation({ stake, drep })]
        : [certificate.voteDelegation({ stake, drep })];
    }
    return [];
  }

  /** A key creator must sign; a script creator is out of scope for these builders. */
  private creatorGuard(datum: CampaignDatum) {
    if (datum.creator.kind !== "key") return [];
    return [guard.pubKey({ keyHash: datum.creator.hash, label: "creator" })];
  }

  /** The campaign UTxO created by a transaction, if it is still unspent. */
  getCampaignUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    return utxos.find((utxo) => utxo.output.amount.some((asset) => asset.unit !== "lovelace"));
  };
}
