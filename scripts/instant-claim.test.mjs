#!/usr/bin/env node
/**
 * End-to-end guards for OMCInstantClaim: EIP-712 ticket, 0.01 BNB/entry fee,
 * 60/40 fee split, 20 OMC/entry payout, nonce replay protection, window gate
 * and OMB IAirdropClaimed compatibility.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ganache = require(path.join(ROOT, "db/node_modules/ganache"));
const solc = require(path.join(ROOT, "db/node_modules/solc"));
const { ethers } = require(path.join(ROOT, "db/node_modules/ethers"));

const KEYS = [
  "0x" + "11".repeat(32), // deployer
  "0x" + "22".repeat(32), // signer
  "0x" + "33".repeat(32), // user
  "0x" + "44".repeat(32), // eco treasury
  "0x" + "55".repeat(32), // team treasury
];
const CLAIM_OPEN = 1798761600;

function compile() {
  const sources = {
    "MockOMC.sol": `pragma solidity 0.8.26;
contract MockOMC {
  mapping(address => uint256) public balanceOf;
  constructor(address to, uint256 amount) { balanceOf[to] = amount; }
  function transfer(address to, uint256 v) external returns (bool) {
    require(balanceOf[msg.sender] >= v, "bal");
    balanceOf[msg.sender] -= v; balanceOf[to] += v; return true;
  }
}`,
    "MockLegacy.sol": `pragma solidity 0.8.26;
contract MockLegacy { function claimed(address) external pure returns (uint256) { return 0; } }`,
    "OMCInstantClaim.sol": fs.readFileSync(path.join(ROOT, "contracts/OMCInstantClaim.sol"), "utf8"),
  };
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: "Solidity",
    sources: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, { content: v }])),
    settings: {
      optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  })));
  const errs = (out.errors || []).filter((e) => e.severity === "error");
  assert.equal(errs.length, 0, errs.map((e) => e.formattedMessage).join("\n"));
  return Object.fromEntries(Object.entries(out.contracts)
    .flatMap(([file, cs]) => Object.entries(cs).map(([name, c]) => [name, { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }])));
}

function asEip1193(g) {
  return {
    request: ({ method, params }) => new Promise((resolve, reject) => {
      g.send({ jsonrpc: "2.0", id: Date.now(), method, params: params || [] }, (err, res) => {
        if (err) return reject(err);
        if (res && res.error) return reject(new Error(res.error.message));
        resolve(res && res.result);
      });
    }),
  };
}

const C = compile();

async function setup() {
  const wallets = KEYS.map((k) => new ethers.Wallet(k));
  const g = ganache.provider({
    wallet: { accounts: KEYS.map((secretKey) => ({ secretKey, balance: ethers.parseEther("10") })) },
    chain: { chainId: 56 },
    mining: { auto: true },
    logging: { quiet: true },
  });
  const provider = new ethers.BrowserProvider(asEip1193(g), 56);
  const signers = await Promise.all(wallets.map((w) => provider.getSigner(w.address)));
  await provider.send("evm_mine", [{ timestamp: CLAIM_OPEN - 3600 }]);

  const token = await (new ethers.ContractFactory(C.MockOMC.abi, C.MockOMC.bytecode, signers[0]))
    .deploy(signers[0].address, ethers.parseUnits("100000", 18));
  await token.waitForDeployment();
  const legacy = await (new ethers.ContractFactory(C.MockLegacy.abi, C.MockLegacy.bytecode, signers[0])).deploy();
  await legacy.waitForDeployment();
  const claim = await (new ethers.ContractFactory(C.OMCInstantClaim.abi, C.OMCInstantClaim.bytecode, signers[0]))
    .deploy(await token.getAddress(), await legacy.getAddress(), wallets[3].address, wallets[4].address, wallets[1].address);
  await claim.waitForDeployment();
  await (await token.transfer(await claim.getAddress(), ethers.parseUnits("100000", 18))).wait();
  return { provider, wallets, signers, token, claim, g };
}

const TYPES = {
  Claim: [
    { name: "wallet", type: "address" },
    { name: "entries", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

async function ticket(signerWallet, claim, wallet, entries, nonce) {
  return signerWallet.signTypedData(
    { name: "OMC Instant Claim", version: "1", chainId: 56, verifyingContract: await claim.getAddress() },
    TYPES, { wallet: wallet.address, entries, nonce }
  );
}

async function expectRevert(provider, tx, reason) {
  try {
    const out = await provider.call(tx);
    if (out && out !== "0x") {
      const decoded = ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + out.slice(10));
      assert.fail(`expected ${reason}, got ${decoded[0]}`);
    }
    assert.fail(`expected ${reason}, call succeeded`);
  } catch (e) {
    let msg = String((e && (e.shortMessage || e.message)) || e);
    const data = e && (e.data || (e.info && e.info.error && e.info.error.data));
    if (data && typeof data === "string" && data.startsWith("0x08c379a0")) {
      try { msg += " " + ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + data.slice(10))[0]; } catch {}
    }
    assert.ok(msg.includes(reason), `expected ${reason}, got ${msg.slice(0, 200)}`);
  }
}

test("OMCInstantClaim full claim path, fee split, replay guard, window gate and OMB compatibility", async () => {
  const { provider, wallets, signers, token, claim } = await setup();
  const addr = await claim.getAddress();
  const call = (entries, sig, value) => ({
    to: addr, from: wallets[2].address,
    data: claim.interface.encodeFunctionData("claim", [entries, sig]),
    value: ethers.parseEther(value),
  });

  assert.equal(claim.interface.getFunction("claim").selector, "0x38926b6d");
  assert.equal(claim.interface.getFunction("claimed").selector, "0xc884ef83");

  // 1. Window gate before claimOpen.
  const sig0 = await ticket(wallets[1], claim, wallets[2], 1, 0);
  await expectRevert(provider, call(1, sig0, "0.01"), "OMCI: not open");
  await provider.send("evm_mine", [{ timestamp: CLAIM_OPEN + 10 }]);

  // 2. Fee is charged per entry, no waiver.
  await expectRevert(provider, call(2, sig0, "0.01"), "OMCI: fee");
  await expectRevert(provider, call(2, sig0, "0.03"), "OMCI: fee");
  // 3. Wrong signer.
  const badSig = await ticket(wallets[3], claim, wallets[2], 1, 0);
  await expectRevert(provider, call(1, badSig, "0.01"), "OMCI: bad signature");

  // 4. Happy path: 2 entries -> 0.02 BNB fee, 40 OMC payout, 60/40 split.
  const sig2 = await ticket(wallets[1], claim, wallets[2], 2, 0);
  const ecoBefore = await provider.getBalance(wallets[3].address);
  const teamBefore = await provider.getBalance(wallets[4].address);
  const userBefore = await token.balanceOf(wallets[2].address);
  const poolBefore = await token.balanceOf(addr);
  await (await claim.connect(signers[2]).claim(2, sig2, { value: ethers.parseEther("0.02") })).wait();
  assert.equal(await token.balanceOf(wallets[2].address) - userBefore, ethers.parseUnits("40", 18));
  assert.equal(poolBefore - (await token.balanceOf(addr)), ethers.parseUnits("40", 18));
  assert.equal(await provider.getBalance(wallets[3].address) - ecoBefore, ethers.parseEther("0.012"));
  assert.equal(await provider.getBalance(wallets[4].address) - teamBefore, ethers.parseEther("0.008"));
  assert.equal(await claim.instantClaimed(wallets[2].address), 2n);
  assert.equal(await claim.nonces(wallets[2].address), 1n);
  // OMB reads claimed(wallet): instant claim must satisfy it.
  assert.equal(await claim.claimed(wallets[2].address), 2n);

  // 5. Replay of the old signature fails (nonce advanced).
  await expectRevert(provider, call(2, sig2, "0.02"), "OMCI: bad signature");
  // 6. Wallet cap (10 entries).
  const sig8 = await ticket(wallets[1], claim, wallets[2], 8, 1);
  await (await claim.connect(signers[2]).claim(8, sig8, { value: ethers.parseEther("0.08") })).wait();
  assert.equal(await claim.instantClaimed(wallets[2].address), 10n);
  const sig1 = await ticket(wallets[1], claim, wallets[2], 1, 2);
  await expectRevert(provider, call(1, sig1, "0.01"), "OMCI: exceeds wallet cap");
});
