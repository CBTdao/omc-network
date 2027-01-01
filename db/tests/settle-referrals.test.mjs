/**
 * Referral settlement (migration 005) and its keeper (db/scripts/settle-referrals.mjs).
 *
 * The rule: an invite recorded when the invitee signs their first entry pays
 * the inviter +1 entry (20 OMC) only once the invitee has claimed on chain —
 * the same condition the OMB reward token enforces. These tests drive the SQL
 * function against PGlite and the keeper's pure parts with a fake RPC.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { Wallet, ethers } from "ethers";
import { createDb } from "./helpers.mjs";
import {
  CLAIMED_SEL, INSTANT_CLAIMED_SEL, INSTANT_CLAIM_CONTRACT,
  openPending, settleClaimed, claimedOnChain, claimContract,
} from "../scripts/settle-referrals.mjs";

const require = createRequire(import.meta.url);
const msg = require("../../website/api/_lib/entry-message.js");
const store = require("../../website/api/_lib/store.js");
const PARAMS = require("../../contracts/params.json");
const PER_ENTRY = PARAMS.airdrop.perEntry;

const DAY1 = new Date("2026-10-27T04:00:00Z");

async function register(db, wallet, { referrer = null } = {}) {
  const day = msg.dayKeyUTC8(DAY1);
  const message = msg.buildMessage({ address: wallet.address, day, referrer, nonce: "0123456789abcdef" });
  const signature = await wallet.signMessage(message);
  return store.registerEntry(db, {
    address: wallet.address, referrer, message, signature, now: DAY1,
  });
}

async function status(db, invitee) {
  const { rows } = await db.query(
    "select status from (select settle_airdrop_referral($1) as status) s",
    [invitee.toLowerCase()]
  );
  return rows[0].status;
}

test("the keeper settles only invitees that have claimed, and is idempotent", async () => {
  const db = await createDb();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const carol = Wallet.createRandom();
  await register(db, alice);
  await register(db, bob, { referrer: alice.address });
  await register(db, carol, { referrer: alice.address });

  const pending = await openPending(db);
  assert.equal(pending.length, 2);

  const aliceRow = async () => {
    const { rows } = await db.query(
      "select referral_entries, total_amount from airdrop_allocations where address = $1",
      [alice.address.toLowerCase()]
    );
    return { referral: Number(rows[0].referral_entries), amount: Number(rows[0].total_amount) };
  };

  // Only Bob has claimed on chain so far.
  const first = await settleClaimed(db, new Set([bob.address.toLowerCase()]));
  assert.equal(first.results.length, 1);
  assert.equal(first.results[0].invitee, bob.address.toLowerCase());
  assert.equal(first.results[0].inviter, alice.address.toLowerCase());
  assert.equal(first.results[0].status, "settled");
  assert.deepEqual(first.counts, { settled: 1 });
  assert.deepEqual(await aliceRow(), { referral: 1, amount: 2 * PER_ENTRY });

  // Running the keeper again for the same claimed set: Bob's invite is closed,
  // Carol's is open but unclaimed, so nothing is touched and nothing pays twice.
  const again = await settleClaimed(db, new Set([bob.address.toLowerCase()]));
  assert.equal(again.results.length, 0);
  assert.deepEqual(await aliceRow(), { referral: 1, amount: 2 * PER_ENTRY });

  // Calling the SQL function directly on the settled invitee is also a no-op.
  assert.equal(await status(db, bob.address), "already_settled");
  assert.deepEqual(await aliceRow(), { referral: 1, amount: 2 * PER_ENTRY });

  // Carol's invite is still open until her own address shows up as claimed.
  assert.deepEqual((await openPending(db)).map((r) => r.invitee), [carol.address.toLowerCase()]);

  // Now Carol claims: her invite settles and Alice reaches 3 entries.
  const third = await settleClaimed(db, new Set([carol.address.toLowerCase()]));
  assert.equal(third.counts.settled, 1);
  assert.deepEqual(await aliceRow(), { referral: 2, amount: 3 * PER_ENTRY });
  assert.equal((await openPending(db)).length, 0);
  await db.close();
});

test("an invite waits open while the inviter has not registered yet", async () => {
  const db = await createDb();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();

  // Bob signs first through a link to an address that has not registered.
  const rb = await register(db, bob, { referrer: alice.address });
  assert.equal(rb.referralPending, true);

  assert.equal(await status(db, bob.address), "inviter_not_registered");
  const still = await openPending(db);
  assert.equal(still.length, 1, "the invite stays pending, not lost");

  await register(db, alice);
  assert.equal(await status(db, bob.address), "settled");
  assert.equal(await status(db, bob.address), "already_settled");
  await db.close();
});

test("the 5-referral cap is enforced at settlement, not at registration", async () => {
  const db = await createDb();
  const alice = Wallet.createRandom();
  await register(db, alice);

  const invitees = [];
  for (let i = 0; i < PARAMS.airdrop.referralEntries + 1; i++) {
    const w = Wallet.createRandom();
    await register(db, w, { referrer: alice.address });
    invitees.push(w);
  }

  const claimed = new Set(invitees.map((w) => w.address.toLowerCase()));
  const { results, counts } = await settleClaimed(db, claimed);
  const settled = results.filter((r) => r.status === "settled").length;
  assert.equal(settled, PARAMS.airdrop.referralEntries, "only 5 invites pay");
  assert.equal(counts.inviter_cap_reached, 1);

  const a = await db.query("select referral_entries, total_entries, total_amount from airdrop_allocations where address = $1", [alice.address.toLowerCase()]);
  assert.equal(Number(a.rows[0].referral_entries), PARAMS.airdrop.referralEntries);
  assert.equal(Number(a.rows[0].total_entries), 1 + PARAMS.airdrop.referralEntries, "Alice's own entry + 5 paid invites");
  assert.equal(Number(a.rows[0].total_amount), (1 + PARAMS.airdrop.referralEntries) * PER_ENTRY);
  await db.close();
});

test("settlement rejects a malformed invitee address", async () => {
  const db = await createDb();
  await assert.rejects(
    () => db.query("select settle_airdrop_referral($1)", ["0xNOTHEX"]),
    /lower-case/
  );
  assert.equal(await status(db, "0x" + "9".repeat(40)), "unknown");
  await db.close();
});

test("claimedOnChain asks OMCAirdrop.claimed(invitee) and reads a non-zero answer as claimed", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.params[0]);
    const wallet = "0x" + body.params[0].data.slice(-40);
    const claimed = wallet === "0x" + "11".repeat(20) ? "0x0" : "0x" + (5).toString(16).padStart(64, "0");
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: claimed }) };
  };
  const contract = "0x" + "cc".repeat(20);
  const set = await claimedOnChain(
    ["0x" + "11".repeat(20), "0x" + "22".repeat(20)],
    { rpc: "http://rpc.test", contract, fetchImpl }
  );
  assert.deepEqual([...set], ["0x" + "22".repeat(20)]);
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.equal(c.to, contract);
    assert.ok(c.data.startsWith(CLAIMED_SEL));
    assert.equal(c.data.length, 10 + 64, "selector + one left-padded address word");
    assert.ok(c.data.slice(10, 34) === "0".repeat(24), "address must be left-padded");
  }
});

test("an RPC error aborts the check instead of treating everyone as unclaimed", async () => {
  const fetchImpl = async () => ({ ok: false, status: 502, json: async () => ({}) });
  await assert.rejects(
    () => claimedOnChain(["0x" + "11".repeat(20)], { rpc: "http://rpc.test", contract: "0x" + "cc".repeat(20), fetchImpl }),
    /rpc HTTP 502/
  );
  const badJson = async () => ({ ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, error: { message: "execution reverted" } }) });
  await assert.rejects(
    () => claimedOnChain(["0x" + "11".repeat(20)], { rpc: "http://rpc.test", contract: "0x" + "cc".repeat(20), fetchImpl: badJson }),
    /execution reverted/
  );
});

test("the claim contract selector is keccak256('claimed(address)')[0..4]", () => {
  assert.equal(CLAIMED_SEL, ethers.id("claimed(address)").slice(0, 10));
});

test("the claim contract comes from the override, the environment, or the published feed", () => {
  const prev = process.env.AIRDROP_CLAIM_CONTRACT;
  delete process.env.AIRDROP_CLAIM_CONTRACT;
  try {
    // the feed publishes the deployed claim contract; the override still wins.
    const feed = JSON.parse(fs.readFileSync(new URL("../../website/airdrop.json", import.meta.url), "utf8"));
    assert.equal(claimContract(), String(feed.airdrop.claimContract).toLowerCase());
    assert.equal(claimContract("0x" + "AB".repeat(20)), "0x" + "ab".repeat(20));
    assert.equal(claimContract("not-an-address"), String(feed.airdrop.claimContract).toLowerCase(), "an invalid override falls back to the feed");
    process.env.AIRDROP_CLAIM_CONTRACT = "0x" + "CD".repeat(20);
    assert.equal(claimContract(), "0x" + "cd".repeat(20));
    assert.equal(claimContract("0x" + "AB".repeat(20)), "0x" + "ab".repeat(20), "override wins over env");
  } finally {
    if (prev === undefined) delete process.env.AIRDROP_CLAIM_CONTRACT;
    else process.env.AIRDROP_CLAIM_CONTRACT = prev;
  }
});

test("an invitee who claimed through OMCInstantClaim also settles the inviter", async () => {
  const calls = [];
  const instant = "0x" + "ee".repeat(20);
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.params[0]);
    const to = body.params[0].to;
    const wallet = "0x" + body.params[0].data.slice(-40);
    let claimed = "0x0";
    if (to === instant && wallet === "0x" + "33".repeat(20)) claimed = "0x" + (1).toString(16).padStart(64, "0");
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: claimed }) };
  };
  const contract = "0x" + "cc".repeat(20);
  const set = await claimedOnChain(
    ["0x" + "11".repeat(20), "0x" + "33".repeat(20)],
    { rpc: "http://rpc.test", contract, instantContract: instant, fetchImpl }
  );
  assert.deepEqual([...set], ["0x" + "33".repeat(20)]);
  const hit = calls.find((c) => c.to === instant);
  assert.ok(hit, "the instant claim contract is queried");
  assert.ok(hit.data.startsWith(INSTANT_CLAIMED_SEL));
  assert.equal(hit.data.length, 10 + 64);
});

test("the instant claim selector and address match the deployed contract", () => {
  assert.equal(INSTANT_CLAIMED_SEL, ethers.id("instantClaimed(address)").slice(0, 10));
  const src = fs.readFileSync(new URL("../../website/api/_lib/instant-claim.js", import.meta.url), "utf8");
  assert.match(src, new RegExp(INSTANT_CLAIM_CONTRACT.slice(2), "i"));
});
