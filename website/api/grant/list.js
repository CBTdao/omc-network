/**
 * GET /api/grant/list
 *
 * Public wall for the Compute Grant: every non-rejected application, newest
 * first, with studio / use case / amount / status / date. Contact details
 * and IP hashes are never selected here.
 */
const { getPool, send } = require("../_lib/db");
const { ensureSchema } = require("../_lib/migrate");
const { listApplications, campaignState, SAMPLE_APPLICATIONS, WINDOW, MIN_USD, MAX_USD } = require("../_lib/grant");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }

  const base = {
    window: { start: WINDOW.start, end: WINDOW.end },
    state: campaignState(),
    minUsd: MIN_USD,
    maxUsd: MAX_USD,
  };

  const pool = getPool();
  if (!pool) return send(res, 503, { ok: false, code: "UNAVAILABLE", ...base });

  try {
    await ensureSchema(pool);
    const out = await listApplications(pool);
    return send(res, 200, { ok: true, ...base, ...out, samples: SAMPLE_APPLICATIONS });
  } catch (err) {
    console.error("grant list failed", err && err.message);
    return send(res, 503, { ok: false, code: "LIST_UNAVAILABLE", ...base });
  }
};
