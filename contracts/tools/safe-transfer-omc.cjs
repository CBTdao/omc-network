#!/usr/bin/env node
/**
 * Transfer OMC out of SAFE_PROTOCOL with both locally held owner keys.
 *
 * Unlike the funding batch, this builds a single plain CALL (ERC-20
 * transfer) directly to the token contract and executes it through
 * Safe.execTransaction with two owner signatures concatenated in ascending
 * owner-address order. No Queue Service or Transaction Service is involved.
 *
 *   node contracts/tools/safe-transfer-omc.cjs --to 0x... --amount 100000 --dry-run
 *   node contracts/tools/safe-transfer-omc.cjs --to 0x... --amount 100000
 *
 * Keys are read from key files, never printed and never put in a request body.
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { ethers } = require("./ethers-loader.cjs");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const OMC = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const CHAIN_ID = 56;
const DOMAIN_SEPARATOR_TYPEHASH =
  "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH =
  "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";
const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const expand = (p) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

function readKey(file) {
  const full = expand(file);
  if (!fs.existsSync(full)) throw new Error("no such key file: " + full);
  const raw = fs.readFileSync(full, "utf8").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error("not a 32-byte key: " + full);
  return "0x" + raw;
}

function safeTxHashEip712({ safe, chainId, to, value, data, operation, nonce }) {
  const domainSeparator = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "uint256", "address"],
      [DOMAIN_SEPARATOR_TYPEHASH, chainId, safe]
    )
  );
  const structHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      [
        "bytes32", "address", "uint256", "bytes32", "uint8",
        "uint256", "uint256", "uint256", "address", "address", "uint256",
      ],
      [
        SAFE_TX_TYPEHASH, to, value, ethers.keccak256(data), operation,
        0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce,
      ]
    )
  );
  return ethers.keccak256(
    ethers.concat([ethers.toBeHex(0x1901, 2), domainSeparator, structHash])
  );
}

async function connect() {
  let last;
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true });
      p.disableCcipRead = true;
      await p.getBlockNumber();
      return p;
    } catch (e) { last = e; }
  }
  throw last || new Error("no BSC node answered");
}

async function main() {
  const toArg = val("--to");
  const amountArg = val("--amount");
  if (!toArg || !amountArg) {
    console.error("usage: node contracts/tools/safe-transfer-omc.cjs --to <address> --amount <OMC> [--dry-run]");
    process.exit(1);
  }
  const to = ethers.getAddress(toArg);
  const amount = ethers.parseUnits(amountArg, 18);
  if (amount <= 0n) throw new Error("amount must be positive");
  const dryRun = has("--dry-run");

  const keyFiles = [
    val("--key-a", "~/.omc-keys/treasury-b.key"),
    val("--key-b", "~/.omc-keys/owner-a.key"),
  ];
  const wallets = keyFiles.map((f) => new ethers.Wallet(readKey(f)));
  const provider = await connect();
  const safe = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getThreshold() view returns (uint256)",
      "function getOwners() view returns (address[])",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
      "function encodeTransactionData(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 _nonce) view returns (bytes)",
      "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
      "function checkNSignatures(bytes32 dataHash, bytes data, bytes signatures, uint256 requiredSignatures) view",
    ],
    provider
  );
  const token = new ethers.Contract(
    OMC,
    ["function balanceOf(address o) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"],
    provider
  );

  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));
  const threshold = Number(await safe.getThreshold());
  const nonce = Number(await safe.nonce());
  const data = token.interface.encodeFunctionData("transfer", [to, amount]);

  console.log("=== transfer ===");
  console.log("  from Safe  " + SAFE + "  (" + threshold + " of " + owners.length + ", nonce " + nonce + ")");
  console.log("  to         " + to);
  console.log("  amount     " + amountArg + " OMC");
  console.log("  Safe OMC   " + ethers.formatUnits(await token.balanceOf(SAFE), 18));
  console.log("  to OMC     " + ethers.formatUnits(await token.balanceOf(to), 18));

  const onChain = await safe.getTransactionHash(
    OMC, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );
  const local = safeTxHashEip712({
    safe: SAFE, chainId: CHAIN_ID, to: OMC, value: 0, data, operation: 0, nonce,
  });
  if (onChain.toLowerCase() !== local.toLowerCase()) {
    throw new Error("the Safe hash and local EIP-712 reproduction disagree");
  }
  console.log("  safeTxHash " + onChain);

  const preimage = await safe.encodeTransactionData(
    OMC, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );

  const sigs = wallets.map((w) => {
    const addr = ethers.getAddress(w.address);
    if (!owners.some((o) => o.toLowerCase() === addr.toLowerCase())) {
      throw new Error("key does not control a Safe owner: " + addr);
    }
    const s = w.signingKey.sign(onChain);
    return {
      owner: addr,
      signature: "0x" + s.r.slice(2) + s.s.slice(2) + (s.v === 28 ? "1c" : "1b"),
    };
  });
  sigs.sort((a, b) => (a.owner.toLowerCase() < b.owner.toLowerCase() ? -1 : 1));
  const blob = "0x" + sigs.map((s) => s.signature.slice(2).toLowerCase()).join("");

  await provider.call({
    to: SAFE,
    data: safe.interface.encodeFunctionData("checkNSignatures", [onChain, preimage, blob, threshold]),
  });
  console.log("  the contract accepts this signature bundle");

  const sender = wallets[0].connect(provider);
  const senderBal = await provider.getBalance(sender.address);
  console.log("  sender     " + sender.address + " (" + ethers.formatEther(senderBal) + " BNB)");
  if (senderBal === 0n) throw new Error("sender has no BNB for gas");

  if (dryRun) {
    console.log("");
    console.log("=== dry run: nothing was sent ===");
    return;
  }

  const tx = await sender.sendTransaction({
    to: SAFE,
    data: safe.interface.encodeFunctionData("execTransaction", [
      OMC, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, blob,
    ]),
  });
  const rc = await tx.wait();
  console.log("");
  console.log("=== executed ===");
  console.log("  tx         " + rc.hash + "  status " + rc.status + "  gas " + rc.gasUsed);
  if (rc.status !== 1) throw new Error("transaction failed on chain");
  console.log("  Safe OMC   " + ethers.formatUnits(await token.balanceOf(SAFE), 18));
  console.log("  to OMC     " + ethers.formatUnits(await token.balanceOf(to), 18));
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
