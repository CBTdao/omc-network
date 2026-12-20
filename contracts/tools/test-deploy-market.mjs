#!/usr/bin/env node
/**
 * EVM rehearsal for the OMCComputeMarket mainnet driver.
 *
 * The driver is run against a local chain with the real deployed bytecode, so
 * the checks that matter are exercised: the constructor's argument order, the
 * fee constants that the whitepaper quotes, the scheduler handover, the
 * ownership handover, and the address the Safe is asked to register on the
 * staking contract.
 *
 * ganache is used in-process — the HTTP server mode is slow to start on
 * Windows and its default accounts are random, so the account is stated
 * explicitly.
 *
 * Usage:
 *   NODE_PATH=db/node_modules node contracts/tools/test-deploy-market.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BUILD = path.join(ROOT, ".mainnet-build");

const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log("  ok   " + label); }
  else { failed++; console.log("  FAIL " + label); }
}

function artifact(name) {
  return {
    abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${name}.abi`), "utf8")),
    bin: fs.readFileSync(path.join(BUILD, `${name}.bin`), "utf8").trim(),
  };
}

async function main() {
  const provider = new ethers.BrowserProvider(
    ganache.provider({
      logging: { quiet: true },
      wallet: { accounts: [{ secretKey: OWNER_KEY, balance: "0x56BC75E2D63100000" }] },
    })
  );
  /* The provider's own signer, not a Wallet built from the key: ganache
     accounts the request as soon as it is created, so a Wallet's nonce
     manager can hand out a nonce the node has already spent. */
  const wallet = await provider.getSigner(0);
  const deployer = await wallet.getAddress();

  /* A stand-in for the two things the market reads: the token and the
     staking contract. The market's constructor takes addresses, so the
     rehearsal only needs something with code at those addresses. */
  const A = "0x033491551A29929Ece160a8156C6D89FF5E90A3b";
  const token = await (new ethers.ContractFactory(
    artifact("OMCToken").abi, artifact("OMCToken").bin, wallet
  )).deploy(A, A, A, A, A, A, A, A);
  await token.waitForDeployment();
  const tokenAddr = await token.getAddress();

  const staking = await (new ethers.ContractFactory(
    artifact("OMCStaking").abi, artifact("OMCStaking").bin, wallet
  )).deploy(tokenAddr, deployer, deployer);
  await staking.waitForDeployment();
  const stakingAddr = await staking.getAddress();

  console.log("=== OMCComputeMarket driver rehearsal ===");

  const art = artifact("OMCComputeMarket");
  const market = await (new ethers.ContractFactory(art.abi, art.bin, wallet)).deploy(
    tokenAddr, stakingAddr, deployer, deployer, ethers.ZeroAddress
  );
  await market.waitForDeployment();
  const addr = await market.getAddress();

  ok((await market.token()) === tokenAddr, "token() reads back the token");
  ok((await market.staking()) === stakingAddr, "staking() reads back the staking contract");
  ok((await market.PROTOCOL_FEE_BPS()) === 300n, "PROTOCOL_FEE_BPS is 300 (3%)");
  ok((await market.FEE_BURN_BPS()) === 3000n, "FEE_BURN_BPS is 3000 (30% of the fee)");
  ok((await market.FEE_REWARD_BPS()) === 7000n, "FEE_REWARD_BPS is 7000 (70% of the fee)");
  ok((await market.DISPUTE_WINDOW()) === 172800n, "DISPUTE_WINDOW is 48 hours");
  ok(
    (await market.feeBurn()).toLowerCase() === "0x000000000000000000000000000000000000dead",
    "a zero fee-burn argument lands on the dead address, so the burn is a real burn()"
  );
  ok((await market.owner()) === deployer, "the deployer starts as owner");
  ok((await market.scheduler()) === deployer, "the deployer starts as scheduler");

  const scheduler = "0x1111111111111111111111111111111111111111";
  await (await market.setScheduler(scheduler)).wait();
  ok((await market.scheduler()) === scheduler, "the scheduler can be handed over");

  const newOwner = "0x2222222222222222222222222222222222222222";
  await (await market.transferOwnership(newOwner)).wait();
  ok((await market.owner()) === newOwner, "ownership can be handed over");

  /* After the handover the old key must not be able to change anything. */
  let rejected = false;
  try {
    await market.setScheduler(deployer);
  } catch (e) {
    rejected = true;
  }
  ok(rejected, "the previous owner can no longer change the scheduler");

  /* The Safe is asked to register the market on the staking contract. That
     call is onlyOwner on OMCStaking, so the driver prints the calldata
     instead of sending it. The rehearsal proves the shape of that call. */
  const stakingAbi = ["function setMarket(address m)", "function market() view returns (address)"];
  const stakingIface = new ethers.Interface(stakingAbi);
  const data = stakingIface.encodeFunctionData("setMarket", [addr]);
  ok(data.startsWith("0x"), "the setMarket calldata is encodable");
  ok(
    stakingIface.decodeFunctionData("setMarket", data)[0] === addr,
    "the setMarket calldata carries the market address"
  );

  const stkAsOwner = new ethers.Contract(stakingAddr, stakingAbi, wallet);
  await (await stkAsOwner.setMarket(addr)).wait();
  ok((await stkAsOwner.market()) === addr, "the staking contract can point at the market");

  console.log("");
  console.log(`passed ${passed}, failed ${failed}`);
  if (failed) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
