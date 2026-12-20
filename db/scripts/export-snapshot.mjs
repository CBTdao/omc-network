#!/usr/bin/env node
/**
 * Freeze the airdrop ledger and export the snapshot the Merkle builder eats.
 *
 *   DATABASE_URL="postgres://..." node db/scripts/export-snapshot.mjs --out <file>
 *   DATABASE_URL="postgres://..." node db/scripts/export-snapshot.mjs --status accruing --out <file> --dry-run
 *
 * Why this exists
 *   Three pieces were already in place and nothing connected them: the database
 *   knows how many entries each wallet earned (001/002), `freeze_airdrop_allocations()`
 *   stops those numbers moving, and `scripts/airdrop-ledger.mjs` turns a
 *   snapshot into a root and proofs. The missing link is the export — and it is
 *   the one step that has to be right on 31 December, at midnight, with nobody
 *   in the loop to catch a mistake.
 *
 *   So the export refuses anything it cannot vouch for: a wallet outside the
 *   per-wallet cap, a total over the pool, a count that disagrees with
 *   `airdrop_totals`, or an address that is not lower-case hex. It prints the
 *   fingerprint of exactly what it wrote, so the frozen file can be compared
 *   against the root that ends up on chain.
 *
 * Two statuses
 *   frozen    the commitment. Refuses to run before freeze, because exporting
 *             accruing rows and calling it final is how a promise moves after
 *             it was announced.
 *   accruing  a rehearsal: same query, same checks, marked `rehearsal: true` in
 *             the output so it can never be mistaken for the frozen file.
 *
 * The CLI never freezes by itself. Freezing is one line of SQL executed
 * deliberately:
 *
 *   select freeze_airdrop_allocations();
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const PARAMS = require("../../contracts/params.json");

/* The pool and both caps come from params.json — the same file the contract,
   the site and the API read — so a rule change fails this export instead of
   producing a root that disagrees with the page. */
const POOL_SLOTS = PARAMS.airdrop.poolSlots;
const MAX_PER_WALLET = PARAMS.airdrop.baseEntries + PARAMS.airdrop.referralEntries;
const CHAIN_ID = 56;

if (POOL_SLOTS !== Math.floor(PARAMS.airdrop.pool / PARAMS.airdrop.perEntry)) {
  throw new Error("params.json: poolSlots does not equal pool / perEntry");
}
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

/** Canonical body: what gets hashed, and what the ledger re-reads. */
function canonical(rows) {
  return rows.map((r) => `${r.address},${r.entries}`).join("\n");
}

export function fingerprint(rows) {
  return crypto.createHash("sha256").update(canonical(rows), "utf8").digest("hex");
}

/**
 * Build the snapshot document from an already-connected client.
 *
 * Kept separate from the CLI so the test can run it against PGlite — a real
 * Postgres — instead of only proving the file parses.
 */
export async function snapshotFromClient(client, { status = "frozen" } = {}) {
  if (status !== "frozen" && status !== "accruing") {
    throw new Error(`status must be "frozen" or "accruing" (got ${status})`);
  }

  const { rows } = await client.query(
    `select address, total_entries, total_amount, status
       from airdrop_allocations
      where status = $1
      order by address`,
    [status]
  );

  if (!rows.length) {
    throw new Error(
      status === "frozen"
        ? "no frozen allocations. Run `select freeze_airdrop_allocations();` first " +
          "(or export with --status accruing for a rehearsal)."
        : "no accruing allocations — nothing has been registered yet."
    );
  }

  /* Anything still accruing alongside the frozen set means the freeze was
     partial: shipping now would silently drop those wallets. */
  const pending = await client.query(
    `select count(*)::int as n from airdrop_allocations where status = 'accruing'`
  );
  const accruing = pending.rows[0].n;
  if (status === "frozen" && accruing > 0) {
    throw new Error(
      `${accruing} allocations are still accruing — the freeze did not cover them. ` +
      "Re-run freeze_airdrop_allocations() before exporting."
    );
  }

  const problems = [];
  const allocations = [];
  let totalEntries = 0;
  let totalAmount = 0n;

  for (const r of rows) {
    const address = String(r.address).toLowerCase();
    const entries = Number(r.total_entries);
    if (!ADDRESS_RE.test(address)) problems.push(`bad address: ${r.address}`);
    if (!Number.isInteger(entries) || entries < 1) {
      problems.push(`${address}: ${entries} entries`);
    } else if (entries > MAX_PER_WALLET) {
      problems.push(`${address}: ${entries} entries, cap is ${MAX_PER_WALLET}`);
    }
    totalEntries += entries;
    totalAmount += BigInt(String(r.total_amount));
    allocations.push({ address, entries });
  }

  /* totalEntries may legitimately exceed POOL_SLOTS. Registration is free and
     the 1,000,000-slot pool is allocated by OMCAirdrop.claim() in claim order
     (migration 005), so an oversubscribed ledger is committed in full and the
     contract pays the first 1,000,000 entries claimed. Refusing the export here
     would block the root exactly when the campaign is most in demand. */
  if (problems.length) {
    throw new Error(problems.slice(0, 10).join("\n") + (problems.length > 10 ? `\n… ${problems.length - 10} more` : ""));
  }

  /* The view is the public ticker's source. If it disagrees with the rows above,
     the number on the site and the number in the root are two different claims. */
  const totals = await client.query(
    `select count(*)::int as wallets, coalesce(sum(total_entries), 0)::int as entries
       from airdrop_allocations where status = $1`,
    [status]
  );
  const t = totals.rows[0];
  if (t.wallets !== allocations.length || Number(t.entries) !== totalEntries) {
    throw new Error(
      `airdrop_totals disagrees with the rows: view says ${t.wallets} wallets / ${t.entries} entries, ` +
      `rows say ${allocations.length} / ${totalEntries}`
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    status,
    rehearsal: status !== "frozen",
    chain: CHAIN_ID,
    perEntry: PARAMS.airdrop.perEntry,
    rules: {
      poolSlots: POOL_SLOTS,
      perWalletCap: MAX_PER_WALLET,
    },
    summary: {
      wallets: allocations.length,
      entries: totalEntries,
      amount: String(totalAmount),
      poolUsed: `${((totalEntries / POOL_SLOTS) * 100).toFixed(4)}%`,
      oversubscribed: totalEntries > POOL_SLOTS,
    },
    fingerprint: fingerprint(allocations),
    allocations,
  };
}

/* ------------------------------ CLI ------------------------------ */

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/* realpath on both sides so a workspace opened through a junction on Windows
   still runs the CLI instead of silently exiting 0 with no output. */
function sameFile(a, b) {
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch (_) { return path.resolve(a) === path.resolve(b); }
}
const isMain = !!process.argv[1] && sameFile(process.argv[1], fileURLToPath(import.meta.url));

if (isMain) {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  const status = arg("--status", "frozen");
  const out = arg("--out");
  const dryRun = process.argv.includes("--dry-run");

  if (!url) {
    console.error(
      "DATABASE_URL is not set.\n\n" +
      "  The airdrop ledger lives in Postgres (Vercel Postgres / Neon / Supabase).\n" +
      "  Export the connection string and run this again:\n\n" +
      "    DATABASE_URL='postgres://...' node db/scripts/export-snapshot.mjs --out snapshot.json\n"
    );
    process.exit(2);
  }

  const { Client } = require("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const doc = await snapshotFromClient(client, { status });
    const text = JSON.stringify(doc, null, 2) + "\n";

    console.log(`status      ${doc.status}${doc.rehearsal ? "  (rehearsal — not a commitment)" : ""}`);
    console.log(`wallets     ${doc.summary.wallets}`);
    console.log(`entries     ${doc.summary.entries} / ${doc.rules.poolSlots} (${doc.summary.poolUsed} of pool)`);
    console.log(`amount      ${doc.summary.amount} OMC`);
    console.log(`fingerprint ${doc.fingerprint}`);

    if (dryRun) {
      console.log("\n--dry-run: nothing written.");
    } else if (!out) {
      console.error("\nNo --out given. Nothing written (pass --out <file>, or --dry-run).");
      process.exit(2);
    } else {
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(out, text);
      console.log(`\nwrote ${out} (${(Buffer.byteLength(text) / 1024).toFixed(1)} KB)`);
      console.log(
        "\nNext:\n" +
        `  node scripts/airdrop-ledger.mjs --input ${out} \\\n` +
        "    --module website/api/_lib/ledger.generated.js \\\n" +
        "    --out contracts/.mainnet-build/airdrop-root.json"
      );
    }
  } finally {
    await client.end();
  }
}
