/**
 * GET /api/airdrop/gas-drip?address=0x…
 *
 * Tops up a fixed dust amount of BNB from the ops hot wallet for a wallet
 * that holds the 0.01 BNB per-entry fee but cannot afford the gas to send
 * the claim transaction. See _lib/gas-drip.js for the policy and caps.
 */
const { getPool, hashIp, send } = require("../_lib/db");
const { normalizeAddress, ADDRESS_RE, ZERO_ADDR_RE } = require("../_lib/entry-message");
const { maybeDrip } = require("../_lib/gas-drip");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }
  const addr = normalizeAddress(String((req.query && req.query.address) || ""));
  if (!ADDRESS_RE.test(addr) || ZERO_ADDR_RE.test(addr)) {
    return send(res, 400, { ok: false, code: "BAD_ADDRESS" });
  }
  const pool = getPool();
  if (!pool) return send(res, 503, { ok: false, code: "UNAVAILABLE" });
  try {
    const out = await maybeDrip(pool, addr, hashIp(req));
    /* Hard refusals stay 200 so the frontend can show the specific reason
       instead of a generic network error. */
    return send(res, 200, out);
  } catch (err) {
    console.error("gas-drip failed", err && err.message);
    return send(res, 503, { ok: false, code: "DRIP_UNAVAILABLE" });
  }
};
