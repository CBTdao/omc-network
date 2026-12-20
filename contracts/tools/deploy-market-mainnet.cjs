#!/usr/bin/env node
/**
 * MAINNET deployment driver — OMCComputeMarket (stage 3).
 *
 * The token, the vesting vault and the staking contract are live on chain 56.
 * The compute market is the requester side of the network: a job is escrowed
 * here, assigned to an eligible staked node, verified, and settled, with the
 * protocol fee taken on the way out (3%, split 30% burn / 70% reward pool).
 * Without it, staked OMC has nothing to be paid for and the network has no
 * demand side.
 *
 * WHAT THIS DRIVER DOES
 * ---------------------
 *   deploy OMCComputeMarket(token, staking, treasury, requesterPool, feeBurn)
 *     -> setScheduler(scheduler)          [optional, still owner]
 *     -> transferOwnership(owner)        [last, irreversible from this key]
 *
 * The constructor makes `msg.sender` the owner and the scheduler. Both are
 * handed over here, in that order: the scheduler has to be set while the
 * deployer is still owner, because after the handover only the owner can.
 *
 * The fee burn sink stays at the dead address, which is what makes the burn a
 * real `token.burn()` — a transfer to a dead address would leave totalSupply()
 * untouched, and 7.1 promises the supply actually falls.
 *
 * The staking contract's `market` slot is filled separately, by the staking
 * owner (the Safe): `setMarket()` is `onlyOwner` on OMCStaking and this
 * driver does not hold that key. Until it is set, the market's slash path
 * reverts — the refund for a failed job cannot be paid. The driver prints the
 * exact calldata for that call.
 *
 * Usage:
 *   node contracts/tools/deploy-market-mainnet.cjs --dry-run
 *   node contracts/tools/deploy-market-mainnet.cjs --deploy
 *   node contracts/tools/deploy-market-mainnet.cjs --verify 0x<market>
 *
 * Env:
 *   OMC_MAINNET_DEPLOYER_KEY   the disposable stage-1 deployer (0x95Fd…006b9)
 *   OMC_MARKET_DEPLOYER_KEY    optional override
 *   OMC_MAINNET_RPC            optional, defaults to bsc-dataseed
 *   OMC_SAFE_PROTOCOL          owner default (2-of-3)
 *   OMC_SAFE_TREASURY          treasury default (1-of-3)
 *   OMC_SCHEDULER              scheduler default; falls back to the owner
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const BUILD = path.resolve(__dirname, "..", ".mainnet-build");
const DRY = process.argv.includes("--dry-run");
const LIVE = process.argv.includes("--deploy");
const VERIFY_AT = (() => {
  const i = process.argv.indexOf("--verify");
  return i === -1 ? "" : String(process.argv[i + 1] || "");
})();

if (!DRY && !LIVE && !VERIFY_AT) {
  console.error("pass --dry-run, --deploy or --verify 0x<market>");
  process.exit(1);
}

/* ---- verified addresses (docs/mainnet-deployment.md §8, read on chain) ---- */
const TOKEN = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const STAKING = "0x4349e4011425Bcc68582021E848f75368cFe4287";
const BURN_ADDRESS = "0x000000000000000000000000000000000000dEaD";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  return String(process.argv[i + 1] || "");
}

const CFG = {
  token: arg("token", TOKEN),
  staking: arg("staking", STAKING),
  treasury: arg("treasury", process.env.OMC_SAFE_TREASURY || ""),
  requesterPool: arg("requester-pool", process.env.OMC_SAFE_PROTOCOL || ""),
  owner: arg("owner", process.env.OMC_SAFE_PROTOCOL || ""),
  scheduler: arg("scheduler", ""),
  feeBurn: arg("fee-burn", ""),
};

function artifact(name) {
  return {
    abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${name}.abi`), "utf8")),
    bin: fs.readFileSync(path.join(BUILD, `${name}.bin`), "utf8").trim(),
  };
}

function isAddr(a) { return /^0x[0-9a-fA-F]{40}$/.test(a || ""); }

function fail(msg) {
  console.error("error: " + msg);
  process.exit(1);
}

/**
 * The signing key. The disposable stage-1 deployer is the intended one: it is
 * the only account in the project that is meant to hold no funds and no power
 * afterwards, and the constructor makes msg.sender the owner — so the same key
 * has to be the one that hands the roles over.
 *
 * Both variables hold a private key. They are read from the environment and
 * never printed, logged or written.
 */
function deployerKey() {
  const k = process.env.OMC_MARKET_DEPLOYER_KEY || process.env.OMC_MAINNET_DEPLOYER_KEY || "";
  if (k && !/^0x[0-9a-fA-F]{64}$/.test(k.trim())) {
    fail("the deployer key is not a 32-byte hex string (0x + 64 hex chars)");
  }
  return k.trim();
}

function checkAddresses() {
  for (const k of ["token", "staking", "treasury", "requesterPool", "owner"]) {
    const v = CFG[k];
    if (!v) fail(`${k} is unset — pass --${k.replace(/([A-Z])/g, "-$1").toLowerCase()} or set the env var`);
    if (!isAddr(v)) fail(`${k} is not a 20-byte address: ${v}`);
  }
  if (!isAddr(CFG.feeBurn || BURN_ADDRESS)) fail("fee-burn is not a 20-byte address");
  for (const k of ["treasury", "requesterPool", "owner"]) {
    if (CFG[k].toLowerCase() === CFG.token.toLowerCase()) fail(`${k} must not be the token`);
  }
  if (CFG.treasury.toLowerCase() === CFG.requesterPool.toLowerCase()) {
    /* The market pays two different shares out to two different addresses: the
       requester pool holds the reputation rewards, the treasury holds the DAO
       share of a slash. One address for both would collapse that split. */
    fail("treasury and requesterPool must differ — the fee split is meaningless otherwise");
  }
}

function printPlan(marketAddress) {
  console.log("=== OMCComputeMarket on BNB Smart Chain (56) ===");
  console.log("  token          " + CFG.token);
  console.log("  staking        " + CFG.staking);
  console.log("  treasury       " + CFG.treasury + "   (30% DAO share of a slash)");
  console.log("  requesterPool  " + CFG.requesterPool + "   (70% reputation reward pool)");
  console.log("  owner          " + CFG.owner + "   (governance: treasury, pool, burn, pause)");
  console.log("  scheduler      " + (CFG.scheduler || CFG.owner) + "   (assigns jobs, settles them)");
  console.log("  feeBurn        " + (CFG.feeBurn || BURN_ADDRESS) + "   (real token.burn())");
  console.log("  constants      PROTOCOL_FEE_BPS 300 (3%) / FEE_BURN_BPS 3000 / FEE_REWARD_BPS 7000");
  if (marketAddress) console.log("  market         " + marketAddress);
  console.log("");
  console.log("  the fee burn stays at the dead address on purpose: it is what makes");
  console.log("  the burn a real burn() rather than a transfer to an address that");
  console.log("  does not exist. totalSupply() has to fall for 7.1 to be true.");
  console.log("");
  console.log("  setMarket on the staking contract is NOT done here — it is");
  console.log("  onlyOwner on OMCStaking, and the owner is the Safe:");
  console.log("    to   " + CFG.staking);
  console.log("    data setMarket(" + (marketAddress || "<market address>") + ")");
  console.log("    Until that lands, a failed job cannot be refunded: the");
  console.log("    market's slash path reverts.");
}

async function readParams(market, label) {
  const fee = await market.PROTOCOL_FEE_BPS();
  const burn = await market.FEE_BURN_BPS();
  const reward = await market.FEE_REWARD_BPS();
  const win = await market.DISPUTE_WINDOW();
  console.log("  " + label);
  console.log("    PROTOCOL_FEE_BPS  " + fee.toString() + "  (3%)");
  console.log("    FEE_BURN_BPS      " + burn.toString() + "  (30% of the fee)");
  console.log("    FEE_REWARD_BPS    " + reward.toString() + "  (70% of the fee)");
  console.log("    DISPUTE_WINDOW    " + win.toString() + " s (48h)");
  console.log("    owner             " + (await market.owner()));
  console.log("    scheduler         " + (await market.scheduler()));
  console.log("    treasury          " + (await market.treasury()));
  console.log("    requesterPool     " + (await market.requesterPool()));
  console.log("    feeBurn           " + (await market.feeBurn()));
  console.log("    token             " + (await market.token()));
  console.log("    staking           " + (await market.staking()));
  console.log("    jobCount          " + (await market.jobCount()).toString());
  return { fee, burn, reward };
}

async function main() {
  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56, { staticNetwork: true }
  );
  /* ethers' CCIP-read fallback inspects the revert data of a failed eth_call.
     BSC's nodes answer a failed call with an empty `data` field, and ethers
     then slices four bytes out of that empty buffer and throws
     BUFFER_OVERRUN — a crash in the library's error path that hides the
     real failure and makes the deployment look broken. Turning the fallback
     off costs nothing here: none of these contracts is an offchain lookup. */
  provider.disableCcipRead = true;
  const art = artifact("OMCComputeMarket");

  if (VERIFY_AT) {
    if (!isAddr(VERIFY_AT)) fail("the market address is not a 20-byte address");
    const code = await provider.getCode(VERIFY_AT);
    if (code === "0x") fail("no contract at " + VERIFY_AT);
    const market = new ethers.Contract(VERIFY_AT, art.abi, provider);
    const p = await readParams(market, "market " + VERIFY_AT);
    if (p.fee !== 300n) fail("PROTOCOL_FEE_BPS is not 300");
    if (p.burn !== 3000n) fail("FEE_BURN_BPS is not 3000");
    if (p.reward !== 7000n) fail("FEE_REWARD_BPS is not 7000");

    const staking = new ethers.Contract(CFG.staking || STAKING, [
      "function market() view returns (address)",
    ], provider);
    const wired = await staking.market();
    console.log("");
    if (wired.toLowerCase() === VERIFY_AT.toLowerCase()) {
      console.log("  staking.market() = " + wired + "  OK — the slash path is live");
    } else {
      console.log("  staking.market() = " + wired);
      console.log("  !! the market is NOT registered on the staking contract.");
      console.log("     the staking owner (the Safe) must send:");
      console.log("       to   " + (CFG.staking || STAKING));
      console.log("       data setMarket(" + VERIFY_AT + ")");
    }
    console.log("\nVERIFIED.");
    return;
  }

  checkAddresses();
  /* The scheduler defaults to the owner: a launch where the Safe both governs
     and schedules is the conservative choice, and it is a one-transaction
     change to a service key when the p1-service scheduler takes over. */
  if (!CFG.scheduler) CFG.scheduler = CFG.owner;

  if (DRY) {
    printPlan("");
    const code = await provider.getCode(CFG.token);
    const stakingCode = await provider.getCode(CFG.staking);
    console.log("  preflight");
    console.log("    token has code    " + (code !== "0x"));
    console.log("    staking has code  " + (stakingCode !== "0x"));
    const stk = new ethers.Contract(CFG.staking, [
      "function market() view returns (address)",
      "function owner() view returns (address)",
    ], provider);
    console.log("    staking owner     " + (await stk.owner()));
    console.log("    staking.market()  " + (await stk.market()) + "   (0 = not yet registered)");
    console.log("");
    console.log("DRY RUN — no transaction sent.");
    return;
  }

  const key = deployerKey();
  if (!key) fail("missing OMC_MAINNET_DEPLOYER_KEY");
  const wallet = new ethers.Wallet(key, provider);
  const deployer = await wallet.getAddress();
  const balance = await provider.getBalance(deployer);
  console.log("deployer " + deployer);
  console.log("  gas    " + ethers.formatEther(balance) + " BNB");

  const tokenCode = await provider.getCode(CFG.token);
  if (tokenCode === "0x") fail("the token has no code on chain: " + CFG.token);
  const stakingCode = await provider.getCode(CFG.staking);
  if (stakingCode === "0x") fail("the staking contract has no code on chain: " + CFG.staking);

  printPlan("");

  console.log("\n[1/3] deploy OMCComputeMarket");
  const market = await (new ethers.ContractFactory(art.abi, art.bin, wallet)).deploy(
    CFG.token, CFG.staking, CFG.treasury, CFG.requesterPool, CFG.feeBurn || "0x"
  );
  await market.waitForDeployment();
  const addr = await market.getAddress();
  console.log("  -> " + addr);
  console.log("  tx  " + market.deploymentTransaction().hash);

  console.log("\n[2/3] set the scheduler");
  const schedTx = await market.setScheduler(CFG.scheduler);
  await schedTx.wait();
  console.log("  -> " + schedTx.hash);

  console.log("\n[3/3] hand ownership to the Safe");
  const ownTx = await market.transferOwnership(CFG.owner);
  await ownTx.wait();
  console.log("  -> " + ownTx.hash);

  const p = await readParams(market, "\npost-deploy");
  if (p.fee !== 300n) fail("PROTOCOL_FEE_BPS is not 300");
  if (p.burn !== 3000n) fail("FEE_BURN_BPS is not 3000");
  if (p.reward !== 7000n) fail("FEE_REWARD_BPS is not 7000");
  if ((await market.owner()).toLowerCase() !== CFG.owner.toLowerCase()) fail("the handover did not take");
  if ((await market.scheduler()).toLowerCase() !== CFG.scheduler.toLowerCase()) fail("the scheduler did not take");

  const stk = new ethers.Contract(CFG.staking, ["function market() view returns (address)"], provider);
  const wired = await stk.market();
  console.log("");
  if (wired.toLowerCase() === addr.toLowerCase()) {
    console.log("  the staking contract already points at this market.");
  } else {
    console.log("  ACTION REQUIRED — the staking owner (the Safe) must send:");
    console.log("    to   " + CFG.staking);
    console.log("    data setMarket(" + addr + ")");
    console.log("    Until that lands, a failed job cannot be refunded.");
  }

  console.log("\nSTAGE 3 COMPLETE. Publish the market address (docs §5) and");
  console.log("verify the source on BscScan with the key `OMCComputeMarket.sol`.");
}

main().catch((e) => { console.error(e); process.exit(1); });
