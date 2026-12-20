import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * Guards for the Safe batch tooling:
 *   contracts/tools/safe-tx-calldata.cjs      — prints the four calls
 *   contracts/tools/make-safe-batch.cjs        — writes the Safe-importable file
 *   contracts/tools/rehearse-safe-batch.cjs   — dry run against the chain
 *   contracts/tools/verify-safe-batch.cjs     — read-only check after signing
 *
 * The batch is the one part of the launch that a single person cannot finish
 * alone: the Safe is 2-of-3, so it has to be signed by the owners, on a
 * machine this agent never touches. What can be guarded here is that the
 * numbers are right and that the file the owners import says exactly what the
 * rehearsal proved.
 *
 * The failure these guard against is concrete. `fundRewards` pulls with
 * `transferFrom(msg.sender)`, so it only works when the Safe itself both
 * holds the OMC and has approved the staking contract — and it only works if
 * the approve is in the same batch, before it. A batch with the two calls
 * swapped, or with the funding coming from a Safe that holds no OMC, looks
 * perfectly plausible on a screen and costs a redeploy-free but permanently
 * broken reward pool.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS = join(root, "contracts", "tools");
const read = (p) => readFileSync(join(root, p), "utf8");

const ADDR = {
  token: "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B",
  staking: "0x4349e4011425Bcc68582021E848f75368cFe4287",
  referral: "0x849195E35B62558436644262B568C3D1F9249Dc0",
  airdrop: "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6",
  market: "0x996289D03FDFC945CaEfD914378183BdFAFa14FB",
  safeProtocol: "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
};

const FUNDING = 5_000_000n;
const FUNDING_WEI = 5_000_000n * 10n ** 18n;

test("the four Safe tools exist", () => {
  for (const f of [
    "safe-tx-calldata.cjs",
    "make-safe-batch.cjs",
    "rehearse-safe-batch.cjs",
    "verify-safe-batch.cjs",
  ]) {
    assert.ok(existsSync(join(TOOLS, f)), "contracts/tools/" + f + " must exist");
  }
});

test("the calldata printer names every call the batch needs", () => {
  const out = execFileSync(
    process.execPath,
    [join(TOOLS, "safe-tx-calldata.cjs"), "--funding", "5000000"],
    { encoding: "utf8" }
  );
  assert.match(out, /OMCReferral\.setAirdrop/);
  assert.match(out, /OMCStaking\.setMarket/);
  assert.match(out, /OMCToken\.approve/);
  assert.match(out, /OMCStaking\.fundRewards/);
  assert.match(out, /5000000 OMC/);
});

test("the printed calldata targets the deployed contracts", () => {
  const out = execFileSync(
    process.execPath,
    [join(TOOLS, "safe-tx-calldata.cjs"), "--funding", "5000000"],
    { encoding: "utf8" }
  ).toLowerCase();
  /* The addresses are embedded in the calldata without the 0x prefix, so
     compare the bare hex. */
  assert.ok(out.includes(ADDR.airdrop.toLowerCase().slice(2)), "setAirdrop must carry the real airdrop address");
  assert.ok(out.includes(ADDR.market.toLowerCase().slice(2)), "setMarket must carry the real market address");
  assert.ok(out.includes(ADDR.staking.toLowerCase().slice(2)), "the calls must target the deployed staking contract");
  assert.ok(out.includes(ADDR.safeProtocol.toLowerCase().slice(2)), "the owner must be the real Safe");
});

test("the batch file carries four ordered transactions", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  const out = join(dir, "batch.json");
  try {
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", out],
      { encoding: "utf8" }
    );
    const file = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(file.transactions.length, 4, "the batch is four calls, not three or five");
    assert.equal(file.safe, ADDR.safeProtocol, "the batch is for the 2-of-3 Safe");
    assert.equal(file.chainId, 56, "BSC mainnet");
    assert.equal(file.transactions[0].to, ADDR.referral);
    assert.equal(file.transactions[1].to, ADDR.staking);
    assert.equal(file.transactions[2].to, ADDR.token, "approve goes to the token");
    assert.equal(file.transactions[3].to, ADDR.staking, "fundRewards goes to the staking contract");
    for (const t of file.transactions) {
      assert.equal(t.value, "0");
      assert.match(t.data, /^0x[0-9a-f]+$/i, "each call needs a plain data payload");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the approve sits before fundRewards — the order is the whole point", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  const out = join(dir, "batch.json");
  try {
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", out],
      { encoding: "utf8" }
    );
    const txs = JSON.parse(readFileSync(out, "utf8")).transactions;

    /* approve(staking, 5M) then fundRewards(5M): the selector for approve is
       0x095ea7b3 and for fundRewards is 0x93707a19. fundRewards calls
       token.transferFrom(msg.sender, ...) with msg.sender == the Safe, so
       without the approve already on chain it reverts with
       "OMC: insufficient allowance". */
    const approve = txs.find((t) => t.data.startsWith("0x095ea7b3"));
    const fund = txs.find((t) => t.data.startsWith("0x93707a19"));
    assert.ok(approve, "the batch must contain an approve");
    assert.ok(fund, "the batch must contain a fundRewards");
    assert.ok(
      txs.indexOf(approve) < txs.indexOf(fund),
      "approve has to land before fundRewards, or the funding reverts"
    );

    /* both must name the same 5,000,000 OMC amount, as one ABI word */
    const word = BigInt(FUNDING_WEI).toString(16).padStart(64, "0");
    assert.ok(approve.data.includes(word), "approve must be for 5,000,000 OMC");
    assert.ok(fund.data.includes(word), "fundRewards must be for 5,000,000 OMC");

    /* the approve must name the staking contract as spender */
    assert.ok(approve.data.includes(ADDR.staking.toLowerCase().slice(2)), "approve spender must be the staking contract");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the funding amount is a parameter, and 5,000,000 is what the batch ships", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  try {
    const a = join(dir, "a.json");
    const b = join(dir, "b.json");
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "1234567", "--out", a],
      { encoding: "utf8" }
    );
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", b],
      { encoding: "utf8" }
    );
    const ta = JSON.parse(readFileSync(a, "utf8")).transactions.find((t) => t.data.startsWith("0x93707a19"));
    const tb = JSON.parse(readFileSync(b, "utf8")).transactions.find((t) => t.data.startsWith("0x93707a19"));
    assert.notEqual(ta.data, tb.data, "the amount must actually change the calldata");

       const expected = BigInt(FUNDING_WEI).toString(16).padStart(64, "0");
    assert.ok(tb.data.includes(expected), "the shipped batch funds 5,000,000 OMC");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the rehearsal and the verifier refuse to sign or send anything", () => {
  for (const f of ["rehearse-safe-batch.cjs", "verify-safe-batch.cjs", "make-safe-batch.cjs"]) {
    const src = readFileSync(join(TOOLS, f), "utf8");
    assert.ok(
      !/sendTransaction|privateKey|signTransaction|getSigner\(/.test(src),
      f + " must not be able to sign or send — the Safe owners do that"
    );
  }
});

test("the runbook records the funding decision and the batch order", () => {
  const doc = read("docs/tge-closeout-2026-12-31.md");
  assert.match(doc, /5,000,000 OMC/, "the runbook must state the amount that was decided");
  assert.match(doc, /approve[\s\S]{0,400}fundRewards/, "the runbook must state the ordering");
  assert.match(doc, /safe-batch-funding\.json/, "the runbook must point at the batch file");
});
