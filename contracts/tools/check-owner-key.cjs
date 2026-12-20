#!/usr/bin/env node
/**
 * Check whether a key file can sign the funding batch, before anything is sent.
 *
 * The owner is on a phone. Exporting a private key from a wallet is a
 * step that can be done wrong: the wrong account can be exported, a key can
 * be pasted with a stray character, or the account can hold no BNB to pay
 * for the execution. Each of those is cheap to find out about here and
 * expensive to find out about on chain.
 *
 * This tool only reads. It never signs, never posts and never sends a
 * transaction. The key is read from a file and never printed.
 *
 *   node contracts/tools/check-owner-key.cjs --key-file <path>
 *
 * It answers four questions:
 *
 *   1. Which address does this key control?
 *   2. Is that address one of the Safe's owners?
 *   3. Has it already signed this batch?
 *   4. Does it hold enough BNB to pay for the execution?
 */

const path = require("node:path");
const fs = require("node:fs");

const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const MULTISEND_CALL_ONLY = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";
const TX_SERVICE = "https://api.safe.global/tx-service/bnb/api/v1";

const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

const args = process.argv.slice(2);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};

function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

async function connect() {
  let last;
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, 56, { staticNetwork: true });
      await p.getBlockNumber();
      return p;
    } catch (e) {
      last = e;
    }
  }
  throw last || new Error("no BSC node answered");
}

async function confirmations(hash) {
  const res = await fetch(
    TX_SERVICE + "/multisig-transactions/" + hash + "/confirmations/",
    { cache: "no-store", headers: { "Cache-Control": "no-cache" } }
  );
  if (!res.ok) return [];
  const d = await res.json();
  if (Array.isArray(d)) return d;
  return d && Array.isArray(d.results) ? d.results : [];
}

function readKeyFile(file) {
  const raw = fs.readFileSync(file, "utf8").trim();
  const hex = raw.startsWith("0x") ? raw.slice(2) : raw;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      "that file does not hold a 32-byte private key. It should be 64 hex " +
        "characters, optionally with 0x in front."
    );
  }
  return "0x" + hex;
}

async function main() {
  const file = val("--key-file") || val("--key");
  if (!file) {
    console.error("usage: node contracts/tools/check-owner-key.cjs --key-file <path>");
    process.exit(1);
  }
  if (!fs.existsSync(file)) {
    console.error("no such file: " + file);
    process.exit(1);
  }

  let key;
  try {
    key = readKeyFile(file);
  } catch (e) {
    console.error(String(e.message));
    process.exit(1);
  }

  const wallet = new ethers.Wallet(key);
  const address = ethers.getAddress(wallet.address);

  console.log("=== the key ===");
  console.log("  file      " + file);
  console.log("  address   " + address);

  const provider = await connect();
  const safe = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getThreshold() view returns (uint256)",
      "function getOwners() view returns (address[])",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ],
    provider
  );

  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));
  const threshold = Number(await safe.getThreshold());
  const nonce = Number(await safe.nonce());

  console.log("");
  console.log("=== the Safe ===");
  console.log("  address    " + SAFE);
  console.log("  threshold  " + threshold + " of " + owners.length);
  console.log("  nonce      " + nonce);
  owners.forEach((o, i) => console.log("  owner " + (i + 1) + "    " + o));

  const isOwner = owners.some((o) => o.toLowerCase() === address.toLowerCase());
  console.log("");
  if (!isOwner) {
    console.log("=== the verdict ===");
    console.log("  This key is NOT an owner of this Safe.");
    console.log("  A signature from it would be rejected, and nothing was signed or sent.");
    console.log("");
    console.log("  The key must control one of the three addresses above.");
    console.log("  If you exported it from a wallet, export the account that matches one of them.");
    process.exit(2);
  }

  const balance = await provider.getBalance(address);
  console.log("=== the verdict ===");
  console.log("  This key IS an owner of this Safe.");
  console.log("  balance    " + ethers.formatEther(balance) + " BNB");

  /* The batch it would sign. */
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const packed = ethers.concat(
    batch.transactions.map((t) => packCall(0, t.to, Number(t.value || 0), t.data))
  );
  const data = new ethers.Interface(["function multiSend(bytes transactions)"]).encodeFunctionData(
    "multiSend",
    [packed]
  );
  const hash = await safe.getTransactionHash(
    MULTISEND_CALL_ONLY, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );
  console.log("  safeTxHash " + hash);

  const sigs = await confirmations(hash);
  const already = sigs.map((c) => String(c.owner || "").toLowerCase());
  const mine = already.includes(address.toLowerCase());
  console.log("  signatures " + sigs.length + " of " + threshold + " already in");
  if (mine) {
    console.log("  this owner has already signed this batch.");
    console.log("  A second signature from the same owner does not count toward the threshold.");
  }

  if (balance === 0n) {
    console.log("");
    console.log("  This account holds no BNB, so it cannot pay for the execution.");
    console.log("  It can still sign; a different account can send the transaction.");
  }

  console.log("");
  console.log("  Nothing was signed and nothing was sent.");
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
