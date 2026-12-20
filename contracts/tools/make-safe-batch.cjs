#!/usr/bin/env node
/**
 * Write the Safe-importable batch file.
 *
 * The Safe web app (app.safe.global) reads a "Transaction Builder" batch
 * file. The format is not free-form: Safe's own import code decides whether
 * a file is a batch by checking for a `meta` object and a `transactions`
 * array, and a file that misses either one is dropped without an error
 * message. It also recomputes a checksum over the file and shows a
 * "this file was modified since it was generated" warning when it does not
 * match.
 *
 * So this script writes the format Safe actually expects:
 *
 *   version     "1.0"
 *   chainId     string, not a number
 *   createdAt   unix milliseconds, not an ISO string
 *   meta        { name, description, txBuilderVersion, createdFromSafeAddress,
 *                 createdFromOwnerAddress, checksum }
 *   transactions[] { to, value (string), data, contractMethod,
 *                    contractInputsValues }
 *
 * `contractMethod` and `contractInputsValues` are what make the Safe UI
 * show `setAirdrop(address)` instead of a wall of hex, so the owner signing
 * can read what they are approving. `data` is still included, because Safe
 * prefers the raw calldata when both are present.
 *
 * The checksum is computed with Safe's own algorithm: a canonical JSON
 * serialisation (object keys sorted, `undefined` mapped to `null`) of the
 * batch with `meta.name` blanked, hashed with keccak256.
 *
 *   node contracts/tools/make-safe-batch.cjs --funding 5000000
 *   node contracts/tools/make-safe-batch.cjs --funding 5000000 --out /tmp/b.json
 *
 * Nothing is signed and nothing is sent. The file is data for the Safe UI.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");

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
const outPath = arg(
  "out",
  path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json")
);

if (!Number.isFinite(Number(funding)) || Number(funding) <= 0) {
  throw new Error("--funding must be a positive number of OMC");
}

const amount = ethers.parseUnits(funding, 18);

/* ---- the four calls, with the ABI the Safe UI needs to name them ---- */

const CALLS = [
  {
    to: ADDR.referral,
    comment:
      "1 — point the referral reward contract at the claim contract",
    method: {
      name: "setAirdrop",
      payable: false,
      inputs: [{ internalType: "address", name: "newAirdrop", type: "address" }],
    },
    inputs: { newAirdrop: ADDR.airdrop },
    data: new ethers.Interface([
      "function setAirdrop(address newAirdrop)",
    ]).encodeFunctionData("setAirdrop", [ADDR.airdrop]),
  },
  {
    to: ADDR.staking,
    comment:
      "2 — register the compute market so a failed job can be refunded",
    method: {
      name: "setMarket",
      payable: false,
      inputs: [{ internalType: "address", name: "m", type: "address" }],
    },
    inputs: { m: ADDR.market },
    data: new ethers.Interface([
      "function setMarket(address m)",
    ]).encodeFunctionData("setMarket", [ADDR.market]),
  },
  {
    to: ADDR.token,
    comment: "3 — approve the staking contract for " + funding + " OMC",
    method: {
      name: "approve",
      payable: false,
      inputs: [
        { internalType: "address", name: "spender", type: "address" },
        { internalType: "uint256", name: "value", type: "uint256" },
      ],
    },
    inputs: { spender: ADDR.staking, value: amount.toString() },
    data: new ethers.Interface([
      "function approve(address spender, uint256 value)",
    ]).encodeFunctionData("approve", [ADDR.staking, amount]),
  },
  {
    to: ADDR.staking,
    comment: "4 — fund the staking reward pool with " + funding + " OMC",
    method: {
      name: "fundRewards",
      payable: false,
      inputs: [{ internalType: "uint256", name: "amount", type: "uint256" }],
    },
    inputs: { amount: amount.toString() },
    data: new ethers.Interface([
      "function fundRewards(uint256 amount)",
    ]).encodeFunctionData("fundRewards", [amount]),
  },
];

/* ---- Safe's checksum algorithm, reproduced exactly ----
   From safe-wallet-monorepo/apps/tx-builder/src/lib/checksum.ts:
   the batch is serialised with object keys sorted and `undefined` mapped to
   `null`, `meta.name` is blanked to null, and the result is keccak256'd. */

const stringifyReplacer = (_key, value) => (value === undefined ? null : value);

function serializeJSONObject(json) {
  if (Array.isArray(json)) {
    return "[" + json.map((el) => serializeJSONObject(el)).join(",") + "]";
  }
  if (typeof json === "object" && json !== null) {
    let acc = "";
    const keys = Object.keys(json).sort();
    acc += "{" + JSON.stringify(keys, stringifyReplacer);
    for (let i = 0; i < keys.length; i++) {
      acc += serializeJSONObject(json[keys[i]]) + ",";
    }
    return acc + "}";
  }
  return JSON.stringify(json, stringifyReplacer);
}

function calculateChecksum(batchFile) {
  const { checksum, ...metaWithoutChecksum } = batchFile.meta;
  const serialized = serializeJSONObject({
    ...batchFile,
    meta: { ...metaWithoutChecksum, name: null },
  });
  return ethers.keccak256(ethers.toUtf8Bytes(serialized));
}

function main() {
  const batchFile = {
    version: "1.0",
    chainId: "56",
    createdAt: Date.now(),
    meta: {
      name: "OMC staking reward pool — " + funding + " OMC",
      description:
        "Registers the airdrop contract with OMB, registers the compute market " +
        "with the staking contract, then approves and funds the staking reward " +
        "pool with " + funding + " OMC. The approve must be executed before " +
        "fundRewards; the four calls are ordered so that it is.",
      txBuilderVersion: "1.0",
      createdFromSafeAddress: ADDR.safeProtocol,
      createdFromOwnerAddress: "",
    },
    transactions: CALLS.map((c) => ({
      to: c.to,
      value: "0",
      data: c.data,
      contractMethod: c.method,
      contractInputsValues: c.inputs,
    })),
  };

  batchFile.meta.checksum = calculateChecksum(batchFile);

  /* The Safe UI ignores extra keys, but the checksum covers the whole file,
     so nothing may be added after it is computed. */
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(batchFile, null, 2) + "\n", "utf8");

  console.log("=== Safe batch written ===");
  console.log("  file     " + outPath);
  console.log("  safe     " + ADDR.safeProtocol + " (2-of-3)");
  console.log("  funding  " + funding + " OMC");
  console.log("  chainId  " + batchFile.chainId + " (string)");
  console.log("  checksum " + batchFile.meta.checksum.slice(0, 18) + "…");
  console.log("");
  CALLS.forEach((c, i) => {
    console.log("  [" + (i + 1) + "] " + c.comment);
    console.log("      to    " + c.to);
    console.log("      fn    " + c.method.name + "(" +
      c.method.inputs.map((i2) => i2.type + " " + i2.name).join(", ") + ")");
    console.log("      data  " + c.data);
  });
  console.log("");
  console.log("  Import order is preserved by the array — do not reorder.");
}

main();
