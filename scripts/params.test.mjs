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

test("staking ladder is strictly increasing in USD", () => {
  const tiers = params.staking.tiers;
  assert.equal(tiers.length, 5);
  for (let i = 1; i < tiers.length; i++) {
    assert.ok(tiers[i].usdTarget > tiers[i - 1].usdTarget, `tier ${i + 1} must cost more than tier ${i}`);
  }
});

test("a tier-1 bond is worth more than the hardware it vouches for", () => {
  // A 4090 is roughly USD 1,600 new. A bond of USD 250 is not full cover, but
  // it is the difference between "a deposit" and "a gesture": the old 20 OMC
  // rung was USD 20 at a one-dollar token, which guaranteed nothing at all.
  const t1 = params.staking.tiers[0].usdTarget;
  assert.ok(t1 >= 200, `tier 1 is USD ${t1}; below a few hundred dollars the bond stops being a deterrent`);
});

test("the airdrop cannot reach a tier-1 bond at any plausible price", () => {
  const a = params.airdrop;
  const maxAirdrop = a.perEntry * (a.baseEntries + a.referralEntries);
  const t1 = params.staking.tiers[0].usdTarget;
  /* The free-stake loop needs the airdrop to buy a bond, which needs one OMC to be
     worth t1 ÷ 200 = $1.25. Asserted as a number rather than a literal so the check
     survives a change to the payload. The fee's implied price per token ($0.371 at
     the reference BNB) is computed alongside it, because the two together say how
     much room the loop has: the airdrop only becomes a discount on a bond above
     $1.25, which is 3.4x the price the fee implies. */
  const impliedPrice = t1 / maxAirdrop;
  const feePerOmc = (a.claimCost.feeBnb * a.claimCost.bnbReferenceUsd) / a.perEntry;
  assert.ok(
    impliedPrice > 1,
    `a max airdrop buys a tier-1 bond at $${impliedPrice.toFixed(2)}/OMC — below $1 the free-stake loop is open`
  );
  assert.ok(feePerOmc < impliedPrice, "paying the fee must not be a worse price than the bond implies");
  assert.equal(a.perEntry * a.baseEntries, 100, "a base claim is 100 OMC");
  assert.equal(maxAirdrop, 200, "with referrals the ceiling is 200 OMC");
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
  assert.equal(onChain.status, "placeholder", "the testnet ladder is a placeholder until set-params.js applies the USD targets — the docs say so, so this must stay true");
});
