#!/usr/bin/env node
/**
 * EVM integration tests for OMCReferral (OMB).
 *
 * Runs the real compiled bytecode on an in-process Ganache chain. Every
 * assertion is an actual state transition — signature checks, the airdrop
 * claimed() gate, the per-invitee dedupe and the fixed supply are all
 * exercised on chain, not inferred from source text.
 *
 * Usage:
 *   NODE_PATH=/tmp/omc-evm/node_modules node contracts/tools/test-referral-evm.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");

const BUILD = path.resolve("contracts/.mainnet-build");
const artifact = (name) => ({
  abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${name}.abi`), "utf8")),
  bin: fs.readFileSync(path.join(BUILD, `${name}.bin`), "utf8").trim(),
});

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
    wallet: { totalAccounts: 10, defaultBalance: 1000 },
    miner: { blockGasLimit: 30_000_000 },
  });
  const provider = new ethers.BrowserProvider(raw);
  const signers = [];
  for (let i = 0; i < 10; i++) signers.push(await provider.getSigner(i));
  const [deployer, alice, bob, carol, dave, outsider, receiver] = signers;
  const chainId = BigInt((await provider.getNetwork()).chainId);

  const signerWallet = ethers.Wallet.createRandom();
  const wrongWallet = ethers.Wallet.createRandom();

  const REF = artifact("OMCReferral");
  const MOCK = artifact("MockClaimed");

  const mockFactory = new ethers.ContractFactory(MOCK.abi, MOCK.bin, deployer);
  const mock = await mockFactory.deploy();
  await mock.waitForDeployment();

  const refFactory = new ethers.ContractFactory(REF.abi, REF.bin, deployer);
  const ref = await refFactory.deploy(await deployer.getAddress(), signerWallet.address, ethers.ZeroAddress);
  await ref.waitForDeployment();
  const addr = await ref.getAddress();

  // Attestation helpers — mirrors the signer service exactly.
  const sigFor = async (inviter, invitee, wallet = signerWallet) => {
    const structHash = ethers.solidityPackedKeccak256(
      ["uint256", "address", "address", "address"],
      [chainId, addr, inviter, invitee]
    );
    return wallet.signMessage(ethers.getBytes(structHash));
  };

  console.log("\n=== 1. fixed supply / ERC-20 surface ===");
  eq(await ref.MAX_SUPPLY(), 100_000, "MAX_SUPPLY = 100,000");
  eq(await ref.totalSupply(), 100_000, "totalSupply starts at 100,000");
  eq(await ref.decimals(), 0, "decimals = 0");
  eq(await ref.balanceOf(addr), 100_000, "full supply held by contract");
  ok((await ref.name()) === "OMC Bonus" && (await ref.symbol()) === "OMB", "name/symbol = OMC Bonus / OMB");

  console.log("\n=== 2. two independent conditions ===");
  const aliceAddr = await alice.getAddress();
  const bobAddr = await bob.getAddress();
  const carolAddr = await carol.getAddress();
  const daveAddr = await dave.getAddress();

  await reverts(ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr)), "airdrop unset -> reward reverts");

  await ref.connect(deployer).setAirdrop(await mock.getAddress());
  ok((await ref.airdrop()) === (await mock.getAddress()), "owner set airdrop address");

  await reverts(ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr)), "invitee has not claimed -> reverts");

  await mock.setClaimed(bobAddr, 20);
  eq(await mock.claimed(bobAddr), 20, "airdrop now reports claimed[bob] = 20");

  await reverts(ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr, wrongWallet)), "wrong signer -> reverts");

  const badSig = await sigFor(carolAddr, bobAddr); // signature binds inviter too
  await reverts(ref.reward(aliceAddr, bobAddr, badSig), "signature for another inviter -> reverts");

  console.log("\n=== 3. successful referral + dedupe ===");
  await (await ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr))).wait();
  eq(await ref.balanceOf(aliceAddr), 1, "inviter alice receives exactly 1 OMB");
  eq(await ref.distributed(), 1, "distributed counter = 1");
  ok(await ref.settled(bobAddr), "settled[bob] = true");

  const again = await ref.reward.staticCall(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr));
  ok(again === false, "second claim for same invitee returns false (idempotent)");
  await (await ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr))).wait();
  eq(await ref.balanceOf(aliceAddr), 1, "repeat call pays nothing extra");
  eq(await ref.distributed(), 1, "distributed stays at 1");

  // The same invitee claiming five more days still earns nothing.
  await mock.setClaimed(bobAddr, 100);
  await (await ref.reward(aliceAddr, bobAddr, await sigFor(aliceAddr, bobAddr))).wait();
  eq(await ref.balanceOf(aliceAddr), 1, "invitee claiming 5 more days -> still 1 OMB");

  console.log("\n=== 4. self-invite / zero address / batch ===");
  const outsiderAddr = await outsider.getAddress();
  await mock.setClaimed(carolAddr, 20);
  await reverts(ref.reward(carolAddr, carolAddr, await sigFor(carolAddr, carolAddr)), "self invite -> reverts");
  await reverts(ref.reward(ethers.ZeroAddress, carolAddr, await sigFor(ethers.ZeroAddress, carolAddr)), "zero inviter -> reverts");

  await mock.setClaimed(daveAddr, 20);
  await mock.setClaimed(outsiderAddr, 20);
  const batch = await ref.rewardBatch(
    [carolAddr, daveAddr],
    [daveAddr, outsiderAddr],
    [await sigFor(carolAddr, daveAddr), await sigFor(daveAddr, outsiderAddr)]
  );
  await batch.wait();
  eq(await ref.balanceOf(carolAddr), 1, "batch: carol receives 1");
  eq(await ref.balanceOf(daveAddr), 1, "batch: dave receives 1");
  eq(await ref.distributed(), 3, "batch: distributed = 3");

  console.log("\n=== 5. free transferability ===");
  const receiverAddr = await receiver.getAddress();
  await (await ref.connect(alice).transfer(receiverAddr, 1)).wait();
  eq(await ref.balanceOf(receiverAddr), 1, "OMB is freely transferable");
  eq(await ref.balanceOf(aliceAddr), 0, "sender balance debited");
  eq(await ref.totalSupply(), 100_000, "supply unchanged by transfers");

  console.log("\n=== 6. ownership / operational rotation ===");
  await reverts(ref.connect(outsider).setSigner(wrongWallet.address), "non-owner cannot rotate signer");
  await reverts(ref.connect(outsider).setAirdrop(aliceAddr), "non-owner cannot rotate airdrop");
  await (await ref.setSigner(wrongWallet.address)).wait();
  ok((await ref.signer()) === wrongWallet.address, "owner rotated signer");
  await (await ref.setSigner(signerWallet.address)).wait();

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
