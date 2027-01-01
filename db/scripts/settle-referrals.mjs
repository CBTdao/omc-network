#!/usr/bin/env node
/**
 * Settle pending referral bonuses after the invitee has claimed on chain.
 *
 * Since migration 005 an invite is recorded in airdrop_referral_pending when
 * the invitee registers their first entry (signing is free), and it becomes a
 * referral entry for the inviter (20 OMC, up to 5) only once the invitee has
 * actually paid the 0.01 BNB claim fee on chain. This is the same condition
 * the OMB reward token has always enforced (airdrop.claimed(invitee) > 0).
 *
 * The keeper is deliberately simple because it only moves the ledger:
 *
 *   1. read every open row of airdrop_referral_pending;
 *   2. ask OMCAirdrop.claimed(invitee) and, for wallets that claimed through
 *      the one-step instant claim, OMCInstantClaim.instantClaimed(invitee) on
 *      BNB Smart Chain (pure view calls);
 *   3. for each invitee that has claimed, call settle_airdrop_referral().
 *
 * What settle_airdrop_referral() does (see migration 005):
 *   - refuses an inviter with no entry of their own, or already at the cap;
 *   - writes the referral row and bumps the inviter's allocation, including
 *     a frozen row (a settled referral is a new commitment; the next root
 *     rotation replaces the leaf with the larger frozenEntries count, while
 *     claimed[wallet] keeps what was already paid, so only the difference is
 *     claimable);
 *   - is idempotent: re-running on a settled invitee returns 'already_settled'.
 *
 * Run it after each root rotation (or on a schedule). Nothing is written to
 * the ledger without --execute; the default is a dry run.
 *
 * Usage:
 *   DATABASE_URL=postgres://... node db/scripts/settle-referrals.mjs
 *   DATABASE_URL=postgres://... node db/scripts/settle-referrals.mjs --execute
 *   ... --contract 0x...   override the claim contract (else AIRDROP_CLAIM_CONTRACT,
 *                          else website/airdrop.json airdrop.claimContract)
 *   ... --rpc https://...  override BSC_RPC_URL
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, "..", "..", "website");

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
/* keccak256("claimed(address)")[0..4] — OMCAirdrop.claimed(address) view. */
export const CLAIMED_SEL = "0xc884ef83";
/* keccak256("instantClaimed(address)")[0..4] — OMCInstantClaim.instantClaimed
   view. A post-freeze wallet claims through OMCInstantClaim instead of the
   frozen Merkle tree, so an invitee counts as claimed when either counter is
   above zero. Both are read before calling a wallet unclaimed. */
export const INSTANT_CLAIMED_SEL = "0x6749a4e3";
export const INSTANT_CLAIM_CONTRACT = "0xf794d9b2b60746cfedb86fe2e56126879349add9";
export const BSC_RPC = process.env.BSC_RPC_URL || "https://bsc-dataseed.bnbchain.org";

/** Where the claim contract is recorded: env first, then the published feed. */
export function claimContract(override = null) {
  const candidates = [override, process.env.AIRDROP_CLAIM_CONTRACT];
  try {
    const feed = JSON.parse(fs.readFileSync(path.join(SITE, "airdrop.json"), "utf8"));
    candidates.push(feed && feed.airdrop && feed.airdrop.claimContract);
  } catch (_) { /* missing feed is handled by the caller */ }
  for (const c of candidates) {
    if (typeof c === "string" && /^0x[0-9a-fA-F]{40}$/.test(c)) return c.toLowerCase();
  }
  return null;
}

/** Open (unsettled) invite rows waiting for the invitee's on-chain claim. */
export async function openPending(client) {
  const { rows } = await client.query(
    `select invitee, inviter, created_at
       from airdrop_referral_pending
      where settled_at is null
      order by created_at, invitee`
  );
  return rows
    .filter((r) => ADDRESS_RE.test(r.invitee) && ADDRESS_RE.test(r.inviter))
    .map((r) => ({ invitee: r.invitee, inviter: r.inviter, createdAt: r.created_at }));
}

async function ethCall(fetchImpl, rpc, to, data) {
  const res = await fetchImpl(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`rpc HTTP ${res.status}`);
  const j = await res.json();
  if (!j || typeof j.result !== "string" || !/^0x[0-9a-fA-F]*$/.test(j.result)) {
    throw new Error((j && j.error && j.error.message) || "rpc returned no result");
  }
  return BigInt(j.result === "0x" ? "0x0" : j.result);
}

/**
 * Ask the chain which invitees have claimed at least one entry.
 * Returns a Set of lower-case addresses. Throws on RPC failure: a keeper that
 * treats "RPC down" as "nobody claimed" would just silently do nothing, which
 * is safe, but a keeper that treats it as claimed would settle wrongly — so
 * any transport error aborts the run instead of guessing.
 */
export async function claimedOnChain(invitees, { rpc = BSC_RPC, contract, instantContract = null, fetchImpl = fetch, concurrency = 8 } = {}) {
  const claimed = new Set();
  const list = [...new Set(invitees.map((a) => a.toLowerCase()))];
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const a = list[next++];
      const word = "0".repeat(24) + a.slice(2);
      const n = await ethCall(fetchImpl, rpc, contract, CLAIMED_SEL + word);
      if (n > 0n) { claimed.add(a); continue; }
      if (instantContract) {
        const m = await ethCall(fetchImpl, rpc, instantContract, INSTANT_CLAIMED_SEL + word);
        if (m > 0n) claimed.add(a);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return claimed;
}

/**
 * Call settle_airdrop_referral() for every open invitee whose address is in
 * `claimed`. Returns per-invitee status and a tally. Injected client so the
 * test can run it against PGlite.
 */
export async function settleClaimed(client, claimed, { claimTxOf = null } = {}) {
  const pending = await openPending(client);
  const results = [];
  const counts = {};
  for (const p of pending) {
    if (!claimed.has(p.invitee)) continue;
    const tx = claimTxOf ? claimTxOf(p.invitee) : null;
    const { rows } = await client.query(
      "select settle_airdrop_referral($1, $2) as status",
      [p.invitee, tx || null]
    );
    const status = rows[0] && rows[0].status;
    counts[status] = (counts[status] || 0) + 1;
    results.push({ ...p, status });
  }
  return { results, counts };
}

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const DRY = !process.argv.includes("--execute");
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    console.error("DATABASE_URL is required (the referral ledger lives in Postgres).");
    process.exit(2);
  }
  const contract = claimContract(arg("--contract"));
  if (!contract) {
    console.error(
      "No claim contract address. Set AIRDROP_CLAIM_CONTRACT, pass --contract, " +
      "or publish airdrop.claimContract in website/airdrop.json first.\n" +
      "Before deployment no wallet can have claimed, so there is nothing to settle."
    );
    process.exit(2);
  }
  const rpc = arg("--rpc", BSC_RPC);

  const { Client } = require("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const pending = await openPending(client);
    console.log(`open pending invites : ${pending.length}`);
    if (!pending.length) {
      console.log("Nothing to settle.");
      return;
    }

    const instantContract = arg("--instant-contract", process.env.INSTANT_CLAIM_CONTRACT || INSTANT_CLAIM_CONTRACT);
    const claimed = await claimedOnChain(pending.map((p) => p.invitee), { rpc, contract, instantContract });
    const ready = pending.filter((p) => claimed.has(p.invitee));
    console.log(`invitees claimed     : ${ready.length}`);

    if (DRY) {
      console.log("\n--- DRY RUN — nothing written to the ledger ---");
      for (const p of ready) console.log(`  settle ${p.inviter} <- ${p.invitee} (claimed)`);
      console.log("\nRe-run with --execute to settle.");
      return;
    }

    const { results, counts } = await settleClaimed(client, claimed);
    for (const r of results) console.log(`  ${r.status.padEnd(22)} ${r.inviter} <- ${r.invitee}`);
    console.log(`\nsettled this run     : ${JSON.stringify(counts)}`);
    console.log(
      "Reminder: a newly settled bonus reaches the claim tree only after the next " +
      "root rotation (freeze_airdrop_allocations -> export-snapshot -> setMerkleRoot)."
    );
  } finally {
    await client.end();
  }
}

/* realpath on both sides: on Windows a workspace opened through a junction
   (C://Users//… vs the real G://… target) makes a plain path.resolve compare
   fail, and a keeper that silently does nothing is the worst failure mode. */
function sameFile(a, b) {
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch (_) { return path.resolve(a) === path.resolve(b); }
}
const isMain = !!process.argv[1] && sameFile(process.argv[1], fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
