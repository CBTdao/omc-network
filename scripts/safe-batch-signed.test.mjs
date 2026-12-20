import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * The signed proposal, the way the owners will actually see it.
 *
 * The Safe is 2-of-3, so the second owner signs on their own phone. What
 * this guards is the half of the job that happens before that: that the
 * batch is offered to the right queue, in the shape the Safe app reads,
 * with a signature the service accepts.
 *
 * Getting this wrong is quiet. A proposal posted without a signature does
 * not appear in the Safe app's queue at all: the app reads the Safe Queue
 * Service, and the Transaction Service only hands its proposals over once
 * they are trusted, which happens when the first confirmation arrives. So
 * an unsigned proposal is a proposal nobody sees. The Queue Service says
 * it itself: "The first signature determines the proposer and can come
 * from a Safe owner".
 *
 * These tests read the code rather than the network, so they run offline
 * and keep holding when the services are down. The live check that the
 * queue really shows the batch is a separate, manual one.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS = join(root, "contracts", "tools");
const read = (p) => readFileSync(join(root, p), "utf8");

const TOOL = read("contracts/tools/propose-safe-batch-signed.cjs");

test("the proposal goes to the Safe Queue Service, the queue the app reads", () => {
  assert.match(TOOL, /api\.safe\.global\/queue\/api\/v1/);
  /* The Queue Service is a different host from the Transaction Service.
     Posting to the wrong one is the mistake that makes a proposal
     invisible. */
  assert.doesNotMatch(TOOL, /tx-service/);
});

test("the proposal carries a signature, because an unsigned one is never seen", () => {
  assert.match(TOOL, /signatures:\s*\[compact\]/);
  /* The signature is over the Safe's own hash, taken from the chain. */
  assert.match(TOOL, /await safe\.getTransactionHash\(/);
  /* And the local EIP-712 reproduction has to agree with it, or the
     signature is over the wrong number and every owner gets GS026. */
  assert.match(TOOL, /onChain\.toLowerCase\(\) !== local\.toLowerCase\(\)/);
});

test("the typehashes are the ones Safe 1.3.0 uses", () => {
  /* Taken from GnosisSafe.sol. A single wrong character produces a
     different hash that the service refuses. */
  assert.match(
    TOOL,
    /0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218/
  );
  assert.match(
    TOOL,
    /0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8/
  );
});

test("the signing key comes from a file and is never printed", () => {
  assert.match(TOOL, /--key-file/);
  assert.match(TOOL, /OMC_SAFE_OWNER_KEY_FILE/);
  /* The key must not end up in the request body, in a log line, or in the
     repository. */
  assert.doesNotMatch(TOOL, /console\.log\([^)]*privateKey/);
  assert.doesNotMatch(TOOL, /console\.log\([^)]*\b(wallet|privateKey|secret)\b[^)]*\.key\b/);
  /* Only the signature leaves the machine. */
  assert.match(TOOL, /signatures:\s*\[compact\]/);
});

test("the key must belong to an owner of this Safe", () => {
  assert.match(TOOL, /this key is not an owner of the Safe/);
});

test("the note is plain text and says what the batch does", () => {
  assert.match(TOOL, /notes:\s*NOTE/);
  assert.match(TOOL, /reward pool/);
  /* The note is public and permanent, so it must not carry a template
     placeholder. */
  assert.doesNotMatch(TOOL, /NOTE\s*=\s*`[^`]*\$\{/);
});

test("the tool cannot execute the batch on its own", () => {
  /* It proposes. The owners confirm and execute. A tool that could send
     the transaction would be a tool that could move 5,000,000 OMC. */
  assert.doesNotMatch(TOOL, /execTransaction/);
  assert.doesNotMatch(TOOL, /sendTransaction/);
  assert.doesNotMatch(TOOL, /privateKeyToAccount/);
});

test("the packed encoding is the one Safe 1.3.0 reads", () => {
  assert.match(TOOL, /operation \| to \| value \| data length \| data/);
  /* The batch must decode back to itself before it is offered. */
  assert.match(TOOL, /does not decode back to itself/);
});

test("the execute tool signs and executes without touching the key in the clear", () => {
  const tool = read("contracts/tools/execute-safe-batch.cjs");
  /* The key comes from a file. A key on a command line or in a request body
     ends up in shell history and in logs. */
  assert.match(tool, /--key-file/);
  assert.match(tool, /OMC_SAFE_OWNER_KEY_FILE/);
  /* Only the signature leaves the process. */
  assert.match(tool, /signature: compact/);
  /* The batch it executes is the batch that was reviewed: the Safe's own
     hash, reproduced offline, and the Safe's current nonce. */
  assert.match(tool, /await safe\.getTransactionHash\(/);
  assert.match(tool, /onChain\.toLowerCase\(\) !== local\.toLowerCase\(\)/);
  /* Safe rejects signatures that are not in ascending owner order (GS026),
     so the order is by address, not by who signed first. */
  assert.match(tool, /ascending owner order/);
  /* And it never runs against a key that is not one of the Safe's owners. */
  assert.match(tool, /this key is not an owner of the Safe/);
});

test("the execute tool sends the signatures in the byte order Safe reads", () => {
  const tool = read("contracts/tools/execute-safe-batch.cjs");
  /* Safe 1.3.0's signatureSplit reads {r}{s}{v} — v last — which is the
     layout the Transaction Service already stores. An earlier version of
     this script rewrote the order and every execution failed with GS026
     after the owners had both signed. */
  assert.doesNotMatch(
    tool,
    /sig\.slice\(2,\s*130\)\s*\+\s*sig\.slice\(0,\s*2\)/
  );
  /* The blob is the stored signatures, unchanged. */
  assert.match(
    tool,
    /\.map\(\(s\) => s\.signature\.replace\(\/\^0x\/, ""\)\.toLowerCase\(\)\)/
  );
  /* And the bundle is checked against the contract's own decoder with an
     eth_call before it is sent, so a wrong bundle costs nothing rather
     than a transaction that does nothing. */
  assert.match(tool, /checkNSignatures/);
  assert.match(tool, /the contract accepts this signature bundle/);
  assert.match(tool, /nothing was sent/);
});
