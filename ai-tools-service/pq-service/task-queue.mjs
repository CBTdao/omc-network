/**
 * OMC PQ service — off-chain billable task queue.
 *
 * Batch verification and proof generation are submitted here as tasks with a
 * stable digest, so they can be priced, dispatched and checked against the
 * same specHash pattern the existing compute market uses. Nothing in this
 * queue writes to BSC.
 */
import fs from "node:fs";
import path from "node:path";
import { canonical, sha256Hex } from "./receipt.mjs";
import { runBatchVerify, batchSpecHash } from "./batch.mjs";
import { createProofTask, generateProof, verifyProof, taskSpecHash } from "./stark.mjs";

const INDEX = "index.json";

export function createQueue(rootDir) {
  fs.mkdirSync(rootDir, { recursive: true });
  return path.resolve(rootDir);
}

function indexPath(queue) { return path.join(queue, INDEX); }

function loadIndex(queue) {
  const p = indexPath(queue);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : [];
}

function saveIndex(queue, ids) {
  fs.writeFileSync(indexPath(queue), JSON.stringify(ids, null, 2));
}

function taskPath(queue, id) { return path.join(queue, String(id) + ".json"); }

export function readTask(queue, id) {
  const p = taskPath(queue, id);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
}

export function listTasks(queue) {
  return loadIndex(queue).map((id) => readTask(queue, id)).filter(Boolean);
}

function nextId(queue) {
  const ids = loadIndex(queue);
  return ids.length ? Math.max(...ids) + 1 : 1;
}

/**
 * Submit a batch verification task. `items` is [{ id, payload }] where each
 * payload is a signAuthorization() envelope; `trustedPublicKey` is base64url.
 */
export function submitBatchTask(queue, { items, scheme = "ML-DSA-44", trustedPublicKey = null }) {
  const id = nextId(queue);
  const task = {
    id,
    kind: "batch-verify",
    status: "queued",
    submittedAt: new Date().toISOString(),
    payload: { items, scheme, trustedPublicKey },
  };
  task.digest = sha256Hex(canonical({ kind: task.kind, items, scheme }));
  fs.writeFileSync(taskPath(queue, id), JSON.stringify(task, null, 2));
  saveIndex(queue, loadIndex(queue).concat(id));
  return task;
}

/** Submit a proof-of-execution task built on the hash-chain harness. */
export function submitProofTask(queue, { model, inputHash, outputHash, steps, witness, tier = 1 }) {
  const id = nextId(queue);
  const statement = createProofTask({ model, inputHash, outputHash, steps, tier });
  const task = {
    id,
    kind: "proof-exec",
    status: "queued",
    submittedAt: new Date().toISOString(),
    payload: { statement, witness },
  };
  task.digest = taskSpecHash(statement);
  fs.writeFileSync(taskPath(queue, id), JSON.stringify(task, null, 2));
  saveIndex(queue, loadIndex(queue).concat(id));
  return task;
}

/**
 * Execute a queued task. Stores result + a specHash-compatible digest back on
 * the task. A failed task keeps its error and never gets a result digest.
 */
export async function runTask(queue, id) {
  const task = readTask(queue, id);
  if (!task) throw new Error("unknown task: " + id);
  try {
    let result;
    let specHash;
    if (task.kind === "batch-verify") {
      const p = task.payload;
      const trusted = p.trustedPublicKey
        ? new Uint8Array(Buffer.from(p.trustedPublicKey, "base64url"))
        : null;
      result = await runBatchVerify(p.items, { scheme: p.scheme, trustedPublicKey: trusted });
      specHash = batchSpecHash(result);
    } else if (task.kind === "proof-exec") {
      const p = task.payload;
      const proof = generateProof(p.statement, p.witness);
      const check = verifyProof(proof);
      if (!check.ok) throw new Error("proof verification failed: " + check.code);
      result = {
        v: 1,
        kind: "omc-pq/stark-result/v1",
        traceRoot: proof.traceRoot,
        finalHash: proof.finalHash,
        steps: check.steps,
      };
      specHash = taskSpecHash(p.statement);
    } else {
      throw new Error("unknown task kind: " + task.kind);
    }
    task.status = "done";
    task.result = result;
    task.specHash = specHash;
    task.completedAt = new Date().toISOString();
  } catch (e) {
    task.status = "failed";
    task.error = (e && (e.shortMessage || e.message)) || String(e);
  }
  fs.writeFileSync(taskPath(queue, id), JSON.stringify(task, null, 2));
  return task;
}

/** Re-derive a completed task's digest without writing back to the queue. */
export async function verifyTaskResult(queue, id) {
  const task = readTask(queue, id);
  if (!task || task.status !== "done") return { ok: false, code: "NO_RESULT" };
  let digest;
  try {
    if (task.kind === "batch-verify") {
      const p = task.payload;
      const trusted = p.trustedPublicKey
        ? new Uint8Array(Buffer.from(p.trustedPublicKey, "base64url"))
        : null;
      const result = await runBatchVerify(p.items, { scheme: p.scheme, trustedPublicKey: trusted });
      digest = batchSpecHash(result);
    } else if (task.kind === "proof-exec") {
      digest = taskSpecHash(task.payload.statement);
    } else {
      return { ok: false, code: "UNKNOWN_KIND" };
    }
  } catch (e) {
    return { ok: false, code: "RECHECK_FAILED", error: String(e && e.message || e) };
  }
  return {
    ok: digest === task.specHash,
    code: digest === task.specHash ? "OK" : "DIGEST_MISMATCH",
    digest: task.specHash,
  };
}
