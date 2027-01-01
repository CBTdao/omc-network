/**
 * Airdrop ledger tests.
 *
 * These run against PGlite — a real Postgres compiled to WASM — so the SQL in
 * db/migrations is executed for real (CHECK constraints, partial unique
 * indexes, advisory locks), not simulated.
 *
 *   cd db && npm install && npm test
 */

import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Wallet, verifyMessage } from "ethers";
import { createDb } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const msg = require("../../website/api/_lib/entry-message.js");
const store = require("../../website/api/_lib/store.js");
const PARAMS = require("../../contracts/params.json");
const PER_ENTRY = PARAMS.airdrop.perEntry;

const DAY1 = new Date("2026-10-27T04:00:00Z"); // 12:00 UTC+8 on 2026-10-27
const DAY2 = new Date("2026-10-28T04:00:00Z");
const DAYS = [DAY1, DAY2, new Date("2026-10-29T04:00:00Z"), new Date("2026-10-30T04:00:00Z"),
  new Date("2026-10-31T04:00:00Z"), new Date("2026-11-01T04:00:00Z")];

async function freshDb() {
  return createDb();
}

async function signed(wallet, { day, referrer = null, nonce = "0123456789abcdef" }) {
  const message = msg.buildMessage({ address: wallet.address, day, referrer, nonce });
  const signature = await wallet.signMessage(message);
  return { message, signature };
}

test("migration creates the table, indexes and view", async () => {
  const db = await freshDb();
  const t = await db.query("select to_regclass('public.airdrop_entries') as t");
  assert.equal(t.rows[0].t, "airdrop_entries");
  const v = await db.query("select to_regclass('public.airdrop_wallet_status') as v");
  assert.equal(v.rows[0].v, "airdrop_wallet_status");
  const idx = await db.query(
    "select indexname from pg_indexes where tablename = 'airdrop_entries' order by indexname"
  );
  const names = idx.rows.map((r) => r.indexname);
  /* 006: the 1/day unique index was dropped — the daily cap (2) is enforced
     by the advisory-locked DAILY_CAP check in store.js instead. */
  assert.ok(!names.includes("airdrop_one_entry_per_day"));
  assert.ok(names.includes("airdrop_address_day_idx"));
  assert.ok(names.includes("airdrop_referral_pair_once"));
  await db.close();
});

test("canonical message parses, and structural rewrites are rejected", async () => {
  const address = "0x1111111111111111111111111111111111111111";
  const m = msg.buildMessage({ address, day: "2026-10-27", referrer: null, nonce: "0123456789abcdef" });
  const parsed = msg.parseMessage(m);
  assert.equal(parsed.address, address);
  assert.equal(parsed.day, "2026-10-27");
  assert.equal(parsed.referrer, null);

  // Anything appended, reworded or with a different purpose line is not the
  // canonical message and must not parse.
  assert.equal(msg.parseMessage(m + "\nextra line"), null);
  assert.equal(msg.parseMessage(m.replace("airdrop entry", "withdrawal")), null);
  assert.equal(msg.parseMessage(m.replace("Nonce: 0123456789abcdef", "Nonce: zzz")), null);

  // Field substitution keeps the message self-consistent, so parsing alone
  // cannot catch it — the signature is what binds the fields. Prove both
  // halves: parsing accepts the edit, verification rejects it.
  const wallet = Wallet.createRandom();
  const signedMsg = msg.buildMessage({ address: wallet.address, day: "2026-10-27", referrer: null, nonce: "0123456789abcdef" });
  const signature = await wallet.signMessage(signedMsg);
  const moved = signedMsg.replace("Day: 2026-10-27", "Day: 2026-10-28");
  assert.notEqual(msg.parseMessage(moved), null);
  assert.notEqual(verifyMessage(moved, signature).toLowerCase(), wallet.address.toLowerCase());
});

test("day key rolls over at 00:00 UTC+8", () => {
  assert.equal(msg.dayKeyUTC8(new Date("2026-10-27T15:59:00Z")), "2026-10-27"); // 23:59 UTC+8
  assert.equal(msg.dayKeyUTC8(new Date("2026-10-27T16:00:00Z")), "2026-10-28"); // 00:00 UTC+8
});

test("signature recovers to the signer, and not to anyone else", async () => {
  const alice = Wallet.createRandom();
  const mallory = Wallet.createRandom();
  const { message, signature } = await signed(alice, { day: "2026-10-27" });
  assert.equal(verifyMessage(message, signature).toLowerCase(), alice.address.toLowerCase());
  assert.notEqual(verifyMessage(message, signature).toLowerCase(), mallory.address.toLowerCase());
});

test("the daily cap is 2: entries one and two record, entry three is refused", async () => {
  const db = await freshDb();
  const alice = Wallet.createRandom();
  const day = msg.dayKeyUTC8(DAY1);

  const s1 = await signed(alice, { day, nonce: "aaaaaaaaaaaaaaaa" });
  const first = await store.registerEntry(db, {
    address: alice.address, message: s1.message, signature: s1.signature, now: DAY1,
  });
  assert.equal(first.code, "OK");
  assert.equal(first.base, 1);
  assert.equal(first.today, 1);
  assert.equal(first.total, 1);
  assert.equal(first.amount, PER_ENTRY);

  const s2 = await signed(alice, { day, nonce: "bbbbbbbbbbbbbbbb" });
  const again = await store.registerEntry(db, {
    address: alice.address, message: s2.message, signature: s2.signature, now: DAY1,
  });
  assert.equal(again.code, "OK");
  assert.equal(again.today, 2);

  const s3 = await signed(alice, { day, nonce: "cccccccccccccccc" });
  const third = await store.registerEntry(db, {
    address: alice.address, message: s3.message, signature: s3.signature, now: DAY1,
  });
  assert.equal(third.code, "LIMIT_DAILY");

  const rows = await db.query("select count(*)::int as n from airdrop_entries");
  assert.equal(rows.rows[0].n, 2);
  await db.close();
});

test("one entry per day across days, capped at five total", async () => {
  const db = await freshDb();
  const alice = Wallet.createRandom();

  for (let i = 0; i < 5; i++) {
    const day = msg.dayKeyUTC8(DAYS[i]);
    const { message, signature } = await signed(alice, { day });
    const r = await store.registerEntry(db, {
      address: alice.address, message, signature, now: DAYS[i],
    });
    assert.equal(r.code, "OK", `entry ${i + 1} should be accepted`);
    assert.equal(r.base, i + 1);
  }

  const day = msg.dayKeyUTC8(DAYS[5]);
  const { message, signature } = await signed(alice, { day });
  const sixth = await store.registerEntry(db, {
    address: alice.address, message, signature, now: DAYS[5],
  });
  assert.equal(sixth.code, "LIMIT_TOTAL");
  assert.equal(sixth.base, 5);
  assert.equal(sixth.amount, 5 * PER_ENTRY);
  await db.close();
});

test("an invite is recorded on the invitee's first entry and settles only after they claim", async () => {
  const db = await freshDb();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const day = msg.dayKeyUTC8(DAY1);

  // Alice joins first.
  const a = await signed(alice, { day });
  await store.registerEntry(db, { address: alice.address, message: a.message, signature: a.signature, now: DAY1 });

  // Bob joins through Alice's link: the invite is pending, nothing is credited yet.
  const b = await signed(bob, { day, referrer: alice.address });
  const rb = await store.registerEntry(db, {
    address: bob.address, referrer: alice.address, message: b.message, signature: b.signature, now: DAY1,
  });
  assert.equal(rb.code, "OK");
  assert.equal(rb.referralPending, true);

  let aStatus = await store.getStatus(db, alice.address, DAY1);
  assert.equal(aStatus.base, 1);
  assert.equal(aStatus.referral, 0, "signing is free and pays the inviter nothing by itself");
  assert.equal(aStatus.total, 1);

  const pending = await db.query("select invitee, inviter, settled_at from airdrop_referral_pending");
  assert.equal(pending.rows.length, 1);
  assert.equal(pending.rows[0].inviter, alice.address.toLowerCase());
  assert.equal(pending.rows[0].settled_at, null);

  // Bob's on-chain claim settles it — exactly once, however often the keeper runs.
  const tx = "0x" + "ab".repeat(32);
  const s1 = await db.query("select settle_airdrop_referral($1, $2) as status", [bob.address.toLowerCase(), tx]);
  assert.equal(s1.rows[0].status, "settled");
  const s2 = await db.query("select settle_airdrop_referral($1, $2) as status", [bob.address.toLowerCase(), tx]);
  assert.equal(s2.rows[0].status, "already_settled");

  aStatus = await store.getStatus(db, alice.address, DAY1);
  assert.equal(aStatus.referral, 1);
  assert.equal(aStatus.total, 2);
  assert.equal(aStatus.amount, 2 * PER_ENTRY);

  const rows = await db.query("select address, referrer, signature from airdrop_entries where source = 'referral'");
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].address, alice.address.toLowerCase(), "the credit belongs to the inviter");
  assert.equal(rows.rows[0].referrer, bob.address.toLowerCase());
  assert.equal(rows.rows[0].signature, tx);

  // Bob's later entry carries the referrer again but must not re-credit the same invite.
  const day2 = msg.dayKeyUTC8(DAY2);
  const b2 = await signed(bob, { day: day2, referrer: alice.address });
  const rb2 = await store.registerEntry(db, {
    address: bob.address, referrer: alice.address, message: b2.message, signature: b2.signature, now: DAY2,
  });
  assert.equal(rb2.code, "OK");
  assert.equal(rb2.referralPending, false, "only the invitee's first entry records the invite");

  const after = await store.getStatus(db, alice.address, DAY2);
  assert.equal(after.referral, 1);
  await db.close();
});

test("more than ten registrations from one connection within an hour are rate limited", async () => {
  const db = await freshDb();
  const ipHash = "a".repeat(32);
  const now = new Date();

  for (let i = 0; i < store.RATE_LIMITS.hour; i++) {
    const w = Wallet.createRandom();
    const { message, signature } = await signed(w, { day: msg.dayKeyUTC8(now) });
    const r = await store.registerEntry(db, {
      address: w.address, message, signature, ipHash, now,
    });
    assert.equal(r.code, "OK", `registration ${i + 1} from the same IP should pass`);
  }

  const extra = Wallet.createRandom();
  const { message, signature } = await signed(extra, { day: msg.dayKeyUTC8(now) });
  const limited = await store.registerEntry(db, {
    address: extra.address, message, signature, ipHash, now,
  });
  assert.equal(limited.code, "RATE_LIMITED");
  assert.equal(limited.total, 0, "a refused registration leaves no entry behind");

  const n = await db.query("select count(*)::int as n from airdrop_entries where ip_hash = $1", [ipHash]);
  assert.equal(n.rows[0].n, store.RATE_LIMITS.hour);

  // A different connection is unaffected by that IP's quota.
  const other = Wallet.createRandom();
  const s = await signed(other, { day: msg.dayKeyUTC8(now) });
  const ok = await store.registerEntry(db, {
    address: other.address, message: s.message, signature: s.signature, ipHash: "b".repeat(32), now,
  });
  assert.equal(ok.code, "OK");
  await db.close();
});

test("the registration ledger has no pool gate: the 1,000,000 slots are allocated at claim", async () => {
  const db = await freshDb();
  const w = Wallet.createRandom();
  const day = msg.dayKeyUTC8(DAY1);
  const { message, signature } = await signed(w, { day });
  await store.registerEntry(db, { address: w.address, message, signature, now: DAY1 });

  // Status no longer reports a ledger-side pool position; the only "claimed"
  // number the site may show comes from the chain (summary.js).
  const st = await store.getStatus(db, w.address, DAY1);
  assert.equal(st.pool, undefined);
  assert.equal(st.canParticipate, true, "one entry still leaves one more today (daily cap 2)");

  const src = await import("node:fs/promises").then((fs) =>
    fs.readFile(new URL("../../website/api/_lib/store.js", import.meta.url), "utf8"));
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /POOL_EXHAUSTED/, "registration must not refuse entries once the ledger passes the pool");
  assert.doesNotMatch(code, /readPoolUsage/, "no ledger-side pool counter may remain");
  await db.close();
});

test("the database rejects malformed addresses even if the API is bypassed", async () => {
  const db = await freshDb();
  await assert.rejects(
    () => db.query(
      `insert into airdrop_entries (address, day_key, message, signature)
       values ('0xNOTHEX', '2026-10-27', 'm', 's')`
    ),
    /airdrop_entries_address_check|check constraint/i
  );
  await db.close();
});

test("status for an unknown wallet is empty, not an error", async () => {
  const db = await freshDb();
  const s = await store.getStatus(db, "0x" + "9".repeat(40), DAY1);
  assert.equal(s.total, 0);
  assert.equal(s.amount, 0);
  assert.equal(s.canParticipate, true);
  assert.equal(s.cap, 5);
  await db.close();
});
