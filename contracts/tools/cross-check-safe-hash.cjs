#!/usr/bin/env node
/**
 * Cross-check the two ways of computing the batch's safeTxHash.
 *
 * The proposal tool asks the Safe for the hash. Anything that reproduces it
 * locally has to reproduce Safe 1.3.0's algorithm exactly, which is EIP-712:
 *
 *   domainSeparator = keccak256(abi.encode(DOMAIN_SEPARATOR_TYPEHASH, chainId, safe))
 *   structHash      = keccak256(abi.encode(SAFE_TX_TYPEHASH, to, value, keccak256(data),
 *                                         operation, safeTxGas, baseGas, gasPrice,
 *                                         gasToken, refundReceiver, nonce))
 *   safeTxHash      = keccak256(0x19 || 0x01 || domainSeparator || structHash)
 *
 * Getting any of that wrong yields a hash that looks fine and is silently
 * wrong — every signature over it is then rejected with GS026. That is
 * exactly the failure the local rehearsal caught while this was being built.
 *
 * Two checks run here:
 *   1. the live BSC Safe is asked for its hash, and the local reproduction is
 *      computed from the same inputs; they must be identical;
 *   2. a real Safe is deployed on a throwaway local chain and asked the same
 *      question, with the same local reproduction — proving the reproduction
 *      follows the contract rather than coincidentally matching one value.
 *
 * Nothing here signs for anyone and nothing is sent anywhere but a read-only
 * eth_call to BSC and a chain that lives inside this process.
 */

const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");

const ROOT = path.resolve(__dirname, "..", "..");
const BUILD = path.join(ROOT, "contracts", ".mainnet-build");
const VENDOR = path.join(ROOT, "contracts", "vendor", "safe-1.3.0");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

function loadFromDb(name) {
  return createRequire(path.join(ROOT, "db", "package.json"))(name);
}
const ganache = loadFromDb("ganache");
const { ethers } = loadFromDb("ethers");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const MULTISEND = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";
const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

/* Safe 1.3.0's own constants, taken from GnosisSafe.sol. */
const DOMAIN_SEPARATOR_TYPEHASH = "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH = "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";

const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.ninicoin.io",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

/**
 * Reproduce Safe 1.3.0's getTransactionHash from its source.
 */
function reproduceSafeTxHash({ chainId, safe, to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, nonce }) {
  const domainSeparator = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "uint256", "address"],
      [DOMAIN_SEPARATOR_TYPEHASH, chainId, safe]
    )
  );
  const structHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "address", "uint256", "bytes32", "uint8", "uint256", "uint256", "uint256", "address", "address", "uint256"],
      [
        SAFE_TX_TYPEHASH,
        to,
        value,
        ethers.keccak256(data),
        operation,
        safeTxGas,
        baseGas,
        gasPrice,
        gasToken,
        refundReceiver,
        nonce,
      ]
    )
  );
  return ethers.keccak256(
    ethers.concat(["0x1901", domainSeparator, structHash])
  );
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
  const bucket = out.contracts[name];
  const key = bucket[name] ? name : Object.keys(bucket).find((k) => k !== "IProxy") || Object.keys(bucket)[0];
  return { abi: bucket[key].abi, bytecode: "0x" + bucket[key].evm.bytecode.object };
}

async function connectBsc() {
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, 56, { staticNetwork: true });
      p.disableCcipRead = true;
      await p.getBlockNumber();
      return p;
    } catch (e) {
      /* try the next node */
    }
  }
  throw new Error("no BSC node answered");
}

async function main() {
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const txs = batch.transactions;

  /* the same bytes the proposal tool sends */
  const packed = ethers.concat(txs.map((t) => packCall(0, t.to, Number(t.value || 0), t.data)));
  const msIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const data = msIface.encodeFunctionData("multiSend", [packed]);

  /* ---- 1. the live Safe on BSC ---- */
  console.log("=== the live BSC Safe ===");
  const provider = await connectBsc();
  const safeContract = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ],
    provider
  );
  const nonce = Number(await safeContract.nonce());

  const inputs = {
    chainId: 56,
    safe: SAFE,
    to: MULTISEND,
    value: 0,
    data,
    operation: 1,
    safeTxGas: 0,
    baseGas: 0,
    gasPrice: 0,
    gasToken: ethers.ZeroAddress,
    refundReceiver: ethers.ZeroAddress,
    nonce,
  };

  const onChain = await safeContract.getTransactionHash(
    inputs.to, inputs.value, inputs.data, inputs.operation, inputs.safeTxGas,
    inputs.baseGas, inputs.gasPrice, inputs.gasToken, inputs.refundReceiver, inputs.nonce
  );
  const local = reproduceSafeTxHash(inputs);

  console.log("  Safe.getTransactionHash  " + onChain);
  console.log("  local reproduction       " + local);
  const agree = onChain.toLowerCase() === local.toLowerCase();
  console.log("  the two agree            " + (agree ? "yes" : "NO"));
  if (!agree) {
    console.log("  the local reproduction does not follow the contract — fix that before signing");
    process.exit(1);
  }
  console.log("");

  /* ---- 2. a real Safe on a throwaway local chain ---- */
  console.log("=== a real Safe on a throwaway local chain ===");
  const chain = new ethers.BrowserProvider(
    ganache.provider({
      logging: { quiet: true },
      chain: { chainId: 1337 },
      wallet: { accounts: [{ secretKey: OWNER_KEY, balance: "0x56BC75E2D63100000" }] },
    })
  );
  const s = await chain.getSigner(0);

  const abi = JSON.parse(fs.readFileSync(path.join(BUILD, "GnosisSafe.abi"), "utf8"));
  const bin = fs.readFileSync(path.join(BUILD, "GnosisSafe.bin"), "utf8").trim();
  const factory = new ethers.ContractFactory(abi, bin, s);
  const singleton = await factory.deploy();
  await singleton.waitForDeployment();

  const proxySrc = fs.readFileSync(path.join(VENDOR, "proxies", "GnosisSafeProxy.sol"), "utf8");
  const p = compile(proxySrc, "GnosisSafeProxy.sol");
  const proxy = await (new ethers.ContractFactory(p.abi, p.bytecode, s)).deploy(await singleton.getAddress());
  await proxy.waitForDeployment();
  const safeAddr = await proxy.getAddress();

  const safe = factory.attach(safeAddr);
  await (
    await safe.setup(
      [await s.getAddress()],
      1,
      ethers.ZeroAddress,
      "0x",
      ethers.ZeroAddress,
      ethers.ZeroAddress,
      0,
      ethers.ZeroAddress
    )
  ).wait();

  /* the local Safe answers for itself, and the same reproduction answers
     with the local chain id and the local Safe address */
  const localInputs = { ...inputs, chainId: 1337, safe: safeAddr };
  const localChainHash = await safe.getTransactionHash(
    localInputs.to, localInputs.value, localInputs.data, localInputs.operation, localInputs.safeTxGas,
    localInputs.baseGas, localInputs.gasPrice, localInputs.gasToken, localInputs.refundReceiver, localInputs.nonce
  );
  const localChainRepro = reproduceSafeTxHash(localInputs);
  console.log("  Safe.getTransactionHash  " + localChainHash);
  console.log("  local reproduction       " + localChainRepro);
  const agree2 = localChainHash.toLowerCase() === localChainRepro.toLowerCase();
  console.log("  the two agree            " + (agree2 ? "yes" : "NO"));
  if (!agree2) {
    process.exit(1);
  }
  console.log("");

  /* ---- 3. a signature over the Safe's own hash is accepted ---- */
  const wallet = new ethers.Wallet(OWNER_KEY, chain);
  const sig = await wallet.signingKey.sign(localChainHash);
  const signatures = "0x" + sig.r.slice(2) + sig.s.slice(2) + sig.v.toString(16).padStart(2, "0");
  try {
    await s.call({
      to: safeAddr,
      data: new ethers.Interface(abi).encodeFunctionData("execTransaction", [
        MULTISEND, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, signatures,
      ]),
      gasLimit: 2000000,
    });
    console.log("  the Safe accepted a signature over that hash");
  } catch (e) {
    console.log("  the Safe rejected the signature: " + (e.shortMessage || e.message));
    process.exit(1);
  }
  console.log("");
  console.log("  The hash the owners will sign is the Safe's own number,");
  console.log("  and it is reproducible offline. Nothing is left to guess.");
}

main().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
