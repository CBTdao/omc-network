# OMC off-chain post-quantum compute services

Real, runnable code for the three things OMC can do today without touching its
frozen BNB Chain contracts.

## Scope and boundary

- **In scope:** job tickets, delivery receipts, batch signature verification,
  proof-of-execution tasks. All of these are messages OMC itself issues and
  verifies off chain.
- **Out of scope:** token custody. A user's BEP-20 balance rests on the EVM's
  ECDSA/secp256k1 and is unchanged by anything here. Never describe the token
  as quantum-resistant.
- **Not a security audit.** These are engineering implementations, not a claim
  about formal verification or an external audit.

## The three modules

### 1. Dual-signed tickets and hash-chained receipts (`receipt.mjs`)

`signTicket()` produces an envelope carrying an ML-DSA (FIPS 204) signature
plus an optional ECDSA signature from the owning key. `verifyTicket()` checks
canonical encoding, the hash binding, the pinned ML-DSA public key, and — when
an ECDSA verifier is injected — the classic signature. It fails closed if an
ECDSA signature is present but no verifier was supplied.

`makeReceipt()` / `signReceipt()` / `verifyReceiptChain()` implement a billing
receipt chain: monotonic `seq`, `prevHash` linkage, a pinned signer key and a
hash per receipt. Removing, reordering or editing any receipt breaks the chain.

**Receipts stay off chain.** They are not submitted to `OMCComputeMarket`. The
existing `resultHash` path remains the on-chain commitment; receipts are the
auditable metering layer beside it.

### 2. Batch ML-DSA verification (`batch.mjs`)

A single ML-DSA verification takes well under a millisecond — not a workload.
A batch is: every signature runs the full FIPS 204 verification path, and the
outcomes are committed into one Merkle root. `runBatchVerify()` returns the
root, a digest binding `(root, count, scheme)` and per-item results.
`verifyBatchResult()` re-runs the batch to check a claimed result.

This is called a **batch verification and commitment**, not a lattice aggregate
signature. Do not describe it as the latter.

### 3. Hash-based proof-of-execution tasks (`stark.mjs`)

`createProofTask()` states what must be true (model, input hash, output hash,
step count). `generateProof()` commits a witness trace as a hash chain plus a
Merkle root. `verifyProof()` rebuilds the chain and checks the root and output.

This is a **prototype harness**: only SHA-256, STARK-friendly and hash-based,
but not a full zkVM, not zero-knowledge, and not a FRI prover. Its purpose is to
establish the task shape so a production prover can plug in behind the same
interface.

## Task queue and demo

`task-queue.mjs` turns both compute capabilities into persistent tasks with a
stable `specHash`-compatible digest, so they can be priced and dispatched like
the existing jobs. `submitBatchTask()` / `submitProofTask()` enqueue;
`runTask()` executes and records the result; `verifyTaskResult()` re-derives
the digest without writing back.

```bash
node ai-tools-service/pq-service/demo.mjs    # end-to-end, no chain tx, no keys printed
```

## Run

```bash
node --test scripts/pq-service.test.mjs
```

The ML-DSA primitive is loaded from `../dilithium-poc/dilithium.mjs`, which
depends on `@noble/post-quantum` installed in that directory.

## Wiring into p1-service

`node-worker.js` signs a receipt when it parks a result; `scheduler.js`
verifies the receipt chain before confirming delivery. Both are gated by
`OMC_PQ_RECEIPTS=0` for operators who need the legacy path. A missing or broken
receipt never makes a valid delivery settle — it fails closed.
