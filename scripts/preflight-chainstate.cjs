#!/usr/bin/env node
/**
 * READ-ONLY preflight for the TGE closeout (2026-12-31).
 *
 * Reads BSC mainnet (chainId 56) state for the three deployed contracts and
 * compares it against the locally published ledger. Sends nothing, writes
 * nothing on chain.
 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.join(__dirname, "..");
const { ethers } = require(path.join(ROOT, "db", "node_modules", "ethers"));

const RPC = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";

const AIRDROP = "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6";
const STAKING = "0x4349e4011425Bcc68582021E848f75368cFe4287";
const REFERRAL = "0x849195E35B62558436644262B568C3D1F9249Dc0";

const ABI = [
  // OMCAirdrop
  "function merkleRoot() view returns (bytes32)",
  "function poolRemaining() view returns (uint256)",
  "function totalEntriesClaimed() view returns (uint256)",
  "function owner() view returns (address)",
  // OMCStaking
  "function market() view returns (address)",
  "function rewardLiquidity() view returns (uint256)",
  "function owner() view returns (address)",
  // OMCReferral
  "function airdrop() view returns (address)",
  "function owner() view returns (address)",
  "function signer() view returns (address)",
];

const ZERO = "0x0000000000000000000000000000000000000000";

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC, 56, { staticNetwork: true });
  const net = await provider.getNetwork();
  const block = await provider.getBlockNumber();
  console.log(`rpc      : ${RPC}`);
  console.log(`chainId  : ${net.chainId}`);
  console.log(`block    : ${block}`);
  console.log("");

  const out = {};

  // ---------- OMCAirdrop ----------
  const ad = new ethers.Contract(AIRDROP, ABI, provider);
  const [root, poolRemaining, totalClaimed, adOwner] = await Promise.all([
    ad.merkleRoot(),
    ad.poolRemaining(),
    ad.totalEntriesClaimed(),
    ad.owner(),
  ]);
  out.airdrop = {
    address: AIRDROP,
    merkleRoot: root,
    poolRemaining: poolRemaining.toString(),
    totalEntriesClaimed: totalClaimed.toString(),
    owner: adOwner,
  };
  console.log("=== OMCAirdrop ===");
  console.log(`address             : ${AIRDROP}`);
  console.log(`merkleRoot          : ${root}`);
  console.log(`poolRemaining       : ${poolRemaining.toString()}`);
  console.log(`totalEntriesClaimed : ${totalClaimed.toString()}`);
  console.log(`owner               : ${adOwner}`);
  console.log("");

  // ---------- OMCStaking ----------
  const st = new ethers.Contract(STAKING, ABI, provider);
  const [market, rewardLiquidity, stOwner] = await Promise.all([
    st.market(),
    st.rewardLiquidity(),
    st.owner(),
  ]);
  out.staking = {
    address: STAKING,
    market,
    rewardLiquidity: rewardLiquidity.toString(),
    owner: stOwner,
  };
  console.log("=== OMCStaking ===");
  console.log(`address             : ${STAKING}`);
  console.log(`market              : ${market} ${market === ZERO ? "(ZERO — market NOT wired)" : ""}`);
  console.log(`rewardLiquidity     : ${rewardLiquidity.toString()} ${rewardLiquidity.toString() === "0" ? "(ZERO — no reward funding)" : ""}`);
  console.log(`owner               : ${stOwner}`);
  console.log("");

  // ---------- OMCReferral ----------
  const rf = new ethers.Contract(REFERRAL, ABI, provider);
  const [refAirdrop, refOwner, refSigner] = await Promise.all([
    rf.airdrop(),
    rf.owner(),
    rf.signer(),
  ]);
  out.referral = {
    address: REFERRAL,
    airdrop: refAirdrop,
    owner: refOwner,
    signer: refSigner,
  };
  console.log("=== OMCReferral ===");
  console.log(`address             : ${REFERRAL}`);
  console.log(`airdrop             : ${refAirdrop} ${refAirdrop === ZERO ? "(ZERO — airdrop NOT wired)" : ""}`);
  console.log(`owner               : ${refOwner}`);
  console.log(`signer              : ${refSigner}`);
  console.log("");

  // ---------- local ledger vs chain ----------
  console.log("=== ledger.generated.js vs chain ===");
  const ledgerPath = path.join(ROOT, "website", "api", "_lib", "ledger.generated.js");
  const raw = fs.readFileSync(ledgerPath, "utf8");
  const m = raw.match(/module\.exports\s*=\s*(\{[\s\S]*?\});/);
  if (!m) {
    console.log("FAIL: could not parse module.exports from ledger.generated.js");
  } else {
    const led = JSON.parse(m[1]);
    out.ledger = {
      root: led.root,
      generatedAt: led.generatedAt,
      wallets: led.wallets,
      totalEntries: led.totalEntries,
      perEntry: led.perEntry,
    };
    console.log(`local root          : ${led.root}`);
    console.log(`chain root          : ${root}`);
    console.log(`match               : ${led.root.toLowerCase() === root.toLowerCase() ? "YES" : "NO — MISMATCH"}`);
    console.log(`generatedAt         : ${led.generatedAt}`);
    console.log(`wallets / entries   : ${led.wallets} / ${led.totalEntries}`);
    console.log(`perEntry            : ${led.perEntry}`);
  }
  console.log("");

  const outPath = path.join(ROOT, "contracts", ".mainnet-build", "preflight-chainstate.json");
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(`report written      : ${outPath}`);
}

main().catch((e) => {
  console.error("FAILED:", e.shortMessage || e.message);
  process.exit(1);
});
