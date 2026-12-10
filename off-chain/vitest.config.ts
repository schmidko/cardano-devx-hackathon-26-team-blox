import { defineConfig } from "vitest/config";

/**
 * The integration suites talk to one shared Yaci devnet: its faucet handles one
 * topup at a time, and two suites funding wallets concurrently make it answer
 * 500 "Topup failed". Running test files one after another keeps the devnet
 * interaction deterministic; the unit suites are milliseconds, so the cost is
 * negligible next to the gift-card E2E.
 */
export default defineConfig({
  test: {
    fileParallelism: false,
  },
});
