#!/usr/bin/env node
/**
 * Run the real batch end to end on a local chain: a real Safe, a real
 * MultiSend, the real token and the real staking contract.
 *
 * Why this exists. The BSC public nodes ignore state overrides, so the
 * obvious check — "call the whole MultiSend" — cannot work there: the
 * approve inside the batch has not executed when the call is evaluated, so
 * the funding fails with "insufficient allowance" even though the batch is
 * perfectly sound. Rather than guess, the batch is executed here against a
 * throwaway local chain, with the same contracts and the same packed
 * encoding that will run on BSC.
 *
 * The path is the real one: a Safe singleton is deployed, a 2-of-3 Safe is
 * created, the three owners are set, and the batch is executed through
 * Safe.execTransaction — which is exactly how it will execute on BSC.
 *
 * Nothing here touches a key that matters and nothing is sent to a network
 * that costs money. The chain is created in this process and dies with it.
 */

const path = require("node:path");
const fs = require("node:fs");

const HERE = __dirname;
const ROOT = path.resolve(HERE, "..", "..");

function loadFromDb(name) {
  const { createRequire } = require("node:module");
  return createRequire(path.join(ROOT, "db", "package.json"))(name);
}

const ganache = loadFromDb("ganache");
const { ethers } = loadFromDb("ethers");

const BUILD = path.join(ROOT, "contracts", ".mainnet-build");
const VENDOR = path.join(ROOT, "contracts", "vendor", "safe-1.3.0");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

/* ganache's well-known first account. It exists only inside this script's
   throwaway local chain and holds nothing on any real network. */
const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OWNER2_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OWNER3_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";

function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

function compile(source, name) {
  const solc = loadFromDb("solc");
  const input = {
    language: "Solidity",
    sources: { [name]: { content: source } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  if (out.errors) {
    for (const e of out.errors) {
      if (e.severity === "error") throw new Error(e.formattedMessage);
    }
  }
  /* solc keys the output by source file name, but the contract inside is
     named without the .sol suffix. Take whichever is present. */
  const bucket = out.contracts[name];
  const key = bucket[name] ? name : Object.keys(bucket).find((k) => k !== "IProxy") || Object.keys(bucket)[0];
  const c = bucket[key];
  if (!c) throw new Error("no contract found in " + name);
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

/* The repo keeps compiled artifacts for the mainnet contracts. Use them
   when they are there: they are exactly what was verified on BscScan. */
function artifact(name) {
  const abiPath = path.join(BUILD, name + ".abi");
  const binPath = path.join(BUILD, name + ".bin");
  if (fs.existsSync(abiPath) && fs.existsSync(binPath)) {
    return {
      abi: JSON.parse(fs.readFileSync(abiPath, "utf8")),
      bin: fs.readFileSync(binPath, "utf8").trim(),
    };
  }
  const src = fs.readFileSync(path.join(ROOT, "contracts", name + ".sol"), "utf8");
  const b = compile(src, name + ".sol");
  return { abi: b.abi, bin: b.bytecode.slice(2) };
}

async function main() {
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const txs = batch.transactions;

  console.log("=== a throwaway local chain ===");
  const local = new ethers.BrowserProvider(
    ganache.provider({
      logging: { quiet: true },
      wallet: {
        accounts: [
          { secretKey: OWNER_KEY, balance: "0x56BC75E2D63100000" },
          { secretKey: OWNER2_KEY, balance: "0x56BC75E2D63100000" },
          { secretKey: OWNER3_KEY, balance: "0x56BC75E2D63100000" },
        ],
      },
    })
  );
  const deployer = await local.getSigner(0);
  const deployerAddr = await deployer.getAddress();
  console.log("  deployer " + deployerAddr);

  /* ---- the Safe singleton ---- */
  const safeArt = artifact("GnosisSafe");
  console.log("  GnosisSafe...");
  const safeSingleton = await (new ethers.ContractFactory(safeArt.abi, safeArt.bin, deployer)).deploy();
  await safeSingleton.waitForDeployment();
  const singletonAddress = await safeSingleton.getAddress();
  console.log("  singleton " + singletonAddress);

  /* ---- the proxy, exactly as mainnet deploys it ----
     The proxy delegatecalls into the singleton, so `setup` runs against the
     singleton's storage. This is the same shape as the real Safe, and it
     is the only way `setup` is reachable. */
  const proxySrc = fs.readFileSync(path.join(VENDOR, "proxies", "GnosisSafeProxy.sol"), "utf8");
  const proxyBuild = compile(proxySrc, "GnosisSafeProxy.sol");
  console.log("  GnosisSafeProxy...");
  const proxy = await (new ethers.ContractFactory(proxyBuild.abi, proxyBuild.bytecode, deployer)).deploy(
    singletonAddress
  );
  await proxy.waitForDeployment();
  const proxyAddress = await proxy.getAddress();
  console.log("  proxy     " + proxyAddress);

  /* ---- the MultiSend, Safe's own source ----
     This is MultiSendCallOnly: the variant the Safe actually uses for
     batches. It refuses delegatecall, which is the guarantee we want on a
     batch that moves 5,000,000 OMC. */
  const msSrc = fs.readFileSync(path.join(VENDOR, "libraries", "MultiSendCallOnly.sol"), "utf8");
  const msBuild = compile(msSrc, "MultiSendCallOnly.sol");
  console.log("  MultiSendCallOnly...");
  const ms = await (new ethers.ContractFactory(msBuild.abi, msBuild.bytecode, deployer)).deploy();
  await ms.waitForDeployment();
  const msAddress = await ms.getAddress();
  console.log("  MultiSend  " + msAddress);

  /* ---- create the 2-of-3 Safe ---- */
  const owners = [
    new ethers.Wallet(OWNER_KEY).address,
    new ethers.Wallet(OWNER2_KEY).address,
    new ethers.Wallet(OWNER3_KEY).address,
  ];
  /* `setup` goes through the proxy, which delegatecalls into the
     singleton. The call returns the transaction, not a contract, so the
     Safe is addressed through the proxy afterwards. */
  const safeCtor = new ethers.ContractFactory(safeArt.abi, safeArt.bin, deployer);
  const safe = safeCtor.attach(proxyAddress);
  const setupTx = await safe.setup(
    owners,
    2,
    ethers.ZeroAddress,
    "0x",
    ethers.ZeroAddress,
    ethers.ZeroAddress,
    0,
    ethers.ZeroAddress
  );
  await setupTx.wait();
  const safeAddress = proxyAddress;
  console.log("  Safe       " + safeAddress + " (2-of-3)");
  console.log("  threshold  " + (await safe.getThreshold()).toString());
  console.log("  owners     " + (await safe.getOwners()).length);
  console.log("");

  /* ---- the protocol contracts ---- */
  const tokenArt = artifact("OMCToken");
  const token = await (new ethers.ContractFactory(tokenArt.abi, tokenArt.bin, deployer)).deploy(
    deployerAddr, deployerAddr, deployerAddr, deployerAddr,
    deployerAddr, deployerAddr, deployerAddr, deployerAddr
  );
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("  OMCToken   " + tokenAddress);

  const stakingArt = artifact("OMCStaking");
  const staking = await (new ethers.ContractFactory(stakingArt.abi, stakingArt.bin, deployer)).deploy(
    tokenAddress, safeAddress, safeAddress
  );
  await staking.waitForDeployment();
  const stakingAddress = await staking.getAddress();
  console.log("  OMCStaking " + stakingAddress);

  const refArt = artifact("OMCReferral");
  /* the referral contract takes the Safe as its owner at construction, so
     the disposable deployer never holds a privileged role */
  const referral = await (new ethers.ContractFactory(refArt.abi, refArt.bin, deployer)).deploy(
    safeAddress, deployerAddr, deployerAddr
  );
  await referral.waitForDeployment();
  const referralAddress = await referral.getAddress();
  console.log("  OMCReferral" + referralAddress);
  console.log("");

  /* The staking contract's owner is the deployer on this local chain, while
     the batch's second call is owner-only. On BSC the Safe owns it, so move
     ownership over before the batch runs. */
  await (await staking.transferOwnership(safeAddress)).wait();
  console.log("  ownership of staking moved to the Safe");
  console.log("");

  /* ---- the batch, rewritten onto the local addresses ---- */
  const localMap = {
    "0x849195e35b62558436644262b568c3d1f9249dc0": referralAddress,
    "0x4349e4011425bcc68582021e848f75368cfe4287": stakingAddress,
    "0x1957fbbe0c4c5bcde7065511cc354bd3a8f7763b": tokenAddress,
    "0x0a25dfe1df62c457c94f8656b552341c0b5b62b6": deployerAddr,
    "0x996289d03fdfc945caefd914378183bdfafa14fb": deployerAddr,
  };
  const rewrite = (hex) => {
    let out = hex.toLowerCase();
    for (const [orig, repl] of Object.entries(localMap)) {
      out = out.split(orig.slice(2)).join(repl.slice(2).toLowerCase());
    }
    return out;
  };

  const localTxs = txs.map((t) => {
    const to = localMap[t.to.toLowerCase()];
    if (!to) throw new Error("no local counterpart for " + t.to);
    return { name: t.contractMethod.name, to, data: "0x" + rewrite(t.data.slice(2)) };
  });

  const funding = BigInt(
    txs.find((t) => t.contractMethod.name === "fundRewards").contractInputsValues.amount
  );
  await (await token.transfer(safeAddress, funding)).wait();
  console.log("  the Safe holds " + ethers.formatEther(await token.balanceOf(safeAddress)) + " OMC");
  console.log("");

  /* ---- pack and execute through the Safe ---- */
  const packed = ethers.concat(localTxs.map((t) => packCall(0, t.to, 0, t.data)));
  const msIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const data = msIface.encodeFunctionData("multiSend", [packed]);

  console.log("=== executing the batch through Safe.execTransaction ===");
  const safeIface = new ethers.Interface(safeArt.abi);

  /* The Safe's own hash for this transaction. It has to be the Safe's
     number, not a local reproduction of it: getTransactionHash returns the
     hash itself, so hashing its calldata again gives a different value and
     the signatures are then rejected. */
  const nonce = await safe.nonce();
  const hash = await safe.getTransactionHash(
    msAddress, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );
  console.log("  safeTxHash " + hash);

  /* Two owners sign, exactly as the two people will on their phones.
     Safe requires the signatures in ascending owner-address order (GS026),
     so the order is by address and not by which key happens to be first. */
  const signerKeys = [OWNER_KEY, OWNER2_KEY]
    .map((k) => ({ key: k, address: new ethers.Wallet(k).address }))
    .sort((a, b) => a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1);

  const sigs = [];
  for (const { key } of signerKeys) {
    const w = new ethers.Wallet(key, local);
    const sig = await w.signingKey.sign(hash);
    sigs.push(sig.r.slice(2) + sig.s.slice(2) + sig.v.toString(16).padStart(2, "0"));
  }
  const signatures = "0x" + sigs.join("");
  console.log("  two owner signatures collected, in ascending owner order");

  const tx = await deployer.sendTransaction({
    to: safeAddress,
    data: safeIface.encodeFunctionData("execTransaction", [
      msAddress,
      0,
      data,
      1,
      0,
      0,
      0,
      ethers.ZeroAddress,
      ethers.ZeroAddress,
      signatures,
    ]),
  });
  const rc = await tx.wait();
  console.log("  executed, gas " + rc.gasUsed + ", status " + rc.status);
  if (rc.status !== 1) {
    console.log("  the Safe reported a failure");
    process.exit(1);
  }
  console.log("");

  /* ---- check the end state ---- */
  const liq = await staking.rewardLiquidity();
  const market = await staking.market();
  const air = await referral.airdrop();
  const allowance = await token.allowance(safeAddress, stakingAddress);

  console.log("=== end state ===");
  console.log("  staking.rewardLiquidity " + ethers.formatEther(liq) + " OMC");
  console.log("  staking.market()        " + market);
  console.log("  referral.airdrop()      " + air);
  console.log("  allowance Safe->staking " + ethers.formatEther(allowance) + " OMC");
  console.log("");

  /* The allowance ends at zero on purpose: fundRewards pulls the money
     with transferFrom, which draws down the allowance the approve granted.
     A leftover allowance would mean the approve and the funding were
     separate transactions, which is not what this batch does. */
  const ok =
    liq === funding &&
    market.toLowerCase() === deployerAddr.toLowerCase() &&
    air.toLowerCase() === deployerAddr.toLowerCase() &&
    allowance === 0n;
  if (!ok) {
    console.log("  the end state does not match what the batch should produce");
    process.exit(1);
  }
  console.log("  every slot the launch needs is filled, and the reward pool holds");
  console.log("  " + ethers.formatEther(liq) + " OMC.");
  console.log("");
  console.log("  The batch is sound. It can be signed on a phone.");
}

main().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
