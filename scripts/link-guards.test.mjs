import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "website");
const read = (p) => fs.readFileSync(p, "utf8");
const walk = (dir, ext, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "assets"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
};

test("news sub-pages use root-absolute asset paths", () => {
  const dirs = [path.join(WEB, "news"), path.join(WEB, "zh", "news")];
  let n = 0;
  for (const d of dirs) {
    for (const f of walk(d, ".html")) {
      const s = read(f);
      assert.doesNotMatch(s, /(href|src)="assets\//, `${path.relative(ROOT, f)} has relative assets link`);
      n++;
    }
  }
  assert.ok(n >= 20, "expected at least 20 news pages checked");
});

test("footer Architecture link always targets an anchor that exists", () => {
  for (const f of walk(WEB, ".html")) {
    const s = read(f);
    const re = /<a href="([^"]*#about)"[^>]*data-i18n="f\.arch"/g;
    let m;
    while ((m = re.exec(s))) {
      assert.equal(m[1], "/about#about", `${path.relative(ROOT, f)} f.arch -> ${m[1]}`);
    }
  }
  assert.match(read(path.join(WEB, "about.html")), /id="about"/);
});

test("whitepaper section-5 anchors use the real id (sec5, not s5)", () => {
  const targets = [
    "news.html", "zh/news.html", "assets/data/news.js",
    "news/feed.xml", "zh/news/feed.xml",
  ];
  for (const t of targets) {
    const s = read(path.join(WEB, t));
    assert.doesNotMatch(s, /#s5\b/, `${t} still links to #s5`);
  }
  assert.match(read(path.join(WEB, "whitepaper.html")), /id="sec5"/);
  assert.match(read(path.join(WEB, "zh", "whitepaper.html")), /id="sec5"/);
});

test("four sitemaps exist and declare at least one URL", () => {
  const maps = [
    path.join(WEB, "sitemap.xml"),
    path.join(WEB, "game", "sitemap.xml"),
    path.join(ROOT, "..", "omc-top", "sitemap.xml"),
    path.join(ROOT, "..", "omc-forum", "sitemap.xml"),
  ];
  for (const m of maps) {
    assert.ok(fs.existsSync(m), `${m} missing`);
    assert.match(read(m), /<loc>https:\/\/[^<]+<\/loc>/, `${m} has no <loc>`);
  }
});

test("IndexNow key files exist on all four hosts (root + game)", () => {
  const key = "indexnow-e62acfacc59298d13c35b93507e79f3b.txt";
  const files = [
    path.join(WEB, key), path.join(WEB, "game", key),
    path.join(ROOT, "..", "omc-top", key), path.join(ROOT, "..", "omc-forum", key),
  ];
  for (const f of files) {
    assert.ok(fs.existsSync(f), `${f} missing`);
    assert.equal(read(f).trim(), key.replace(/\.txt$/, ""));
  }
});
