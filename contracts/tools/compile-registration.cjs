#!/usr/bin/env node
/**
 * Compile OMCRegistration with the same settings as the mainnet contracts:
 * solc 0.8.26, optimizer 200, via-ir, evm-version paris (no PUSH0).
 * Source key is the bare filename (metadata hash binds to it).
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
module.paths.push(path.join(ROOT, "..", "db", "node_modules"));
const solc = require("solc");

const BUILD = path.join(ROOT, ".mainnet-build");
const ARTIFACTS = path.join(ROOT, "artifacts");

const input = {
  language: "Solidity",
  sources: { "OMCRegistration.sol": { content: fs.readFileSync(path.join(ROOT, "OMCRegistration.sol"), "utf8") } },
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
    fs.writeFileSync(path.join(ARTIFACTS, `${name}.json`), JSON.stringify({ abi, bytecode: "0x" + bin }, null, 2));
    console.log(`OK ${name.padEnd(18)} ${(bin.length / 2 / 1024).toFixed(1)} KB`);
  }
}
