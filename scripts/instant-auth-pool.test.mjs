#!/usr/bin/env node
/**
 * Guards for the OMCInstantClaim pool balance gate.
 *
 * OMCInstantClaim.MAX_ENTRIES_TOTAL is 1,000,000 but its actual pool is
 * 100,000 OMC = 5,000 entries, and the contract has no poolRemaining() or
 * pool-empty revert. The ticket issuer must never sign an entry the pool
 * cannot pay, or the user's own claim transaction reverts at token.transfer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ic = require(path.join(ROOT, "website/api/_lib/instant-claim.js"));

const UNIT = 10n ** 18n;
const FULL_POOL = 100_000n * UNIT;

test("live pool balance maps to payable entries at 20 OMC each", () => {
  assert.equal(ic.poolEntriesFromBalance(FULL_POOL), 5000);
  assert.equal(ic.poolEntriesFromBalance(20n * UNIT), 1);
  assert.equal(ic.poolEntriesFromBalance(19n * UNIT), 0);
  assert.equal(ic.poolEntriesFromBalance(0n), 0);
});

test("ticket is capped by the live pool, not by MAX_ENTRIES_TOTAL", () => {
  const case1 = ic.computeEntries({ earned: 10, claimed: 0, poolBalanceWei: FULL_POOL });
  assert.deepEqual(case1, { poolEntries: 5000, exhausted: false, remaining: 10 });

  const case2 = ic.computeEntries({ earned: 10, claimed: 0, poolBalanceWei: 60n * UNIT });
  assert.deepEqual(case2, { poolEntries: 3, exhausted: false, remaining: 3 });

  const case3 = ic.computeEntries({ earned: 5, claimed: 2, poolBalanceWei: 20n * UNIT });
  assert.deepEqual(case3, { poolEntries: 1, exhausted: false, remaining: 1 });
});

test("exhausted pool is reported as a business state, not a signed ticket", () => {
  const r = ic.computeEntries({ earned: 10, claimed: 0, poolBalanceWei: 0n });
  assert.equal(r.exhausted, true);
  assert.equal(r.remaining, 0);
  const src = fs.readFileSync(path.join(ROOT, "website/api/airdrop/instant-auth.js"), "utf8");
  assert.match(src, /POOL_EXHAUSTED/);
  assert.match(src, /USE_LEGACY.*POOL_EXHAUSTED.*200/);
});

test("per-wallet cap still applies when the pool is deep", () => {
  const r = ic.computeEntries({ earned: 10, claimed: 4, poolBalanceWei: FULL_POOL });
  assert.equal(r.remaining, 6);
  const r2 = ic.computeEntries({ earned: 10, claimed: 10, poolBalanceWei: FULL_POOL });
  assert.equal(r2.remaining, 0);
  assert.equal(r2.exhausted, false);
});
