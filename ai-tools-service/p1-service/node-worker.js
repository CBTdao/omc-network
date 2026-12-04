#!/usr/bin/env node
/**
 * OMC AI Tools · P1 · provider node
 *
 * The staked GPU side. It does three jobs and nothing else:
 *
 *   1. stay eligible  — ping staking.heartbeat() inside the 30m + 10m window,
 *      otherwise isOverdue() flips true and no job can be assigned to us.
 *   2. announce life   — write a timestamped liveness record (liveness.js)
 *      every sweep, and withdraw it on exit. The chain cannot distinguish an
 *      idle-but-eligible node from a node whose operator went home; the
 *      scheduler refuses to assign to the second kind, so this is what makes
 *      us pickable rather than merely qualified.
 *   3. serve work      — watch the market for jobs assigned to our address,
 *      run the real upscaler over the image bytes, and report the result hash
 *      back to the scheduler.
 *
 * What it deliberately does NOT do
 *   It never calls assign / settle / fail / resolveDispute. Those are
 *   scheduler-only on the market. The node's whole influence on the chain is
 *   the heartbeat and, indirectly, the resultHash it hands the scheduler.
 *
 * The image bytes never touch the chain. The node reads them from the
 * out-of-band store (see store.js) and the chain only ever sees keccak256
 * digests. That split is the point: an EVM cannot hold a megabyte of pixels,
 * so the hash binding is what makes the off-chain path checkable.
 *
 * Usage:
 *   node p1-service/node-worker.js --once          # one sweep, then exit
 *   node p1-service/node-worker.js                 # loop
 *   node p1-service/node-worker.js --no-infer      # chain plumbing only
 *   node p1-service/node-worker.js --once --force-heartbeat
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { ethers } = require("ethers");

const C = require("./chain.js");
const store = require("./store.js");
const liveness = require("./liveness.js");

const HERE = __dirname;
const AI_TOOLS = path.resolve(HERE, "..");
const PY = path.join(AI_TOOLS, ".venv", "Scripts", "python.exe");
const UPSCALE_PY = path.join(AI_TOOLS, "p0-worker", "upscale.py");

const HEARTBEAT_SAFETY_S = 20 * 60;   // ping every 20 min against a 30m+10m window
const SWEEP_MS = 20 * 1000;

const args = process.argv.slice(2);
const ONCE = args.includes("--once");
const NO_INFER = args.includes("--no-infer");

/* Send the heartbeat even when the clock says there is time to spare.
   Two callers need this. An operator who has just topped a bond up wants to
   confirm the heartbeat path works now, not in 40 minutes. And evidence capture
   needs the node's own on-chain write — the one transaction that proves this
   process holds the node key — to be reproducible on demand rather than
   whenever the clock happens to come due.
   Explicit and off by default, deliberately: a heartbeat is a real transaction
   and nothing should spend one by accident. */
const FORCE_HEARTBEAT = args.includes("--force-heartbeat");

/* Set by sweep() once we know which address we speak for, so the exit hook can
   withdraw the liveness record. A one-shot run (--once) therefore cleans up
   after itself: it served a job but it is not a live worker. */
let ANNOUNCED = null;

function log(...a) {
  const t = new Date().toISOString().slice(11, 19);
  console.log("[" + t + "] [node]", ...a);
}

/* ---------------------------------------------------------------- key ---- */

/**
 * The node address is whichever key this worker runs under: our own registered
 * T1 node (0x1402a793…) when OMC_NODE_PRIVATE_KEY / ~/.workbuddy/omc-node-key.env
 * is present, otherwise the first registered node found on chain. Without a key
 * we still serve assigned jobs; we just cannot self-heal the heartbeat.
 */
function nodeKey() {
  if (process.env.OMC_NODE_PRIVATE_KEY) return process.env.OMC_NODE_PRIVATE_KEY.trim();
  const f = process.env.OMC_NODE_KEY_FILE ||
    path.join(os.homedir(), ".workbuddy", "omc-node-key.env");
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(?:OMC_NODE_PRIVATE_KEY|PRIVATE_KEY)\s*=\s*(.+?)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

/* ---------------------------------------------------------- heartbeats ---- */

async function tickHeartbeat(sk, signer) {
  const me = signer.address;
  const nd = await sk.node(me);
  if (!nd.registered) {
    log("wallet " + me + " is not a registered node — heartbeat skipped");
    return;
  }
  const now = (await sk.runner.provider.getBlock("latest")).timestamp;
  const deadline = Number(await sk.heartbeatDeadline(me));
  const left = deadline - now;
  const overdue = await sk.isOverdue(me);

  /* The deadline is not the whole story. `OMCStaking.slashFor()` takes a node
     out of the earning set (`n.earning = false`) the moment it loses a job, and
     `isEligible()` folds that flag in — so a slashed node is unassignable even
     though its heartbeat clock is perfectly fresh. Only a real `heartbeat()`
     call puts it back (`if (!n.earning && n.stake > 0) n.earning = true`).
     Checking the clock alone therefore prints "heartbeat ok" in green on every
     sweep while `assign()` reverts behind it — the same silent-failure shape
     this service was written to avoid, one layer up. A node that is not earning
     must send, whatever the clock says. */
  const earning = !!nd.earning;

  if (left > HEARTBEAT_SAFETY_S && earning && !FORCE_HEARTBEAT) {
    log("heartbeat ok, " + Math.round(left / 60) + " min left");
    return;
  }
  log("heartbeat due (" + (overdue ? "OVERDUE by " + Math.round(-left / 60) + " min"
    : Math.round(left / 60) + " min left")
    + (earning ? "" : ", and the node is out of the earning set after a slash") + ") — sending");
  const tx = await sk.connect(signer).heartbeat();
  log("heartbeat tx " + tx.hash);
  const rc = await tx.wait();
  log("heartbeat mined in block " + rc.blockNumber + " (gas " + rc.gasUsed.toString() + ")");
}

/* ----------------------------------------------------------- inference ---- */

/**
 * Run the real upscaler on a local file. Returns { ok, resultHash, outPath,
 * ms, w, h, error }.
 *
 * The result hash is keccak256 over the produced PNG bytes. That is the value
 * the scheduler writes into confirmDelivery(), and the value the requester
 * compares their download against. If the bytes are swapped anywhere in
 * between, the hashes stop matching.
 */
function runInference(inPath, outPath) {
  if (!fs.existsSync(PY)) {
    return { ok: false, error: "venv python missing at " + PY + " (skipped model run)" };
  }
  if (!fs.existsSync(UPSCALE_PY)) {
    return { ok: false, error: "upscale.py missing at " + UPSCALE_PY };
  }
  const t0 = Date.now();
  const r = spawnSync(PY, [UPSCALE_PY, inPath, outPath, "--tile", "256", "--pad", "16"], {
    cwd: AI_TOOLS,
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  const ms = Date.now() - t0;
  if (r.status !== 0 || !fs.existsSync(outPath)) {
    const tail = ((r.stderr || "") + (r.stdout || "")).trim().split("\n").slice(-4).join(" | ");
    return { ok: false, error: "upscale exited " + r.status + ": " + tail, ms };
  }
  const bytes = fs.readFileSync(outPath);
  return {
    ok: true,
    resultHash: ethers.keccak256(bytes),
    bytes: bytes.length,
    ms,
  };
}

/* ---------------------------------------------------------------- sweep --- */

async function sweep(ctx) {
  const { mkt, sk, signer } = ctx;
  const provider = mkt.runner.provider;

  // Who can we be? If we hold the node key we are that address; otherwise we
  // still answer for the registered node found on chain.
  let me = signer ? signer.address : null;
  if (!me) {
    const n = Number(await sk.nodeCount());
    if (n > 0) me = await sk.nodeAddresses(0);
  }
  if (!me) { log("no node address available"); return; }

  if (signer) {
    try { await tickHeartbeat(sk, signer); }
    catch (e) { log("heartbeat failed: " + e.message); }
  }

  /* Announce that a process is actually running behind this address. Refreshed
     every sweep so the scheduler's TTL never lapses while we are up, and
     withdrawn on exit so a stopped worker stops looking alive. */
  ANNOUNCED = me;
  let myTier = 0;
  try { myTier = Number((await sk.node(me)).tier); } catch (e) { /* report 0 rather than fail */ }
  liveness.announce(me, {
    tier: myTier,
    mode: NO_INFER ? "no-infer" : "infer",
    role: "node-worker",
  });
  log("liveness announced (tier " + myTier + ", mode " + (NO_INFER ? "no-infer" : "infer") + ")");

  const eligible = await mkt.isEligible(me, 1);
  log("node " + me + " eligible(T1) = " + eligible);

  const total = Number(await mkt.jobCount());
  let served = 0;

  for (let id = 1; id <= total; id++) {
    const job = await C.readJob(mkt, id);
    const mine = job.provider.toLowerCase() === me.toLowerCase();
    if (!mine) continue;
    if (job.state !== 2) continue;          // 2 = ASSIGNED, waiting on us
    log("job #" + id + " assigned to us — spec=" + job.specHash.slice(0, 12) + "…");

    const outPath = store.resultPath(id);
    let inf;
    if (NO_INFER) {
      /* Write the stub bytes to disk too, not just the hash. The scheduler
         re-hashes the file the node parked and refuses to settle when the two
         disagree, so a meta file with no artefact behind it is indistinguishable
         from a lying transport — it would be rejected, and worse, the provider
         would be slashed for it. A stub must be a real artefact, just a cheap
         one. */
      const stubBytes = Buffer.from("omc-stub-result:" + id, "utf8");
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, stubBytes);
      inf = {
        ok: true,
        resultHash: ethers.keccak256(stubBytes),
        bytes: stubBytes.length,
        ms: 0,
        stub: true,
      };
      log("  --no-infer: wrote a stub result artefact (chain plumbing test only)");
    } else {
      const inPath = store.specPath(id);
      if (!fs.existsSync(inPath)) {
        log("  no input image at " + inPath + " — cannot serve this job yet");
        continue;
      }
      log("  running Real-ESRGAN on " + path.basename(inPath) + " …");
      inf = runInference(inPath, outPath);
    }

    if (!inf.ok) { log("  inference failed: " + inf.error); continue; }

    log("  result hash = " + inf.resultHash + "  (" + (inf.ms / 1000).toFixed(1) + "s)");
    store.writeResultMeta(id, {
      jobId: id,
      requester: job.requester,
      specHash: job.specHash,
      resultHash: inf.resultHash,
      bytes: inf.bytes,
      inferMs: inf.ms,
      stub: !!inf.stub,
      at: new Date().toISOString(),
    });
    log("  result parked at " + outPath + " — scheduler will confirmDelivery(#" + id + ")");

    /* Post-quantum billing receipt. This is an off-chain metering record, not
       an on-chain transaction: the chain keeps resultHash, the receipt chain
       keeps who metered what under an ML-DSA signature. Setting
       OMC_PQ_RECEIPTS=0 restores the legacy path. A missing key is reported
       and skipped — it must never stop a paid delivery. */
    if (process.env.OMC_PQ_RECEIPTS !== "0") {
      try {
        const pq = await import("../pq-service/index.mjs");
        const key = process.env.OMC_PQ_SECRET_KEY;
        if (!key) {
          log("  OMC_PQ_SECRET_KEY not set — PQ receipt skipped (set it to enable)");
        } else {
          const secretKey = new Uint8Array(Buffer.from(key, "base64url"));
          const file = path.join(store.jobDir(id), "receipts.jsonl");
          const prior = pq.readReceipts(file, fs);
          const receipt = pq.makeReceipt({
            jobId: id,
            seq: prior.length + 1,
            prevHash: prior.length ? prior[prior.length - 1].hash : pq.GENESIS_HASH,
            resultHash: inf.resultHash,
            meter: { units: inf.bytes, unit: "bytes", inferMs: inf.ms },
            keyId: process.env.OMC_PQ_KEY_ID || "node-default",
          });
          const signed = await pq.signReceipt(receipt, secretKey);
          pq.appendReceipt(file, signed, fs);
          log("  PQ receipt #" + receipt.seq + " signed (ML-DSA, " + receipt.keyId + ")");
        }
      } catch (e) {
        log("  PQ receipt failed: " + (e.shortMessage || e.message) + " — delivery continues");
      }
    }
    served++;
  }

  if (served === 0) log("nothing assigned to us right now");
}

/* ----------------------------------------------------------------- main --- */

async function main() {
  const provider = await C.provider();
  const d = C.deployments();
  const mkt = await C.market(provider);
  const sk = await C.staking(provider);

  const pk = nodeKey();
  let signer = null;
  if (pk) {
    signer = new ethers.Wallet(pk, provider);
    log("node key loaded, address " + signer.address);
  } else {
    log("no node key — heartbeat disabled (set OMC_NODE_PRIVATE_KEY to enable)");
  }

  const ctx = { mkt, sk, signer };
  log("market " + d.market);
  log("nodeCount = " + (await sk.nodeCount()).toString() +
      " | jobCount = " + (await mkt.jobCount()).toString());

  /* Withdraw our liveness record however we go down. A graceful stop should
     stop looking alive immediately; the TTL is only a backstop for a kill. */
  const withdraw = () => {
    if (!ANNOUNCED) return;
    try { liveness.forget(ANNOUNCED); log("liveness withdrawn for " + ANNOUNCED); }
    catch (e) { /* exiting anyway */ }
  };
  process.once("exit", withdraw);
  process.once("SIGINT", () => { withdraw(); process.exit(0); });
  process.once("SIGTERM", () => { withdraw(); process.exit(0); });

  if (ONCE) { await sweep(ctx); return; }

  log("sweeping every " + (SWEEP_MS / 1000) + "s — Ctrl-C to stop");
  for (;;) {
    try { await sweep(ctx); }
    catch (e) { log("sweep error: " + (e.stack || e.message)); }
    await new Promise((r) => setTimeout(r, SWEEP_MS));
  }
}

main().catch((e) => { console.error("[node] fatal:", e); process.exit(1); });
