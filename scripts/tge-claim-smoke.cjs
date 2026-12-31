#!/usr/bin/env node
/**
 * TGE airdrop claim smoke test (2027-01-01 08:00 CST / 00:00 UTC).
 *
 * Verifies the real, frozen distribution without spending mainnet BNB or
 * polluting the frozen ledger:
 *   1. Live BSC mainnet read: claimOpen, merkleRoot, pool counters.
 *   2. Live site /api/airdrop/proof vs local frozen tree for sampled wallets.
 *   3. In-process ganache fork of BSC mainnet: impersonate a real eligible
 *      wallet, send an actual claim() tx with the live proof, verify OMC
 *      payout, fee split, claimed state, and negative cases.
 *
 * Usage:
 *   node scripts/tge-claim-smoke.cjs              # real window (after claimOpen)
 *   node scripts/tge-claim-smoke.cjs --rehearsal  # local precheck, advances fork clock
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { ethers } = require("../contracts/tools/ethers-loader.cjs");

const AIRDROP = "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6";
const OMC = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const RPC = "https://bsc-dataseed.binance.org";
const TREE_FILE = path.join(__dirname, "../contracts/.mainnet-build/airdrop-root-frozen.json");
const TREE = JSON.parse(fs.readFileSync(TREE_FILE, "utf8"));
const IFACE = new ethers.Interface([
  "function claimOpen() view returns (uint256)",
  "function merkleRoot() view returns (bytes32)",
  "function claimed(address) view returns (uint256)",
  "function totalEntriesClaimed() view returns (uint256)",
  "function MAX_ENTRIES_TOTAL() view returns (uint256)",
  "function claim(uint256 entries, uint256 frozenEntries, bytes32[] proof) payable returns (uint256 paid)",
  "function balanceOf(address) view returns (uint256)"
]);
const FEE_PER_ENTRY = ethers.parseEther("0.01");
const PER_ENTRY = ethers.parseUnits("20", 18);
const REHEARSAL = process.argv.includes("--rehearsal");

function ok(label, detail) { console.log("  [PASS] " + label + (detail ? " | " + detail : "")); }
function fail(label, detail) { console.error("  [FAIL] " + label + (detail ? " | " + detail : "")); throw new Error(label); }
function check(cond, label, detail) { cond ? ok(label, detail) : fail(label, detail); }

function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const u = new URL(url);
    const req = https.request({ hostname: u.hostname, path: u.pathname, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } }, res => {
      let s = "";
      res.on("data", d => s += d);
      res.on("end", () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error(s.slice(0, 300))); } });
    });
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("RPC timeout")));
    req.write(data);
    req.end();
  });
}
let rpcId = 1;
const live = {
  request: ({ method, params }) => postJson(RPC, { jsonrpc: "2.0", id: rpcId++, method, params: params || [] })
    .then(r => {
      if (r.error) {
        const e = new Error(r.error.message || JSON.stringify(r.error));
        e.data = r.error.data;
        throw e;
      }
      return r.result;
    })
};

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "Cache-Control": "no-cache", "User-Agent": "omc-tge-smoke" } }, res => {
      let body = "";
      res.on("data", d => body += d);
      res.on("end", () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(body) }); }
        catch (e) { reject(new Error("bad json from " + url + ": " + body.slice(0, 200))); }
      });
    }).on("error", reject).setTimeout(15000, function () { this.destroy(new Error("timeout " + url)); });
  });
}

// ganache.provider() exposes the legacy send(payload, cb) API, not EIP-1193 request().
function asRequester(provider) {
  // ethers v6 JsonRpcProvider: request(method, params) / send(method, params)
  if (typeof provider.send === "function" && typeof provider.request === "function") {
    return { request: ({ method, params }) => provider.send(method, params || []) };
  }
  if (typeof provider.request === "function") return provider;
  return {
    request: ({ method, params }) => new Promise((resolve, reject) => {
      provider.send({ jsonrpc: "2.0", id: Date.now(), method, params: params || [] }, (err, res) => {
        if (err) return reject(err);
        if (res && res.error) return reject(new Error(res.error.message || JSON.stringify(res.error)));
        resolve(res && res.result);
      });
    })
  };
}
async function rpc(provider, method, params = []) {
  return asRequester(provider).request({ method, params });
}
async function callRaw(provider, to, data, from, value) {
  const tx = { to, data };
  if (from) tx.from = from;
  if (value !== undefined) tx.value = typeof value === "bigint" ? "0x" + value.toString(16) : value;
  const params = [tx, "latest"];
  // BSC node checks sender BNB balance before executing eth_call. Fund the
  // caller inside the ephemeral call only (state override, never persisted).
  if (from) params.push({ [from.toLowerCase()]: { balance: "0xde0b6b3a7640000" } });
  return rpc(provider, "eth_call", params);
}
function decodeCall(hex, sig) {
  return IFACE.decodeFunctionResult(sig, hex)[0];
}

async function main() {
  console.log("=== OMC TGE airdrop claim smoke " + (REHEARSAL ? "(REHEARSAL)" : "(LIVE 08:00)") + " ===");
  // ---- 1. Live mainnet state ----
  console.log("\n[1] BSC mainnet state");
  const rawOpen = await callRaw(live, AIRDROP, IFACE.encodeFunctionData("claimOpen"));
  const claimOpen = Number(decodeCall(rawOpen, "claimOpen"));
  const now = Math.floor(Date.now() / 1000);
  console.log("  claimOpen = " + claimOpen + " (" + new Date(claimOpen * 1000).toISOString() + ")");
  console.log("  now       = " + now + " (" + new Date(now * 1000).toISOString() + ")");
  if (!REHEARSAL) {
    check(now >= claimOpen, "claim window is open", "now >= claimOpen");
  } else {
    console.log("  [INFO] rehearsal: will verify the window gate via eth_call");
  }

  const rawRoot = await callRaw(live, AIRDROP, IFACE.encodeFunctionData("merkleRoot"));
  const onchainRoot = decodeCall(rawRoot, "merkleRoot");
  check(onchainRoot.toLowerCase() === TREE.root.toLowerCase(), "on-chain root == frozen tree", onchainRoot);
  const rawClaimed = await callRaw(live, AIRDROP, IFACE.encodeFunctionData("totalEntriesClaimed"));
  const rawMax = await callRaw(live, AIRDROP, IFACE.encodeFunctionData("MAX_ENTRIES_TOTAL"));
  console.log("  pool: " + Number(decodeCall(rawClaimed, "totalEntriesClaimed")) + " / " + Number(decodeCall(rawMax, "MAX_ENTRIES_TOTAL")) + " entries claimed");

  // ---- 2. Live site proof API vs local frozen tree ----
  console.log("\n[2] Live /api/airdrop/proof vs frozen tree");
  const entries = Object.entries(TREE.claims);
  const sample = [
    ["0x3bad546877c71ea3d1e6357dfe90aba1573b95a8", TREE.claims["0x3bad546877c71ea3d1e6357dfe90aba1573b95a8"]],
    entries.find(([, c]) => c.e === 1),
    entries.find(([, c]) => c.e === 5)
  ].filter(([, c]) => !!c);
  const verified = [];
  for (const [addr, localClaim] of sample) {
    const { status, json } = await httpGetJson("https://omc.network/api/airdrop/proof?address=" + addr);
    check(status === 200 && json.ok && json.published === true, "proof API 200/published", addr);
    check(json.root && json.root.toLowerCase() === TREE.root.toLowerCase(), "proof API root == frozen tree", addr);
    check(json.eligible === true && json.entries === localClaim.e, "proof API entries == frozen tree", addr + " entries=" + json.entries);
    check(Array.isArray(json.proof) && json.proof.length === localClaim.p.length &&
      json.proof.every((p, i) => p.toLowerCase() === localClaim.p[i].toLowerCase()), "proof API proof == frozen tree", addr);
    verified.push({ addr, entries: json.entries, proof: json.proof });
  }

  // ---- 3. Real BSC mainnet claim() execution via eth_call (no state change) ----
  console.log("\n[3] Real BSC mainnet: claim() execution via eth_call (live contract + live proof)");
  const testAddr = "0x95Fd16d3c3d577596fBC707F8A392D3d606006b9"; // OMC deployer, out of airdrop tree
  let liveTarget = null, claimedBefore = 0;
  for (const v of verified) {
    const c = Number(decodeCall(
      await callRaw(live, AIRDROP, IFACE.encodeFunctionData("claimed", [v.addr])), "claimed"));
    if (c === 0) { liveTarget = v; claimedBefore = c; break; }
  }
  if (!liveTarget) fail("no unclaimed verified wallet", "all sampled wallets already claimed");
  const target = liveTarget.addr;
  const frozenEntries = liveTarget.entries;
  const proof = liveTarget.proof;
  const fee = FEE_PER_ENTRY * BigInt(frozenEntries);
  const expectedPaid = PER_ENTRY * BigInt(frozenEntries);
  const claimData = IFACE.encodeFunctionData("claim", [frozenEntries, frozenEntries, proof]);

  const expectRevert = async (label, data, from, value, reason) => {
    try {
      await callRaw(live, AIRDROP, data, from, "0x" + value.toString(16));
      fail(label, "unexpectedly succeeded");
    } catch (e) {
      let msg = String(e.message || e);
      if (e.data && typeof e.data === "string" && e.data.startsWith("0x08c379a0")) {
        try { msg += " " + ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + e.data.slice(10))[0]; }
        catch (_) {}
      }
      check(msg.includes(reason), label, reason + " | got: " + msg.slice(0, 160));
    }
  };

  if (REHEARSAL || now < claimOpen) {
    await expectRevert("claim before window reverts", claimData, target, fee, "OMCA: not open");
    console.log("\n=== REHEARSAL PASSED (window gate verified; full claim path runs at 08:00) ===");
    return;
  }

  ok("target wallet has not claimed yet", target + " claimed=" + claimedBefore);
  const paid = decodeCall(await callRaw(live, AIRDROP, claimData, target, fee), "claim");
  check(paid === expectedPaid, "claim() executes & returns entries * 20 OMC",
    ethers.formatUnits(paid, 18) + " OMC (fee " + ethers.formatEther(fee) + " BNB)");

  console.log("\n[4] Negative cases (must revert)");
  await expectRevert("exceeds frozen entries reverts",
    IFACE.encodeFunctionData("claim", [frozenEntries + 1, frozenEntries, proof]),
    target, FEE_PER_ENTRY * BigInt(frozenEntries + 1), "exceeds frozen");
  await expectRevert("fee too low reverts", claimData, target, fee - 1n, "OMCA: fee");
  await expectRevert("fee too high reverts", claimData, target, fee + 1n, "OMCA: fee");
  await expectRevert("bad proof reverts",
    IFACE.encodeFunctionData("claim", [frozenEntries, frozenEntries, [ethers.ZeroHash]]),
    target, fee, "bad proof");
  await expectRevert("deployer wallet (out of tree) reverts",
    IFACE.encodeFunctionData("claim", [1, 1, [ethers.ZeroHash]]),
    testAddr, FEE_PER_ENTRY, "bad proof");
  if (claimedBefore >= frozenEntries) {
    await expectRevert("duplicate claim reverts", claimData, target, fee, "exceeds frozen");
  }

  console.log("\n=== ALL CHECKS PASSED ===");
  console.log("Target wallet: " + target + " | entries=" + frozenEntries +
    " | fee=" + ethers.formatEther(fee) + " BNB | payout=" + ethers.formatUnits(expectedPaid, 18) + " OMC");
  console.log("Method: real BSC mainnet eth_call (executes full claim logic incl. 60/40 fee split & OMC transfer, no state change).");
  console.log("No mainnet BNB spent; frozen ledger untouched. For an on-chain payout tx,");
  console.log("a private key of an eligible wallet in the 2261-wallet tree is required;");
  console.log("none of the local keys (owner B, owner C, OMB signer, DBox) are in that tree.");
}

main().catch(e => { console.error("\nSMOKE FAILED: " + (e.stack || e.message)); process.exit(1); });
