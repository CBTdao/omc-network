#!/usr/bin/env node
/**
 * EVM verification for OMCRegistration — deploys the exact mainnet bytecode
 * on an in-process chain and exercises the registration + unified settle path.
 *
 * Usage:
 *   NODE_PATH=db/node_modules node contracts/tools/test-registration-evm.mjs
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
const OPEN = 1_798_761_600;
const CLOSE = 1_806_681_599;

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
  let res;
  try { res = await promise; } catch { ok(true, msg); return; }
  if (res && typeof res.wait === "function") {
    try { const r = await res.wait(); if (r && r.status === 0) { ok(true, msg); return; } }
    catch { ok(true, msg); return; }
  }
  ok(false, msg);
}

const TOKEN_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract MockOMC {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 v) external { balanceOf[to] += v; }
    function transfer(address to, uint256 v) external returns (bool) {
        require(balanceOf[msg.sender] >= v, "bal");
        balanceOf[msg.sender] -= v; balanceOf[to] += v; return true;
    }
}`;
function compileToken() {
  let solc;
  for (const base of [process.env.NODE_PATH, path.join(ROOT, "..", "db", "node_modules")]) {
    if (!base) continue;
    try { solc = require(path.join(base, "solc")); break; } catch (_) {}
  }
  if (!solc) throw new Error("solc not found");
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: "Solidity",
    sources: { "MockOMC.sol": { content: TOKEN_SOURCE } },
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  })));
  const c = out.contracts["MockOMC.sol"].MockOMC;
  return { abi: c.abi, bin: c.evm.bytecode.object };
}

async function main() {
  const provider = new ethers.BrowserProvider(ganache.provider({ logging: { quiet: true } }));
  const [deployer, alice, bob, eco, team, owner] = await Promise.all(
    [0, 1, 2, 3, 4, 5].map((i) => provider.getSigner(i))
  );
  const [aliceAddr, bobAddr, ecoAddr, teamAddr, ownerAddr] = await Promise.all(
    [alice, bob, eco, team, owner].map((s) => s.getAddress())
  );
  const signerWallet = new ethers.Wallet(
    "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  );
  /* ethers v6 BrowserProvider can cache eth_getBalance against a block tag on
     this ganache build; read the native balance directly for fee assertions. */
  const bnb = async (addr) => BigInt(await provider.send("eth_getBalance", [addr, "latest"]));

  console.log("== OMCRegistration on an in-process chain ==");
  const tokenArt = compileToken();
  const tok = await (new ethers.ContractFactory(tokenArt.abi, tokenArt.bin, deployer)).deploy();
  await tok.waitForDeployment();
  const tokAddr = await tok.getAddress();
  await (await tok.mint(await tok.getAddress(), 200_000n * 10n ** 18n)).wait();

  const art = artifact("OMCRegistration");
  const factory = new ethers.ContractFactory(art.abi, art.bin, deployer);
  await reverts(factory.deploy(ethers.ZeroAddress, ecoAddr, teamAddr, signerWallet.address, ownerAddr), "rejects zero omc");
  await reverts(factory.deploy(tokAddr, ecoAddr, ecoAddr, signerWallet.address, ownerAddr), "rejects identical treasuries");

  const reg = await factory.deploy(tokAddr, ecoAddr, teamAddr, signerWallet.address, ownerAddr);
  await reg.waitForDeployment();
  const regAddr = await reg.getAddress();
  await (await tok.mint(regAddr, 200_000n * 10n ** 18n)).wait();

  eq(await reg.FEE_PER_ENTRY(), ethers.parseEther("0.01"), "fee per entry is 0.01 BNB");
  eq(await reg.PER_ENTRY(), ethers.parseEther("20"), "per entry is 20 OMC");
  eq(await reg.MAX_ENTRIES_PER_WALLET(), 100n, "wallet cap is 100 entries");
  eq(await reg.MAX_ENTRIES_TOTAL(), 10000n, "batch cap is 10,000 entries");
  eq(await reg.REGISTRATION_OPEN(), OPEN, "registration open matches TGE");
  eq(await reg.REGISTRATION_CLOSE(), CLOSE, "registration close matches 2027-04-02 UTC+8");

  const domain = {
    name: "OMC Allocation Registration",
    version: "1",
    chainId: 1337,
    verifyingContract: regAddr,
  };
  const types = { Register: [
    { name: "wallet", type: "address" },
    { name: "entries", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ] };
  const ticket = async (wallet, entries, nonce) =>
    signerWallet.signTypedData(domain, types, { wallet, entries, nonce });

  const send = async (who, entries, value, sig) =>
    reg.connect(who).register(entries, sig, { value });

  eq(await reg.entriesRemaining(), 10000n, "batch starts empty");
  await reverts(send(alice, 0, 0, await ticket(aliceAddr, 0, 0)), "rejects 0 entries");
  await reverts(send(alice, 101, ethers.parseEther("1.01"), await ticket(aliceAddr, 101, 0)), "rejects >100 entries");
  await reverts(send(alice, 1, ethers.parseEther("0.02"), await ticket(aliceAddr, 1, 0)), "rejects wrong fee");
  await reverts(send(alice, 1, ethers.parseEther("0.01"), await ticket(bobAddr, 1, 0)), "rejects wrong wallet signature");
  await reverts(send(alice, 1, ethers.parseEther("0.01"), "0x1234"), "rejects short signature");

  const ecoBefore = await bnb(ecoAddr);
  const teamBefore = await bnb(teamAddr);
  const aliceTokBefore = await tok.balanceOf(aliceAddr);

  await (await send(alice, 1, ethers.parseEther("0.01"), await ticket(aliceAddr, 1, 0))).wait();
  eq(await reg.registered(aliceAddr), 1n, "alice registered 1 entry");
  eq(await reg.totalRegistered(), 1n, "total registered is 1");
  eq(await reg.claimed(aliceAddr), 1n, "claimed() compatibility returns entries");
  eq(await reg.pending(aliceAddr), 1n, "pending() returns 1");
  eq(await tok.balanceOf(aliceAddr), aliceTokBefore, "no OMC moves during registration");
  eq((await bnb(ecoAddr)) - ecoBefore, ethers.parseEther("0.006"), "60% fee to ecosystem treasury");
  eq((await bnb(teamAddr)) - teamBefore, ethers.parseEther("0.004"), "40% fee to team treasury");

  await reverts(send(alice, 1, ethers.parseEther("0.01"), await ticket(aliceAddr, 1, 0)), "rejects nonce replay");

  await (await send(bob, 100, ethers.parseEther("1"), await ticket(bobAddr, 100, 0))).wait();
  eq(await reg.registered(bobAddr), 100n, "bob registered 100 entries");
  eq(await reg.entriesRemaining(), 9899n, "batch remaining decremented");
  await reverts(send(bob, 1, ethers.parseEther("0.01"), await ticket(bobAddr, 1, 1)), "rejects exceeding 100-entry wallet cap");

  await reverts(reg.connect(alice).settle([aliceAddr, bobAddr]), "only owner can settle");
  await (await reg.connect(owner).settle([aliceAddr, bobAddr])).wait();
  eq(await tok.balanceOf(aliceAddr), aliceTokBefore + ethers.parseEther("20"), "alice settled 20 OMC");
  eq(await tok.balanceOf(bobAddr), ethers.parseEther("2000"), "bob settled 2,000 OMC");
  eq(await reg.pending(aliceAddr), 0n, "alice pending cleared");
  eq(await reg.totalSettled(), 101n, "total settled is 101 entries");

  await (await reg.connect(owner).settle([aliceAddr, bobAddr])).wait();
  eq(await tok.balanceOf(aliceAddr), aliceTokBefore + ethers.parseEther("20"), "settle is idempotent for alice");
  eq(await tok.balanceOf(bobAddr), ethers.parseEther("2000"), "settle is idempotent for bob");
  eq(await reg.totalSettled(), 101n, "total settled unchanged on re-settle");

  await reverts(reg.connect(alice).transferOwnership(bobAddr), "only owner can transfer ownership");
  await (await reg.connect(owner).transferOwnership(bobAddr)).wait();
  ok((await reg.owner()) === bobAddr, "ownership transferred");

  console.log(`\n== ${pass} passed, ${fail} failed ==`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
