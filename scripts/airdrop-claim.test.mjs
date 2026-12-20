#!/usr/bin/env node
/**
 * Guards for the on-chain claim path: website/assets/js/airdrop-claim.js and
 * website/api/airdrop/proof.js.
 *
 * The browser has no ABI library, so the page hand-encodes the claim calldata.
 * Hand-encoding is exactly the kind of code that looks right and is wrong: a
 * misplaced offset still produces a well-formed hex string, and the failure only
 * shows up as a reverted transaction after the user has paid gas. So every
 * selector and the whole calldata are re-derived here with ethers against the
 * real signature, and the file fails the build if they drift.
 *
 * Also pinned:
 *   - the chain is 56 (mainnet). A claim sent to testnet 97 reverts on a
 *     contract that does not exist there, and the fee is gone with it.
 *   - the contract and token addresses match website/airdrop.json, so the feed
 *     an aggregator reads and the transaction a user signs cannot disagree.
 *   - whatever tree is published in the API module still verifies.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { checkLedger } from "./airdrop-ledger.mjs";

const require = createRequire(import.meta.url);
const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const WEB = ROOT + "website";

function loadEthers() {
  for (const base of [import.meta.url, path.resolve("db", "package.json")]) {
    try {
      return createRequire(base)("ethers");
    } catch {}
  }
  throw new Error("ethers not resolvable — run `npm install` in db/");
}
const { ethers } = loadEthers();

/* The claim module is a browser IIFE. Give it the two globals it touches at load
   time and read the object it publishes. */
function loadClaimModule() {
  const src = readFileSync(WEB + "/assets/js/airdrop-claim.js", "utf8");
  const win = {};
  const doc = { addEventListener() {} };
  const noFetch = () => Promise.reject(new Error("no network in tests"));
  new Function("window", "document", "fetch", src)(win, doc, noFetch);
  return { claim: win.OMCClaim, win };
}

const { claim, win } = loadClaimModule();
const feed = JSON.parse(readFileSync(WEB + "/airdrop.json", "utf8"));

/* ------------------------------ selectors ------------------------------ */

const SIGNATURES = {
  claim: "claim(uint256,uint256,bytes32[])",
  claimed: "claimed(address)",
  merkleRoot: "merkleRoot()",
  poolRemaining: "poolRemaining()",
};

test("every hard-coded selector is keccak256(signature)[0..4]", () => {
  for (const [key, sig] of Object.entries(SIGNATURES)) {
    assert.equal(claim.sel[key], ethers.id(sig).slice(0, 10), `${key} selector drifted from ${sig}`);
  }
});

test("the summary API reads the pool with the same poolRemaining() selector", () => {
  const summary = readFileSync(WEB + "/api/airdrop/summary.js", "utf8");
  assert.ok(summary.includes(`"${claim.sel.poolRemaining}"`), "summary.js POOL_REMAINING_SEL drifted");
});

/* ------------------------------ calldata ------------------------------ */

test("claim calldata is byte-identical to ethers ABI encoding", () => {
  const iface = new ethers.Interface([
    "function claim(uint256 entries, uint256 frozenEntries, bytes32[] proof) payable returns (uint256)",
  ]);
  const proof = [
    "0x" + "11".repeat(32),
    "0x" + "aa".repeat(32),
    "0x" + "00".repeat(32),
    "0x" + "ff".repeat(32),
  ];
  const cases = [
    [5, 5, proof],
    [1, 10, proof],
    [10, 10, []],
    [3, 7, [proof[1]]],
  ];
  for (const [entries, frozen, p] of cases) {
    const mine = claim.encodeClaim(entries, frozen, p).toLowerCase();
    const theirs = iface.encodeFunctionData("claim", [entries, frozen, p]).toLowerCase();
    assert.equal(mine, theirs, `encoding mismatch for ${entries}/${frozen} with ${p.length} proof nodes`);
  }
});

test("an empty proof still encodes the array head and length", () => {
  const data = claim.encodeClaim(5, 5, []);
  assert.equal(data.length, 2 + 8 + 64 * 4, "selector + 3 head words + array length, nothing more");
  /* selector(4B) + entries + frozen + offset(0x60) + length(0) */
  assert.equal(data.slice(2 + 8 + 192, 2 + 8 + 256), "0".repeat(64), "length word must be zero");
});

/* ------------------------------ wiring ------------------------------ */

test("the claim path targets mainnet, not testnet", () => {
  assert.equal(claim.config.chainId, 56);
  assert.equal(claim.config.chainHex, "0x38");
  assert.equal(feed.airdrop.chainId, 56, "the published feed must agree with the page");
  assert.ok(claim.config.explorer.startsWith("https://bscscan.com"));
});

test("the contract and token addresses match website/airdrop.json", () => {
  assert.equal(
    "claimContract" in feed.airdrop,
    true,
    "airdrop.json must publish the claim contract field, even while it is null"
  );
  const published = feed.airdrop.claimContract;
  assert.equal(
    claim.config.airdrop,
    published,
    "the page and the machine-readable feed must name the same claim contract"
  );
  if (published !== null) assert.match(published, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(claim.config.token.toLowerCase(), String(feed.airdrop.tokenAddress).toLowerCase());
});

test("nothing is sent before the contract exists", async () => {
  /* NOT_DEPLOYED is a hard stop, not a fallback: an eth_sendTransaction to
     address(0) still charges gas and pays nobody. A wallet is connected here on
     purpose, so the guard being tested is the deployment check and not the
     session check. */
  if (claim.isDeployed()) return;
  const sent = [];
  win.OMCWallet = {
    address: () => "0x1111111111111111111111111111111111111111",
    provider: () => ({ request: (args) => { sent.push(args); return Promise.resolve("0x"); } }),
  };
  const res = await claim.claim();
  assert.equal(res.ok, false);
  assert.equal(res.code, "NOT_DEPLOYED");
  assert.equal(sent.length, 0, "no RPC call may be made before the contract exists");
});

test("a malformed address never reaches the network", async () => {
  const res = await claim.proof("0xnothex");
  assert.equal(res.ok, false);
  assert.equal(res.code, "BAD_ADDRESS");
});

/* ------------------------------ published tree ------------------------------ */

test("the tree published to /api/airdrop/proof verifies end to end", () => {
  const ledger = require(WEB + "/api/_lib/ledger.generated.js");
  if (!ledger.root) {
    /* Legitimate state before the first freeze — and the endpoint answers
       LEDGER_NOT_PUBLISHED, which is the truth. */
    assert.equal(ledger.generatedAt, null);
    assert.deepEqual(ledger.claims, {});
    return;
  }
  assert.match(String(ledger.root), /^0x[0-9a-f]{64}$/i);
  const res = checkLedger({
    root: ledger.root,
    claims: ledger.claims,
    totals: {
      totalEntries: ledger.totalEntries,
      totalOmc: ledger.totalEntries * ledger.perEntry,
    },
  });
  assert.ok(res.ok, `published tree does not verify: ${res.problems.join("; ")}`);
  assert.equal(res.wallets, ledger.wallets, "wallet count must match the published module");
});
