#!/usr/bin/env node
/**
 * One command to publish a content change from a workstation.
 *
 * The GitHub Actions job runs the same chain on every push to main. This script
 * exists for the cases where the job is not available (no workflow scope on the
 * deploy token, working offline, or wanting to see the diff before pushing) and
 * for the one thing CI deliberately does not hold: the Bing API key.
 *
 *   node scripts/publish.mjs             # rebuild, verify, then notify
 *   node scripts/publish.mjs --no-push   # rebuild + verify only (no network)
 *
 * The order is load-bearing. build_news.py writes the pages and feeds,
 * build_llms_full.py reads those pages, inject_facts.py stamps dateModified and
 * the identity block, and build_sitemap.py reads those stamps for lastmod.
 * Running the sitemap builder earlier produces dates that describe the previous
 * version of every page.
 */

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PY = process.platform === "win32" ? "python" : "python3";
const noPush = process.argv.includes("--no-push");

const steps = [
  ["rebuild news pages and feeds", PY, ["website/tools/build_news.py"]],
  ["rebuild full-text dumps", PY, ["website/tools/build_llms_full.py"]],
  ["stamp facts and identity", PY, ["website/tools/inject_facts.py"]],
  ["rebuild sitemap", PY, ["website/tools/build_sitemap.py"]],
  ["verify news", PY, ["website/tools/build_news.py", "--check"]],
  ["verify facts", PY, ["website/tools/inject_facts.py", "--check"]],
  ["verify sitemap", PY, ["website/tools/build_sitemap.py", "--check"]],
  ["run Node guards", process.execPath, [
    "--test", "scripts/seo-coverage.test.mjs", "scripts/news-static.test.mjs",
    "scripts/entity-identity.test.mjs", "scripts/i18n-integrity.test.mjs",
    // Catches pages that make it into the sitemap but not into llms-full.txt,
    // e.g. a new per-article detail page whose slug was never registered.
    "scripts/ai-readiness.test.mjs",
    // The claim contract accepts one construction only, so the tree builder has
    // to stay byte-identical to the cross-checked one — and the page has to
    // hand-encode the same calldata, since the browser carries no ABI library.
    "scripts/airdrop-ledger.test.mjs",
    "scripts/airdrop-claim.test.mjs",
    // The tool that publishes the claim contract's address on deployment day.
    // Its patterns have to keep matching the site, and the client and the
    // machine-readable feed have to keep naming the same contract.
    "scripts/wire-airdrop.test.mjs",
    // The Safe batch the owners import to fund the staking reward pool.
    // Safe drops a file it does not recognise without a message, so the
    // shape of the file has to stay exactly what the Safe app expects.
    "scripts/safe-batch.test.mjs",
    // The same batch, run against a local chain with the real Safe, the
    // real MultiSend and the real contracts, signed by two keys. The
    // public BSC nodes cannot tell us whether the batch would work: an
    // eth_call cannot observe the approve inside the batch, so the funding
    // always looks like it would fail. This runs it for real instead.
    "scripts/safe-batch-local.test.mjs",
    // The hash the owners sign. Safe 1.3.0 computes it with EIP-712, so it
    // is reproducible offline; pinning it means a change to the batch or to
    // the packing shows up here instead of as a rejected signature (GS026)
    // on somebody's phone.
    "scripts/safe-hash.test.mjs",
    // The proposal the second owner sees in the Safe app. It has to go to
    // the Safe Queue Service, because that is the queue the app reads, and
    // it has to carry a signature, because an unsigned proposal is never
    // handed over: the Transaction Service only copies it once it is
    // trusted, which happens at the first confirmation.
    "scripts/safe-batch-signed.test.mjs",
    // The page the owners open on their phones instead of the Safe app. The
    // digest it asks the wallet to sign has to be the one the Safe checks,
    // or every owner gets GS026 after reading a prompt they cannot verify.
    "scripts/safe-sign-page.test.mjs",
  ]],
];

if (!noPush) {
  steps.push(["IndexNow", process.execPath, ["scripts/indexnow.mjs"]]);
  steps.push(["Bing Webmaster submission", process.execPath, ["scripts/bing-submit.mjs"]]);
}

for (const [label, cmd, args] of steps) {
  process.stdout.write(`\n==> ${label}\n`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  if (r.error) {
    console.error(`FAIL ${label}: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) {
    console.error(`FAIL ${label} (exit ${r.status}) — chain stopped.`);
    process.exit(r.status || 1);
  }
}

console.log("\nPublish chain complete.");
console.log(noPush
  ? "Re-run without --no-push (or let CI do it) to notify the crawlers."
  : "Read back the real crawl state with: node scripts/bing-submit.mjs --status");
