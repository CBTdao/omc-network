#!/usr/bin/env node
/**
 * Compile OMCComputeMarket with the settings the other mainnet contracts use:
 * solc 0.8.26, optimizer 200, via-ir, evm-version paris (no PUSH0).
 *
 * The market is the requester side of the network: a job is escrowed, assigned,
 * verified and settled here, and a failed job is paid for out of the provider's
 * bond on the staking contract. It is the last mainnet contract to be built,
 * because it needs the token and the staking contract to already exist.
 *
 * The source key is the bare file name — `OMCComputeMarket.sol` — not the path
 * on disk. The key is committed to in the metadata hash the deployed bytecode
 * ends with, so a verification submitted under a different key would not
 * reproduce the bytecode that is on chain.
 *
 * Usage:
 *   NODE_PATH=db/node_modules node contracts/tools/compile-market.cjs
 *
 * Outputs (git-ignored):
 *   contracts/.mainnet-build/OMCComputeMarket.abi|bin
 *   contracts/artifacts/OMCComputeMarket.json
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const ARTIFACTS = path.join(ROOT, "artifacts");
const solc = require("solc");

const SOURCES = {
  "OMCComputeMarket.sol": fs.readFileSync(path.join(ROOT, "OMCComputeMarket.sol"), "utf8"),
  /* OMCStaking comes along because the market reads the tier ladder from it
     through the IStakingLike interface: one source of truth for the ladder,
     read at assignment time. Compiling it here also lets the rehearsal
     compare this build against the one already on chain. */
  "OMCStaking.sol": fs.readFileSync(path.join(ROOT, "OMCStaking.sol"), "utf8"),
  "OMCToken.sol": fs.readFileSync(path.join(ROOT, "OMCToken.sol"), "utf8"),
};

const input = {
  language: "Solidity",
  sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, { content: v }])),
  settings: {
    optimizer: { enabled: true, runs: 200 },
    viaIR: true,
    evmVersion: "paris",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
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
      JSON.stringify(
        {
          abi: c.abi,
          bytecode: "0x" + bin,
          deployedBytecode: "0x" + c.evm.deployedBytecode.object,
        },
        null,
        2
      )
    );
    console.log(`OK ${name.padEnd(18)} ${(bin.length / 2 / 1024).toFixed(1)} KB`);
    console.log(`   runtime ${(c.evm.deployedBytecode.object.length / 2 / 1024).toFixed(1)} KB`);
  }
}
