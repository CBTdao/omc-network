/**
 * OMC PQ service — hash-based proof-of-execution task (STARK-friendly).
 *
 * WHAT THIS IS
 * ------------
 * A runnable prototype for outsourcing "prove this inference ran correctly" as
 * a compute job. It uses only SHA-256 and Merkle commitments, so the proof
 * primitive itself has no elliptic-curve dependency. The execution trace is
 * committed step by step and the verifier recomputes the chain and the root.
 *
 * WHAT THIS IS NOT
 * ----------------
 * It is not a full zkVM, not zero-knowledge, and not a FRI/STARK prover. The
 * witness leaves are public. Treat it as the task-shape and verification
 * harness; a production prover (external STARK binary) plugs into the same
 * task interface later. Do not advertise it as a zk proof.
 */
import { canonical, sha256Hex } from "./receipt.mjs";
import { merkleRoot } from "./batch.mjs";

const TASK_KIND = "omc-pq/stark-task/v1";
const PROOF_KIND = "omc-pq/stark-proof/v1";

/** A statement is public: what must be true when the job finishes. */
export function createProofTask({ model, inputHash, outputHash, steps, tier = 1 }) {
  if (!Number.isInteger(steps) || steps < 1) throw new Error("steps must be >= 1");
  return {
    v: 1,
    kind: TASK_KIND,
    model: String(model || "unknown"),
    inputHash: String(inputHash || "").toLowerCase(),
    outputHash: String(outputHash || "").toLowerCase(),
    steps,
    tier: Number(tier),
  };
}

/** The digest used to bind this task to a specHash on the existing job path. */
export function taskSpecHash(task) {
  return "omc-pq/stark/v1|" + sha256Hex(canonical(task));
}

/**
 * Build a proof from a witness trace. `witness` is an array of `steps` strings
 * (or buffers), one per recorded execution state. Each leaf commits to the
 * previous leaf plus the state, so a changed state breaks every later leaf.
 */
export function generateProof(task, witness) {
  if (!task || task.kind !== TASK_KIND) throw new Error("bad task");
  if (!Array.isArray(witness) || witness.length !== task.steps) {
    throw new Error("witness length must equal task.steps");
  }
  // Commit each state first. The committed states travel with the proof so a
  // verifier can rebuild the chain without seeing the original witness.
  const states = witness.map((s) => sha256Hex(s));
  const chain = [];
  let prev = sha256Hex(task.inputHash);
  for (const state of states) {
    prev = sha256Hex(prev + state);
    chain.push(prev);
  }
  return {
    v: 1,
    kind: PROOF_KIND,
    task,
    traceRoot: merkleRoot(chain),
    finalHash: prev,
    states,
    chain,
  };
}

/**
 * Verify a proof. Rebuilds the whole hash chain from the committed states,
 * checks the Merkle root over the chain, then checks the public output.
 * Returns { ok, code } — never throws on bad data.
 */
export function verifyProof(proof) {
  if (!proof || proof.kind !== PROOF_KIND || !proof.task) return { ok: false, code: "BAD_PROOF" };
  const task = proof.task;
  if (task.kind !== TASK_KIND) return { ok: false, code: "BAD_TASK" };
  if (!Array.isArray(proof.states) || proof.states.length !== task.steps ||
      !Array.isArray(proof.chain) || proof.chain.length !== task.steps) {
    return { ok: false, code: "BAD_TRACE" };
  }

  let prev = sha256Hex(task.inputHash);
  for (let i = 0; i < proof.states.length; i++) {
    if (!/^[0-9a-f]{64}$/i.test(String(proof.states[i])) ||
        !/^[0-9a-f]{64}$/i.test(String(proof.chain[i]))) {
      return { ok: false, code: "BAD_LEAF", at: i };
    }
    prev = sha256Hex(prev + proof.states[i]);
    if (prev !== proof.chain[i]) return { ok: false, code: "CHAIN_MISMATCH", at: i };
  }
  if (prev !== proof.finalHash) return { ok: false, code: "FINAL_MISMATCH" };
  if (merkleRoot(proof.chain) !== proof.traceRoot) return { ok: false, code: "ROOT_MISMATCH" };
  if (task.outputHash && prev !== task.outputHash.toLowerCase()) {
    return { ok: false, code: "OUTPUT_MISMATCH" };
  }
  return { ok: true, steps: task.steps, root: proof.traceRoot, finalHash: prev };
}
