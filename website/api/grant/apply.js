/**
 * POST /api/grant/apply
 *
 * Body: { studio, use_case, amount_usd, contact, link?, consent: true }
 *
 * Free application for US$100–$500 of compute credit during the three-month
 * campaign. On success the application is immediately public (studio, use
 * case, amount, status "pending"); contact stays private.
 */
const { getPool, hashIp, send } = require("../_lib/db");
const { ensureSchema } = require("../_lib/migrate");
const { submitApplication } = require("../_lib/grant");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { ok: false, code: "METHOD" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (_) {
      return send(res, 400, { ok: false, code: "BAD_JSON" });
    }
  }
  if (!body || typeof body !== "object") return send(res, 400, { ok: false, code: "BAD_REQUEST" });

  /* Submitting is consent to the public listing — the form says so explicitly
     and the checkbox sends this flag. Refuse without it rather than listing
     someone who did not agree to be listed. */
  if (body.consent !== true) return send(res, 400, { ok: false, code: "CONSENT_REQUIRED" });

  const pool = getPool();
  if (!pool) return send(res, 503, { ok: false, code: "UNAVAILABLE" });

  try {
    await ensureSchema(pool);
  } catch (err) {
    console.error("grant schema failed", err && err.message);
    return send(res, 503, { ok: false, code: "SCHEMA_UNAVAILABLE" });
  }

  try {
    const out = await submitApplication(pool, body, { ipHash: hashIp(req) });
    if (!out.ok) {
      /* Domain refusals stay 200 (like the airdrop API) so the page can show
         the exact reason; malformed input stays 400. */
      const status = out.code.startsWith("BAD_") ? 400 : 200;
      return send(res, status, { ok: false, code: out.code, field: out.field });
    }
    return send(res, 200, { ok: true, item: out.item });
  } catch (err) {
    console.error("grant apply failed", err && err.message);
    return send(res, 503, { ok: false, code: "APPLY_UNAVAILABLE" });
  }
};
