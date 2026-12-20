"use strict";
/**
 * Write the Safe-importable batch file.
 *
 * The Safe web app (app.safe.global) takes a JSON array of transactions and
 * turns it into one batch that the owners sign together. This script writes
 * that file from the same addresses the rehearsal script uses, so the numbers
 * cannot drift apart.
 *
 *   node contracts/tools/make-safe-batch.cjs --funding 5000000
 *   node contracts/tools/make-safe-batch.cjs --funding 5000000 --out /tmp/batch.json
 *
 * Nothing is signed and nothing is sent. The file is data for the Safe UI.
 */
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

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
const outPath = arg("out", path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json"));

const tokenIface = new ethers.Interface([
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const stakingIface = new ethers.Interface([
  "function setMarket(address m)",
  "function fundRewards(uint256 amount)",
]);
const referralIface = new ethers.Interface([
  "function setAirdrop(address newAirdrop)",
]);

function tx(to, data) {
  return {
    to,
    value: "0",
    data,
    gasToken: "0x0000000000000000000000000000000000000000",
    refundReceiver: "0x0000000000000000000000000000000000000000",
    nonce: null,
    operation: 0,
  };
}

function main() {
  const amount = ethers.parseUnits(funding, 18);
  if (!Number.isFinite(Number(funding)) || Number(funding) <= 0) {
    throw new Error("--funding must be a positive number of OMC");
  }

  const batch = [
    {
      ...tx(
        ADDR.referral,
        referralIface.encodeFunctionData("setAirdrop", [ADDR.airdrop])
      ),
      comment: "1 — point the referral reward contract at the claim contract",
    },
    {
      ...tx(
        ADDR.staking,
        stakingIface.encodeFunctionData("setMarket", [ADDR.market])
      ),
      comment: "2 — register the compute market so a failed job can be refunded",
    },
    {
      ...tx(
        ADDR.token,
        tokenIface.encodeFunctionData("approve", [ADDR.staking, amount])
      ),
      comment: "3 — approve the staking contract for " + funding + " OMC",
    },
    {
      ...tx(
        ADDR.staking,
        stakingIface.encodeFunctionData("fundRewards", [amount])
      ),
      comment: "4 — fund the staking reward pool with " + funding + " OMC",
    },
  ];

  // The Safe UI reads the standard fields; the extra key is only for humans.
  const clean = batch.map(({ comment, ...t }) => t);
  const file = {
    version: "1.0",
    chainId: 56,
    createdAt: new Date().toISOString(),
    safe: ADDR.safeProtocol,
    note:
      "Import into the Safe web app as a batch. Order matters: the approve " +
      "must land before fundRewards, otherwise call 4 reverts. Nothing here " +
      "is signed by this tool.",
    transactions: clean,
    humanReadable: batch.map((t, i) => ({ step: i + 1, comment: t.comment, to: t.to, data: t.data })),
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(file, null, 2) + "\n", "utf8");

  console.log("=== Safe batch written ===");
  console.log("  file     " + outPath);
  console.log("  safe     " + ADDR.safeProtocol + " (2-of-3)");
  console.log("  funding  " + funding + " OMC");
  console.log("");
  batch.forEach((t, i) => {
    console.log("  [" + (i + 1) + "] " + t.comment);
    console.log("      to    " + t.to);
    console.log("      data  " + t.data);
  });
  console.log("");
  console.log("  Import order is preserved by the array — do not reorder.");
}

main();
