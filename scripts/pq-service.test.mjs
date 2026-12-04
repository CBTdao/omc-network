/**
 * Guards for the off-chain post-quantum compute services.
 *
 * These run real ML-DSA (FIPS 204) operations, not mocks. If a signature path
 * silently degrades to a stub, these tests fail.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

import {
  canonical, sha256Hex, pqModule,
  signTicket, verifyTicket,
  makeReceipt, signReceipt, verifyReceiptChain, appendReceipt, readReceipts,
  runBatchVerify, verifyBatchResult, merkleRoot, batchDigest, batchSpecHash,
  createProofTask, generateProof, verifyProof, taskSpecHash,
  createQueue, submitBatchTask, submitProofTask, runTask, readTask, listTasks, verifyTaskResult,
} from "../ai-tools-service/pq-service/index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("canonical JSON is deterministic and recursive", () => {
  assert.equal(canonical({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(canonical({ a: [3, { z: 1, y: 2 }] }), '{"a":[3,{"y":2,"z":1}]}');
  assert.equal(canonical({ x: 1 }), canonical({ x: 1 }));
});

test("sha256 of canonical form is stable", () => {
  assert.equal(sha256Hex({ a: 1 }), sha256Hex({ a: 1 }));
});

test("job ticket: real ML-DSA signature verifies with pinned key", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-65");
  const ticket = { jobId: 7, specHash: "0xabc", tier: 1 };
  const env = await signTicket(ticket, { secretKey: keys.secretKey });
  const r = await verifyTicket(env, { trustedPublicKey: keys.publicKey });
  assert.equal(r.ok, true);
  assert.equal(env.alg, "OMC-TICKET-V1");
});

test("job ticket: tampering, wrong key and missing verifier fail closed", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-65");
  const other = pq.keygen("ML-DSA-65");
  const ticket = { jobId: 9, specHash: "0xdef" };
  const env = await signTicket(ticket, { secretKey: keys.secretKey });

  const tampered = structuredClone(env);
  tampered.ticket.jobId = 10;
  assert.equal((await verifyTicket(tampered, { trustedPublicKey: keys.publicKey })).code, "TICKET_TAMPERED");

  assert.equal((await verifyTicket(env, { trustedPublicKey: other.publicKey })).code, "PQ_SIGNATURE");

  const withEcdsa = await signTicket(ticket, { secretKey: keys.secretKey, ecdsa: { signature: "sig" } });
  assert.equal((await verifyTicket(withEcdsa, { trustedPublicKey: keys.publicKey })).code, "ECDSA_VERIFIER_MISSING");
  const accepted = await verifyTicket(withEcdsa, {
    trustedPublicKey: keys.publicKey,
    verifyEcdsa: async (_t, e) => e.signature === "sig",
  });
  assert.equal(accepted.ok, true);
  const rejected = await verifyTicket(withEcdsa, {
    trustedPublicKey: keys.publicKey,
    verifyEcdsa: async () => false,
  });
  assert.equal(rejected.code, "ECDSA_SIGNATURE");
});

test("receipt chain: sequence, linkage and signature all verified", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-65");
  const entries = [];
  let prev = "0".repeat(64);
  for (let i = 1; i <= 3; i++) {
    const receipt = makeReceipt({
      jobId: 12, seq: i, prevHash: prev, resultHash: "a".repeat(64),
      meter: { units: i, unit: "inference" }, keyId: "node-1",
    });
    const e = await signReceipt(receipt, keys.secretKey);
    entries.push(e);
    prev = e.hash;
  }
  const ok = await verifyReceiptChain(entries, { trustedPublicKey: keys.publicKey });
  assert.equal(ok.ok, true);
  assert.equal(ok.checked, 3);

  const reordered = [entries[0], entries[2], entries[1]];
  assert.equal((await verifyReceiptChain(reordered, { trustedPublicKey: keys.publicKey })).code, "SEQ_GAP");

  const edited = structuredClone(entries);
  edited[1].receipt.meter.units = 99;
  assert.equal((await verifyReceiptChain(edited, { trustedPublicKey: keys.publicKey })).code, "RECEIPT_TAMPERED");

  const droppedLink = structuredClone(entries);
  droppedLink[1].receipt.prevHash = "b".repeat(64);
  assert.equal((await verifyReceiptChain(droppedLink, { trustedPublicKey: keys.publicKey })).code, "CHAIN_BREAK");

  const other = pq.keygen("ML-DSA-65");
  assert.equal((await verifyReceiptChain(entries, { trustedPublicKey: other.publicKey })).code, "PQ_SIGNATURE");
});

test("receipts can be appended to and read from an append-only file", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-65");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-pq-"));
  const file = path.join(dir, "receipts.jsonl");
  const e = await signReceipt(makeReceipt({
    jobId: 1, seq: 1, resultHash: "c".repeat(64), meter: { units: 1, unit: "batch" }, keyId: "k",
  }), keys.secretKey);
  appendReceipt(file, e, fs);
  appendReceipt(file, e, fs);
  assert.equal(readReceipts(file, fs).length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("batch verification: real signatures, Merkle commitment, tamper detection", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-44");
  const items = [];
  for (let i = 0; i < 4; i++) {
    items.push({
      id: i,
      payload: pq.signAuthorization({ kind: "test", i }, keys.secretKey, "ML-DSA-44"),
    });
  }
  const result = await runBatchVerify(items, {
    scheme: "ML-DSA-44", trustedPublicKey: keys.publicKey,
  });
  assert.equal(result.count, 4);
  assert.equal(result.verified, 4);
  assert.match(result.root, /^[0-9a-f]{64}$/);
  assert.equal(result.digest, batchDigest(result.root, 4, "ML-DSA-44"));
  assert.match(batchSpecHash(result), /^omc-pq\/batch\/v1\|/);
  assert.equal((await verifyBatchResult(result, items, { trustedPublicKey: keys.publicKey })).ok, true);

  const bad = structuredClone(result);
  bad.root = "f".repeat(64);
  assert.equal((await verifyBatchResult(bad, items, { trustedPublicKey: keys.publicKey })).code, "ROOT_MISMATCH");

  const other = pq.keygen("ML-DSA-44");
  assert.equal((await runBatchVerify(items, { scheme: "ML-DSA-44", trustedPublicKey: other.publicKey })).verified, 0);
});

test("merkle root handles single and odd leaf counts", () => {
  const one = merkleRoot(["a".repeat(64)]);
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.notEqual(merkleRoot(["a".repeat(64), "b".repeat(64)]), one);
  assert.match(merkleRoot(["a".repeat(64), "b".repeat(64), "c".repeat(64)]), /^[0-9a-f]{64}$/);
});

test("proof-of-execution task: valid proof verifies, tampering fails", () => {
  const inputHash = "1".repeat(64);
  const witness = ["step-a", "step-b", "step-c"];
  const task = createProofTask({ model: "m", inputHash, steps: 3 });
  const proof = generateProof(task, witness);
  task.outputHash = proof.finalHash;

  assert.equal(verifyProof(proof).ok, true);
  assert.match(taskSpecHash(task), /^omc-pq\/stark\/v1\|/);

  const wrong = structuredClone(proof);
  wrong.states[1] = "f".repeat(64);
  assert.equal(verifyProof(wrong).code, "CHAIN_MISMATCH");

  const badRoot = structuredClone(proof);
  badRoot.traceRoot = "0".repeat(64);
  assert.equal(verifyProof(badRoot).code, "ROOT_MISMATCH");

  const badOutput = structuredClone(proof);
  badOutput.task.outputHash = "e".repeat(64);
  assert.equal(verifyProof(badOutput).code, "OUTPUT_MISMATCH");
});

test("task queue: batch and proof tasks run, persist and recheck", async () => {
  const pq = await pqModule();
  const keys = pq.keygen("ML-DSA-44");
  const pub = Buffer.from(keys.publicKey).toString("base64url");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-pq-queue-"));
  const queue = createQueue(dir);

  const items = [0, 1, 2].map((i) => ({
    id: i,
    payload: pq.signAuthorization({ kind: "queue-test", i }, keys.secretKey, "ML-DSA-44"),
  }));
  const b = submitBatchTask(queue, { items, trustedPublicKey: pub });
  assert.equal(b.status, "queued");
  const bDone = await runTask(queue, b.id);
  assert.equal(bDone.status, "done");
  assert.equal(bDone.result.verified, 3);
  assert.match(bDone.specHash, /^omc-pq\/batch\/v1\|/);
  assert.equal((await verifyTaskResult(queue, b.id)).ok, true);

  const witness = ["a", "b"];
  const p = submitProofTask(queue, {
    model: "test", inputHash: "2".repeat(64), steps: 2, witness,
  });
  const pDone = await runTask(queue, p.id);
  assert.equal(pDone.status, "done");
  assert.match(pDone.specHash, /^omc-pq\/stark\/v1\|/);
  assert.equal((await verifyTaskResult(queue, p.id)).ok, true);

  const bad = submitProofTask(queue, {
    model: "test", inputHash: "3".repeat(64), steps: 3, witness: ["only-one"],
  });
  const badDone = await runTask(queue, bad.id);
  assert.equal(badDone.status, "failed");
  assert.match(badDone.error, /witness length/);

  assert.equal(listTasks(queue).length, 3);
  assert.equal(readTask(queue, b.id).status, "done");
  fs.rmSync(dir, { recursive: true, force: true });
});
