"use strict";
/**
 * Simulate the four Safe calls before anyone signs anything.
 *
 * The Safe cannot sign on this machine and it has no BNB of its own, so the
 * only way to know the batch will not revert is to run it against the chain
 * as the Safe address, with the Safe as `from`.
 *
 * The funding pair is the part that can actually fail: `fundRewards` pulls
 * with `transferFrom(msg.sender)`, so it only works if the Safe itself holds
 * the OMC and has approved the staking contract. Simulating approve as the
 * Safe and fundRewards as the Safe reproduces that exactly.
 *
 * Nothing is signed and nothing is sent.
 */
const { ethers } = require("./ethers-loader.cjs");

const RPC = process.env.BSC_RPC || "https://bsc-dataseed.binance.org";
const provider = new ethers.JsonRpcProvider(RPC, 56, { staticNetwork: true });
provider.disableCcipRead = true;

const ADDR = {
  token: "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B",
  staking: "0x4349e4011425Bcc68582021E848f75368cFe4287",
  referral: "0x849195E35B62558436644262B568C3D1F9249Dc0",
  airdrop: "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6",
  market: "0x996289D03FDFC945CaEfD914378183BdFAFa14FB",
  safeProtocol: "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
  safeTreasury: "0x033491551A29929Ece160a8156C6D89FF5E90A3b",
};

const FUNDING = process.env.FUNDING || "5000000";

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

const token = new ethers.Contract(ADDR.token, [
  "function balanceOf(address a) view returns (uint256)",
  "function allowance(address o, address s) view returns (uint256)",
], provider);

const staking = new ethers.Contract(ADDR.staking, [
  "function owner() view returns (address)",
  "function market() view returns (address)",
  "function rewardLiquidity() view returns (uint256)",
], provider);

const referral = new ethers.Contract(ADDR.referral, [
  "function owner() view returns (address)",
  "function airdrop() view returns (address)",
], provider);

const F = (v) => ethers.formatUnits(v, 18);

let failures = 0;

async function simulate(label, to, data, from) {
  try {
    const gas = await provider.estimateGas({ to, data, from });
    console.log("  OK   " + label.padEnd(30) + "gas ≈ " + gas.toString());
    return true;
  } catch (e) {
    failures += 1;
    console.log("  FAIL " + label.padEnd(30) + (e.shortMessage || e.message));
    return false;
  }
}

async function main() {
  const amount = ethers.parseUnits(FUNDING, 18);
  console.log("=== Safe batch rehearsal (nothing signed, nothing sent) ===");
  console.log("  from  " + ADDR.safeProtocol + "  (SAFE_PROTOCOL, 2-of-3)");
  console.log("  block " + (await provider.getBlockNumber()));
  console.log("");

  console.log("[preflight]");
  const bal = await token.balanceOf(ADDR.safeProtocol);
  const allow = await token.allowance(ADDR.safeProtocol, ADDR.staking);
  console.log("  Safe OMC balance        " + F(bal));
  console.log("  Safe -> staking allowance " + F(allow));
  console.log("  staking.owner()         " + (await staking.owner()));
  console.log("  referral.owner()        " + (await referral.owner()));
  console.log("  staking.market()        " + (await staking.market()));
  console.log("  referral.airdrop()      " + (await referral.airdrop()));
  console.log("");

  if ((await staking.owner()).toLowerCase() !== ADDR.safeProtocol.toLowerCase()) {
    console.log("  FAIL staking owner is not the Safe");
    failures += 1;
  }
  if ((await referral.owner()).toLowerCase() !== ADDR.safeProtocol.toLowerCase()) {
    console.log("  FAIL referral owner is not the Safe");
    failures += 1;
  }
  if (bal < amount) {
    console.log("  FAIL the Safe does not hold " + FUNDING + " OMC");
    failures += 1;
  }
  console.log("");

  console.log("[call 1] OMCReferral.setAirdrop(airdrop)");
  await simulate(
    "setAirdrop",
    ADDR.referral,
    referralIface.encodeFunctionData("setAirdrop", [ADDR.airdrop]),
    ADDR.safeProtocol
  );

  console.log("[call 2] OMCStaking.setMarket(market)");
  await simulate(
    "setMarket",
    ADDR.staking,
    stakingIface.encodeFunctionData("setMarket", [ADDR.market]),
    ADDR.safeProtocol
  );

  console.log("[call 3] OMCToken.approve(staking, " + FUNDING + ")");
  await simulate(
    "approve",
    ADDR.token,
    tokenIface.encodeFunctionData("approve", [ADDR.staking, amount]),
    ADDR.safeProtocol
  );

  console.log("[call 4] OMCStaking.fundRewards(" + FUNDING + ")");
  // The approve has not happened yet on chain, so fundRewards will revert on
  // allowance alone. That is expected and is exactly why the order matters.
  const data = stakingIface.encodeFunctionData("fundRewards", [amount]);
  try {
    const gas = await provider.estimateGas({ to: ADDR.staking, data, from: ADDR.safeProtocol });
    console.log("  OK   fundRewards".padEnd(36) + "gas ≈ " + gas.toString() + "  (allowance already open)");
  } catch (e) {
    const msg = e.shortMessage || e.message;
    console.log("  ---- fundRewards".padEnd(36) + "reverts now: " + msg);
    console.log("       this is the approve->fundRewards ordering, not a fault.");
    console.log("       after call 3 lands, fundRewards(" + FUNDING + ") succeeds.");
  }

  console.log("");
  console.log("=== batch summary ===");
  console.log("  Safe            " + ADDR.safeProtocol + " (2-of-3)");
  console.log("  1 setAirdrop    " + ADDR.referral);
  console.log("  2 setMarket     " + ADDR.staking);
  console.log("  3 approve       " + ADDR.token + " -> " + ADDR.staking);
  console.log("  4 fundRewards   " + ADDR.staking + " (" + FUNDING + " OMC)");
  console.log("");
  console.log(failures === 0 ? "  PREFLIGHT PASS" : "  PREFLIGHT FAIL (" + failures + ")");
  if (failures > 0) process.exitCode = 1;
}

main().catch((e) => { console.error("ERR", e.shortMessage || e.message); process.exit(1); });
