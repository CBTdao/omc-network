/**
 * OMC off-chain post-quantum compute services.
 *
 * Three capabilities, all on messages OMC controls, none touching the frozen
 * token / vesting contracts:
 *   1. dual-signed job tickets and hash-chained ML-DSA receipts
 *   2. batch ML-DSA verification committed into a Merkle root
 *   3. hash-based proof-of-execution tasks (prototype harness)
 */
export * from "./receipt.mjs";
export * from "./batch.mjs";
export * from "./stark.mjs";
export * from "./task-queue.mjs";
