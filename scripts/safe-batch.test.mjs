import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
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

/* ethers lives in db/ and website/, not at the repo root. The repo's other
   guard (scripts/airdrop-claim.test.mjs) resolves it the same way, so the
   test works whether it runs from the repo root or from the CI checkout. */
const require = createRequire(import.meta.url);
function loadEthers() {
  for (const base of [import.meta.url, resolve("db", "package.json"), resolve("website", "package.json")]) {
    try {
      return createRequire(base)("ethers");
    } catch {}
  }
  throw new Error("ethers not resolvable — run `npm install` in db/");
}
/* ethers v6 exposes keccak256 and toUtf8Bytes on the module itself. */
const { keccak256, toUtf8Bytes, Interface, parseUnits } = loadEthers();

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
    assert.equal(
      file.meta.createdFromSafeAddress,
      ADDR.safeProtocol,
      "the batch is for the 2-of-3 Safe"
    );
    assert.equal(file.chainId, "56", "BSC mainnet");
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

/* The Safe Transaction Builder decides whether a dropped file is a batch by
   checking for a `meta` object and a `transactions` array. A file missing
   either one is dropped with no error message at all — the owner drops the
   file and nothing happens, which is the worst possible failure mode for a
   signing flow. These assertions are copied from Safe's own code:
   safe-wallet-monorepo/apps/tx-builder/src/lib/storage.ts. */
test("the batch file is shaped the way Safe recognises", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  const out = join(dir, "batch.json");
  try {
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", out],
      { encoding: "utf8" }
    );
    const file = JSON.parse(readFileSync(out, "utf8"));

    /* isSingleBatchFile: 'meta' in file && 'transactions' in file */
    assert.ok("meta" in file, "the file needs a meta object or Safe drops it silently");
    assert.ok("transactions" in file, "the file needs a transactions array or Safe drops it silently");

    /* BatchFile in typings/models.ts: chainId is a string, createdAt is a
       unix timestamp in milliseconds. */
    assert.equal(typeof file.chainId, "string", "chainId must be a string");
    assert.equal(file.chainId, "56", "chainId must be BNB Smart Chain");
    assert.equal(typeof file.createdAt, "number", "createdAt must be unix milliseconds");
    assert.ok(file.createdAt > 1_600_000_000_000, "createdAt looks like milliseconds, not seconds");
    assert.equal(typeof file.meta.name, "string");
    assert.ok(file.meta.name.length > 0, "meta.name must be set");

    /* validateTransactionsInBatch: value must be a string, and the
       contractInputsValues must not contain numbers. */
    for (const t of file.transactions) {
      assert.equal(typeof t.value, "string", "value must be a string");
      for (const v of Object.values(t.contractInputsValues || {})) {
        assert.notEqual(typeof v, "number", "contractInputsValues must not contain numbers");
      }
    }

    /* The checksum is what makes Safe show "this file was modified since it
       was generated". A missing checksum makes Safe display that warning, so
       it has to be present and correct. */
    assert.match(file.meta.checksum, /^0x[0-9a-f]{64}$/i, "the batch needs a checksum");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the checksum survives Safe's own algorithm", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  const out = join(dir, "batch.json");
  try {
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", out],
      { encoding: "utf8" }
    );
    const file = JSON.parse(readFileSync(out, "utf8"));

    /* Safe's checksum.ts: serialise the batch with object keys sorted and
       undefined mapped to null, with meta.name blanked, then keccak256. */
    const replacer = (_k, v) => (v === undefined ? null : v);
    const serialize = (json) => {
      if (Array.isArray(json)) return "[" + json.map(serialize).join(",") + "]";
      if (typeof json === "object" && json !== null) {
        const keys = Object.keys(json).sort();
        let acc = "{" + JSON.stringify(keys, replacer);
        for (const k of keys) acc += serialize(json[k]) + ",";
        return acc + "}";
      }
      return JSON.stringify(json, replacer);
    };
    const { checksum, ...metaWithoutChecksum } = file.meta;
    const serialized = serialize({ ...file, meta: { ...metaWithoutChecksum, name: null } });
    const expected = keccak256(toUtf8Bytes(serialized));
    assert.equal(file.meta.checksum, expected, "the checksum must match Safe's algorithm");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the calls carry names and values, so the UI shows them instead of hex", () => {
  const dir = mkdtempSync(join(tmpdir(), "omc-safe-batch-"));
  const out = join(dir, "batch.json");
  try {
    execFileSync(
      process.execPath,
      [join(TOOLS, "make-safe-batch.cjs"), "--funding", "5000000", "--out", out],
      { encoding: "utf8" }
    );
    const txs = JSON.parse(readFileSync(out, "utf8")).transactions;
    assert.equal(txs[0].contractMethod.name, "setAirdrop");
    assert.equal(txs[0].contractInputsValues.newAirdrop, ADDR.airdrop);
    assert.equal(txs[1].contractMethod.name, "setMarket");
    assert.equal(txs[1].contractInputsValues.m, ADDR.market);
    assert.equal(txs[2].contractMethod.name, "approve");
    assert.equal(txs[2].contractInputsValues.spender, ADDR.staking);
    assert.equal(txs[3].contractMethod.name, "fundRewards");
    /* The displayed amount has to be the amount in the calldata. The Safe
       UI shows contractInputsValues to the second owner, who is checking
       that the batch does what it says; the chain executes the calldata.
       If the two disagree, the person reading the screen is looking at a
       different number from the one that moves the money. */
    const approveIface = new Interface(["function approve(address,uint256)"]);
    const fundIface = new Interface(["function fundRewards(uint256)"]);
    const onChain = approveIface.decodeFunctionData("approve", txs[2].data)[1];
    const onChainFund = fundIface.decodeFunctionData("fundRewards", txs[3].data)[0];
    const expected = parseUnits("5000000", 18);

    assert.equal(onChain, expected, "the approve must move 5,000,000 OMC");
    assert.equal(onChainFund, expected, "the funding must move 5,000,000 OMC");
    assert.equal(
      txs[2].contractInputsValues.value,
      expected.toString(),
      "the displayed approve amount must be the chain amount"
    );
    assert.equal(
      txs[3].contractInputsValues.amount,
      expected.toString(),
      "the displayed funding amount must be the chain amount"
    );
    /* Every named method must carry the ABI inputs the Safe UI needs to
       render it — without them the UI shows a raw hex blob. */
    for (const t of txs) {
      assert.ok(t.contractMethod.inputs?.length, t.contractMethod.name + " needs its ABI inputs");
      for (const inp of t.contractMethod.inputs) {
        assert.ok(inp.name && inp.type && inp.internalType, "each ABI input needs a name, type and internalType");
      }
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

/* The owners sign on their own phones, inside TokenPocket's or Trust's
   built-in browser. That is a different surface from the desktop app, so
   the numbers get written out a second time in docs/safe-mobile-signing.md.
   Two copies of the same batch will drift unless something checks them. */
test("the mobile signing guide quotes the same four calls as the batch file", () => {
  const doc = read("docs/safe-mobile-signing.md");
  const file = JSON.parse(read("contracts/deployments/safe-batch-funding.json"));

  assert.equal(file.transactions.length, 4, "the batch is four calls");

  for (const t of file.transactions) {
    assert.ok(
      doc.includes(t.to),
      "the guide must name the contract " + t.to + " (" + t.contractMethod.name + ")"
    );
    assert.ok(
      doc.includes(t.data),
      "the guide must carry the calldata for " + t.contractMethod.name + " exactly"
    );
  }

  /* the order is the whole point: approve has to land before fundRewards */
  const approveAt = doc.indexOf("approve");
  const fundAt = doc.indexOf("fundRewards");
  assert.ok(approveAt !== -1 && fundAt !== -1, "the guide must name both calls");
  assert.ok(approveAt < fundAt, "approve must come before fundRewards in the guide");
});

test("the mobile ABI files parse and hold exactly the four calls", () => {
  const expected = {
    OMCReferral: ["setAirdrop"],
    OMCStaking: ["fundRewards", "setMarket"],
    OMCToken: ["approve"],
  };

  for (const [name, fns] of Object.entries(expected)) {
    const abi = JSON.parse(read(`contracts/deployments/mobile/abi-${name}.json`));
    assert.ok(Array.isArray(abi), name + " ABI must be an array");
    const got = abi.map((e) => e.name).sort();
    assert.deepEqual(got, [...fns].sort(), name + " ABI must hold exactly " + fns.join(", "));
    for (const e of abi) {
      assert.equal(e.type, "function", "only functions belong in these ABIs");
      assert.ok(e.inputs.length > 0, e.name + " must declare its parameters");
    }
  }
});
