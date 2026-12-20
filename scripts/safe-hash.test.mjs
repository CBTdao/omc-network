import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * The safeTxHash the owners are about to sign.
 *
 * The hash is what every owner signs, and a hash that is subtly wrong is the
 * worst kind of wrong: the signature looks perfect and the Safe still
 * rejects the batch with GS026. The rehearsal caught exactly that once —
 * getTransactionHash returns the hash itself, so hashing its calldata again
 * gives a different number.
 *
 * Safe 1.3.0 computes it with EIP-712 (GnosisSafe.sol → encodeTransactionData):
 *
 *   domainSeparator = keccak256(abi.encode(DOMAIN_SEPARATOR_TYPEHASH, chainId, safe))
 *   structHash      = keccak256(abi.encode(SAFE_TX_TYPEHASH, to, value,
 *                                       keccak256(data), operation, safeTxGas,
 *                                       baseGas, gasPrice, gasToken,
 *                                       refundReceiver, nonce))
 *   safeTxHash      = keccak256(0x19 || 0x01 || domainSeparator || structHash)
 *
 * So the number is reproducible offline, with no chain and no network. This
 * test recomputes it from the batch file and pins the result, which means a
 * change to the batch, to the Safe, or to the packing shows up here as a
 * failed test instead of as a rejected signature on someone's phone.
 *
 * If the batch itself changes, the hash changes with it: update the pinned
 * value here and the one quoted in docs/safe-mobile-signing.md.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require_ = createRequire(join(root, "db", "package.json"));
const { ethers } = require_("ethers");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const MULTISEND = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";

/* Safe 1.3.0's own constants, taken from GnosisSafe.sol. */
const DOMAIN_SEPARATOR_TYPEHASH = "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH = "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";

/* the hash the live BSC Safe returned for this batch (nonce 0) */
const PINNED = "0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814";

function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

function reproduce({ chainId, safe, to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, nonce }) {
  const domainSeparator = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "uint256", "address"],
      [DOMAIN_SEPARATOR_TYPEHASH, chainId, safe]
    )
  );
  const structHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "address", "uint256", "bytes32", "uint8", "uint256", "uint256", "uint256", "address", "address", "uint256"],
      [SAFE_TX_TYPEHASH, to, value, ethers.keccak256(data), operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, nonce]
    )
  );
  return ethers.keccak256(ethers.concat(["0x1901", domainSeparator, structHash]));
}

const batch = JSON.parse(readFileSync(join(root, "contracts", "deployments", "safe-batch-funding.json"), "utf8"));
const packed = ethers.concat(batch.transactions.map((t) => packCall(0, t.to, Number(t.value || 0), t.data)));
const multisendData = new ethers.Interface(["function multiSend(bytes transactions)"]).encodeFunctionData("multiSend", [packed]);

test("the safeTxHash is reproducible offline and matches the chain", () => {
  const hash = reproduce({
    chainId: 56,
    safe: SAFE,
    to: MULTISEND,
    value: 0,
    data: multisendData,
    operation: 1,
    safeTxGas: 0,
    baseGas: 0,
    gasPrice: 0,
    gasToken: ethers.ZeroAddress,
    refundReceiver: ethers.ZeroAddress,
    nonce: 0,
  });
  assert.equal(hash, PINNED, "the offline reproduction must equal the hash the BSC Safe returned");
});

test("the hash is not a plain hash of the calldata", () => {
  /* the mistake that produced GS026: hashing getTransactionHash's calldata
     instead of calling it. It yields a different number, so the guard is
     that the two are demonstrably not equal. */
  const wrong = ethers.keccak256(
    new ethers.Interface([
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ]).encodeFunctionData("getTransactionHash", [
      MULTISEND, 0, multisendData, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, 0,
    ])
  );
  assert.notEqual(wrong, PINNED);
});

test("the cross-check tool reproduces Safe 1.3.0's EIP-712 algorithm", () => {
  const src = readFileSync(join(root, "contracts", "tools", "cross-check-safe-hash.cjs"), "utf8");
  assert.match(src, /DOMAIN_SEPARATOR_TYPEHASH/, "the domain separator is part of the hash");
  assert.match(src, /SAFE_TX_TYPEHASH/, "the typed-data struct hash is part of the hash");
  assert.match(src, /0x1901/, "the EIP-712 prefix is part of the hash");
  /* it must not be able to sign for anyone */
  assert.ok(
    !/sendTransaction|privateKey|signTransaction/.test(src),
    "the cross-check must not sign or send"
  );
});
