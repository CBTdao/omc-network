// OMB referral wiring — static guards for the end-to-end link:
//   share link (?ref short code + &inviter full address) → signer message
//   → ledger referrer → local keeper → reward() on chain.
// The short-code +5 mechanic must stay untouched; OMB is additive.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p) => fs.existsSync(path.join(root, p));

const referral = read("website/assets/js/referral.js");
const api = read("website/assets/js/airdrop-api.js");
const entryMsg = read("website/api/_lib/entry-message.js");
const entry = read("website/api/airdrop/entry.js");
const store = read("website/api/_lib/store.js");
const keeper = read("contracts/tools/omb-settle.mjs");
const attest = read("contracts/tools/omb-attest.mjs");
const en = read("website/assets/js/lang/en.js");
const zh = read("website/assets/js/lang/zh.js");
const airdropHtml = read("website/airdrop.html");
const airdropZhHtml = read("website/zh/airdrop.html");

test("share link keeps ?ref short code AND appends the full inviter address", () => {
  // Existing mechanic byte-for-byte: ?ref=<code> still built.
  assert.match(referral, /SHARE_URL \+ "\?ref=" \+ encodeURIComponent\(code\)/);
  // Additive: &inviter=<full 0x address>, only when a wallet is connected.
  assert.match(referral, /"&inviter=" \+ a\.toLowerCase\(\)/);
  assert.match(referral, /\^0x\[0-9a-fA-F\]\{40\}\$/);
});

test("invitee captures the full address independently of the short code", () => {
  assert.match(referral, /LS_INVITER/);
  assert.ok(referral.includes("[?&]inviter="));
  // self-invite refused at capture time
  assert.match(referral, /inv !== address\(\)\.toLowerCase\(\)/);
  assert.match(referral, /inviterAddress: function/);
});

test("airdrop-api signs the full inviter as referrer, short code never used as address", () => {
  assert.match(api, /r\.inviterAddress\(\)/);
  assert.match(api, /legacy \?ref=0x/);
  // the short code only ever goes into body.code, never referrer
  assert.match(api, /if \(code\) body\.code = code/);
  assert.match(api, /referrer !== normalize\(address\)/);
});

test("server binds referrer into the signed message and rejects tampering", () => {
  assert.match(entryMsg, /"Referrer: " \+ \(referrer \? normalizeAddress\(referrer\) : "none"\)/);
  assert.match(entryMsg, /buildMessage\(\{ address, day, referrer, nonce \}\) !== message/);
  assert.match(entryMsg, /referrer === address\) return null/);
  assert.match(entry, /referrer !== parsed\.referrer/);
  // Since migration 005 the store records a pending invite (invitee, inviter)
  // on the invitee's first entry; the referral row is written only after the
  // invitee's on-chain claim, by settle_airdrop_referral().
  assert.match(store, /insert into airdrop_referral_pending \(invitee, inviter\)/);
  assert.match(store, /ref !== addr/);
  assert.doesNotMatch(store, /values \(\$1, \$2, \$3, 'referral'/, "no referral row at registration any more");
  // keeper reads the settled referral rows back as (inviter, invitee) pairs
  assert.match(keeper, /source = 'referral'/);
  assert.match(keeper, /lower\(address\) as inviter, lower\(referrer\) as invitee/);
});

test("referral settlement keeper waits for the invitee's claim, dry-run by default", () => {
  const settle = read("db/scripts/settle-referrals.mjs");
  assert.match(settle, /settle_airdrop_referral/);
  assert.match(settle, /from airdrop_referral_pending/);
  assert.match(settle, /const DRY = !process\.argv\.includes\("--execute"\)/);
  assert.match(settle, /airdrop\.claimed\(invitee\)|claimed\(address\)/);
  assert.match(settle, /const word = "0"\.repeat\(24\) \+ a\.slice\(2\)/);
  assert.match(settle, /CLAIMED_SEL \+ word/);
  // post-freeze wallets claim through OMCInstantClaim, so both counters are read
  assert.match(settle, /INSTANT_CLAIMED_SEL \+ word/);
  // the settlement function must only ever be reached for an invitee that claimed
  assert.match(settle, /if \(!claimed\.has\(p\.invitee\)\) continue;/);
});

test("keeper defaults to dry-run and requires an explicit key to execute", () => {
  assert.match(keeper, /const DRY = !process\.argv\.includes\("--execute"\)/);
  assert.match(keeper, /OMB_KEEPER_KEY/);
  // the chain guards before any settlement
  assert.match(keeper, /claimed\(a\)\) > 0n/);
  assert.match(keeper, /settled\(a\)/);
  assert.match(keeper, /count >= MAX_SUPPLY/);
  // airdrop must be set on chain before settling
  assert.match(keeper, /setAirdrop\(\) at TGE/);
  // signer never leaves the local key file; broadcaster key never printed
  assert.doesNotMatch(keeper, /console\.log\([^)]*key/);
});

test("off-chain attestation digest mirrors the contract binding", () => {
  assert.match(attest, /solidityPackedKeccak256\(/);
  assert.match(attest, /\[chainId, contract, inviter, invitee\]/);
  assert.match(attest, /signMessage\(getBytes\(structHash\)\)/);
});

test("both airdrop pages load referral.js before airdrop-api.js", () => {
  for (const html of [airdropHtml, airdropZhHtml]) {
    const r = html.indexOf("referral.js");
    const a = html.indexOf("airdrop-api.js");
    assert.ok(r > -1 && a > -1, "both scripts must be present");
    assert.ok(r < a, "referral.js must load before airdrop-api.js");
  }
});

test("the JS wiring bump version is applied on both airdrop pages", () => {
  assert.match(airdropHtml, /referral\.js\?v=20261217a/);
  assert.match(airdropHtml, /airdrop-api\.js\?v=20261217a/);
  assert.match(airdropZhHtml, /referral\.js\?v=20261217a/);
  assert.match(airdropZhHtml, /airdrop-api\.js\?v=20261217a/);
});

test("i18n keys stay symmetric after wiring", () => {
  const enKeys = [...en.matchAll(/"([a-z0-9_.]+)":/g)].map((m) => m[1]);
  const zhKeys = [...zh.matchAll(/"([a-z0-9_.]+)":/g)].map((m) => m[1]);
  const a = new Set(enKeys), b = new Set(zhKeys);
  const missingInZh = enKeys.filter((k) => !b.has(k));
  const missingInEn = zhKeys.filter((k) => !a.has(k));
  assert.deepEqual(missingInZh, [], `keys missing in zh: ${missingInZh}`);
  assert.deepEqual(missingInEn, [], `keys missing in en: ${missingInEn}`);
});
