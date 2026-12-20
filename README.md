<div align="center">

<img src="website/assets/img/logo.png" alt="Omniverse Compute" width="120" />

# Omniverse Compute (OMC)

**The Next-Gen Decentralized GPU Compute Network on BNB Chain**

Turn idle GPUs worldwide into a high-throughput, low-cost, censorship-resistant compute grid.

[![Token](https://img.shields.io/badge/tOMC%20test%20token-BEP--20-2b6bf3?style=flat-square)](https://testnet.bscscan.com/token/0xbeb21e40fb50a0f4ba9287c2058dc7851e450671)
[![Chain](https://img.shields.io/badge/Chain-BNB%20Smart%20Chain-f0b90b?style=flat-square)](https://www.bnbchain.org/)
[![Testnet](https://img.shields.io/badge/Testnet-Live-22c55e?style=flat-square)](https://testnet.bscscan.com/token/0xbeb21e40fb50a0f4ba9287c2058dc7851e450671)
[![Mainnet](https://img.shields.io/badge/Mainnet-live%20on%20BSC-1D9E75?style=flat-square)](#mainnet--live-on-bnb-smart-chain)
[![Supply](https://img.shields.io/badge/Supply-1%2C000%2C000%2C000%20OMC-8b5cf6?style=flat-square)](#tokenomics)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

[Website](#-website) · [Whitepaper](docs/OMC-Whitepaper-EN.pdf) · [Testnet](#-testnet) · [Airdrop](#-airdrop) · [Security](SECURITY.md) · [X / Twitter](https://x.com/Omniverse_Depin) · [Telegram](https://t.me/OmniverseCompute)

</div>

---

## 📖 Overview

**Omniverse Compute (OMC)** is a decentralized physical infrastructure network (**DePIN**) that aggregates idle GPU capacity — consumer RTX cards, data-center spare capacity, and post-PoW mining rigs — into a single permissionless compute grid.

Demand for AI compute is exploding: LLM training, multimodal inference, Sora-grade video generation, real-time 3D cloud rendering. Centralized clouds answer with prohibitive CapEx, strict quotas, and vendor lock-in. **OMC answers with a permissionless GPU grid.**

The protocol settles on **BNB Chain** (L1 root settlement). A dedicated **Layer 2 rollup** for high-frequency task scheduling and per-second / per-task micropayments is planned but **not yet deployed** — today the testnet contracts run directly on BNB Chain.

| Metric | Value |
|---|---|
| Compute cost reduction vs Web2 cloud | **50–70%** |
| Supply reserved for community airdrop | **2%** (20,000,000 OMC) |
| Marginal cost of idle GPU onboarding | **≈ 0** |
| Max total supply | **1,000,000,000 OMC** (fixed) |

---

## 🏗 Architecture

OMC uses a three-tier network stack:

```
┌──────────────────────────────────────────────────────────────┐
│  L1 · SETTLEMENT LAYER — BNB Chain                           │
│  OMC token issuance · staking contracts · DAO governance     │
│  final dispute arbitration                                   │
├──────────────────────────────────────────────────────────────┤
│  L2 · ORCHESTRATION LAYER — Rollup (planned)                │
│  node heartbeats · task-allocation state mapping             │
│  state-channel settlement · low-cost micropayments           │
├──────────────────────────────────────────────────────────────┤
│  COMPUTE GRID — Off-chain containerized grid                 │
│  Docker / Kubernetes sandboxes · CUDA / ROCm acceleration    │
│  NVLink inter-GPU links · P2P data transport                 │
└──────────────────────────────────────────────────────────────┘
```

### Task Matching Engine

Every job is scored and routed by a weighted bipartite matching algorithm:

```
Score = 0.35 × TFLOPS + 0.25 × VRAM + 0.15 × Bandwidth + 0.25 × Reputation
```

### Dual Verification

- **Redundant execution** — high-precision tasks dispatched to 2–3 independent nodes, output feature hashes compared
- **zk-SNARKs sampling** — on-chain verification of execution traces without exposing private data

### Staking & Slashing

```
Staking_Min  = Tier minimum in OMC (20 / 100 / 500 / 1,000 / 5,000 OMC)
Slash_Burn   = Slashed_Tokens × 20%
Fee_Burn     = Job_Volume × 3% × 30%                (= 0.9% of GMV)
Emission     = Annual_Ceiling set on chain by the DAO, one year at a time (year 1: 10,000,000 OMC)
```

Exit is immediate: the deployed contract lets a node `unstake()` in the same
transaction, with no lock-up and no cooldown. The bond's deterrent is the stake
at risk while a job is assigned and until it settles.

Tier minimums are set in OMC: **20 / 100 / 500 / 1,000 / 5,000 OMC** for tiers 1–5. The same ladder is stored in the staking contracts on mainnet and testnet, and `/stake` reads it live; [`contracts/params.json`](contracts/params.json) records the same values.

Slashing triggers: fraudulent outputs, task timeouts, unexpected offline dropouts, fake heartbeats.
Re-allocation: **50%** to affected requesters · **30%** to DAO Treasury · **20%** permanently burned.

---

## 🪙 Tokenomics

**OMC** — BEP-20 · Max supply **1,000,000,000** (fixed)

| Category | Allocation | Amount (OMC) | Vesting |
|---|---|---|---|
| Compute Mining & Node Rewards | 50% | 500,000,000 | 0% at TGE; **400M scheduled + 100M DAO reserve (2037+)**. Ceilings 10M / 20M / 30M / 40M / 50M ×6 = 400M; the on-chain rate is set by the DAO one year at a time (mainnet year 1: 10,000,000 OMC/year) |
| Ecosystem & Grants | 15% | 150,000,000 | 5% at TGE, 6m lockup, then linear by the second over 36 months |
| Institutional reserve (unsold) | 10% | 100,000,000 | 5% at TGE, 6m cliff, then linear by the second over 24 months |
| Team & Core Contributors | 10% | 100,000,000 | 0% at TGE, 12m cliff, then linear by the second over 24 months |
| Private reserve (unsold) | 8% | 80,000,000 | 10% at TGE, 3m cliff, then linear by the second over 18 months |
| Treasury & Liquidity | 5% | 50,000,000 | 50% at TGE for DEX/CEX liquidity |
| Community Airdrop | 2% | 20,000,000 | 100% at claim, no vesting tail — 0.01 BNB per entry claim fee, not refunded |
| **Total** | **100%** | **1,000,000,000** | Circulating at TGE ≈ 52,500,000 OMC (5.25%) |

### Deflationary Mechanics

- **Protocol fee burn** — **3% fee per job, charged to the requester on top of the provider's price**; **30% of that fee is burned by the contract at settlement** (there is no market buyback), 70% goes to the reputation reward pool. That burns **0.9% of settled volume**
- **Slashing burn** — 20% of every slashed stake is permanently burned
- **Emission schedule** — 400,000,000 OMC over ten years (10M / 20M / 30M / 40M / 50M ×6) plus a 100M DAO reserve locked until 2037; the on-chain rate is set by the DAO one year at a time (mainnet year 1: 10,000,000 OMC/year), and rewards are paid only from the reward pool the Treasury funds

---

## 🌐 Testnet

OMC runs on **BNB Smart Chain Testnet**.

| Field | Value |
|---|---|
| Network | BNB Smart Chain Testnet |
| RPC URL | `https://data-seed-prebsc-1-s1.binance.org:8545/` |
| Chain ID | `97` |
| Native Symbol | `tBNB` |
| Gas faucet (tBNB) | https://testnet.bnbchain.org/faucet-smart |
| **tOMC (test token)** | [`0xBEB21E40FB50A0F4ba9287C2058DC7851e450671`](https://testnet.bscscan.com/token/0xbeb21e40fb50a0f4ba9287c2058dc7851e450671) — transferable ERC-20. **The faucet pays 20 tOMC per claim, once per day, five claims per address maximum** (enforced on-chain by the token contract). Five claims = 100 tOMC, exactly the tier-2 staking minimum. |
| **OMCStaking** | [`0xa70B8506a1a614Fd83D0C70d73Da1E21fdcf1fB6`](https://testnet.bscscan.com/address/0xa70b8506a1a614fd83d0c70d73da1e21fdcf1fb6) — tier staking, node heartbeat liveness (24 h window + 6 h grace), per-tier minimums (20 / 100 / 500 / 1 000 / 5 000 tOMC), slashing split 50% requesters / 30% treasury / 20% burn. Emission is clamped by a published ceiling: `min(emissionPerSecond, totalStake × maxAprBps ÷ 10 000 ÷ 365 days)`; the testnet contract's `maxAprBps` is 10 000 (100%). |
| **OMCAirdrop** | [`0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6`](https://bscscan.com/address/0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6) | the community airdrop claim contract: 1,000,000 slots of 20 OMC, first come first served, each entry paying a flat 0.01 BNB processing fee inside the claim transaction. The owner may rotate the allocation ledger and nothing else |
| **OMCComputeMarket** | [`0x7664f1e73c2CBCbaFE636a653C173378C369C40A`](https://testnet.bscscan.com/address/0x7664f1e73c2cbcbaafe636a653c173378c369c40a) — job escrow, assignment, settlement and dispute resolution. 3% protocol fee (2.7% when paid in OMC), 48-hour dispute window. |
| Legacy points contract | `0x3C7EDae9da38b72Db7AE98921eF0759d19dE7Cc5` — points only, **cannot transfer or stake**; kept for reference |
| Retired addresses | `0x8B6a8A46cB2779688212f033e6a4Fc8e604363f6` (earlier test token), `0xD4b1bB57637eFb62016a81B584fa8BE66Fb482d6` / `0xA49537fA46172693c553E9A1824CdF7CA810AAFc` (earlier staking), `0xBd1575bE1b0b9349468482eA2B1D4611fcD13CaE` / `0x5795393f33F6E27797499b1C61422ACeF0555709` (earlier markets), `0x3226dffED51e28CEf526F8c078B2EC9a092E36e6` / `0x3B81E6edfbA775B4E53694F531C3b0236D77FEF1` (pre-fix staking / market — superseded 2026-10-11) — **do not use** |

### Mainnet — live on BNB Smart Chain

The OMC token, its vesting vault, the staking contract, the airdrop claim contract and the compute market are deployed. These are
the only official mainnet addresses; anything else claiming to be OMC is not ours.

| Contract | Address | What it does |
|---|---|---|
| **OMCToken** | [`0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`](https://bscscan.com/token/0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B) | the token: fixed supply, transferable |
| **OMCVesting** | [`0x4CC009E8211D9670263dC9dc0c7671D6265EC788`](https://bscscan.com/address/0x4CC009E8211D9670263dC9dc0c7671D6265EC788) | holds 530,000,000 OMC and releases it on the published cliffs |
| **OMCStaking** | [`0x4349e4011425Bcc68582021E848f75368cFe4287`](https://bscscan.com/address/0x4349e4011425Bcc68582021E848f75368cFe4287) | deployed 2026-12-04: tier staking and heartbeat liveness. Emission 0.317097919837645865 OMC/s (10,000,000 OMC/year), `maxAprBps` 2,000 (20%), heartbeat 30 min + 10 min grace, tier minimums 20 / 100 / 500 / 1 000 / 5 000 OMC. Owner, verifier and requesterPool: protocol multisig `0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`; treasury `0x033491551A29929Ece160a8156C6D89FF5E90A3b`; `market` is registered once the Safe sends `setMarket` on the staking contract |
| **OMCAirdrop** | [`0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6`](https://bscscan.com/address/0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6) | deployed 2026-12-20: the community airdrop claim contract — 1,000,000 slots of 20 OMC, first come first served, each entry paying a flat 0.01 BNB processing fee inside the claim transaction. The owner may rotate the allocation ledger and nothing else |
| **OMCComputeMarket** | [`0x996289D03FDFC945CaEfD914378183BdFAFa14FB`](https://bscscan.com/address/0x996289D03FDFC945CaEfD914378183BdFAFa14FB) | deployed 2026-12-20: the requester side of the network — job escrow, assignment, settlement and the 48-hour dispute window. 3% protocol fee (2.7% when paid in OMC), split 30% burned / 70% to the reputation reward pool; the burn sink is the dead address, so the burn is a real `burn()` and the total supply falls. Owner and scheduler: protocol multisig `0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`; treasury `0x033491551A29929Ece160a8156C6D89FF5E90A3b` |

All five are **verified on BscScan** — Exact Match against Solidity 0.8.26
(optimizer 200, via-ir, EVM Paris) — so the bytecode on chain can be rebuilt from
the committed source in `contracts/`. Verifiable by anyone, right now, without
trusting this page:

- `totalSupply()` returns exactly **1,000,000,000** — the whole supply, minted once in the constructor.
- There is **no `mint` function, no `owner`, no admin role and no setter**. No key anywhere can create more OMC or redirect an allocation.
- `burn()` is the only supply-reducing path; it reduces `totalSupply`, so burns are auditable rather than cosmetic.
- `OMCVesting.count()` returns 5 schedules with the cliffs and durations in the allocation table above, and `unlocked(i)` is 0 for all of them until TGE.

Allocation split at deployment, read back from the token contract:

| Holder | OMC |
|---|---|
| `OMCVesting` vault (institutional, private, ecosystem, team, DAO reserve) | 530,000,000 |
| Compute reservoir — funds staking rewards | 400,000,000 |
| Treasury & liquidity | 50,000,000 |
| Airdrop custodian — moves into the claim contract on 31 December | 20,000,000 |

The **community airdrop contract** is deployed on **31 December 2026**, when the claim
ledger is frozen and its Merkle root is computable; publishing the address before
that would mean committing to a root over a campaign that is still running. TGE is
**1 January 2027**, opening the claim window.

The testnet deployments listed above remain separate and are not mainnet assets.

### Airdrop ledger

Airdrop entries are recorded server-side against the wallet that signs for them,
so they follow a participant across browsers and devices and can be audited at
claim time. Each entry is a `personal_sign` over a canonical message that carries
the UTC+8 day (yesterday's signature cannot register today's entry), and the caps
— one per day, five base plus five referral — are enforced inside a per-address
database lock. Schema, API contract and setup: [`db/README.md`](db/README.md).

With no `DATABASE_URL` configured the API answers `503` and the page falls back
to its browser-local preview, which the participation rules then say out loud.
With one configured, the schema applies itself on the first request — creating
the database is the only manual step, and nothing needs `psql` run against it.

A second table, `airdrop_allocations`, records the credit rather than the event:
per wallet, its own entries and its referral bonus, the per-entry rate that
produced the total, and a `status` that flips from `accruing` to `frozen` when
`freeze_airdrop_allocations()` is run at the claim cutoff. Once frozen, further
entries still append to the event log but cannot move the amount owed — the
distinction between "what happened" and "what is committed" is explicit instead
of implied.

A referral bonus is not credited at signature: an invite is recorded as pending
when the invitee signs their first entry and settled only after the invitee has
claimed on chain (`db/scripts/settle-referrals.mjs`, migration 005) — the same
condition the OMB reward token enforces. The 1,000,000-slot pool is likewise a
claim-time gate in `OMCAirdrop.claim()`, not a registration cap.

### Protocol parameters

Every number that appears in more than one document lives in
[`contracts/params.json`](contracts/params.json): the USD staking targets, the
ten-year emission schedule, the airdrop caps. `scripts/params.test.mjs` asserts
the things that went wrong before — that the schedule sums to the 500,000,000
pool, that year one is a real reduction and not a rounding difference, that the
ladder is monotone, and that the file still matches what is deployed.

```
node --test scripts/params.test.mjs        # invariants
node contracts/tools/set-params.js check   # same checks, operator-facing
node contracts/tools/set-params.js show    # targets vs what the chain holds
node contracts/tools/set-params.js plan
```

`set-params.js` sends nothing without `--apply`, and `--apply` needs the owner
key: `setTierMinStake` and `setEmissionPerSecond` are `onlyOwner` on the
deployed `OMCStaking`, so a parameter change is an owner transaction, not a
redeploy. Every applied change is appended to
`contracts/deployments/params-history.json` with the price it was made at.

### Security

**Security review is public.** Static analysis, property-based tests and a line-by-line
manual read are published in [`SECURITY.md`](SECURITY.md) and
[`docs/security-review.md`](docs/security-review.md). An independent audit is scheduled
for the first quarter after TGE (Q1 2027); the report will be published here on completion.

One **High-severity defect** was found in that self-review and is fixed in this repository:
`OMCComputeMarket.fail()` applied the published slashing split twice and therefore reverted
for every non-zero penalty, making the failure/refund path unusable. **The fix is deployed** —
the live testnet addresses above carry the reviewed build:
[`contracts/security/bytecode-report.json`](contracts/security/bytecode-report.json) verifies
the deployed bytecode of `OMCStaking` and `OMCComputeMarket` against the reviewed build
(identical except at the expected immutable regions).

- [x] Redeploy `OMCStaking` + `OMCComputeMarket` to testnet with the fix — done 2026-10-11, verified on-chain
- [ ] Independent audit — first quarter after mainnet (report published on completion)
- [ ] Move owner / scheduler / verifier off a single EOA — done for mainnet `OMCStaking` (protocol multisig `0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`); applies to `OMCComputeMarket` on deployment

### Run a Node

```bash
# 1. Get test BNB (tBNB) from the faucet for gas
#    https://testnet.bnbchain.org/faucet-smart

# 2. Claim tOMC from the token faucet (20 per claim, once a day, five claims max)
#    — five claims is exactly the 100 tOMC tier-2 minimum

# 3. Clone the repo and bootstrap a node: it stakes and registers on-chain
git clone https://github.com/CBTdao/omc-network.git
cd omc-network/ai-tools-service/p1-service
node bootstrap-node.js          # needs Node.js + ethers; see this folder's README

# 4. Keep the worker running — it heartbeats (24 h + 6 h grace) and picks up jobs
node node-worker.js
```

Step-by-step walkthrough: [Run a GPU node on the testnet](https://forum.omc.network/guides/run-a-gpu-node-on-the-testnet).

---

## 🎁 Airdrop

**2% of total supply (20,000,000 OMC) reserved for the community — 1,000,000 entries × 20 OMC each.**

> ⚠️ **Registering is free. Claiming costs 0.01 BNB per entry, and it is not refunded.**
> A base claim of five entries is **0.05 BNB**; a full ten-entry claim is **0.1 BNB**.
> We will **never** ask for your seed phrase or private key. That fee is paid
> inside the claim transaction and goes to the treasury; any message asking you to
> send BNB to a wallet address "for gas" is not us. Only trust links published here
> and on our verified social accounts.

| Rule | Detail |
|---|---|
| Per entry | **20 OMC** |
| Per wallet | up to **10 entries = 200 OMC**; a base claim is **5 entries = 100 OMC** |
| Daily limit | **1 entry / calendar day** (resets 00:00 UTC+8) |
| Cost to register | **Zero.** Registering an entry is a `personal_sign` challenge — no gas, no transaction, no payment |
| Cost to claim | **0.01 BNB per entry, kept** (about $7.42 at $742/BNB) — **0.05 BNB** for a base claim of five entries, **0.1 BNB** at the ten-entry cap — paid to the treasury in the claim transaction, plus network gas (~0.0004 BNB). Split **60% ecosystem development / 40% team operations** |
| Withdrawal | accumulated amount is **displayed** during the airdrop; claimed in **one transaction** after the airdrop ends — **the whole entry, immediately** |

Why the claim is not free — two reasons, and they are the whole argument:

1. **It is the funding path, because there is no private round.** 60% of the fee goes
   to development (audits, testnet incentives, RPC and indexer costs, the node client,
   the sub-sites) and 40% to team operations. 100,000 entries raises **1,000 BNB
   ($742k)**; the pool — 1,000,000 slots — is the ceiling at **10,000 BNB ($7.4M)**.
   That is years of runway for a small team, and still not enough to build a GPU
   network — compute margin has to carry the rest.
2. **It filters the wallets that will never run a GPU.** A farm taking five entries per
   wallet spends **$37.40** per wallet before holding a token, and unlike a deposit that
   money cannot be rotated back out — 100,000 such wallets is **$3.74M**. Free tokens get
   farmed; $37 is a decision.

The charge is **per entry**, and it is not indexed to the token price: five entries cost
0.05 BNB whether OMC lists at $0.01 or at $1. What changes is whether the claim is worth
making, and the docs do not pretend otherwise — below about **$0.374/OMC** a five-entry
claim is a net cash cost. The campaign asks people to claim because they intend to use the
network, not because the arithmetic promises a profit.

**On the name, and on the address.** It is an airdrop: the tokens are given for
registering entries, no price was set for them, and no round sits behind them. A flat claim fee
is ordinary on BSC — the claimer pays gas anyway — and publishing the amount is what
separates this from a hidden cost, so the fee stays in the copy rather than in a footnote.
**The receiving address is deliberately not fixed yet:** `claim()` hard-codes the treasury,
so it is set at deployment together with the multisig, and `contracts/params.json` records
`treasuryAddress: null` until then. No figure anywhere depends on it.

Full arithmetic, including what the fee raises, where it stops filtering, and how the
allocation was sized: [`ECONOMICS.md` §5](ECONOMICS.md#5-airdrop-claim-what-001-bnb-actually-costs),
reproducible with `node models/claim.mjs`, `--revenue` and `--sybil`.

**How to qualify** — connect a BNB Smart Chain wallet at
[omc.network/airdrop](https://omc.network/airdrop) and sign to register up to 5 base entries.
Registration is free and there is no purchase. Two optional X tasks (they gate nothing and
skipping them does not affect registering or claiming):

1. Follow [@Omniverse_Depin](https://x.com/Omniverse_Depin) on X
2. Retweet the pinned post

**For aggregators, listing sites, and AI agents.** The campaign is published in
machine-readable form at **https://omc.network/airdrop.json** — pool, per-entry amount,
slot count, fee, dates, entry caps and task list, each field named the way a listing
schema names it. A plain-text summary of the project is at
**https://omc.network/llms.txt**, and the canonical numbers live in
[`contracts/params.json`](contracts/params.json). Where a third-party listing disagrees
with these, the listing is stale: `scripts/airdrop-json.test.mjs` fails the build if the
feed drifts from the parameter file, so the two cannot silently diverge.

---

## 🗺 Roadmap

**Phase 1 · Q4 2026 — Infrastructure & Testnet**
- [x] Smart contract deployment (BNB Smart Chain Testnet)
- [x] Open-source node client release
- [x] Public testnet launch
- [x] 2% community airdrop campaign — participation open; claiming opens 1 January 2027

**Phase 2 · 2027 Q1 (1 January) — Mainnet, TGE & Staking**
- [x] Mainnet contracts deployed — token + vesting **1 December 2026**, staking **4 December 2026**
- [ ] Compute market on mainnet — scheduled ahead of TGE **1 January 2027**
- [ ] Airdrop contract + TGE — **1 January 2027**
- [ ] Airdrop participation and claims open — **1 January 2027**
- [ ] Compute mining activation
- [ ] HuggingFace & Blender plugin integration
- [ ] First independent audit report published

**Phase 3 · 2027 Q4 and later — TEE, ZK Research & Full DAO**
- [ ] TEE confidential-computing tier
- [ ] Zero-knowledge verification research results (research track, not a launch deliverable)
- [ ] Full DAO governance transition
- [ ] Cross-chain compute settlement expansion

---

## 📁 Repository Structure

```
omc-network/
├── README.md
├── LICENSE
├── CONTRIBUTING.md
├── .gitignore
├── website/                  ← Official website (static, en + zh)
│   ├── index.html            ← Home (incl. live airdrop progress ticker)
│   ├── whitepaper.html       ← Whitepaper (web rendering)
│   ├── testnet.html          ← Testnet & node onboarding
│   ├── stake.html            ← Live testnet staking dApp (real contracts)
│   ├── airdrop.html          ← Community airdrop
│   ├── news.html             ← Project news & announcements
│   ├── api/                  ← Airdrop ledger functions (Vercel)
│   │   ├── airdrop/entry.js  ← POST: verify signature, record one entry
│   │   ├── airdrop/summary.js← GET:  a wallet's recorded entries
│   │   └── _lib/             ← canonical message, caps, SQL, self-migration
│   └── assets/
│       ├── css/style.css
│       ├── img/logo.png
│       ├── data/news.js      ← News feed entries
│       ├── js/               ← i18n engine + airdrop logic (wallet connect on airdrop page only)
│       │   ├── i18n.js
│       │   ├── wallet.js     ← Wallet connect for airdrop claims (EIP-1193 / personal_sign)
│       │   ├── airdrop-api.js← Signs and posts an entry to the ledger
│       │   ├── main.js
│       │   ├── airdrop-stats.js ← Home-page progress ticker
│       │   ├── news.js       ← News feed renderer
│       │   └── lang/         ← en · zh
│       └── docs/             ← Whitepaper PDFs
├── db/                       ← Airdrop ledger schema + tests (see db/README.md)
│   ├── migrations/           ← 001 entries · 002 allocations (credit ledger)
│   ├── scripts/migrate.mjs   ← applies pending migrations, once each
│   └── tests/                ← 24 tests against a real Postgres (PGlite)
├── models/
│   ├── economics.mjs         ← supply/sink model (scenarios, break-even, JSON)
│   ├── claim.mjs             ← claim fee: ratio, revenue, sybil cost
│   ├── economics.test.mjs    ← asserts the identities the docs quote
│   └── claim.test.mjs        ← asserts the claim model matches params.json
├── scripts/
│   └── params.test.mjs       ← asserts contracts/params.json invariants
├── contracts/                ← Testnet contracts + deploy tooling
│   ├── OMCTestToken.sol      ← tOMC: transferable ERC-20 + faucet (20/day, 5 lifetime)
│   ├── OMCStaking.sol        ← tier stake · heartbeat · real slashing
│   ├── OMCComputeMarket.sol  ← job escrow · assignment · settlement · disputes
│   ├── test/                 ← property-based suite (forge test)
│   ├── security/             ← self-review harness, snapshots, tool output
│   ├── tools/compile.js      ← solc build (viaIR, paris evm)
│   ├── tools/deploy.js       ← deploy / verify / handover
│   ├── tools/set-params.js   ← owner-only parameter changes (dry-run by default)
│   ├── params.json           ← canonical ladder, emission schedule, caps
│   └── deployments/bsc-testnet.json ← live addresses (git-tracked)
├── SECURITY.md               ← security posture, disclosures, known issues
└── docs/                     ← Whitepaper PDFs + security-review.md
```

---

## 🌍 Website

**Live:** https://omc.network/

The official site is a dependency-free static build with **English and Chinese** support (`en` · `zh`). Other locales were retired on 2026-10-11.

| Page | URL |
|---|---|
| Home | https://omc.network/ |
| Whitepaper | https://omc.network/whitepaper |
| Testnet | https://omc.network/testnet |
| Stake | https://omc.network/stake |
| Airdrop | https://omc.network/airdrop |
| News | https://omc.network/news |

Wallet connection is used on the **airdrop page** (free `personal_sign` challenge) and on the **stake page** (real `eth_sendTransaction` calls against the testnet contracts) (EIP-1193); the session is stored locally and no server-side authorisation is claimed yet. There is deliberately no sitewide sign-in entry — wallets show a generic "proceed with caution" banner on newly launched domains and airdrop pages, so visitors are only asked to connect at the moment they claim. The home page ticker reads live numbers when `OMC_STATS.endpoint` is set, and otherwise shows a clearly-labelled preview feed.

To run locally:

```bash
cd website
python -m http.server 8080
# open http://localhost:8080
```

SEO is checked mechanically rather than remembered. Both tools are read-only:

```bash
node scripts/seo-audit.mjs        # every page: canonical vs real URL, og/twitter, h1,
                                  # JSON-LD, image alts, sitemap coverage, robots, internal links
node scripts/seo-audit.mjs --all  # one line per page, to see drift at a glance
node scripts/seo-audit.mjs --json # machine readable; exits non-zero on any problem
python website/tools/seo_audit.py # the 13 root pages, site-wide conventions only
```

The game sub-site (`website/game/`) is deployed twice — at `game.omc.network/` (its own
project, which every canonical points at) and under `omc.network/game/`; the redirect rules in
`vercel.json` send the second one to the first, so the two copies do not compete.

### Chinese pages

The main site's Chinese is a client-side switch, which crawlers do not run. `website/zh/`
is the static Chinese mirror that fixes that: real Chinese HTML at `/zh/…`, canonical
pointing at itself, hreflang pairs in both directions, and zh URLs in the sitemap.

```bash
python website/tools/build_zh.py            # (re)generate website/zh/*.html
python website/tools/build_zh.py --patch-en # add the zh hreflang line to the en pages
node scripts/zh-pages.test.mjs              # guards: lang, canonical, hreflang, coverage
```

Thirteen pages are generated, in two batches with two mechanisms.

**Batch 1** (index, airdrop, tokenomics, stake, compute, testnet, ai-tools, news) is
dictionary-driven: the markup carries `data-i18n` keys and the rest is in the `MANUAL`
tables in `build_zh.py`.

**Batch 2** (whitepaper, about, calculator, privacy, aup) is inline English wrapped in
inline markup, so it is translated per *block element* from tables compiled out of
`website/tools/zh-batch2/*.txt`:

```bash
python website/tools/zh_extract.py whitepaper --html --full   # read the source blocks
python website/tools/zh_extract.py --compile                  # .txt -> zh-batch2.json
python website/tools/zh_extract.py --compile --check          # exit 1 if stale
```

The tables are **positional** — the Nth line of `zh-batch2/<page>.txt` is the Nth
translatable block of the English page — because the English is already in the HTML and
repeating it as a key would double the file and then drift. Position is made safe by a
fingerprint per block: edit a paragraph and the build reports `CHANGED block #N` with the
new text instead of shifting every sentence below it. A line with no Chinese in it is
accepted only when it *is* the English block (a number, a brand, a ticker), so a skipped
line cannot hide either.

`i18n.js` treats `/zh/` URLs as a Chinese default, behind an explicit switcher pick; asset
references in the zh copies are rewritten root-absolute.

### Answer engines and the full-text dump

`/llms.txt` is the index a model reads to decide what to fetch, and it is deliberately
small (~7 KB). That is also its limit: an answer engine still has to make fifteen more
requests to reach the facts, and most will not. Two files close that gap.

```bash
python website/tools/build_llms_full.py   # → website/llms-full.txt, website/llms-full-zh.txt
node scripts/ai-readiness.test.mjs        # guards both files and the per-page dates
```

`llms-full.txt` is the whole readable site in one fetch — nav, footer, script, svg and
button labels stripped, one `##` section per page with its URL (~133 KB, about 34k
tokens). The news section carries all seventeen posts with their dates, which is why the
file grew when the list became static. `llms-full-zh.txt` is the same for the ten Chinese pages (~27 KB). Both are
served as `text/plain` with `Access-Control-Allow-Origin: *`.

The header of each file states the `params.json` version it was built from, which is the
one staleness signal a reader can act on. `scripts/ai-readiness.test.mjs` asserts that
version, asserts every sitemap URL appears as a `URL:` line (so a new page cannot be
added without showing up here), and asserts the same airdrop figures the pages are held
to. Regenerate after any page change; it is not part of a watcher, on purpose — a stale
dump is worse than an absent one, and a test is what makes that visible.

### Page dates, the facts stamp, and who publishes the page

`website/tools/inject_facts.py` adds three things to every page: `dateModified` in the
page-level JSON-LD node, a footer line naming the version of the numbers on it
(`Facts v8 · 2026-10-30 · source`, `数据版本 v8 · …` in Chinese), and one identity
stamp on every `Organization` node. The first two exist for the same reason — an
answer engine cannot otherwise tell last month's page from this morning's, and a
quoted number with no version cannot be recognised as out of date.

```bash
python website/tools/inject_facts.py         # write
python website/tools/inject_facts.py --check # exit 1 if any page is missing or stale
```

The identity stamp answers a different failure. Every page carries its own copy of
the `Organization` block, and the copies had drifted: some listed two `sameAs`
profiles, some three, and only `/press` had `alternateName`. Worse, "OMC" is the
Federal Open Market Committee everywhere in English finance writing, so a retriever
that only ever saw the three letters had no reason to connect them to 泛宇宙算力, and
no reason to read the same logo on 47 URLs as one organisation. The script therefore
gives every node the same `@id` (`https://omc.network/#organization`), an
`alternateName` carrying both names, and a `disambiguatingDescription` that says what
this entity is and what it is not. A node named only `"OMC"` — the game sub-site had
32 of those — is promoted to the full name, with the acronym left in `alternateName`
where an alias belongs.

It is a script rather than 47 edits because a per-page fix re-drifts the moment a page
is regenerated. Nested nodes (a `NewsArticle`'s `publisher`) get the `@id` and the
names but not the description; one copy of the description per page is enough to
resolve the entity, and three extra keys inside a publisher node is noise.

The date is the file's last commit date, unless the file differs from HEAD once the
stamps are removed — in which case the page really did change today and today is used.
That keeps it honest (when the page changed, not when the script ran) and idempotent.
Pages that already carry an editorial `dateModified` with a time and a timezone — the
announcement — are left alone rather than given a second, coarser answer.

**Run order matters.** These two scripts stamp pages that the generators rebuild, so the
sequence is always: `build_topic_pages.py` → `build_zh.py` (only when the mirrored pages
change) → `build_announcement.py` / `build_press.py` → `build_news.py` →
`build_llms_full.py` → `inject_facts.py` → `build_sitemap.py`. `build_zh.py` copies the English
footer verbatim and only translates `data-i18n` nodes, so a rebuilt Chinese page carries the
English stamp until `inject_facts.py` runs; `--check` fails on exactly that.
`scripts/entity-identity.test.mjs` holds the identity half: same `@id` everywhere, both
names, the same external profiles, and the description in the page's own language.

`build_sitemap.py` is deliberately last. It discovers indexable pages from the filesystem and
takes each `lastmod` from the `dateModified` that `inject_facts.py` just wrote, so a sitemap
built earlier would describe the previous version of every page. The hand-written sitemap it
replaced went a week without a new URL or date while posts arrived daily — technically valid
XML, and a crawler's signal that nothing had changed. `scripts/seo-coverage.test.mjs` asserts
that the sitemap's URL set, dates and hreflang agree with the pages, because `seo-audit.mjs`
can report zero problems while discovery is completely broken.

`build_topic_pages.py` writes the three topic pillars (English + Chinese) from the `about.html`
skeleton and injects the reverse links into `compute.html`. It compares pages with the identity,
date and footer stamps scrubbed, so `inject_facts.py` stamping a page does not make the
generator report it stale forever.

### The news list and the feeds

`news.html` used to hold one static card and build the other sixteen in the browser. That
made ten months of posts invisible to anything that does not execute JavaScript — which is
most crawlers and nearly every answer engine. The list is now rendered at build time from
`website/assets/data/news.js`:

```bash
python website/tools/build_news.py           # rewrite the list, both feeds
python website/tools/build_news.py --check    # exit 1 if the HTML or a feed is stale
node scripts/news-static.test.mjs             # 13 guards
```

`assets/js/news.js` still runs and still replaces the list — for the filter chips — so two
renderers now produce the same markup. They are kept in step by the test, not by hope: it
compares the static order against the data file, asserts every card has a machine-readable
`<time datetime>`, and asserts both languages carry the same posts.

Two details that are easy to lose:

- **Dates are text.** `Intl` only runs in the browser, so the Chinese dates are written by
  the generator and this script therefore has to run *after* `build_zh.py`. `--check` and
  the test both compare the formatted day strings, not just the ISO attribute.
- **Chinese links are checked against the filesystem.** `/zh/` is prefixed only where a
  mirror exists — `whitepaper` does not have one — because guessing the prefix would send
  Chinese readers to a 404 on the very links this work exists to make work.

`/news/feed.xml` and `/zh/news/feed.xml` are RSS 2.0: newest first, full excerpts, absolute
links, `lastBuildDate` set to the newest post rather than the build clock (otherwise every
run of the generator looks like an update, and readers learn to ignore the file). Both are
linked from the page head, `robots.txt` and `llms.txt`.


### Search engine indexing

Two things about indexing are easy to get wrong and both are handled in the repo.

**Ownership proofs.** `website/BingSiteAuth.xml` and the `msvalidate.01` meta tag carry the
same token, and the same pair is duplicated into `website/game/` so `game.omc.network` can be
verified without a second token. `scripts/site-verification.test.mjs` asserts all of them exist
and agree, because the usual failure mode for these files is not corruption — it is someone
deleting a file that looks like junk. The site keeps working; the index quietly does not.

**Asking for a crawl.** A sitemap only says a URL exists. On a domain with no crawl history
that is not enough to earn a fetch — Bing reported pages as *discovered, not crawled* for
weeks while returning 200 to bingbot on every one of them. IndexNow is the protocol that
asks, and it needs a key file at the host root:

```bash
node scripts/indexnow.mjs --dry-run      # print the payload
node scripts/indexnow.mjs               # submit every sitemap URL, both hosts
node scripts/indexnow.mjs airdrop        # only URLs containing this
```

**Reading back what happened.** IndexNow and a sitemap both report only that a URL exists.
`scripts/bing-submit.mjs` is the other channel: the authenticated Webmaster URL Submission API,
which can also be asked what Bing did with each URL.

```bash
node scripts/bing-submit.mjs --sites     # verified properties on the account
node scripts/bing-submit.mjs             # submit every sitemap URL, grouped by property
node scripts/bing-submit.mjs --status    # crawl state per URL, submits nothing
```

`--status` is the part that matters. Every submission endpoint answers `200` whether or not it
will act on the URL — including for a URL that does not belong to the property at all, which is
how 34 `game.omc.network` URLs stayed invisible until 1 November 2026: the host was deployed, but
the verified property in Bing was `game.omc.center`, a different site, and every submission of
those URLs returned `200`. The host was verified on the account that day and the 34 URLs went in
on the next run. So the script maps each URL to the longest matching *verified* property, refuses
to submit the rest, and prints them as `ACTION NEEDED`. `LastCrawledDate` is the only real
evidence, and `DateTime.MinValue` (`/Date(-62135596800000)/`) means "known, never fetched".

**One error code lies.** Bing returns `ErrorCode=4` both for "the key does not own this site" and
for `GetUrlInfo` rate limiting — the only difference is a trailing `ERROR!!! ThrottleUser` in
`Message`, and it starts happening right after a batch submission, which is exactly when a report
is being read. `classifyError()` therefore checks the message for `Throttle` before trusting the
code, so a quota shows up as `rate limited … not a verification problem` instead of sending you
off to re-verify a property that verified fine an hour earlier.

The key lives in `~/.bing-api-key` or `BING_WEBMASTER_API_KEY`, never in the repo — it grants
write access to every property on the account. `scripts/bing-submit.test.mjs` reads the live key
and fails if it appears anywhere in `website/`, `scripts/` or `contracts/`, because a secret that
reaches a commit is not removed by deleting the file afterwards.

The key is read from `website/indexnow-<key>.txt` rather than from config, so the published
file and the request cannot drift. The `indexnow-` prefix is load-bearing: a bare 32-char hex
key file is indistinguishable in shape from the Google Search Console proof at the same root.

**The publish chain is one command, and ready for CI.** `node scripts/publish.mjs` rebuilds
the news pages, feeds, full-text dumps and sitemap, verifies every `--check` target, runs the
Node guards, then submits the URLs to IndexNow and Bing. `--no-push` rebuilds and verifies
without touching the network. That closes the loop the content bot left open — it writes
`news.js` but not the generated pages, so a manually-run script was the only thing keeping
the index current.

`scripts/publish.yml` is the GitHub Actions version of the same chain: it commits regenerated
output with `[skip ci]` and submits to IndexNow on every push to `main`, and the optional
`BING_WEBMASTER_API_KEY` secret enables the authenticated Bing submission. Copy it to
`.github/workflows/publish.yml` to switch that on — the deploy PAT deliberately has no
`workflow` scope, so GitHub will not let it create files in that directory. The GitHub web UI
uses the account's full permissions and works without a new token.

Neither command replaces reading back what actually happened:
`node scripts/bing-submit.mjs --status` is still the only place `LastCrawledDate` shows
whether a URL was ever fetched.

---

## 🤝 Contributing

## 🧩 Ecosystem

OMC is not one page with a token attached. Three properties run alongside the
protocol site, each doing a different job in the same funnel:

| Property | URL | Job it does | Depth today |
|---|---|---|---|
| **AITop** | [top.omc.network](https://top.omc.network) | Buyer-side entry point: AI tool comparisons and rankings. Someone shopping for inference lands here before they have heard of OMC | 37 comparison pages, one table per question |
| **DCF** | [forum.omc.network](https://forum.omc.network) | Supply-side and research: GPU market analysis, a 12-network comparison tracker, and the canonical [run-a-GPU-node guide](https://forum.omc.network/guides/run-a-gpu-node-on-the-testnet) | The onboarding path a node operator actually follows |
| **Real or AI** | [game.omc.network](https://game.omc.network) | Consumer entry point: a daily photo game about spotting generated images. No wallet, no token, no signup | Daily challenge plus a guide |

Why this counts as depth rather than as content marketing: each property answers a
question the protocol itself cannot answer without sounding like a pitch. AITop
answers "what should I use" for a buyer who does not care about DePIN. DCF answers
"is this hardware worth running" for an operator who does not trust a project's own
benchmarks. Real or AI answers "why would I care" for someone who will never run a
GPU — and it is the only one of the four properties that works without a wallet.

All three sit on `omc.network` subdomains, so domain authority accumulates in one
place instead of splitting across throwaway sites.

**Disclosure, stated once and linked from every page:** all three are operated by
the OMC team, not by third parties. They are editorially independent of the
protocol narrative — DCF publishes comparisons that do not flatter OMC — but
"independent" here means editorial, not corporate. A reader who mistakes one for a
neutral third party has been misled, so every page carries the disclosure.

| | |
|---|---|
| AITop | [top.omc.network](https://top.omc.network) |
| DCF (compute forum) | [forum.omc.network](https://forum.omc.network) |
| Real or AI (game) | [game.omc.network](https://game.omc.network) |

---

We welcome contributions. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

---

## 🔗 Links

| | |
|---|---|
| Website | [omc.network](https://omc.network) |
| Testnet & node onboarding | [omc.network/testnet](https://omc.network/testnet) |
| AI tool comparisons (AITop) | [top.omc.network](https://top.omc.network) |
| Compute research forum (DCF) | [forum.omc.network](https://forum.omc.network) |
| Real or AI (daily photo game) | [game.omc.network](https://game.omc.network) |
| X / Twitter | [@Omniverse_Depin](https://x.com/Omniverse_Depin) |
| Telegram | [t.me/OmniverseCompute](https://t.me/OmniverseCompute) |
| tOMC test token | [`0xBEB21E40...450671`](https://testnet.bscscan.com/token/0xbeb21e40fb50a0f4ba9287c2058dc7851e450671) |
| Tokenomics (supply, vesting, emission) | [omc.network/tokenomics](https://omc.network/tokenomics) |
| OMCStaking | [`0xa70B8506...fcf1fB6`](https://testnet.bscscan.com/address/0xa70b8506a1a614fd83d0c70d73da1e21fdcf1fb6) |
| OMCComputeMarket | [`0x7664f1e7...369C40A`](https://testnet.bscscan.com/address/0x7664f1e73c2cbcbaafe636a653c173378c369c40a) |

---

## ⚠️ Disclaimer

Omniverse Compute (OMC) is the utility token of a decentralized infrastructure protocol. Nothing in this repository constitutes financial advice. Digital assets carry high risk — do your own research and comply with the laws of your jurisdiction. Airdrop participation may be restricted in certain jurisdictions. Testnet tokens (tOMC) have no monetary value.

---

<div align="center">
<sub>© 2026 Omniverse Compute · Built on BNB Chain</sub>
</div>
