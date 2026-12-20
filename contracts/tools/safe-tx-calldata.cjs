#!/usr/bin/env node
/**
 * Print the calldata for the transactions the Safe has to send on the closing
 * weekend and on TGE day.
 *
 * These are the calls that an EOA cannot make, because the owner of the
 * contract is the multisig. Printing the exact calldata means the Safe UI
 * work is copy-paste rather than a construction: nothing here is signed, and
 * nothing here is sent.
 *
 * The calls, in the order they have to happen:
 *
 *   1. OMCReferral.setAirdrop(claim contract)   the referral reward path
 *      needs the claim contract to ask `claimed(wallet) > 0`. Until this is
 *      set, the address is zero and every reward reverts.
 *   2. OMCStaking.setMarket(compute market)      registers the market, so a
 *      failed job can be paid for out of the provider's bond. Until this is
 *      set, the slash path reverts.
 *   3. OMCToken.approve(staking, amount)         the reward pool needs an
 *      allowance before it can be funded. The approve alone is harmless.
 *   4. OMCStaking.fundRewards(amount)             tops the pool up. Funding
 *      without the approve reverts; both go in one Safe batch, in this order.
 *
 * Usage:
 *   node contracts/tools/safe-tx-calldata.cjs
 *   node contracts/tools/safe-tx-calldata.cjs --funding 5000000
 *                                [--market 0x<market>]
 */
"use strict";

const path = require("node:path");
const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");

const ADDRESSES = {
  token: "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B",
  staking: "0x4349e4011425Bcc68582021E848f75368cFe4287",
  referral: "0x849195E35B62558436644262B568C3D1F9249Dc0",
  airdrop: "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6",
  safeProtocol: "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
  safeTreasury: "0x033491551A29929Ece160a8156C6D89FF5E90A3b",
};

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  return String(process.argv[i + 1] || "");
}

/* The market is deployed (2026-12-20), so the default is its real address.
   Passing --market still overrides it, which is the habit to keep. */
const market = arg("market", "0x996289D03FDFC945CaEfD914378183BdFAFa14FB");
const funding = arg("funding", "5000000");

const tokenIface = new ethers.Interface([
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const stakingIface = new ethers.Interface([
  "function setMarket(address m)",
  "function fundRewards(uint256 amount)",
]);
const referralIface = new ethers.Interface([
  "function setAirdrop(address newAirdrop)",
]);

function batch(label, to, data, note) {
  console.log("  " + label);
  console.log("    to    " + to);
  console.log("    value 0");
  console.log("    data  " + data);
  if (note) console.log("    note  " + note);
  console.log("");
}

function main() {
  console.log("=== Safe transactions for the closing weekend and TGE ===");
  console.log("  Nothing here is signed or sent. These are the calls the");
  console.log("  multisig has to make, because the contract owner is the Safe.");
  console.log("");

  console.log("[1] register the claim contract with the referral reward contract");
  batch(
    "OMCReferral.setAirdrop",
    ADDRESSES.referral,
    referralIface.encodeFunctionData("setAirdrop", [ADDRESSES.airdrop]),
    "until this lands, the referral reward path reverts — the contract has no"
  );

  console.log("[2] register the compute market with the staking contract");
  if (market) {
    batch(
      "OMCStaking.setMarket",
      ADDRESSES.staking,
      stakingIface.encodeFunctionData("setMarket", [market]),
      "until this lands, a failed job cannot be refunded out of the provider's bond"
    );
  } else {
    console.log("  OMCStaking.setMarket");
    console.log("    to    " + ADDRESSES.staking);
    console.log("    value 0");
    console.log("    data  setMarket(<market address>)");
    console.log("    note  no market address given — pass --market 0x... to print");
    console.log("          the exact calldata");
    console.log("");
  }

  console.log("[3] fund the staking reward pool (two calls, one batch, in this order)");
  const amount = ethers.parseUnits(funding, 18);
  batch(
    "OMCToken.approve",
    ADDRESSES.token,
    tokenIface.encodeFunctionData("approve", [ADDRESSES.staking, amount]),
    "the approve alone is harmless; funding without it reverts"
  );
  batch(
    "OMCStaking.fundRewards",
    ADDRESSES.staking,
    stakingIface.encodeFunctionData("fundRewards", [amount]),
    `${funding} OMC — only this money can ever pay staking rewards`
  );

  console.log("[what the owner of each contract is]");
  console.log("  OMCStaking    owner  " + ADDRESSES.safeProtocol + "  (2-of-3)");
  console.log("  OMCReferral   owner  " + ADDRESSES.safeProtocol + "  (2-of-3)");
  console.log("  OMCAirdrop    owner  (EOA B at the moment — see the runbook)");
  console.log("  token         owner  nobody: the supply is fixed and there is no mint");
  console.log("");
  console.log("[the reward pool number is a choice, not a constant]");
  console.log("  --funding <OMC> changes it. The published schedule is 10,000,000 OMC");
  console.log("  in year one, and the pool pays out from what is in it — an underfunded");
  console.log("  pool caps the payouts instead of eating staked principal.");
}

main();
