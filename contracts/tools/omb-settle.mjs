#!/usr/bin/env node
/**
 * OMB referral rewards — local settlement keeper.
 *
 * Turns accumulated, verified referral relations into on-chain OMB rewards.
 * For each (inviter, invitee) pair it requires BOTH conditions the contract
 * enforces, and refuses to spend gas on anything else:
 *
 *   1. airdrop.claimed(invitee) > 0   — the invited wallet really claimed;
 *   2. !referral.settled(invitee)     — not already paid (idempotent);
 *   3. distributed < MAX_SUPPLY       — the 100,000 cap is not exhausted.
 *
 * The invite relation itself comes from the ledger (airdrop_entries.referral
 * rows: address = inviter, referrer = invitee), and each pair is attested by
 * the local off-chain signer via omb-attest.mjs. The signer key NEVER leaves
 * contracts/.omb-signer.key; the broadcaster key comes from the environment
 * and is never printed or written. reward() is permissionless — the
 * broadcaster only pays gas and cannot mint, redirect or replay a reward.
 *
 * SAFETY
 *   - Default mode is --dry-run: reads chain + signs, prints the batch, sends
 *     NOTHING. Nothing on chain changes without an explicit --execute.
 *   - --execute additionally requires OMB_KEEPER_KEY and a non-zero airdrop
 *     address set on the contract (the Safe calls setAirdrop() at TGE).
 *
 * Usage:
 *   # rehearsal from the database
 *   DATABASE_URL=postgres://... NODE_PATH=... node contracts/tools/omb-settle.mjs
 *   # rehearsal from an exported JSON of pairs
 *   NODE_PATH=... node contracts/tools/omb-settle.mjs --input pairs.json --dry-run
 *   # real settlement (only after setAirdrop + frozen ledger)
 *   OMB_KEEPER_KEY=$(...) DATABASE_URL=postgres://... NODE_PATH=... \
 *     node contracts/tools/omb-settle.mjs --execute
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ethers } = require("ethers");
import { attest, ombAddress, CHAIN_ID } from "./omb-attest.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BUILD = path.join(ROOT, ".mainnet-build");
const RECORD = path.join(ROOT, "deployments", "omb-mainnet.json");

export const MAX_SUPPLY = 100_000;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const RPC = process.env.OMC_MAINNET_RPC || "https://bsc-dataseed.binance.org";
const GAS_PRICE = BigInt(process.env.OMB_GAS_GWEI || "1") * 1_000_000_000n;

/* --------------------------- data sources --------------------------- */

/** Read distinct (inviter, invitee) referral pairs from a connected client. */
export async function pairsFromDb(client) {
  const { rows } = await client.query(
    `select distinct lower(address) as inviter, lower(referrer) as invitee
       from airdrop_entries
      where source = 'referral'
        and referrer is not null
        and lower(address) <> lower(referrer)
      order by inviter, invitee`
  );
  return rows
    .filter((r) => ADDRESS_RE.test(r.inviter) && ADDRESS_RE.test(r.invitee))
    .map((r) => ({ inviter: r.inviter, invitee: r.invitee }));
}

/** Offline source for rehearsals and tests: an array of {inviter, invitee}. */
export function pairsFromFile(file) {
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = Array.isArray(doc) ? doc : doc.pairs || doc.relations || [];
  return rows
    .filter((r) => r && ADDRESS_RE.test(String(r.inviter).toLowerCase()) && ADDRESS_RE.test(String(r.invitee).toLowerCase()))
    .map((r) => ({ inviter: String(r.inviter).toLowerCase(), invitee: String(r.invitee).toLowerCase() }))
    .filter((r) => r.inviter !== r.invitee);
}

/* ------------------------- pure selection logic ---------------------- */

/**
 * Pick the pairs that are safe to pay. Injection-friendly so the guard tests
 * can exercise it with a fake chain state without an RPC. A pair is skipped
 * when the invitee has not claimed, is already settled, or the cap is hit.
 */
export async function selectRewardable(pairs, { claimedOf, settledOf, distributed }) {
  const out = [];
  let count = Number(distributed) || 0;
  for (const p of pairs) {
    if (count >= MAX_SUPPLY) break;
    if (await settledOf(p.invitee)) continue;
    if (!(await claimedOf(p.invitee))) continue;
    out.push(p);
    count += 1;
  }
  return out;
}

/** Attest each selected pair with the local signer. */
export async function signPairs(pairs, contract = ombAddress(), chainId = CHAIN_ID) {
  const signed = [];
  for (const p of pairs) {
    const { signature } = await attest(p.inviter, p.invitee, contract, chainId);
    signed.push({ ...p, signature });
  }
  return signed;
}

/* ------------------------------- CLI -------------------------------- */

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const DRY = !process.argv.includes("--execute");
  const inputFile = arg("--input");

  /* 1. Gather referral pairs. */
  let pairs;
  if (inputFile) {
    pairs = pairsFromFile(inputFile);
  } else {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) {
      console.error(
        "No pair source. Pass --input <pairs.json> or set DATABASE_URL.\n" +
        "  The referral ledger lives in Postgres; the JSON form is for rehearsal."
      );
      process.exit(2);
    }
    const { Client } = require("pg");
    const client = new Client({ connectionString: url });
    await client.connect();
    try { pairs = await pairsFromDb(client); } finally { await client.end(); }
  }

  /* 2. Chain state. */
  const record = JSON.parse(fs.readFileSync(RECORD, "utf8"));
  const omb = record.address;
  const airdrop = process.env.OMB_AIRDROP_ADDRESS || record.airdrop || ethers.ZeroAddress;
  const provider = new ethers.JsonRpcProvider(RPC, 56);
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== CHAIN_ID) throw new Error(`wrong chain ${chainId}, expected ${CHAIN_ID}`);

  const referralAbi = JSON.parse(fs.readFileSync(path.join(BUILD, "OMCReferral.abi"), "utf8"));
  const referral = new ethers.Contract(omb, referralAbi, provider);
  const onChainAirdrop = await referral.airdrop();
  if (!onChainAirdrop || onChainAirdrop === ethers.ZeroAddress) {
    console.error(
      "OMB airdrop address is still unset on chain. The Safe must call " +
      "setAirdrop() at TGE before any reward can be settled."
    );
    process.exit(3);
  }
  if (onChainAirdrop.toLowerCase() !== String(airdrop).toLowerCase()) {
    console.error(`airdrop record mismatch: record=${airdrop} chain=${onChainAirdrop}`);
    process.exit(3);
  }

  const airdropContract = new ethers.Contract(
    onChainAirdrop,
    ["function claimed(address) view returns (uint256)"],
    provider
  );
  const distributed = await referral.distributed();

  const selected = await selectRewardable(pairs, {
    claimedOf: async (a) => (await airdropContract.claimed(a)) > 0n,
    settledOf: async (a) => await referral.settled(a),
    distributed,
  });

  console.log(`pairs from source : ${pairs.length}`);
  console.log(`already distributed: ${distributed.toString()} / ${MAX_SUPPLY}`);
  console.log(`eligible this run  : ${selected.length}`);

  if (!selected.length) {
    console.log("\nNothing to settle.");
    return;
  }

  /* 3. Attest locally (signer key never leaves this machine). */
  const signed = await signPairs(selected, omb, chainId);

  /* 4. Build the batch calldata for inspection / execution. */
  const calldata = referral.interface.encodeFunctionData("rewardBatch", [
    signed.map((s) => s.inviter),
    signed.map((s) => s.invitee),
    signed.map((s) => s.signature),
  ]);

  if (DRY) {
    console.log("\n--- DRY RUN — no transaction sent ---");
    for (const s of selected) console.log(`  ${s.inviter} <- invited ${s.invitee}`);
    console.log(`rewardBatch calldata: ${calldata.slice(0, 66)}... (${(calldata.length - 2) / 2} bytes)`);
    console.log("\nRehearsal only. Re-run with --execute and OMB_KEEPER_KEY to broadcast.");
    return;
  }

  /* 5. Broadcast. The broadcaster only pays gas; reward() is permissionless. */
  const key = process.env.OMB_KEEPER_KEY;
  if (!key) {
    console.error("OMB_KEEPER_KEY required for --execute (broadcaster key).");
    process.exit(4);
  }
  const wallet = new ethers.Wallet(key, provider);
  const tx = await wallet.sendTransaction({
    to: omb,
    data: calldata,
    gasPrice: GAS_PRICE,
  });
  console.log(`\nbroadcast tx: ${tx.hash}`);
  const rc = await tx.wait();
  console.log(`receipt status: ${rc && rc.status === 1 ? "success" : "FAILED"}`);
  if (rc && rc.status === 1) {
    const paid = selected.length;
    console.log(`rewards paid this run: ${paid}`);
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
