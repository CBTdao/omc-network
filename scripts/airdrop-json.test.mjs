#!/usr/bin/env node
/**
 * Guards for the machine-readable airdrop feed and the AI-crawler surface.
 *
 * website/airdrop.json is what airdrop aggregators and AI answer engines read
 * when nobody visits the site. It duplicates figures that live in
 * contracts/params.json, so it can drift; these tests make drift fail here
 * instead of on someone else's listing page.
 *
 * Also asserts the crawl surface stays open: robots.txt must not disallow the
 * answer-engine bots, llms.txt must point at the feed, and the HowTo markup on
 * /airdrop must still describe the real five steps.
 */

import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { test } from "node:test";
import { MAX_SUPPLY, FLOAT_TGE } from "../models/economics.mjs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const WEB = ROOT + "website";
const params = JSON.parse(readFileSync(ROOT + "contracts/params.json", "utf8"));
const feed = JSON.parse(readFileSync(WEB + "/airdrop.json", "utf8"));
const a = params.airdrop;
const f = feed.airdrop;

test("airdrop.json exists and parses", () => {
  assert.ok(existsSync(WEB + "/airdrop.json"));
  assert.equal(feed.project.symbol, "OMC");
  assert.match(feed._readme.generatedFrom, /params\.json v\d+/);
});

test("airdrop.json pool figures match contracts/params.json", () => {
  assert.equal(f.totalPool, a.pool);
  assert.equal(f.perEntry, a.perEntry);
  assert.equal(f.totalSlots, a.poolSlots);
  assert.equal(f.maxSupply, MAX_SUPPLY);
  assert.equal(f.totalPool / MAX_SUPPLY, 0.02, "the pool is 2% of supply, which is what the copy says");
  assert.equal(f.totalSlots * f.perEntry, f.totalPool, "slots x perEntry must equal the pool");
  assert.ok(FLOAT_TGE > 0);
});

test("airdrop.json entry caps match contracts/params.json", () => {
  assert.equal(f.entryCaps.baseEntriesPerWallet, a.baseEntries);
  assert.equal(f.entryCaps.referralEntriesPerWallet, a.referralEntries);
  assert.equal(f.entryCaps.maxEntriesPerWallet, a.baseEntries + a.referralEntries);
  assert.equal(f.entryCaps.maxPerWallet, (a.baseEntries + a.referralEntries) * a.perEntry);
});

test("the claim window opens on a date and ends when the pool is empty", () => {
  assert.equal(f.claimOpens, a.claimOpens);
  // No closing date: the published rule is that the campaign runs until the
  // last slot goes, so a feed that carries an end date is describing a
  // different campaign than the contract implements.
  assert.equal(a.claimCloses, null, "contracts/params.json must not carry a closing date");
  assert.equal(f.claimCloses, null, "airdrop.json must not carry a closing date");
  assert.equal(f.claimEndsWhen, a.claimEndsWhen);
  assert.equal(f.claimEndsWhen, "pool-exhausted");
  assert.ok(f.claimEndsNote.length > 80 && a.claimEndsNote.length > 80);
});

test("airdrop.json fee matches claimCost, and the free framing is explicit", () => {
  assert.equal(f.cost.claimFeePerEntry, a.claimCost.feeBnb);
  assert.equal(f.cost.claimFeeRefundable, a.claimCost.refundable);
  assert.equal(f.cost.maxClaimFee, a.claimCost.maxChargeBnb);
  assert.equal(f.cost.maxClaimFee, f.entryCaps.maxEntriesPerWallet * f.cost.claimFeePerEntry);
  // The campaign is a free airdrop: nothing is bought, and registering costs no
  // gas. The 0.01 BNB is a claim processing fee, and the feed has to say so in
  // those terms rather than leaving a bare isFree flag for a listing to read as
  // "paid" and drop us into the wrong category.
  assert.equal(f.cost.airdropIsFree, true);
  assert.equal(f.cost.tokenPurchaseRequired, false);
  assert.equal(f.cost.registrationCost, 0, "registering is a signature, not a transaction");
  assert.equal(f.cost.paidAt, "claim, not registration");
});

test("the feed never frames the claim fee as a price of entry", () => {
  const flat = JSON.stringify(f).toLowerCase();
  for (const banned of ["entrance fee", "entry fee", "paid airdrop", "cost to enter", "buy the airdrop"]) {
    assert.ok(!flat.includes(banned), `the feed must not describe itself as a paid airdrop: "${banned}"`);
  }
  assert.ok(flat.includes("processing"), "the fee is a processing charge, and the feed says so");
});

test("airdrop.json vesting is 100% at claim, matching params", () => {
  assert.equal(f.vesting, a.vesting);
  assert.equal(f.vesting, "100% at claim");
  // Guard the shape, not the prose: the note explains that there is no cliff,
  // so a naive keyword scan over the whole object would fire on the denial.
  assert.equal(f.vestingDays, undefined);
  assert.equal(f.cliffMonths, undefined);
  assert.equal(f.releasePct, undefined);
  assert.equal(f.vestingSchedule, undefined);
});

test("airdrop.json lists the two optional X tasks", () => {
  assert.equal(f.tasks.length, 2);
  assert.deepEqual(f.tasks.map(t => t.network), ["x", "x"]);
  for (const t of f.tasks) {
    assert.equal(t.required, false);
    assert.equal(t.cost, "free");
    assert.match(t.url, /^https:\/\//);
  }
});

test("airdrop.json publishes the deployed token address, and so does the README", () => {
  // The token went on chain on 2026-12-01 and is published everywhere. A feed
  // that still says null would tell every aggregator the project has not
  // launched, so the field is pinned to the deployed address here and
  // cross-checked against the README to catch the two drifting apart.
  assert.match(f.tokenAddress, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(f.tokenAddress, "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B");
  const readme = readFileSync(ROOT + "README.md", "utf8");
  assert.ok(readme.includes(f.tokenAddress), "README must publish the same address as the feed");
  assert.ok(f.tokenAddressNote && f.tokenAddressNote.length > 40);
});

test("robots.txt allows the answer-engine bots and points at the feed", () => {
  const robots = readFileSync(WEB + "/robots.txt", "utf8");
  for (const bot of ["GPTBot", "OAI-SearchBot", "PerplexityBot", "ClaudeBot", "Google-Extended", "Bingbot"]) {
    assert.ok(robots.includes(bot), `robots.txt must name ${bot}`);
  }
  assert.doesNotMatch(robots, /^\s*Disallow:\s*\/\s*$/m, "robots.txt must not block the whole site");
  assert.match(robots, /airdrop\.json/);
  assert.match(robots, /Sitemap: https:\/\/omc\.network\/sitemap\.xml/);
});

test("llms.txt describes both language versions and points at the feed", () => {
  const llms = readFileSync(WEB + "/llms.txt", "utf8");
  assert.match(llms, /airdrop\.json/);
  assert.match(llms, /\/zh/);
  // The old line claimed Chinese was client-side only. It is a static mirror
  // now; leaving the stale sentence in would tell crawlers to skip /zh.
  assert.doesNotMatch(llms, /language toggle \(client-side\)/);
  for (const fact of ["20,000,000", "1,000,000", "0.01 BNB", "100% at claim", "2027-01-01", "Is it free: yes"]) {
    assert.ok(llms.includes(fact), `llms.txt must state ${fact}`);
  }
});

test("the airdrop page carries HowTo markup with four steps", () => {
  const html = readFileSync(WEB + "/airdrop.html", "utf8");
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]));
  const howto = blocks.find(b => b["@type"] === "HowTo");
  assert.ok(howto, "/airdrop must publish a HowTo block");
  assert.equal(howto.step.length, 4);
  assert.deepEqual(howto.step.map(s => s.position), [1, 2, 3, 4]);
  assert.ok(blocks.some(b => b["@type"] === "FAQPage"), "FAQPage must stay alongside HowTo");
});

test("the static zh mirror carries the same structured data", () => {
  const html = readFileSync(WEB + "/zh/airdrop.html", "utf8");
  assert.match(html, /"@type":\s*"HowTo"/);
  assert.match(html, /"@type":\s*"FAQPage"/);
  assert.match(html, /"@type":\s*"BreadcrumbList"/);
});
