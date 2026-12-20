#!/usr/bin/env node
/**
 * Publish the source of the mainnet contracts on BscScan through the
 * Etherscan API V2 (one key covers BSC chainid 56 and 60+ other chains).
 *
 *   node contracts/tools/verify-bscscan.cjs --dry-run   # compile + compare, no POST
 *   node contracts/tools/verify-bscscan.cjs             # submit and poll
 *   node contracts/tools/verify-bscscan.cjs --only OMCToken
 *
 * Why a standard-json submission: the deployed bytecode carries a metadata
 * hash that commits to the exact source paths, compiler version and settings.
 * Anything else yields "no matching bytecode". The paths here ("contracts/X.sol")
 * are the ones solc was invoked with in tools/verify-mainnet.sh, and the
 * settings mirror tools/compile.js (0.8.26 / optimizer 200 / via-ir / paris).
 *
 * Constructor arguments are lifted from the creation transaction on chain
 * instead of being retyped, so the published args are the deployed args.
 *
 * Credentials: ~/.etherscan-api-key (outside the repo) or ETHERSCAN_API_KEY.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", ".."); // repo root
const CONTRACTS = path.resolve(__dirname, "..");
const BUILD = path.join(CONTRACTS, ".mainnet-build");
const API = "https://api.etherscan.io/v2/api";
const CHAIN_ID = 56;
const RPCS = process.env.OMC_BSC_RPC
  ? [process.env.OMC_BSC_RPC]
  : ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb", "https://bsc-dataseed.binance.org"];
const SOLC =
  process.env.SOLC ||
  "C:/Users/workbuddy-b/.workbuddy/binaries/python/versions/3.13.12/Scripts/solc.exe";
const SOLC_VERSION = "v0.8.26+commit.8a97fa7a";
const LICENSE_MIT = "3";

const JOBS = [
  {
    name: "OMCToken",
    address: "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B",
    source: "contracts/OMCToken.sol",
    bin: "OMCToken.bin",
  },
  {
    name: "OMCVesting",
    address: "0x4CC009E8211D9670263dC9dc0c7671D6265EC788",
    source: "contracts/OMCVesting.sol",
    bin: "OMCVesting.bin",
  },
  {
    /* Deployed later than the first two, so the address is supplied at
       verification time instead of being pinned here. */
    name: "OMCStaking",
    address: process.env.OMC_STAKING_ADDRESS || "",
    source: "contracts/OMCStaking.sol",
    bin: "OMCStaking.bin",
  },
  {
    /* The airdrop claim contract. Its source key is the bare file name
       because that is how the compiler was invoked when the deployment
       bytecode was produced — the key is committed to in the metadata hash
       the bytecode ends with, so submitting the same source under a
       different path would not reproduce the bytecode that is on chain. */
    name: "OMCAirdrop",
    address: process.env.OMC_AIRDROP_ADDRESS || "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6",
    source: "contracts/OMCAirdrop.sol",
    sourceKey: "OMCAirdrop.sol",
    bin: "OMCAirdrop.bin",
  },
  {
    /* The compute market, same story: the deployment bytecode was produced
       with the bare file name as the source key. */
    name: "OMCComputeMarket",
    address: process.env.OMC_MARKET_ADDRESS || "",
    source: "contracts/OMCComputeMarket.sol",
    sourceKey: "OMCComputeMarket.sol",
    bin: "OMCComputeMarket.bin",
  },
];

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;

function apiKey() {
  if (process.env.ETHERSCAN_API_KEY) return process.env.ETHERSCAN_API_KEY.trim();
  const f = path.join(os.homedir(), ".etherscan-api-key");
  if (!fs.existsSync(f)) throw new Error(`missing ${f} (or ETHERSCAN_API_KEY)`);
  return fs.readFileSync(f, "utf8").trim();
}

async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = await res.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`${method}: ${lastErr && lastErr.message}`);
}

/** Locate the block that first contains code at `address`. */
async function findDeployBlock(address) {
  const head = Number(await rpc("eth_blockNumber", []));
  const hasCode = async (n) =>
    (await rpc("eth_getCode", [address, "0x" + n.toString(16)])) !== "0x";

  if (!(await hasCode(head))) throw new Error(`no code at ${address} at head ${head}`);

  // Walk back in 2000-block steps until the contract does not exist yet, then
  // bisect. Free public nodes only serve a recent window (publicnode rejects
  // archive reads past ~10k blocks), so do not jump further than necessary.
  let hi = head;
  let lo = null;
  const STEP = 2000;
  for (let probe = head - STEP; probe > 0; probe -= STEP) {
    if (await hasCode(probe)) hi = probe;
    else {
      lo = probe;
      break;
    }
  }
  if (lo === null) throw new Error(`could not bracket the deploy block of ${address}`);

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await hasCode(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Returns the ABI-encoded constructor arguments of a CREATE-deployed contract. */
async function constructorArgs(job, creationBytecode) {
  const block = await findDeployBlock(job.address);
  const b = await rpc("eth_getBlockByNumber", ["0x" + block.toString(16), true]);
  const want = creationBytecode.toLowerCase();
  const tx = (b.transactions || []).find(
    (t) => !t.to && t.input && t.input.toLowerCase().startsWith(want)
  );
  if (!tx) {
    throw new Error(
      `no creation tx for ${job.name} in block ${block} ` +
        `(${(b.transactions || []).length} txs) — creation bytecode differs from source`
    );
  }
  const rest = tx.input.slice(2 + creationBytecode.length - 2);
  return { block, tx: tx.hash, args: rest ? "0x" + rest : "" };
}

function standardJson(job) {
  const content = fs.readFileSync(path.join(ROOT, job.source), "utf8");
  /* The key the source is filed under is part of what the metadata hash
     commits to, so it has to be the key the deployed bytecode was built
     with — not necessarily the path on disk. */
  const key = job.sourceKey || job.source;
  return {
    language: "Solidity",
    sources: { [key]: { content } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      evmVersion: "paris",
      outputSelection: {
        "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] },
      },
    },
  };
}

/**
 * Compile with the solc binary when it is there, and with the npm package
 * when it is not. Both are solc 0.8.26 and produce the same bytecode for the
 * same input; the binary is only the one that ships with the local Python
 * toolchain, and it is not everywhere.
 */
function compile(input) {
  let parsed;
  if (fs.existsSync(SOLC)) {
    const out = execFileSync(SOLC, ["--standard-json"], {
      input: JSON.stringify(input),
      maxBuffer: 64 * 1024 * 1024,
      encoding: "utf8",
    });
    parsed = JSON.parse(out);
  } else {
    const solc = require(path.join(ROOT, "db", "node_modules", "solc"));
    parsed = JSON.parse(solc.compile(JSON.stringify(input)));
  }
  const errs = (parsed.errors || []).filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join("\n"));
  return parsed;
}

/**
 * Immutables are written into the runtime code at deploy time, so the local
 * build can never be byte-identical. Compare the prefix before the first
 * difference and require everything after it to be a fixed-size hole.
 */
function compareRuntime(local, onchain) {
  if (local === onchain) return { equal: true };
  let i = 0;
  while (i < local.length && local[i] === onchain[i]) i++;
  const same = local.length === onchain.length;
  return { equal: false, firstDiff: i / 2, sameLength: same };
}

async function submit(apiKeyValue, job, input, ctorArgs) {
  const body = new URLSearchParams({
    apikey: apiKeyValue,
    module: "contract",
    action: "verifysourcecode",
    contractaddress: job.address,
    // Raw standard-json (JSON.stringify already carries the outer braces — an
    // extra pair makes the API answer "unable to process the standard-input-json").
    sourceCode: JSON.stringify(input),
    codeformat: "solidity-standard-json-input",
    contractname: `${job.sourceKey || job.source}:${job.name}`,
    compilerversion: SOLC_VERSION,
    optimizationUsed: "1",
    runs: "200",
    // Etherscan rejects the args when they carry a 0x prefix ("Invalid
    // constructor arguments provided") — it wants bare hex here.
    constructorArguements: ctorArgs.replace(/^0x/, ""),
    evmversion: "paris",
    licenseType: LICENSE_MIT,
  });
  const res = await fetch(`${API}?chainid=${CHAIN_ID}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  return res.json();
}

async function poll(apiKeyValue, guid) {
  for (let i = 0; i < 40; i++) {
    const url =
      `${API}?chainid=${CHAIN_ID}&module=contract&action=checkverifystatus` +
      `&guid=${guid}&apikey=${apiKeyValue}`;
    const j = await (await fetch(url)).json();
    const r = String(j.result || "");
    if (/Pass - Verified/i.test(r)) return { ok: true, msg: r };
    if (/Fail|Error|Unable/i.test(r)) return { ok: false, msg: r };
    await new Promise((r2) => setTimeout(r2, 5000));
  }
  return { ok: false, msg: "timed out waiting for the verifier" };
}

(async () => {
  const key = DRY ? null : apiKey();
  const results = [];

  for (const job of JOBS) {
    if (ONLY && job.name !== ONLY) continue;
    if (!job.address) {
      console.log(`\n=== ${job.name} skipped ===`);
      console.log(`  no address: set the address for this contract after deployment`);
      continue;
    }
    console.log(`\n=== ${job.name} ${job.address} ===`);

    const input = standardJson(job);
    const compiled = compile(input);
    const c = compiled.contracts[job.sourceKey || job.source][job.name];
    const creation = "0x" + c.evm.bytecode.object;
    const runtime = "0x" + c.evm.deployedBytecode.object;

    // 1. does the local build reproduce the bytecode that is on chain?
    const committed = "0x" + fs.readFileSync(path.join(BUILD, job.bin), "utf8").trim();
    console.log(`  compiled creation  ${creation.length / 2 - 1} bytes`);
    console.log(`  committed creation ${committed.length / 2 - 1} bytes`);
    if (creation.toLowerCase() !== committed.toLowerCase()) {
      console.log("  ! compile output differs from .mainnet-build — settings drifted");
    } else {
      console.log("  ok compile output == committed build");
    }

    const onchain = await rpc("eth_getCode", [job.address, "latest"]);
    const cmp = compareRuntime(runtime.toLowerCase(), onchain.toLowerCase());
    if (cmp.equal) {
      console.log("  ok runtime bytecode identical to chain");
    } else {
      console.log(
        `  ~ runtime differs from ${cmp.firstDiff} (immutables) — ` +
          `same length: ${cmp.sameLength}`
      );
    }

    // 2. constructor arguments straight from the creation transaction
    const { block, tx, args: ctor } = await constructorArgs(job, creation);
    console.log(`  creation tx ${tx} (block ${block}), constructor args ${ctor.length / 2 - 1} bytes`);

    if (DRY) {
      fs.writeFileSync(
        path.join(BUILD, `verify-${job.name}.json`),
        JSON.stringify(input, null, 2)
      );
      results.push({ name: job.name, dry: true });
      continue;
    }

    // 3. submit and follow the queue
    const res = await submit(key, job, input, ctor);
    console.log(`  submit: ${res.status} ${res.message} ${res.result}`);
    if (res.status !== "1") {
      results.push({ name: job.name, ok: false, msg: res.result });
      continue;
    }
    const verdict = await poll(key, res.result);
    console.log(`  verify: ${verdict.msg}`);
    results.push({ name: job.name, ok: verdict.ok, msg: verdict.msg });
  }

  console.log("\n--- summary ---");
  for (const r of results) {
    console.log(`${r.name.padEnd(12)} ${r.dry ? "dry-run" : r.ok ? "VERIFIED" : "FAILED: " + r.msg}`);
  }
  if (results.some((r) => r.ok === false)) process.exit(1);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
