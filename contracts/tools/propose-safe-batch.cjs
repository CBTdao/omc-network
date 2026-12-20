#!/usr/bin/env node
/**
 * Assemble the four owner calls into one MultiSend transaction and, if a
 * transaction-service key is available, propose it to the Safe so the owners
 * only have to sign.
 *
 * What this does NOT do: sign anything, send anything on-chain, or touch a
 * private key. The Safe is 2-of-3; the signatures are the owners' to give.
 * A proposal is just a row in the Safe's queue — it cannot move a token
 * until two owners confirm it.
 *
 * The MultiSend encoding here is the packed one from Safe 1.3.0:
 *   operation (1 byte) | to (20) | value (32) | data length (32) | data
 * The 1.4.1+ format adds a semantic field and will not decode on this Safe.
 *
 * Usage:
 *   node contracts/tools/propose-safe-batch.cjs --dry-run
 *   node contracts/tools/propose-safe-batch.cjs --funding 5000000 --propose
 */

const path = require("node:path");
const fs = require("node:fs");

const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";

/* Safe 1.3.0 call-only MultiSend. Every one of the four calls is a plain
   CALL, so the call-only variant is the right one — it refuses DELEGATE_CALL,
   which is exactly the guarantee we want on a batch that moves 5,000,000 OMC. */
const MULTISEND_CALL_ONLY = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";

const TX_SERVICE = "https://api.safe.global/tx-service/bnb/api/v1";

/* Public BSC nodes, tried in order. A single flaky endpoint on the day the
   owners sign would be a bad way to lose an afternoon. */
const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.ninicoin.io",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};

/* Connect to the first node that answers, so one dead endpoint does not
   stop the run. */
async function connect() {
  const override = val("--rpc", "");
  const list = override ? [override] : RPCS;
  for (const url of list) {
    try {
      const p = new ethers.JsonRpcProvider(url, 56, { staticNetwork: true });
      p.disableCcipRead = true;
      const n = await p.getBlockNumber();
      console.log("  connected to " + url + " (block " + n + ")");
      return p;
    } catch (e) {
      console.log("  " + url + " did not answer, trying the next one");
    }
  }
  throw new Error("no BSC node answered");
}

/**
 * Pack one call the way Safe 1.3.0's MultiSend expects.
 */
function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation)); // 1 byte
  const addr = ethers.hexlify(ethers.getAddress(to)); // 20 bytes
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32)); // 32 bytes
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32)); // 32 bytes
  return ethers.concat([op, addr, v, len, data]);
}

function readBatch() {
  if (!fs.existsSync(BATCH_FILE)) {
    throw new Error(
      "batch file not found: " + BATCH_FILE + "\nrun: node contracts/tools/make-safe-batch.cjs --funding 5000000"
    );
  }
  return JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
}

async function main() {
  const batch = readBatch();
  const txs = batch.transactions;

  if (txs.length !== 4) {
    throw new Error("expected 4 calls in the batch file, found " + txs.length);
  }

  /* order matters: approve has to land before fundRewards */
  const names = txs.map((t) => t.contractMethod.name);
  const ai = names.indexOf("approve");
  const fi = names.indexOf("fundRewards");
  if (ai === -1 || fi === -1 || ai > fi) {
    throw new Error("approve must come before fundRewards in " + names.join(", "));
  }

  const packed = ethers.concat(
    txs.map((t) => packCall(0, t.to, Number(t.value || 0), t.data))
  );

  const multisendData = ethers.concat([
    ethers.id("multiSend(bytes)").slice(0, 10),
    ethers.AbiCoder.defaultAbiCoder().encode(["bytes"], [packed]),
  ]);

  const provider = await connect();

  const safeContract = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getThreshold() view returns (uint256)",
      "function getOwners() view returns (address[])",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ],
    provider
  );
  const nonce = Number(await safeContract.nonce());

  const tx = {
    to: MULTISEND_CALL_ONLY,
    value: 0,
    data: multisendData,
    operation: 1, // DELEGATE_CALL — how a Safe calls MultiSend
    safeTxGas: 0,
    baseGas: 0,
    gasPrice: 0,
    gasToken: ethers.ZeroAddress,
    refundReceiver: ethers.ZeroAddress,
    nonce,
  };

  /* The hash has to be the Safe's own number. Reproducing it locally works
     only if every field matches the Safe's encoding exactly, and getting
     that wrong produces a hash that is subtly different from the one the
     Safe computes — every signature then gets rejected with GS026. The
     Safe will tell us the right one, so we ask it. */
  const hash = await safeContract.getTransactionHash(
    tx.to,
    tx.value,
    tx.data,
    tx.operation,
    tx.safeTxGas,
    tx.baseGas,
    tx.gasPrice,
    tx.gasToken,
    tx.refundReceiver,
    tx.nonce
  );

  console.log("=== the assembled batch ===");
  console.log("  Safe        ", SAFE);
  console.log("  MultiSend   ", MULTISEND_CALL_ONLY, "(1.3.0 call-only)");
  console.log("  nonce       ", nonce);
  console.log("  calls       ", names.join(" -> "));
  console.log("  data length ", (multisendData.length - 2) / 2, "bytes");
  console.log("  safeTxHash  ", hash);
  console.log("");

  /* unpack it again from the bytes we just produced: the encoding has to
     round-trip, or the Safe UI will show garbage instead of four calls */
  console.log("=== round-trip check (decoding what we just build) ===");
  let offset = 0;
  const multisendIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const inner = multisendIface.decodeFunctionData("multiSend", multisendData)[0];
  const ib = ethers.getBytes(inner);
  let ok = true;
  for (const t of txs) {
    const op = ib[offset];
    const to = ethers.getAddress(ethers.hexlify(ib.slice(offset + 1, offset + 21)));
    const value = BigInt(ethers.hexlify(ib.slice(offset + 21, offset + 53)));
    const dlen = Number(BigInt(ethers.hexlify(ib.slice(offset + 53, offset + 85))));
    const data = ethers.hexlify(ib.slice(offset + 85, offset + 85 + dlen));
    const match =
      op === 0 &&
      to.toLowerCase() === t.to.toLowerCase() &&
      value === BigInt(t.value || 0) &&
      data.toLowerCase() === (t.data || "0x").toLowerCase();
    console.log(
      "  " + (match ? "OK  " : "FAIL") + " " + t.contractMethod.name +
      " -> " + to + " value=" + value + " datalen=" + dlen
    );
    if (!match) ok = false;
    offset += 85 + dlen;
  }
  if (offset !== ib.length) {
    console.log("  FAIL trailing bytes: consumed " + offset + " of " + ib.length);
    ok = false;
  }
  if (!ok) {
    console.log("\nencoding does not round-trip — refusing to propose");
    process.exit(1);
  }
  console.log("  all four calls decode back exactly");
  console.log("");

  if (has("--dry-run") || !has("--propose")) {
    console.log("dry run only — nothing was sent. Re-run with --propose to create the queue entry.");
    console.log("to propose you need a transaction-service key:");
    console.log("  SAFE_TX_SERVICE_KEY=... node contracts/tools/propose-safe-batch.cjs --propose");
    return;
  }

  const key = process.env.SAFE_TX_SERVICE_KEY;
  if (!key) {
    console.log("SAFE_TX_SERVICE_KEY is not set — cannot propose.");
    console.log("Get a free key at https://app.safe.global/settings/api-keys (the service needs one for writes).");
    return;
  }

  const owner = val("--sender", "");
  const owners = await safeContract.getOwners();
  if (!owner) {
    console.log("pass --sender <address> — one of the Safe owners:");
    owners.forEach((o) => console.log("  " + o));
    return;
  }
  if (!owners.some((o) => o.toLowerCase() === owner.toLowerCase())) {
    throw new Error(owner + " is not an owner of this Safe");
  }

  const body = {
    safe: SAFE,
    to: tx.to,
    value: String(tx.value),
    data: tx.data,
    operation: tx.operation,
    safeTxGas: tx.safeTxGas,
    baseGas: tx.baseGas,
    gasPrice: tx.gasPrice,
    gasToken: tx.gasToken,
    refundReceiver: tx.refundReceiver,
    nonce: tx.nonce,
    contractTransactionHash: hash,
    sender: ethers.getAddress(owner),
    origin: JSON.stringify({ source: "omc-network/propose-safe-batch" }),
  };

  console.log("proposing to " + TX_SERVICE);
  const res = await fetch(TX_SERVICE + "/safes/" + SAFE + "/multisig-transactions/", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log("HTTP " + res.status);
  console.log(text.slice(0, 1200));
  if (!res.ok) process.exit(1);
  console.log("\nproposed. open the Safe on your phone — the batch is in the queue, ready to sign.");
}

main().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
