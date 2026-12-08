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

test("the announcement ticker is constrained to the nav content width, not full-bleed", () => {
  const m = CSS.match(/\.omc-ticker\s*\{([\s\S]*?)\}/);
  assert.ok(m, "no .omc-ticker rule found");
  const block = m[1];
  assert.match(block, /max-width:\s*var\(--maxw\)/, "ticker is not capped to the nav container width");
  assert.match(block, /margin:\s*0\s+auto/, "ticker is not centered like the nav content");
  assert.match(block, /padding:\s*0\s+24px/, "ticker padding does not match .nav-inner");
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

/* ---- Layer II: richer atmosphere, still honest and decorative ---- */
test("layer II adds all decorative components", () => {
  assert.match(JS, /function initLiveAtmosphereII/, "no layer II initializer");
  for (const fn of [
    "buildOnline", "buildChainLive", "buildCountUp", "buildCube",
    "buildMagnetic", "buildParticles", "buildScenes", "build404"
  ]) {
    assert.match(JS, new RegExp(`function ${fn}\\(`), `missing layer II component ${fn}`);
  }
  assert.match(JS, /window\.omcTxTimeline\s*=/, "transaction timeline hook missing");
  assert.match(JS, /window\.omcConfetti\s*=/, "confetti hook missing");
});

test("community online is a deterministic time model, never a fixed number", () => {
  const s = JS.indexOf("function initLiveAtmosphereII");
  const layer = JS.slice(s);
  assert.match(layer, /function onlineValue\(/, "online value is not computed");
  assert.match(layer, /Math\.sin/, "online count is not smoothly derived from time");
  assert.match(layer, /hash32\(/, "online noise is not deterministic");
  assert.doesNotMatch(layer, /Math\.random/, "online count uses randomness");
  /* the visible copy calls it an overview, not a precise headcount */
  assert.match(EN, /"atm\.online\.hint"[^}]*estimate/i, "online copy is not labelled as an estimate");
});

test("on-chain board reads a real RPC; transaction timeline follows real receipts", () => {
  const s = JS.indexOf("function initLiveAtmosphereII");
  const layer = JS.slice(s);
  assert.match(layer, /eth_blockNumber/, "live board does not read a real chain metric");
  assert.match(layer, /fetch\(rpc/, "live board does not hit a live endpoint");
  /* the timeline is advanced by the claim receipt branch, not on a timer */
  const claimBranch = JS.slice(JS.indexOf("js.toast_claim_sent"), JS.indexOf("const CLAIM_ERR_KEY"));
  assert.match(claimBranch, /omcTxTimeline\.show\(r\.hash, 2\)/, "timeline does not advance on broadcast");
  assert.match(claimBranch, /omcTxTimeline\.show\(r\.hash, 4\)/, "timeline does not complete on confirmation");
  assert.match(claimBranch, /omcConfetti\(\)/, "confetti not fired on confirmed success");
});

test("layer II styles honour reduced-motion and print", () => {
  for (const cls of [
    "omc-online", "omc-chainlive", "omc-cube", "omc-timeline",
    "omc-confetti", "omc-netcanvas", "omc-magnet", "omc-scene", "omc-404-glitch"
  ]) {
    assert.match(CSS, new RegExp(`\\.${cls}\\b`), `missing style for .${cls}`);
  }
  assert.match(CSS, /@keyframes omc-cube-spin/, "3D showcase animation missing");
  assert.match(CSS, /@keyframes omc-glitch/, "404 easter egg animation missing");
  /* layer II opt-outs appear after the layer I ones */
  const tail = CSS.slice(CSS.indexOf("LIVE ATMOSPHERE LAYER II"));
  assert.match(tail, /@media \(prefers-reduced-motion: reduce\)/, "layer II has no reduced-motion opt-out");
  assert.match(tail, /@media print[\s\S]*\.omc-online/, "layer II not hidden in print");
});

test("colour atmosphere layer warms the palette and honours reduced-motion", () => {
  const c = CSS.slice(CSS.indexOf("COLOR ATMOSPHERE LAYER"));
  assert.ok(c.length > 0, "colour atmosphere layer missing");
  assert.match(c, /@keyframes omc-aurora-drift/, "aurora drift animation missing");
  assert.match(c, /@keyframes omc-grad-flow/, "flowing gradient animation missing");
  assert.match(c, /@keyframes omc-shine/, "button shine animation missing");
  assert.match(c, /body::before[\s\S]*omc-aurora-drift/, "aurora not applied to background");
  assert.match(c, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/, "colour layer has no reduced-motion opt-out");
  assert.match(c, /@media print/, "colour layer has no print guard");
});

test("layer II dictionaries declare every key symmetrically", () => {
  const keys = [
    "atm.online", "atm.online.hint",
    "atm.chainlive.tag", "atm.chainlive.block", "atm.chainlive.tip", "atm.chainlive.link",
    "atm.cube1", "atm.cube2", "atm.cube3", "atm.cube4", "atm.cube5", "atm.cube6", "atm.cube.desc",
    "atm.step1", "atm.step2", "atm.step3", "atm.step4"
  ];
  for (const k of keys) {
    const re = new RegExp(`"${k.replace(/\./g, "\\.")}"\\s*:`);
    assert.match(EN, re, `en.js missing ${k}`);
    assert.match(ZH, re, `zh.js missing ${k}`);
  }
});

test("page-specific atmosphere is path-scoped, dictionary-driven and motion-safe", () => {
  assert.match(JS, /function initPageAtmosphere/, "no page-specific atmosphere initializer");
  const start = JS.indexOf("function initPageAtmosphere");
  const layer = JS.slice(start);
  assert.match(layer, /location\.pathname/, "page fx is not scoped by path");
  assert.match(layer, /replace\(\/\^\\\/zh/, "zh path is not normalized");
  for (const t of ["home", "airdrop", "stake", "compute", "calculator", "news", "doc", "legal"]) {
    assert.match(layer, new RegExp(`"${t}"`), `missing page type ${t}`);
  }
  for (const k of ["atm.m1", "atm.m2", "atm.m3", "atm.m4", "atm.fx.live", "atm.fx.airdrop",
                   "atm.fx.stake", "atm.stake.stream", "atm.fx.compute", "atm.fx.calculator",
                   "atm.fx.news", "atm.fx.doc", "atm.fx.legal"]) {
    assert.ok(layer.includes(`"${k}"`), `page fx omits dictionary key ${k}`);
    const re = new RegExp(`"${k.replace(/\./g, "\\.")}"\\s*:`);
    assert.match(EN, re, `en.js missing ${k}`);
    assert.match(ZH, re, `zh.js missing ${k}`);
  }
  assert.doesNotMatch(layer, /Math\.random|fake|placeholder|users?\s+online/i, "page fx uses a fabricated pattern");
  const cStart = CSS.indexOf("PAGE-SPECIFIC ATMOSPHERE");
  const c = CSS.slice(cStart);
  assert.match(c, /@media \(prefers-reduced-motion: reduce\)/, "page fx has no reduced-motion opt-out");
  assert.match(c, /@media print/, "page fx has no print guard");
});
