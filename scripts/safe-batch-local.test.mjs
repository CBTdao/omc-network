import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * The Safe batch, end to end on a local chain.
 *
 * The Safe is 2-of-3, so the owners sign it themselves, on their own
 * phones. What can be guarded here is that the thing they are signing
 * actually works — and that is not something the chain can tell us, because
 * the BSC public nodes ignore state overrides: an eth_call cannot observe
 * the approve that sits inside the same batch, so the funding always looks
 * like it would fail.
 *
 * So the batch is run against a throwaway local chain with the real
 * contracts: Safe 1.3.0 (compiled from Safe's own tagged sources), the
 * real MultiSend, the real token, the real staking contract. Two owner
 * keys sign and the Safe executes the batch through execTransaction — the
 * same path it will take on BSC. Nothing is mocked, so a mismatch in the
 * packed encoding shows up here as a revert.
 *
 * What it has caught so far:
 *   - the safeTxHash is the Safe's own number, not a local reproduction:
 *     getTransactionHash returns the hash, so hashing its calldata again
 *     produces a different value and every signature is rejected (GS026)
 *   - owner signatures must be in ascending owner-address order
 *   - the allowance ends at zero, because fundRewards draws it down
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS = join(root, "contracts", "tools");
const read = (p) => readFileSync(join(root, p), "utf8");

test("the Safe batch executes end to end on a local chain", () => {
  const out = execFileSync(
    process.execPath,
    [join(TOOLS, "prove-safe-batch-local.cjs")],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000 }
  );

  assert.match(out, /executed, gas \d+, status 1/, "the batch must execute successfully");
  assert.match(out, /staking\.rewardLiquidity 5000000\.0 OMC/, "the pool must hold 5,000,000 OMC");
  assert.match(out, /every slot the launch needs is filled/);
  assert.match(out, /The batch is sound/);
});

test("the Safe artefacts are built from Safe's own 1.3.0 sources", () => {
  const build = read("contracts/tools/build-gnosis-safe.cjs");
  assert.match(build, /safe-smart-account/, "the Safe sources come from Safe's repository");
  assert.match(build, /v1\.3\.0/, "pinned to the version this Safe runs");
  /* the local rehearsal must not depend on the network for the contracts */
  const proof = read("contracts/tools/prove-safe-batch-local.cjs");
  assert.match(proof, /GnosisSafeProxy/, "the Safe is deployed through a proxy, as on mainnet");
  assert.match(proof, /MultiSendCallOnly/, "the batch uses Safe's call-only MultiSend");
  assert.match(proof, /getTransactionHash/, "the hash comes from the Safe itself");
});

test("the rehearsal signs with two keys and executes through execTransaction", () => {
  const proof = read("contracts/tools/prove-safe-batch-local.cjs");
  assert.match(proof, /execTransaction/, "the batch goes through the Safe, not around it");
  /* owner signatures must be ordered by owner address; Safe rejects the
     batch otherwise (GS026) */
  assert.match(proof, /ascending owner order|sort\(/, "signatures must be sorted by owner address");
  /* the rehearsal must not be able to touch a real network */
  assert.ok(
    !/bsc-dataseed|binance\.org|1rpc\.io|drpc\.org/.test(proof),
    "the local rehearsal must not reach a public BSC node"
  );
});

test("the proposal tool assembles the batch the same way the rehearsal does", () => {
  const propose = read("contracts/tools/propose-safe-batch.cjs");
  assert.match(propose, /multiSend\(bytes/, "the batch is one MultiSend transaction");
  assert.match(propose, /0x40A2aCCbd92BCA938b02010E17A5b8929b49130D/, "Safe 1.3.0's call-only MultiSend");
  /* the packing is the whole point: operation(1) to(20) value(32) len(32) data */
  assert.match(propose, /Uint8Array\.of\(operation\)/, "operation is one byte");
  assert.match(propose, /zeroPadValue/, "value and length are 32 bytes each");
  /* it must refuse to propose a batch whose encoding does not round-trip */
  assert.match(propose, /round-trip/, "the encoding is checked before anything is proposed");
  assert.match(propose, /refusing to propose/);
  /* and it must not be able to sign or send */
  assert.ok(
    !/sendTransaction|privateKey|signTransaction/.test(propose),
    "the proposal tool must not sign or send — the owners do that"
  );
});
