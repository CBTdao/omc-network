#!/usr/bin/env node
/**
 * Guards for scripts/airdrop-ledger.mjs — the tool that turns the frozen ledger
 * into the Merkle root the claim contract is deployed with.
 *
 * The pinned root below was cross-checked against merkletreejs
 * (`{ sortPairs: true }`, the construction contracts/tools/verify-merkle.mjs
 * already proved against the compiled contract on an EVM). If this file ever
 * computes a different root for the same four wallets, the claim contract would
 * reject every proof, so drift has to fail here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLedger, checkLedger, leafOf, verifyProof, normalizeRows } from "./airdrop-ledger.mjs";

const FIXTURE = [
  { address: "0x1111111111111111111111111111111111111111", entries: 5 },
  { address: "0x2222222222222222222222222222222222222222", entries: 10 },
  { address: "0x3333333333333333333333333333333333333333", entries: 2 },
  { address: "0x4444444444444444444444444444444444444444", entries: 8 },
];

const EXPECTED_ROOT = "0x586800b67f604de9a36e8ced77587eb4839b6f90d64fad994586399410bf1524";

test("root is stable and matches the cross-checked merkletreejs construction", () => {
  const doc = buildLedger(FIXTURE, "fixture");
  assert.equal(doc.root, EXPECTED_ROOT);
  assert.equal(doc.totals.wallets, 4);
  assert.equal(doc.totals.totalEntries, 25);
  assert.equal(doc.totals.totalOmc, 500);
  assert.deepEqual(doc.totals.histogram, { 2: 1, 5: 1, 8: 1, 10: 1 });
});

test("the root depends on the set of allocations, not on export order", () => {
  const shuffled = [FIXTURE[2], FIXTURE[0], FIXTURE[3], FIXTURE[1]];
  assert.equal(buildLedger(shuffled, "fixture").root, EXPECTED_ROOT);
});

test("every proof verifies against the root", () => {
  const doc = buildLedger(FIXTURE, "fixture");
  for (const [address, claim] of Object.entries(doc.claims)) {
    const leaf = leafOf(address, claim.e);
    assert.equal(verifyProof(leaf, claim.p, doc.root), true, `proof failed for ${address}`);
  }
});

test("a proof does not verify for a different entry count", () => {
  const doc = buildLedger(FIXTURE, "fixture");
  const claim = doc.claims["0x1111111111111111111111111111111111111111"];
  assert.equal(verifyProof(leafOf("0x1111111111111111111111111111111111111111", 6), claim.p, doc.root), false);
});

test("checkLedger accepts a good file and reports the totals", () => {
  const doc = buildLedger(FIXTURE, "fixture");
  const res = checkLedger(doc);
  assert.equal(res.ok, true, res.problems.join("; "));
  assert.equal(res.wallets, 4);
  assert.equal(res.totalEntries, 25);
});

test("checkLedger rejects a tampered proof", () => {
  const doc = buildLedger(FIXTURE, "fixture");
  const first = Object.keys(doc.claims)[0];
  doc.claims[first].p = [];
  const res = checkLedger(doc);
  assert.equal(res.ok, false);
  assert.ok(res.problems.some((p) => /proof fails/.test(p)), res.problems.join("; "));
});

test("duplicate addresses are refused instead of summed", () => {
  assert.throws(
    () => normalizeRows([FIXTURE[0], FIXTURE[0]]),
    /duplicate address/
  );
});

test("the per-wallet cap is enforced", () => {
  assert.throws(
    () => normalizeRows([{ address: FIXTURE[0].address, entries: 11 }]),
    /cap is 10/
  );
  assert.throws(
    () => normalizeRows([{ address: FIXTURE[0].address, entries: 0 }]),
    /positive integer/
  );
});

test("a ledger larger than the pool is a valid tree: the pool is a claim-time gate", () => {
  /* 100,001 wallets x 10 entries = 1,000,010 entries, past the 1,000,000
     slots. OMCAirdrop.claim() pays the first 1,000,000 entries claimed and
     reverts after that, so the tree commits the full ledger. */
  const rows = Array.from({ length: 100001 }, (_, i) => ({
    address: "0x" + (i + 1).toString(16).padStart(40, "0"),
    entries: 10,
  }));
  const clean = normalizeRows(rows);
  assert.equal(clean.length, 100001);
  const total = clean.reduce((a, r) => a + r.entries, 0);
  assert.equal(total, 1000010);
  assert.ok(total > 1000000);
});

test("malformed addresses are refused", () => {
  assert.throws(() => normalizeRows([{ address: "0x1234", entries: 5 }]), /bad address/);
});

test("an empty ledger does not silently produce a usable root", () => {
  const res = checkLedger({ root: "0x" + "00".repeat(32), totals: { totalEntries: 0, totalOmc: 0 }, claims: {} });
  assert.equal(res.ok, false);
  assert.ok(res.problems.some((p) => /no claims/.test(p)));
});
