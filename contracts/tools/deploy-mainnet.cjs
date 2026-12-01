#!/usr/bin/env node
/**
 * MAINNET deployment driver — stage 1 of 2: OMCToken + OMCVesting.
 *
 * Why two stages
 * --------------
 * OMCAirdrop takes a Merkle root in its constructor and that root is immutable.
 * The root can only be computed from `airdrop_allocations` rows with
 * status = 'frozen', and rows are frozen just before the claim window opens
 * (2027-01-01). Deploying the airdrop contract today would mean committing to a
 * root over an empty ledger.
 *
 * So the 20M airdrop slice is minted to a custodian address in stage 1, and
 * OMCAirdrop is deployed and funded in stage 2
 * (contracts/tools/deploy-airdrop.cjs) once the ledger is frozen. A side
 * benefit: unclaimed slots stay recoverable instead of being locked forever in
 * a contract with no withdrawal function.
 *
 * Addresses still use nonce pre-computation so the token can mint into a vault
 * that does not exist yet: token@n mints 530M to vesting@n+1.
 *
 * The deployer key is read from `OMC_MAINNET_DEPLOYER_KEY` and never leaves
 * this machine. Nothing is written to the repo.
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
// ecoFee / teamFee / merkleRoot are NOT here: they belong to stage 2
// (deploy-airdrop.cjs), which runs after the airdrop ledger is frozen.
const cfg = {
  computeReservoir: process.env.OMC_COMPUTE_RESERVOIR || "",
  treasury:         process.env.OMC_TREASURY || "",
  airdropVault:     process.env.OMC_AIRDROP_VAULT || "",
  instBeneficiary:  process.env.OMC_INST_BENEFICIARY || "",
  privBeneficiary:  process.env.OMC_PRIV_BENEFICIARY || "",
  ecoBeneficiary:   process.env.OMC_ECO_BENEFICIARY || "",
  teamBeneficiary:  process.env.OMC_TEAM_BENEFICIARY || "",
  daoBeneficiary:   process.env.OMC_DAO_BENEFICIARY || "",
};

function check(cond, msg) { if (!cond) { console.error("MISSING:", msg); process.exit(1); } }

/**
 * Custody preflight.
 *
 * These addresses receive their allocation the instant the token is deployed:
 * the 400M reservoir and the 50M treasury land as liquid balances, and the
 * five vesting schedules start streaming into the rest. A contract wallet with
 * threshold 1 is not custody — any single key can move its whole balance.
 *
 * The recipient *addresses* are immutable, but a Safe's threshold is not, so
 * the fix is cheap and belongs before deployment, not after: deploying first
 * leaves a live window in which the money is already on chain and single-key.
 * Plain EOAs are reported but not blocked; only contract wallets are gated.
 */
async function assertCustody(provider, live) {
  const GET_THRESHOLD = "0xe75235b8";
  const unique = new Map();
  for (const [k, v] of Object.entries(cfg)) if (v) unique.set(ethers.getAddress(v), k);

  let problems = 0;
  for (const [a, k] of unique) {
    const code = await provider.getCode(a);
    if (code === "0x") continue;
    let thr;
    try { thr = Number(await provider.call({ to: a, data: GET_THRESHOLD })); } catch (_) { continue; }
    if (!thr) continue;
    if (thr <= 1) {
      problems++;
      const msg = `${k} ${a} is a contract wallet with threshold ${thr} — one key can move its whole balance`;
      if (live) console.error(`  ABORT ${msg}`);
      else console.log(`  WARN  ${msg}`);
    } else {
      console.log(`  ok    ${k} ${a} is a ${thr}-of-N contract wallet`);
    }
  }

  if (problems && live) {
    // Deliberate override. The owner decided on 2026-12-01 that threshold 1 is
    // intentional: every key belongs to the same person, so a 2-of-3 would add
    // lock-out risk (lose two keys and the money is unreachable) without adding
    // real protection against a different attacker. Recorded in
    // docs/mainnet-deployment.md §7. The gate stays so an accidental deploy
    // into a single-sig wallet still stops, but it takes an explicit env var.
    if (process.env.OMC_ACCEPT_SINGLE_SIG === "1") {
      console.log("\n  OVERRIDE  OMC_ACCEPT_SINGLE_SIG=1 — continuing with single-signature custody.");
      console.log("            Owner decision 2026-12-01: keys are all held by one person.");
      console.log("            Note: any one key can move the full balance; raise the");
      console.log("            threshold later if that changes — the address does not move.");
      return problems;
    }
    console.error(`\nRefusing to deploy: ${problems} contract wallet(s) are single-signature.`);
    console.error("Raise each threshold to 2 or more, then re-run. Takes one transaction;");
    console.error("the recipient addresses do not change when you do it.");
    console.error("To accept single-signature custody deliberately: OMC_ACCEPT_SINGLE_SIG=1");
    process.exit(1);
  }
  return problems;
}

async function main() {
  // Vesting schedules: five allocations + the DAO reserve. Amounts in wei.
  const E = (n) => ethers.parseUnits(String(n), 18);
  // Indices in the vesting vault match this order.
  const schedules = [
    // beneficiary, total, tgeUnlocked, cliff, duration, label
    [cfg.daoBeneficiary,  E(100_000_000), E(0),         DAO_UNLOCK - TGE, D(1),    "dao-reserve-2037"],
    [cfg.instBeneficiary, E(100_000_000), E(5_000_000), D(180),           D(730),  "institutional"],
    [cfg.privBeneficiary, E(80_000_000),  E(8_000_000), D(90),            D(548),  "private"],
    [cfg.ecoBeneficiary,  E(150_000_000), E(7_500_000), D(180),           D(1095), "ecosystem"],
    [cfg.teamBeneficiary, E(100_000_000), E(0),         D(365),           D(730),  "team"],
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
  console.log(`airdrop: 20,000,000 OMC to custodian ${cfg.airdropVault || "(unset)"} — moved into OMCAirdrop in stage 2`);

  if (DRY) {
    console.log("\nDRY RUN — no transaction sent. Fill all env vars, review, then use --deploy.");
    console.log("\nvesting schedules:");
    schedules.forEach((s, i) => console.log(`  [${i}] ${s[5]} total=${ethers.formatUnits(s[1],18)} tge=${ethers.formatUnits(s[2],18)} cliff=${s[3]}s duration=${s[4]}s`));
    try {
      const p = new ethers.JsonRpcProvider(
        process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56, { staticNetwork: true }
      );
      console.log("\ncustody preflight:");
      const n = await assertCustody(p, false);
      if (n) console.log("\n--deploy will REFUSE unless OMC_ACCEPT_SINGLE_SIG=1 is set.");
    } catch (_) {
      console.log("\ncustody preflight skipped (chain unreachable)");
    }
    return;
  }

  for (const [k, v] of Object.entries(cfg)) check(v, k);
  check(process.env.OMC_MAINNET_DEPLOYER_KEY, "OMC_MAINNET_DEPLOYER_KEY");

  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56, { staticNetwork: true }
  );

  console.log("\ncustody preflight:");
  await assertCustody(provider, true);

  const wallet = new ethers.Wallet(process.env.OMC_MAINNET_DEPLOYER_KEY, provider);
  const depAddr = await wallet.getAddress();
  const nonce = await provider.getTransactionCount(depAddr);
  console.log(`\ndeployer ${depAddr} nonce ${nonce}`);

  // Predict addresses: token@nonce, vesting@nonce+1.
  //
  // The token mints 530M to the *predicted* vault address, so the vault must be
  // created at exactly that address or the 510M of locked allocations sit at an
  // account that will never exist. If step 2 fails, a naive re-run would read
  // the new nonce, predict different addresses, and deploy a second token —
  // so detect the half-finished state explicitly and resume from it.
  const at = (n) => ethers.getCreateAddress({ from: depAddr, nonce: n });
  let aToken = at(nonce);
  let aVest = at(nonce + 1);
  let resuming = false;
  if (nonce > 0 && (await provider.getCode(at(nonce - 1))) !== "0x") {
    resuming = true;
    aToken = at(nonce - 1);
    aVest = at(nonce);
  }

  const T = art("OMCToken"), V = art("OMCVesting");

  if (resuming) {
    console.log(`\nRESUME detected: a contract already exists at ${aToken}`);
    console.log(`  deploying only the vault, at ${aVest}`);
    const t = new ethers.Contract(aToken, T.abi, provider);
    const supply = await t.totalSupply();
    if (supply !== E(1_000_000_000)) {
      throw new Error(`${aToken} is not an OMCToken (supply ${supply}) — stop and investigate`);
    }
    if ((await t.balanceOf(aVest)) !== EXPECTED_VAULT) {
      throw new Error(`vault pre-funding at ${aVest} is wrong — stop and investigate`);
    }
    if ((await provider.getCode(aVest)) !== "0x") {
      throw new Error(`vesting already deployed at ${aVest} — nothing to do`);
    }
    console.log("  token verified: supply 1B, vault pre-funded 530M");
  } else {
    console.log(`predicted token   ${aToken}`);
    console.log(`predicted vesting ${aVest}`);
  }

  // 1) Token — mints allocations to the predicted vault address and to the
  //    airdrop custodian. Every allocation that carries a vesting schedule must
  //    be minted to the vault, not to the beneficiary's own wallet, otherwise it
  //    would be unlocked on day one and the vault could not honour the schedule.
  let token;
  if (resuming) {
    token = new ethers.Contract(aToken, T.abi, wallet);
  } else {
    console.log("\n[1/2] deploy OMCToken");
    token = await (new ethers.ContractFactory(T.abi, T.bin, wallet)).deploy(
      cfg.computeReservoir, aVest, aVest, aVest,
      cfg.airdropVault, aVest, aVest, cfg.treasury
    );
    await token.waitForDeployment();
    if ((await token.getAddress()) !== aToken) throw new Error("token address prediction failed");
    console.log("  ->", await token.getAddress());
  }

  // 2) Vesting — token address is now real.
  console.log("[2/2] deploy OMCVesting");
  let vest;
  try {
    vest = await (new ethers.ContractFactory(V.abi, V.bin, wallet)).deploy(
      aToken, Number(TGE), schedules
    );
    await vest.waitForDeployment();
  } catch (e) {
    console.error(`\nSTEP 2 FAILED. The token is live at ${aToken} and has already minted`);
    console.error(`530M to ${aVest}, which does not exist yet.`);
    console.error("Do NOT start over from a new wallet. Re-run this exact command: the driver");
    console.error("detects the existing token and deploys only the vault, at the same address.");
    throw e;
  }
  if ((await vest.getAddress()) !== aVest) throw new Error("vesting address prediction failed");
  console.log("  ->", await vest.getAddress());

  // Post-deploy assertions.
  console.log("\n=== post-deploy checks ===");
  const tokenAt = new ethers.Contract(aToken, T.abi, provider);
  const supply = await tokenAt.totalSupply();
  console.log("totalSupply   :", ethers.formatUnits(supply, 18), "OMC");
  if (supply !== ethers.parseUnits("1000000000", 18)) throw new Error("supply mismatch");

  const balVest = await tokenAt.balanceOf(aVest);
  const balVault = await tokenAt.balanceOf(cfg.airdropVault);
  const balRes = await tokenAt.balanceOf(cfg.computeReservoir);
  const balTreas = await tokenAt.balanceOf(cfg.treasury);
  console.log("vesting holds :", ethers.formatUnits(balVest, 18), "(expected 530M)");
  console.log("airdrop cust. :", ethers.formatUnits(balVault, 18), "(expected 20M)");
  console.log("reservoir     :", ethers.formatUnits(balRes, 18), "(expected 400M)");
  console.log("treasury      :", ethers.formatUnits(balTreas, 18), "(expected 50M)");

  if (balVest !== EXPECTED_VAULT) throw new Error("vault balance mismatch");
  if (balVault !== E(20_000_000)) throw new Error("airdrop custodian balance mismatch");
  if (balRes !== E(400_000_000)) throw new Error("reservoir balance mismatch");
  if (balTreas !== E(50_000_000)) throw new Error("treasury balance mismatch");

  console.log("\nSTAGE 1 COMPLETE. Publish these two addresses (docs §5):");
  console.log(JSON.stringify({ token: aToken, vesting: aVest }, null, 2));
  console.log("\nOMCAirdrop is deliberately NOT deployed yet — it needs the frozen");
  console.log("ledger's Merkle root. Stage 2: node contracts/tools/deploy-airdrop.cjs --deploy");
}

main().catch((e) => { console.error(e); process.exit(1); });
