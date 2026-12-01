#!/usr/bin/env node
/**
 * Cross-check: an off-chain OpenZeppelin-style Merkle tree built by
 * merkletreejs must be accepted by OMCAirdrop's on-chain _verifyProof.
 *
 * This is the exact path the deployment tool will use to build the frozen
 * airdrop root, so a mismatch here would mean nobody could claim.
 *
 * Usage: NODE_PATH=/tmp/omc-evm/node_modules node contracts/tools/verify-merkle.mjs contracts/.mainnet-build
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");
const { MerkleTree } = require("merkletreejs");

const BUILD = process.argv[2] || "contracts/.mainnet-build";
// Must match deploy-mainnet.cjs and docs/mainnet-deployment.md. This was
// 1_767_225_600 (2026-01-01) — a year early — which quietly shifted the whole
// claim window.
const TGE = 1_798_761_600; // 2027-01-01 00:00:00 UTC

function artifact(n) {
  return {
    abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${n}.abi`), "utf8")),
    bin: fs.readFileSync(path.join(BUILD, `${n}.bin`), "utf8").trim(),
  };
}

async function main() {
  const raw = ganache.provider({
    logging: { quiet: true },
    wallet: { totalAccounts: 8, defaultBalance: 1000 },
    miner: { blockGasLimit: 30_000_000 },
  });
  const provider = new ethers.BrowserProvider(raw);
  await raw.request({ method: "evm_setTime", params: [TGE * 1000] });
  await raw.request({ method: "evm_mine", params: [] });

  const signers = [];
  for (let i = 0; i < 8; i++) signers.push(await provider.getSigner(i));
  const deployer = signers[0];
  const eco = await signers[1].getAddress();
  const team = await signers[2].getAddress();
  // Four leaf wallets = ganache accounts 3..6, with 5/10/2/8 entries.
  const leafSigners = [signers[3], signers[4], signers[5], signers[6]];
  const entries = [5, 10, 2, 8];
  const wallets = [];
  for (let i = 0; i < leafSigners.length; i++) {
    wallets.push([await leafSigners[i].getAddress(), entries[i]]);
  }

  // Build the off-chain tree with the exact leaf + sorted-pair hashing the
  // contract uses: keccak256(abi.encodePacked(address, uint256)).
  const leaf = (w, e) => Buffer.from(
    ethers.solidityPackedKeccak256(["address", "uint256"], [w, e]).slice(2), "hex"
  );
  const leaves = wallets.map(([w, e]) => leaf(w, e));
  const keccak = (x) => Buffer.from(ethers.keccak256(x).slice(2), "hex");
  const tree = new MerkleTree(leaves, keccak, { sortPairs: true });
  const root = "0x" + tree.getRoot().toString("hex");
  console.log("off-chain root:", root);

  const T = artifact("OMCToken");
  const A = artifact("OMCAirdrop");
  const token = await (new ethers.ContractFactory(T.abi, T.bin, deployer)).deploy(
    ...Array(8).fill(deployer.address)
  );
  await token.waitForDeployment();
  const drop = await (new ethers.ContractFactory(A.abi, A.bin, deployer)).deploy(
    await token.getAddress(), root, eco, team, TGE, TGE + 90 * 86400
  );
  await drop.waitForDeployment();
  await token.transfer(await drop.getAddress(), ethers.parseEther("20000000"));

  let pass = 0, fail = 0;
  for (let i = 0; i < wallets.length; i++) {
    const [w, e] = wallets[i];
    const proof = tree.getHexProof(leaves[i]);
    const signer = leafSigners[i];
    try {
      await (drop.connect(signer)).claim(e, e, proof, { value: ethers.parseEther(String(0.01 * e)) });
      const got = await drop.claimed(w);
      if (BigInt(got) === BigInt(e)) { pass++; console.log(`  ok  - wallet ${i} claimed ${e} entries via off-chain proof`); }
      else { fail++; console.log(`  FAIL- wallet ${i} claimed ${got}`); }
    } catch (err) {
      fail++;
      console.log(`  FAIL- wallet ${i} claim reverted: ${err.info?.error?.message || err.shortMessage}`);
    }
  }
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
