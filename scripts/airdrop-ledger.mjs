#!/usr/bin/env node
/**
 * Frozen ledger -> Merkle root + per-wallet proofs for OMCAirdrop.
 *
 *   node scripts/airdrop-ledger.mjs --input <snapshot.json> [options]
 *   node scripts/airdrop-ledger.mjs --check <root.json>
 *
 * The claim contract fixes the leaf encoding forever:
 *
 *     leaf = keccak256(abi.encodePacked(wallet, frozenEntries))
 *
 * and verifies proofs with OpenZeppelin's sorted-pair hashing. This tool builds
 * exactly that tree, so a proof it emits is the proof the contract accepts.
 * The same construction was already cross-checked against the compiled contract
 * on an in-memory EVM by contracts/tools/verify-merkle.mjs.
 *
 * Options
 *   --input <file>   snapshot: JSON [{address, entries}] (or CSV "0x..,5")
 *   --out <file>     default contracts/.mainnet-build/airdrop-root.json
 *   --site <file>    also write the claim page payload (root + claims only)
 *   --module <file>  also write the generated module /api/airdrop/proof reads
 *                    (website/api/_lib/ledger.generated.js)
 *   --check <file>   re-verify an existing root file: rebuild the root from the
 *                    proofs and check every proof against it
 *
 * Caps enforced here mirror the contract: entries in 1..10 per wallet. The
 * tree may commit more than the 1,000,000 pool slots: the pool is a claim-time
 * gate (OMCAirdrop.claim() stops at MAX_ENTRIES_TOTAL in claim order), so an
 * oversubscribed ledger is a valid, fully committed tree.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** ethers lives in db/ (the only package that installs it), so fall back there. */
function loadEthers() {
  const candidates = [import.meta.url, path.resolve("db", "package.json")];
  const errors = [];
  for (const base of candidates) {
    try {
      return createRequire(base)("ethers");
    } catch (e) {
      errors.push(e.message.split("\n")[0]);
    }
  }
  throw new Error("ethers not resolvable — run `npm install` in db/ or set NODE_PATH\n" + errors.join("\n"));
}
const { ethers } = loadEthers();

const PER_ENTRY = 20;
const POOL = 20_000_000;
const MAX_ENTRIES_PER_WALLET = 10;
const ADDR_RE = /^0x[0-9a-f]{40}$/;

/* ------------------------------ tree ------------------------------ */

export function leafOf(address, entries) {
  return ethers.keccak256(
    ethers.solidityPacked(["address", "uint256"], [address, BigInt(entries)])
  );
}

function hashPair(a, b) {
  // OpenZeppelin's MerkleProof sorts each pair before hashing, so the proof
  // does not carry an ordering bit.
  const [x, y] = a.toLowerCase() <= b.toLowerCase() ? [a, b] : [b, a];
  return ethers.keccak256(ethers.concat([x, y]));
}

export function buildLayers(leaves) {
  const layers = [leaves.slice()];
  let cur = leaves;
  while (cur.length > 1) {
    const next = [];
    for (let i = 0; i < cur.length; i += 2) {
      // Odd node is promoted unchanged (merkletreejs default, sortPairs: true).
      next.push(i + 1 < cur.length ? hashPair(cur[i], cur[i + 1]) : cur[i]);
    }
    layers.push(next);
    cur = next;
  }
  return layers;
}

export function proofFor(index, layers) {
  const proof = [];
  let i = index;
  for (let l = 0; l < layers.length - 1; l++) {
    const layer = layers[l];
    const sibling = i % 2 === 0 ? i + 1 : i - 1;
    if (sibling < layer.length) proof.push(layer[sibling]);
    i = Math.floor(i / 2);
  }
  return proof;
}

export function verifyProof(leaf, proof, root) {
  let h = leaf;
  for (const p of proof) h = hashPair(h, p);
  return h.toLowerCase() === root.toLowerCase();
}

/* ------------------------------ input ------------------------------ */

function readSnapshot(file) {
  const raw = fs.readFileSync(file, "utf8").trim();
  let rows;
  if (raw.startsWith("{") || raw.startsWith("[")) {
    const parsed = JSON.parse(raw);
    rows = Array.isArray(parsed) ? parsed : parsed.allocations || parsed.claims || [];
  } else {
    rows = raw
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(/[,\s]+/).filter(Boolean));
  }
  const out = [];
  for (const r of rows) {
    if (Array.isArray(r)) {
      out.push({ address: String(r[0] || "").trim(), entries: Number(r[1] ?? r[2]) });
    } else {
      out.push({
        address: String(r.address || r.wallet || "").trim(),
        entries: Number(r.entries ?? r.total_entries ?? r.frozenEntries),
      });
    }
  }
  return out;
}

export function normalizeRows(rows) {
  const seen = new Map();
  const problems = [];
  for (const row of rows) {
    const address = String(row.address || "").toLowerCase();
    const entries = Number(row.entries);
    if (!ADDR_RE.test(address)) {
      problems.push(`bad address: ${row.address}`);
      continue;
    }
    if (!Number.isInteger(entries) || entries < 1) {
      problems.push(`entries must be a positive integer for ${address} (got ${row.entries})`);
      continue;
    }
    if (entries > MAX_ENTRIES_PER_WALLET) {
      problems.push(`${address} has ${entries} entries, cap is ${MAX_ENTRIES_PER_WALLET}`);
      continue;
    }
    if (seen.has(address)) {
      // The ledger keeps one row per wallet, so a duplicate means two exports
      // were concatenated. Summing would silently inflate the commitment.
      problems.push(`duplicate address: ${address}`);
      continue;
    }
    seen.set(address, entries);
  }
  if (problems.length) throw new Error(problems.slice(0, 10).join("\n") + (problems.length > 10 ? `\n… ${problems.length - 10} more` : ""));

  const wallets = [...seen.keys()].sort();
  /* No pool check here: the 1,000,000 slots are allocated at claim time in
     claim order, not reserved by the ledger, so a tree summing to more than
     the pool is valid (the contract pays the first 1,000,000 entries claimed). */
  return wallets.map((address) => ({ address, entries: seen.get(address) }));
}

/* ------------------------------ build ------------------------------ */

function fingerprint(rows, sourceFile) {
  const body = rows.map((r) => `${r.address},${r.entries}`).join("\n");
  return {
    file: path.basename(sourceFile || ""),
    rows: rows.length,
    sha256: crypto.createHash("sha256").update(body).digest("hex"),
  };
}

export function buildLedger(rows, sourceFile) {
  const clean = normalizeRows(rows);
  /* Sort the leaves by hash before building. The root then depends only on the
     SET of allocations, not on the order the export happened to return them in,
     so two people freezing the same ledger get the same root. */
  const entries = clean
    .map((r) => ({ ...r, leaf: leafOf(r.address, r.entries) }))
    .sort((a, b) => (a.leaf.toLowerCase() < b.leaf.toLowerCase() ? -1 : 1));
  const leaves = entries.map((r) => r.leaf);
  const layers = buildLayers(leaves);
  const root = layers[layers.length - 1][0] ?? ethers.ZeroHash;

  const claims = {};
  entries.forEach((r, i) => {
    claims[r.address] = { e: r.entries, p: proofFor(i, layers) };
  });

  const histogram = {};
  for (const r of clean) histogram[r.entries] = (histogram[r.entries] || 0) + 1;

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: fingerprint(clean, sourceFile),
    params: { perEntry: PER_ENTRY, pool: POOL, maxEntriesPerWallet: MAX_ENTRIES_PER_WALLET },
    root,
    totals: {
      wallets: clean.length,
      totalEntries: clean.reduce((a, r) => a + r.entries, 0),
      totalOmc: clean.reduce((a, r) => a + r.entries * PER_ENTRY, 0),
      histogram,
    },
    claims,
  };
}

/* ------------------------------ check ------------------------------ */

export function checkLedger(doc) {
  const problems = [];
  const claims = doc.claims || {};
  const addresses = Object.keys(claims);
  if (!addresses.length) problems.push("no claims in file");

  const leaves = [];
  for (const address of addresses) {
    const c = claims[address];
    if (!ADDR_RE.test(address)) problems.push(`bad address: ${address}`);
    if (!Number.isInteger(c.e) || c.e < 1 || c.e > MAX_ENTRIES_PER_WALLET) {
      problems.push(`bad entries for ${address}: ${c.e}`);
    }
    const leaf = leafOf(address, c.e);
    leaves.push(leaf);
    if (!verifyProof(leaf, c.p || [], doc.root)) problems.push(`proof fails for ${address}`);
  }

  const rebuilt = (() => {
    const sorted = leaves.map((l) => l.toLowerCase()).sort();
    const layers = buildLayers(sorted);
    return layers[layers.length - 1][0] ?? ethers.ZeroHash;
  })();
  if (String(rebuilt).toLowerCase() !== String(doc.root).toLowerCase()) {
    problems.push(`root mismatch: file ${doc.root}, rebuilt ${rebuilt}`);
  }

  const totalEntries = addresses.reduce((a, k) => a + claims[k].e, 0);
  if (totalEntries !== doc.totals.totalEntries) {
    problems.push(`totalEntries: file ${doc.totals.totalEntries}, actual ${totalEntries}`);
  }
  if (totalEntries * PER_ENTRY !== doc.totals.totalOmc) {
    problems.push(`totalOmc inconsistent with entries (${totalEntries} x ${PER_ENTRY})`);
  }

  return { ok: problems.length === 0, problems, wallets: addresses.length, totalEntries, root: doc.root };
}

/* ------------------------------ cli ------------------------------ */

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
}

function printSummary(doc) {
  const t = doc.totals;
  console.log(`wallets      ${t.wallets}`);
  console.log(`entries      ${t.totalEntries}  (${(t.totalEntries / (POOL / PER_ENTRY) * 100).toFixed(2)}% of the ${POOL / PER_ENTRY} slots)`);
  console.log(`OMC owed     ${t.totalOmc.toLocaleString("en-US")}`);
  console.log(`distribution ${Object.keys(t.histogram).sort((a, b) => a - b).map((k) => `${k}x:${t.histogram[k]}`).join("  ")}`);
  console.log(`snapshot     ${doc.source.file} sha256 ${doc.source.sha256.slice(0, 16)}… (${doc.source.rows} rows)`);
  console.log(`root         ${doc.root}`);
}

function main() {
  const checkFile = arg("--check");
  if (checkFile) {
    const doc = JSON.parse(fs.readFileSync(checkFile, "utf8"));
    const res = checkLedger(doc);
    console.log(`check ${checkFile}`);
    console.log(`wallets ${res.wallets}  entries ${res.totalEntries}  root ${res.root}`);
    if (res.ok) {
      console.log("OK — every proof verifies and the root rebuilds to the same value");
      return;
    }
    console.error("FAIL");
    for (const p of res.problems) console.error("  - " + p);
    process.exitCode = 1;
    return;
  }

  const input = arg("--input");
  if (!input) {
    console.error("usage: node scripts/airdrop-ledger.mjs --input <snapshot.json> [--out file] [--site file] [--module file]");
    console.error("       node scripts/airdrop-ledger.mjs --check <root.json>");
    process.exit(2);
  }

  const rows = readSnapshot(input);
  const doc = buildLedger(rows, input);
  const out = arg("--out") || path.join("contracts", ".mainnet-build", "airdrop-root.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");

  printSummary(doc);
  console.log(`written      ${out}`);

  const site = arg("--site");
  if (site) {
    fs.mkdirSync(path.dirname(site), { recursive: true });
    fs.writeFileSync(
      site,
      JSON.stringify({
        root: doc.root,
        generatedAt: doc.generatedAt,
        perEntry: PER_ENTRY,
        claims: doc.claims,
      }) + "\n"
    );
    console.log(`site payload ${site} (${(fs.statSync(site).size / 1024).toFixed(0)} KB)`);
  }

  /* The claim page talks to /api/airdrop/proof, which reads a generated module
     inside the function tree (a Vercel function cannot read contracts/). This
     output is that module: one drop-in replacement of the file, never a patch,
     because the contract's setMerkleRoot replaces the whole ledger too. */
  const mod = arg("--module");
  if (mod) {
    fs.mkdirSync(path.dirname(mod), { recursive: true });
    const header = [
      "/**",
      " * GENERATED FILE — do not edit by hand.",
      " *",
      " * Published allocation tree for OMCAirdrop, written by",
      " *   node scripts/airdrop-ledger.mjs --input <snapshot> --module <this file>",
      " *",
      ` * source   ${doc.source.file}  sha256 ${doc.source.sha256}`,
      ` * wallets  ${doc.totals.wallets}`,
      ` * entries  ${doc.totals.totalEntries}`,
      ` * root     ${doc.root}`,
      " *",
      " * Rebuilt wholesale on every rotation: setMerkleRoot replaces the ledger, so a",
      " * partial file here would describe a tree that does not exist on chain.",
      " */",
      "module.exports = ",
    ].join("\n");
    fs.writeFileSync(
      mod,
      header +
        JSON.stringify({
          root: doc.root,
          generatedAt: doc.generatedAt,
          perEntry: PER_ENTRY,
          wallets: doc.totals.wallets,
          totalEntries: doc.totals.totalEntries,
          claims: doc.claims,
        }) +
        ";\n"
    );
    console.log(`api module   ${mod} (${(fs.statSync(mod).size / 1024).toFixed(0)} KB)`);
  }

  const res = checkLedger(doc);
  if (!res.ok) {
    console.error("self-check FAILED");
    for (const p of res.problems) console.error("  - " + p);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("airdrop-ledger.mjs")) {
  main();
}
