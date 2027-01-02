/**
 * GET /api/airdrop/register-auth?address=0x…&entries=N
 *
 * Returns an EIP-712 Register ticket for OMCRegistration so the wallet can
 * call register(entries, signature) with entries * 0.01 BNB. No token moves
 * in this transaction: the entries are locked until the unified distribution.
 */
const { send } = require("../_lib/db");
const { normalizeAddress, ADDRESS_RE, ZERO_ADDR_RE } = require("../_lib/entry-message");
const { batchStatus, ticketFor } = require("../_lib/allocation");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }
  const addr = normalizeAddress(String((req.query && req.query.address) || ""));
  if (!ADDRESS_RE.test(addr) || ZERO_ADDR_RE.test(addr)) {
    return send(res, 400, { ok: false, code: "BAD_ADDRESS" });
  }
  const entries = String((req.query && req.query.entries) || "1");

  try {
    const t = await ticketFor(addr, entries);
    if (!t.ok) {
      const status = ["USE_LEGACY", "BAD_ENTRIES", "CLOSED", "CAP_EXCEEDED", "BATCH_FULL"].includes(t.code)
        ? 200 : 503;
      return send(res, status, { ok: false, ...t, batch: batchStatus() });
    }
    return send(res, 200, { ok: true, ...t, batch: batchStatus() });
  } catch (err) {
    console.error("register-auth failed", err && err.message);
    return send(res, 503, { ok: false, code: "TICKET_UNAVAILABLE" });
  }
};
