#!/usr/bin/env node
/**
 * MAINNET ledger rotation — replace the allocation tree the claim contract
 * carries.
 *
 *   node contracts/tools/rotate-airdrop-root.cjs --dry-run
 *   node contracts/tools/rotate-airdrop-root.cjs --execute
 *
 * Why this is a script and not a line of manual work
 * --------------------------------------------------
 * The contract's root is set in its constructor, and the owner can replace it
 * with `setMerkleRoot`. That single call is what lets a wallet that registers
 * after the first publication still claim — but it is also the one operation
 * that can break every claim at once, because the tree on chain and the tree
 * the site serves proofs from are two files that have to agree.
 *
 * So the rotation is one command that:
 *
 *   1. reads the root that is on chain right now;
 *   2. reads the root that was published to the site, and refuses to proceed
 *      if the site has not been rebuilt with the new tree — a rotation without
 *      the matching publish is a claim page that reverts for everybody;
 *   3. refuses a rotation to the root that is already live (it would revert);
 *   4. calls `setMerkleRoot` and reads the root back.
 *
 * The ledger itself is not touched here. Freezing it, exporting the snapshot
 * and building the tree are separate, deliberate steps (docs §8.3); this
 * script only commits the result on chain.
 *
 * Required env:
 *   OMC_AIRDROP_ADDRESS       the deployed claim contract
 *   OMC_AIRDROP_OWNER_KEY     key of the address that owns the contract
 *                              (defaults to ~/.omc-keys/treasury-b.key)
 *   OMC_EXPECT_CHAIN_ID       the chain the RPC has to be on (default 56)
 *
 * Options:
 *   --root <0x…>   the new root; defaults to the root the site publishes
 *   --site-root <0x…>  the root the site is assumed to publish — for tests
 *                      against a local chain; production reads the published
 *                      module and needs no flag
 *   --dry-run      check everything, send nothing
 *   --execute      send the transaction
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const { ethers } = require(path.join(ROOT, "db", "node_modules", "ethers"));

/* The four calls a rotation needs. poolRemaining() is here for the report:
   a rotation does not touch the pool, and saying so next to the numbers is
   the point. */
const ABI = [
  "function merkleRoot() view returns (bytes32)",
  "function owner() view returns (address)",
  "function setMerkleRoot(bytes32) external",
  "function poolRemaining() view returns (uint256)",
];
const AIRDROP_JSON = path.join(ROOT, "website", "airdrop.json");
const LEDGER_MODULE = path.join(ROOT, "website", "api", "_lib", "ledger.generated.js");
const DEFAULT_RPC = "https://bsc-dataseed.binance.org";

const DRY = process.argv.includes("--dry-run");
const EXECUTE = process.argv.includes("--execute");
const RPC = process.env.OMC_MAINNET_RPC || DEFAULT_RPC;

function fail(msg) {
  console.error("ABORT:", msg);
  process.exit(1);
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1];
}

function ownerKey() {
  const env = process.env.OMC_AIRDROP_OWNER_KEY;
  if (env) return env.trim();
  const f = path.join(os.homedir(), ".omc-keys", "treasury-b.key");
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").trim();
  fail("missing OMC_AIRDROP_OWNER_KEY (and no ~/.omc-keys/treasury-b.key)");
}

function publishedRoot() {
  /* The module the proof API reads. This is the tree a wallet's proof is
     built against, so it is the tree that has to match the chain. */
  const override = arg("--site-root");
  if (override) return String(override).toLowerCase();
  delete require.cache[require.resolve(LEDGER_MODULE)];
  const led = require(LEDGER_MODULE);
  return led && led.root ? String(led.root).toLowerCase() : null;
}

async function main() {
  if (!DRY && !EXECUTE) fail("pass --dry-run or --execute");

  const feed = JSON.parse(fs.readFileSync(AIRDROP_JSON, "utf8"));
  const address = process.env.OMC_AIRDROP_ADDRESS || feed.airdrop.claimContract;
  if (!address) fail("no airdrop contract address (set OMC_AIRDROP_ADDRESS)");

  const provider = new ethers.JsonRpcProvider(RPC);
  /* The chain is read, not assumed: a rotation on the wrong network would
     either revert or, worse, land on a contract that looks the same. */
  const expected = Number(process.env.OMC_EXPECT_CHAIN_ID || 56);
  const actual = Number((await provider.getNetwork()).chainId);
  if (actual !== expected) fail(`the RPC is on chain ${actual}, expected ${expected}`);
  const wallet = new ethers.Wallet(ownerKey(), provider);

  const drop = new ethers.Contract(address, ABI, wallet);
  const siteRoot = publishedRoot();
  const explicit = arg("--root");
  const target = (explicit || siteRoot || "").toLowerCase();

  const plan = await planRotation({
    provider,
    address,
    signer: wallet,
    targetRoot: target,
    siteRoot,
    log: (m) => console.log(m),
  });

  if (DRY) {
    console.log("\nDRY RUN — no transaction sent.");
    return;
  }

  const tx = await drop.setMerkleRoot(plan.target);
  const receipt = await tx.wait();
  console.log("  tx            ", receipt.hash);
  console.log("  block         ", receipt.blockNumber);
  console.log("  gas used      ", receipt.gasUsed.toString());

  const after = (await drop.merkleRoot()).toLowerCase();
  console.log("  root now      ", after);
  if (after !== plan.target) fail("the root did not change");

  console.log(
    "\nROOT ROTATED. The site already serves the proofs for this tree — " +
      "commit the published module and announce the new root."
  );
}

/**
 * Everything that has to be true before a rotation is allowed to happen,
 * checked in one place so the tool and its test cannot drift apart.
 *
 * Throws with a message that says what to do about it. Returns the plan it
 * verified, so the caller can act on it without repeating the checks.
 */
async function planRotation({ provider, address, signer, targetRoot, siteRoot, log = () => {} }) {
  const drop = new ethers.Contract(address, ABI, signer);

  const onchain = (await drop.merkleRoot()).toLowerCase();
  const owner = await drop.owner();
  log("=== ledger rotation ===");
  log("  contract      " + address);
  log("  on-chain root " + onchain);
  log("  owner         " + owner);
  log("  signer        " + signer.address);
  log("  pool remaining" + (await drop.poolRemaining()).toString());

  if (signer.address.toLowerCase() !== owner.toLowerCase()) {
    throw new Error(
      `the signer does not own the contract (owner is ${owner}) — ` +
        `setMerkleRoot would revert`
    );
  }

  log("  site root     " + (siteRoot || "(the site publishes no tree)"));

  const target = String(targetRoot || "").toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(target)) throw new Error("no target root to rotate to");
  if (!siteRoot) throw new Error("the site publishes no tree — build and publish it first");
  if (siteRoot !== target) {
    throw new Error(
      `the site publishes ${siteRoot} but the rotation target is ${target} — ` +
        `publish the tree first, then rotate`
    );
  }
  if (target === onchain) throw new Error("the contract already carries this root");

  log("\n  the chain and the site will both carry " + target);
  return { drop, target, onchain, owner };
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error && e.message ? e.message : e);
    process.exit(1);
  });
}

module.exports = { planRotation, ABI };
