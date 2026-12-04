/**
 * OMC PQ service — dual-signed job tickets and hash-chained receipts.
 *
 * SCOPE
 * -----
 * This module signs messages OMC itself controls: compute job tickets and
 * delivery receipts. It says nothing about token custody, which remains the
 * EVM's ECDSA/secp256k1. Do not describe this as a property of the token.
 *
 * The ML-DSA primitive comes from ../dilithium-poc/dilithium.mjs, which is a
 * real FIPS 204 implementation (@noble/post-quantum). ECDSA verification is
 * injected by the caller so this module stays independent of any wallet/RPC
 * library. If a caller supplies an ECDSA signature but no verifier, checking
 * fails closed.
 */
import { createHash } from "node:crypto";
import path from "node:path";

const PQ_MODULE = new URL("../dilithium-poc/dilithium.mjs", import.meta.url);
let pqPromise = null;

/** Lazily load the ML-DSA implementation (ESM, with its own dependency tree). */
export function pqModule() {
  if (!pqPromise) pqPromise = import(PQ_MODULE.href);
  return pqPromise;
}

export function sha256Hex(input) {
  const bytes = typeof input === "string"
    ? Buffer.from(input, "utf8")
    : (ArrayBuffer.isView(input)
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : Buffer.from(canonical(input), "utf8"));
  return createHash("sha256").update(bytes).digest("hex");
}

/** Recursive canonical JSON: sorted keys at every level, no whitespace. */
export function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const parts = Object.keys(value).sort()
    .map((k) => JSON.stringify(k) + ":" + canonical(value[k]));
  return "{" + parts.join(",") + "}";
}

function b64url(bytes) { return Buffer.from(bytes).toString("base64url"); }
function unb64url(s) { return new Uint8Array(Buffer.from(s, "base64url")); }

/* ----------------------------------------------------------- job ticket --- */

const TICKET_KIND = "omc.job.ticket/v1";

/**
 * Sign a job ticket with OMC's off-chain ML-DSA key.
 * `ecdsa` is an optional { signature, address } pair produced by the key that
 * owns the ticket; it is carried but only checked when a verifier is supplied.
 */
export async function signTicket(ticket, { secretKey, scheme = "ML-DSA-65", ecdsa = null } = {}) {
  if (!secretKey) throw new Error("secretKey is required");
  const pq = await pqModule();
  const body = { kind: TICKET_KIND, ticket };
  const signed = pq.signAuthorization(body, secretKey, scheme);
  return {
    alg: "OMC-TICKET-V1",
    ticket,
    ticketHash: sha256Hex(pq.canonicalize(body)),
    pq: signed,
    ecdsa,
  };
}

/**
 * Verify a ticket envelope. Returns { ok, code, ticketHash } and never throws
 * on bad input: the scheduler treats a malformed envelope as a failed delivery.
 *
 * `verifyEcdsa(ticket, ecdsa)` is optional. When absent and an ECDSA signature
 * is present, verification fails closed with ECDSA_VERIFIER_MISSING.
 */
export async function verifyTicket(envelope, { trustedPublicKey = null, verifyEcdsa = null } = {}) {
  if (!envelope || envelope.alg !== "OMC-TICKET-V1") return { ok: false, code: "BAD_ENVELOPE" };
  const pq = await pqModule();
  const expected = pq.canonicalize({ kind: TICKET_KIND, ticket: envelope.ticket });
  if (envelope.pq.message !== expected) return { ok: false, code: "TICKET_TAMPERED" };
  if (sha256Hex(expected) !== envelope.ticketHash) return { ok: false, code: "HASH_MISMATCH" };
  if (!pq.verifyAuthorization(envelope.pq, trustedPublicKey)) return { ok: false, code: "PQ_SIGNATURE" };
  if (envelope.ecdsa) {
    if (!verifyEcdsa) return { ok: false, code: "ECDSA_VERIFIER_MISSING" };
    let ok = false;
    try { ok = !!(await verifyEcdsa(envelope.ticket, envelope.ecdsa)); }
    catch (e) { return { ok: false, code: "ECDSA_ERROR" }; }
    if (!ok) return { ok: false, code: "ECDSA_SIGNATURE" };
  }
  return { ok: true, ticketHash: envelope.ticketHash };
}

/* --------------------------------------------------------------- receipt -- */

const RECEIPT_KIND = "omc.receipt/v1";
export const GENESIS_HASH = "0".repeat(64);

/**
 * A receipt is the billing record for one unit of delivered work.
 * `seq` is monotonic and `prevHash` links it to the previous receipt, so a
 * removed or reordered record cannot be slipped back into the chain.
 */
export function makeReceipt({ jobId, seq, prevHash = GENESIS_HASH, resultHash, meter, keyId, at }) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("seq must be a positive integer");
  if (!/^[0-9a-f]{64}$/i.test(String(prevHash))) throw new Error("bad prevHash");
  return {
    v: 1,
    jobId: Number(jobId),
    seq,
    prevHash: String(prevHash).toLowerCase(),
    resultHash: String(resultHash || ""),
    meter: meter && typeof meter === "object" ? meter : { units: 0, unit: "unknown" },
    keyId: String(keyId || "default"),
    at: at || new Date().toISOString(),
  };
}

/** Sign a receipt; `hash` is the chain link the next receipt must point at. */
export async function signReceipt(receipt, secretKey, scheme = "ML-DSA-65") {
  if (!secretKey) throw new Error("secretKey is required");
  const pq = await pqModule();
  const signed = pq.signAuthorization({ kind: RECEIPT_KIND, receipt }, secretKey, scheme);
  return { receipt, pq: signed, hash: sha256Hex(signed.signature) };
}

/**
 * Walk a whole receipt chain. Checks: sequence, link continuity, canonical
 * payload, ML-DSA signature against a pinned key, and the stored chain hash.
 */
export async function verifyReceiptChain(entries, { trustedPublicKey = null } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return { ok: false, code: "EMPTY_CHAIN" };
  const pq = await pqModule();
  let prev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || !e.receipt || !e.pq) return { ok: false, code: "BAD_ENTRY", at: i };
    if (e.receipt.seq !== i + 1) return { ok: false, code: "SEQ_GAP", at: i };
    if (e.receipt.prevHash !== prev) return { ok: false, code: "CHAIN_BREAK", at: i };
    const expected = pq.canonicalize({ kind: RECEIPT_KIND, receipt: e.receipt });
    if (e.pq.message !== expected) return { ok: false, code: "RECEIPT_TAMPERED", at: i };
    if (!pq.verifyAuthorization(e.pq, trustedPublicKey)) return { ok: false, code: "PQ_SIGNATURE", at: i };
    const link = sha256Hex(e.pq.signature);
    if (e.hash !== link) return { ok: false, code: "HASH_MISMATCH", at: i };
    prev = link;
  }
  return { ok: true, checked: entries.length, head: prev };
}

/** Append a signed receipt to a newline-delimited chain file. */
export function appendReceipt(filePath, entry, fs) {
  const f = fs || (() => { throw new Error("fs is required"); })();
  f.mkdirSync(path.dirname(filePath), { recursive: true });
  f.appendFileSync(filePath, JSON.stringify(entry) + "\n");
}

export function readReceipts(filePath, fs) {
  const f = fs || (() => { throw new Error("fs is required"); })();
  if (!f.existsSync(filePath)) return [];
  return f.readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Re-exported for callers that need the raw ML-DSA primitives. */
export async function rawPq() { return pqModule(); }
