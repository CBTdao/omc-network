"use strict";
/**
 * Check the generated batch file against Safe's own import rules.
 *
 * This is a local reproduction of the checks Safe's Transaction Builder runs
 * when a file is dropped on it, so a bad file is caught here rather than
 * halfway through the owner's signing flow.
 *
 * The rules come from safe-wallet-monorepo/apps/tx-builder:
 *   src/lib/storage.ts            isSingleBatchFile — what makes a file count
 *   src/lib/checksum.ts           the checksum algorithm
 *   src/store/transactionLibraryContext.tsx
 *                                  validateTransactionsInBatch — the numbers
 *                                  must be strings
 *
 *   node contracts/tools/check-safe-batch.cjs
 *   node contracts/tools/check-safe-batch.cjs --file path/to/batch.json
 */
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  return String(process.argv[i + 1] || "");
}

const file = arg(
  "file",
  path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json")
);

/* ---- Safe's rules, copied from the app ---- */

const isSingleBatchFile = (b) =>
  typeof b === "object" && b !== null && "meta" in b && "transactions" in b;

const stringifyReplacer = (_k, v) => (v === undefined ? null : v);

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

function calculateChecksumWithoutMeta(batchFile) {
  const { checksum, ...metaWithoutChecksum } = batchFile.meta;
  const serialized = serializeJSONObject({
    ...batchFile,
    meta: { ...metaWithoutChecksum, name: null },
  });
  return ethers.keccak256(ethers.toUtf8Bytes(serialized));
}

const validateTransactionsInBatch = (batch) =>
  batch.transactions.every((tx) => {
    const valueEncodedAsString = typeof tx.value === "string";
    const contractInputsEncodingValid =
      tx.contractInputsValues === null ||
      Object.values(tx.contractInputsValues || {}).every((i) => typeof i !== "number");
    return valueEncodedAsString && contractInputsEncodingValid;
  });

let fails = 0;
function check(ok, label, detail) {
  if (!ok) fails += 1;
  console.log("  " + (ok ? "PASS" : "FAIL") + "  " + label.padEnd(46) + (detail || ""));
}

function main() {
  console.log("=== Safe batch import check ===");
  console.log("  file " + file);
  console.log("");

  if (!fs.existsSync(file)) {
    console.log("  FAIL  file does not exist");
    process.exit(1);
  }

  const raw = fs.readFileSync(file, "utf8");
  let batch;
  try {
    batch = JSON.parse(raw);
  } catch (e) {
    console.log("  FAIL  not valid JSON: " + e.message);
    process.exit(1);
  }

  console.log("[Safe's own import rules]");
  /* The rule that decides whether a dropped file is a batch at all. A file
     without both `meta` and `transactions` is dropped silently — no error,
     the owner just sees nothing happen. */
  check(isSingleBatchFile(batch), "file is recognised as a batch", "has meta + transactions");
  check(typeof batch.version === "string" && batch.version.length > 0, "version is a string", batch.version);
  check(typeof batch.chainId === "string", "chainId is a string", String(batch.chainId));
  check(batch.chainId === "56", "chainId is BNB Smart Chain", batch.chainId);
  check(typeof batch.createdAt === "number", "createdAt is unix milliseconds", String(batch.createdAt));
  check(typeof batch.meta?.name === "string" && batch.meta.name.length > 0, "meta.name is set", batch.meta?.name);
  check(validateTransactionsInBatch(batch), "transaction values are strings, not numbers");
  console.log("");

  console.log("[checksum — a mismatch shows 'this file was modified']");
  const expected = calculateChecksumWithoutMeta(batch);
  const actual = batch.meta?.checksum;
  check(
    actual === expected,
    "checksum matches Safe's algorithm",
    actual ? actual.slice(0, 18) + "…" : "(missing)"
  );
  console.log("");

  console.log("[the four calls]");
  const expectedTxs = [
    ["setAirdrop", "0x849195E35B62558436644262B568C3D1F9249Dc0"],
    ["setMarket", "0x4349e4011425Bcc68582021E848f75368cFe4287"],
    ["approve", "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B"],
    ["fundRewards", "0x4349e4011425Bcc68582021E848f75368cFe4287"],
  ];
  check(batch.transactions.length === 4, "four transactions", String(batch.transactions.length));
  expectedTxs.forEach(([name, to], i) => {
    const tx = batch.transactions[i] || {};
    const ok = tx.to && tx.to.toLowerCase() === to.toLowerCase() && tx.contractMethod?.name === name;
    check(ok, "[" + (i + 1) + "] " + name + " -> " + to.slice(0, 10) + "…", tx.contractMethod?.name || "(none)");
  });

  const approve = batch.transactions.find((t) => t.contractMethod?.name === "approve");
  const fund = batch.transactions.find((t) => t.contractMethod?.name === "fundRewards");
  check(
    batch.transactions.indexOf(approve) < batch.transactions.indexOf(fund),
    "approve is ordered before fundRewards"
  );
  /* Check the amount against the calldata, not against the display field.
     The display field is what the second owner reads; the calldata is what
     the chain executes. They have to say the same thing, and only one of
     them is authoritative. */
  const approveIface = new ethers.Interface(["function approve(address,uint256)"]);
  const fundIface = new ethers.Interface(["function fundRewards(uint256)"]);
  const approveAmount = approveIface.decodeFunctionData("approve", approve?.data || "0x")[1];
  const fundAmount = fundIface.decodeFunctionData("fundRewards", fund?.data || "0x")[0];
  const expectedAmount = ethers.parseUnits("5000000", 18);

  check(
    approveAmount === expectedAmount && fundAmount === expectedAmount,
    "the calldata moves 5,000,000 OMC",
    ethers.formatEther(fundAmount) + " OMC"
  );
  check(
    approve?.contractInputsValues?.value === expectedAmount.toString() &&
      fund?.contractInputsValues?.amount === expectedAmount.toString(),
    "the displayed amounts match the calldata",
    String(fund?.contractInputsValues?.amount)
  );
  console.log("");

  console.log(fails === 0 ? "  IMPORT CHECK PASS" : "  " + fails + " CHECK(S) FAILED");
  if (fails > 0) process.exitCode = 1;
}

main();
