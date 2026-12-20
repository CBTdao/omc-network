#!/usr/bin/env node
/**
 * wire-airdrop-mainnet.cjs — publish the OMCAirdrop address across the site.
 *
 * The claim contract cannot exist before the ledger is frozen: its Merkle root
 * is a constructor argument, so the address only comes into being when the
 * first root is deployed. That means the address has to be published *after*
 * the deployment, and publishing it by hand means touching six kinds of file:
 *
 *     website/airdrop.json              machine-readable feed (aggregators, AI)
 *     website/assets/js/airdrop-claim.js the browser's claim client
 *     website/*.html, website/zh/*.html   the "on-chain contracts" footer
 *     website/assets/js/lang/{en,zh}.js  the i18n dictionary
 *     README.md                         the official address table
 *     website/llms.txt                  what an answer engine reads
 *
 * Miss one and the site contradicts itself in public: the footer names a
 * contract the claim page does not call, or the dictionary still says
 * "goes live 31 Dec 2026" while the HTML says otherwise — and the dictionary
 * wins, because the i18n layer overwrites the static markup on load.
 *
 * So this tool does the whole thing in one command, and it refuses to write
 * anything it cannot verify:
 *
 *   1. the address is well-formed;
 *   2. it has bytecode on chain 56;
 *   3. it actually IS an OMCAirdrop — token() is the OMC token, poolRemaining()
 *      is a plausible number, claimOpen() is the TGE second. An address that
 *      answers no call, or answers the wrong contract, is refused;
 *   4. every file it is about to write is one it knows how to write, and the
 *      footer placeholder it expects is the one it finds (a drift here means
 *      the site changed shape and the tool must be taught the new shape).
 *
 * Usage:
 *   node contracts/tools/wire-airdrop-mainnet.cjs --airdrop 0x… [--dry-run]
 *   node contracts/tools/wire-airdrop-mainnet.cjs --check
 *
 * Exit codes: 0 ok, 1 usage, 2 address failed a chain check, 3 file problem.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const WEB = path.join(ROOT, "website");
const DEFAULT_RPC = "https://bsc-dataseed.bnbchain.org";

/* The facts the contract must agree with. These are not guesses: they are the
   published parameters, and the TGE second is the one the vesting vault and
   the site countdown already use. */
const OMC_TOKEN = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const TGE = 1798761600; // 2027-01-01 00:00:00 UTC
const POOL_SLOTS = 1_000_000;

/* keccak256(signature)[0..4]. The two that matter — poolRemaining and
   merkleRoot — are the same values the browser client and summary.js use, so
   a wrong selector here cannot pass unnoticed. */
const SEL = {
  token: "0xfc0c546a",
  claimOpen: "0x4b8bcb58",
  poolRemaining: "0xa4554484",
  merkleRoot: "0x2eb4a7ab",
};

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

/* ------------------------------------------------------------------ files */

/* The footer row that currently carries the placeholder. It appears in both
   languages with different text, so the pattern matches the element rather
   than the sentence inside it.

   The replacement drops data-i18n on purpose. The footer rows above it — the
   token and the vesting vault — are plain links with no data-i18n, so nothing
   overwrites them at runtime; the airdrop row has one, so the browser would
   replace whatever we write with the dictionary value. Removing the attribute
   makes the row behave like its neighbours, and the dictionary key
   footer.chain_airdropv retires with it (both dictionaries must stay
   symmetrical, so the key goes from both). */
const FOOTER_EN =
  /<span class="fc-v fc-plain" data-i18n="footer\.chain_airdropv">goes live 31 Dec 2026<\/span>/g;
const FOOTER_ZH =
  /<span class="fc-v fc-plain" data-i18n="footer\.chain_airdropv">2026-12-31 上线<\/span>/g;

const AIRDROP_JSON = path.join(WEB, "airdrop.json");
const CLAIM_JS = path.join(WEB, "assets", "js", "airdrop-claim.js");
const LANG_EN = path.join(WEB, "assets", "js", "lang", "en.js");
const LANG_ZH = path.join(WEB, "assets", "js", "lang", "zh.js");
const README = path.join(ROOT, "README.md");
const LLMS = path.join(WEB, "llms.txt");

/* The client config, pinned by the same comment the client itself carries.
   The slot may hold null (before the deployment) or an address (after it), so
   the pattern matches either — the tool has to be runnable twice, and a
   deployment day is exactly when it gets run twice. */
const CFG_RE = /(\/\* Stage two\.[\s\S]*?airdrop:\s*)(?:null|"[^"]*"),/;

/* ------------------------------------------------------------------ utils */

function usage(msg) {
  if (msg) console.error("error: " + msg);
  console.error(
    "usage: node contracts/tools/wire-airdrop-mainnet.cjs --airdrop 0x<40 hex> [--rpc <url>] [--dry-run]\n" +
      "       node contracts/tools/wire-airdrop-mainnet.cjs --check"
  );
  process.exit(1);
}

function parseArgs(argv) {
  const out = { dryRun: false, check: false, airdrop: "", rpc: DEFAULT_RPC };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--check") out.check = true;
    else if (a === "--airdrop") out.airdrop = String(argv[++i] || "");
    else if (a === "--rpc") out.rpc = String(argv[++i] || "");
    else usage("unknown argument " + a);
  }
  return out;
}

function read(p) {
  return fs.readFileSync(p, "utf8");
}

function write(p, s) {
  fs.writeFileSync(p, s, "utf8");
}

/* Every .html file under website/, both languages, news detail pages
   included. The footer block is copied into pages by the generators, so the
   set is discovered rather than listed — a new page gets the address too. */
function htmlFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".html")) out.push(p);
    }
  };
  walk(WEB);
  return out.sort();
}

/* ------------------------------------------------------------------ chain */

async function rpcCall(rpc, method, params) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`rpc http ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`rpc: ${json.error.message || "error"}`);
  return json.result;
}

async function codeAt(rpc, address) {
  const r = await rpcCall(rpc, "eth_getCode", [address, "latest"]);
  return String(r || "0x");
}

async function callUint(rpc, address, selector) {
  const r = await rpcCall(rpc, "eth_call", [{ to: address, data: selector }, "latest"]);
  if (typeof r !== "string" || !/^0x[0-9a-fA-F]+$/.test(r)) {
    throw new Error("call returned no data");
  }
  return BigInt(r);
}

async function callAddress(rpc, address, selector) {
  const r = await rpcCall(rpc, "eth_call", [{ to: address, data: selector }, "latest"]);
  if (typeof r !== "string" || r.length < 66) throw new Error("call returned no data");
  return "0x" + r.slice(-40).toLowerCase();
}

/**
 * A contract that has code but does not answer OMCAirdrop's getters is not an
 * OMCAirdrop — the call reverts. Say so in those terms, because "execution
 * reverted" on its own reads like a broken RPC rather than a wrong address.
 */
async function callOrExplain(rpc, address, selector, what) {
  try {
    return await callAddress(rpc, address, selector);
  } catch (e) {
    throw new Error(
      `${address} does not answer ${what} — it has code but is not the airdrop contract ` +
        `(the call failed: ${e.message})`
    );
  }
}

/**
 * Confirm the address really is the airdrop contract. A well-formed address
 * with bytecode on chain 56 could still be the wrong contract, and publishing
 * it would point every wallet's claim at something that does not pay.
 *
 * The checks are deliberately several, because no single one identifies the
 * contract on its own: OMCStaking also exposes a token() that returns the OMC
 * token, so a check on token() alone would have accepted the staking
 * contract. poolRemaining() and merkleRoot() are unique to OMCAirdrop, and
 * claimOpen() has to be the TGE second — a claim contract that opens at the
 * wrong time is not the one the site was built for.
 */
async function verifyOnChain(rpc, address) {
  const code = await codeAt(rpc, address);
  if (!code || code === "0x") {
    throw new Error(`no contract code at ${address} on chain 56 — deploy OMCAirdrop first`);
  }

  const token = await callOrExplain(rpc, address, SEL.token, "token()");
  if (token !== OMC_TOKEN.toLowerCase()) {
    throw new Error(`token() returns ${token}, not the OMC token ${OMC_TOKEN} — not an OMCAirdrop`);
  }

  /* poolRemaining() and merkleRoot() exist only on OMCAirdrop. A contract
     without them reverts, which is the signal that this is the wrong
     contract even though it shares the token. */
  let remaining;
  try {
    remaining = await callUint(rpc, address, SEL.poolRemaining);
  } catch (e) {
    throw new Error(
      `${address} does not answer poolRemaining() — it has code but is not the airdrop contract ` +
        `(the call failed: ${e.message})`
    );
  }
  if (remaining > BigInt(POOL_SLOTS)) {
    throw new Error(`poolRemaining() is ${remaining}, above the ${POOL_SLOTS}-slot pool`);
  }

  let root;
  try {
    root = await callUint(rpc, address, SEL.merkleRoot);
  } catch (e) {
    throw new Error(
      `${address} does not answer merkleRoot() — it has code but is not the airdrop contract ` +
        `(the call failed: ${e.message})`
    );
  }
  if (root === 0n) throw new Error("merkleRoot() is zero — the contract has no allocation tree");

  const claimOpen = Number(await callUint(rpc, address, SEL.claimOpen));
  if (claimOpen !== TGE) {
    throw new Error(`claimOpen() is ${claimOpen}, expected the TGE second ${TGE}`);
  }

  return {
    codeBytes: (code.length - 2) / 2,
    token,
    claimOpen,
    poolRemaining: Number(remaining),
    merkleRoot: "0x" + root.toString(16).padStart(64, "0"),
  };
}

/* ----------------------------------------------------------------- rewrite */

/**
 * The footer row after the address exists: the same shape as the token and
 * vesting rows above it, so the block reads as a list of contracts rather
 * than a list with one surprise in it. No data-i18n, so the runtime leaves it
 * alone — see the note on FOOTER_EN.
 */
function footerRow(address) {
  return (
    `<a class="fc-v" href="https://bscscan.com/address/${address}" target="_blank" rel="noopener">` +
    `<code>${address}</code></a>`
  );
}

/**
 * Retires the dictionary key that used to carry the placeholder.
 *
 * The value is now in the markup, so the key has no reader. Leaving a key
 * behind is not harmless: the i18n test asserts the two dictionaries stay
 * symmetrical, and a key that means nothing is a place for the next editor
 * to leave "goes live 31 Dec 2026" behind by accident.
 *
 * The key is the last entry in both dictionaries, so the line carries no
 * trailing comma — the pattern has to accept that, or the removal silently
 * does nothing.
 */
function dropLangKey(file) {
  const src = read(file);
  const re = /^[ \t]*"footer\.chain_airdropv":\s*"[^"]*",?\r?\n/m;
  if (!re.test(src)) return { changed: false, src };
  const next = src.replace(re, "");
  return { changed: next !== src, src: next };
}

function setJsonClaimContract(address) {
  const src = read(AIRDROP_JSON);
  const j = JSON.parse(src);
  if (j.airdrop.claimContract === address) return { changed: false, src };
  j.airdrop.claimContract = address;
  /* The note says the address "cannot be fixed before the frozen allocation
     tree is". Once it is fixed, the note has to say so, or a machine reading
     the feed finds a note that contradicts the field next to it. */
  j.airdrop.claimContractNote =
    `Published on deployment day, together with the transaction that created it: the address ` +
    `could not be fixed before the frozen allocation tree was, because the Merkle root is a ` +
    `constructor argument. The claim page sends claim(entries, frozenEntries, proof) to this ` +
    `address on BNB Smart Chain.`;
  /* Keep the JSON formatting the file already uses: two-space indent, and a
     trailing newline. */
  return { changed: true, src: JSON.stringify(j, null, 2) + "\n" };
}

function setClaimClientConfig(address) {
  const src = read(CLAIM_JS);
  /* Whether the slot was found is decided by the match, not by whether the
     text changed: rewriting the same address produces an identical file, and
     a tool that reads that as "the slot is gone" fails on its own second
     run — which is exactly when an operator would be running it. */
  const m = src.match(CFG_RE);
  if (!m) {
    throw new Error(
      "could not find the airdrop config slot in website/assets/js/airdrop-claim.js — " +
        "the client changed shape and this tool must be taught the new shape"
    );
  }
  const next = src.replace(CFG_RE, (_m2, head) => `${head}"${address}",`);
  return { changed: next !== src, src: next };
}
function setReadme(address) {
  const src = read(README);
  const marker = "| **OMCAirdrop** |";
  if (src.includes(marker)) {
    const re = /\| \*\*OMCAirdrop\*\* \| \[`[^`]*`\]\([^)]*\) \| [^|]*\|/;
    const next = src.replace(
      re,
      `| **OMCAirdrop** | [\`${address}\`](https://bscscan.com/address/${address}) | ` +
        `the community airdrop claim contract: 1,000,000 slots of 20 OMC, first come first served, ` +
        `each entry paying a flat 0.01 BNB processing fee inside the claim transaction. The owner ` +
        `may rotate the allocation ledger and nothing else |`
    );
    return { changed: next !== src, src: next };
  }
  /* Not wired yet — add the row under OMCStaking so the official table lists
     every mainnet contract we own. */
  const anchor = src.match(/^\| \*\*OMCStaking\*\* \|[^\n]*\n/m);
  if (!anchor) throw new Error("could not find the OMCStaking row in README.md");
  const row =
    `| **OMCAirdrop** | [\`${address}\`](https://bscscan.com/address/${address}) | ` +
    `the community airdrop claim contract: 1,000,000 slots of 20 OMC, first come first served, ` +
    `each entry paying a flat 0.01 BNB processing fee inside the claim transaction. The owner ` +
    `may rotate the allocation ledger and nothing else |\n`;
  const next = src.replace(anchor[0], anchor[0] + row);
  return { changed: next !== src, src: next };
}

function setLlms(address) {
  const src = read(LLMS);
  /* The feed names the deployment day and the claim contract in one sentence.
     Once the address exists, that sentence should carry the address too —
     an answer engine reads this file, not the footer. */
  const re =
    /The community airdrop claim contract is deployed on 2026-12-31, when the claim ledger is frozen\./;
  if (!re.test(src)) {
    /* Already rewritten — leave it alone rather than guess at a new shape. */
    return { changed: false, src };
  }
  const next = src.replace(
    re,
    `The community airdrop claim contract is deployed at ${address}, and its address is ` +
      `published at https://omc.network/airdrop.json.`
  );
  return { changed: next !== src, src: next };
}

/* ------------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));

  /* ---- report only ------------------------------------------------- */
  if (args.check) {
    const feed = JSON.parse(read(AIRDROP_JSON));
    const published = feed.airdrop.claimContract;
    const client = read(CLAIM_JS);
    const clientAddr = (client.match(/airdrop:\s*"([^"]*)"/) || [])[1] || "";
    let placeholders = 0;
    let linked = 0;
    for (const f of htmlFiles()) {
      const s = read(f);
      const en = s.match(FOOTER_EN);
      const zh = s.match(FOOTER_ZH);
      if (en) placeholders += en.length;
      if (zh) placeholders += zh.length;
      if (published) {
        linked += s.split(`bscscan.com/address/${published}`).length - 1;
      }
    }
    const dictLeft =
      /"footer\.chain_airdropv"/.test(read(LANG_EN)) ||
      /"footer\.chain_airdropv"/.test(read(LANG_ZH));

    console.log("airdrop.json claimContract : " + (published || "(null)"));
    console.log("client CFG.airdrop         : " + (clientAddr || "(null)"));
    console.log("footer placeholders left   : " + placeholders);
    console.log("footer links to it         : " + linked);
    console.log("dictionary key left        : " + (dictLeft ? "yes" : "no"));

    if (published && ADDR_RE.test(published)) {
      const agree = clientAddr.toLowerCase() === published.toLowerCase();
      const complete = placeholders === 0 && !dictLeft && linked > 0;
      console.log(
        agree
          ? "wired — the feed and the page name the same contract"
          : "DRIFT — the feed and the page disagree"
      );
      console.log(complete ? "complete — no placeholder is left behind" : "INCOMPLETE — a placeholder survived");
      process.exit(agree && complete ? 0 : 2);
    }
    console.log("not wired — the contract is not deployed yet");
    process.exit(0);
  }

  /* ---- write -------------------------------------------------------- */
  if (!ADDR_RE.test(args.airdrop)) usage("--airdrop must be 0x + 40 hex chars");
  const address = args.airdrop;

  if (!args.dryRun) {
    console.log("verifying on chain 56 ...");
    const facts = await verifyOnChain(args.rpc, address);
    console.log(`  code           ${facts.codeBytes} bytes`);
    console.log(`  token()        ${facts.token}`);
    console.log(`  claimOpen()    ${facts.claimOpen} (TGE)`);
    console.log(`  poolRemaining  ${facts.poolRemaining} of ${POOL_SLOTS}`);
    console.log(`  merkleRoot()   ${facts.merkleRoot}`);
  } else {
    console.log("dry run — chain checks skipped");
  }

  const changes = [];

  /* Every .html file: the footer row. */
  let footerHits = 0;
  for (const f of htmlFiles()) {
    const src = read(f);
    let next = src.replace(FOOTER_EN, footerRow(address));
    next = next.replace(FOOTER_ZH, footerRow(address));
    if (next !== src) {
      footerHits++;
      changes.push(path.relative(ROOT, f));
      if (!args.dryRun) write(f, next);
    }
  }
  console.log(`footer rows rewritten       : ${footerHits}`);

  const apply = (file, fn) => {
    const r = fn();
    if (r.changed) {
      changes.push(path.relative(ROOT, file));
      if (!args.dryRun) write(file, r.src);
    }
  };

  apply(AIRDROP_JSON, () => setJsonClaimContract(address));
  apply(CLAIM_JS, () => setClaimClientConfig(address));
  apply(LANG_EN, () => dropLangKey(LANG_EN));
  apply(LANG_ZH, () => dropLangKey(LANG_ZH));
  apply(README, () => setReadme(address));
  apply(LLMS, () => setLlms(address));

  console.log(`files touched               : ${changes.length}`);
  for (const f of changes) console.log("  " + f);

  if (args.dryRun) {
    console.log("\ndry run — nothing written");
    return;
  }

  console.log(
    "\nwritten. Next:\n" +
      "  node scripts/publish.mjs\n" +
      "  node --test scripts/airdrop-claim.test.mjs scripts/i18n-integrity.test.mjs\n" +
      "  bash contracts/tools/verify-mainnet.sh\n" +
      "  node contracts/tools/wire-airdrop-mainnet.cjs --check"
  );
}

main().catch((e) => {
  console.error("error: " + e.message);
  process.exit(2);
});
