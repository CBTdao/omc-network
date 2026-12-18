#!/usr/bin/env node
/**
 * Incremental upstream scanner for the official-site news feed.
 *
 * WHY THIS EXISTS
 * The previous Content Bot scoped its search with `--since=midnight`. Any
 * substantive change that landed after the previous day's run was never seen
 * by any later "today" evaluation — overnight material was permanently lost.
 * That is the root cause of the 2026-12-04 → 12-18, 14-day news gap.
 *
 * This scanner instead uses an incremental window: from the date of the latest
 * news entry (exclusive) up to now (inclusive). Everything in between is a
 * candidate, no matter which day it landed. It is READ-ONLY — it never edits
 * news.js, never pushes. It prints a report for a human (or an agent) to decide.
 *
 * USAGE
 *   node scripts/news-upstream-scan.mjs            # human-readable report
 *   node scripts/news-upstream-scan.mjs --json     # machine-readable
 */

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");             // omc-network
const ROOTPARENT = dirname(ROOT);             // workspace: omc-network / omc-forum / omc-top
const NEWS = join(ROOT, "website/assets/data/news.js");
const REPOS = {
  forum: join(ROOTPARENT, "omc-forum"),
  top: join(ROOTPARENT, "omc-top"),
  main: ROOT,
};
// Commit paths that count as "new content" per upstream.
const PATHS = {
  forum: ["posts/"],
  top: ["glossary/", "vs/", "best/"],
  main: ["contracts/", "docs/", "website/contracts.html", "website/llms.txt", "website/airdrop.json"],
};
const PATH_LABEL = { forum: "forum post", top: "top page", main: "site progress" };

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Latest news date from the source of truth (website/assets/data/news.js). */
function latestNews() {
  const s = readFileSync(NEWS, "utf8");
  const pairs = [...s.matchAll(/date:\s*"(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]);
  const date = pairs.sort().at(-1) || "1970-01-01";
  const ids = [...s.matchAll(/id:\s*"(n\d+)"/g)].map((m) => m[1]);
  const lastId = ids.sort((a, b) => (+a.slice(1)) - (+b.slice(1))).at(-1) || "n0";
  return { date, lastId };
}

function git(repo, args) {
  try {
    return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/** Commits touching PATHS[repo] after `since` (exclusive), oldest first. */
function commitsSince(repo, since, paths) {
  if (!existsSync(join(repo, ".git"))) return [];
  const fmt = "%H%x1f%ad%x1f%s%x1e";
  const raw = git(repo, [
    "log", `--since=${since}T23:59:59`, `--pretty=format:${fmt}`,
    "--date=short", "--name-only", "--reverse", "--", ...paths,
  ]);
  const out = [];
  for (const block of raw.split("\x1e")) {
    const b = block.trim();
    if (!b) continue;
    const [head, ...files] = b.split("\n");
    const [hash, date, subject] = head.split("\x1f");
    if (!hash || !date) continue;
    if (date <= since) continue;               // strictly after the last news date
    const touched = files.map((f) => f.trim()).filter(Boolean);
    out.push({ hash: hash.slice(0, 7), date, subject: subject.trim(), files: touched });
  }
  return out;
}

/** Turn commit subjects/files into candidate news items with a URL. */
function candidates(repo, kind, commits) {
  const out = [];
  for (const c of commits) {
    const slugs = c.files
      .filter((f) => f.endsWith(".html") || f.endsWith(".md"))
      .map((f) => f.replace(/\.(html|md)$/, ""))
      .filter((s) => /(20\d{2}|[a-z0-9-]{6,})/.test(s));
    let url = null;
    if (kind === "forum" && slugs.length) url = `https://forum.omc.network/posts/${slugs[0].split("/").pop()}`;
    if (kind === "top" && slugs.length) {
      const p = slugs[0].split("/");
      const t = p[0] === "glossary" ? "glossary" : p[0] === "vs" ? "vs" : "best";
      url = `https://top.omc.network/${t}/${p.at(-1)}`;
    }
    if (kind === "main") url = "https://omc.network/omb"; // current landing page for site progress
    out.push({ ...c, kind, label: PATH_LABEL[kind], url });
  }
  return out;
}

function report() {
  const { date, lastId } = latestNews();
  const todayStr = today();
  const days = Math.round((new Date(todayStr) - new Date(date)) / 86400000);
  const all = [];
  for (const [kind, paths] of Object.entries(PATHS)) {
    const commits = commitsSince(REPOS[kind], date, paths);
    all.push(...candidates(REPOS[kind], kind, commits));
  }
  all.sort((a, b) => a.date.localeCompare(b.date) || a.hash.localeCompare(b.hash));
  return {
    generated: todayStr,
    latest_news_date: date,
    latest_news_id: lastId,
    stale_days: days,
    freshness_gate: days < 3 ? "skip (site still fresh)" : "open",
    window: `(${date}, ${todayStr}]`,
    candidate_count: all.length,
    candidates: all,
  };
}

const r = report();
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(r, null, 2));
} else {
  console.log(`News upstream scan — ${r.generated}`);
  console.log(`Latest news : ${r.latest_news_date} (${r.latest_news_id})`);
  console.log(`Stale       : ${r.stale_days} day(s) — gate: ${r.freshness_gate}`);
  console.log(`Window      : ${r.window}`);
  console.log(`Candidates  : ${r.candidate_count}`);
  for (const c of r.candidates) {
    console.log(`  [${c.date}] ${c.label}: ${c.subject}`);
    console.log(`       ${c.hash} · ${c.url}`);
  }
  if (!r.candidate_count) console.log("  (no new upstream content since the last news entry)");
}
