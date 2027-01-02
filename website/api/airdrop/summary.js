/**
 * GET /api/airdrop/summary            → service status + caps (used on page load)
 * GET /api/airdrop/summary?address=0x → that wallet's recorded entries
 *
 * The address is only a lookup key: reading someone else's totals reveals
 * nothing beyond what the chain would show anyway (how many entries a wallet
 * registered), and it is what makes cross-device resume possible.
 */

const { normalizeAddress, ADDRESS_RE } = require("../_lib/entry-message");
const { getPool, send } = require("../_lib/db");
const { CAPS, POOL_SLOTS, getStatus } = require("../_lib/store");
const { ensureSchema } = require("../_lib/migrate");

/* On-chain pool progress. The ledger totals count what was registered and what
   is owed; claims now happen on TWO contracts, so the ticker's "claimed" is
   their sum — the legacy frozen-tree contract (OMCAirdrop, poolRemaining) and
   the one-step instant contract (OMCInstantClaim, totalEntriesClaimed). Both
   counters are read straight from the chain; neither is estimated. */
const POOL_REMAINING_SEL = "0xa4554484"; /* OMCAirdrop.poolRemaining() — see airdrop-claim.test.mjs */
const INSTANT_TOTAL_SEL = "0x3ce57f46";  /* OMCInstantClaim.totalEntriesClaimed() */
const { CONTRACT: INSTANT_CLAIM_CONTRACT } = require("../_lib/instant-claim");
const { CONTRACT: ALLOCATION_CONTRACT, MAX_ENTRIES_TOTAL } = require("../_lib/allocation");
const ALLOC_TOTAL_SEL = "0x927416c0";  /* OMCRegistration.totalRegistered() */
const ALLOC_REMAIN_SEL = "0x253dc17f"; /* OMCRegistration.entriesRemaining() */
const BSC_RPC = process.env.BSC_RPC_URL || "https://bsc-dataseed.bnbchain.org";

function claimContract() {
  const env = process.env.AIRDROP_CLAIM_CONTRACT;
  if (env && /^0x[0-9a-fA-F]{40}$/.test(env)) return env;
  try {
    /* airdrop.json is the published source the claim page is kept in sync with
       (airdrop-claim.test.mjs), so the address set on deployment day is picked
       up here without a second config knob. Missing file → null, never a throw. */
    const feed = require("../../airdrop.json");
    const a = feed && feed.airdrop && feed.airdrop.claimContract;
    return typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) ? a : null;
  } catch (_) {
    return null;
  }
}

async function ethCallUint(to, data) {
  const res = await fetch(BSC_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const j = await res.json();
  if (!j || typeof j.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(j.result)) return null;
  return BigInt(j.result);
}

async function readPoolOnChain() {
  const blank = { slots: POOL_SLOTS, claimed: null, remaining: null };
  const to = claimContract();
  if (!to) return blank;
  try {
    const remaining = await ethCallUint(to, POOL_REMAINING_SEL);
    if (remaining === null) return blank;
    let claimed = Math.max(0, POOL_SLOTS - Number(remaining));
    /* the one-step contract settled claims since the 12-31 freeze; without it
       the ticker would show only the legacy count and read as near-zero */
    if (INSTANT_CLAIM_CONTRACT) {
      const instant = await ethCallUint(INSTANT_CLAIM_CONTRACT, INSTANT_TOTAL_SEL);
      if (instant !== null) claimed += Number(instant);
    }
    return { slots: POOL_SLOTS, claimed: Math.min(claimed, POOL_SLOTS), remaining: Math.max(0, POOL_SLOTS - claimed) };
  } catch (_) {
    return blank;
  }
}

/**
 * Public progress numbers for the home-page ticker. Reads the credit ledger
 * (002) and degrades to null when that migration has not been applied, so the
 * page falls back to its static copy instead of showing zeros as if they were
 * real. Zeros that mean "no data" are a lie with a straight face.
 */
async function readDeferred() {
  const blank = { contract: ALLOCATION_CONTRACT, cap: MAX_ENTRIES_TOTAL, totalRegistered: null, entriesRemaining: null };
  try {
    const [total, remaining] = await Promise.all([
      ethCallUint(ALLOCATION_CONTRACT, ALLOC_TOTAL_SEL),
      ethCallUint(ALLOCATION_CONTRACT, ALLOC_REMAIN_SEL),
    ]);
    return {
      contract: ALLOCATION_CONTRACT,
      cap: MAX_ENTRIES_TOTAL,
      totalRegistered: total === null ? null : Number(total),
      entriesRemaining: remaining === null ? null : Number(remaining),
    };
  } catch (_) {
    return blank;
  }
}

async function readTotals(pool) {
  try {
    const { rows } = await pool.query(
      "select wallets, entries, amount, is_frozen from airdrop_totals"
    );
    const r = rows[0];
    if (!r) return null;
    return {
      wallets: Number(r.wallets),
      entries: Number(r.entries),
      amount: Number(r.amount),
      frozen: Boolean(r.is_frozen),
    };
  } catch (err) {
    if (err && (err.code === "42P01" || err.code === "42883")) return null;
    throw err;
  }
}

/* Latest participations for the home-page ticker feed. Every row is a real
   ledger entry (address, OMC owed, when); the ticker truncates addresses. */
async function readRecent(pool) {
  try {
    const { rows } = await pool.query(
      "select address, amount, created_at from airdrop_entries order by created_at desc limit 10"
    );
    return rows.map((r) => ({
      addr: String(r.address),
      amount: Number(r.amount || 0),
      ts: new Date(r.created_at).getTime(),
    }));
  } catch (_) {
    return [];
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, code: "METHOD" });
  }

  const pool = getPool();
  if (!pool) return send(res, 503, { ok: false, code: "UNAVAILABLE" });

  /* Same self-migration as POST /entry: a freshly created database works
     without anyone running psql against it. */
  try {
    await ensureSchema(pool);
  } catch (err) {
    console.error("airdrop schema failed", err && err.message);
    return send(res, 503, { ok: false, code: "SCHEMA_UNAVAILABLE" });
  }

  const address = normalizeAddress(
    (req.query && req.query.address) || ""
  );

  if (!address) {
    return send(res, 200, {
      ok: true,
      service: "airdrop-ledger",
      caps: { ...CAPS, total: CAPS.base + CAPS.referral },
      totals: await readTotals(pool),
      pool: await readPoolOnChain(),
      deferred: await readDeferred(),
      recent: await readRecent(pool),
    });
  }

  if (!ADDRESS_RE.test(address)) return send(res, 400, { ok: false, code: "BAD_ADDRESS" });

  try {
    const status = await getStatus(pool, address);
    return send(res, 200, {
      ok: true,
      entries: {
        base: status.base,
        referral: status.referral,
        total: status.total,
        today: status.today,
        amount: status.amount,
        cap: status.cap,
      },
      day: status.day,
      canParticipate: status.canParticipate,
      caps: status.caps,
      allocation: status.allocation,
    });
  } catch (err) {
    console.error("airdrop summary failed", err && err.message);
    return send(res, 500, { ok: false, code: "SERVER_ERROR" });
  }
};
