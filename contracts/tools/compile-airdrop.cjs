#!/usr/bin/env node
/**
 * Compile OMCAirdrop with the same settings as the other mainnet contracts:
 * solc 0.8.26, optimizer 200, via-ir, evm-version paris (no PUSH0).
 *
 * OMCToken comes along because the deployment driver needs its ABI to read
 * the custodian's balance before it sends anything — the driver aborts if the
 * pool is not there, and it can only ask the token.
 *
 * Usage:
 *   NODE_PATH=db/node_modules node contracts/tools/compile-airdrop.cjs
 *
 * Outputs (git-ignored):
 *   contracts/.mainnet-build/OMCAirdrop.abi|bin
 *   contracts/.mainnet-build/OMCToken.abi|bin
 *   contracts/artifacts/OMCAirdrop.json
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const ARTIFACTS = path.join(ROOT, "artifacts");
const solc = require("solc");

const SOURCES = {
  "OMCAirdrop.sol": fs.readFileSync(path.join(ROOT, "OMCAirdrop.sol"), "utf8"),
  "OMCToken.sol": fs.readFileSync(path.join(ROOT, "OMCToken.sol"), "utf8"),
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
for (const e of out.errors || []) {
  console.log(`${e.severity.toUpperCase()}: ${e.formattedMessage.split("\n")[0]}`);
}
if (errors.length) process.exit(1);

fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(ARTIFACTS, { recursive: true });

for (const contracts of Object.values(out.contracts)) {
  for (const [name, c] of Object.entries(contracts)) {
    const bin = c.evm.bytecode.object;
    fs.writeFileSync(path.join(BUILD, `${name}.abi`), JSON.stringify(c.abi));
    fs.writeFileSync(path.join(BUILD, `${name}.bin`), bin);
    fs.writeFileSync(
      path.join(ARTIFACTS, `${name}.json`),
      JSON.stringify({ abi: c.abi, bytecode: "0x" + bin }, null, 2)
    );
    console.log(`OK ${name.padEnd(14)} ${(bin.length / 2 / 1024).toFixed(1)} KB`);
  }
}
