#!/usr/bin/env node
/**
 * Push sitemap URLs to Baidu's 普通收录 API (data.zz.baidu.com).
 *
 * Why this exists: Bing/Google have scripts/indexnow.mjs and
 * scripts/bing-submit.mjs; Baidu had nothing. Baidu never discovered the site
 * on its own — no verification, no submission, no sitemap in its queue. For an
 * overseas, un-ICP-filed host Baidu's passive crawl is weeks-to-never, so the
 * only realistic channel is the authenticated push API plus a handful of daily
 * manual submissions.
 *
 * Hard facts about this API (as of 2026, 百度搜索资源平台 -> 普通收录):
 *   - It is a one-way receipt. HTTP 200 with {"success":N} means Baidu accepted
 *     the URLs into its queue. It does NOT mean they are indexed. Nothing
 *     here can promise an 收录 date.
 *   - Daily quota is small at first (single digits to low tens) and grows as
 *     Baidu sees indexed pages. The response's "remain" is today's leftover;
 *     the script stops at it instead of overflowing into errors.
 *   - The API checks the User-Agent: it wants a curl-like UA. We send curl.
 *   - The "site" parameter must match the verified site (scheme + host).
 *   - URLs must be on the verified site; anything else comes back in
 *     "not_same_site" / "not_valid" and is reported, not retried.
 *
 * The token is not in the repository. Read it from BAIDU_PUSH_TOKEN or
 * ~/.baidu-push-token, same policy as ~/.bing-api-key.
 *
 * Usage:
 *   node scripts/baidu-submit.mjs --dry-run        show the queue, send nothing
 *   node scripts/baidu-submit.mjs                  push until today's quota ends
 *   node scripts/baidu-submit.mjs --limit 10       cap this run at 10 URLs
 *   node scripts/baidu-submit.mjs --zh             Chinese pages only
 *   node scripts/baidu-submit.mjs --force          re-push already-sent URLs
 *   node scripts/baidu-submit.mjs --status         what was sent, and when
 *
 * State lives in .x-indexing/baidu-state.json (same dir as the other indexing
 * tools, gitignored). Env overrides: BAIDU_SITE (default https://omc.network).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = join(ROOT, ".x-indexing");
const STATE_FILE = join(STATE_DIR, "baidu-state.json");
const SITE = process.env.BAIDU_SITE || "https://omc.network";
const ENDPOINT = "http://data.zz.baidu.com/urls";
const UA = "curl/7.12.1";
const BATCH = 500;
const SITEMAP_LOCAL = join(ROOT, "website", "sitemap.xml");
const SITEMAP_LIVE = `${SITE}/sitemap.xml`;

// Baidu indexes Chinese pages far more readily than English ones, and the
// homepage is what a brand-name search ("OMC.network", "OMC 空投") lands on.
// The airdrop pages go right after the zh homepage: they are the only pages
// a new visitor from Baidu is actually looking for.
const PRIORITY = [
  "https://omc.network/zh",
  "https://omc.network/zh/airdrop",
  "https://omc.network/zh/whitepaper",
  "https://omc.network/zh/tokenomics",
  "https://omc.network/zh/stake",
  "https://omc.network/zh/compute",
  "https://omc.network/zh/about",
  "https://omc.network/zh/testnet",
  "https://omc.network/zh/developers",
  "https://omc.network/zh/ai-tools",
  "https://omc.network/zh/calculator",
  "https://omc.network/zh/news",
  "https://omc.network/zh/agent-economy",
  "https://omc.network/zh/verifiable-compute",
  "https://omc.network/zh/post-quantum",
  "https://omc.network/zh/omb",
  "https://omc.network/",
  "https://omc.network/airdrop",
  "https://omc.network/whitepaper",
  "https://omc.network/tokenomics",
];

function token() {
  const fromEnv = process.env.BAIDU_PUSH_TOKEN;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const file = join(homedir(), ".baidu-push-token");
  if (!existsSync(file)) {
    throw new Error(
      "No push token. Set BAIDU_PUSH_TOKEN or write the token to ~/.baidu-push-token " +
        "(百度搜索资源平台 -> 普通收录 -> API 提交 -> 准入密钥).",
    );
  }
  const t = readFileSync(file, "utf8").trim();
  if (!t) throw new Error("~/.baidu-push-token is empty");
  return t;
}

async function sitemapUrls() {
  let xml;
  if (existsSync(SITEMAP_LOCAL)) {
    xml = readFileSync(SITEMAP_LOCAL, "utf8");
  } else {
    const res = await fetch(SITEMAP_LIVE, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`GET ${SITEMAP_LIVE} -> HTTP ${res.status}`);
    xml = await res.text();
  }
  const seen = new Set();
  const urls = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      urls.push(m[1]);
    }
  }
  return urls;
}

export function orderUrls(all) {
  const known = new Set(all);
  const head = PRIORITY.filter((u) => known.has(u));
  const rest = all.filter((u) => !head.includes(u));
  const isZh = (u) => /\/zh(\/|$)/.test(new URL(u).pathname);
  // Remaining: Chinese pages first, then everything else, in sitemap order.
  return [...head, ...rest.filter(isZh), ...rest.filter((u) => !isZh(u))];
}

function loadState() {
  if (!existsSync(STATE_FILE)) return { submitted: {}, last: null };
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { submitted: {}, last: null };
  }
}

function saveState(state) {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n", "utf8");
}

async function push(urls, tok) {
  const joined = urls.join("\n");
  const url = `${ENDPOINT}?site=${encodeURIComponent(SITE)}&token=${encodeURIComponent(tok)}`;
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain", "User-Agent": UA },
      body: joined,
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new Error(`request failed: ${e.message} (check network / proxy)`);
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (json.error) {
    throw new Error(`Baidu API error ${json.error}: ${json.message || "unknown"} (HTTP ${res.status})`);
  }
  return json;
}

function parseArgs(argv) {
  return {
    dryRun: argv.includes("--dry-run"),
    zhOnly: argv.includes("--zh"),
    force: argv.includes("--force"),
    status: argv.includes("--status"),
    limit: (() => {
      const i = argv.indexOf("--limit");
      if (i === -1) return Infinity;
      const n = Number(argv[i + 1]);
      if (!Number.isInteger(n) || n <= 0) throw new Error("--limit needs a positive integer");
      return n;
    })(),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const state = loadState();

  if (args.status) {
    const sent = Object.entries(state.submitted);
    console.log(`last run: ${state.last ? `${state.last.at} (success ${state.last.success}, remain ${state.last.remain})` : "never"}`);
    console.log(`accepted URLs so far: ${sent.length}`);
    for (const [u, at] of sent.slice(-10)) console.log(`  ${at}  ${u}`);
    return;
  }

  const all = orderUrls(await sitemapUrls());
  let queue = args.zhOnly ? all.filter((u) => /\/zh(\/|$)/.test(new URL(u).pathname)) : all;
  if (!args.force) queue = queue.filter((u) => !state.submitted[u]);

  console.log(`sitemap URLs: ${all.length} | to push now: ${queue.length}${args.zhOnly ? " (zh only)" : ""}`);
  if (!queue.length) {
    console.log("Nothing new to push. Use --force to re-push.");
    return;
  }

  if (args.dryRun) {
    const preview = queue.slice(0, Math.min(args.limit === Infinity ? queue.length : args.limit, 20));
    preview.forEach((u, i) => console.log(`  ${String(i + 1).padStart(2)}. ${u}`));
    if (queue.length > preview.length) console.log(`  ... and ${queue.length - preview.length} more`);
    console.log("dry-run: nothing sent.");
    return;
  }

  const tok = token();
  let sent = 0;
  let remain = null;
  const accepted = [];
  const rejected = [];

  while (queue.length && sent < args.limit) {
    const cap = args.limit === Infinity ? queue.length : args.limit - sent;
    const want = Math.min(BATCH, cap, remain === null ? cap : remain);
    if (want <= 0) break;
    const batch = queue.slice(0, want);
    queue = queue.slice(want);

    const r = await push(batch, tok);
    remain = typeof r.remain === "number" ? r.remain : null;
    const ok = typeof r.success === "number" ? r.success : 0;
    sent += ok;
    if (ok > 0) {
      // The API returns a count, not a URL list. With a single request the
      // first `ok` URLs are the ones accepted; across batches we accept the
      // batch prefix in order.
      accepted.push(...batch.slice(0, ok));
    }
    const sameSite = r.not_same_site || [];
    const invalid = r.not_valid || [];
    rejected.push(...sameSite, ...invalid);

    console.log(
      `batch ${batch.length}: success=${ok} remain=${r.remain ?? "?"}` +
        (sameSite.length ? ` not_same_site=${sameSite.length}` : "") +
        (invalid.length ? ` not_valid=${invalid.length}` : ""),
    );
    // A batch where all URLs are duplicates ("not_same_site" / already sent)
    // returns success 0 and the same remain — without stopping we would spin.
    if (ok === 0 && sameSite.length === 0 && invalid.length === 0) break;
    if (ok === 0) break;
  }

  const at = new Date().toISOString();
  for (const u of accepted) state.submitted[u] = at;
  state.last = { at, site: SITE, success: sent, remain };
  saveState(state);

  console.log(`accepted this run: ${sent} | today's remaining quota: ${remain ?? "?"}`);
  if (rejected.length) {
    console.log(`rejected (${rejected.length}):`);
    for (const u of rejected.slice(0, 10)) console.log(`  ${u}`);
  }
  if (remain === 0) console.log("quota exhausted for today — rerun tomorrow for the rest.");
  console.log("Note: acceptance is not indexing. Check 资源平台 -> 索引量 / site:omc.network in a few days.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`error: ${e.message}`);
    process.exitCode = 1;
  });
}
