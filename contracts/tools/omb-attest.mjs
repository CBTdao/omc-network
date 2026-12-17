#!/usr/bin/env node
/**
 * OMB referral attestation signer (off-chain).
 *
 * The signer key lives ONLY in contracts/.omb-signer.key (git-ignored) and
 * NEVER in the browser, the Vercel runtime or the repo. This tool turns a
 * verified (inviter, invitee) pair into the 65-byte ECDSA attestation that
 * OMCReferral.reward() / rewardBatch() require.
 *
 * It does NOT decide whether a referral is valid. The caller (service or
 * keeper) must first check BOTH:
 *   1. the invite relation in airdrop_entries.referrer (off-chain), and
 *   2. claimed[invitee] > 0 on the OMC airdrop contract (on chain).
 * This tool only signs what it is told after those checks pass.
 *
 * Usage (imported):
 *   import { attest, digestFor, loadSigner } from "./omb-attest.mjs";
 *   const { signature, digest } = await attest(inviter, invitee);
 *
 * Usage (CLI, for manual verification only):
 *   node contracts/tools/omb-attest.mjs 0xInviter 0xInvitee
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// NODE_PATH is not honoured by ESM imports; load ethers through CommonJS.
const require = createRequire(import.meta.url);
const { Wallet, solidityPackedKeccak256, getBytes, verifyMessage } = require("ethers");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KEY_FILE = path.resolve(HERE, "..", ".omb-signer.key");
const RECORD = path.resolve(HERE, "..", "deployments", "omb-mainnet.json");

export const CHAIN_ID = 56;
export function ombAddress() {
  return JSON.parse(fs.readFileSync(RECORD, "utf8")).address;
}

export function loadSigner() {
  if (!fs.existsSync(KEY_FILE)) throw new Error("missing contracts/.omb-signer.key");
  return new Wallet(fs.readFileSync(KEY_FILE, "utf8").trim());
}

/** Mirrors OMCReferral._digest() exactly: personal-sign of the packed tuple. */
export function digestFor(inviter, invitee, contract = ombAddress(), chainId = CHAIN_ID) {
  const structHash = solidityPackedKeccak256(
    ["uint256", "address", "address", "address"],
    [chainId, contract, inviter, invitee]
  );
  return structHash;
}

export async function attest(inviter, invitee, contract = ombAddress(), chainId = CHAIN_ID) {
  const wallet = loadSigner();
  const structHash = digestFor(inviter, invitee, contract, chainId);
  // ethers' signMessage applies the "\x19Ethereum Signed Message:\n32"
  // prefix, matching the Solidity _digest() wrapper.
  const signature = await wallet.signMessage(getBytes(structHash));
  return { signature, digest: structHash, signer: wallet.address, contract, chainId };
}

/** Verify an attestation off chain — used by guard tests and the keeper. */
export function recoverSigner(digest, signature) {
  return verifyMessage(getBytes(digest), signature);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [inviter, invitee] = process.argv.slice(2);
  if (!inviter || !invitee) {
    console.error("usage: node omb-attest.mjs 0xInviter 0xInvitee");
    process.exit(1);
  }
  attest(inviter, invitee)
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
