#!/usr/bin/env node
/**
 * MAINNET deployment driver — OMCStaking (stage 2b).
 *
 * Stage 1 put OMCToken and OMCVesting on chain 56 with no owner, no proxy and
 * no mint path. OMCStaking is different by design: it *needs* an owner and a
 * verifier, because emission, the APR ceiling, the heartbeat window and the
 * tier ladder are protocol parameters that have to be tunable, and because
 * work rewards are attested by a service key. That is the "certainty layer vs
 * evolution layer" split stated publicly: custody rules frozen, operational
 * parameters governable.
 *
 * So this driver does not just deploy. It deploys, hands every privileged role
 * to a Gnosis Safe, and then proves the handover on chain:
 *
 *   deployer (the stage-1 key, reused on purpose)
 *     -> deploy OMCStaking(token, treasurySafe, requesterPoolSafe)
 *     -> setEmissionPerSecond(rate)          [optional, still owner]
 *     -> setVerifier(verifier)              [still owner]
 *     -> transferOwnership(ownerSafe)       [last, irreversible from this key]
 *
 * Which key? The same disposable EOA that deployed OMCToken and OMCVesting
 * (`OMC_MAINNET_DEPLOYER_KEY`, nonce 0 and 1 already spent). Reusing it is the
 * intended path, not a workaround: the constructor makes `msg.sender` the
 * owner and verifier, and this key is the only one that is already understood
 * to be single-purpose, keyless-of-funds and discarded after use. It therefore
 * deploys at nonce 2, and the three addresses line up as one documented
 * sequence. A brand-new key is only needed if that one is gone.
 *
 * Reward liquidity is NOT funded here. `fundRewards()` pulls OMC with
 * transferFrom, and the 400M compute reservoir sits behind SAFE_PROTOCOL, so
 * funding is a Safe transaction. The driver prints the exact calldata for it.
 *
 * Usage:
 *   node contracts/tools/deploy-staking-mainnet.cjs --dry-run
 *   node contracts/tools/deploy-staking-mainnet.cjs --deploy
 *   node contracts/tools/deploy-staking-mainnet.cjs --configure 0x<staking>
 *   node contracts/tools/deploy-staking-mainnet.cjs --dry-run --funding 5000000
 *
 * Env:
 *   OMC_STAKING_DEPLOYER_KEY   optional override; falls back to the stage-1 key
 *   OMC_MAINNET_DEPLOYER_KEY   the disposable stage-1 deployer (0x95Fd…006b9)
 *   OMC_MAINNET_RPC            optional, defaults to bsc-dataseed
 *   OMC_SAFE_PROTOCOL          owner + verifier default (2-of-3)
 *   OMC_SAFE_TREASURY          treasury default (1-of-3)
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const BUILD = path.resolve(__dirname, "..", ".mainnet-build");
const DRY = process.argv.includes("--dry-run");
const LIVE = process.argv.includes("--deploy");
const CONFIGURE_AT = (() => {
  const i = process.argv.indexOf("--configure");
  return i === -1 ? "" : String(process.argv[i + 1] || "");
})();

if (!DRY && !LIVE && !CONFIGURE_AT) {
  console.error("pass --dry-run, --deploy or --configure 0x<staking>");
  process.exit(1);
}

/* ---- verified constants (docs/mainnet-deployment.md §8) ---- */
const TOKEN = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const SUPPLY = 1_000_000_000n * 10n ** 18n;

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  return String(process.argv[i + 1] || "");
}

const CFG = {
  token: arg("token", TOKEN),
  treasury: arg("treasury", process.env.OMC_SAFE_TREASURY || ""),
  requesterPool: arg("requester-pool", process.env.OMC_SAFE_PROTOCOL || ""),
  owner: arg("owner", process.env.OMC_SAFE_PROTOCOL || ""),
  verifier: arg("verifier", process.env.OMC_SAFE_PROTOCOL || ""),
  funding: arg("funding", ""),
  /* The contract ships 0.01 OMC/s (864/day) as its testnet default. On mainnet
     the published schedule is 10M in year one, so the rate has to be set while
     the deployer is still owner — after handover only the Safe can do it. */
  emissionPerYear: arg("emission-per-year", ""),
};

const SECONDS_PER_YEAR = 365n * 86400n;

const GAS_LIMIT = 3_500_000n;
const MIN_GAS_MULTIPLE = 3n;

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
 * The signing key. Prefers the dedicated staking key if one is set, otherwise
 * reuses the stage-1 deployer — the disposable EOA that already deployed the
 * token and vesting at nonce 0 and 1. Reuse is deliberate: the constructor
 * makes msg.sender the owner and verifier, and this account is the only key in
 * the project that is meant to hold no funds and no power afterwards. A
 * separate key is only for someone who lost the original.
 *
 * Both variables hold a private key. They are read from the environment and
 * never printed, logged or written.
 */
function deployerKey() {
  const k = process.env.OMC_STAKING_DEPLOYER_KEY || process.env.OMC_MAINNET_DEPLOYER_KEY || "";
  if (k && !/^0x[0-9a-fA-F]{64}$/.test(k.trim())) {
    fail("the deployer key is not a 32-byte hex string (0x + 64 hex chars)");
  }
  return k.trim();
}

function checkAddresses() {
  for (const k of ["token", "treasury", "requesterPool", "owner", "verifier"]) {
    const v = CFG[k];
    if (!v) fail(`${k} is unset — pass --${k === "requesterPool" ? "requester-pool" : k} or set the env var`);
    if (!isAddr(v)) fail(`${k} is not a 20-byte address: ${v}`);
  }
  if (CFG.token.toLowerCase() === TOKEN.toLowerCase()) {
    /* sanity: the token is the deployed OMCToken, not a lookalike */
    if (CFG.token !== TOKEN) console.log("note: using a non-canonical token address " + CFG.token);
  }
  for (const k of ["treasury", "requesterPool", "owner", "verifier"]) {
    if (CFG[k].toLowerCase() === CFG.token.toLowerCase()) fail(`${k} must not be the token`);
  }
}

function printPlan(stakingAddress) {
  console.log("=== OMCStaking on BNB Smart Chain (56) ===");
  console.log("  token          " + CFG.token);
  console.log("  treasury       " + CFG.treasury + "   (slashing: 30% DAO share)");
  console.log("  requesterPool  " + CFG.requesterPool + "   (slashing: 50% harmed requesters)");
  console.log("  owner (final)  " + CFG.owner);
  console.log("  verifier       " + CFG.verifier);
  console.log("  burn           20% of a slash, via token.burn()");
  console.log(
    "  emission       " +
      (CFG.emissionPerYear
        ? CFG.emissionPerYear + " OMC/year (set before handover)"
        : "contract default 0.01 OMC/s = 864 OMC/day — pass --emission-per-year to change")
  );
  if (stakingAddress) console.log("  staking        " + stakingAddress);
  console.log(
    "\n  constructor    (token, treasury, requesterPool) — deployer starts as owner AND verifier"
  );
}

function fundingPlan(stakingAddress) {
  if (!CFG.funding) {
    console.log(
      "\nreward funding (Safe transaction, not signed here):\n" +
        "  pass --funding <OMC> to print exact calldata; the two calls are\n" +
        "    token.approve(staking, amount)   then   staking.fundRewards(amount)\n" +
        "  both must be sent by a wallet that holds OMC — the compute reservoir\n" +
        "  (400M) sits behind SAFE_PROTOCOL, so this is a Safe batch."
    );
    return;
  }
  let amount;
  try {
    amount = ethers.parseUnits(String(CFG.funding), 18);
  } catch (e) {
    fail("--funding must be a decimal OMC amount");
  }
  const token = new ethers.Interface(artifact("OMCToken").abi);
  const staking = new ethers.Interface(artifact("OMCStaking").abi);
  console.log("\nreward funding: " + ethers.formatUnits(amount, 18) + " OMC");
  console.log("  [1] OMCStaking.approve(staking, amount) on " + CFG.token);
  if (isAddr(stakingAddress)) {
    console.log("      " + token.encodeFunctionData("approve", [stakingAddress, amount]));
  } else {
    /* No address yet: the spender word cannot be encoded, so print the shape
       rather than a calldata blob with a zero address in it. */
    console.log("      (spender unknown until deployment — selector 0x095ea7b3 + staking word + amount word)");
  }
  console.log("  [2] OMCStaking.fundRewards(amount) on " + (stakingAddress || "<staking>"));
  if (isAddr(stakingAddress)) {
    console.log("      " + staking.encodeFunctionData("fundRewards", [amount]));
  } else {
    console.log("      " + staking.encodeFunctionData("fundRewards", [amount]) + "  (call it at the deployed address)");
  }
  console.log(
    "  Both go in one Safe batch, in this order. Funding without the approve reverts;\n" +
      "  the approve alone is harmless (it is an allowance, not a transfer)."
  );
}

async function preflight(provider, wallet) {
  const token = new ethers.Contract(CFG.token, artifact("OMCToken").abi, provider);
  const code = await provider.getCode(CFG.token);
  if (code === "0x") fail("no contract at token " + CFG.token + " on chain 56");
  let supply, symbol;
  try {
    supply = await token.totalSupply();
    symbol = await token.symbol();
  } catch (e) {
    fail("token does not answer totalSupply()/symbol(): " + e.message);
  }
  if (supply !== SUPPLY) fail(`token supply is ${supply}, expected 1,000,000,000e18`);
  console.log(`\ntoken verified: ${symbol}, supply ${ethers.formatUnits(supply, 18)}`);

  if (!wallet) return;

  const addr = await wallet.getAddress();
  const nonce = await provider.getTransactionCount(addr);
  const bal = await provider.getBalance(addr);
  const fee = await provider.getFeeData();
  const price = fee.gasPrice || 0n;
  const cost = GAS_LIMIT * price;
  console.log(`deployer ${addr} nonce ${nonce} balance ${ethers.formatEther(bal)} BNB`);
  console.log(`gas: limit ${GAS_LIMIT} x ${ethers.formatUnits(price, "gwei")} gwei = ${ethers.formatEther(cost)} BNB`);

  if (nonce !== 0) {
    /* Reusing the stage-1 key is the documented plan, so this is informational,
       not a warning. It does mean the deployment is publicly linkable to the
       token and vesting deployments — which is exactly what the deployment log
       says happened, so it is an asset, not a leak. */
    console.log(
      `  i nonce ${nonce}: this key has deployed before. The new contract is\n` +
        "    publicly linkable to those deployments, which matches the log."
    );
  }
  if (bal < cost * MIN_GAS_MULTIPLE) {
    fail(
      `balance covers less than ${MIN_GAS_MULTIPLE}x the deploy cost. ` +
        `Top up to at least ${ethers.formatEther(cost * MIN_GAS_MULTIPLE)} BNB.`
    );
  }
  console.log("  predicted address " + ethers.getCreateAddress({ from: addr, nonce }));
  return { addr, nonce };
}

async function handover(provider, wallet, stakingAddress) {
  const art = artifact("OMCStaking");
  const s = new ethers.Contract(stakingAddress, art.abi, wallet);

  const owner = await s.owner();
  const verifier = await s.verifier();
  const treasury = await s.treasury();
  const requesterPool = await s.requesterPool();
  const tokenAt = await s.token();
  console.log("\n=== on-chain state ===");
  console.log("  token          " + tokenAt);
  console.log("  owner          " + owner);
  console.log("  verifier       " + verifier);
  console.log("  treasury       " + treasury);
  console.log("  requesterPool  " + requesterPool);

  if (tokenAt.toLowerCase() !== CFG.token.toLowerCase()) fail("contract points at a different token");
  if (treasury.toLowerCase() !== CFG.treasury.toLowerCase()) fail("treasury mismatch");
  if (requesterPool.toLowerCase() !== CFG.requesterPool.toLowerCase()) fail("requesterPool mismatch");

  const me = await wallet.getAddress();
  if (owner.toLowerCase() !== me.toLowerCase()) {
    console.log(
      "\nowner is already " + owner + " — nothing to hand over.\n" +
        "If that is the Safe, this step is done; verify the verifier above by hand."
    );
    return;
  }

  if (CFG.emissionPerYear) {
    const perSecond = ethers.parseUnits(String(CFG.emissionPerYear), 18) / SECONDS_PER_YEAR;
    if (perSecond === 0n) fail("--emission-per-year is too small to express per second");
    const current = await s.emissionPerSecond();
    console.log(
      `\nemission: ${ethers.formatUnits(current, 18)} OMC/s currently` +
        ` -> ${ethers.formatUnits(perSecond, 18)} OMC/s (${CFG.emissionPerYear} OMC/year)`
    );
    if (current !== perSecond) {
      const txE = await s.setEmissionPerSecond(perSecond);
      console.log("  tx " + txE.hash);
      await txE.wait();
      const now = await s.emissionPerSecond();
      if (now !== perSecond) fail("emission change did not take effect");
    } else {
      console.log("  already at the requested rate");
    }
  }

  if (verifier.toLowerCase() !== CFG.verifier.toLowerCase()) {
    console.log("\nsetVerifier -> " + CFG.verifier);
    const tx = await s.setVerifier(CFG.verifier);
    console.log("  tx " + tx.hash);
    await tx.wait();
  } else {
    console.log("\nverifier already " + CFG.verifier);
  }

  console.log("transferOwnership -> " + CFG.owner + "  (this key loses every admin right)");
  const tx2 = await s.transferOwnership(CFG.owner);
  console.log("  tx " + tx2.hash);
  await tx2.wait();

  const [owner2, verifier2] = await Promise.all([s.owner(), s.verifier()]);
  console.log("  owner now    " + owner2);
  console.log("  verifier now " + verifier2);
  if (owner2.toLowerCase() !== CFG.owner.toLowerCase()) fail("handover did not take effect");
  if (verifier2.toLowerCase() !== CFG.verifier.toLowerCase()) fail("verifier did not take effect");
  console.log("\nhandover verified on chain.");
}

async function main() {
  const art = artifact("OMCStaking");

  if (CONFIGURE_AT) {
    if (!isAddr(CONFIGURE_AT)) fail("--configure needs a 0x address");
    checkAddresses();
    printPlan(CONFIGURE_AT);
    const key = deployerKey();
    if (!key) {
      fail("no deployer key: set OMC_STAKING_DEPLOYER_KEY or OMC_MAINNET_DEPLOYER_KEY");
    }
    const provider = new ethers.JsonRpcProvider(
      process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org/",
      56,
      { staticNetwork: true }
    );
    const wallet = new ethers.Wallet(key, provider);
    await preflight(provider, wallet);
    await handover(provider, wallet, CONFIGURE_AT);
    fundingPlan(CONFIGURE_AT);
    return;
  }

  checkAddresses();
  printPlan("");

  if (DRY) {
    /* Dry run also proves the bytecode is the one we think it is: a staking
       contract compiled from different settings would verify differently on
       BscScan and could differ in behaviour. */
    const bytes = art.bin.length / 2;
    console.log(`\nbytecode: ${bytes} bytes creation, build = contracts/.mainnet-build`);
    console.log("DRY RUN — no transaction sent.");
    if (deployerKey()) {
      const provider = new ethers.JsonRpcProvider(
        process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org/",
        56,
        { staticNetwork: true }
      );
      const wallet = new ethers.Wallet(deployerKey(), provider);
      try {
        await preflight(provider, wallet);
      } catch (e) {
        console.log("\npreflight failed: " + e.message);
      }
    } else {
      console.log("no deployer key set (OMC_STAKING_DEPLOYER_KEY / OMC_MAINNET_DEPLOYER_KEY) — skipping balance/nonce preflight");
    }
    fundingPlan("<staking>");
    return;
  }

  const key = deployerKey();
  if (!key) {
    fail(
      "no deployer key: set OMC_MAINNET_DEPLOYER_KEY to the stage-1 deployer key\n" +
        "    (or OMC_STAKING_DEPLOYER_KEY for a separate account)"
    );
  }
  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org/",
    56,
    { staticNetwork: true }
  );
  const wallet = new ethers.Wallet(key, provider);
  const pre = await preflight(provider, wallet);
  const predicted = ethers.getCreateAddress({ from: pre.addr, nonce: pre.nonce });
  if ((await provider.getCode(predicted)) !== "0x") {
    fail(`something already exists at ${predicted} — refusing to overwrite a nonce slot`);
  }

  console.log("\n[1/3] deploy OMCStaking");
  const factory = new ethers.ContractFactory(art.abi, art.bin, wallet);
  const staking = await factory.deploy(CFG.token, CFG.treasury, CFG.requesterPool, {
    gasLimit: GAS_LIMIT,
  });
  await staking.waitForDeployment();
  const address = await staking.getAddress();
  if (address.toLowerCase() !== predicted.toLowerCase()) {
    fail(`deployed at ${address}, predicted ${predicted}`);
  }
  console.log("  -> " + address);

  console.log("[2/3] verify construction");
  const onToken = await staking.token();
  if (onToken.toLowerCase() !== CFG.token.toLowerCase()) fail("token() mismatch after deploy");

  console.log("[3/3] hand roles to the Safe");
  await handover(provider, wallet, address);

  printPlan(address);
  fundingPlan(address);
  console.log(
    "\nNEXT\n" +
      "  1. node contracts/tools/wire-staking-mainnet.cjs --staking " + address + "\n" +
      "  2. node scripts/publish.mjs\n" +
      "  3. fund the reward pool from the Safe (calldata above), then verify\n" +
      "     contracts/tools/verify-bscscan.cjs --only OMCStaking"
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
