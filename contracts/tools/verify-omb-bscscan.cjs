#!/usr/bin/env node
/**
 * Verify OMCReferral (OMB) source on BscScan.
 *
 * The metadata hash in the deployed bytecode commits to the EXACT source-unit
 * path used at compile time. OMB was compiled by tools/compile-referral.cjs
 * with the key "OMCReferral.sol" (not "contracts/OMCReferral.sol"), so this
 * verifier uses that same input shape. Using a different path yields
 * "no matching bytecode".
 *
 * Usage:
 *   NODE_PATH=/tmp/omc-evm/node_modules node contracts/tools/verify-omb-bscscan.cjs --dry-run
 *   NODE_PATH=/tmp/omc-evm/node_modules node contracts/tools/verify-omb-bscscan.cjs
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const solc = require("solc");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..", "..");
const CONTRACTS = path.join(ROOT, "contracts");
const RECORD = path.join(CONTRACTS, "deployments", "omb-mainnet.json");
const BIN = path.join(CONTRACTS, ".mainnet-build", "OMCReferral.bin");
const API = "https://api.etherscan.io/v2/api";
const CHAIN_ID = 56;
const SOLC_VERSION = "v0.8.26+commit.8a97fa7a";

const DRY = process.argv.includes("--dry-run");
const deployment = JSON.parse(fs.readFileSync(RECORD, "utf8"));
const address = deployment.address || deployment.contractAddress;

function apiKey() {
  if (process.env.ETHERSCAN_API_KEY) return process.env.ETHERSCAN_API_KEY.trim();
  const f = path.join(os.homedir(), ".etherscan-api-key");
  if (!fs.existsSync(f)) throw new Error(`missing ${f} (or ETHERSCAN_API_KEY)`);
  return fs.readFileSync(f, "utf8").trim();
}

function standardJson() {
  const content = fs.readFileSync(path.join(CONTRACTS, "OMCReferral.sol"), "utf8");
  return {
    language: "Solidity",
    sources: { "OMCReferral.sol": { content } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
}

function compile(input) {
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join("\n"));
  return out.contracts["OMCReferral.sol"].OMCReferral.evm.bytecode.object;
}

async function main() {
  const input = standardJson();
  const localBin = compile(input);
  const deployedBin = fs.readFileSync(BIN, "utf8").trim();
  if (localBin !== deployedBin) throw new Error("local compile differs from deployed artifact");

  const provider = new ethers.JsonRpcProvider(
    process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org", 56
  );
  const tx = await provider.getTransaction(deployment.txHash);
  if (!tx) throw new Error("creation tx not visible on RPC");
  const expectedPrefix = "0x" + localBin;
  if (!tx.data.toLowerCase().startsWith(expectedPrefix)) {
    throw new Error("creation tx input does not match compiled bytecode");
  }
  const ctorArgs = "0x" + tx.data.slice(2 + localBin.length);
  console.log("address      :", address);
  console.log("tx           :", deployment.txHash);
  console.log("bytecode     :", localBin.length / 2, "bytes — matches creation tx");
  console.log("constructor  :", ctorArgs);

  if (DRY) { console.log("\nDRY RUN — no submission."); return; }

  const key = apiKey();
  const body = new URLSearchParams({
    apikey: key,
    module: "contract",
    action: "verifysourcecode",
    contractaddress: address,
    sourceCode: JSON.stringify(input),
    codeformat: "solidity-standard-json-input",
    contractname: "OMCReferral.sol:OMCReferral",
    compilerversion: SOLC_VERSION,
    optimizationUsed: "1",
    runs: "200",
    constructorArguements: ctorArgs.replace(/^0x/, ""),
    evmversion: "paris",
    licenseType: "3",
  });
  const res = await (await fetch(`${API}?chainid=${CHAIN_ID}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  })).json();
  console.log("submit       :", res.status, res.result);
  if (res.status !== "1") throw new Error("verification submission failed");

  for (let i = 0; i < 40; i++) {
    const url = `${API}?chainid=${CHAIN_ID}&module=contract&action=checkverifystatus&guid=${res.result}&apikey=${key}`;
    const j = await (await fetch(url)).json();
    const r = String(j.result || "");
    if (/Pass - Verified/i.test(r)) { console.log("VERIFIED     :", r); return; }
    if (/Fail|Error|Unable/i.test(r)) throw new Error(r);
    await new Promise((r2) => setTimeout(r2, 5000));
  }
  throw new Error("verification timed out");
}

main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
