#!/usr/bin/env node
/**
 * End-to-end demonstration of the three off-chain PQ capabilities.
 *   node ai-tools-service/pq-service/demo.mjs
 *
 * Uses ephemeral in-memory keys and a temporary queue. Nothing is written to
 * the repository, no chain transaction is sent, no key is printed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pqModule, signTicket, verifyTicket, makeReceipt, signReceipt, verifyReceiptChain } from "./receipt.mjs";
import { submitBatchTask, runTask, submitProofTask, createQueue, verifyTaskResult } from "./task-queue.mjs";

const pq = await pqModule();
const keys = pq.keygen("ML-DSA-65");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-pq-demo-"));
const queue = createQueue(dir);

// 1 — dual-signed ticket (ECDSA hook shown but not required for the demo)
const ticket = await signTicket(
  { jobId: 1, specHash: "0x" + "a".repeat(64), tier: 1 },
  { secretKey: keys.secretKey },
);
const ticketCheck = await verifyTicket(ticket, { trustedPublicKey: keys.publicKey });

// 2 — receipt chain
const entries = [];
for (let i = 1; i <= 3; i++) {
  const r = makeReceipt({
    jobId: 1, seq: i,
    prevHash: i === 1 ? "0".repeat(64) : entries[i - 2].hash,
    resultHash: "b".repeat(64),
    meter: { units: i, unit: "receipt" },
    keyId: "demo-node",
  });
  entries.push(await signReceipt(r, keys.secretKey));
}
const receiptCheck = await verifyReceiptChain(entries, { trustedPublicKey: keys.publicKey });

// 3 — batch verification as a billable task
const batchKeys = pq.keygen("ML-DSA-44");
const items = [0, 1, 2, 3].map((i) => ({
  id: i,
  payload: pq.signAuthorization({ kind: "demo", i }, batchKeys.secretKey, "ML-DSA-44"),
}));
const batchTask = submitBatchTask(queue, {
  items,
  scheme: "ML-DSA-44",
  trustedPublicKey: Buffer.from(batchKeys.publicKey).toString("base64url"),
});
const batchRun = await runTask(queue, batchTask.id);
const batchRecheck = await verifyTaskResult(queue, batchTask.id);

// 4 — proof-of-execution task
const proofTask = submitProofTask(queue, {
  model: "demo-model", inputHash: "c".repeat(64), steps: 3,
  witness: ["state-1", "state-2", "state-3"],
});
const proofRun = await runTask(queue, proofTask.id);

console.log("OMC off-chain PQ demo");
console.log("  ticket verified      :", ticketCheck.ok);
console.log("  receipts verified    :", receiptCheck.ok, "(" + receiptCheck.checked + " entries)");
console.log("  batch task           :", batchRun.status, "verified " + batchRun.result.verified + "/" + batchRun.result.count);
console.log("  batch digest stable  :", batchRecheck.ok);
console.log("  proof task           :", proofRun.status, "root " + proofRun.result.traceRoot.slice(0, 12) + "…");
console.log("  task specHash        :", proofRun.specHash.slice(0, 32) + "…");
fs.rmSync(dir, { recursive: true, force: true });
