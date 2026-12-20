#!/usr/bin/env node
/**
 * Sign the funding batch with a second owner key and execute it.
 *
 * The batch is already in the Safe's queue with one owner signature on it.
 * What is missing is the second signature, and after that the execution.
 * Both can be done from a machine that holds the second owner's key: the
 * signature is posted to the Safe Transaction Service, and the batch is
 * then executed through Safe.execTransaction with both signatures
 * concatenated in ascending owner order.
 *
 * The point of this tool is that the owners do not have to. The Safe app is
 * heavy on a phone, and a signature that has to happen through a browser is
 * a signature that gets deferred. A key file on a workstation is the same
 * key, and it does the same thing, without the browser.
 *
 *   node contracts/tools/execute-safe-batch.cjs --key-file <path>
 *   node contracts/tools/execute-safe-batch.cjs --key-file <path> --dry-run
 *
 * Rules this tool follows, because they are the ones the Safe enforces:
 *
 *   - The key must be one of the Safe's owners, read from the chain.
 *   - The signature is over the Safe's own hash, read from the chain, and
 *     reproduced offline with Safe 1.3.0's EIP-712 before anything is sent.
 *   - Signatures are concatenated in ascending owner-address order. Safe
 *     rejects anything else with GS026.
 *   - The nonce is the Safe's current nonce. The batch is nonce 0 and the
 *     Safe has never executed, so a different nonce means a different
 *     transaction than the one that was reviewed.
 *   - Execution is a chain transaction, so it costs gas. The Safe holds no
 *     BNB: the account sending the execTransaction pays.
 *
 * The key is read from a file and never printed, never logged and never put
 * in a request body. Only the signature leaves this process.
 */

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const CHAIN_ID = 56;
const MULTISEND_CALL_ONLY = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";
const TX_SERVICE = "https://api.safe.global/tx-service/bnb/api/v1";

const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

/* Safe 1.3.0's constants, from GnosisSafe.sol. */
const DOMAIN_SEPARATOR_TYPEHASH =
  "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH =
  "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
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
  for (const url of RPCS) {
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

function loadKeyFile() {
  const p = val("--key-file", process.env.OMC_SAFE_OWNER_KEY_FILE || "");
  if (!p) {
    console.error("no key file given. Use --key-file <path> or OMC_SAFE_OWNER_KEY_FILE.");
    process.exit(2);
  }
  const full = p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
  if (!fs.existsSync(full)) {
    console.error("the key file does not exist: " + full);
    process.exit(2);
  }
  return fs.readFileSync(full, "utf8").trim();
}

/* What the service already holds for this transaction. */
async function confirmations(hash) {
  const res = await fetch(TX_SERVICE + "/multisig-transactions/" + hash + "/confirmations/", {
    cache: "no-store",
  });
  if (!res.ok) return [];
  const d = await res.json();
  if (Array.isArray(d)) return d;
  return (d && Array.isArray(d.results)) ? d.results : [];
}

async function main() {
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const txs = batch.transactions;
  const dryRun = has("--dry-run");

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
    ],
    provider
  );

  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));
  const threshold = Number(await safe.getThreshold());
  const nonce = Number(await safe.nonce());

  console.log("=== the Safe ===");
  console.log("  address    " + SAFE);
  console.log("  threshold  " + threshold + " of " + owners.length);
  console.log("  nonce      " + nonce);

  /* ---- the batch, packed exactly as it was reviewed ---- */
  const packed = ethers.concat(txs.map((t) => packCall(0, t.to, Number(t.value || 0), t.data)));
  const msIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const data = msIface.encodeFunctionData("multiSend", [packed]);

  const onChain = await safe.getTransactionHash(
    MULTISEND_CALL_ONLY, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );
  const local = safeTxHashEip712({
    safe: SAFE, chainId: CHAIN_ID, to: MULTISEND_CALL_ONLY,
    value: 0, data, operation: 1, nonce,
  });
  if (onChain.toLowerCase() !== local.toLowerCase()) {
    console.error("the Safe's hash and the local reproduction disagree. Refusing.");
    process.exit(1);
  }
  console.log("  safeTxHash " + onChain);
  console.log("  the Safe's own value and the local EIP-712 reproduction agree");

  /* The preimage is the bytes the owners actually signed. Safe's
     checkNSignatures takes the hash and the preimage separately, and the
     preimage is what an eth_sign-style signature is verified against. */
  const preimage = await safe.encodeTransactionData(
    MULTISEND_CALL_ONLY, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );

  /* ---- the key ---- */
  const key = loadKeyFile();
  const wallet = new ethers.Wallet(key);
  const signerAddress = ethers.getAddress(wallet.address);
  if (!owners.some((o) => o.toLowerCase() === signerAddress.toLowerCase())) {
    console.error("this key is not an owner of the Safe. Refusing.");
    process.exit(1);
  }
  const balance = await provider.getBalance(signerAddress);
  console.log("");
  console.log("=== the signer ===");
  console.log("  address    " + signerAddress);
  console.log("  balance    " + ethers.formatEther(balance) + " BNB");
  if (balance === 0n) {
    console.error("this account holds no BNB, so it cannot pay for the execution.");
    process.exit(1);
  }

  /* ---- what is already signed ---- */
  const existing = await confirmations(onChain);
  console.log("");
  console.log("=== the signatures already in ===");
  for (const c of existing) console.log("  " + c.owner + "  " + (c.signatureType || "EOA"));
  const already = existing.map((c) => c.owner.toLowerCase());
  const have = owners.filter((o) => already.includes(o.toLowerCase()));
  console.log("  " + have.length + " of " + threshold + " signatures present");

  /* ---- the second signature ---- */
  const signature = await wallet.signingKey.sign(onChain);
  const compact =
    "0x" + signature.r.slice(2) + signature.s.slice(2) +
    (signature.v === 28 ? "1c" : "1b");

  console.log("");
  console.log("=== the signature ===");
  console.log("  collected from " + signerAddress);

  if (dryRun) {
    console.log("");
    console.log("=== dry run ===");
    console.log("  would POST the signature to " + TX_SERVICE);
    console.log("  would then call Safe.execTransaction on BSC");
    console.log("  nothing was sent.");
    return;
  }

  /* Post it. The service checks the signer against the on-chain owner list
     and the signature against this hash, so a wrong signature is rejected
     there rather than on chain. */
  console.log("");
  console.log("=== posting the signature ===");
  const res = await fetch(
    TX_SERVICE + "/multisig-transactions/" + onChain + "/confirmations/",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signature: compact }),
    }
  );
  if (!res.ok) {
    const body = await res.text();
    console.error("the service refused the signature (" + res.status + "):");
    console.error(body.slice(0, 400));
    process.exit(1);
  }
  console.log("  accepted");

  const after = await confirmations(onChain);
  const signers = after.map((c) => c.owner.toLowerCase());
  const unique = [...new Set(signers)];
  console.log("  " + unique.length + " of " + threshold + " signatures now present");

  if (unique.length < threshold) {
    console.log("");
    console.log("The multisig is still short of a signature. Nothing was executed.");
    return;
  }

  /* ---- execute ---- */
  /* Safe wants the signatures in ascending owner-address order, whatever
     order they were collected in. */
  const all = [];
  for (const c of after) {
    if (all.some((s) => s.owner.toLowerCase() === c.owner.toLowerCase())) continue;
    all.push({ owner: ethers.getAddress(c.owner), signature: c.signature });
  }
  all.sort((a, b) => (a.owner.toLowerCase() < b.owner.toLowerCase() ? -1 : 1));

  /* The service stores each signature as {r}{s}{v} — 65 bytes, v last.
     That is exactly the layout Safe's signatureSplit reads, so the
     signatures go into the blob unchanged. An earlier version of this
     script rewrote the byte order and every execution failed with GS026;
     the layout is verified against the contract's own decoder below. */
  const blob = "0x" + all
    .map((s) => s.signature.replace(/^0x/, "").toLowerCase())
    .join("");

  /* Check the blob against the contract's own decoder before it is sent.
     Safe 1.3.0's signatureSplit reads {r}{s}{v}, and checkNSignatures
     reverts with GS026 if the order is wrong or a signer is not an owner.
     An eth_call costs nothing, so a wrong blob is caught here rather than
     in a transaction that costs gas and does nothing.
     The function returns nothing, so it is called through a raw eth_call:
     ethers would try to decode a bool that is not there. */
  const checker = new ethers.Interface([
    "function checkNSignatures(bytes32 dataHash, bytes data, bytes signatures, uint256 requiredSignatures) view",
  ]);
  try {
    await provider.call({
      to: SAFE,
      data: checker.encodeFunctionData("checkNSignatures", [
        onChain, preimage, blob, threshold,
      ]),
    });
    console.log("  the contract accepts this signature bundle");
  } catch (e) {
    console.error("the contract does not accept this signature bundle:");
    console.error("  " + String(e.reason || e.shortMessage || e.message).slice(0, 200));
    console.error("  nothing was sent.");
    process.exit(1);
  }

  console.log("");
  console.log("=== executing ===");
  console.log("  signatures in ascending owner order:");
  for (const s of all) console.log("    " + s.owner);

  const connected = wallet.connect(provider);
  const tx = await connected.sendTransaction({
    to: SAFE,
    data: safe.interface.encodeFunctionData("execTransaction", [
      MULTISEND_CALL_ONLY,
      0,
      data,
      1,
      0,
      0,
      0,
      ethers.ZeroAddress,
      ethers.ZeroAddress,
      blob,
    ]),
  });
  const rc = await tx.wait();
  console.log("  transaction " + rc.hash);
  console.log("  gas " + rc.gasUsed + ", status " + rc.status);
  if (rc.status !== 1) {
    console.error("the transaction failed on chain.");
    process.exit(1);
  }

  console.log("");
  console.log("=== the end state ===");
  const token = new ethers.Contract(
    "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B",
    ["function balanceOf(address o) view returns (uint256)"],
    provider
  );
  const staking = new ethers.Contract(
    "0x4349e4011425Bcc68582021E848f75368cFe4287",
    [
      "function rewardLiquidity() view returns (uint256)",
      "function market() view returns (address)",
    ],
    provider
  );
  const referral = new ethers.Contract(
    "0x849195E35B62558436644262B568C3D1F9249Dc0",
    ["function airdrop() view returns (address)"],
    provider
  );
  console.log("  staking.rewardLiquidity " + ethers.formatEther(await staking.rewardLiquidity()) + " OMC");
  console.log("  staking.market()        " + (await staking.market()));
  console.log("  referral.airdrop()      " + (await referral.airdrop()));
  console.log("  Safe OMC balance        " + ethers.formatEther(await token.balanceOf(SAFE)) + " OMC");
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
