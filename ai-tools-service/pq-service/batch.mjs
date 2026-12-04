/**
 * OMC PQ service — batch ML-DSA verification as a billable compute task.
 *
 * A single ML-DSA verification is sub-millisecond and is not a workload. A
 * batch of thousands is: every signature runs the full FIPS 204 verification
 * path (NTT / SHAKE / sampling), then the outcomes are committed into one
 * Merkle root so the result can be checked without re-running the batch.
 *
 * This module does the real verification and commitment. It does not invent a
 * lattice aggregate signature; calling this an "aggregate" would overstate it.
 */
import { canonical, sha256Hex, pqModule } from "./receipt.mjs";

function pairHash(a, b) {
  return sha256Hex(Buffer.concat([
    Buffer.from(String(a).toLowerCase(), "hex"),
    Buffer.from(String(b).toLowerCase(), "hex"),
  ]));
}

/** Binary Merkle root over 32-byte hex leaves. Odd tail duplicates its sibling. */
export function merkleRoot(leaves) {
  if (!Array.isArray(leaves) || leaves.length === 0) throw new Error("empty leaves");
  let layer = leaves.map((l) => (/^[0-9a-f]{64}$/i.test(l) ? l.toLowerCase() : sha256Hex(l)));
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += 2) {
      next.push(pairHash(layer[i], i + 1 < layer.length ? layer[i + 1] : layer[i]));
    }
    layer = next;
  }
  return layer[0];
}

/** The digest a requester puts in specHash: binds root, count and scheme. */
export function batchDigest(root, count, scheme) {
  return sha256Hex(canonical({ v: 1, root, count, scheme }));
}

/**
 * Verify every signature in the batch and commit the outcomes.
 * `items`: [{ id, payload }] where payload is a signAuthorization() payload.
 * `trustedPublicKey` pins the signer; omitting it trusts each embedded key.
 */
export async function runBatchVerify(items, { scheme = "ML-DSA-44", trustedPublicKey = null } = {}) {
  if (!Array.isArray(items) || items.length === 0) throw new Error("empty batch");
  const t0 = Date.now();
  const pq = await pqModule();
  if (!pq.SCHEMES[scheme]) throw new Error("unknown scheme: " + scheme);

  const results = [];
  for (const item of items) {
    let ok = false;
    try { ok = !!pq.verifyAuthorization(item.payload, trustedPublicKey); }
    catch (e) { ok = false; }
    results.push({
      id: item.id === undefined ? results.length : item.id,
      ok,
      hash: sha256Hex(pq.canonicalize(item.payload)),
    });
  }

  const leaves = results.map((r) => r.hash + (r.ok ? "1" : "0"));
  const root = merkleRoot(leaves);
  const verified = results.filter((r) => r.ok).length;
  return {
    v: 1,
    kind: "omc-pq/batch-result/v1",
    scheme,
    count: results.length,
    verified,
    root,
    digest: batchDigest(root, results.length, scheme),
    results,
    ms: Date.now() - t0,
  };
}

/** Re-derive a batch result from its inputs. Returns { ok, code, result }. */
export async function verifyBatchResult(result, items, { trustedPublicKey = null } = {}) {
  if (!result || result.kind !== "omc-pq/batch-result/v1") return { ok: false, code: "BAD_RESULT" };
  const fresh = await runBatchVerify(items, {
    scheme: result.scheme,
    trustedPublicKey,
  });
  if (fresh.digest !== result.digest) return { ok: false, code: "DIGEST_MISMATCH", result: fresh };
  if (fresh.root !== result.root || fresh.verified !== result.verified) {
    return { ok: false, code: "ROOT_MISMATCH", result: fresh };
  }
  return { ok: true, result: fresh };
}

/** A specHash-compatible binding for putting a batch on the existing job path. */
export function batchSpecHash(result) {
  return "omc-pq/batch/v1|" + result.digest + "|" + result.count;
}
