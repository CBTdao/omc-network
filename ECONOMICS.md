# OMC economic model

This file describes the parameters the deployed contracts actually implement, and
the published schedule around them. Parameter values live in
[`contracts/params.json`](contracts/params.json); the settlement constants are
compiled into [`contracts/OMCComputeMarket.sol`](contracts/OMCComputeMarket.sol)
and the staking controls into [`contracts/OMCStaking.sol`](contracts/OMCStaking.sol).

## 1. Supply

OMC is a BEP-20 token on BNB Chain with a fixed maximum supply of
**1,000,000,000**. There is no inflation parameter and no mint path above the cap.
Two mechanisms reduce supply:

- **Fee burn.** Every settled job pays a **3% protocol fee**, charged to the requester
  on top of the provider's quoted price. **30% of the fee is destroyed by the contract
  at settlement** (`FEE_BURN_BPS = 3000`), a real burn that lowers `totalSupply()`.
  That is **0.9% of settled job volume** (3% × 30%).
- **Slashing burn.** 20% of any slashed stake is burned (`_applySlash`).

The remaining **70% of the protocol fee** goes to the reputation reward pool
(`FEE_REWARD_BPS = 7000`), held by the treasury-side pool address and used to reward
nodes for verified work.

Paying for compute in OMC instead of a stablecoin gives a **10% discount on the fee**
(3% → 2.7%). The contract refuses to settle above the requester's ceiling and refunds
the unused escrow.

## 2. Emission schedule

The 500,000,000 OMC node-reward pool is **400,000,000 scheduled plus a 100,000,000
DAO reserve** that cannot be minted before 2037-01-01 and requires a governance vote.
The published annual ceilings are 10M, 20M, 30M, 40M and 50M OMC a year from year 5
to year 10, released linearly by the second within each year.

Those figures are **ceilings, not entitlements**. On chain the emission rate is a
parameter the DAO (the owner of `OMCStaking`) sets one year at a time. The mainnet
staking contract is currently set to the year-1 rate of **10,000,000 OMC/year**
(≈ 0.317 OMC/s). Rewards are paid only from the reward pool the Treasury has funded
(`fundRewards`), so an unfunded pool pays nothing. The contract also clamps the
effective rate by a published APR ceiling:

```
rate_in_force = min(emissionPerSecond, totalStake × maxAprBps ÷ 10,000 ÷ 365 days)
```

`maxAprBps` is owner-settable and bounded at 10,000 bps (100% per year). The mainnet
staking contract is set to **2,000 bps (20% per year)** and the testnet contract to
the 10,000 bps bound (100%). With the mainnet year-one schedule (10,000,000 OMC/year)
the 20% ceiling binds below 50,000,000 OMC staked; above that the schedule is the
binding constraint.

## 3. Distribution and TGE float

The full 1,000,000,000 supply is allocated at deployment:

| Category | Share | Amount (OMC) |
|---|---:|---:|
| Compute mining and node rewards | 50% | 500,000,000 |
| Ecosystem and grants | 15% | 150,000,000 |
| Institutional reserve (unsold) | 10% | 100,000,000 |
| Team and core contributors | 10% | 100,000,000 |
| Private reserve (unsold) | 8% | 80,000,000 |
| Treasury and liquidity | 5% | 50,000,000 |
| Community airdrop | 2% | 20,000,000 |

Circulating supply at TGE is **52,500,000 OMC (5.25%)**: 25M treasury liquidity, the
whole 20M airdrop (delivered in full at claim) and 7.5M ecosystem. Neither reserve has
been sold: no private round has closed and no institutional investor has committed to
date. Both sit in on-chain vesting with the treasury multisig as beneficiary; what they
unlock at TGE (8M private, 5M institutional) goes to that multisig and is held there as
treasury holdings, so it is not counted as circulating on day one.

## 4. Staking and slashing

Node operators stake OMC as collateral. Tier minimums are set in OMC: **20 / 100 /
500 / 1,000 / 5,000 OMC** for tiers 1–5. The staking contracts on mainnet (chain 56)
and testnet (chain 97) store exactly these values, and `/stake` reads them live from
the contract. Heartbeat liveness: mainnet **30 min + 10 min grace**, testnet
**24 h + 6 h grace**. Exit is immediate — `unstake()` has no lock-up and no cooldown.

Slashing is split **50% to the requester pool / 30% to the DAO treasury / 20% burned**.
Each slashed stake is cleared in full by the staking contract; the market contract
does not pay the split a second time.

## 5. Airdrop claim

The 20,000,000 OMC airdrop pool is paid as **1,000,000 entries of 20 OMC each**,
first come first served. Registering is free (a wallet signature); claiming carries a
**0.01 BNB processing fee per entry, not refunded**, kept by the treasury and split
60% ecosystem development / 40% team operations. Entries are delivered in full at
claim. The claim window opens with TGE, 1 January 2027 (UTC+8), and has no closing
date: it runs until the pool is empty. The pool is a claim-time gate — the first
1,000,000 entries claimed are paid, so registration may exceed the slots — and a
referral bonus becomes owed once the invited wallet has claimed on chain. See
`models/claim.mjs` for the fee arithmetic.
