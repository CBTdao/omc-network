#!/usr/bin/env node
/**
 * Compile Safe 1.3.0's GnosisSafe from the vendored sources.
 *
 * The Safe's own code lives in contracts/vendor/safe-1.3.0/, copied from
 * safe-global/safe-smart-account at tag v1.3.0 with its licence intact.
 * It is vendored rather than fetched because the local rehearsal has to
 * run the same singleton that runs on BSC, and a build that reaches the
 * network is a build that breaks on the day it matters.
 *
 * Only the files GnosisSafe actually imports are pulled in. The rest of
 * the upstream repository holds handlers and interfaces written against
 * other compiler versions, and none of it is needed to run the singleton.
 */

const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");

const ROOT = path.resolve(__dirname, "..", "..");
const BUILD = path.join(ROOT, "contracts", ".mainnet-build");
const VENDOR = path.join(ROOT, "contracts", "vendor", "safe-1.3.0");

function loadFromDb(name) {
  return createRequire(path.join(ROOT, "db", "package.json"))(name);
}

const solc = loadFromDb("solc");

/**
 * Compile the Safe singleton from the vendored sources.
 */
function compileSafe() {
  const read = (rel) => {
    const full = path.join(VENDOR, rel);
    return { content: fs.readFileSync(full, "utf8") };
  };

  const sources = {};
  const seen = new Set();
  const pull = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    sources[rel] = read(rel);
    const re = /import\s+"([^"]+)"/g;
    let m;
    while ((m = re.exec(sources[rel].content))) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
      pull(target);
    }
  };
  pull("GnosisSafe.sol");

  const input = {
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };

  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  if (out.errors) {
    for (const e of out.errors) {
      if (e.severity === "error") throw new Error(e.formattedMessage);
    }
  }

  const c = out.contracts["GnosisSafe.sol"]["GnosisSafe"];
  return { abi: c.abi, bin: c.evm.bytecode.object };
}

function main() {
  const abiPath = path.join(BUILD, "GnosisSafe.abi");
  const binPath = path.join(BUILD, "GnosisSafe.bin");
  if (fs.existsSync(abiPath) && fs.existsSync(binPath) && !process.argv.includes("--force")) {
    console.log("GnosisSafe 1.3.0 artefacts already present");
    return;
  }

  console.log("compiling GnosisSafe 1.3.0 from contracts/vendor/safe-1.3.0");
  const art = compileSafe();
  fs.mkdirSync(BUILD, { recursive: true });
  fs.writeFileSync(abiPath, JSON.stringify(art.abi, null, 1));
  fs.writeFileSync(binPath, art.bin);
  console.log("  wrote GnosisSafe.abi and GnosisSafe.bin");
}

main();
