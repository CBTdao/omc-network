#!/usr/bin/env node
/**
 * Point OMB.airdrop at OMCInstantClaim via SAFE_PROTOCOL (2 of 3).
 * Uses the two locally held owner keys, offline EIP-712 signing, and
 * checkNSignatures preflight — same pattern as safe-transfer-omc.cjs.
 *
 *   node contracts/tools/safe-set-omb-airdrop.cjs --dry-run
 *   node contracts/tools/safe-set-omb-airdrop.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { ethers } = require("./ethers-loader.cjs");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const OMB = "0x849195E35B62558436644262B568C3D1F9249Dc0";
const DEPLOY = path.resolve(__dirname, "../deployments/instant-claim.json");
const CHAIN_ID = 56;
const DOMAIN_SEPARATOR_TYPEHASH =
  "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH =
  "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";
const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc-dataseed2.binance.org",
];
const expand = (p) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);
const readKey = (f) => {
  const full = expand(f);
  if (!fs.existsSync(full)) throw new Error("no such key file: " + full);
  return "0x" + fs.readFileSync(full, "utf8").trim().replace(/^0x/, "");
};
function safeTxHashEip712({ safe, chainId, to, value, data, operation, nonce }) {
  const domainSeparator = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "uint256", "address"], [DOMAIN_SEPARATOR_TYPEHASH, chainId, safe])
  );
  const structHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "address", "uint256", "bytes32", "uint8", "uint256", "uint256", "uint256", "address", "address", "uint256"],
      [SAFE_TX_TYPEHASH, to, value, ethers.keccak256(data), operation, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce]
    )
  );
  return ethers.keccak256(ethers.concat([ethers.toBeHex(0x1901, 2), domainSeparator, structHash]));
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
  const doc = JSON.parse(fs.readFileSync(DEPLOY, "utf8"));
  const target = ethers.getAddress(doc.address);
  const dryRun = process.argv.includes("--dry-run");
  const wallets = ["~/.omc-keys/treasury-b.key", "~/.omc-keys/owner-a.key"].map((f) => new ethers.Wallet(readKey(f)));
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
  const omb = new ethers.Contract(OMB, ["function airdrop() view returns (address)", "function setAirdrop(address) external"], provider);
  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));
  const threshold = Number(await safe.getThreshold());
  const nonce = Number(await safe.nonce());
  const data = omb.interface.encodeFunctionData("setAirdrop", [target]);

  console.log("=== OMB.setAirdrop ===");
  console.log("  Safe        " + SAFE + "  (" + threshold + " of " + owners.length + ", nonce " + nonce + ")");
  console.log("  OMB         " + OMB);
  console.log("  current airdrop:", await omb.airdrop());
  console.log("  new airdrop    :", target);

  const onChain = await safe.getTransactionHash(OMB, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce);
  const local = safeTxHashEip712({ safe: SAFE, chainId: CHAIN_ID, to: OMB, value: 0, data, operation: 0, nonce });
  if (onChain.toLowerCase() !== local.toLowerCase()) throw new Error("Safe hash mismatch");
  console.log("  safeTxHash  " + onChain);
  const preimage = await safe.encodeTransactionData(OMB, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce);
  const sigs = wallets.map((w) => {
    const addr = ethers.getAddress(w.address);
    if (!owners.some((o) => o.toLowerCase() === addr.toLowerCase())) throw new Error("not a Safe owner: " + addr);
    const s = w.signingKey.sign(onChain);
    return { owner: addr, signature: "0x" + s.r.slice(2) + s.s.slice(2) + (s.v === 28 ? "1c" : "1b") };
  });
  sigs.sort((a, b) => (a.owner.toLowerCase() < b.owner.toLowerCase() ? -1 : 1));
  const blob = "0x" + sigs.map((s) => s.signature.slice(2).toLowerCase()).join("");
  await provider.call({ to: SAFE, data: safe.interface.encodeFunctionData("checkNSignatures", [onChain, preimage, blob, threshold]) });
  console.log("  signature bundle accepted");

  const sender = wallets[0].connect(provider);
  if (dryRun) { console.log("=== dry run: nothing was sent ==="); return; }
  const tx = await sender.sendTransaction({
    to: SAFE,
    data: safe.interface.encodeFunctionData("execTransaction", [OMB, 0, data, 0, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, blob]),
    gasPrice: ethers.parseUnits("0.1", "gwei"),
  });
  const rc = await tx.wait();
  console.log("  tx          " + rc.hash + " status " + rc.status);
  if (rc.status !== 1) throw new Error("transaction failed on chain");
  console.log("  OMB.airdrop now:", await omb.airdrop());
}
main().catch((e) => { console.error("FAILED:", e.shortMessage || e.message); process.exit(1); });
