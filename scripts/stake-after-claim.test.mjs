#!/usr/bin/env node
/**
 * Guards for "claim, then stake": the prompt must appear only after a claim is
 * confirmed, and the one-click action must be honest about what is deployed.
 *
 * There is no staking contract on chain 56 in this build. The correct behaviour
 * is a real link to the staking guide and zero transactions — not a button that
 * pretends to stake. These tests pin that gate so it cannot be removed by an
 * innocent-looking edit to the claim handler.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const WEB = ROOT + "website";
const read = (p) => readFileSync(WEB + "/" + p, "utf8");
const CARD_IDS = ["postClaimStake", "stakeNowBtn", "stakeLaterBtn", "stakeClaimAmount", "stakeTxLink"];

const loadLang = (name) => {
  const sandbox = { window: {} };
  runInNewContext(read(`assets/js/lang/${name}.js`), sandbox);
  return sandbox.window.I18N[name];
};

test("the airdrop page ships a hidden post-claim staking card", () => {
  const html = read("airdrop.html");
  for (const id of CARD_IDS) {
    assert.ok(html.includes(`id="${id}"`), `airdrop.html is missing #${id}`);
  }
  const card = html.match(/<[^>]*\bid="postClaimStake"[^>]*>/);
  assert.ok(card, "no postClaimStake element");
  assert.match(card[0], /\bhidden\b/, "the card must be hidden by default");
  for (const key of ["js.stake_now", "js.stake_later", "js.stake_tx_link"]) {
    assert.ok(html.includes(`data-i18n="${key}"`), `no inline i18n fallback for ${key}`);
  }
  /* The helper must be present: without it the gate can never open later. */
  assert.match(
    read("airdrop.html"),
    /src="assets\/js\/stake-core\.js/,
    "airdrop.html must load OMCStake for the mainnet path"
  );
});

test("the prompt is driven by the confirmed receipt, not the broadcast hash", () => {
  const src = read("assets/js/main.js");
  const sent = src.indexOf("OMCClaim.claim().then");
  const ok = src.indexOf("if (rc.ok) {", sent);
  const timeout = src.indexOf('} else if (rc.code === "TIMEOUT")', ok);
  assert.ok(sent !== -1 && ok !== -1 && timeout !== -1, "claim handler shape changed");
  const sentBranch = src.slice(sent, ok);
  const okBranch = src.slice(ok, timeout);
  assert.ok(!sentBranch.includes("showPostClaimStake("), "prompt shown before confirmation");
  assert.match(okBranch, /showPostClaimStake\(/, "the rc.ok branch must show the prompt");
});

test("one-click stake is gated on a configured mainnet contract", () => {
  const src = read("assets/js/main.js");
  assert.match(src, /S\.CFG\.chainId === 56/, "mainnet chainId gate missing");
  assert.match(
    src,
    /S\.isAddr\(S\.CFG\.staking\)\s*&&\s*S\.isAddr\(S\.CFG\.token\)/,
    "both mainnet addresses must be validated"
  );
  const onStake = src.slice(src.indexOf("function onStakeNow"));
  const guard = onStake.indexOf("if (!mainnetStakeReady(S))");
  const send = onStake.indexOf("S.send(");
  assert.ok(guard !== -1, "onStakeNow must check the gate");
  assert.ok(send !== -1, "the configured path must send approve + stake");
  assert.ok(guard < send, "no transaction may be sent before the mainnet gate");
  assert.match(src, /S\.enc\.approve\(/, "approve encoder is not used");
  assert.match(src, /S\.enc\.stake\(/, "stake encoder is not used");
  assert.match(src, /stakeGuideHref\(\)/, "no fallback to the staking guide");
  assert.match(src, /"\/stake"/, "en guide path missing");
  assert.match(src, /"\/zh\/stake"/, "zh guide path missing");
  assert.match(src, /1000000000000000000n/, "18-decimal conversion must use BigInt");
});

test("the staking copy exists in both dictionaries, symmetrically", () => {
  const en = loadLang("en");
  const zh = loadLang("zh");
  const enKeys = Object.keys(en).filter((k) => k.startsWith("js.stake_"));
  const zhKeys = Object.keys(zh).filter((k) => k.startsWith("js.stake_"));
  assert.ok(enKeys.length > 0, "no js.stake_* keys in en.js");
  assert.deepEqual(
    enKeys.filter((k) => !(k in zh)),
    [],
    "js.stake_* keys missing from zh.js"
  );
  assert.deepEqual(
    zhKeys.filter((k) => !(k in en)),
    [],
    "js.stake_* keys missing from en.js"
  );
  const missing = Object.keys(en).filter((k) => !(k in zh));
  const extra = Object.keys(zh).filter((k) => !(k in en));
  assert.deepEqual(missing, [], "dictionaries diverged: missing from zh");
  assert.deepEqual(extra, [], "dictionaries diverged: missing from en");
});

test("the zh mirror carries the same card, in Chinese", () => {
  const html = read("zh/airdrop.html");
  for (const id of CARD_IDS) {
    assert.ok(html.includes(`id="${id}"`), `zh/airdrop.html is missing #${id}`);
  }
  const card = html.match(/<[^>]*\bid="postClaimStake"[^>]*>/);
  assert.ok(card, "zh mirror has no postClaimStake element");
  assert.match(card[0], /\bhidden\b/, "zh card must be hidden by default");
  assert.ok(html.includes("一键质押"), "zh mirror has no Chinese label for the primary action");
  assert.ok(html.includes("稍后再说"), "zh mirror has no Chinese label for the secondary action");
});
