import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, "../..");
const top = join(workspace, "omc-top");
const forum = join(workspace, "omc-forum");
const game = join(resolve(here, ".."), "website/game");
const read = (p) => readFileSync(p, "utf8");

function dictKeys(file) {
  const src = read(file);
  return [...src.matchAll(/"([a-z0-9.]+)"\s*:/g)].map((m) => m[1]);
}

/* ---------------- TOP (AITop, comparison site) ---------------- */
test("top: atmosphere layer exists, is injected site-wide and translated", () => {
  assert.ok(existsSync(join(top, "assets/js/atmosphere.js")), "top atmosphere.js missing");
  const js = read(join(top, "assets/js/atmosphere.js"));
  const css = read(join(top, "assets/css/style.css"));
  const en = dictKeys(join(top, "assets/js/lang/en.js"));
  const zh = dictKeys(join(top, "assets/js/lang/zh.js"));

  for (const k of ["at.notice", "at.t1", "at.t2", "at.t3", "at.t4", "at.t5", "at.t6",
                   "at.fresh", "at.r1", "at.r2", "at.r3", "at.r4", "at.r5", "at.r6"]) {
    assert.ok(en.includes(k), `top en.js missing ${k}`);
    assert.ok(zh.includes(k), `top zh.js missing ${k}`);
    assert.ok(js.includes(`T("${k}")`), `top atmosphere.js omits ${k}`);
  }
  assert.doesNotMatch(js, /Math\.random|fake|placeholder|users?\s+online/i, "top uses a fabricated pattern");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, "top has no reduced-motion opt-out");
  assert.match(css, /@media print/, "top has no print guard");
});

test("top: every page loads the atmosphere script", () => {
  function walk(dir, prefix = "") {
    let out = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) out = out.concat(walk(join(dir, e.name), prefix + e.name + "/"));
      else if (e.name.endsWith(".html")) out.push(prefix + e.name);
    }
    return out;
  }
  const pages = walk(top);
  assert.ok(pages.length >= 70, `expected full top site, got ${pages.length}`);
  for (const p of pages) {
    const src = read(join(top, p));
    if (p.includes("/")) assert.match(src, /\.\.\/assets\/js\/atmosphere\.js/, `${p} missing atmosphere.js`);
    else assert.match(src, /assets\/js\/atmosphere\.js/, `${p} missing atmosphere.js`);
  }
});

/* ---------------- FORUM (DCF, warm editorial) ---------------- */
test("forum: atmosphere is appended to the shared script and translated", () => {
  const js = read(join(forum, "assets/js/main.js"));
  const css = read(join(forum, "assets/css/style.css"));
  const en = dictKeys(join(forum, "assets/js/lang/en.js"));
  const zh = dictKeys(join(forum, "assets/js/lang/zh.js"));
  assert.match(js, /dcf-topbar/, "forum has no briefing ticker");
  for (const k of ["dc.notice", "dc.t1", "dc.t2", "dc.t3", "dc.t4", "dc.t5", "dc.t6", "dc.heat",
                   "dc.r1", "dc.r2", "dc.r3", "dc.r4", "dc.r5", "dc.r6"]) {
    assert.ok(en.includes(k), `forum en.js missing ${k}`);
    assert.ok(zh.includes(k), `forum zh.js missing ${k}`);
    assert.ok(js.includes(`T("${k}")`), `forum main.js omits ${k}`);
  }
  assert.doesNotMatch(js, /Math\.random|fake|placeholder|users?\s+online/i, "forum uses a fabricated pattern");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, "forum has no reduced-motion opt-out");
  assert.match(css, /@media print/, "forum has no print guard");
});

test("forum: bilingual dictionaries are symmetric", () => {
  const en = dictKeys(join(forum, "assets/js/lang/en.js"));
  const zh = dictKeys(join(forum, "assets/js/lang/zh.js"));
  assert.deepEqual([...en].sort(), [...zh].sort(), "forum en/zh keys diverged");
});

/* ---------------- GAME (Real or AI) ---------------- */
test("game: atmosphere is zero-integration and never touches answer logic", () => {
  const js = read(join(game, "assets/game-fx.js"));
  const css = read(join(game, "assets/game-fx.css"));
  assert.match(js, /MutationObserver/, "game fx does not observe DOM changes");
  assert.match(js, /function confetti/, "game fx has no success confetti");
  assert.ok(js.includes('classList.contains("ok")'), "game fx cannot detect a correct answer");
  // Must not write any state or override the answer marking function
  assert.doesNotMatch(js, /\bfunction\s+mark\s*\(|\bfunction\s+showDaily\s*\(/, "game fx overrides answer logic");
  assert.doesNotMatch(js, /localStorage\.setItem|history\[/ , "game fx writes game state");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, "game fx has no reduced-motion opt-out");
});

test("game: every page loads the atmosphere assets", () => {
  assert.match(read(join(game, "index.html")), /assets\/game-fx\.css/, "game index missing fx css");
  assert.match(read(join(game, "index.html")), /assets\/game-fx\.js/, "game index missing fx js");
  const dailies = readdirSync(join(game, "daily")).filter((f) => f.endsWith(".html"));
  assert.ok(dailies.length >= 30, `expected daily pages, got ${dailies.length}`);
  for (const f of dailies) {
    const src = read(join(game, "daily", f));
    assert.match(src, /\.\.\/assets\/game-fx\.css/, `${f} missing fx css`);
    assert.match(src, /\.\.\/assets\/game-fx\.js/, `${f} missing fx js`);
  }
});
