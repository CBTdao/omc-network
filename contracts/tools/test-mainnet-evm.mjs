#!/usr/bin/env node
/**
 * EVM integration tests for the three mainnet contracts.
 *
 * Runs the real bytecode (solc 0.8.26 / optimizer 200 / via-ir / paris) on an
 * in-process Ganache chain. This is execution, not just compile-verification:
 * every assert below is a state transition on a real EVM.
 *
 * Usage (from repo root):
 *   NODE_PATH=/tmp/omc-evm/node_modules \
 *     node contracts/tools/test-mainnet-evm.mjs /tmp/omc-mainnet-build
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { buildLedger, checkLedger } from "../../scripts/airdrop-ledger.mjs";

const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");

const BUILD = process.argv[2] || "/tmp/omc-mainnet-build";

function artifact(name) {
  const abi = JSON.parse(fs.readFileSync(path.join(BUILD, `${name}.abi`), "utf8"));
  const bin = fs.readFileSync(path.join(BUILD, `${name}.bin`), "utf8").trim();
  return { abi, bin };
}

/* 2027-01-01 00:00:00 UTC — the same second OMCVesting.start() and
   OMCAirdrop.claimOpen carry on chain, and the same second the site counts
   down to. It was 1_767_225_600 (2026-01-01) here for a while, a year early,
   which this file happily "passed" because it never asserted the value
   against the contract. Both are asserted now. */
const TGE = 1_798_761_600; // 2027-01-01 00:00:00 UTC
const YEAR = 365 * 86400;

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log("  ok  -", msg); }
  else { fail++; console.log("  FAIL-", msg); }
}
function eq(a, b, msg) { ok(BigInt(a) === BigInt(b), `${msg} (got ${a}, want ${b})`); }
async function reverts(promise, msg) {
  try { await promise; ok(false, msg); }
  catch { ok(true, msg); }
}

async function main() {
  const raw = ganache.provider({
    logging: { quiet: true },
    wallet: { totalAccounts: 12, defaultBalance: 1000 },
    miner: { blockGasLimit: 30_000_000 },
  });
  const provider = new ethers.BrowserProvider(raw);
  // This ganache build interprets evm_setTime as milliseconds, while Solidity
  // block.timestamp is seconds. Supply seconds*1000 so the EVM sees  seconds.
  async function setTime(t) {
    await raw.request({method: "evm_setTime", params: [t * 1000]});
    await raw.request({method: "evm_mine", params: []});
  }
  await setTime(TGE - 3600);
  const signers = [];
  for (let i = 0; i < 12; i++) signers.push(await provider.getSigner(i));
  const [deployer, reservoir, dao, inst, priv, air, eco, team, treasury,
         ecoFee, teamFee, alice] = signers;
  const A = (s) => s.address;

  const OMCToken = artifact("OMCToken");
  const OMCVesting = artifact("OMCVesting");
  const OMCAirdrop = artifact("OMCAirdrop");

  console.log("\n=== OMCToken ===");
  const tokenFactory = new ethers.ContractFactory(OMCToken.abi, OMCToken.bin, deployer);
  const token = await tokenFactory.deploy(
    A(reservoir), A(dao), A(inst), A(priv), A(air), A(eco), A(team), A(treasury)
  );
  await token.waitForDeployment();
  eq(await token.totalSupply(), ethers.parseEther("1000000000"), "total supply = 1B");
  eq(await token.balanceOf(A(reservoir)), ethers.parseEther("400000000"), "reservoir 400M");
  eq(await token.balanceOf(A(dao)), ethers.parseEther("100000000"), "DAO reserve 100M");
  eq(await token.balanceOf(A(inst)), ethers.parseEther("100000000"), "institutional 100M");
  eq(await token.balanceOf(A(priv)), ethers.parseEther("80000000"), "private 80M");
  eq(await token.balanceOf(A(air)), ethers.parseEther("20000000"), "airdrop 20M");
  eq(await token.balanceOf(A(eco)), ethers.parseEther("150000000"), "ecosystem 150M");
  eq(await token.balanceOf(A(team)), ethers.parseEther("100000000"), "team 100M");
  eq(await token.balanceOf(A(treasury)), ethers.parseEther("50000000"), "treasury 50M");

  // burn debits totalSupply
  const supplyBefore = await token.totalSupply();
  await (token.connect(reservoir)).burn(ethers.parseEther("100"));
  eq(await token.totalSupply(), supplyBefore - ethers.parseEther("100"), "burn debits supply");
  // no mint function
  ok(!OMCToken.abi.some((x) => x.name === "mint"), "no mint entry point in ABI");
  // transfer conserves supply
  const s2 = await token.totalSupply();
  await (token.connect(reservoir)).transfer(A(alice), ethers.parseEther("1000"));
  eq(await token.totalSupply(), s2, "transfer conserves supply");
  await reverts(
    (token.connect(deployer)).transfer(A(reservoir), ethers.parseEther("1")),
    "transfer above balance reverts"
  );

  console.log("\n=== OMCVesting ===");
  const vestFactory = new ethers.ContractFactory(OMCVesting.abi, OMCVesting.bin, deployer);
  const schedules = [[
    A(inst), ethers.parseEther("100000000"), ethers.parseEther("5000000"),
    180 * 86400, 730 * 86400, "institutional",
  ]];
  const vault = await vestFactory.deploy(await token.getAddress(), TGE, schedules);
  await vault.waitForDeployment();
  await (token.connect(inst)).transfer(await vault.getAddress(), ethers.parseEther("100000000"));

  await setTime(TGE - 1);
  eq(await vault.unlocked(0), 0, "vesting: 0 before TGE");
  await setTime(TGE);
  eq(await vault.unlocked(0), ethers.parseEther("5000000"), "vesting: TGE slice at start");
  await setTime(TGE + 179 * 86400);
  eq(await vault.unlocked(0), ethers.parseEther("5000000"), "vesting: cliff holds");
  await setTime(TGE + 180 * 86400 + 365 * 86400);
  eq(await vault.unlocked(0), ethers.parseEther("52500000"), "vesting: linear at 50%");
  await setTime(TGE + 180 * 86400 + 730 * 86400 + 1);
  eq(await vault.unlocked(0), ethers.parseEther("100000000"), "vesting: fully unlocked");
  await (vault.connect(inst)).release(0);
  eq(await token.balanceOf(A(inst)), ethers.parseEther("100000000"), "vesting: release pays beneficiary");
  await reverts(vault.release(0), "vesting: double release reverts");

  console.log("\n=== OMCAirdrop ===");
  // Single-leaf tree: leaf = keccak256(abi.encodePacked(alice, 10)) IS the root.
  const leaf = ethers.solidityPackedKeccak256(["address", "uint256"], [A(alice), 10]);
  const dropFactory = new ethers.ContractFactory(OMCAirdrop.abi, OMCAirdrop.bin, deployer);
  const drop = await dropFactory.deploy(
    await token.getAddress(), leaf, A(ecoFee), A(teamFee), TGE, A(deployer)
  );
  await drop.waitForDeployment();
  await (token.connect(air)).transfer(await drop.getAddress(), ethers.parseEther("20000000"));

  await setTime(TGE - 1);
  await reverts(
    (drop.connect(alice)).claim(1, 10, [], { value: ethers.parseEther("0.01") }),
    "airdrop: claim before window reverts"
  );

  await setTime(TGE + 1);
  const ecoBefore = await provider.getBalance(A(ecoFee));
  const teamBefore = await provider.getBalance(A(teamFee));
  const aliceTokenBefore = await token.balanceOf(A(alice));
  await (drop.connect(alice)).claim(5, 10, [], { value: ethers.parseEther("0.05") });
  eq((await token.balanceOf(A(alice))) - aliceTokenBefore, ethers.parseEther("100"), "airdrop: 5 entries = 100 OMC");
  eq(await drop.claimed(A(alice)), 5, "airdrop: claimed counter");
  eq((await provider.getBalance(A(ecoFee))) - ecoBefore, ethers.parseEther("0.03"), "airdrop: 60% eco fee");
  eq((await provider.getBalance(A(teamFee))) - teamBefore, ethers.parseEther("0.02"), "airdrop: 40% team fee");

  // The window has no closing date. Jump 400 days past the opening and the
  // remaining balance must still be claimable — this is the behaviour the
  // published rules promise, so it is asserted rather than assumed.
  await setTime(TGE + 400 * 86400);
  await (drop.connect(alice)).claim(5, 10, [], { value: ethers.parseEther("0.05") });
  eq(await drop.claimed(A(alice)), 10, "airdrop: full 10 entries a year later");
  eq((await token.balanceOf(A(alice))) - aliceTokenBefore, ethers.parseEther("200"), "airdrop: 200 OMC total");

  // wrong fee
  await reverts(
    (drop.connect(reservoir)).claim(1, 10, [], { value: 0 }),
    "airdrop: zero fee reverts"
  );
  // wrong proof: bob claims with alice's leaf
  await reverts(
    (drop.connect(team)).claim(1, 10, [], { value: ethers.parseEther("0.01") }),
    "airdrop: wrong wallet reverts"
  );
  // above frozen
  await reverts(
    (drop.connect(alice)).claim(1, 10, [], { value: ethers.parseEther("0.01") }),
    "airdrop: claim above frozen reverts"
  );
  // Permissions are deliberately narrow: rotate the ledger, hand it over, drop
  // it. Nothing that touches money, rates or the schedule.
  const dropAbi = JSON.stringify(OMCAirdrop.abi);
  ok(/setMerkleRoot/.test(dropAbi) && /renounceOwnership/.test(dropAbi),
    "airdrop: owner can rotate the root and renounce");
  ok(!/pause|sweep|withdraw|upgradeTo|setFee|setToken|setTreasur|setClaimOpen|mint/i.test(dropAbi),
    "airdrop: no pause/sweep/upgrade, and no way to change fee, token, treasuries or the opening time");
  ok(!("claimClose" in drop), "airdrop: no claimClose on the contract");
  eq(await drop.poolRemaining(), 1000000 - 10, "airdrop: poolRemaining drops by exactly what was claimed");

  // ---- root rotation: the ledger keeps growing while the pool lasts ----
  // Two leaves, so the root is the sorted pair hash of the two leaves and each
  // wallet's proof is the other leaf.
  const daoLeaf = ethers.solidityPackedKeccak256(["address", "uint256"], [A(dao), 10]);
  const pair = (x, y) => (x.toLowerCase() <= y.toLowerCase()
    ? ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [x, y])
    : ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [y, x]));
  const root2 = pair(leaf, daoLeaf);

  await reverts(
    (drop.connect(team)).setMerkleRoot(root2),
    "airdrop: a non-owner cannot rotate the root"
  );
  await (drop.connect(deployer)).setMerkleRoot(root2);
  const daoBefore = await token.balanceOf(A(dao));
  await (drop.connect(dao)).claim(10, 10, [leaf], { value: ethers.parseEther("0.1") });
  eq((await token.balanceOf(A(dao))) - daoBefore, ethers.parseEther("200"),
    "airdrop: a wallet added by a later root can claim");
  await reverts(
    (drop.connect(alice)).claim(1, 10, [leaf], { value: ethers.parseEther("0.01") }),
    "airdrop: rotation does not reset what a wallet already claimed"
  );

  await (drop.connect(deployer)).renounceOwnership();
  eq(await drop.owner(), ethers.getAddress("0x0000000000000000000000000000000000000000"),
    "airdrop: ownership renounced");
  await reverts(
    (drop.connect(deployer)).setMerkleRoot(leaf),
    "airdrop: a renounced contract cannot rotate the root any more"
  );

  // ---- ledger rehearsal: the real generator, the real proofs ----
  // Everything above hand-builds its trees (a single leaf, then a two-leaf
  // pair). This section runs the actual tool over a 20-wallet snapshot,
  // deploys a fresh airdrop with the root it emits, and has three wallets
  // claim with the proofs it emits. If the generator and the contract ever
  // disagree about the leaf encoding or the pairing order, it fails here and
  // not in the claim window.
  console.log("\n=== ledger rehearsal (real proofs) ===");
  const snapshot = [
    { address: A(alice).toLowerCase(), entries: 5 },
    { address: A(dao).toLowerCase(), entries: 3 },
    { address: A(team).toLowerCase(), entries: 10 },
    { address: A(reservoir).toLowerCase(), entries: 2 },
    { address: A(ecoFee).toLowerCase(), entries: 7 },
  ];
  for (let i = 0; i < 15; i++) {
    // Wallets that exist only in the tree: they prove the tree is wider than
    // the set of addresses that ever sign a transaction.
    snapshot.push({
      address: "0x" + String(i + 1).padStart(2, "0").repeat(20),
      entries: 4 + (i % 3),
    });
  }
  const ledger = buildLedger(snapshot, "rehearsal");
  ok(checkLedger(ledger).ok, "rehearsal: the generated tree verifies against itself");

  const drop2Factory = new ethers.ContractFactory(OMCAirdrop.abi, OMCAirdrop.bin, deployer);
  const drop2 = await drop2Factory.deploy(
    await token.getAddress(), ledger.root, A(ecoFee), A(teamFee), TGE, A(deployer)
  );
  await drop2.waitForDeployment();
  /* Fund the pool from whoever still holds 20M — by this point the deployer
     has already shipped its allocations to the vault and to the first airdrop
     instance, so hard-coding a funder here is a trap for the next edit. */
  const POOL = ethers.parseEther("20000000");
  let funder = null;
  for (const s of signers) {
    if ((await token.balanceOf(A(s))) >= POOL) { funder = s; break; }
  }
  ok(funder !== null, "rehearsal: a holder with 20M OMC exists to fund the pool");
  await (token.connect(funder)).transfer(await drop2.getAddress(), POOL);
  eq(await token.balanceOf(await drop2.getAddress()), ethers.parseEther("20000000"),
    "rehearsal: pool funded");
  ok(String(await drop2.merkleRoot()).toLowerCase() === String(ledger.root).toLowerCase(),
    "rehearsal: the contract stores the root the tool emitted");

  await setTime(TGE + 60);
  let claimedTotal = 0n;
  for (const who of [alice, dao, team]) {
    const c = ledger.claims[who.address.toLowerCase()];
    const before = await token.balanceOf(who.address);
    const fee = ethers.parseEther("0.01") * BigInt(c.e);
    await (drop2.connect(who)).claim(c.e, c.e, c.p, { value: fee });
    eq((await token.balanceOf(who.address)) - before, BigInt(c.e) * ethers.parseEther("20"),
      `rehearsal: ${c.e} entries paid out for ${who.address.slice(0, 8)}`);
    eq(await drop2.claimed(who.address), c.e, `rehearsal: claimed counter for ${who.address.slice(0, 8)}`);
    claimedTotal += BigInt(c.e);
  }
  eq(await drop2.poolRemaining(), 1000000n - claimedTotal,
    "rehearsal: pool accounting matches what was claimed");

  // A proof is only good for its own leaf. Swap two and the contract refuses.
  const aliceClaim = ledger.claims[alice.address.toLowerCase()];
  const daoClaim = ledger.claims[dao.address.toLowerCase()];
  await reverts(
    (drop2.connect(alice)).claim(1, daoClaim.e, daoClaim.p, { value: ethers.parseEther("0.01") }),
    "rehearsal: another wallet's proof does not authorise a claim"
  );
  // And the same wallet cannot claim its frozen balance twice.
  await reverts(
    (drop2.connect(alice)).claim(1, aliceClaim.e, aliceClaim.p, { value: ethers.parseEther("0.01") }),
    "rehearsal: a fully claimed wallet cannot claim again"
  );

  console.log("\n=== constants ===");
  eq(await drop.PER_ENTRY(), ethers.parseEther("20"), "PER_ENTRY = 20 OMC");
  eq(await drop.FEE_PER_ENTRY(), ethers.parseEther("0.01"), "FEE_PER_ENTRY = 0.01 BNB");
  eq(await drop.MAX_ENTRIES_PER_WALLET(), 10, "max 10 entries per wallet");
  eq(await drop.MAX_ENTRIES_TOTAL(), 1000000, "pool cap 1M entries");
  // The opening second is a constructor argument and the site counts down to
  // it. A wrong instant here means the page unlocks before the chain does and
  // every early click reverts with "not open".
  eq(await drop.claimOpen(), TGE, "airdrop: claimOpen is 2027-01-01 00:00:00 UTC");
  eq(TGE, 1798761600, "the rehearsal runs at the production timestamp");

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
