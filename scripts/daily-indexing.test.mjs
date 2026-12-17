#!/usr/bin/env node
/**
 * Static guards for the daily auto-submission chain. These do not hit the
 * network — they lock the invariants that, if broken, silently stop indexing
 * (a wrong key filename, a dropped site, a snapshot that re-pushes forever).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSitemap, diffMaps } from "./daily-indexing.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = (p) => join(ROOT, p);
const read = (p) => readFileSync(W(p), "utf8");
const KEY = "indexnow-e62acfacc59298d13c35b93507e79f3b";

test("daily-indexing.mjs exists and is a module with the four production hosts", () => {
  const src = read("scripts/daily-indexing.mjs");
  for (const host of ["omc.network", "game.omc.network", "top.omc.network", "forum.omc.network"]) {
    assert.ok(src.includes(`host: "${host}"`), `missing host ${host}`);
    assert.ok(src.includes(`https://${host}/sitemap.xml`), `missing sitemap for ${host}`);
  }
});

test("all four sites have a live IndexNow key file committed at host root", () => {
  for (const [repo, path] of [
    ["website", `${KEY}.txt`],
    ["website/game", `${KEY}.txt`],
    ["../omc-top", `${KEY}.txt`],
    ["../omc-forum", `${KEY}.txt`],
  ]) {
    assert.ok(existsSync(W(`${repo}/${path}`)), `missing key file: ${repo}/${path}`);
    assert.equal(read(`${repo}/${path}`).trim(), KEY, `key mismatch: ${repo}/${path}`);
  }
});

test("sitemap parser reads loc + lastmod and tolerates missing lastmod", () => {
  const xml = `<?xml version="1.0"?><urlset>
    <url><loc>https://omc.network/</loc><lastmod>2026-12-08</lastmod></url>
    <url><loc>https://omc.network/a</loc></url>
    <url><loc> https://omc.network/b </loc><lastmod>2026-12-09</lastmod></url>
  </urlset>`;
  const map = parseSitemap(xml);
  assert.equal(map["https://omc.network/"], "2026-12-08");
  assert.equal(map["https://omc.network/a"], "");
  assert.equal(map["https://omc.network/b"], "2026-12-09");
});

test("diff finds added, changed and gone without false positives", () => {
  const live = { a: "2026-01-01", b: "2026-02-01", c: "" };
  const prev = { a: "2026-01-01", b: "2026-01-01", d: "" };
  const d = diffMaps(live, prev);
  assert.deepEqual(d.added, ["c"]);
  assert.deepEqual(d.changed, ["b"]);
  assert.deepEqual(d.gone, ["d"]);
});

test("snapshot is stored per-host, never as one flat map", () => {
  const src = read("scripts/daily-indexing.mjs");
  assert.ok(src.includes("liveByHost[site.host]"), "snapshot must be keyed by host");
  assert.ok(src.includes("writeFileSync(SNAPSHOT, JSON.stringify(liveByHost"), "must persist per-host map");
  assert.ok(src.includes("migrated flat snapshot"), "must migrate the early flat format");
});

test("script skips hosts whose key file is not live, instead of failing the run", () => {
  const src = read("scripts/daily-indexing.mjs");
  assert.ok(src.includes("async function keyReachable"), "must probe keyLocation before pushing");
  assert.ok(src.includes("blockedHosts.push"), "must record skipped hosts");
  assert.ok(/Bing API.*does not need/.test(src) || src.includes("authenticated separately"), "Bing must still cover skipped hosts");
});

test("honest limits are documented: Google needs manual GSC, 200 != indexed", () => {
  const src = read("scripts/daily-indexing.mjs");
  assert.ok(src.includes("Google"), "Google boundary must be documented");
  assert.ok(/does not guarantee crawling|not guarantee crawling/.test(src), "200-is-not-indexing must be documented");
});

test("Bing daily-quota exhaustion is deferred, not reported as a failure", () => {
  const src = read("scripts/daily-indexing.mjs");
  assert.ok(src.includes("bingQuotaHit"), "must detect quota errors");
  assert.ok(src.includes("Quota remaining|ErrorCode"), "must match Bing ErrorCode 8 text");
  assert.ok(src.includes("deferred"), "quota hits must be recorded as deferred");
  assert.ok(src.includes("stop = true"), "must stop after quota hit to avoid repeated FAILs");
});

test(".x-indexing runtime state is gitignored", () => {
  assert.ok(read(".gitignore").includes(".x-indexing/"), "runtime state must not be tracked");
});
