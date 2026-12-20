"use strict";
/**
 * Verify the Safe batch after the owners have signed and executed it.
 *
 * Read-only. It answers the only question that matters afterwards: did the
 * three slots get filled and did the 5,000,000 OMC actually land in the
 * reward pool.
 *
 *   node contracts/tools/verify-safe-batch.cjs
 *   node contracts/tools/verify-safe-batch.cjs --funding 5000000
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
};

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  return String(process.argv[i + 1] || "");
}

const funding = arg("funding", "5000000");

const token = new ethers.Contract(ADDR.token, [
  "function balanceOf(address a) view returns (uint256)",
  "function allowance(address o, address s) view returns (uint256)",
], provider);

const staking = new ethers.Contract(ADDR.staking, [
  "function market() view returns (address)",
  "function rewardLiquidity() view returns (uint256)",
  "function totalStake() view returns (uint256)",
], provider);

const referral = new ethers.Contract(ADDR.referral, [
  "function airdrop() view returns (address)",
], provider);

const F = (v) => ethers.formatUnits(v, 18);
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

let fails = 0;
function check(ok, label, detail) {
  if (!ok) fails += 1;
  console.log("  " + (ok ? "PASS" : "FAIL") + "  " + label.padEnd(38) + (detail || ""));
}

async function main() {
  console.log("=== Safe batch verification ===");
  console.log("  block " + (await provider.getBlockNumber()));
  console.log("");

  const refAir = await referral.airdrop();
  const stkMarket = await staking.market();
  const pool = await staking.rewardLiquidity();
  const expected = ethers.parseUnits(funding, 18);

  console.log("[slots]");
  check(eq(refAir, ADDR.airdrop), "OMCReferral.airdrop() set", refAir);
  check(eq(stkMarket, ADDR.market), "OMCStaking.market() set", stkMarket);
  console.log("");

  console.log("[reward pool]");
  check(pool >= expected, "rewardLiquidity >= " + funding + " OMC", F(pool) + " OMC");
  check(pool === expected, "rewardLiquidity == " + funding + " OMC exactly", F(pool) + " OMC");
  console.log("");

  console.log("[balances]");
  console.log("  staking contract OMC   " + F(await token.balanceOf(ADDR.staking)) + " OMC");
  console.log("  safe OMC remaining     " + F(await token.balanceOf(ADDR.safeProtocol)) + " OMC");
  console.log("  safe -> staking allow  " + F(await token.allowance(ADDR.safeProtocol, ADDR.staking)) + " OMC");
  console.log("  totalStake             " + F(await staking.totalStake()) + " OMC");
  console.log("");

  console.log(fails === 0 ? "  ALL CHECKS PASS" : "  " + fails + " CHECK(S) FAILED");
  if (fails > 0) process.exitCode = 1;
}

main().catch((e) => { console.error("ERR", e.shortMessage || e.message); process.exit(1); });
