#!/usr/bin/env node
/**
 * MAINNET deployment driver — OMC token + vesting + airdrop.
 *
 * Uses nonce pre-computation so the token can mint allocations to the vesting
 * and airdrop contracts BEFORE those contracts exist. Verified end-to-end on
 * an in-memory EVM (see the runbook). DO NOT run against mainnet until every
 * address in `cfg` below is filled and reviewed by the user.
 *
 * The deployer key is read from the environment `OMC_MAINNET_DEPLOYER_KEY` and
 * never leaves this machine. Nothing is written to the repo.
 *
 * Usage:
 *   node contracts/tools/deploy-mainnet.cjs --dry-run   # print plan, no tx
 *   node contracts/tools/deploy-mainnet.cjs --deploy    # real deployment
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const DRY = process.argv.includes("--dry-run");
const LIVE = process.argv.includes("--deploy");
if (!DRY && !LIVE) { console.error("pass --dry-run or --deploy"); process.exit(1); }

const BUILD = path.resolve(__dirname, "..", ".mainnet-build");
const art = (n) => ({
  abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${n}.abi`), "utf8")),
  bin: fs.readFileSync(path.join(BUILD, `${n}.bin`), "utf8").trim(),
});

// ---- VERIFIED CONSTANTS (from docs/mainnet-deployment.md) ----
const TGE = 1798761600n;          // 2027-01-01 00:00:00 UTC
const CLAIM_CLOSE = 1806537599n;  // 2027-03-31 23:59:59 UTC
const DAO_UNLOCK = 2114380800n;   // 2037-01-01 00:00:00 UTC
const D = (days) => BigInt(days) * 86400n;

// ---- USER-SUPPLIED ADDRESSES (fill before --deploy) ----
const cfg = {
  computeReservoir: process.env.OMC_COMPUTE_RESERVOIR || "",
  treasury:         process.env.OMC_TREASURY || "",
  ecoFee:           process.env.OMC_ECO_TREASURY || "",
  teamFee:          process.env.OMC_TEAM_TREASURY || "",
  instBeneficiary:  process.env.OMC_INST_BENEFICIARY || "",
  privBeneficiary:  process.env.OMC_PRIV_BENEFICIARY || "",
  ecoBeneficiary:   process.env.OMC_ECO_BENEFICIARY || "",
  teamBeneficiary:  process.env.OMC_TEAM_BENEFICIARY || "",
  daoBeneficiary:   process.env.OMC_DAO_BENEFICIARY || "",
  merkleRoot:       process.env.OMC_MERKLE_ROOT || "",
};

function check(cond, msg) { if (!cond) { console.error("MISSING:", msg); process.exit(1); } }

async function main() {
  // Vesting schedules: five allocations + the DAO reserve. Amounts in wei.
  const E = (n) => ethers.parseUnits(String(n), 18);
  // Indices in the vesting vault match this order.
  const schedules = [
    // beneficiary, total, tgeUnlocked, cliff, duration, label
    [cfg.daoBeneficiary,  E(100_000_000), E(0),        DAO_UNLOCK - TGE, D(1),  "dao-reserve-2037"],
    [cfg.instBeneficiary, E(100_000_000), E(5_000_000), D(180), D(730),  "institutional"],
    [cfg.privBeneficiary, E(80_000_000),  E(8_000_000), D(90),  D(548),  "private"],
    [cfg.ecoBeneficiary,  E(150_000_000), E(7_500_000), D(180), D(1095), "ecosystem"],
    [cfg.teamBeneficiary, E(100_000_000), E(0),        D(365), D(730),  "team"],
  ];

  console.log("=== addresses ===");
  for (const [k, v] of Object.entries(cfg)) console.log(`  ${k.padEnd(18)} ${v || "(unset)"}`);

  // The vault trust model: sum(schedules.total) must exactly equal the balance
  // the token mints into it, otherwise beneficiaries can over-claim or the
  // last schedule can never be paid out. Assert it before anything is sent.
  const VESTED_TOTAL = schedules.reduce((a, s) => a + s[1], 0n);
  const EXPECTED_VAULT = E(530_000_000); // dao 100 + inst 100 + priv 80 + eco 150 + team 100
  if (VESTED_TOTAL !== EXPECTED_VAULT) {
    console.error(
      `VESTING MISMATCH: schedules total ${ethers.formatUnits(VESTED_TOTAL, 18)} OMC, ` +
      `vault receives ${ethers.formatUnits(EXPECTED_VAULT, 18)} OMC`
    );
    process.exit(1);
  }
  console.log(`\nvesting: ${schedules.length} schedules, total ${ethers.formatUnits(VESTED_TOTAL, 18)} OMC (matches vault balance)`);

  if (DRY) {
    console.log("\nDRY RUN — no transaction sent. Fill all env vars, review, then use --deploy.");
    console.log("\nvesting schedules:");
    schedules.forEach((s, i) => console.log(`  [${i}] ${s[5]} total=${ethers.formatUnits(s[1],18)} tge=${ethers.formatUnits(s[2],18)} cliff=${s[3]}s duration=${s[4]}s`));
    return;
  }

  for (const [k, v] of Object.entries(cfg)) check(v, k);
  check(process.env.OMC_MAINNET_DEPLOYER_KEY, "OMC_MAINNET_DEPLOYER_KEY");

  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56, { staticNetwork: true }
  );
  const wallet = new ethers.Wallet(process.env.OMC_MAINNET_DEPLOYER_KEY, provider);
  const depAddr = await wallet.getAddress();
  const nonce = await provider.getTransactionCount(depAddr);
  console.log(`\ndeployer ${depAddr} nonce ${nonce}`);

  // Predict addresses: token@nonce, vesting@nonce+1, airdrop@nonce+2.
  const aToken = ethers.getCreateAddress({ from: depAddr, nonce });
  const aVest  = ethers.getCreateAddress({ from: depAddr, nonce: nonce + 1 });
  const aDrop  = ethers.getCreateAddress({ from: depAddr, nonce: nonce + 2 });
  console.log(`predicted token  ${aToken}`);
  console.log(`predicted vest   ${aVest}`);
  console.log(`predicted drop   ${aDrop}`);

  const T = art("OMCToken"), V = art("OMCVesting"), A = art("OMCAirdrop");

  // 1) Token — mints allocations to the predicted vault addresses.
  //    Every allocation that has a vesting schedule must be minted to the
  //    vault, not to the beneficiary's wallet, otherwise it would be unlocked
  //    on day one and the vault would be unable to honour the schedule.
  console.log("\n[1/3] deploy OMCToken");
  const token = await (new ethers.ContractFactory(T.abi, T.bin, wallet)).deploy(
    cfg.computeReservoir, aVest, aVest, aVest,
    aDrop, aVest, aVest, cfg.treasury
  );
  await token.waitForDeployment();
  if ((await token.getAddress()) !== aToken) throw new Error("token address prediction failed");
  console.log("  ->", await token.getAddress());

  // 2) Vesting — token address is now real.
  console.log("[2/3] deploy OMCVesting");
  const vest = await (new ethers.ContractFactory(V.abi, V.bin, wallet)).deploy(
    await token.getAddress(), Number(TGE), schedules
  );
  await vest.waitForDeployment();
  if ((await vest.getAddress()) !== aVest) throw new Error("vesting address prediction failed");
  console.log("  ->", await vest.getAddress());

  // 3) Airdrop — token address real, merkle root from the frozen ledger.
  console.log("[3/3] deploy OMCAirdrop");
  const drop = await (new ethers.ContractFactory(A.abi, A.bin, wallet)).deploy(
    await token.getAddress(), cfg.merkleRoot, cfg.ecoFee, cfg.teamFee,
    Number(TGE), Number(CLAIM_CLOSE)
  );
  await drop.waitForDeployment();
  if ((await drop.getAddress()) !== aDrop) throw new Error("airdrop address prediction failed");
  console.log("  ->", await drop.getAddress());

  // Post-deploy assertions.
  console.log("\n=== post-deploy checks ===");
  const supply = await token.totalSupply();
  console.log("totalSupply:", ethers.formatUnits(supply, 18), "OMC");
  if (supply !== ethers.parseUnits("1000000000", 18)) throw new Error("supply mismatch");
  console.log("vest holds :", ethers.formatUnits(await token.balanceOf(aVest), 18), "OMC (expected 530M)");
  console.log("drop holds :", ethers.formatUnits(await token.balanceOf(aDrop), 18), "OMC (expected 20M)");
  if ((await token.balanceOf(aVest)) !== EXPECTED_VAULT) throw new Error("vault balance mismatch");
  if ((await token.balanceOf(aDrop)) !== E(20_000_000)) throw new Error("airdrop balance mismatch");
  console.log("\nAddresses to publish (see docs/mainnet-deployment.md §5):");
  console.log(JSON.stringify({ token: aToken, vesting: aVest, airdrop: aDrop }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
