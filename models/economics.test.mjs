/**
 * The identities the supply model depends on. If one of these breaks, the
 * numbers in the whitepaper are wrong and nothing else in this repo would
 * notice — the docs quote the model, the model quotes these.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL,
  CURRENT,
  SCENARIOS,
  FLOAT_TGE,
  MAX_SUPPLY,
  project,
  thresholds,
  gmvShares,
} from "./economics.mjs";

const PRICE = 0.02;

test("fee splits add up to the whole fee", () => {
  for (const d of [PROTOCOL]) {
    assert.equal(
      d.burnShareBps + d.stakerShareBps + d.rewardPoolShareBps,
      10_000,
      d.name + " does not distribute 100% of the fee"
    );
  }
});

test("the deployed design is the one the model runs", () => {
  assert.equal(CURRENT, PROTOCOL);
  assert.equal(PROTOCOL.feeBps, 300);
  assert.equal(PROTOCOL.burnShareBps, 3_000);
  assert.equal(PROTOCOL.rewardPoolShareBps, 7_000);
  const shares = gmvShares(PROTOCOL);
  assert.ok(Math.abs(shares.burn - 0.009) < 1e-12, "burn must be 0.9% of GMV");
  assert.ok(Math.abs(shares.rewardPool - 0.021) < 1e-12, "reward pool must be 2.1% of GMV");
});

test("emission never exceeds the ceiling, and a year's emission is the ceiling", () => {
  for (const [name, gmv] of Object.entries(SCENARIOS)) {
    const res = project(PROTOCOL, { gmv, price: PRICE });
    for (const r of res.rows) {
      assert.ok(r.emission <= r.ceiling + 1e-9, name + " y" + r.year + " broke the ceiling");
      assert.equal(r.emission, PROTOCOL.scheduleOMC[r.year - 1], name + " y" + r.year + " is not the scheduled ceiling");
    }
  }
});

test("burn and reward pool are the published shares of every fee", () => {
  const res = project(PROTOCOL, { gmv: SCENARIOS.base, price: PRICE });
  for (const r of res.rows) {
    if (r.capped) continue;
    assert.ok(Math.abs(r.burn - r.feeOMC * 0.3) < 1e-6, "burn must be 30% of the fee");
    assert.ok(Math.abs(r.rewardPoolOMC - r.feeOMC * 0.7) < 1e-6, "reward pool must be 70% of the fee");
    assert.ok(Math.abs((r.burn + r.rewardPoolOMC) - r.feeOMC) < 1e-6, "burn + reward pool must equal the fee");
  }
});

test("ten-year supply stays inside the max supply, in every scenario", () => {
  for (const design of [PROTOCOL]) {
    for (const [name, gmv] of Object.entries(SCENARIOS)) {
      const res = project(design, { gmv, price: PRICE });
      assert.ok(
        res.circulatingEnd <= MAX_SUPPLY,
        design.name + " " + name + ": circulating " + res.circulatingEnd + " exceeds max supply"
      );
      assert.ok(res.circulatingEnd >= 0, design.name + " " + name + ": negative supply");
    }
  }
});

test("nothing is emitted before TGE float exists", () => {
  const res = project(PROTOCOL, { gmv: SCENARIOS.base, price: PRICE });
  assert.equal(res.rows[0].start, FLOAT_TGE);
});

test("ten years of emission spend exactly the scheduled 400M, not the DAO reserve", () => {
  const res = project(PROTOCOL, { gmv: SCENARIOS.base, price: PRICE });
  assert.equal(res.emitted, 400_000_000);
  assert.equal(res.unemitted, 0);
});

test("net-zero GMV rises with price, because burn is denominated in OMC", () => {
  const a = thresholds(PROTOCOL, 0.01)[0].netZeroGmv;
  const b = thresholds(PROTOCOL, 0.02)[0].netZeroGmv;
  const c = thresholds(PROTOCOL, 0.05)[0].netZeroGmv;
  assert.ok(a < b && b < c, "net-zero GMV must scale linearly with price");
});

test("doubling the fee doubles the burn and the reward pool", () => {
  const doubled = { ...PROTOCOL, feeBps: 600 };
  const a = project(PROTOCOL, { gmv: SCENARIOS.base, price: PRICE });
  const b = project(doubled, { gmv: SCENARIOS.base, price: PRICE });
  assert.ok(Math.abs(b.rows[0].burn / a.rows[0].burn - 2) < 1e-9);
  assert.ok(Math.abs(b.rows[0].rewardPoolOMC / a.rows[0].rewardPoolOMC - 2) < 1e-9);
});
