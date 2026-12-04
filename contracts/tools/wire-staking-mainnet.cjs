#!/usr/bin/env node
/**
 * wire-staking-mainnet.cjs — the last step after OMCStaking is deployed.
 *
 * The site reads its mainnet staking address from
 * `website/assets/js/stake-core.js` (profile `mainnet`). That value is baked
 * into a static file, so it cannot be discovered at runtime, and it must never
 * be a guess: an address that is not a contract turns the prompt's approve()
 * into an allowance nobody can spend, and the follow-up stake() reverts.
 *
 * So this tool does three things, in this order:
 *   1. refuses anything that is not a well-formed address;
 *   2. reads eth_getCode on chain 56 and refuses an address with no bytecode
 *      (unless --dry-run, which is for rehearsing the patch offline);
 *   3. rewrites only the marked line and prints the before/after.
 *
 * Usage:
 *   node contracts/tools/wire-staking-mainnet.cjs --staking 0x… [--token 0x…]
 *   node contracts/tools/wire-staking-mainnet.cjs --check
 *
 * Exit codes: 0 ok, 1 usage, 2 address has no code, 3 file/marker problem.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FILE = path.join(__dirname, "..", "..", "website", "assets", "js", "stake-core.js");
const DEFAULT_RPC = "https://bsc-dataseed.binance.org/";
const TOKEN_MAINNET = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";

const MARKER = "/* WIRED_BY:wire-staking-mainnet */";
const STAKING_RE = /(\/\* WIRED_BY:wire-staking-mainnet \*\/\r?\n\s*staking: )"([^"]*)"/;
const TOKEN_RE = /(var TOKEN_MAINNET = )"([^"]*)"/;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

function usage(msg) {
  if (msg) console.error("error: " + msg);
  console.error(
    "usage: node contracts/tools/wire-staking-mainnet.cjs --staking 0x<40 hex>" +
      " [--token 0x<40 hex>] [--rpc <url>] [--dry-run]\n" +
      "       node contracts/tools/wire-staking-mainnet.cjs --check"
  );
  process.exit(1);
}

function parseArgs(argv) {
  const out = { dryRun: false, check: false, staking: "", token: "", rpc: DEFAULT_RPC };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--check") out.check = true;
    else if (a === "--staking") out.staking = String(argv[++i] || "");
    else if (a === "--token") out.token = String(argv[++i] || "");
    else if (a === "--rpc") out.rpc = String(argv[++i] || "");
    else usage("unknown argument " + a);
  }
  return out;
}

async function codeAt(rpc, address) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getCode",
      params: [address, "latest"],
    }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "rpc error");
  return String(json.result || "0x");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const src = fs.readFileSync(FILE, "utf8");

  const stakeMatch = src.match(STAKING_RE);
  const tokenMatch = src.match(TOKEN_RE);
  if (!stakeMatch) {
    console.error("error: " + MARKER + " not found in " + FILE);
    process.exit(3);
  }

  const wiredStaking = stakeMatch[2];
  const wiredToken = tokenMatch ? tokenMatch[2] : "";

  if (args.check) {
    const ok = ADDR_RE.test(wiredStaking) && ADDR_RE.test(wiredToken);
    console.log(
      (ok ? "wired" : "not wired") +
        "  staking=" + (wiredStaking || "(empty)") +
        "  token=" + (wiredToken || "(empty)")
    );
    process.exit(ok ? 0 : 2);
  }

  if (!ADDR_RE.test(args.staking)) usage("--staking must be 0x + 40 hex chars");
  if (args.token && !ADDR_RE.test(args.token)) usage("--token must be 0x + 40 hex chars");
  if (args.staking.toLowerCase() === TOKEN_MAINNET.toLowerCase()) {
    usage("that is the token address, not a staking contract");
  }

  if (!args.dryRun) {
    const code = await codeAt(args.rpc, args.staking);
    if (!code || code === "0x" || code === "0x0") {
      console.error(
        "error: no contract code at " + args.staking + " on chain 56 (" + args.rpc + ").\n" +
          "Nothing was written. Deploy OMCStaking first, then re-run."
      );
      process.exit(2);
    }
    if (args.token) {
      const tcode = await codeAt(args.rpc, args.token);
      if (!tcode || tcode === "0x") {
        console.error("error: no contract code at token " + args.token + " on chain 56.");
        process.exit(2);
      }
    }
  }

  let next = src.replace(STAKING_RE, (_m, head) => head + '"' + args.staking + '"');
  if (args.token) {
    next = next.replace(TOKEN_RE, (_m, head) => head + '"' + args.token + '"');
  }

  if (next === src) {
    console.log("already wired to " + args.staking + " — nothing to do");
    return;
  }

  console.log("staking: " + (wiredStaking || "(empty)") + "  ->  " + args.staking);
  if (args.token) console.log("token:   " + (wiredToken || "(empty)") + "  ->  " + args.token);
  console.log("file:    " + path.relative(process.cwd(), FILE));

  if (args.dryRun) {
    console.log("dry run — not written");
    return;
  }

  fs.writeFileSync(FILE, next);
  console.log(
    "written. Next: node scripts/publish.mjs, then check /airdrop after a claim —\n" +
      "the card switches from the guide link to a real approve + stake."
  );
}

main().catch((e) => {
  console.error("error: " + e.message);
  process.exit(1);
});
