/**
 * The export: database -> snapshot -> Merkle root.
 *
 * The database knows what each wallet earned, `freeze_airdrop_allocations()`
 * stops it moving, and `scripts/airdrop-ledger.mjs` turns a snapshot into a
 * root. This suite checks the seam between them, because that seam is the step
 * performed once, at midnight, with nobody reviewing it afterwards: a snapshot
 * that quietly drops a wallet or inflates one produces a root that looks fine.
 *
 *   cd db && npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Wallet } from "ethers";
import { createDb } from "./helpers.mjs";
import { snapshotFromClient, fingerprint } from "../scripts/export-snapshot.mjs";
import { buildLedger, checkLedger } from "../../scripts/airdrop-ledger.mjs";

const require = createRequire(import.meta.url);
const msg = require("../../website/api/_lib/entry-message.js");
const store = require("../../website/api/_lib/store.js");
const PARAMS = require("../../contracts/params.json");

const PER_ENTRY = PARAMS.airdrop.perEntry;
const POOL_SLOTS = PARAMS.airdrop.poolSlots;

const DAY1 = new Date("2026-12-28T04:00:00Z");
const DAY2 = new Date("2026-12-29T04:00:00Z");
const DAY3 = new Date("2026-12-30T04:00:00Z");

async function register(db, wallet, when, { referrer = null } = {}) {
  const day = msg.dayKeyUTC8(when);
  const message = msg.buildMessage({ address: wallet.address, day, referrer, nonce: "0123456789abcdef" });
  const signature = await wallet.signMessage(message);
  return store.registerEntry(db, { address: wallet.address, referrer, message, signature, now: when });
}

/** Three wallets, one referral: alice invites bob on bob's first entry, and
 *  the referral is settled the way it will be in production — after bob has
 *  claimed on chain (migration 005: registration records it as pending). */
async function seed() {
  const db = await createDb();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const carol = Wallet.createRandom();

  assert.equal((await register(db, alice, DAY1)).code, "OK");
  assert.equal((await register(db, alice, DAY2)).code, "OK");
  assert.equal((await register(db, bob, DAY2, { referrer: alice.address.toLowerCase() })).code, "OK");
  assert.equal((await register(db, carol, DAY3)).code, "OK");
  const s = await db.query("select settle_airdrop_referral($1) as status", [bob.address.toLowerCase()]);
  assert.equal(s.rows[0].status, "settled");

  return { db, alice, bob, carol };
}

test("a frozen export contains every wallet, at the entry count the database holds", async () => {
  const { db, alice, bob, carol } = await seed();
  await db.query("select freeze_airdrop_allocations()");

  const doc = await snapshotFromClient(db, { status: "frozen" });
  const byAddress = Object.fromEntries(doc.allocations.map((r) => [r.address, r.entries]));

  assert.equal(doc.rehearsal, false);
  assert.equal(doc.status, "frozen");
  assert.equal(byAddress[alice.address.toLowerCase()], 3, "2 own entries + 1 referral credit");
  assert.equal(byAddress[bob.address.toLowerCase()], 1);
  assert.equal(byAddress[carol.address.toLowerCase()], 1);
  assert.equal(doc.summary.wallets, 3);
  assert.equal(doc.summary.entries, 5);
  assert.equal(BigInt(doc.summary.amount), BigInt(5 * PER_ENTRY));
  assert.equal(doc.fingerprint, fingerprint(doc.allocations));
});

test("the exported rows build a verifiable tree, independent of row order", async () => {
  const { db } = await seed();
  await db.query("select freeze_airdrop_allocations()");
  const doc = await snapshotFromClient(db, { status: "frozen" });

  const ledger = buildLedger(doc.allocations, "export");
  assert.ok(checkLedger(ledger).ok, "every proof verifies against the root it came with");

  // Same set, reversed: the root may not depend on how the database happened to
  // return its rows, or two exports of one ledger would produce two roots.
  const reversed = buildLedger([...doc.allocations].reverse(), "export");
  assert.equal(reversed.root, ledger.root);

  // And the ledger consumed the snapshot without complaint — the shape this
  // script writes is the shape the builder reads.
  for (const [address, claim] of Object.entries(ledger.claims)) {
    assert.equal(claim.e, doc.allocations.find((r) => r.address === address).entries);
  }
});

test("an unwritten freeze is refused, and so is a partial one", async () => {
  const { db } = await seed();

  await assert.rejects(
    () => snapshotFromClient(db, { status: "frozen" }),
    /no frozen allocations/,
    "exporting before the freeze would ship a root that never becomes the commitment"
  );

  // Freeze, then let one more wallet accrue: exactly the state a freeze run at
  // the wrong minute leaves behind.
  await db.query("select freeze_airdrop_allocations()");
  const late = Wallet.createRandom();
  await db.query(
    `insert into airdrop_allocations (address, base_entries, referral_entries, total_entries,
       per_entry, base_amount, bonus_amount, total_amount, status)
     values ($1, 1, 0, 1, $2, $2, 0, $2, 'accruing')`,
    [late.address.toLowerCase(), PER_ENTRY]
  );

  await assert.rejects(
    () => snapshotFromClient(db, { status: "frozen" }),
    /still accruing/,
    "a partial freeze must not produce a snapshot that silently drops wallets"
  );
});

test("an accruing export is labelled a rehearsal, never a commitment", async () => {
  const { db } = await seed();
  const doc = await snapshotFromClient(db, { status: "accruing" });
  assert.equal(doc.rehearsal, true);
  assert.equal(doc.status, "accruing");
  assert.equal(doc.summary.wallets, 3);
});

test("the pool ceiling is enforced, not assumed", async () => {
  const { db } = await seed();
  await db.query("select freeze_airdrop_allocations()");

  // Write a row no honest run can produce: one past the per-wallet cap.
  await db.query(
    `insert into airdrop_allocations (address, base_entries, referral_entries, total_entries,
       per_entry, base_amount, bonus_amount, total_amount, status, frozen_at)
     values ($1, 11, 0, 11, $2, 11 * $2::numeric, 0, 11 * $2::numeric, 'frozen', now())`,
    ["0x" + "ab".repeat(20), PER_ENTRY]
  );

  await assert.rejects(
    () => snapshotFromClient(db, { status: "frozen" }),
    /cap is 10/,
    "a hand-edited row must fail the export rather than reach a root"
  );
});

test("the exported total never exceeds the pool the contract will pay from", async () => {
  const { db, alice } = await seed();
  await db.query("select freeze_airdrop_allocations()");
  const doc = await snapshotFromClient(db, { status: "frozen" });

  const entries = doc.allocations.reduce((a, r) => a + r.entries, 0);
  assert.ok(entries <= POOL_SLOTS, `${entries} entries would not fit the ${POOL_SLOTS}-slot pool`);
  assert.equal(doc.rules.poolSlots, POOL_SLOTS);

  // Every address in the snapshot is lower-case hex: the leaf encoding is
  // abi.encodePacked(address, uint256), and a checksummed address is a different
  // 20 bytes of ASCII in the pre-image only if it is a string — but the front end
  // compares strings, so one case convention avoids a whole class of mismatch.
  for (const r of doc.allocations) assert.match(r.address, /^0x[0-9a-f]{40}$/);
  assert.match(alice.address.toLowerCase(), /^0x[0-9a-f]{40}$/);
});
