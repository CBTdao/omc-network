#!/usr/bin/env node
/**
 * Double-click entry point for the OMCStaking mainnet deployment.
 *
 * Why this exists: the deployer key must not be pasted into a chat, and the
 * operator should not have to learn shell quoting to deploy a contract. So the
 * key is read here, hidden, written once to a 0600 file outside the repo, and
 * then handed to the real driver as an environment variable — never as an
 * argument, never in a log line, never in the terminal scrollback.
 *
 * The flow has two gates:
 *   1. a dry run that prints the address, nonce, balance, predicted contract
 *      address and the Safe funding calldata, and sends nothing;
 *   2. only if the operator types DEPLOY does the real transaction go out.
 *
 * Nothing here re-implements the driver. It shells out to
 * deploy-staking-mainnet.cjs so there is exactly one deployment path.
 */
"use strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DRIVER = path.join(HERE, "deploy-staking-mainnet.cjs");
const KEY_FILE = process.env.OMC_DEPLOYER_KEY_FILE || path.join(os.homedir(), ".omc-deployer-key");
/* The stage-1 deployer. Its existing key must be treated as disclosed if it
   was ever put in a chat, so --fresh generates a new account instead. */
const EXPECTED = "0x95Fd16d3c3d577596fBC707F8A392D3d606006b9";
const FRESH = process.argv.includes("--fresh");

const require = createRequire(import.meta.url);

function loadEthers() {
  const candidates = [
    path.join(ROOT, "website", "node_modules", "ethers"),
    path.join(ROOT, "db", "node_modules", "ethers"),
    "/tmp/omc-evm/node_modules/ethers",
    "ethers",
  ];
  for (const c of candidates) {
    try {
      const m = require(c);
      if (m && m.Wallet) return m;
    } catch {}
  }
  return null;
}

function say(msg) { process.stdout.write(msg + "\n"); }
function hr() { say("-".repeat(64)); }

function addressOf(ethers, key) {
  return new ethers.Wallet(key.trim()).address;
}

/** Read one line without echoing it. Falls back to a visible read if the
 *  terminal cannot go raw, and says so plainly rather than silently leaking. */
function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(new Error("not a terminal"));
      return;
    }
    let buf = "";
    const canRaw = typeof stdin.setRawMode === "function";
    try {
      if (canRaw) stdin.setRawMode(true);
    } catch {}
    stdin.resume();
    stdin.setEncoding("utf8");

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(buf);
          return;
        }
        if (ch === "\u0003") { // Ctrl-C
          cleanup();
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") {
          buf = buf.slice(0, -1);
          continue;
        }
        buf += ch;
      }
    };

    const cleanup = () => {
      stdin.removeListener("data", onData);
      try { if (canRaw) stdin.setRawMode(false); } catch {}
      stdin.pause();
    };

    stdin.on("data", onData);
  });
}

/** Read a short visible line (for the DEPLOY confirmation). */
function readLine(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk) => {
      stdin.removeListener("data", onData);
      stdin.pause();
      resolve(String(chunk).trim());
    };
    stdin.on("data", onData);
  });
}

function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DRIVER, ...args], {
      cwd: ROOT,
      env,
      stdio: "inherit",
    });
    child.on("exit", (code) => resolve(code === null ? 1 : code));
  });
}

function stash(key) {
  try {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, key.trim() + "\n", { mode: 0o600 });
    try { fs.chmodSync(KEY_FILE, 0o600); } catch {}
    return true;
  } catch (e) {
    say("could not write the key file: " + e.message);
    return false;
  }
}

/**
 * The driver expects the role addresses to be in the environment, exactly as
 * `set -a; source contracts/.env.mainnet.local` would provide them. Parsing it
 * here is what lets a double-click behave like the documented runbook.
 * Values only, no shell evaluation: this file holds addresses, never keys.
 */
function loadAddressEnv(file) {
  const out = {};
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (v) out[m[1]] = v;
  }
  return out;
}

function existingKey() {
  try {
    const k = fs.readFileSync(KEY_FILE, "utf8").trim();
    return /^0x[0-9a-fA-F]{64}$/.test(k) ? k : "";
  } catch {
    return "";
  }
}

async function main() {
  say("");
  hr();
  say("  OMC staking — mainnet deployment");
  hr();

  const ethers = loadEthers();
  if (!ethers) {
    say("");
    say("ethers is not installed next to this project, so the key cannot be");
    say("checked here. Run `npm install` in website/ and double-click again.");
    return 1;
  }

  /* ---- 1. get the key ------------------------------------------------- */

  let key = "";
  let fromFile = false;
  let deployerAddress = "";

  if (FRESH) {
    /* A disclosed key is a liability, not an asset. Generate a brand-new
       single-purpose account right here; the operator only ever sees its
       address and never handles the key. It starts at nonce 0, so nothing can
       have been queued against it, and the driver still strips every role
       before it exits. */
    say("");
    say("A new single-use deployer account will be generated on this machine.");
    say("The old key is disclosed, so it will not be used again.");
    say("");

    const wallet = ethers.Wallet.createRandom();
    key = wallet.privateKey;
    deployerAddress = wallet.address;

    if (!stash(key)) return 1;
    say("New deployer address: " + deployerAddress);
    say("Saved to " + KEY_FILE + " (readable only by you).");
    say("");
    say("Send about 0.01 BNB to that address to pay for gas.");
    say("No OMC, no tokens — only enough BNB for one deployment.");
    say("");
    await readLine("After you have funded it, press Enter to continue: ");

    key = existingKey() || key;
    if (addressOf(ethers, key).toLowerCase() !== deployerAddress.toLowerCase()) {
      say("");
      say("The stored key no longer matches the address shown above.");
      say("Nothing was sent. Run this again and fund the new address.");
      return 1;
    }
  } else {
    key = existingKey();
    fromFile = Boolean(key);

    if (key) {
      deployerAddress = addressOf(ethers, key);
      if (deployerAddress.toLowerCase() !== EXPECTED.toLowerCase()) {
        say("");
        say("The stored key belongs to " + deployerAddress + ",");
        say("which is not the stage-1 deployer (" + EXPECTED + ").");
        say("If the old key was disclosed, use DEPLOY-NEW-WALLET.bat instead.");
        return 1;
      }
      say("");
      say("Using the key already stored on this machine.");
    } else {
      say("");
      say("Paste the deployer private key, then press Enter.");
      say("Nothing will appear on screen while you paste — that is normal.");
      say("The key is not sent anywhere; it is only used on this computer.");
      say("");
      try {
        key = await readHidden("Key: ");
      } catch {
        say("");
        say("This window cannot hide your typing. Run the .bat file by double-");
        say("clicking it instead of through another program.");
        return 1;
      }
      const k = key.replace(/\s+/g, "");
      if (!/^0x[0-9a-fA-F]{64}$/.test(k)) {
        say("");
        say("That does not look like a key: expected 0x followed by 64 hex");
        say("characters. Nothing was saved.");
        return 1;
      }
      deployerAddress = addressOf(ethers, k);
      say("");
      say("Address:  " + deployerAddress);
      if (deployerAddress.toLowerCase() !== EXPECTED.toLowerCase()) {
        say("");
        say("This key belongs to a different account than the one that deployed");
        say("the token and vesting contracts (" + EXPECTED + ").");
        say("Nothing was saved. If the old key was disclosed, use the new-wallet");
        say("entry instead — do not reuse a key that has appeared in a chat.");
        return 1;
      }
      say("Matches the stage-1 deployer.");
      key = k;
      if (!stash(key)) return 1;
      say("Saved to " + KEY_FILE + " (readable only by you).");
      say("Future double-clicks will reuse it, so you paste it once.");
    }
  }

  const envFile = path.join(ROOT, "contracts", ".env.mainnet.local");
  const roles = loadAddressEnv(envFile);
  if (!roles.OMC_SAFE_PROTOCOL || !roles.OMC_SAFE_TREASURY) {
    say("");
    say("Missing contracts/.env.mainnet.local (or the role addresses in it).");
    say("The driver needs the Safe addresses to hand ownership to.");
    say("Expected file: " + envFile);
    return 1;
  }

  const env = { ...process.env, ...roles, OMC_MAINNET_DEPLOYER_KEY: key };

  /* ---- 2. dry run ----------------------------------------------------- */

  say("");
  hr();
  say("  STEP 1 — rehearsal (sends nothing)");
  hr();
  say("");

  const dry = await run(["--dry-run", "--emission-per-year", "10000000"], env);
  if (dry !== 0) {
    say("");
    say("The rehearsal stopped. Fix what it printed above, then run this again.");
    return dry;
  }

  /* ---- 3. confirmation ------------------------------------------------ */

  say("");
  hr();
  say("  STEP 2 — real deployment");
  hr();
  say("");
  say("Check the rehearsal above: the deployer must be " + deployerAddress + ",");
  if (FRESH) say("the nonce must be 0, and the balance must cover 3x the gas cost.");
  else say("the nonce must be 2, and the balance must cover 3x the gas cost.");
  say("");
  say("Deploying spends gas and cannot be undone.");
  if (fromFile) say("(The key is already on this machine; you will not paste it again.)");
  say("");

  const answer = await readLine("Type DEPLOY in capitals to send it, or press Enter to stop: ");
  if (answer !== "DEPLOY") {
    say("");
    say("Stopped. Nothing was sent.");
    return 0;
  }

  say("");
  const live = await run(["--deploy", "--emission-per-year", "10000000"], env);
  if (live !== 0) {
    say("");
    say("The deployment stopped. Nothing else will be sent. If a contract was");
    say("created anyway, note the address it printed and we will finish the");
    say("role handover with --configure.");
    return live;
  }

  say("");
  hr();
  say("  Done.");
  hr();
  say("");
  say("Next, on this machine (or ask for it to be done for you):");
  say("  node contracts/tools/wire-staking-mainnet.cjs --staking 0x<address above>");
  say("  node scripts/publish.mjs");
  return 0;
}

main().then((code) => {
  process.exitCode = code || 0;
});
