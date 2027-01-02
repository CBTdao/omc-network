#!/usr/bin/env node
/**
 * Deploy OMCRegistration on BSC mainnet.
 *   --dry-run  prints constructor args and estimated gas, sends nothing
 *   (default)   deploys with owner B (gas payer) and writes deployments/registration.json
 *
 * Keys are read from local files, never printed.
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const DEPLOY = path.join(ROOT, "deployments");
const RPC = "https://bsc-dataseed.binance.org";
const CHAIN_ID = 56;

const OMC = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const ECO_TREASURY = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const TEAM_TREASURY = "0x033491551A29929Ece160a8156C6D89FF5E90A3b";
const SAFE_PROTOCOL = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";

const expand = (p) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);
const readKey = (f) => fs.readFileSync(expand(f), "utf8").trim();

async function main() {
  const abi = JSON.parse(fs.readFileSync(path.join(BUILD, "OMCRegistration.abi"), "utf8"));
  const bin = fs.readFileSync(path.join(BUILD, "OMCRegistration.bin"), "utf8").trim();
  const signerWallet = new ethers.Wallet(readKey("~/.omc-keys/payout-hot.key"));
  const gasWallet = new ethers.Wallet(readKey("~/.omc-keys/treasury-b.key"));
  const provider = new ethers.JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
  provider.disableCcipRead = true;
  const deployer = gasWallet.connect(provider);

  const args = [OMC, ECO_TREASURY, TEAM_TREASURY, signerWallet.address, SAFE_PROTOCOL];
  const factory = new ethers.ContractFactory(abi, "0x" + bin, deployer);
  const tx = await factory.getDeployTransaction(...args);
  const gas = await deployer.estimateGas(tx);
  const fee = await provider.getFeeData();
  const gasPrice = fee.gasPrice || ethers.parseUnits("0.1", "gwei");

  console.log("=== OMCRegistration deploy ===");
  console.log("  gas payer   :", deployer.address, ethers.formatEther(await provider.getBalance(deployer.address)), "BNB");
  console.log("  signer      :", signerWallet.address);
  console.log("  omc         :", OMC);
  console.log("  eco treasury:", ECO_TREASURY);
  console.log("  team treasury:", TEAM_TREASURY);
  console.log("  owner (safe):", SAFE_PROTOCOL);
  console.log("  est gas     :", gas.toString(), "cost", ethers.formatEther(gas * gasPrice), "BNB");

  if (process.argv.includes("--dry-run")) {
    console.log("=== dry run: nothing was sent ===");
    return;
  }
  if (process.env.CONFIRM_DEPLOY !== "YES") {
    console.log("set CONFIRM_DEPLOY=YES to actually deploy");
    process.exit(2);
  }
  const sent = await deployer.sendTransaction({ ...tx, gasLimit: (gas * 12n) / 10n, gasPrice });
  console.log("  tx          :", sent.hash);
  const receipt = await sent.wait();
  if (receipt.status !== 1) throw new Error("deployment reverted");
  const address = receipt.contractAddress;
  console.log("  contract    :", address, "block", receipt.blockNumber);
  fs.mkdirSync(DEPLOY, { recursive: true });
  fs.writeFileSync(
    path.join(DEPLOY, "registration.json"),
    JSON.stringify(
      { network: "BSC mainnet", chainId: CHAIN_ID, contract: "OMCRegistration", address,
        deployer: deployer.address, txHash: sent.hash, blockNumber: receipt.blockNumber,
        omc: OMC, ecosystemTreasury: ECO_TREASURY, teamTreasury: TEAM_TREASURY,
        signer: signerWallet.address, owner: SAFE_PROTOCOL, abi },
      null, 2
    )
  );
  console.log("  saved       : contracts/deployments/registration.json");
}

main().catch((e) => { console.error("DEPLOY FAILED:", e.shortMessage || e.message); process.exit(1); });
