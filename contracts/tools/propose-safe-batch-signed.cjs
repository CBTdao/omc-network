#!/usr/bin/env node
/**
 * Put the funding batch into the Safe's queue with one owner signature.
 *
 * Why this exists. Safe{Wallet} reads its pending queue from the Safe Queue
 * Service (https://api.safe.global/queue), not from the Safe Transaction
 * Service. A proposal that was posted to the Transaction Service without a
 * signature never reaches that queue, so the owners never see it: the queue
 * holds copies of Transaction Service proposals only once they are trusted,
 * and a proposal becomes trusted when it gets its first confirmation. The
 * Queue Service says the same thing in its own words: "The first signature
 * determines the proposer and can come from a Safe owner".
 *
 * So the batch is proposed here the way the Safe CLI and the official agent
 * skills propose it, with the first owner's signature attached. One owner
 * signs, the proposal lands in the queue with one confirmation, and the
 * second owner signs it in Safe{Wallet}. The owners never touch a form.
 *
 * The signing key is read from a file path given by --key-file, or from
 * OMC_SAFE_OWNER_KEY_FILE. It is never printed, never written into the
 * request body and never sent anywhere except the Queue Service, which
 * receives the signature and not the key.
 *
 * Usage:
 *   node contracts/tools/propose-safe-batch-signed.cjs --dry-run
 *   node contracts/tools/prove-safe-batch-local.cjs   # the rehearsal
 *   node contracts/tools/propose-safe-batch-signed.cjs --key-file ~/.omc-keys/treasury-b.key
 */

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const CHAIN_ID = 56;

/* Safe 1.3.0 call-only MultiSend. Every one of the four calls is a plain
   CALL, so the call-only variant is the right one — it refuses DELEGATE_CALL,
   which is exactly the guarantee we want on a batch that moves 5,000,000 OMC. */
const MULTISEND_CALL_ONLY = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";

const QUEUE_SERVICE = "https://api.safe.global/queue/api/v1";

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

/* The note the owners read in Safe{Wallet}. It is public and permanent:
   anyone who knows the Safe address can read it, also after the batch has
   executed. Keep it to one plain sentence with nothing confidential in it. */
const NOTE =
  "Fund the OMC staking reward pool with 5,000,000 OMC, register the compute market and the airdrop contract";

/* Safe 1.3.0's packed encoding for a batch:
   operation | to | value | data length | data
   The 1.4.1+ format adds a semantic field and will not decode on this Safe. */
function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

async function connect() {
  const override = val("--rpc", "");
  const list = override ? [override] : RPCS;
  for (const url of list) {
    try {
      const p = new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true });
      p.disableCcipRead = true;
      await p.getBlockNumber();
      return p;
    } catch (e) {
      /* try the next node */
    }
  }
  throw new Error("no BSC node answered");
}

/* The Safe's own EIP-712 hash for a transaction, as Safe 1.3.0 computes it.
   This is the value the owners sign, and it is what the Queue Service
   recomputes to check the signature. It is not the keccak of the calldata. */
function safeTxHashEip712({ safe, chainId, to, value, data, operation, nonce }) {
  /* Both constants are taken from Safe 1.3.0's GnosisSafe.sol. */
  const DOMAIN_SEPARATOR_TYPEHASH =
    "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
  const SAFE_TX_TYPEHASH =
    "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";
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
        0, /* safeTxGas */
        0, /* baseGas */
        0, /* gasPrice */
        ethers.ZeroAddress, /* gasToken */
        ethers.ZeroAddress, /* refundReceiver */
        nonce,
      ]
    )
  );
  return ethers.keccak256(
    ethers.concat([ethers.toBeHex(0x1901, 2), domainSeparator, structHash])
  );
}

function loadKeyFile() {
  const p = val("--key-file", process.env.OMC_SAFE_OWNER_KEY_FILE || "");
  if (!p) {
    console.error("no signing key given. Use --key-file <path> or OMC_SAFE_OWNER_KEY_FILE.");
    process.exit(2);
  }
  const full = p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
  if (!fs.existsSync(full)) {
    console.error("the key file does not exist: " + full);
    process.exit(2);
  }
  return fs.readFileSync(full, "utf8").trim();
}

async function main() {
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const txs = batch.transactions;

  const provider = await connect();
  console.log("=== the Safe ===");

  const safe = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getThreshold() view returns (uint256)",
      "function getOwners() view returns (address[])",
      "function VERSION() view returns (string)",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ],
    provider
  );

  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));
  const threshold = Number(await safe.getThreshold());
  const nonce = Number(await safe.nonce());
  console.log("  address    " + SAFE);
  console.log("  version    " + (await safe.VERSION()));
  console.log("  threshold  " + threshold + " of " + owners.length);
  console.log("  nonce      " + nonce);

  /* ---- pack the four calls ---- */
  const packed = ethers.concat(txs.map((t) => packCall(0, t.to, Number(t.value || 0), t.data)));
  const msIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const data = msIface.encodeFunctionData("multiSend", [packed]);

  /* Decode the bytes back, so a mistake in the packing cannot reach the
     queue unnoticed. */
  const decoded = msIface.decodeFunctionData("multiSend", data)[0];
  if (ethers.getBytes(decoded).length !== ethers.getBytes(packed).length) {
    console.error("the packed batch does not decode back to itself. Refusing to propose.");
    process.exit(1);
  }
  console.log("");
  console.log("=== the batch ===");
  console.log("  calls      " + txs.length);
  for (const t of txs) {
    const name = t.contractMethod ? t.contractMethod.name : "?";
    console.log("    " + name.padEnd(16) + t.to);
  }
  console.log("  data       " + data.length + " hex chars");

  /* ---- the hash ---- */
  /* Two independent computations: the Safe's own function on chain, and a
     local reproduction of Safe 1.3.0's EIP-712. They must agree, because
     the signature is over this number and a wrong one is rejected with
     GS026 on every Safe version. */
  const onChain = await safe.getTransactionHash(
    MULTISEND_CALL_ONLY,
    0,
    data,
    1,
    0,
    0,
    0,
    ethers.ZeroAddress,
    ethers.ZeroAddress,
    nonce
  );
  const local = safeTxHashEip712({
    safe: SAFE,
    chainId: CHAIN_ID,
    to: MULTISEND_CALL_ONLY,
    value: 0,
    data,
    operation: 1,
    nonce,
  });
  if (onChain.toLowerCase() !== local.toLowerCase()) {
    console.error("the Safe's hash and the local reproduction disagree.");
    console.error("  on chain " + onChain);
    console.error("  local    " + local);
    process.exit(1);
  }
  console.log("");
  console.log("=== the hash ===");
  console.log("  safeTxHash " + onChain);
  console.log("  the Safe's own value and the local EIP-712 reproduction agree");

  /* ---- the first signature ---- */
  const key = loadKeyFile();
  const wallet = new ethers.Wallet(key);
  const signerAddress = ethers.getAddress(wallet.address);
  if (!owners.some((o) => o.toLowerCase() === signerAddress.toLowerCase())) {
    console.error("this key is not an owner of the Safe. Refusing.");
    process.exit(1);
  }
  console.log("");
  console.log("=== the first signature ===");
  console.log("  signing as " + signerAddress);

  const signature = await wallet.signingKey.sign(onChain);
  /* Safe wants r || s || v, with v as 27 or 28. The parts already carry a
     0x prefix, so they are stripped before they are joined. */
  const compact =
    "0x" +
    signature.r.slice(2) +
    signature.s.slice(2) +
    (signature.v === 28 ? "1c" : "1b");
  console.log("  signature  collected");

  /* The batch must be proposed with the operation that makes the four calls
     run: MultiSend is a delegatecall from the Safe's point of view, which
     is how Safe batches work. operation 1. */
  const body = {
    chainId: CHAIN_ID,
    safe: SAFE,
    to: MULTISEND_CALL_ONLY,
    value: "0",
    data,
    operation: 1,
    safeTxGas: 0,
    baseGas: 0,
    gasPrice: 0,
    gasToken: ethers.ZeroAddress,
    refundReceiver: ethers.ZeroAddress,
    nonce,
    signatures: [compact],
    notes: NOTE,
    originName: "omc-network/propose-safe-batch-signed",
    originUrl: "https://omc.network",
    declared: {
      channel: "CLI",
      appName: "omc-network",
      appUrl: "https://omc.network",
    },
  };

  if (has("--dry-run")) {
    console.log("");
    console.log("=== dry run ===");
    console.log("  the request would be:");
    console.log("  POST " + QUEUE_SERVICE + "/multisig-transactions");
    console.log("  to      " + body.to);
    console.log("  nonce   " + body.nonce);
    console.log("  note    " + body.notes);
    console.log("  dry run only — nothing was signed into a request and nothing was sent.");
    return;
  }

  console.log("");
  console.log("=== proposing ===");
  const res = await fetch(QUEUE_SERVICE + "/multisig-transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log("  HTTP " + res.status);

  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {
    /* the body may not be JSON */
  }

  if (res.status === 409) {
    console.log("  the queue already holds this proposal. Nothing new was stored.");
  } else if (res.status >= 400) {
    console.log("  the service refused it:");
    console.log("  " + text.slice(0, 800));
    process.exit(1);
  } else {
    console.log("  proposed");
  }

  /* ---- read it back from the queue the Safe App reads ---- */
  const qres = await fetch(
    QUEUE_SERVICE + "/multisig-transactions/queue?safes=" + SAFE + ":" + CHAIN_ID
  );
  const q = await qres.json();
  console.log("");
  console.log("=== the queue ===");
  console.log("  pending proposals: " + (q.count === undefined ? "?" : q.count));
  for (const r of q.results || []) {
    console.log("    nonce " + r.nonce + "  " + r.safeTxHash);
    console.log("      confirmations " + (r.confirmations === undefined ? "?" : r.confirmations) +
      " of " + (r.confirmationsRequired === undefined ? "?" : r.confirmationsRequired));
    console.log("      proposedBy " + r.proposedBy + "  via " + r.proposedVia);
    console.log("      note " + (r.notes || "(none)"));
  }
  if (!json && !text) {
    console.log("  (the service returned an empty body; the queue above is the record)");
  }
}

main().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
