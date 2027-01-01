/**
 * Airdrop ledger — all SQL lives here.
 *
 * The store takes an injected pool so the same code runs against a real
 * Postgres in production and an in-process Postgres (PGlite) in tests.
 * Functions never read process.env; the caller decides where the database is.
 */

const { dayKeyUTC8, normalizeAddress } = require("./entry-message");

/* Must match contracts/params.json → airdrop.{baseEntries,referralEntries,perEntry}.
   These cannot be read from that file at runtime: a Vercel function cannot reach
   outside its own deployment root. db/tests/airdrop-api.test.mjs asserts the two
   stay equal, which is the only reason a literal is acceptable here. */
const CAPS = {
  base: 5,        // own entries per wallet, lifetime
  referral: 5,    // bonus entries an inviter can earn, lifetime
  perEntry: 20,   // OMC per entry — 2% of supply spread over 1,000,000 slots
};

/* Entries one wallet can register per UTC+8 calendar day (2027-01-01: raised
   from 1 to 2 by the team). Each entry is 20 OMC claimed in its own
   transaction, so the daily cap is also the number of claims per day. */
const DAILY_CAP = 2;

/* Slots in the pool: 20,000,000 ÷ 20. Mirrors contracts/params.json airdrop.poolSlots.
   The cap is enforced on chain by OMCAirdrop.claim() (totalEntriesClaimed), NOT
   here: registration is a free signature while the 0.01 BNB fee is only charged
   at claim, so blocking registration on a count(*) filled the pool for free and
   locked real users out before they could ever pay. The registration ledger may
   hold more entries than slots; the first 1,000,000 entries actually claimed on
   chain are the ones paid. */
const POOL_SLOTS = 1_000_000;

/* Per-IP registration rate limit (progressive speed bump, not the security
   boundary — the claim fee is). A single machine registering many wallets in a
   burst is what a farm looks like from here; a shared NAT or an office has no
   reason to sign for more than a handful of wallets a day. */
const RATE_LIMITS = { hour: 10, day: 30 };

/* A pg Pool hands out dedicated clients; PGlite is a single connection. Both
   are treated the same way here so the transactional code has one shape. */
async function withClient(pool, fn) {
  if (typeof pool.connect === "function") {
    const client = await pool.connect();
    try {
      return await fn(client);
    } finally {
      if (typeof client.release === "function") client.release();
    }
  }
  return fn(pool);
}

async function readCounts(client, address, day) {
  const { rows } = await client.query(
    `select
       count(*) filter (where source = 'wallet')                    as base,
       count(*) filter (where source = 'referral')                  as referral,
       count(*) filter (where source = 'wallet' and day_key = $2)   as today,
       coalesce(sum(amount), 0)                                     as amount
     from airdrop_entries
     where address = $1`,
    [address, day]
  );
  const r = rows[0] || {};
  const base = Number(r.base || 0);
  const referral = Number(r.referral || 0);
  return {
    base,
    referral,
    today: Number(r.today || 0),
    total: base + referral,
    amount: Number(r.amount || 0),
    cap: CAPS.base + Math.min(referral, CAPS.referral),
  };
}

/**
 * Recompute the credit row for one wallet (002). Returns null when the
 * allocation table is not present yet, so a database that has only run 001
 * keeps working instead of failing every registration.
 */
async function refreshAllocation(client, address) {
  try {
    const { rows } = await client.query("select * from refresh_airdrop_allocation($1)", [address]);
    return shapeAllocation(rows[0]);
  } catch (err) {
    if (err && (err.code === "42883" || err.code === "42P01")) return null;
    throw err;
  }
}

async function readAllocation(client, address) {
  try {
    const { rows } = await client.query("select * from airdrop_allocations where address = $1", [address]);
    return rows[0] ? shapeAllocation(rows[0]) : null;
  } catch (err) {
    if (err && err.code === "42P01") return null;
    throw err;
  }
}

function shapeAllocation(r) {
  if (!r) return null;
  return {
    baseEntries: Number(r.base_entries),
    referralEntries: Number(r.referral_entries),
    totalEntries: Number(r.total_entries),
    total: Number(r.total_amount),
    base: Number(r.base_amount),
    bonus: Number(r.bonus_amount),
    status: r.status,
    computedAt: r.computed_at,
  };
}

/** Public status for one address. Never throws for an unknown address. */
async function getStatus(pool, address, now) {
  const addr = normalizeAddress(address);
  const day = dayKeyUTC8(now || new Date());
  return withClient(pool, async (client) => {
    const counts = await readCounts(client, addr, day);
    return {
      address: addr,
      ...counts,
      day,
      allocation: await readAllocation(client, addr),
      canParticipate: counts.today < DAILY_CAP && counts.base < CAPS.base,
      caps: { ...CAPS, total: CAPS.base + CAPS.referral },
    };
  });
}

/* Wallet registrations already recorded from one IP hash, in the two windows
   the rate limit reads. Only wallet rows carry an ip_hash worth counting. */
async function readIpUsage(client, ipHash) {
  const { rows } = await client.query(
    `select
       count(*) filter (where created_at > now() - interval '1 hour') as last_hour,
       count(*) filter (where created_at > now() - interval '1 day')  as last_day
     from airdrop_entries
     where source = 'wallet' and ip_hash = $1`,
    [ipHash]
  );
  const r = rows[0] || {};
  return { hour: Number(r.last_hour || 0), day: Number(r.last_day || 0) };
}

/**
 * Record one entry. The signature has already been verified by the caller —
 * this function only enforces the caps atomically.
 *
 * Returns { code, ...counts } where code is one of
 *   OK | LIMIT_DAILY | LIMIT_TOTAL | RATE_LIMITED
 *
 * There is no POOL_EXHAUSTED here on purpose: the 1,000,000-slot pool is
 * allocated by OMCAirdrop.claim() in claim order, where the 0.01 BNB per-entry
 * fee is charged. Registration is free, so it cannot be what consumes the pool.
 */
async function registerEntry(pool, { address, referrer, refCode, message, signature, ipHash, now }) {
  const addr = normalizeAddress(address);
  const ref = referrer ? normalizeAddress(referrer) : null;
  const day = dayKeyUTC8(now || new Date());

  return withClient(pool, async (client) => {
    await client.query("begin");
    try {
      /* Serialise everything for this address, so two tabs clicking at the
         same instant cannot both pass the "one per day" check. */
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [addr]);

      const before = await readCounts(client, addr, day);
      if (before.today >= DAILY_CAP) {
        await client.query("rollback");
        return { code: "LIMIT_DAILY", ...before };
      }
      if (before.base >= CAPS.base) {
        await client.query("rollback");
        return { code: "LIMIT_TOTAL", ...before };
      }

      /* Per-IP speed bump, checked in the same transaction as the insert so a
         refused registration never eats quota. Concurrent requests from one IP
         can overshoot a window by the number in flight — this is a speed bump
         on scripted bursts, and the 0.01 BNB claim fee is the real boundary. */
      if (ipHash) {
        const ip = await readIpUsage(client, ipHash);
        if (ip.hour >= RATE_LIMITS.hour || ip.day >= RATE_LIMITS.day) {
          await client.query("rollback");
          return { code: "RATE_LIMITED", ...before };
        }
      }

      await client.query(
        `insert into airdrop_entries
           (address, day_key, amount, source, referrer, ref_code, message, signature, ip_hash)
         values ($1, $2, $3, 'wallet', null, $4, $5, $6, $7)`,
        [addr, day, CAPS.perEntry, refCode || null, message, signature, ipHash || null]
      );

      /* An invite is recorded on the invitee's first own entry and settles
         only once the invitee has claimed on chain (settle_airdrop_referral,
         migration 005). Signing is free, so crediting the bonus at signature
         let one wallet stack five ghost sign-ups next to its five daily
         entries and reach the 10-entry cap without anyone paying the claim
         fee. Inviter eligibility (has an entry of their own, under the
         5-referral cap) is checked at settlement, not here. */
      let referralPending = false;
      if (ref && ref !== addr && before.base === 0) {
        const ins = await client.query(
          `insert into airdrop_referral_pending (invitee, inviter)
           values ($1, $2)
           on conflict (invitee) do nothing
           returning invitee`,
          [addr, ref]
        );
        referralPending = ins.rows.length > 0;
      }

      /* Keep the credit row in step with the events, inside the same
         transaction: an entry that commits without its allocation would be a
         participant the claim window has no record of. */
      const allocation = await refreshAllocation(client, addr);

      const after = await readCounts(client, addr, day);
      await client.query("commit");
      return { code: "OK", referralPending, ...after, allocation };
    } catch (err) {
      try { await client.query("rollback"); } catch (_) { /* connection gone */ }
      /* Backstop: the partial unique index fired despite the advisory lock. */
      if (err && err.code === "23505") {
        const counts = await readCounts(client, addr, day).catch(() => ({
          base: 0, referral: 0, today: 1, total: 0, amount: 0,
        }));
        return { code: "LIMIT_DAILY", ...counts };
      }
      throw err;
    }
  });
}

/**
 * Record today's entry for a wallet that is claiming without a separate
 * registration signature. The claim transaction is sent from the wallet and
 * carries the 0.01 BNB per-entry fee, so control of the address is proven by
 * the transaction itself; this only keeps the ledger, the daily cap and the
 * five-entry base cap identical to a signed registration.
 *
 * Returns { code: "OK" | "EXISTS" | "RATE_LIMITED", ...counts }.
 */
async function ensureInstantEntry(pool, { address, referrer, refCode, ipHash, now }) {
  const addr = normalizeAddress(address);
  const ref = referrer ? normalizeAddress(referrer) : null;
  const day = dayKeyUTC8(now || new Date());

  return withClient(pool, async (client) => {
    await client.query("begin");
    try {
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [addr]);

      const before = await readCounts(client, addr, day);
      if (before.today >= DAILY_CAP || before.base >= CAPS.base) {
        await client.query("rollback");
        return { code: "EXISTS", ...before };
      }

      if (ipHash) {
        const ip = await readIpUsage(client, ipHash);
        if (ip.hour >= RATE_LIMITS.hour || ip.day >= RATE_LIMITS.day) {
          await client.query("rollback");
          return { code: "RATE_LIMITED", ...before };
        }
      }

      await client.query(
        `insert into airdrop_entries
           (address, day_key, amount, source, referrer, ref_code, message, signature, ip_hash)
         values ($1, $2, $3, 'wallet', null, $4, $5, $6, $7)`,
        [addr, day, CAPS.perEntry, refCode || null, "OMC instant claim: entry recorded with the claim transaction (no separate registration signature)", "", ipHash || null]
      );

      /* Same invite rule as a signed registration (005): record the pending
         invite on the invitee's first own entry; it settles only after the
         invitee has claimed on chain. */
      if (ref && ref !== addr && before.base === 0) {
        await client.query(
          `insert into airdrop_referral_pending (invitee, inviter)
           values ($1, $2)
           on conflict (invitee) do nothing`,
          [addr, ref]
        );
      }

      const allocation = await refreshAllocation(client, addr);
      const after = await readCounts(client, addr, day);
      await client.query("commit");
      return { code: "OK", ...after, allocation };
    } catch (err) {
      try { await client.query("rollback"); } catch (_) { /* connection gone */ }
      if (err && err.code === "23505") {
        const counts = await readCounts(client, addr, day).catch(() => ({
          base: 0, referral: 0, today: 1, total: 0, amount: 0,
        }));
        return { code: "EXISTS", ...counts };
      }
      throw err;
    }
  });
}

module.exports = { CAPS, DAILY_CAP, POOL_SLOTS, RATE_LIMITS, getStatus, registerEntry, ensureInstantEntry, withClient };
