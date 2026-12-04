#!/usr/bin/env node
/**
 * Guards for "claim, then stake": the prompt must appear only after a claim is
 * confirmed, and the one-click action must be honest about what is deployed.
 *
 * There is no staking contract on chain 56 in this build. The correct behaviour
 * is a real link to the staking guide and zero transactions — not a button that
 * pretends to stake. These tests pin that gate so it cannot be removed by an
 * innocent-looking edit to the claim handler.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const WEB = ROOT + "website";
const read = (p) => readFileSync(WEB + "/" + p, "utf8");
const CARD_IDS = ["postClaimStake", "stakeNowBtn", "stakeLaterBtn", "stakeClaimAmount", "stakeTxLink"];

const loadLang = (name) => {
  const sandbox = { window: {} };
  runInNewContext(read(`assets/js/lang/${name}.js`), sandbox);
  return sandbox.window.I18N[name];
};

test("the airdrop page ships a hidden post-claim staking card", () => {
  const html = read("airdrop.html");
  for (const id of CARD_IDS) {
    assert.ok(html.includes(`id="${id}"`), `airdrop.html is missing #${id}`);
  }
  const card = html.match(/<[^>]*\bid="postClaimStake"[^>]*>/);
  assert.ok(card, "no postClaimStake element");
  assert.match(card[0], /\bhidden\b/, "the card must be hidden by default");
  for (const key of ["js.stake_now", "js.stake_later", "js.stake_tx_link"]) {
    assert.ok(html.includes(`data-i18n="${key}"`), `no inline i18n fallback for ${key}`);
  }
  /* The helper must be present: without it the gate can never open later. */
  assert.match(
    read("airdrop.html"),
    /src="assets\/js\/stake-core\.js/,
    "airdrop.html must load OMCStake for the mainnet path"
  );
});

test("the prompt is driven by the confirmed receipt, not the broadcast hash", () => {
  const src = read("assets/js/main.js");
  const sent = src.indexOf("OMCClaim.claim().then");
  const ok = src.indexOf("if (rc.ok) {", sent);
  const timeout = src.indexOf('} else if (rc.code === "TIMEOUT")', ok);
  assert.ok(sent !== -1 && ok !== -1 && timeout !== -1, "claim handler shape changed");
  const sentBranch = src.slice(sent, ok);
  const okBranch = src.slice(ok, timeout);
  assert.ok(!sentBranch.includes("showPostClaimStake("), "prompt shown before confirmation");
  assert.match(okBranch, /showPostClaimStake\(/, "the rc.ok branch must show the prompt");
});

test("one-click stake is gated on a configured mainnet contract", () => {
  const src = read("assets/js/main.js");
  assert.match(src, /S\.CFG\.chainId === 56/, "mainnet chainId gate missing");
  assert.match(
    src,
    /S\.isAddr\(S\.CFG\.staking\)\s*&&\s*S\.isAddr\(S\.CFG\.token\)/,
    "both mainnet addresses must be validated"
  );
  const onStake = src.slice(src.indexOf("function onStakeNow"));
  const guard = onStake.indexOf("if (!mainnetStakeReady(S))");
  const send = onStake.indexOf("S.send(");
  assert.ok(guard !== -1, "onStakeNow must check the gate");
  assert.ok(send !== -1, "the configured path must send approve + stake");
  assert.ok(guard < send, "no transaction may be sent before the mainnet gate");
  assert.match(src, /S\.enc\.approve\(/, "approve encoder is not used");
  assert.match(src, /S\.enc\.stake\(/, "stake encoder is not used");
  assert.match(src, /stakeGuideHref\(\)/, "no fallback to the staking guide");
  assert.match(src, /"\/stake"/, "en guide path missing");
  assert.match(src, /"\/zh\/stake"/, "zh guide path missing");
  assert.match(src, /1000000000000000000n/, "18-decimal conversion must use BigInt");
});

test("the staking copy exists in both dictionaries, symmetrically", () => {
  const en = loadLang("en");
  const zh = loadLang("zh");
  const enKeys = Object.keys(en).filter((k) => k.startsWith("js.stake_"));
  const zhKeys = Object.keys(zh).filter((k) => k.startsWith("js.stake_"));
  assert.ok(enKeys.length > 0, "no js.stake_* keys in en.js");
  assert.deepEqual(
    enKeys.filter((k) => !(k in zh)),
    [],
    "js.stake_* keys missing from zh.js"
  );
  assert.deepEqual(
    zhKeys.filter((k) => !(k in en)),
    [],
    "js.stake_* keys missing from en.js"
  );
  const missing = Object.keys(en).filter((k) => !(k in zh));
  const extra = Object.keys(zh).filter((k) => !(k in en));
  assert.deepEqual(missing, [], "dictionaries diverged: missing from zh");
  assert.deepEqual(extra, [], "dictionaries diverged: missing from en");
});

test("the zh mirror carries the same card, in Chinese", () => {
  const html = read("zh/airdrop.html");
  for (const id of CARD_IDS) {
    assert.ok(html.includes(`id="${id}"`), `zh/airdrop.html is missing #${id}`);
  }
  const card = html.match(/<[^>]*\bid="postClaimStake"[^>]*>/);
  assert.ok(card, "zh mirror has no postClaimStake element");
  assert.match(card[0], /\bhidden\b/, "zh card must be hidden by default");
  assert.ok(html.includes("一键质押"), "zh mirror has no Chinese label for the primary action");
  assert.ok(html.includes("稍后再说"), "zh mirror has no Chinese label for the secondary action");
  assert.match(
    html,
    /src="\/assets\/js\/stake-core\.js/,
    "zh/airdrop.html must load OMCStake too, or zh users can never one-click stake"
  );
});

test("the staking client carries a real mainnet profile", () => {
  const src = readFileSync(WEB + "/assets/js/stake-core.js", "utf8");
  const mainnet = src.match(/mainnet: \{[\s\S]*?\n    \}/);
  assert.ok(mainnet, "no mainnet profile in stake-core.js");
  assert.match(mainnet[0], /chainId: 56/, "mainnet profile must be chain 56");
  assert.match(mainnet[0], /chainHex: "0x38"/, "mainnet hex chain id must be 0x38");
  assert.match(
    src,
    /var TOKEN_MAINNET = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B"/,
    "the deployed OMCToken address is not pinned"
  );
  assert.match(mainnet[0], /token: TOKEN_MAINNET/, "mainnet profile must use the mainnet token");
  assert.match(
    src,
    /window\.OMCStake\.mainnet = client\(NETS\.mainnet\)/,
    "the mainnet client is not exported"
  );

  /* The staking slot is either empty (not deployed) or a 40-hex address.
     A placeholder such as "TBD" must never reach a static build. */
  const slot = src.match(/\/\* WIRED_BY:wire-staking-mainnet \*\/\r?\n\s*staking: "([^"]*)"/);
  assert.ok(slot, "mainnet staking slot lost its wiring marker");
  assert.ok(
    slot[1] === "" || /^0x[0-9a-fA-F]{40}$/.test(slot[1]),
    "mainnet staking must be empty or a real address, got " + JSON.stringify(slot[1])
  );
});

test("the claim card drives the mainnet client, never the testnet default", () => {
  const src = read("assets/js/main.js");
  assert.match(src, /function mainnetStake\(\)/, "no mainnet client resolver in main.js");
  assert.ok(
    !src.includes("mainnetStakeReady(window.OMCStake)"),
    "the gate must not read the default (testnet) client"
  );
  const show = src.slice(
    src.indexOf("function showPostClaimStake"),
    src.indexOf("function hidePostClaimStake")
  );
  assert.match(show, /mainnetStakeReady\(mainnetStake\(\)\)/, "the card gate is not mainnet-bound");
  const onStake = src.slice(src.indexOf("function onStakeNow"), src.indexOf("function tickCountdown"));
  assert.match(onStake, /const S = mainnetStake\(\)/, "onStakeNow must use the mainnet client");
});

test("the wiring tool refuses bad addresses and reports the wired state", () => {
  const tool = ROOT + "contracts/tools/wire-staking-mainnet.cjs";
  assert.ok(existsSync(tool), "wire-staking-mainnet.cjs is missing");

  /* A short address is a typo, and a typo here is an approve() to nowhere. */
  const bad = spawnSync(process.execPath, [tool, "--staking", "0x1234", "--dry-run"], {
    encoding: "utf8",
  });
  assert.equal(bad.status, 1, "a malformed address must exit 1");

  /* --check is offline: 0 = wired, 2 = not wired yet. Both are legal states. */
  const check = spawnSync(process.execPath, [tool, "--check"], { encoding: "utf8" });
  assert.ok([0, 2].includes(check.status), "unexpected --check exit " + check.status);
  assert.match(check.stdout, /(wired|not wired)/);
});

test("the mainnet staking driver is ordered so the deployer ends with no power", (t) => {
  const tool = ROOT + "contracts/tools/deploy-staking-mainnet.cjs";
  assert.ok(existsSync(tool), "deploy-staking-mainnet.cjs is missing");
  const src = readFileSync(tool, "utf8");

  /* Key handling and the two irreversible preconditions. */
  assert.match(src, /OMC_STAKING_DEPLOYER_KEY/, "deploy key must come from the environment");
  assert.match(src, /1_000_000_000n \* 10n \*\* 18n|SUPPLY/, "token supply check missing");
  assert.match(src, /getCreateAddress/, "no address prediction — a failed deploy could re-run blind");
  assert.match(src, /already exists at/, "no guard against deploying over a used nonce slot");

  /* Order matters: verifier while the deployer is still owner, ownership last. */
  const setVerifier = src.indexOf("s.setVerifier(CFG.verifier)");
  const transfer = src.indexOf("s.transferOwnership(CFG.owner)");
  assert.ok(setVerifier > 0, "setVerifier call missing");
  assert.ok(transfer > setVerifier, "ownership must be transferred after the verifier is set");

  /* Funding must be the approve -> fundRewards pair, never a bare transfer. */
  assert.match(src, /encodeFunctionData\("approve"/);
  assert.match(src, /encodeFunctionData\("fundRewards"/);

  const bin = ROOT + "contracts/.mainnet-build/OMCStaking.bin";
  if (!existsSync(bin)) {
    t.skip("no mainnet build artifacts in this checkout");
    return;
  }

  const env = {
    ...process.env,
    NODE_PATH: WEB + "/node_modules",
    OMC_SAFE_PROTOCOL: "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4",
    OMC_SAFE_TREASURY: "0x033491551A29929Ece160a8156C6D89FF5E90A3b",
  };
  delete env.OMC_STAKING_DEPLOYER_KEY;

  const run = spawnSync(process.execPath, [tool, "--dry-run", "--funding", "1000"], {
    encoding: "utf8",
    env,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /DRY RUN/);
  assert.match(run.stdout, /constructor {4}\(token, treasury, requesterPool\)/);
  assert.match(run.stdout, /0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B/);
  assert.match(run.stdout, /93707a19/, "fundRewards calldata missing from the plan");

  /* The token must never be accepted as a role address. */
  const bad = spawnSync(
    process.execPath,
    [tool, "--dry-run", "--treasury", "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B"],
    { encoding: "utf8", env }
  );
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /must not be the token/);
});

test("the deployer key is stored once, locally, and reused by later stages", () => {
  const script = ROOT + "contracts/tools/set-deployer-key.sh";
  assert.ok(existsSync(script), "set-deployer-key.sh is missing");
  const sh = readFileSync(script, "utf8");

  /* Hidden input: the key must never be echoed or land in shell history. */
  assert.match(sh, /read -rs/, "key input must be silent");
  assert.doesNotMatch(sh, /echo\s+"?\$KEY/, "the script must never echo the key");
  assert.match(sh, /umask 077/, "tight file mode expected");
  assert.match(sh, /chmod 600/, "explicit 600 expected");

  /* No hard-coded key material, ever. */
  assert.doesNotMatch(sh, /0x[0-9a-fA-F]{64}/, "a private key is hard-coded in the script");

  /* One canonical path, so a copy-paste from the docs cannot miss the file. */
  const doc = readFileSync(ROOT + "docs/mainnet-deployment.md", "utf8");
  assert.match(doc, /~\/\.omc-deployer-key/, "the documented key path is missing");
  assert.doesNotMatch(
    doc,
    /\.omc-mainnet-deployer-key/,
    "a second key path exists — commands copied from the docs would read the wrong file"
  );

  /* Reuse beats rotation: the stage-1 key is the default, not an afterthought. */
  const driver = readFileSync(ROOT + "contracts/tools/deploy-staking-mainnet.cjs", "utf8");
  const fallback = driver.match(
    /process\.env\.OMC_STAKING_DEPLOYER_KEY\s*\|\|\s*process\.env\.OMC_MAINNET_DEPLOYER_KEY/
  );
  assert.ok(fallback, "the driver must fall back to the stage-1 deployer key");
  assert.doesNotMatch(
    driver,
    /fail\("OMC_STAKING_DEPLOYER_KEY is required/,
    "a dedicated key must not be mandatory"
  );
});

test("the double-click entry sends nothing without an explicit DEPLOY", () => {
  const bat = ROOT + "contracts/tools/DEPLOY-STAKING.bat";
  const gui = ROOT + "contracts/tools/deploy-staking-gui.mjs";
  assert.ok(existsSync(bat), "DEPLOY-STAKING.bat is missing");
  assert.ok(existsSync(gui), "deploy-staking-gui.mjs is missing");

  const batSrc = readFileSync(bat, "utf8");
  /* A .bat is parsed as OEM text by cmd.exe; non-ASCII bytes garble the
     commands. Keep it pure ASCII and let the node side print the prose. */
  assert.doesNotMatch(batSrc, /[^\x00-\x7F]/, "the .bat must stay ASCII-only");
  assert.match(batSrc, /deploy-staking-gui\.mjs/, "the .bat must call the node entry");
  assert.match(batSrc, /USERPROFILE%\\\.workbuddy\\binaries\\node/, "no fallback to the bundled node");

  const src = readFileSync(gui, "utf8");

  /* The key travels in the environment, never as an argument. */
  assert.match(src, /OMC_MAINNET_DEPLOYER_KEY: key/, "the key must be passed via env");
  assert.doesNotMatch(
    src,
    /spawn\([^)]*key[^)]*\)/,
    "the key must not appear in the spawned argv"
  );

  /* Two gates: rehearsal first, then an explicit word. */
  assert.ok(src.includes('"--dry-run"'), "no rehearsal step");
  assert.ok(src.includes('answer !== "DEPLOY"'), "no explicit confirmation gate");
  assert.match(src, /stage-1 deployer/, "the address must be checked against the known deployer");
  assert.doesNotMatch(src, /0x[0-9a-fA-F]{64}/, "a private key is hard-coded in the entry point");
});
