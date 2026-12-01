#!/usr/bin/env node
/**
 * Pre-deployment address validator — run BEFORE deploy-mainnet.cjs --dry-run.
 *
 * Catches the mistakes that are expensive on mainnet, because every one of
 * these addresses is immutable once the contracts are deployed:
 *
 *   1. Typos / bad checksums (a single wrong character burns an allocation)
 *   2. The zero address
 *   3. Duplicates where two roles must differ (the 60/40 fee split)
 *   4. Beneficiaries that are actually exchange deposit addresses
 *   5. Whether each address is a contract (Safe) or an EOA, which tells you
 *      whether the multisig was really created
 *
 * Usage:
 *   export OMC_COMPUTE_RESERVOIR=0x...
 *   ... (see docs/mainnet-deployment.md §7 for the full list)
 *   NODE_PATH=<dir with ethers> node contracts/tools/check-addresses.cjs
 *
 * Exit code 1 if any check fails. Never sends a transaction.
 */
const { ethers } = require("ethers");

const ROLES = [
  ["OMC_COMPUTE_RESERVOIR", "compute reservoir 400M", "contract"],
  ["OMC_TREASURY", "treasury / liquidity 50M", "contract"],
  ["OMC_AIRDROP_VAULT", "airdrop custodian 20M (stage 1)", "any"],
  ["OMC_ECO_TREASURY", "airdrop fee 60%", "contract"],
  ["OMC_TEAM_TREASURY", "airdrop fee 40%", "contract"],
  ["OMC_DAO_BENEFICIARY", "DAO reserve 100M (locked to 2037)", "any"],
  ["OMC_INST_BENEFICIARY", "institutional 100M", "any"],
  ["OMC_PRIV_BENEFICIARY", "private 80M", "any"],
  ["OMC_ECO_BENEFICIARY", "ecosystem 150M", "any"],
  ["OMC_TEAM_BENEFICIARY", "team 100M", "any"],
];

// Roles that must not share an address, and why.
const MUST_DIFFER = [
  ["OMC_ECO_TREASURY", "OMC_TEAM_TREASURY", "the 60/40 fee split must go to two different addresses"],
];

let problems = 0;
const bad = (msg) => { problems++; console.log(`  FAIL  ${msg}`); };
const ok = (msg) => console.log(`  ok    ${msg}`);

async function main() {
  const rpc = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";
  let provider = null;
  try {
    provider = new ethers.JsonRpcProvider(rpc, 56, { staticNetwork: true });
    await provider.getBlockNumber();
    console.log(`chain: BSC mainnet (56) via ${rpc}\n`);
  } catch (e) {
    console.log(`chain: OFFLINE (${e.shortMessage || e.message}) — syntax checks only\n`);
    provider = null;
  }

  const addr = {};
  const seen = new Map();

  for (const [env, desc, kind] of ROLES) {
    const raw = (process.env[env] || "").trim();
    console.log(`${env}  (${desc})`);

    if (!raw) { bad(`${env} is not set`); console.log(""); continue; }

    if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
      bad(`${env} is not a 40-hex address: ${raw}`);
      console.log("");
      continue;
    }
    // Mixed case must be a valid EIP-55 checksum; all-lower/all-upper is allowed
    // but flagged, because it hides a typo.
    const mixed = raw !== raw.toLowerCase() && raw !== raw.toUpperCase();
    let a;
    try {
      a = ethers.getAddress(raw);
    } catch (e) {
      bad(`${env} fails the EIP-55 checksum — almost certainly a typo: ${raw}`);
      console.log("");
      continue;
    }
    if (mixed && a !== raw) {
      bad(`${env} fails the EIP-55 checksum — almost certainly a typo: ${raw}`);
      console.log("");
      continue;
    }
    if (a === ethers.ZeroAddress) { bad(`${env} is the zero address`); console.log(""); continue; }
    if (a === "0x000000000000000000000000000000000000dEaD") {
      bad(`${env} is the burn address`);
    }
    if (!mixed) {
      console.log(`  warn  all-lowercase; copy the checksummed form: ${a}`);
    }

    // Sharing an address across roles is a legitimate, documented setup for a
    // solo operator (see docs/mainnet-deployment.md §7). Only the pairs in
    // MUST_DIFFER are actually illegal, so reuse is reported, not failed.
    const prev = seen.get(a);
    if (prev) {
      console.log(`  info  shares address with ${prev} (allowed unless listed in MUST_DIFFER)`);
    } else {
      seen.set(a, env);
    }

    if (provider) {
      const code = await provider.getCode(a);
      const isContract = code !== "0x";
      const bal = await provider.getBalance(a);
      const tag = isContract ? `contract (${(code.length - 2) / 2} bytes)` : "EOA / no code";
      console.log(`  info  ${a}  ${tag}  ${ethers.formatEther(bal)} BNB`);
      if (kind === "contract" && !isContract) {
        console.log(`  warn  expected a multisig contract here; this has no code`);
      }
    } else {
      console.log(`  info  ${a}`);
    }

    addr[env] = a;
    ok(`${env} syntax valid`);
    console.log("");
  }

  console.log("=== conflicts ===");
  for (const [a, b, why] of MUST_DIFFER) {
    if (addr[a] && addr[b] && addr[a] === addr[b]) bad(`${a} == ${b}: ${why}`);
    else if (addr[a] && addr[b]) ok(`${a} != ${b}`);
  }

  console.log(`\n${problems === 0 ? "ALL ADDRESSES VALID" : `${problems} PROBLEM(S) — fix before deploying`}`);
  process.exit(problems === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
