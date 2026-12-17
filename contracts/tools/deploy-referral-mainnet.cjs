#!/usr/bin/env node
/**
 * MAINNET deployment driver — OMCReferral (OMB), the referral reward token.
 *
 * Design decisions baked into this driver:
 *   - Governance (owner) goes to SAFE_PROTOCOL in the constructor, not after.
 *     The disposable stage-1 deployer holds NO privileged role, not even for
 *     one block.
 *   - The signer is a freshly generated key kept ONLY in
 *     contracts/.omb-signer.key (git-ignored). It signs attestations and
 *     cannot mint or move tokens.
 *   - The airdrop address is left at zero until OMCAirdrop is deployed on
 *     12/31. The Safe calls setAirdrop() then; rewards are impossible before
 *     that, by construction.
 *
 * Keys are read from local files / env and never printed or written to the
 * repository. Only addresses, tx hash and gas are reported.
 *
 * Usage:
 *   OMB_DEPLOYER_KEY=$(...) NODE_PATH=... \
 *     node contracts/tools/deploy-referral-mainnet.cjs --dry-run
 *   OMB_DEPLOYER_KEY=$(...) NODE_PATH=... \
 *     node contracts/tools/deploy-referral-mainnet.cjs --deploy
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const SIGNER_FILE = path.join(ROOT, ".omb-signer.key");
const ENV_FILE = path.join(ROOT, ".env.mainnet.local");
const RECORD = path.join(ROOT, "deployments", "omb-mainnet.json");

const DRY = process.argv.includes("--dry-run");
const LIVE = process.argv.includes("--deploy");
if (!DRY && !LIVE) { console.error("pass --dry-run or --deploy"); process.exit(1); }
if (DRY && LIVE) { console.error("pick one"); process.exit(1); }

const RPC = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";
const GAS_PRICE = BigInt(process.env.OMB_GAS_GWEI || "1") * 1_000_000_000n;

function readKv(file) {
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

async function main() {

  const abi = JSON.parse(fs.readFileSync(path.join(BUILD, "OMCReferral.abi"), "utf8"));
  const bin = fs.readFileSync(path.join(BUILD, "OMCReferral.bin"), "utf8").trim();

  const signerAddress = new ethers.Wallet(fs.readFileSync(SIGNER_FILE, "utf8").trim()).address;
  const env = readKv(ENV_FILE);
  const safe = env.OMC_SAFE_PROTOCOL;
  if (!ethers.isAddress(safe)) throw new Error("SAFE_PROTOCOL address missing/invalid");

  const key = process.env.OMB_DEPLOYER_KEY;
  if (!key) throw new Error("OMB_DEPLOYER_KEY env var required");
  const wallet = new ethers.Wallet(key);
  const deployer = wallet.address;

  const provider = new ethers.JsonRpcProvider(RPC, 56);
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== 56) throw new Error(`wrong chain: ${chainId}`);
  const account = wallet.connect(provider);
  const nonce = await provider.getTransactionCount(deployer, "pending");
  const balance = await provider.getBalance(deployer);
  const factory = new ethers.ContractFactory(abi, "0x" + bin, account);
  const args = [safe, signerAddress, ethers.ZeroAddress];
  // ethers 6.17's getDeployTransaction() does not expose `.data`, which makes
  // estimateGas silently price an empty call (~53k). Build the init code
  // explicitly so the estimate reflects the real 4.4 KB deployment.
  const initData = ethers.AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "address"], args
  );
  const deployData = "0x" + bin + initData.slice(2);
  const estimate = await provider.estimateGas({ data: deployData, from: deployer });
  if (estimate < 1_000_000n) throw new Error("gas estimate too low — deploy data missing");

  console.log("=== OMB mainnet deployment ===");
  console.log("chainId          :", chainId);
  console.log("deployer         :", deployer, "(nonce", nonce + ")");
  console.log("balance          :", ethers.formatEther(balance), "BNB");
  console.log("owner (Safe)     :", safe);
  console.log("signer           :", signerAddress);
  console.log("airdrop          :", ethers.ZeroAddress, "(set on 12/31)");
  console.log("constructor args :", args.join(", "));
  console.log("deploy data      :", (deployData.length - 2) / 2, "bytes");
  console.log("estimated gas    :", estimate.toString());
  console.log("gas price        :", ethers.formatUnits(GAS_PRICE, "gwei"), "gwei");
  console.log("estimated cost   :", ethers.formatEther(estimate * GAS_PRICE), "BNB");
  if (balance < estimate * GAS_PRICE) throw new Error("deployer balance too low");

  if (DRY) { console.log("\nDRY RUN — no transaction sent."); return; }

  const gasLimit = estimate + 500_000n;
  const tx = await factory.deploy(...args, { gasPrice: GAS_PRICE, gasLimit });
  console.log("\nwaiting for tx:", tx.deploymentTransaction().hash);
  const receipt = await tx.deploymentTransaction().wait();
  if (receipt.status !== 1) throw new Error("deployment reverted");
  const address = await tx.getAddress();
  console.log("OMB deployed at  :", address);
  console.log("block            :", receipt.blockNumber);
  console.log("actual gas used  :", receipt.gasUsed.toString());

  // Post-deployment read-back: prove the roles are what the plan says.
  const deployed = new ethers.Contract(address, abi, provider);
  const checks = {
    owner: await deployed.owner(),
    signer: await deployed.signer(),
    airdrop: await deployed.airdrop(),
    totalSupply: (await deployed.totalSupply()).toString(),
  };
  console.log("\n=== on-chain verification ===");
  console.log(JSON.stringify(checks, null, 2));
  if (checks.owner.toLowerCase() !== safe.toLowerCase()) throw new Error("owner handover failed");
  if (checks.signer.toLowerCase() !== signerAddress.toLowerCase()) throw new Error("signer mismatch");
  if (BigInt(checks.totalSupply) !== 100_000n) throw new Error("supply mismatch");

  fs.mkdirSync(path.dirname(RECORD), { recursive: true });
  const record = {
    network: "BSC mainnet",
    chainId: 56,
    contract: "OMCReferral",
    symbol: "OMB",
    address,
    deployer,
    txHash: tx.deploymentTransaction().hash,
    blockNumber: receipt.blockNumber,
    owner: safe,
    signer: signerAddress,
    airdrop: ethers.ZeroAddress,
    totalSupply: "100000",
    decimals: 0,
    deployedAt: new Date().toISOString(),
    settings: { solc: "0.8.26", optimizerRuns: 200, viaIR: true, evmVersion: "paris" },
  };
  fs.writeFileSync(RECORD, JSON.stringify(record, null, 2));
  console.log("\nrecord written:", path.relative(ROOT, RECORD));
}

main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
