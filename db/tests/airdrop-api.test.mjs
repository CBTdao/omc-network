/**
 * End-to-end tests for the airdrop HTTP handlers.
 *
 * The store is already covered; this file covers what only the handler does:
 * rebuilding the signed message, recovering the signer, and rejecting a
 * signature that belongs to a different day or a different address.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Wallet } from "ethers";
import { createDb } from "./helpers.mjs";

const require = createRequire(import.meta.url);

const msgLib = require("../../website/api/_lib/entry-message.js");
const dbLib = require("../../website/api/_lib/db.js");
const store = require("../../website/api/_lib/store.js");
const migrateLib = require("../../website/api/_lib/migrate.js");
const entryHandler = require("../../website/api/airdrop/entry.js");
const summaryHandler = require("../../website/api/airdrop/summary.js");
/* Derived, not hardcoded: the API caps and the published parameters must agree,
   and a literal in a test is exactly how they stop agreeing. */
const PARAMS = require("../../contracts/params.json");
const PER_ENTRY = PARAMS.airdrop.perEntry;

async function withDb() {
  const db = await createDb();
  dbLib.setPool(db);
  /* ensureSchema memoises per process; each test gets a fresh database. */
  migrateLib.resetSchemaCache();
  return db;
}

function call(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(body) { resolve({ status: this.statusCode, body: JSON.parse(body || "{}") }); },
    };
    handler({ headers: {}, socket: {}, ...req }, res);
  });
}

async function signedBody(wallet, { day, referrer = null, address } = {}) {
  const message = msgLib.buildMessage({
    address: address || wallet.address,
    day,
    referrer,
    nonce: "0123456789abcdef",
  });
  const signature = await wallet.signMessage(message);
  return { address: address || wallet.address, message, signature };
}

test("a valid entry is accepted and shows up in the summary", async () => {
  const db = await withDb();
  const w = Wallet.createRandom();
  const body = await signedBody(w, { day: msgLib.dayKeyUTC8(new Date()) });

  const r = await call(entryHandler, { method: "POST", body });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.entries.total, 1);
  assert.equal(r.body.entries.amount, PER_ENTRY);

  const s = await call(summaryHandler, {
    method: "GET",
    query: { address: w.address },
  });
  assert.equal(s.status, 200);
  assert.equal(s.body.entries.total, 1);
  /* the daily cap is 2: one entry today still leaves one for later */
  assert.equal(s.body.canParticipate, true);
  await db.close();
});

test("the daily cap is 2: a third entry on the same day is refused with 409", async () => {
  const db = await withDb();
  const w = Wallet.createRandom();
  const day = msgLib.dayKeyUTC8(new Date());

  const first = await call(entryHandler, { method: "POST", body: await signedBody(w, { day }) });
  assert.equal(first.status, 200);

  const second = await call(entryHandler, { method: "POST", body: await signedBody(w, { day }) });
  assert.equal(second.status, 200);

  const third = await call(entryHandler, { method: "POST", body: await signedBody(w, { day }) });
  assert.equal(third.status, 409);
  assert.equal(third.body.code, "LIMIT_DAILY");
  await db.close();
});

test("a signature that does not belong to the claimed address is rejected", async () => {
  const db = await withDb();
  const signer = Wallet.createRandom();
  const victim = Wallet.createRandom();
  const day = msgLib.dayKeyUTC8(new Date());

  // Signed by the attacker but claiming someone else's address.
  const body = await signedBody(signer, { day });
  body.address = victim.address;

  const r = await call(entryHandler, { method: "POST", body });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "BAD_MESSAGE"); // message names the signer, not the claim

  // Signed by the attacker for their own address, but the day was edited after
  // signing — the recovered signer no longer matches.
  const own = await signedBody(signer, { day });
  const forged = own.message.replace(/Day: .*\(UTC\+8\)/, "Day: " + day + " (UTC+8) ");
  const r2 = await call(entryHandler, {
    method: "POST",
    body: { ...own, message: forged },
  });
  assert.equal(r2.status, 400);
  await db.close();
});

test("yesterday's signature cannot register today's entry", async () => {
  const db = await withDb();
  const w = Wallet.createRandom();
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
  const body = await signedBody(w, { day: msgLib.dayKeyUTC8(yesterday) });

  const r = await call(entryHandler, { method: "POST", body });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "STALE_MESSAGE");
  await db.close();
});

test("the service reports its caps when called without an address", async () => {
  const db = await withDb();
  const r = await call(summaryHandler, { method: "GET", query: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.caps.base, 5);
  assert.equal(r.body.caps.referral, 5);
  assert.equal(r.body.caps.perEntry, PER_ENTRY);

  /* The "claimed so far" ticker number is on-chain only. With no claim
     contract deployed (airdrop.json.claimContract = null) it degrades to null
     instead of pretending the registration ledger is the pool. */
  assert.equal(r.body.pool.slots, PARAMS.airdrop.poolSlots);
  const feed = require("../../website/airdrop.json");
  if (!process.env.AIRDROP_CLAIM_CONTRACT && feed.airdrop.claimContract === null) {
    assert.equal(r.body.pool.claimed, null);
    assert.equal(r.body.pool.remaining, null);
  }
  await db.close();
});

test("an invite is reported as pending, not credited, until the invitee claims", async () => {
  const db = await withDb();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const day = msgLib.dayKeyUTC8(new Date());

  const a = await call(entryHandler, { method: "POST", body: await signedBody(alice, { day }) });
  assert.equal(a.status, 200);
  assert.equal(a.body.referralPending, false);

  const b = await call(entryHandler, {
    method: "POST",
    body: await signedBody(bob, { day, referrer: alice.address }),
  });
  assert.equal(b.status, 200);
  assert.equal(b.body.referralPending, true, "recorded on the invitee's first entry");

  const s = await call(summaryHandler, { method: "GET", query: { address: alice.address } });
  assert.equal(s.body.entries.referral, 0, "signing is free: nothing is credited yet");
  assert.equal(s.body.entries.total, 1);
  await db.close();
});

test("a burst from one IP is answered with 429 RATE_LIMITED and records nothing", async () => {
  const db = await withDb();
  const ip = "203.0.113.7";
  const ipHash = dbLib.hashIp({ headers: { "x-forwarded-for": ip }, socket: {} });
  assert.match(ipHash, /^[0-9a-f]{32}$/);

  for (let i = 0; i < store.RATE_LIMITS.hour; i++) {
    await db.query(
      `insert into airdrop_entries (address, day_key, amount, source, message, signature, ip_hash)
       values ($1, '2026-01-01', $2, 'wallet', 'm', 's', $3)`,
      ["0x" + i.toString(16).padStart(40, "0"), PER_ENTRY, ipHash]
    );
  }

  const w = Wallet.createRandom();
  const day = msgLib.dayKeyUTC8(new Date());
  const body = await signedBody(w, { day });
  const r = await call(entryHandler, { method: "POST", headers: { "x-forwarded-for": ip }, body });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "RATE_LIMITED");
  assert.equal(r.body.ok, false);

  const n = await db.query("select count(*)::int as n from airdrop_entries where address = $1", [w.address.toLowerCase()]);
  assert.equal(n.rows[0].n, 0);

  // Another client is not affected by that IP's quota.
  const other = Wallet.createRandom();
  const r2 = await call(entryHandler, {
    method: "POST",
    headers: { "x-forwarded-for": "198.51.100.20" },
    body: await signedBody(other, { day }),
  });
  assert.equal(r2.status, 200);
  await db.close();
});

test("with no database configured the API refuses instead of pretending", async () => {
  dbLib.setPool(null);
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  const r = await call(summaryHandler, { method: "GET", query: {} });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "UNAVAILABLE");
  if (saved) process.env.DATABASE_URL = saved;
});

test("the API caps and contracts/params.json cannot drift apart", () => {
  /* The caps live in two places for one reason: a Vercel function cannot read
     contracts/params.json at runtime. That is acceptable only while something
     fails when they disagree — this. */
  assert.deepEqual(store.CAPS, {
    base: PARAMS.airdrop.baseEntries,
    referral: PARAMS.airdrop.referralEntries,
    perEntry: PARAMS.airdrop.perEntry,
  });
  assert.equal(PARAMS.airdrop.baseEntries * PARAMS.airdrop.perEntry, 100,
    "a base claim is 100 OMC — 2% of supply spread over 1,000,000 slots");
  assert.equal(PARAMS.airdrop.poolSlots, PARAMS.airdrop.pool / PARAMS.airdrop.perEntry);
  assert.equal(PARAMS.airdrop.claimCost.mode, "fee");
  assert.equal(PARAMS.airdrop.claimCost.refundable, false);
  assert.equal(PARAMS.airdrop.claimCost.chargePer, "entry",
    "the fee is per entry: five entries cost five times one entry");
});

test("ensureInstantEntry records today's entry without a signature and keeps the invite pending", async () => {
  const db = await withDb();
  const w = Wallet.createRandom();
  const inviter = Wallet.createRandom();

  const r = await store.ensureInstantEntry(db, { address: w.address, referrer: inviter.address });
  assert.equal(r.code, "OK");
  assert.equal(r.today, 1);
  assert.equal(r.base, 1);
  assert.equal(r.amount, PER_ENTRY);

  /* the daily cap is 2: a second call records the second entry */
  const again = await store.ensureInstantEntry(db, { address: w.address, referrer: inviter.address });
  assert.equal(again.code, "OK");
  assert.equal(again.today, 2);
  assert.equal(again.base, 2);

  /* a third call the same day is refused */
  const third = await store.ensureInstantEntry(db, { address: w.address, referrer: inviter.address });
  assert.equal(third.code, "EXISTS");
  assert.equal(third.today, 2);
  assert.equal(third.base, 2);

  const p = await db.query(
    "select invitee, inviter from airdrop_referral_pending where invitee = $1",
    [w.address.toLowerCase()]
  );
  assert.equal(p.rows.length, 1);
  assert.equal(p.rows[0].inviter, inviter.address.toLowerCase());

  const st = await store.getStatus(db, w.address);
  assert.equal(st.total, 2);
  assert.equal(st.canParticipate, false);

  /* no self-referral row, and a wallet cannot invite itself */
  const w2 = Wallet.createRandom();
  const self = await store.ensureInstantEntry(db, { address: w2.address, referrer: w2.address });
  assert.equal(self.code, "OK");
  const p2 = await db.query("select 1 from airdrop_referral_pending where invitee = $1", [w2.address.toLowerCase()]);
  assert.equal(p2.rows.length, 0);
  await db.close();
});
