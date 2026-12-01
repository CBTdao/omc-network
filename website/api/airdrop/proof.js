/**
 * GET /api/airdrop/proof                  → is a tree published, and its root
 * GET /api/airdrop/proof?address=0x…      → that wallet's allocation + proof
 *
 * The claim page needs three things to build a transaction: the frozen entry
 * count for the wallet, the Merkle proof for it, and the root those belong to.
 * All three come from the same published file, so a proof and a root can never
 * be mixed up across a rotation.
 *
 * The payload is public by design. An allocation is a commitment the contract
 * already exposes: anyone can read the root, and a proof only reveals the one
 * leaf it proves. Publishing them is what lets a wallet claim without trusting
 * this server — and lets anyone rebuild the tree and check the root themselves.
 *
 * 503 while no tree is published is deliberate: the page must say "the ledger
 * is not frozen yet" rather than offer a claim that would revert.
 */

const LEDGER = require("../_lib/ledger.generated");

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

module.exports = function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }

  const published = Boolean(LEDGER && LEDGER.root);
  const root = published ? LEDGER.root : null;

  const raw = String((req.query && req.query.address) || "").trim().toLowerCase();

  /* Root rotation is a weekly event at most, and a proof is worthless the
     moment the root changes, so the cache is short and revalidating. */
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");

  if (!raw) {
    return send(res, 200, {
      ok: true,
      service: "airdrop-proof",
      published,
      root,
      generatedAt: published ? LEDGER.generatedAt : null,
      perEntry: LEDGER.perEntry || 20,
      wallets: published ? LEDGER.wallets || 0 : 0,
      totalEntries: published ? LEDGER.totalEntries || 0 : 0,
    });
  }

  if (!ADDRESS_RE.test(raw)) return send(res, 400, { ok: false, code: "BAD_ADDRESS" });

  if (!published) {
    return send(res, 503, {
      ok: false,
      code: "LEDGER_NOT_PUBLISHED",
      message: "No allocation tree is published yet. Claiming cannot be authorised until the first freeze.",
    });
  }

  const claim = (LEDGER.claims || {})[raw];
  if (!claim) {
    /* Registered after the last freeze, or never registered. Not an error: the
       root is rotated, and the next rotation picks the wallet up. */
    return send(res, 200, { ok: true, published: true, root, eligible: false, reason: "NOT_IN_LEDGER" });
  }

  return send(res, 200, {
    ok: true,
    published: true,
    root,
    eligible: true,
    entries: Number(claim.e),
    proof: Array.isArray(claim.p) ? claim.p : [],
    perEntry: LEDGER.perEntry || 20,
  });
};
