import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

/**
 * Guards for contracts/tools/wire-airdrop-mainnet.cjs — the tool that
 * publishes the OMCAirdrop address across the site on deployment day.
 *
 * The tool itself cannot be tested against the real contract before the
 * contract exists (its Merkle root is a constructor argument, so the address
 * is only real after the 12/31 freeze). What can be tested now is everything
 * that does not need a chain: that the tool's file patterns still match the
 * site, that the two dictionaries stay symmetrical after the key retires, and
 * that the claim client and the machine-readable feed keep agreeing.
 *
 * The failure these guard against is concrete. Publishing an address means
 * editing six kinds of file, and the i18n layer overwrites static markup on
 * load — so a footer that names the contract in the HTML but not in the
 * dictionary shows the old sentence to every reader, and nobody notices,
 * because the HTML is correct.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(root, "contracts", "tools", "wire-airdrop-mainnet.cjs");
const WEB = join(root, "website");
const read = (p) => readFileSync(join(root, p), "utf8");

function htmlFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".html")) out.push(p);
    }
  };
  walk(WEB);
  return out.sort();
}

const feed = JSON.parse(read("website/airdrop.json"));

test("the wiring tool exists and is executable as a node script", () => {
  assert.ok(existsSync(TOOL), "contracts/tools/wire-airdrop-mainnet.cjs must exist");
  const src = readFileSync(TOOL, "utf8");
  assert.match(src, /#!/, "the tool needs a shebang so it can be run directly");
});

test("the tool reports the wiring state", () => {
  /* Before the deployment the address is null and the site says so; after it,
     the tool reports that the feed and the page agree. Either way the tool
     has to run and say something — a tool that only works before the
     deployment is a tool that fails on the day it is needed. */
  const out = execFileSync(process.execPath, [TOOL, "--check"], { encoding: "utf8" });
  assert.match(out, /airdrop\.json claimContract/);
  assert.match(out, /footer placeholders left/);
  if (feed.airdrop.claimContract === null) {
    assert.match(out, /not wired/, "the tool must say the contract is not deployed yet");
  } else {
    assert.match(out, /wired/, "the tool must report the contract as wired");
    assert.match(out, /complete/, "no placeholder may survive the wiring");
  }
});

test("the tool refuses a malformed address before touching the network", () => {
  let failed = false;
  try {
    execFileSync(process.execPath, [TOOL, "--airdrop", "0x123"], { encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    failed = true;
    assert.match(String(e.stderr), /must be 0x \+ 40 hex chars/);
  }
  assert.ok(failed, "a malformed address must not be accepted");
});

test("the dry run touches every footer that carries the placeholder", () => {
  /* The dry run is the rehearsal the operator does before the real thing, so
     its count has to match what is actually in the site — otherwise a page
     that is not in the pattern silently keeps the old sentence.

     Before the deployment the site still carries the placeholder and the
     count must be non-zero; after it, the placeholders are gone and the
     dry run has nothing to rewrite, which is the whole point. */
  let placeholders = 0;
  for (const f of htmlFiles()) {
    const s = readFileSync(f, "utf8");
    placeholders += (s.match(/data-i18n="footer\.chain_airdropv"/g) || []).length;
  }

  const out = execFileSync(process.execPath, [TOOL, "--airdrop", "0x" + "ab".repeat(20), "--dry-run"], {
    encoding: "utf8",
  });
  const m = out.match(/footer rows rewritten\s*:\s*(\d+)/);
  assert.ok(m, "the dry run must report how many footer rows it rewrites");
  assert.equal(Number(m[1]), placeholders, "every placeholder must be matched, none left behind");
  assert.match(out, /dry run — nothing written/, "a dry run must not write");

  if (feed.airdrop.claimContract === null) {
    assert.ok(placeholders > 0, "before the deployment the site must still carry the placeholder");
  } else {
    assert.equal(placeholders, 0, "after the deployment no placeholder may survive");
  }
});

test("the dry run leaves the working tree untouched", () => {
  const before = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  execFileSync(process.execPath, [TOOL, "--airdrop", "0x" + "cd".repeat(20), "--dry-run"], {
    cwd: root,
    encoding: "utf8",
  });
  const after = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  assert.equal(after, before, "the dry run must not modify any file");
});

test("the claim client and the machine-readable feed name the same contract", () => {
  /* The same assertion the runtime makes, run here so a disagreement is
     caught before it is published rather than after. */
  const client = read("website/assets/js/airdrop-claim.js");
  const fromClient = (client.match(/airdrop:\s*"([^"]*)"/) || [])[1] || null;
  assert.equal(
    fromClient,
    feed.airdrop.claimContract,
    "the claim client and airdrop.json must name the same claim contract"
  );
});

test("the footer never shows a placeholder while the address is live", () => {
  /* The i18n layer overwrites [data-i18n] elements with the dictionary value
     on load. A footer row that keeps the attribute and keeps the old
     dictionary value shows the old sentence even though the HTML below it
     was rewritten — so the two have to move together. */
  const wired = feed.airdrop.claimContract !== null;
  for (const f of htmlFiles()) {
    const s = readFileSync(f, "utf8");
    if (wired) {
      assert.doesNotMatch(
        s,
        /data-i18n="footer\.chain_airdropv"/,
        `${f} still carries the pre-deployment footer attribute`
      );
    }
  }
});

test("the dictionary key is retired exactly when the address is live", () => {
  const en = read("website/assets/js/lang/en.js");
  const zh = read("website/assets/js/lang/zh.js");
  const inEn = /"footer\.chain_airdropv":/.test(en);
  const inZh = /"footer\.chain_airdropv":/.test(zh);
  assert.equal(inEn, inZh, "the two dictionaries must agree on this key");

  if (feed.airdrop.claimContract === null) {
    assert.ok(inEn, "before the deployment the key must still carry the placeholder");
    assert.match(en, /"footer\.chain_airdropv":\s*"goes live 31 Dec 2026"/);
    assert.match(zh, /"footer\.chain_airdropv":\s*"2026-12-31 上线"/);
  } else {
    assert.ok(!inEn, "once the address is live the key has no reader and must be gone");
  }
});

test("the two dictionaries stay symmetrical", () => {
  /* The i18n test asserts this too, but it also asserts a key count; this
     one is about the specific key the wiring tool touches. */
  const load = (p, name) => {
    const sandbox = { window: {} };
    runInNewContext(read(p), sandbox);
    return Object.keys(sandbox.window.I18N[name]);
  };
  const en = load("website/assets/js/lang/en.js", "en");
  const zh = load("website/assets/js/lang/zh.js", "zh");
  assert.deepEqual(
    en.filter((k) => !zh.includes(k)),
    [],
    "every English key must exist in Chinese"
  );
  assert.deepEqual(
    zh.filter((k) => !en.includes(k)),
    [],
    "every Chinese key must exist in English"
  );
});
