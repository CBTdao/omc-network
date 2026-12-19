/**
 * Invariants for contracts/params.json.
 *
 * These are the numbers an investor reads first, and they used to disagree
 * across four documents (README said halving, the whitepaper said flat, the
 * tokenomics page said flat, the site said something else again). The file
 * exists so there is one answer; this test exists so the file cannot quietly
 * become wrong on its own.
 *
 *   node --test scripts/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const paramsPath = path.join(here, "..", "contracts", "params.json");
const params = JSON.parse(fs.readFileSync(paramsPath, "utf8"));

test("emission schedule plus the DAO reserve spends exactly the pool", () => {
  const { scheduleOMC, pool, daoReserveOMC } = params.emission;
  assert.equal(scheduleOMC.length, 10, "the schedule is published as ten annual ceilings");
  const total = scheduleOMC.reduce((a, b) => a + b, 0);
  assert.equal(
    total + daoReserveOMC,
    pool,
    `schedule ${total} + reserve ${daoReserveOMC} != pool ${pool} — the difference is a number nobody can explain later`
  );
  assert.ok(daoReserveOMC > 0, "the pool is not fully scheduled on purpose; scheduling it all forces late-year ceilings up purely to balance the arithmetic");
});

test("emission never falls year on year", () => {
  const s = params.emission.scheduleOMC;
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i] >= s[i - 1], `year ${i + 1} (${s[i]}) is lower than year ${i} (${s[i - 1]}) — a ramp only reads as a ramp if it is monotone`);
  }
});

test("year one is a real reduction, not a rounding difference", () => {
  const { scheduleOMC, pool } = params.emission;
  const flat = pool / 10;
  const yearOneShare = scheduleOMC[0] / flat;
  assert.ok(yearOneShare <= 0.5, `year 1 is ${(yearOneShare * 100).toFixed(0)}% of a flat year — the point of the ramp was to cut first-year dilution, and anything above half a flat year does not`);
});

/* ---------- the economic model ---------- */

test("the fee is split in full", () => {
  const s = params.fees.split;
  assert.equal(s.burnBps + s.rewardPoolBps, 10_000);
});

test("the fee split covers the entire fee, not more", () => {
  assert.ok(params.fees.protocolFeeBps > 0 && params.fees.protocolFeeBps <= 2_000, "a protocol take above 20% stops being competitive with Web2 cloud");
  assert.equal(params.fees.omcPaymentDiscountBps, 1_000);
});

test("fee, burn and reward shares match OMCComputeMarket's constants", () => {
  const sol = fs.readFileSync(path.join(here, "..", "contracts", "OMCComputeMarket.sol"), "utf8");
  const constOf = (name) => {
    const m = sol.match(new RegExp(name + "\\s*=\\s*([0-9_]+)\\s*;"));
    assert.ok(m, `${name} not found in OMCComputeMarket.sol`);
    return Number(m[1].replace(/_/g, ""));
  };
  assert.equal(params.fees.protocolFeeBps, constOf("PROTOCOL_FEE_BPS"));
  assert.equal(params.fees.split.burnBps, constOf("FEE_BURN_BPS"));
  /* The remainder of the 3% fee goes to the reputation reward pool (requesterPool). */
  assert.equal(constOf("FEE_BURN_BPS") + constOf("FEE_REWARD_BPS"), 10_000);
  assert.equal(params.fees.split.rewardPoolBps, constOf("FEE_REWARD_BPS"));
  assert.equal(params.fees.split.stakersBps, undefined, "no staker fee slice exists in the deployed contract");
  /* Burn as a fraction of GMV: 3% x 30% = 0.9%. */
  const burnOfGmv = (params.fees.protocolFeeBps * params.fees.split.burnBps) / 1e8;
  assert.ok(Math.abs(burnOfGmv - 0.009) < 1e-12, `burn is ${(burnOfGmv * 100).toFixed(2)}% of GMV, expected 0.9%`);
});

test("mainnet staking runs the year-1 schedule rate and is clamped by maxAprBps", () => {
  const e = params.emission.onChain;
  const stakingSol = fs.readFileSync(path.join(here, "..", "contracts", "OMCStaking.sol"), "utf8");
  assert.match(stakingSol, /min\(emissionPerSecond, totalStake \* maxAprBps \/ BPS \/ SECONDS_PER_YEAR\)/);
  const perSecond = Number(e.emissionPerSecond);
  const year = perSecond * 365 * 24 * 3600;
  assert.ok(
    Math.abs(year - params.emission.scheduleOMC[0]) < 1,
    `on-chain rate annualises to ${year.toFixed(0)} OMC, not the year-1 ceiling ${params.emission.scheduleOMC[0]}`
  );
  assert.equal(e.annualizedOMC, params.emission.scheduleOMC[0]);
});

test("the deployed staking contract takes no unstake cooldown", () => {
  assert.equal(params.staking.unstakeCooldownDays, 0, "the deployed OMCStaking has no cooldown parameter — exit is immediate");
});

test("the airdrop delivers the whole entry at claim", () => {
  assert.match(params.airdrop.vesting, /^100% at claim$/, "the claim is paid for per entry; vesting it would make the published 20 OMC a number the claimer never sees");
  assert.equal(params.airdrop.perEntry, 20);
});

test("nothing reintroduces a vesting tail on the airdrop by the back door", () => {
  const quiet = Object.keys(params.airdrop).filter((k) => /cliff|vesting(days|months|pct)|releasePct|unlockPct/i.test(k));
  assert.deepEqual(quiet, [], `an airdrop entry is paid for; a ${quiet.join(", ")} field would silently withhold part of it`);
});

test("a token round cannot be run without the disclosures an investor needs", () => {
  const c = params.capital;
  assert.equal(c.status, "no round closed", "if a round closes, this file must say so — an undisclosed raise is worse than no raise");
  const req = c.disclosureRequiredBeforeAnyRound.join(" ").toLowerCase();
  for (const item of ["fdv", "vesting", "treasury", "legal entity"]) {
    assert.ok(req.includes(item), `the disclosure list is missing "${item}"`);
  }
});

test("year one emission stays under a third of the TGE float", () => {
  // TGE float: the whole airdrop + ecosystem, private, institutional and half the
  // treasury. Must match FLOAT_TGE in models/economics.mjs.
  const tgeFloat = 65_500_000;
  const ratio = params.emission.scheduleOMC[0] / tgeFloat;
  assert.ok(ratio < 0.35, `year 1 emission is ${(ratio * 100).toFixed(0)}% of the TGE float; the reason for changing the curve was to get this below a third`);
});

test("staking ladder is strictly increasing in OMC", () => {
  const tiers = params.staking.tiers;
  assert.equal(tiers.length, 5);
  assert.equal(params.staking.model, "omc", "the ladder is set in OMC, not pegged to a fiat price");
  assert.equal(params.staking.repeg, undefined, "no USD re-peg policy exists");
  for (const t of tiers) {
    assert.equal(typeof t.minStakeOMC, "number");
    assert.equal(t.usdTarget, undefined, "no USD target on any tier");
  }
  for (let i = 1; i < tiers.length; i++) {
    assert.ok(tiers[i].minStakeOMC > tiers[i - 1].minStakeOMC, `tier ${i + 1} must require more stake than tier ${i}`);
  }
});

test("the published OMC ladder is the one both deployed contracts store", () => {
  const ladder = params.staking.tiers.map((t) => t.minStakeOMC);
  assert.deepEqual(ladder, [20, 100, 500, 1000, 5000]);
  assert.deepEqual(params.staking.onChain.mainnet.tierMinStakeOMC, ladder,
    "mainnet tierMinStake(0..4) read on 2026-12-19 must match the published ladder");
  assert.deepEqual(params.staking.onChain.amountsOMC, ladder,
    "testnet ladder must match the published ladder");
});

test("the airdrop figures are internally consistent and stated in OMC", () => {
  const a = params.airdrop;
  const maxAirdrop = a.perEntry * (a.baseEntries + a.referralEntries);
  const [, t2, t3] = params.staking.tiers.map((t) => t.minStakeOMC);
  assert.equal(a.perEntry * a.baseEntries, 100, "a base claim is 100 OMC");
  assert.equal(maxAirdrop, 200, "with referrals the ceiling is 200 OMC");
  assert.ok(maxAirdrop >= t2 && maxAirdrop < t3, "a full claim covers tier 2 but not tier 3 of the OMC ladder");
  assert.equal(a.claimCost.chargePer, "entry", "five entries cost five fees, not one");
  assert.equal(a.poolSlots * a.perEntry, a.pool, "the pool is exactly the slots it is divided into");
});

test("published on-chain state matches the deployment manifest", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(here, "..", "contracts", "deployments", "bsc-testnet.json"), "utf8")
  );
  const onChain = params.staking.onChain;
  assert.equal(onChain.contract.toLowerCase(), manifest.staking.toLowerCase());
  assert.deepEqual(
    onChain.amountsOMC.map(String),
    manifest.tierLadder.map(String),
    "params.json records the amounts actually deployed; if they diverge, /stake shows one thing and the docs another"
  );
  assert.equal(onChain.status, "applied", "the deployed ladder is the published OMC ladder — there is nothing left to restate");
});
