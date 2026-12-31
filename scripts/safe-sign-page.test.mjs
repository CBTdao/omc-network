import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createRequire } from "node:module";

/**
 * The one-tap signing page the owners open on their phones.
 *
 * The Safe app is heavy, and in a wallet's in-app browser on a phone it
 * crawls. This page replaces it: one static file, the batch already written
 * into it, no framework. It asks the wallet for one signature and hands the
 * signature to the Safe Transaction Service.
 *
 * The failure this guards against is not a crash. It is a page that looks
 * right and signs the wrong number. The Safe checks the signature against
 * the digest it computes itself, so a mismatch does not fail here — it fails
 * on the owner's phone, as GS026, after they have been made to read a
 * prompt they cannot verify. A batch that moves 5,000,000 OMC deserves
 * better than that, so these tests recompute the digest from the page's
 * own embedded typed data and compare it with the Safe's hash.
 *
 * These read the code and the generated file. They do not talk to a node or
 * to the service, so they run offline.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

const PAGE_FILE = "website/tools/safe-sign.html";
const PAGE = read(PAGE_FILE);
const BUILDER = read("contracts/tools/build-safe-sign-page.cjs");

const require = createRequire(join(root, "contracts", "tools", "x.cjs"));
const { ethers } = require("./ethers-loader.cjs");

/** The object the page embeds: the Safe, the owners, the typed data. */
function pageTx() {
  const m = PAGE.match(/var TX = (\{.*?\});\r?\n/s);
  assert.ok(m, "the page does not embed a TX object");
  return JSON.parse(m[1]);
}

/** The digest the Safe will check the owner's signature against. */
function pageDigest() {
  const tx = pageTx();
  return ethers.TypedDataEncoder.hash(
    tx.typedData.domain,
    tx.typedData.types,
    tx.typedData.message
  );
}

test("the page's typed data hashes to the Safe's own transaction hash", () => {
  /* The number the Safe computes, from the batch file and the chain's view
     of it. This is the value the owners' signatures have to be over. */
  const expected =
    "0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814";
  assert.equal(
    pageDigest().toLowerCase(),
    expected,
    "the page signs a digest the Safe does not recognise — every owner would get GS026"
  );
});

test("the page asks the wallet for the EIP-712 signature of that digest", () => {
  const tx = pageTx();
  /* Safe 1.3.0's domain carries the chain id and the Safe address and
     nothing else: no name, no version. A wallet handed anything else
     computes a different digest. */
  assert.deepEqual(Object.keys(tx.typedData.domain).sort(), [
    "chainId",
    "verifyingContract",
  ]);
  assert.equal(tx.typedData.domain.chainId, 56);
  assert.equal(
    tx.typedData.domain.verifyingContract,
    "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4"
  );
  assert.equal(tx.typedData.primaryType, "SafeTx");
  /* The field order and the types are Safe's, because the digest is
     keccak256 over this exact struct. */
  assert.deepEqual(
    tx.typedData.types.SafeTx.map((t) => `${t.name}:${t.type}`),
    [
      "to:address",
      "value:uint256",
      "data:bytes",
      "operation:uint8",
      "safeTxGas:uint256",
      "baseGas:uint256",
      "gasPrice:uint256",
      "gasToken:address",
      "refundReceiver:address",
      "nonce:uint256",
    ]
  );
  assert.match(PAGE, /eth_signTypedData_v4/);
});

test("the page hands the signature to the service and asks for no login", () => {
  assert.match(PAGE, /tx-service\/bnb\/api\/v1/);
  assert.match(PAGE, /confirmations\//);
  assert.match(PAGE, /method:\s*"POST"/);
  /* The service takes the signature as the authorisation. A page that asked
     for an account, a token or a login would be a page the owners cannot
     get through on a phone. */
  assert.doesNotMatch(PAGE, /authorization/i);
  assert.doesNotMatch(PAGE, /api[_-]?key/i);
});

test("the page never indexes", () => {
  assert.match(PAGE, /<meta name="robots" content="noindex, nofollow">/);
  /* And it lives outside the four trees the sitemap and the SEO coverage
     test look at, so it cannot reach the index through a back door. */
  assert.ok(
    PAGE_FILE.startsWith("website/tools/"),
    "the signing page must stay outside the indexed trees"
  );
});

test("the page names the multisig, the threshold and the owners", () => {
  const tx = pageTx();
  assert.equal(tx.threshold, 2);
  assert.equal(tx.owners.length, 3);
  assert.ok(tx.owners.every((o) => /^0x[0-9a-fA-F]{40}$/.test(o)));
  /* The page shows the batch before it asks for a signature, so an owner
     can read what they are approving. */
  assert.match(PAGE, /Register the airdrop contract/);
  assert.match(PAGE, /Fund the staking reward pool/);
  /* And it names the transaction, so it can be checked against the chain
     rather than taken on trust. */
  assert.match(PAGE, /0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814/);
});

test("the page prints every owner's full address, not an abbreviation", () => {
  const tx = pageTx();
  for (const o of tx.owners) {
    /* An owner comparing the page with their wallet needs the whole
       address. A truncated one cannot be compared with anything. */
    assert.ok(
      PAGE.includes(o),
      "the page does not print the full address of owner " + o
    );
  }
  /* And it says which account the wallet is using, before the signature
     is requested. */
  assert.match(PAGE, /Your wallet is using/);
  assert.match(PAGE, /eth_accounts/);
});

test("the page checks the signer against the chain before it sends anything", () => {
  /* The service rejects a signature from an account that is not an owner,
     and answers with a wall of JSON. The page recovers the signer itself
     first, so the owner reads one sentence instead. */
  assert.match(PAGE, /recoverOnChain/);
  /* The ecrecover precompile is the same question the Safe asks, so the
     answer is the one that counts. */
  assert.match(PAGE, /0x0000000000000000000000000000000000000001/);
  /* And both signature flavours are understood: a typed-data signature
     over the raw digest, and an eth_sign signature over the prefixed
     message. */
  assert.match(PAGE, /prefixedHash/);
  assert.match(PAGE, /v >= 31/);
  /* The signer is compared against the owner list. */
  assert.match(PAGE, /isOwner\(signer\)/);
});

test("the page turns the service's JSON into one sentence", () => {
  /* The failure an owner actually hits: the wallet is on an account that
     is not an owner. */
  assert.match(PAGE, /Signer=\(0x\[0-9a-fA-F\]\{40\}\) is not an owner/i);
  /* And the other cases that show up: already signed, wrong digest,
     already executed, unknown batch. */
  assert.match(PAGE, /is duplicated/i);
  assert.match(PAGE, /is not valid/i);
  assert.match(PAGE, /already executed/i);
  /* The raw text is kept for the cases that are not worth guessing at. */
  assert.match(PAGE, /Could not record the signature/);
});

test("the page marks an owner as signed by comparing the owner field", () => {
  /* The service returns a list of confirmation objects, each with an
     "owner" field. Comparing the whole object to an address never matches,
     so a signed owner still showed as "not signed yet" — the page then
     undercounted the signatures and asked for one that was already in. */
  assert.match(PAGE, /function signedOwners\(sigs\)/);
  assert.match(PAGE, /s && s\.owner/);
  /* And the comparison has to be against the owner address, not the
     object. */
  assert.doesNotMatch(
    PAGE,
    /String\(s\)\.toLowerCase\(\) === o/,
    "the page compares a confirmation object to an address"
  );
  /* The owner list on the page is keyed by address, in lower case, and the
     signed set has to be built the same way. */
  assert.match(PAGE, /out\[o\.toLowerCase\(\)\] = true/);
});

test("the page lists every account in the wallet and marks the owner", () => {
  /* An owner holding several accounts has no way to tell which one the
     multisig wants. The page lists them all and says which can sign. */
  assert.match(PAGE, /function listAccounts\(\)/);
  assert.match(PAGE, /Accounts in this wallet/);
  assert.match(PAGE, /can sign this batch/);
  /* And it refreshes when the wallet switches accounts, so a switch made
     after the page loaded is picked up. */
  assert.match(PAGE, /accountsChanged/);
});

test("a key can be checked against the Safe before it is used", () => {
  /* The owner is on a phone. Exporting the wrong account, or one with no
     BNB to pay the gas, is cheap to find out about offline and expensive
     to find out about on chain. The tool only reads. */
  const tool = read("contracts/tools/check-owner-key.cjs");
  assert.match(tool, /--key-file/);
  assert.match(tool, /is NOT an owner of this Safe/);
  assert.match(tool, /This key IS an owner of this Safe/);
  /* It reads the key from a file and never prints it. The private key
     itself must not reach the output. */
  assert.match(tool, /readKeyFile/);
  assert.doesNotMatch(tool, /console\.(log|error)\([^)]*\bkey\b\s*\)/);
  assert.doesNotMatch(tool, /console\.(log|error)\([^)]*\bwallet\.[a-zA-Z]*privateKey\b/);
  /* And it says plainly that nothing was sent. */
  assert.match(tool, /Nothing was signed and nothing was sent/);
});

test("the builder refuses to write a page that would not sign", () => {
  /* The guard that compares the wallet's digest with the Safe's own hash.
     Without it the builder would happily write a page that signs the wrong
     number and look fine doing it. */
  assert.match(
    BUILDER,
    /the typed data the page hands the wallet does not hash to the Safe's digest/
  );
  assert.match(BUILDER, /onChain\.toLowerCase\(\) !== local\.toLowerCase\(\)/);
  /* And it reads the hash from the chain rather than from a constant. */
  assert.match(BUILDER, /await safe\.getTransactionHash\(/);
  assert.match(BUILDER, /await safe\.nonce\(\)/);
});

test("the builder is idempotent and the page is current", () => {
  /* --check rebuilds the page in memory and compares it with the file on
     disk, so a batch change that nobody propagated shows up here. It
     talks to a node, so it is the one test that needs the network. */
  let out;
  try {
    out = execFileSync(process.execPath, [
      join(root, "contracts", "tools", "build-safe-sign-page.cjs"),
      "--check",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    /* A node that is down is not a failure of the page. */
    if (String(e.stderr || "").includes("no BSC node answered")) return;
    throw e;
  }
  assert.match(out, /the signing page is current/);
});
