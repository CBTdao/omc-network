#!/usr/bin/env node
/**
 * Compile OMCReferral (OMB) and its test-only MockClaimed with the same
 * settings as the mainnet contracts: solc 0.8.26, optimizer 200, via-ir,
 * evm-version paris (no PUSH0).
 *
 * Usage:
 *   NODE_PATH=/tmp/omc-evm/node_modules node contracts/tools/compile-referral.cjs
 *
 * Outputs (both git-ignored):
 *   contracts/.mainnet-build/OMCReferral.abi|bin, MockClaimed.abi|bin
 *   contracts/artifacts/OMCReferral.json
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const ARTIFACTS = path.join(ROOT, "artifacts");
const solc = require("solc");

const SOURCES = {
  "OMCReferral.sol": fs.readFileSync(path.join(ROOT, "OMCReferral.sol"), "utf8"),
  "MockClaimed.sol": fs.readFileSync(path.join(ROOT, "test", "MockClaimed.sol"), "utf8"),
};

const input = {
  language: "Solidity",
  sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, { content: v }])),
  settings: {
    optimizer: { enabled: true, runs: 200 },
    viaIR: true,
    evmVersion: "paris",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};

const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors || []).filter((e) => e.severity === "error");
for (const e of out.errors || []) console.log(`${e.severity.toUpperCase()}: ${e.formattedMessage.split("\n")[0]}`);
if (errors.length) process.exit(1);

fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(ARTIFACTS, { recursive: true });

for (const [file, contracts] of Object.entries(out.contracts)) {
  for (const [name, c] of Object.entries(contracts)) {
    const abi = c.abi;
    const bin = c.evm.bytecode.object;
    fs.writeFileSync(path.join(BUILD, `${name}.abi`), JSON.stringify(abi));
    fs.writeFileSync(path.join(BUILD, `${name}.bin`), bin);
    if (name !== "MockClaimed") {
      fs.writeFileSync(
        path.join(ARTIFACTS, `${name}.json`),
        JSON.stringify({ abi, bytecode: "0x" + bin }, null, 2)
      );
    }
    console.log(`OK ${name.padEnd(14)} ${(bin.length / 2 / 1024).toFixed(1)} KB`);
  }
}
