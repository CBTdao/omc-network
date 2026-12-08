import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

const CSS = read("website/assets/css/app.css");
const JS = read("website/assets/js/main.js");
const EN = read("website/assets/js/lang/en.js");
const ZH = read("website/assets/js/lang/zh.js");

test("every HTML page loads the shared CSS and JS that carry the atmosphere layer", () => {
  const pages = readdirSync(join(root, "website"), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".html"))
    .map((e) => e.name);
  assert.ok(pages.length >= 18, `expected the full site, got ${pages.length} pages`);
  for (const p of pages) {
    const html = read(`website/${p}`);
    assert.match(html, /assets\/css\/app\.css/, `${p} is missing the shared stylesheet`);
    assert.match(html, /assets\/js\/main\.js/, `${p} is missing the shared script`);
  }
});

test("the site-wide script injects all five atmosphere components", () => {
  assert.match(JS, /function initLiveAtmosphere/, "no site-wide atmosphere initializer");
  for (const fn of ["buildTicker", "buildProgress", "buildPulses", "buildHappenings", "buildReel"]) {
    assert.match(JS, new RegExp(`function ${fn}\\(`), `missing component ${fn}`);
  }
  assert.match(JS, /insertAdjacentElement\("afterend", ticker\)/, "ticker is not placed under the nav");
  assert.match(JS, /insertAdjacentElement\("beforebegin", reel\)/, "reel is not placed above the footer");
});

test("all atmosphere copy is translated — no hardcoded English strings in the DOM builder", () => {
  const start = JS.indexOf("function initLiveAtmosphere");
  const layer = JS.slice(start);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    assert.match(layer, new RegExp(`T\\("atm\\.t${n}"\\)`), `announcement ${n} is not from the dictionary`);
    assert.match(layer, new RegExp(`T\\("atm\\.r${n}"\\)`), `reel item ${n} is not from the dictionary`);
  }
  for (const i of [1, 2, 3, 4]) {
    for (const field of ["tag", "t", "d", "cta"]) {
      assert.match(layer, new RegExp(`T\\("atm\\.h${i}\\.${field}"\\)`), `card ${i}.${field} is hardcoded`);
    }
  }
  assert.match(layer, /typeof window\.i18nT === "function"/, "no i18n fallback guard");
  assert.match(layer, /i18n:changed/, "language switch does not re-render the layer");
});

test("no invented activity: atmosphere layer states only published facts", () => {
  const start = JS.indexOf("function initLiveAtmosphere");
  const layer = JS.slice(start);
  /* These are the classic fake-urgency patterns. None belong on this site. */
  for (const pattern of [
    /users?\s+online/i,
    /people\s+(are\s+)?(viewing|watching|claiming)/i,
    /just\s+(claimed|joined|won)/i,
    /Math\.random/,
    /fake/i,
    /placeholder/i
  ]) {
    assert.doesNotMatch(layer, pattern, `fake-activity pattern slipped in: ${pattern}`);
  }
});

test("atmosphere styles exist and honour reduced-motion and print", () => {
  for (const cls of [
    "omc-ticker", "omc-progress", "omc-pulse", "omc-happen",
    "omc-rail", "omc-rail-card", "omc-reel", "omc-lift"
  ]) {
    assert.match(CSS, new RegExp(`\\.${cls}\\b`), `missing style for .${cls}`);
  }
  assert.match(CSS, /@keyframes omc-marquee/, "marquee animation missing");
  assert.match(CSS, /@keyframes omc-reel/, "reel animation missing");
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/, "no reduced-motion fallback");
  assert.match(CSS, /@media print[\s\S]*\.omc-ticker/, "atmosphere not hidden in print");
});

test("the dictionaries declare the atmosphere keys symmetrically", () => {
  const keys = [];
  for (let i = 1; i <= 6; i++) { keys.push(`atm.t${i}`, `atm.r${i}`); }
  for (let i = 1; i <= 4; i++) {
    for (const f of ["tag", "t", "d", "cta"]) keys.push(`atm.h${i}.${f}`);
  }
  keys.push("atm.live", "atm.notice", "atm.swipe", "atm.happen");
  for (const k of keys) {
    assert.match(EN, new RegExp(`"${k.replace(/\./g, "\\.")}"\\s*:`), `en.js missing ${k}`);
    assert.match(ZH, new RegExp(`"${k.replace(/\./g, "\\.")}"\\s*:`), `zh.js missing ${k}`);
  }
});

test("language switch rebuilds translated nodes without stacking duplicates", () => {
  const start = JS.indexOf("function initLiveAtmosphere");
  const layer = JS.slice(start);
  assert.match(layer, /document\.querySelectorAll\("\.omc-ticker, \.omc-happen, \.omc-reel"\)/, "old nodes are not removed before rebuild");
  assert.match(layer, /\.forEach\(\(el\) => el\.remove\(\)\)/, "rebuild does not remove old nodes");
});
