/**
 * GET /api/airdrop/instant-auth?address=0x…
 *
 * Returns the current EIP-712 ticket for a post-freeze registered wallet so
 * the claim page can call OMCInstantClaim.claim(entries, signature) with
 * entries * 0.01 BNB in the user's own transaction.
 */
const { getPool, hashIp, send } = require("../_lib/db");
const { normalizeAddress, ADDRESS_RE, ZERO_ADDR_RE } = require("../_lib/entry-message");
const { ticketFor } = require("../_lib/instant-claim");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }
  const addr = normalizeAddress(String((req.query && req.query.address) || ""));
  if (!ADDRESS_RE.test(addr) || ZERO_ADDR_RE.test(addr)) return send(res, 400, { ok: false, code: "BAD_ADDRESS" });
  /* Optional invite attribution carried by the share link: the full inviter
     wallet (0x…) and the inviter's short code. Recorded with the wallet's
     first entry only; it settles after that entry is actually claimed. */
  const rawRef = normalizeAddress(String((req.query && req.query.ref) || ""));
  const referrer = ADDRESS_RE.test(rawRef) && rawRef !== addr ? rawRef : null;
  const code = String((req.query && req.query.code) || "");
  const refCode = /^OMC-[A-Z0-9]{8}$/.test(code) ? code : null;
  const pool = getPool();
  if (!pool) return send(res, 503, { ok: false, code: "UNAVAILABLE" });
  try {
    const ticket = await ticketFor(pool, addr, { ipHash: hashIp(req), referrer, refCode });
    if (!ticket) return send(res, 200, { ok: true, eligible: false, reason: "NOTHING_TO_CLAIM" });
    if (!ticket.ok) {
      const status = ticket.code === "USE_LEGACY" || ticket.code === "POOL_EXHAUSTED" ? 200 : 503;
      return send(res, status, { ok: false, eligible: false, code: ticket.code });
    }
    return send(res, 200, { ok: true, eligible: true, ...ticket });
  } catch (err) {
    console.error("instant-auth failed", err && err.message);
    return send(res, 503, { ok: false, code: "TICKET_UNAVAILABLE" });
  }
};
