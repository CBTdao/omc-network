#!/usr/bin/env node
/**
 * READ-ONLY: does every command in docs/tge-closeout-2026-12-31.md still match
 * the real script's argument names?
 *
 * For each (script, flag) pair the doc mentions, this checks:
 *   - the script file exists
 *   - the script actually contains that flag string in its source
 *   - the flag is spelled the same way the doc spells it
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");

/* doc step -> [script, flags the doc passes] */
const CHECKS = [
  ["step 1  settle referrals", "db/scripts/settle-referrals.mjs", ["--execute"]],
  ["step 3.1 export frozen", "db/scripts/export-snapshot.mjs", ["--status", "--out"]],
  ["step 3.2 build tree", "scripts/airdrop-ledger.mjs", ["--input", "--module", "--out"]],
  ["step 4  rotate root", "contracts/tools/rotate-airdrop-root.cjs", ["--dry-run", "--execute"]],
  ["step 5  publish", "scripts/publish.mjs", []],
  ["2.0    propose batch", "contracts/tools/propose-safe-batch.cjs", ["--dry-run"]],
  ["2.0    propose signed", "contracts/tools/propose-safe-batch-signed.cjs", ["--key-file"]],
  ["2.0    sign page", "contracts/tools/build-safe-sign-page.cjs", []],
  ["2.0    local proof", "contracts/tools/prove-safe-batch-local.cjs", []],
  ["2.0    hash crosscheck", "contracts/tools/cross-check-safe-hash.cjs", []],
  ["2.0    import check", "contracts/tools/check-safe-batch.cjs", []],
  ["2.1D   verify batch", "contracts/tools/verify-safe-batch.cjs", []],
  ["2.2    calldata", "contracts/tools/safe-tx-calldata.cjs", ["--funding"]],
  ["2.3    rehearse", "contracts/tools/rehearse-safe-batch.cjs", []],
  ["3.1    deploy market", "contracts/tools/deploy-market-mainnet.cjs", ["--dry-run", "--deploy", "--verify"]],
];

let bad = 0;
console.log("=== doc command vs script reality ===\n");
for (const [label, rel, flags] of CHECKS) {
  const p = path.join(ROOT, rel);
  const exists = fs.existsSync(p);
  if (!exists) {
    console.log(`MISSING  ${label}\n         ${rel}  <-- file does not exist`);
    bad++;
    continue;
  }
  const src = fs.readFileSync(p, "utf8");
  const missing = flags.filter((f) => !src.includes(f));
  const state = missing.length ? `FLAG MISMATCH: ${missing.join(" ")}` : "ok";
  if (missing.length) bad++;
  console.log(`${missing.length ? "MISMATCH" : "ok      "}  ${label}`);
  console.log(`         ${rel}  [${state}]`);
}
console.log("");

/* The doc names an env var for the rotation; check the tool really reads it. */
console.log("=== env var names referenced by the doc's tools ===");
const ENV_CHECKS = [
  ["contracts/tools/rotate-airdrop-root.cjs", ["OMC_AIRDROP_ADDRESS", "OMC_AIRDROP_OWNER_KEY", "OMC_EXPECT_CHAIN_ID"]],
  ["contracts/tools/deploy-market-mainnet.cjs", ["OMC_MAINNET_DEPLOYER_KEY", "OMC_MARKET_DEPLOYER_KEY", "OMC_MAINNET_RPC", "OMC_SAFE_PROTOCOL", "OMC_SAFE_TREASURY", "OMC_SCHEDULER"]],
];
for (const [rel, vars] of ENV_CHECKS) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const missing = vars.filter((v) => !src.includes(v));
  console.log(`${missing.length ? "MISMATCH" : "ok      "}  ${rel}${missing.length ? "  missing: " + missing.join(" ") : ""}`);
  if (missing.length) bad++;
}
console.log("");

/* The freeze function the doc tells you to run by hand. */
console.log("=== freeze_airdrop_allocations() exists in migrations? ===");
let foundFreeze = false;
for (const f of walk(path.join(ROOT, "db"))) {
  if (!/\.(sql|mjs|js)$/.test(f)) continue;
  const src = fs.readFileSync(f, "utf8");
  if (src.includes("freeze_airdrop_allocations")) {
    foundFreeze = true;
    console.log(`ok       ${path.relative(ROOT, f)}`);
  }
}
if (!foundFreeze) { console.log("MISSING  no file defines freeze_airdrop_allocations()"); bad++; }
console.log("");

/* The safe batch file the doc points at. */
console.log("=== files the doc points at ===");
const FILES = [
  "contracts/deployments/safe-batch-funding.json",
  "docs/safe-mobile-signing.md",
  "website/api/_lib/ledger.generated.js",
];
for (const rel of FILES) {
  const ok = fs.existsSync(path.join(ROOT, rel));
  console.log(`${ok ? "ok      " : "MISSING "}  ${rel}`);
  if (!ok) bad++;
}
console.log("");

/* Doc §0 claims vs what the doc itself says later — flag internal contradictions. */
console.log("=== internal consistency of the doc's own status table ===");
const doc = fs.readFileSync(path.join(ROOT, "docs", "tge-closeout-2026-12-31.md"), "utf8");
const claims = [
  ["§0 says staking market slot is still 0", /OMCStaking.*market 槽仍为 0/],
  ["§0 says referral airdrop slot is still 0", /airdrop 槽仍为 0/],
  ["§2.5 says rewardLiquidity = 0", /rewardLiquidity\s*=\s*0`/],
  ["§2 says 4 Safe txs still pending", /多签要发的交易/],
  ["§5 says deployer key no longer needed", /主网部署者私钥.*不再需要/],
];
for (const [label, re] of claims) {
  console.log(`         ${re.test(doc) ? "present" : "absent "}  ${label}`);
}

console.log(`\n${bad === 0 ? "ALL DOC COMMANDS MATCH" : bad + " PROBLEM(S) FOUND"}`);
process.exit(bad === 0 ? 0 : 1);

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}
