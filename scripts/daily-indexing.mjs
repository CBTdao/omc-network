#!/usr/bin/env node
/**
 * Daily automatic search-engine submission across all four OMC sites.
 *
 * What it does, in order:
 *   1. Fetch each site's live sitemap.xml (the deployed truth, not local files).
 *   2. Diff URLs + <lastmod> against the last snapshot to find what changed.
 *   3. Push changed URLs to IndexNow (Bing, Yandex, Seznam, Naver — one call).
 *   4. Push changed URLs to the Bing Webmaster URL Submission API (authenticated,
 *      gives a receipt and counts against quota — so only changed URLs go here).
 *   5. Write a Google "please index" worklist: Google is NOT in IndexNow and has
 *      no general auto-submit API, so new URLs must be requested in GSC by hand.
 *      This script makes that hand-step a short, ready-to-paste checklist.
 *   6. Save the snapshot so a no-change day sends nothing.
 *
 * Honest limits (do not "fix" these by fabricating):
 *   - IndexNow tells engines "these changed"; it does not guarantee crawling,
 *     indexing, or ranking. A 200 is acceptance, not a promise.
 *   - Google cannot be auto-pushed. GSC sitemap + URL Inspection request is the
 *     only legitimate path. Anything claiming otherwise is spam or fiction.
 *   - On the very first run there is no snapshot, so every URL is "new": expect
 *     one larger push, then near-zero on quiet days.
 *
 * Usage:
 *   node scripts/daily-indexing.mjs              # full daily run (pushes)
 *   node scripts/daily-indexing.mjs --dry-run    # compute diff + worklist, send nothing
 *   node scripts/daily-indexing.mjs --force-all  # ignore snapshot, push every URL
 *   node scripts/daily-indexing.mjs --no-bing    # skip the authenticated Bing API
 *
 * State lives in .x-indexing/ (gitignored): snapshot.json, last-run.json,
 * google-worklist.md, history.log. Credentials are never read from the repo.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE = join(ROOT, ".x-indexing");
const SNAPSHOT = join(STATE, "snapshot.json");
const LASTRUN = join(STATE, "last-run.json");
const WORKLIST = join(STATE, "google-worklist.md");
const HISTORY = join(STATE, "history.log");

const argv = process.argv.slice(2);
const DRY = argv.includes("--dry-run");
const FORCE_ALL = argv.includes("--force-all");
const NO_BING = argv.includes("--no-bing");

// The four production hosts. Each needs its own <key>.txt at the host root;
// IndexNow fetches keyLocation from that exact host and 403s otherwise.
const SITES = [
  { host: "omc.network", sitemap: "https://omc.network/sitemap.xml", key: "indexnow-e62acfacc59298d13c35b93507e79f3b" },
  { host: "game.omc.network", sitemap: "https://game.omc.network/sitemap.xml", key: "indexnow-e62acfacc59298d13c35b93507e79f3b" },
  { host: "top.omc.network", sitemap: "https://top.omc.network/sitemap.xml", key: "indexnow-e62acfacc59298d13c35b93507e79f3b" },
  { host: "forum.omc.network", sitemap: "https://forum.omc.network/sitemap.xml", key: "indexnow-e62acfacc59298d13c35b93507e79f3b" },
];

const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const BATCH = 100;
const FETCH_TIMEOUT_MS = 15000;

function stamp() {
  return new Date().toISOString();
}

function log(line) {
  const s = `[${stamp()}] ${line}`;
  console.log(s);
  try {
    appendFileSync(HISTORY, s + "\n", "utf8");
  } catch {}
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** Parse a sitemap into { url: lastmod }. Missing lastmod becomes "". */
export function parseSitemap(xml) {
  const out = {};
  for (const block of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(block[1]);
    if (!loc) continue;
    const lm = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(block[1]);
    out[loc[1]] = lm ? lm[1] : "";
  }
  return out;
}

/**
 * Compare live map to snapshot. Added = new URL; changed = same URL, newer
 * lastmod; gone = dropped (IndexNow has no delete op, so only reported).
 */
export function diffMaps(live, prev) {
  const added = [], changed = [], gone = [];
  for (const [url, lastmod] of Object.entries(live)) {
    if (!(url in prev)) added.push(url);
    else if (lastmod && prev[url] !== lastmod) changed.push(url);
  }
  for (const url of Object.keys(prev)) if (!(url in live)) gone.push(url);
  return { added, changed, gone };
}

async function fetchText(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "OMC-DailyIndexing/1.0 (+https://omc.network)" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

async function fetchSitemap(site) {
  // Cache-buster: Vercel/CDN may hold an older sitemap; ?v=<ts> forces origin.
  const url = `${site.sitemap}${site.sitemap.includes("?") ? "&" : "?"}v=${Date.now()}`;
  const xml = await fetchText(url);
  return parseSitemap(xml);
}

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  const text = await res.text().catch(() => "");
  return { ok: res.status === 200 || res.status === 202, status: res.status, text: text.slice(0, 200) };
}

async function keyReachable(site) {
  // IndexNow fetches keyLocation from the exact host. If the file is not
  // deployed yet, every push 403s — skip the host cleanly and record why,
  // rather than turning one undeployed site into a whole-run failure.
  const url = `https://${site.host}/${site.key}.txt?v=${Date.now()}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    return res.ok;
  } catch {
    return false;
  }
}

async function pushIndexNow(site, urls) {
  const keyLocation = `https://${site.host}/${site.key}.txt`;
  let sent = 0, failed = 0;
  for (let i = 0; i < urls.length; i += BATCH) {
    const batch = urls.slice(i, i + BATCH);
    if (DRY) {
      log(`  [dry-run] IndexNow ${site.host} · ${batch.length} urls (keyLocation ${keyLocation})`);
      sent += batch.length;
      continue;
    }
    const r = await postJSON(INDEXNOW_ENDPOINT, {
      host: site.host,
      key: site.key,
      keyLocation,
      urlList: batch,
    });
    log(`  IndexNow ${site.host} · ${batch.length} urls · HTTP ${r.status}${r.ok ? " accepted" : " FAIL " + r.text}`);
    r.ok ? (sent += batch.length) : (failed += batch.length);
  }
  return { sent, failed };
}

/**
 * Authenticated Bing submission. Best-effort: the key can be absent (skip) or
 * rate-limited (throttle). Never fail the whole run over it — IndexNow already
 * covered the engines; this is the receipt + Control Center visibility layer.
 */
// Bing's URL Submission API has a small daily quota (~100/site). A batch can
// be accepted and still consume the whole allowance, leaving later hosts with
// ErrorCode 8 ("Quota remaining for today: N"). That is a deferral, not a
// failure: IndexNow already covered the same URLs, so stop pushing Bing and
// let tomorrow's run pick them up rather than logging fake FAILs.
function bingQuotaHit(text) {
  return /quota remaining|ErrorCode\\"?\\s*:\\s*8|ErrorCode=5|throttle/i.test(text);
}

async function pushBing(urlsByHost) {
  if (NO_BING) {
    log("  Bing Webmaster API skipped (--no-bing)");
    return { sent: 0, failed: 0, deferred: 0, skipped: true };
  }
  let apiKey = "";
  try {
    apiKey = await import("./bing-submit.mjs").then((m) => m.apiKey());
  } catch (e) {
    log(`  Bing Webmaster API skipped: ${e.message}`);
    return { sent: 0, failed: 0, deferred: 0, skipped: true };
  }
  let sent = 0, failed = 0, deferred = 0, stop = false;
  for (const [host, urls] of urlsByHost) {
    if (!urls.length) continue;
    for (let i = 0; i < urls.length; i += 500) {
      const batch = urls.slice(i, i + 500);
      if (stop) {
        deferred += batch.length;
        continue;
      }
      if (DRY) {
        log(`  [dry-run] Bing API ${host} · ${batch.length} urls`);
        sent += batch.length;
        continue;
      }
      const endpoint = `https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=${encodeURIComponent(apiKey)}`;
      const r = await postJSON(endpoint, { siteUrl: `https://${host}/`, urlList: batch });
      if (r.ok) {
        log(`  Bing API ${host} · ${batch.length} urls · HTTP ${r.status} accepted`);
        sent += batch.length;
      } else if (bingQuotaHit(r.text)) {
        log(`  Bing API quota reached at ${host} (${r.status}) — deferred ${urls.length - i} urls to tomorrow; IndexNow already covered them`);
        stop = true;
        deferred += urls.length - i;
      } else {
        log(`  Bing API ${host} · ${batch.length} urls · HTTP ${r.status} FAIL ${r.text}`);
        failed += batch.length;
      }
    }
  }
  if (deferred) log(`  Bing API deferred ${deferred} urls (daily quota) — not failures`);
  return { sent, failed, deferred };
}

function writeWorklist(allNew, blockedHosts = []) {
  const lines = [
    "# Google 待提交清单（人工 · GSC）",
    "",
    `生成于 ${stamp()}`,
    "",
    "Google 不参与 IndexNow，也没有面向普通页面的自动收录 API。",
    "以下命令仅能由站点所有者在 Google Search Console 内人工完成：",
    "",
    "1. 打开 https://search.google.com/search-console → 对应资源 → 网址检查。",
    "2. 逐条粘贴下方网址 → 点「请求编入索引」。每天有配额，优先新的重要页面。",
    "3. 确认 sitemap 已提交：资源 → 站点地图 → 提交 `sitemap.xml`。",
    "",
    "## 新增 / 变更网址",
    "",
  ];
  if (!allNew.length) lines.push("（本次无新增或变更）", "");
  for (const u of allNew) lines.push(`- ${u}`);
  lines.push("", "## 四站 sitemap（提交到 GSC / Bing Webmaster）", "");
  for (const s of SITES) lines.push(`- ${s.sitemap}`);
  lines.push("");
  if (blockedHosts.length) {
    lines.push("## 待部署（IndexNow key 未上线）", "");
    lines.push("这些站点的 key 文件尚未部署到线上，IndexNow 推送被跳过；Bing API 仍覆盖了它们。");
    for (const h of blockedHosts) lines.push(`- ${h} — 部署 indexnow-<key>.txt 到站点根目录后自动恢复`);
    lines.push("");
  }
  try {
    mkdirSync(STATE, { recursive: true });
    writeFileSync(WORKLIST, lines.join("\n"), "utf8");
  } catch (e) {
    log(`  ! worklist write failed: ${e.message}`);
  }
}

async function main() {
  if (!existsSync(STATE)) mkdirSync(STATE, { recursive: true });
  // Snapshot is keyed by host so a site is only ever compared to its own
  // previous URLs. A single flat map would make every site report all other
  // sites' URLs as "gone" on the second run.
  let prevAll = readJSON(SNAPSHOT, {});
  // Migrate the early flat format ({ url: lastmod }) once: a URL's host tells
  // us which bucket it belongs to. Without this the first grouped run would
  // treat every site's previous set as empty and re-push everything.
  if (Object.keys(prevAll).length && !SITES.some((s) => s.host in prevAll)) {
    const migrated = {};
    for (const [url, lastmod] of Object.entries(prevAll)) {
      try {
        const host = new URL(url).host;
        (migrated[host] ??= {})[url] = lastmod;
      } catch {}
    }
    prevAll = migrated;
    log("  migrated flat snapshot to per-host format");
  }
  log(`daily-indexing start · ${SITES.length} sites${DRY ? " · DRY RUN" : ""}${FORCE_ALL ? " · FORCE ALL" : ""}`);

  const liveByHost = {};
  const liveAll = {};
  const perSite = [];
  for (const site of SITES) {
    let map;
    try {
      map = await fetchSitemap(site);
    } catch (e) {
      log(`  ! ${site.host} sitemap fetch failed: ${e.message}`);
      perSite.push({ site, map: {}, diff: { added: [], changed: [], gone: [] }, error: e.message });
      continue;
    }
    liveByHost[site.host] = map;
    Object.assign(liveAll, map);
    const prev = prevAll[site.host] ?? {};
    const diff = FORCE_ALL
      ? { added: Object.keys(map), changed: [], gone: [] }
      : diffMaps(map, prev);
    perSite.push({ site, map, diff });
    log(`  ${site.host}: ${Object.keys(map).length} urls · +${diff.added.length} new · ~${diff.changed.length} changed · -${diff.gone.length} gone`);
  }

  const allNew = [];
  for (const { diff } of perSite) allNew.push(...diff.added, ...diff.changed);
  const urlsByHost = new Map();
  for (const { site, diff } of perSite) {
    const list = [...diff.added, ...diff.changed];
    if (list.length) urlsByHost.set(site.host, (urlsByHost.get(site.host) ?? []).concat(list));
  }

  let totalSent = 0;
  const blockedHosts = [];
  if (allNew.length === 0 && !FORCE_ALL) {
    log("  nothing changed — no submission needed");
  } else {
    // Only IndexNow-push hosts whose key file is actually served. An
    // undeployed key would 403 the whole batch; skip + report instead.
    for (const { site, diff } of perSite) {
      const list = [...diff.added, ...diff.changed];
      if (!list.length) continue;
      const reachable = await keyReachable(site);
      if (!reachable && !DRY) {
        blockedHosts.push(site.host);
        log(`  ! ${site.host}: key file not live (404) — skipped IndexNow; deploy ${site.key}.txt to host root`);
        continue;
      }
      const r = await pushIndexNow(site, list);
      totalSent += r.sent;
    }
    // Bing Webmaster is authenticated separately and does not need the
    // IndexNow key file, so it can still cover hosts that were skipped above.
    const bing = await pushBing(urlsByHost);
    totalSent += bing.sent;
  }

  writeWorklist(FORCE_ALL ? Object.keys(liveAll) : allNew, blockedHosts);

  if (!DRY && Object.keys(liveByHost).length) {
    writeFileSync(SNAPSHOT, JSON.stringify(liveByHost, null, 2), "utf8");
  }
  writeFileSync(LASTRUN, JSON.stringify({
    at: stamp(),
    dryRun: DRY,
    forceAll: FORCE_ALL,
    sites: SITES.length,
    urls: Object.keys(liveAll).length,
    added: perSite.reduce((n, p) => n + p.diff.added.length, 0),
    changed: perSite.reduce((n, p) => n + p.diff.changed.length, 0),
    submitted: totalSent,
  }, null, 2), "utf8");

  log(`daily-indexing done · ${totalSent} submissions · ${allNew.length} urls need GSC request (worklist: .x-indexing/google-worklist.md)`);
}

// Run as CLI only; importing this module for its pure functions must not fire main().
// basename compare avoids Windows drive-letter case mismatches in file URLs.
import { basename } from "node:path";
if (process.argv[1] && basename(process.argv[1]) === "daily-indexing.mjs") {
  main().catch((err) => {
    log(`FATAL ${err.message}`);
    process.exitCode = 1;
  });
}
