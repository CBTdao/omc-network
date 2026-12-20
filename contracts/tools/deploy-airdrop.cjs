#!/usr/bin/env node
/**
 * MAINNET deployment driver — stage 2 of 3: OMCAirdrop.
 *
 * Run this AFTER `freeze_airdrop_allocations()` has been called and the Merkle
 * root has been built from the frozen rows. The root is immutable in the
 * constructor, so a root over an unfrozen ledger would be a promise nobody can
 * keep — and one that cannot be corrected afterwards.
 *
 * The 20M airdrop slice was minted to a custodian in stage 1. This script moves
 * it into the airdrop contract, so the contract only ever holds exactly the
 * pool it is allowed to pay out, and unclaimed slots stay in the custodian's
 * hands rather than being locked in a contract with no withdrawal function.
 *
 * Required env:
 *   OMC_TOKEN_ADDRESS          token deployed in stage 1
 *   OMC_MERKLE_ROOT            root from the frozen ledger
 *   OMC_ECO_TREASURY           60% fee receiver
 *   OMC_TEAM_TREASURY          40% fee receiver (must differ)
 *   OMC_AIRDROP_FUNDER_KEY     key of the custodian holding the 20M; it also
 *                              pays gas for this deployment. Never committed.
 *
 * Usage:
 *   node contracts/tools/deploy-airdrop.cjs --dry-run
 *   node contracts/tools/deploy-airdrop.cjs --deploy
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

const TGE = 1798761600n;          // 2027-01-01 00:00:00 UTC
const POOL = 20_000_000n;         // OMC, whole units

const cfg = {
  token:     process.env.OMC_TOKEN_ADDRESS || "",
  root:      process.env.OMC_MERKLE_ROOT || "",
  ecoFee:    process.env.OMC_ECO_TREASURY || "",
  teamFee:   process.env.OMC_TEAM_TREASURY || "",
  // The multisig that may rotate the ledger later. Defaults to the team
  // treasury so a missing variable cannot silently hand the contract to an EOA.
  owner:     process.env.OMC_AIRDROP_OWNER || process.env.OMC_TEAM_TREASURY || "",
};

function fail(msg) { console.error("ABORT:", msg); process.exit(1); }

async function main() {
  const E = (n) => ethers.parseUnits(String(n), 18);
  const pool = E(POOL);

  console.log("=== stage 2 inputs ===");
  for (const [k, v] of Object.entries(cfg)) console.log(`  ${k.padEnd(8)} ${v || "(unset)"}`);
  console.log(`  opens    ${TGE} (2027-01-01 UTC), closes when the pool drains`);

  if (!/^0x[0-9a-fA-F]{64}$/.test(cfg.root) || /^0x0+$/.test(cfg.root)) {
    fail("OMC_MERKLE_ROOT must be a non-zero 32-byte hash from the FROZEN ledger");
  }
  if (cfg.ecoFee.toLowerCase() === cfg.teamFee.toLowerCase()) {
    fail("OMC_ECO_TREASURY and OMC_TEAM_TREASURY must differ — the 60/40 split is meaningless otherwise");
  }

  if (DRY) {
    console.log("\nDRY RUN — no transaction sent.");
    console.log("  would deploy OMCAirdrop(token, root, ecoFee, teamFee, TGE, owner)");
    console.log(`  would transfer ${POOL} OMC from the custodian into the contract`);
    return;
  }

  for (const [k, v] of Object.entries(cfg)) if (!v) fail(`missing ${k}`);
  if (!process.env.OMC_AIRDROP_FUNDER_KEY) fail("missing OMC_AIRDROP_FUNDER_KEY");

  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56, { staticNetwork: true }
  );
  /* ethers' CCIP-read fallback inspects the revert data of a failed eth_call.
     BSC's nodes answer a failed call with an empty `data` field, and ethers
     then slices four bytes out of that empty buffer and throws
     BUFFER_OVERRUN — a crash in the library's error path that hides the
     real failure. Turning the fallback off costs nothing here: none of
     these contracts is an offchain lookup. */
  provider.disableCcipRead = true;
  const wallet = new ethers.Wallet(process.env.OMC_AIRDROP_FUNDER_KEY, provider);
  const funder = await wallet.getAddress();

  const tokenCode = await provider.getCode(cfg.token);
  if (tokenCode === "0x") fail(`OMC_TOKEN_ADDRESS has no code on chain: ${cfg.token}`);

  const token = new ethers.Contract(cfg.token, art("OMCToken").abi, wallet);
  const bal = await token.balanceOf(funder);
  console.log(`\nfunder ${funder}`);
  console.log(`  holds ${ethers.formatUnits(bal, 18)} OMC, needs ${POOL}`);
  console.log(`  gas   ${ethers.formatEther(await provider.getBalance(funder))} BNB`);
  if (bal < pool) fail("custodian does not hold the full 20M airdrop pool");

  console.log("\n[1/2] deploy OMCAirdrop");
  const drop = await (new ethers.ContractFactory(art("OMCAirdrop").abi, art("OMCAirdrop").bin, wallet)).deploy(
    cfg.token, cfg.root, cfg.ecoFee, cfg.teamFee, Number(TGE), cfg.owner
  );
  await drop.waitForDeployment();
  const dropAddr = await drop.getAddress();
  console.log("  ->", dropAddr);

  console.log("[2/2] fund the pool");
  const tx = await token.transfer(dropAddr, pool);
  await tx.wait();
  console.log("  ->", tx.hash);

  // Post-deploy assertions.
  console.log("\n=== post-deploy checks ===");
  const held = await token.balanceOf(dropAddr);
  console.log("contract holds:", ethers.formatUnits(held, 18), "OMC (expected 20,000,000)");
  if (held !== pool) fail("airdrop contract did not receive the pool");

  const onchainRoot = await drop.merkleRoot();
  console.log("root          :", onchainRoot);
  if (onchainRoot.toLowerCase() !== cfg.root.toLowerCase()) fail("root mismatch on chain");

  console.log("\nSTAGE 2 COMPLETE. Publish the airdrop address (docs §5):");
  console.log(JSON.stringify({ airdrop: dropAddr }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
