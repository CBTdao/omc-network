#!/usr/bin/env node
/**
 * EVM verification for OMCAirdrop — deploys the real mainnet bytecode on an
 * in-process chain and exercises the claim path end to end.
 *
 * The point is not "it compiles". The point is that the exact bytes about to go
 * on chain 56 behave correctly: the constructor rejects a zero root, the pool
 * drains in claim order, the fee splits 60/40, and a wallet cannot claim more
 * than its frozen allocation.
 *
 * Usage:
 *   NODE_PATH=db/node_modules node contracts/tools/test-airdrop-evm.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = path.join(ROOT, ".mainnet-build");

const TGE = 1_798_761_600; // 2027-01-01 00:00:00 UTC — the constructor's claimOpen

function artifact(name) {
  return {
    abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${name}.abi`), "utf8")),
    bin: fs.readFileSync(path.join(BUILD, `${name}.bin`), "utf8").trim(),
  };
}

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log("  ok  -", msg); }
  else { fail++; console.log("  FAIL-", msg); }
}
function eq(a, b, msg) { ok(BigInt(a) === BigInt(b), `${msg} (got ${a}, want ${b})`); }
/* A reverting write is not always an exception.
   ethers v6 resolves a write call as soon as the node accepts the
   transaction, so a call that reverts on chain still resolves — the failure
   lives in the receipt (status 0) or in the estimateGas that ran first.
   A helper that only catches exceptions therefore reports "no revert" for a
   transaction that did revert, and every guard built on it is a false pass.
   So the receipt is checked too. */
async function reverts(promise, msg) {
  let res;
  try {
    res = await promise;
  } catch (e) {
    ok(true, msg);
    return;
  }
  if (res && typeof res.wait === "function") {
    let receipt;
    try {
      receipt = await res.wait();
    } catch (e) {
      ok(true, msg);
      return;
    }
    if (receipt && receipt.status === 0) {
      ok(true, msg);
      return;
    }
  }
  ok(false, msg);
}

/* A minimal ERC-20 for the pool: the airdrop only needs transfer(). */
const TOKEN_ABI = [
  "function transfer(address to, uint256 value) external returns (bool)",
  "function balanceOf(address who) external view returns (uint256)",
  "function mint(address to, uint256 value) external",
  "function approve(address spender, uint256 value) external returns (bool)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function transferFrom(address from, address to, uint256 value) external returns (bool)",
];
/* The pool pays out in OMC. A real ERC-20 is compiled here with the same solc
   as the contract under test, rather than hand-written bytecode — a typo in
   hand-written hex would fail as "invalid BytesLike" and teach nothing about
   the airdrop. */
const TOKEN_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract MockOMC {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    function mint(address to, uint256 v) external { balanceOf[to] += v; totalSupply += v; }
    function transfer(address to, uint256 v) external returns (bool) {
        require(balanceOf[msg.sender] >= v, "bal");
        balanceOf[msg.sender] -= v; balanceOf[to] += v; return true;
    }
    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v; return true;
    }
    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        require(balanceOf[f] >= v, "bal");
        require(allowance[f][msg.sender] >= v, "allow");
        allowance[f][msg.sender] -= v; balanceOf[f] -= v; balanceOf[t] += v; return true;
    }
}`;

function compileToken() {
  /* solc lives in db/node_modules. createRequire resolves relative to this
     file, so the path is spelled out rather than left to NODE_PATH. */
  let solc;
  for (const base of [process.env.NODE_PATH, path.join(ROOT, "..", "db", "node_modules")]) {
    if (!base) continue;
    try { solc = require(path.join(base, "solc")); break; } catch (_) {}
  }
  if (!solc) throw new Error("solc not found — run `npm install solc` in db/");
  const input = {
    language: "Solidity",
    sources: { "MockOMC.sol": { content: TOKEN_SOURCE } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors || []).filter((e) => e.severity === "error");
  if (errors.length) {
    for (const e of errors) console.error(e.formattedMessage);
    throw new Error("mock token failed to compile");
  }
  const c = out.contracts["MockOMC.sol"].MockOMC;
  return { abi: c.abi, bin: c.evm.bytecode.object };
}

/* The ledger module is the production code that builds every tree the site
   publishes, so the tree under test is built by it rather than by a second
   implementation here. A hand-rolled proof that disagrees with the real one
   would test the wrong thing — and it would look like a contract bug. */
const { buildLedger, checkLedger } = await import("../../scripts/airdrop-ledger.mjs");

async function main() {
  const provider = new ethers.BrowserProvider(
    ganache.provider({ logging: { quiet: true } })
  );

  const [deployer, alice, bob, eco, team, owner] = await Promise.all([
    provider.getSigner(0), provider.getSigner(1), provider.getSigner(2),
    provider.getSigner(3), provider.getSigner(4), provider.getSigner(5),
  ]);
  const deployerAddr = await deployer.getAddress();
  const aliceAddr = await alice.getAddress();
  const bobAddr = await bob.getAddress();
  const ecoAddr = await eco.getAddress();
  const teamAddr = await team.getAddress();
  const ownerAddr = await owner.getAddress();

  console.log("== OMCAirdrop on an in-process chain ==");

  /* --- the token the pool pays out in --- */
  const tokenArt = compileToken();
  const token = new ethers.ContractFactory(tokenArt.abi, tokenArt.bin, deployer);
  const tok = await token.deploy();
  await tok.waitForDeployment();
  const tokAddr = await tok.getAddress();
  await (await tok.mint(deployerAddr, 20_000_000n * 10n ** 18n)).wait();

  /* --- the ledger --- */
  const allocs = [
    { address: aliceAddr, entries: 3 },
    { address: bobAddr, entries: 2 },
    { address: ownerAddr, entries: 1 },
  ];
  const ledger = buildLedger(allocs, "evm-test");
  const root = ledger.root;
  const claimOf = (addr) => ledger.claims[addr.toLowerCase()];

  const art = artifact("OMCAirdrop");
  const factory = new ethers.ContractFactory(art.abi, art.bin, deployer);

  console.log("\n-- constructor guards --");
  await reverts(
    factory.deploy(tokAddr, ethers.ZeroHash, ecoAddr, teamAddr, TGE, ownerAddr),
    "a zero Merkle root is rejected"
  );
  await reverts(
    factory.deploy(ethers.ZeroAddress, root, ecoAddr, teamAddr, TGE, ownerAddr),
    "a zero token address is rejected"
  );
  /* The contract does not forbid two identical fee receivers — the deploy
     script does, because a 60/40 split into one address is meaningless. That
     check belongs to the driver, so it is asserted there, not here. */
  await reverts(
    factory.deploy(tokAddr, root, ethers.ZeroAddress, teamAddr, TGE, ownerAddr),
    "a zero ecosystem treasury is rejected"
  );

  console.log("\n-- deploy --");
  const drop = await factory.deploy(tokAddr, root, ecoAddr, teamAddr, TGE, ownerAddr);
  await drop.waitForDeployment();
  const dropAddr = await drop.getAddress();
  console.log("  deployed at", dropAddr);

  eq(await drop.token(), tokAddr, "token() is the pool token");
  eq(await drop.merkleRoot(), root, "merkleRoot() is the tree root");
  eq(await drop.claimOpen(), TGE, "claimOpen() is the TGE second");
  eq(await drop.owner(), ownerAddr, "owner() is the multisig");
  eq(await drop.poolRemaining(), 1_000_000n, "pool starts with 1,000,000 slots");
  eq(await drop.PER_ENTRY(), 20n * 10n ** 18n, "PER_ENTRY is 20 OMC");
  eq(await drop.FEE_PER_ENTRY(), ethers.parseEther("0.01"), "fee is 0.01 BNB per entry");

  /* --- fund the pool --- */
  await (await tok.transfer(dropAddr, 20_000_000n * 10n ** 18n)).wait();
  eq(
    await tok.balanceOf(dropAddr),
    20_000_000n * 10n ** 18n,
    "the contract holds the 20M pool"
  );

  /* --- claims before the window opens --- */
  console.log("\n-- the window is closed before the TGE --");
  const aliceClaim = claimOf(aliceAddr);
  const aliceEntries = aliceClaim.e;
  await reverts(
    drop.connect(alice).claim(aliceEntries, aliceEntries, aliceClaim.p, {
      value: ethers.parseEther("0.03"),
    }),
    "a claim before claimOpen is rejected"
  );

  /* --- open the window --- */
  /* ganache refuses to jump the clock a year in one call: evm_increaseTime
     silently caps a single delta (a year-long delta lands ~11 days ahead), and
     evm_setTime treats its argument as a small relative offset. Neither fails
     loudly, so the naive version of this looks like a contract bug — the claim
     reports "OMCA: not open" on a contract that is fine.
     Stepping a day at a time does move it, though not on every call, so the
     clock is walked forward in a loop that stops as soon as it is past the TGE.
     The assertion below proves it actually arrived. */
  const DAY = 86400;
  for (let i = 0; i < 60; i++) {
    const ts = (await provider.getBlock("latest")).timestamp;
    if (ts >= TGE) break;
    await provider.send("evm_increaseTime", [DAY]);
    await provider.send("evm_mine", []);
  }
  const ts = (await provider.getBlock("latest")).timestamp;
  ok(ts >= TGE, `the chain is past the TGE (block timestamp ${ts} >= ${TGE})`);

  console.log("\n-- claims --");
  const ecoBefore = await provider.getBalance(ecoAddr);
  const teamBefore = await provider.getBalance(teamAddr);

  await (
    await drop.connect(alice).claim(aliceEntries, aliceEntries, aliceClaim.p, {
      value: ethers.parseEther("0.03"),
    })
  ).wait();

  eq(
    await tok.balanceOf(aliceAddr),
    3n * 20n * 10n ** 18n,
    "the wallet received 3 x 20 OMC"
  );
  eq(await drop.claimed(aliceAddr), 3n, "claimed() records the entries");
  eq(await drop.totalEntriesClaimed(), 3n, "totalEntriesClaimed() moved");
  eq(await drop.poolRemaining(), 999_997n, "the pool dropped by 3 slots");

  const ecoGain = (await provider.getBalance(ecoAddr)) - ecoBefore;
  const teamGain = (await provider.getBalance(teamAddr)) - teamBefore;
  eq(ecoGain, ethers.parseEther("0.018"), "60% of the fee went to the ecosystem address");
  eq(teamGain, ethers.parseEther("0.012"), "40% of the fee went to the team address");

  console.log("\n-- the guards --");
  const bobClaim = claimOf(bobAddr);
  const bobEntries = bobClaim.e;
  await reverts(
    drop.connect(bob).claim(3, bobEntries, bobClaim.p, { value: ethers.parseEther("0.03") }),
    "a wallet cannot claim more than its frozen allocation"
  );
  await reverts(
    drop.connect(bob).claim(1, bobEntries, bobClaim.p, { value: ethers.parseEther("0.001") }),
    "a wrong fee is rejected"
  );
  await reverts(
    drop.connect(bob).claim(1, bobEntries, [], { value: ethers.parseEther("0.01") }),
    "a bad proof is rejected"
  );
  await reverts(
    drop.connect(deployer).claim(1, 1, [], { value: ethers.parseEther("0.01") }),
    "a wallet outside the tree is rejected"
  );

  console.log("\n-- owner powers --");
  const newRoot = buildLedger([{ address: ownerAddr, entries: 1 }], "evm-test-2").root;
  await reverts(
    drop.connect(alice).setMerkleRoot(newRoot),
    "a non-owner cannot rotate the root"
  );
  await (await drop.connect(owner).setMerkleRoot(newRoot)).wait();
  eq(await drop.merkleRoot(), newRoot, "the owner rotated the root");
  await reverts(
    drop.connect(owner).setMerkleRoot(newRoot),
    "rotating to the root that is already live is rejected"
  );

  console.log("\n-- no way out for the pool --");
  const dropFunctions = art.abi.filter((f) => f.type === "function").map((f) => f.name).sort();
  const dangerous = dropFunctions.filter((n) =>
    /withdraw|rescue|sweep|drain|burn|mint|transferToken|emergency/i.test(n)
  );
  ok(dangerous.length === 0, `the contract exposes no way to move tokens out (found: ${dangerous.join(", ") || "none"})`);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
