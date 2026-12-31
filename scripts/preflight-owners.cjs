#!/usr/bin/env node
/** READ-ONLY: who is the owner of each contract, and what lives at each address. */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const ROOT = path.join(__dirname, "..");
const { ethers } = require(path.join(ROOT, "db", "node_modules", "ethers"));
const RPC = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";

const ADDRS = {
  "OMCAirdrop.owner": "0xB3C388B7ddCa2b6c53F244Ff09529E62cfe68408",
  "OMCStaking.owner": "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
  "OMCReferral.owner": "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
  "OMCStaking.market": "0x996289D03FDFC945CaEfD914378183BdFAFa14FB",
  "OMCReferral.signer": "0x666077ec720FF662503C75F0e96de8c32F1d81e6",
};

const OMC = "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6";

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC, 56, { staticNetwork: true });

  for (const [label, addr] of Object.entries(ADDRS)) {
    const code = await provider.getCode(addr);
    const bal = await provider.getBalance(addr);
    const isContract = code !== "0x";
    let kind = isContract ? "CONTRACT" : "EOA";
    if (isContract) {
      try {
        const c = new ethers.Contract(addr, ["function getThreshold() view returns (uint256)", "function getOwners() view returns (address[])"], provider);
        const t = await c.getThreshold();
        const o = await c.getOwners();
        kind = `CONTRACT (Gnosis Safe: ${o.length} owners, threshold ${t})`;
      } catch { kind = `CONTRACT (code ${(code.length - 2) / 2} bytes)`; }
    }
    console.log(`${label.padEnd(22)} ${addr}  ${kind}`);
    console.log(`${"".padEnd(22)} balance: ${ethers.formatEther(bal)} BNB`);
  }

  // Is OMCComputeMarket deployed at the address staking points to?
  console.log("\n=== OMCComputeMarket at staking.market ===");
  const mcode = await provider.getCode(ADDRS["OMCStaking.market"]);
  console.log(`code size          : ${(mcode.length - 2) / 2} bytes`);
  if (mcode !== "0x") {
    const art = path.join(ROOT, "contracts", "artifacts", "OMCComputeMarket.json");
    if (fs.existsSync(art)) {
      const a = JSON.parse(fs.readFileSync(art, "utf8"));
      const iface = new ethers.Interface(a.abi);
      const expected = iface.getFunction("owner").selector;
      const probe = new ethers.Contract(ADDRS["OMCStaking.market"], ["function owner() view returns (address)"], provider);
      const own = await probe.owner();
      console.log(`owner() selector   : ${expected}`);
      console.log(`owner() on chain   : ${own}`);
      console.log(`looks like market  : ${mcode.length > 1000 ? "YES (has substantial code)" : "NO - small/unknown code"}`);
      console.log(`market owner       : ${own}`);
    }
  }

  // OMCToken balance of the market / staking
  console.log("\n=== OMC token balances ===");
  const tok = new ethers.Contract(OMC, ["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)", "function totalSupply() view returns (uint256)"], provider);
  console.log(`symbol             : ${await tok.symbol()}`);
  console.log(`totalSupply        : ${ethers.formatEther(await tok.totalSupply())}`);
  for (const [label, addr] of Object.entries(ADDRS)) {
    console.log(`${label.padEnd(22)} ${ethers.formatEther(await tok.balanceOf(addr))} OMC`);
  }
}
main().catch((e) => { console.error("FAILED:", e.shortMessage || e.message); process.exit(1); });
