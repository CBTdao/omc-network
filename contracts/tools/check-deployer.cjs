#!/usr/bin/env node
/**
 * Deployer pre-flight — run BEFORE deploy-mainnet.cjs --deploy.
 *
 * The deployer is the one account whose private key must touch a networked
 * machine, so it is worth picking deliberately and checking mechanically. This
 * script answers, for a single address:
 *
 *   1. Is it a well-formed, correctly checksummed address?
 *   2. Is it a plain EOA, or has it been upgraded by EIP-7702?
 *      A 7702-delegated account shows 23 bytes of code (0xef0100 + target) and
 *      CANNOT be the sender of a contract-creation transaction — the driver
 *      would fail, and silently if the delegation changed mid-flight.
 *   3. Is it already a contract (Safe, proxy, exchange deposit address)?
 *   4. What is its nonce? CREATE addresses derive from it, so nonce 0 is the
 *      clean starting point and every prediction is invalidated by any outgoing
 *      transaction it sends first.
 *   5. Does it hold enough BNB to pay for the deployment at realistic gas prices?
 *   6. Which contract addresses will it produce? (token@n, vesting@n+1)
 *
 * Usage:
 *   NODE_PATH=<dir with ethers> node contracts/tools/check-deployer.cjs 0xYourEOA
 *   NODE_PATH=<dir with ethers> node contracts/tools/check-deployer.cjs 0x... --json
 *
 * Optional env: OMC_MAINNET_RPC (defaults to the public BSC dataseed).
 * Exit code 1 if the address cannot safely deploy. Never sends a transaction.
 */
const { ethers } = require("ethers");

const RPC = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";

// Measured on the in-memory EVM run (verify-mainnet.sh): token + vesting.
const STAGE1_GAS = 5_500_000n;
// Conservative ceiling for stage 2 (airdrop deploy + 20M transfer).
const STAGE2_GAS = 4_000_000n;

let problems = 0;
const bad = (msg) => { problems++; console.log(`  FAIL  ${msg}`); };
const warn = (msg) => console.log(`  warn  ${msg}`);
const ok = (msg) => console.log(`  ok    ${msg}`);
const info = (msg) => console.log(`  info  ${msg}`);

async function main() {
  const raw = process.argv[2];
  const asJson = process.argv.includes("--json");
  if (!raw || !/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    console.log("usage: node contracts/tools/check-deployer.cjs 0x<40 hex chars>");
    process.exit(2);
  }

  console.log(`\ndeployer candidate: ${raw}`);

  let addr;
  try {
    addr = ethers.getAddress(raw);
  } catch (e) {
    bad(`not a valid address: ${e.shortMessage || e.message}`);
    process.exit(1);
  }
  if (addr === raw) ok("EIP-55 checksum valid");
  else warn(`checksum does not match casing — canonical form is ${addr}`);

  if (addr === ethers.ZeroAddress) bad("this is the zero address");
  if (addr === "0x000000000000000000000000000000000000dEaD") bad("this is the burn address");

  const provider = new ethers.JsonRpcProvider(RPC, 56, { staticNetwork: true });

  let code, balance, nonce, gasPrice;
  try {
    [code, balance, nonce, gasPrice] = await Promise.all([
      provider.getCode(addr),
      provider.getBalance(addr),
      provider.getTransactionCount(addr),
      provider.getFeeData().then((f) => f.gasPrice ?? 0n),
    ]);
  } catch (e) {
    bad(`cannot reach BSC (${e.shortMessage || e.message}) — set OMC_MAINNET_RPC`);
    process.exit(1);
  }

  const codeBytes = (code.length - 2) / 2;

  // --- account type: the gate ---------------------------------------------
  // Everything below (nonce, gas, CREATE predictions) only makes sense for a
  // plain EOA, so a wrong account type short-circuits instead of printing
  // numbers nobody should act on.
  if (codeBytes === 0) {
    ok("no code — plain EOA, the only thing that can send a CREATE transaction");
  } else if (code.startsWith("0xef0100") && codeBytes === 23) {
    const target = ethers.getAddress("0x" + code.slice(8));
    bad(`EIP-7702 delegated account (delegates to ${target}) — cannot deploy`);
    info("the CREATE transaction must come from an account with no delegation");
    info("pick a freshly generated wallet instead; do not try to clear this one");
    console.log(`\n  RESULT: ${problems} problem(s) — this address cannot be the deployer`);
    process.exit(1);
  } else {
    bad(`this is a contract (${codeBytes} bytes) — it has no key to sign a CREATE transaction`);
    info("a Safe can hold the tokens but cannot be the deployer with this driver");
    console.log(`\n  RESULT: ${problems} problem(s) — this address cannot be the deployer`);
    process.exit(1);
  }

  // --- nonce --------------------------------------------------------------
  if (nonce === 0) {
    ok("nonce 0 — clean starting point, predictions are stable");
  } else {
    warn(`nonce ${nonce} — deployment still works, but the predicted addresses below are`);
    warn("only valid as long as this account sends nothing else before --deploy");
  }

  // --- gas ----------------------------------------------------------------
  const bnb = ethers.formatEther(balance);
  const tiers = [0.05, 1, 3].map((g) => {
    const gw = BigInt(Math.round(g * 1000)) * 10n ** 6n;
    return { gwei: g, cost: STAGE1_GAS * gw };
  });
  const need = tiers[tiers.length - 1].cost;
  if (balance === 0n) {
    bad("0 BNB — cannot pay for the deployment");
  } else if (balance < tiers[0].cost) {
    bad(`only ${bnb} BNB — not enough even at current gas`);
  } else if (balance < need) {
    warn(`${bnb} BNB covers current gas but not 3 gwei (needs ${ethers.formatEther(need)})`);
  } else {
    ok(`${bnb} BNB — covers the deployment up to 3 gwei gas`);
  }

  // --- predicted addresses ------------------------------------------------
  const predicted = {
    token: ethers.getCreateAddress({ from: addr, nonce }),
    vesting: ethers.getCreateAddress({ from: addr, nonce: nonce + 1 }),
  };

  if (!asJson) {
    console.log("\n  deployment cost (stage 1, 5.5M gas)");
    for (const t of tiers) {
      const have = balance >= t.cost ? "covered" : "NOT covered";
      console.log(
        `    ${String(t.gwei).padEnd(4)} gwei -> ${ethers.formatEther(t.cost).padEnd(10)} BNB  ${have}`
      );
    }
    console.log(`    current gas price: ${ethers.formatUnits(gasPrice, "gwei")} gwei`);
    console.log(`    stage 2 (airdrop, ~4M gas) will be paid by the custodian, not this account`);

    console.log("\n  CREATE predictions (valid while this account sends nothing)");
    console.log(`    OMCToken     nonce ${nonce}      -> ${predicted.token}`);
    console.log(`    OMCVesting   nonce ${nonce + 1}      -> ${predicted.vesting}`);
    console.log(`    OMCAirdrop   deployed in stage 2 by the custodian, not by this account`);

    console.log(`\n  RESULT: ${problems === 0 ? "USABLE AS DEPLOYER" : `${problems} problem(s)`}`);
  } else {
    console.log(
      JSON.stringify(
        {
          address: addr,
          codeBytes,
          nonce,
          balance: bnb,
          gasPriceGwei: ethers.formatUnits(gasPrice, "gwei"),
          stage1Gas: STAGE1_GAS.toString(),
          stage2Gas: STAGE2_GAS.toString(),
          predicted,
          problems,
        },
        null,
        2
      )
    );
  }

  process.exit(problems === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("unexpected error:", e.shortMessage || e.message);
  process.exit(1);
});
