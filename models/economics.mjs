#!/usr/bin/env node
/**
 * Token supply model — the arithmetic behind contracts/params.json.
 *
 *   node models/economics.mjs                       # deployed design, three scenarios
 *   node models/economics.mjs --scenario aggressive
 *   node models/economics.mjs --price 0.05
 *   node models/economics.mjs --breakeven           # GMV needed for net-zero, by price
 *   node models/economics.mjs --json
 *
 * Why a script instead of a spreadsheet: every figure in the whitepaper is a
 * claim, and a claim nobody can re-derive is a claim nobody should believe.
 * models/economics.test.mjs asserts the identities this file relies on.
 *
 * The model describes the DEPLOYED protocol, not a proposal: a 3% protocol fee
 * (PROTOCOL_FEE_BPS = 300) of which 30% is burned at settlement (FEE_BURN_BPS
 * = 3000, i.e. 0.9% of GMV) and 70% is sent to the reputation reward pool
 * (FEE_REWARD_BPS = 7000). Emission is the published schedule; on chain the DAO
 * sets the rate one year at a time and rewards are paid only from the reward
 * pool the Treasury has funded.
 *
 * THE ONE ASSUMPTION TO KEEP IN MIND
 * Price is held constant. That is wrong in the direction that matters: burn is
 * denominated in OMC, so a rising price makes each dollar of GMV burn fewer
 * tokens. Holding price fixed therefore OVERSTATES deflation at high GMV — which
 * is why burn is clamped at circulating supply and flagged † rather than being
 * allowed to drive supply negative. Read the low-GMV rows as the honest ones and
 * the high-GMV rows as "deflationary, and price would have moved".
 */

const BPS = 10_000;

/* 52.5M = 5.25% of 1B: treasury 25M + the whole 20M airdrop + ecosystem 7.5M.
   The airdrop counts at 100% because it is paid out in full at claim — that is
   the term, and a page that says 20 OMC must deliver 20. The private reserve
   (8M) and the institutional reserve (5M) are unsold; they unlock at TGE into
   the treasury multisig and are held there, so they are treasury holdings
   rather than circulating float on day one. */
export const FLOAT_TGE = 52_500_000;
export const MAX_SUPPLY = 1_000_000_000;

/* ---------- the deployed design ---------- */

export const PROTOCOL = {
  name: "protocol",
  label: "Deployed — 3% protocol fee, 30% of fee burned (0.9% of GMV), 70% reputation reward pool",
  feeBps: 300,
  burnShareBps: 3_000, //    of the fee → 0.9% of GMV
  stakerShareBps: 0, //      stakers earn emissions only; no share of fees
  rewardPoolShareBps: 7_000, // FEE_REWARD_BPS → requesterPool (reputation rewards)
  /* Published ceilings, not entitlements. On chain the DAO sets the rate one
     year at a time and rewards are paid only from the funded reward pool. */
  scheduleOMC: [10e6, 20e6, 30e6, 40e6, 50e6, 50e6, 50e6, 50e6, 50e6, 50e6],
  unstakeCooldownDays: 0,
  airdropVesting: "100% at claim",
};

/* Older callers refer to the deployed design as CURRENT; keep the alias. */
export const CURRENT = PROTOCOL;

export const SCENARIOS = {
  conservative: [0.15e6, 0.8e6, 2.5e6, 6e6, 12e6, 18e6, 22e6, 25e6, 28e6, 30e6],
  base: [0.3e6, 2e6, 8e6, 20e6, 40e6, 55e6, 65e6, 72e6, 78e6, 85e6],
  aggressive: [0.5e6, 5e6, 20e6, 55e6, 110e6, 170e6, 220e6, 260e6, 290e6, 320e6],
};

/* ---------- the model ---------- */

export function project(params, { gmv, price }) {
  const rows = [];
  let circulating = FLOAT_TGE;
  let emitted = 0;
  let burned = 0;
  let rewardPool = 0;

  for (let y = 0; y < 10; y++) {
    const gmvUsd = gmv[y];
    const feeUsd = (gmvUsd * params.feeBps) / BPS;
    const feeOMC = feeUsd / price;

    const burnWanted = (feeOMC * params.burnShareBps) / BPS;
    const burn = Math.min(burnWanted, circulating); // cannot burn what is not there
    const capped = burnWanted > burn;

    const rewardPoolOMC = (feeOMC * params.rewardPoolShareBps) / BPS;

    const ceiling = params.scheduleOMC[y];
    const emission = ceiling;

    const net = emission - burn;
    const start = circulating;
    circulating = Math.max(0, circulating + net);
    emitted += emission;
    burned += burn;
    rewardPool += rewardPoolOMC;

    rows.push({
      year: y + 1,
      gmvUsd,
      feeUsd,
      feeOMC,
      burn,
      burnWanted,
      capped,
      rewardPoolOMC,
      ceiling,
      emission,
      net,
      start,
      end: circulating,
      inflationPct: start > 0 ? (net / start) * 100 : 0,
      sinkToSource: emission > 0 ? burn / emission : Infinity,
    });
  }

  return {
    rows,
    emitted,
    burned,
    rewardPool,
    unemitted: params.scheduleOMC.reduce((a, b) => a + b, 0) - emitted,
    circulatingEnd: circulating,
    thresholds: thresholds(params, price),
  };
}

/**
 * The number investors actually ask for, per year.
 *
 *   netZeroGmv — GMV at which burn equals the ceiling. Above it the token is
 *     deflationary outright; below it the year adds net supply.
 */
export function thresholds(params, price) {
  const feeRate = params.feeBps / BPS;
  const burnRate = (feeRate * params.burnShareBps) / BPS; // of GMV, in OMC/price
  return params.scheduleOMC.map((ceiling, y) => ({
    year: y + 1,
    ceiling,
    netZeroGmv: (ceiling * price) / burnRate,
  }));
}

/** Fee split as fractions of GMV, for copy checks: burn 0.9%, reward pool 2.1%. */
export function gmvShares(params) {
  const feeRate = params.feeBps / BPS;
  return {
    fee: feeRate,
    burn: (feeRate * params.burnShareBps) / BPS,
    rewardPool: (feeRate * params.rewardPoolShareBps) / BPS,
  };
}

/* ---------- reporting ---------- */

const fmtUsd = (n) =>
  n >= 1e6
    ? "$" + (n / 1e6).toFixed(2) + "M"
    : n >= 1e3
      ? "$" + Math.round(n / 1e3) + "k"
      : "$" + Math.round(n);
const fmtOMC = (n) => (Number.isFinite(n) ? (n / 1e6).toFixed(2) + "M" : "—");
const pct = (n) => (Number.isFinite(n) ? (n * 100).toFixed(0) + "%" : "—");

function table(res) {
  const head =
    "| Yr | GMV | Fee (OMC) | Burn | Reward pool | Emission | Net | Circulating | Inflation | Burn÷Emit |\n" +
    "|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|";
  const body = res.rows
    .map(
      (r) =>
        `| ${r.year} | ${fmtUsd(r.gmvUsd)} | ${fmtOMC(r.feeOMC)} | ${fmtOMC(r.burn)}${r.capped ? "†" : ""} | ` +
        `${fmtOMC(r.rewardPoolOMC)} | ${fmtOMC(r.emission)} | ${fmtOMC(r.net)} | ${fmtOMC(r.end)} | ` +
        `${r.inflationPct.toFixed(1)}% | ${pct(r.sinkToSource)} |`
    )
    .join("\n");
  return head + "\n" + body;
}

function summary(res) {
  const last = res.rows[res.rows.length - 1];
  return {
    emitted: res.emitted,
    burned: res.burned,
    rewardPool: res.rewardPool,
    unemitted: res.unemitted,
    sinkSource: res.burned / res.emitted,
    year1Inflation: res.rows[0].inflationPct,
    year5SinkSource: res.rows[4].sinkToSource,
    year10SinkSource: last.sinkToSource,
    netZeroYear1: res.thresholds[0].netZeroGmv,
    netZeroYear5: res.thresholds[4].netZeroGmv,
    firstNonPositive: res.rows.find((r) => r.net <= 0)?.year ?? null,
  };
}

const args = process.argv.slice(2);
const getArg = (n, d) => {
  const i = args.indexOf("--" + n);
  return i >= 0 ? args[i + 1] : d;
};
const price = Number(getArg("price", 0.02));
const only = getArg("scenario", null);
const asJson = args.includes("--json");
const breakeven = args.includes("--breakeven");

if (asJson) {
  const out = { price, designs: {} };
  for (const d of [PROTOCOL]) {
    out.designs[d.name] = {};
    for (const [name, gmv] of Object.entries(SCENARIOS)) {
      if (only && only !== name) continue;
      out.designs[d.name][name] = project(d, { gmv, price });
    }
  }
  console.log(JSON.stringify(out, null, 2));
} else if (breakeven) {
  const prices = [0.01, 0.02, 0.05, 0.1];
  console.log("# GMV required for net-zero supply, by reference price\n");
  console.log("Below these GMV figures the year is inflationary; above them the burn exceeds the ceiling.\n");
  for (const d of [PROTOCOL]) {
    console.log("## " + d.label + "\n");
    console.log("| Yr | Emission ceiling | " + prices.map((p) => "$" + p).join(" | ") + " |");
    console.log("|---:|---:|" + prices.map(() => "---:").join("|") + "|");
    for (let y = 0; y < 10; y++) {
      const cells = prices.map((p) => fmtUsd(thresholds(d, p)[y].netZeroGmv));
      console.log(`| ${y + 1} | ${fmtOMC(d.scheduleOMC[y])} | ${cells.join(" | ")} |`);
    }
    console.log("");
  }
} else {
  console.log("# OMC supply model\n");
  console.log(
    "Reference price: $" + price + " / OMC · burn held constant in OMC terms, so high-GMV rows overstate deflation († = clamped)\n"
  );
  for (const d of [PROTOCOL]) {
    console.log("## " + d.label + "\n");
    const shares = gmvShares(d);
    console.log(
      "Fee " + (shares.fee * 100).toFixed(2) + "% of GMV → burn " +
        (shares.burn * 100).toFixed(2) + "% of GMV · reward pool " +
        (shares.rewardPool * 100).toFixed(2) + "% of GMV"
    );
    console.log("");
    for (const [name, gmv] of Object.entries(SCENARIOS)) {
      if (only && only !== name) continue;
      const res = project(d, { gmv, price });
      const s = summary(res);
      console.log("### " + name + "\n");
      console.log(table(res));
      console.log("");
      console.log(
        "10y: emitted **" + fmtOMC(s.emitted) + "**, burned **" + fmtOMC(s.burned) +
          "**, reward pool **" + fmtOMC(s.rewardPool) + "**, never minted **" + fmtOMC(s.unemitted) +
          "**, sink/source **" + s.sinkSource.toFixed(2) + "**"
      );
      console.log(
        "Year-1 inflation **" + s.year1Inflation.toFixed(1) + "%** · year-5 burn÷emit **" +
          pct(s.year5SinkSource) + "** · first year burn ≥ emission: **" + (s.firstNonPositive ?? "—") + "**"
      );
      console.log(
        "Net-zero GMV: year 1 **" + fmtUsd(s.netZeroYear1) + "**, year 5 **" + fmtUsd(s.netZeroYear5) + "**\n"
      );
    }
  }
}
