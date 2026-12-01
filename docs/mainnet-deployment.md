# Mainnet deployment runbook — OMC contracts

**Status:** contracts written, compiled and EVM-tested; **not yet deployed**.
**Network:** BNB Smart Chain mainnet, chainId `56`.
**Target date:** 2026-12-01 (contract address published for anti-fraud); TGE 2027-01-01.

This is the operational checklist for turning the three reviewed mainnet
contracts into live addresses. Every number below is derived from
`contracts/params.json` (version 8) or the whitepaper allocation table, and is
verified by `contracts/tools/verify-mainnet.sh`.

---

## 0. What is ready and what is not

| Item | State |
|---|---|
| `OMCToken.sol` — fixed 1B BEP-20, no mint, `burn()` for fee/slash | written, compiled, 35 EVM assertions green |
| `OMCVesting.sol` — immutable cliff+linear schedules | written, compiled, EVM-tested |
| `OMCAirdrop.sol` — Merkle claim, 0.01 BNB/entry, 60/40 split | written, compiled, Merkle cross-check 4/4 green |
| End-to-end deployment simulation (`simulate-deploy.mjs`) | 27/27 green — same order and args as the real driver |
| Slither CI gate (0 High/Critical) | extended to all 6 contracts in `.github/workflows/security.yml` |
| **wallet addresses (§7)** | **NOT SET — user to provide at T-7 (2026-12-25)** |
| ** frozen airdrop Merkle root** | **NOT BUILT — generated from the frozen ledger at claim window** |
| ** mainnet deployer key + BNB for gas** | **NOT PROVIDED — user-controlled, never leaves their machine** |

The contracts are deployment-ready. The *addresses* they need are not, and they
are explicitly scheduled for T-7 by the user. The full list, with what each one
receives, is in §7.

---

## 1. Verified constants (do not retype — copy from here)

Derived with `date -u`, never by hand:

```
TGE (2027-01-01 00:00:00 UTC)       = 1798761600
Claim close (2027-03-31 23:59:59)   = 1806537599
DAO reserve unlock (2037-01-01)     = 2114380800
```

Durations (seconds):
```
6 months   = 15552000     12 months  = 31536000
18 months  = 47304000     24 months  = 63072000
36 months  = 94608000     10 years   = 315360000
```

Allocation table (sum = 1,000,000,000e18, asserted in constructor):
```
compute reservoir (liquid)   400,000,000e18   -> multisig-controlled emission wallet
DAO reserve                  100,000,000e18   -> OMCVesting, cliff to 2037-01-01
institutional                100,000,000e18   -> OMCVesting, 5% TGE / 6mo cliff / 24mo linear
private                       80,000,000e18   -> OMCVesting, 10% TGE / 3mo cliff / 18mo linear
airdrop                       20,000,000e18   -> OMCAirdrop contract
ecosystem                    150,000,000e18   -> OMCVesting, 5% TGE / 6mo cliff / 36mo linear
team                         100,000,000e18   -> OMCVesting, 0% TGE / 12mo cliff / 24mo linear
treasury & liquidity          50,000,000e18   -> multisig (25M liquidity at TGE + 25M DAO)
```

Airdrop constants:
```
PER_ENTRY               = 20e18        (20 OMC)
FEE_PER_ENTRY           = 0.01 ether   (0.01 BNB, non-refundable)
MAX_ENTRIES_PER_WALLET  = 10           (5 base + 5 referral)
MAX_ENTRIES_TOTAL       = 1000000      (20M / 20)
60/40 split             = 6000/4000 bps, two transfers to fixed addresses
```

Merkle leaf (must match the off-chain generator exactly):
```
keccak256(abi.encodePacked(wallet, entries))
sorted-pair hashing, OpenZeppelin MerkleProof standard
```

---

## 2. Preflight (run before touching mainnet)

```bash
cd contracts
bash tools/verify-mainnet.sh
# expect: 35 passed / 0 failed, 4 passed / 0 failed, ALL GREEN
```

CI check: the `Security scan` workflow on `main` must be green with 6 Slither
reports and 0 High/Critical findings.

---

## 3. Deployment order

The three contracts reference each other immutably: the token needs the
vesting/airdrop addresses at construction, and those contracts need the token
address. Resolve with **nonce pre-computation** — no placeholders, no proxy,
no post-deploy fixes. This exact sequence was verified on an in-memory EVM:
all three predicted addresses matched and the allocations landed correctly.

Use `contracts/tools/deploy-mainnet.cjs` (fills env vars, prints the plan,
then deploys in order):

1. Predict the three CREATE addresses from the deployer's current nonce `n`:
   `token@n`, `vesting@n+1`, `airdrop@n+2` (`ethers.getCreateAddress`).
2. **Deploy `OMCToken`** with `daoReserveVault_` / `institutional_` /
   `privateRound_` / `ecosystem_` / `team_` = predicted vesting address,
   `airdrop_` = predicted airdrop address, `computeReservoir_` and `treasury_` =
   the real multisig addresses. The constructor mints each allocation to the
   predicted address; it asserts `totalSupply == MAX_SUPPLY` (stop if it
   reverts).
3. **Deploy `OMCVesting`** at `n+1`, passing the now-real token address and the
   five schedules from §1.
4. **Deploy `OMCAirdrop`** at `n+2`, passing the real token address, the frozen
   Merkle root and the two fee receivers.
5. The script asserts each deployed address equals its prediction, then checks
   `totalSupply == 1B`, vesting holds **530M**, airdrop holds 20M. It also
   refuses to run unless `sum(schedules.total) == 530M` (§2 preflight).

Every allocation that carries a vesting schedule is minted **to the vault**, not
to the beneficiary's own wallet. Minting to the beneficiary would put 510M
unlocked in private hands on day one and leave the vault unable to honour the
published cliffs — the driver treats that as a hard error.

No separate funding transfer is needed: the constructor mints directly into
the vault and airdrop contracts. Only the compute reservoir (400M) stays in
its multisig wallet and funds `OMCStaking`'s reward pool over time.

```bash
# 1) fill all OMC_* env vars (see §6), then rehearse:
node contracts/tools/deploy-mainnet.cjs --dry-run
# 2) real deployment (deployer key never leaves the machine):
NODE_PATH=<node_modules> node contracts/tools/deploy-mainnet.cjs --deploy
```

---

## 4. Post-deploy verification (all must pass)

- [ ] BscScan "Verify & publish" source for all three contracts; compiler
      0.8.26, optimization enabled, 200 runs, via-ir, EVM version paris.
- [ ] `totalSupply()` returns exactly `1_000_000_000e18`.
- [ ] Every allocation holder balance matches §1.
- [ ] `OMCVesting.unlocked(0) == 0` at current time (before TGE).
- [ ] `OMCAirdrop.claim()` reverts before `claimOpen` and after `claimClose`.
- [ ] Transfer 0.01 BNB test claim against a one-leaf dev root; confirm 60/40
      to the two treasury addresses and 20 OMC to the claimer. Then note: the
      dev root must be replaced by the real frozen root before TGE — prefer
      doing this on testnet and deploying the airdrop contract fresh at TGE.
- [ ] All privileged roles (`owner`, `verifier`, `market`, `treasury`,
      `requesterPool`) in `OMCStaking` / `OMCComputeMarket` point at the 3-of-5
      Safe, not an EOA. Cross-check `docs/mainnet-access-control.md`.
- [ ] TimelockController 48h delay active for parameter / treasury / role changes;
      emergency pause reachable immediately.
- [ ] Signer keys offline; no key in this repo or any config file.

---

## 5. Publish the address (anti-fraud)

Once verified, the **single** official contract address set is published in:

1. `README.md` — mainnet section, replacing the "TGE 2027-01-01" placeholder.
2. `website/airdrop.html` and `website/zh/airdrop.html` — anti-fraud banner.
3. Pinned post on `@Omniverse_Depin` — the only canonical location; all other
   channels link to it.
4. `SECURITY.md` — live Safe addresses, threshold, timelock delay.

Then run the full build chain and guards:
```bash
node scripts/publish.mjs --no-push
node scripts/seo-audit.mjs
```

---

## 6. Open decisions for the user (cannot be automated)

| Decision | Needed by | Blocks |
|---|---|---|
| Wallet addresses (§7) | T-7 = 2026-12-25 | every constructor argument |
| Mainnet deployer key + gas | deploy day | every contract deployment |
| Airdrop ledger freeze + Merkle root | claim window (TGE) | `OMCAirdrop` final root |

Until these are supplied, the contracts stay reviewed-but-undeployed. That is
the correct state — publishing an address before the multisig and treasury are
fixed would create an anti-fraud problem rather than solve one.

---

## 7. Addresses to supply

**You do not need nine wallets.** Nine is the number of *constructor parameters*
(env vars), not the number of addresses. Because a vesting schedule keeps its own
cliff and duration on-chain regardless of who receives it, several roles can share
one address without changing the published release curve.

**Minimum: 2 distinct addresses. Recommended: 3.** The 60/40 claim-fee split is
the only pair that must differ (§ below) — if both fee receivers were the same
address the split would be meaningless on-chain.

### Recommended setup — 3 addresses

| Address | Roles it fills (env vars) | Receives | How to hold it |
|---|---|---|---|
| **A — protocol** | `OMC_COMPUTE_RESERVOIR`, `OMC_ECO_BENEFICIARY`, `OMC_ECO_TREASURY` | 400M reservoir + 150M ecosystem + 60% of fees | Safe 2-of-3 |
| **B — treasury** | `OMC_TREASURY`, `OMC_DAO_BENEFICIARY`, `OMC_INST_BENEFICIARY`, `OMC_PRIV_BENEFICIARY` | 50M treasury + 100M DAO + 100M institutional + 80M private | Safe 2-of-3 |
| **C — team** | `OMC_TEAM_BENEFICIARY`, `OMC_TEAM_TREASURY` | 100M team + 40% of fees | Safe 2-of-3 |

### Absolute minimum — 2 addresses

Fold **C** into **B**: treasury holds `OMC_TREASURY`, `OMC_DAO_BENEFICIARY`,
`OMC_INST_BENEFICIARY`, `OMC_PRIV_BENEFICIARY`, `OMC_TEAM_BENEFICIARY`,
`OMC_TEAM_TREASURY`. Only **A ≠ B** is enforced. Downside: the team allocation
sits in the same wallet as treasury, which is harder to explain to holders — the
100M team tokens are still cliff-locked 365 days in the vault, so the risk is
presentation, not mechanics.

### What is actually enforced

`contracts/tools/check-addresses.cjs` fails only on: bad checksum/typo, zero
address, burn address, and `OMC_ECO_TREASURY == OMC_TEAM_TREASURY`. Address reuse
is reported as `info`, not an error.

### Why a Safe and not a plain wallet

Every one of these addresses is **immutable in the constructor** — there is no
setter, so "move it to a multisig later" is not possible for the receiving
address itself. A 2-of-3 Safe (three keys you control, any two can sign) costs a
one-time ~0.02 BNB to deploy on BSC and removes the single-key failure mode that
would otherwise sit on 1B tokens. If you must start with plain EOAs, use three
*different* freshly generated wallets and keep the keys offline — but plan to
treat that as temporary debt, not the end state.

### Full parameter list (for reference)

Nine env vars, each immutable once deployed — a wrong entry means redeploying.

| # | Env var | Receives | Amount | In the 3-address plan |
|---|---|---|---|---|
| 1 | `OMC_COMPUTE_RESERVOIR` | compute reservoir, funds staking rewards | 400,000,000 | A |
| 2 | `OMC_TREASURY` | treasury / liquidity | 50,000,000 | B |
| 3 | `OMC_ECO_TREASURY` | 60% of the airdrop claim fee | fees only (BNB) | A |
| 4 | `OMC_TEAM_TREASURY` | 40% of the airdrop claim fee | fees only (BNB) | C — must differ from #3 |
| 5 | `OMC_DAO_BENEFICIARY` | DAO reserve, locked until 2037-01-01 | 100,000,000 | B |
| 6 | `OMC_INST_BENEFICIARY` | institutional round, 180d cliff + 730d linear | 100,000,000 | B |
| 7 | `OMC_PRIV_BENEFICIARY` | private round, 90d cliff + 548d linear | 80,000,000 | B |
| 8 | `OMC_ECO_BENEFICIARY` | ecosystem, 180d cliff + 1095d linear | 150,000,000 | A |
| 9 | `OMC_TEAM_BENEFICIARY` | team, 365d cliff + 730d linear | 100,000,000 | C |

The five vesting schedules keep distinct cliffs and durations on-chain even when
they share a beneficiary, so nothing about the published release curve changes.

Not an address, but also required before `--deploy`:

- `OMC_MAINNET_DEPLOYER_KEY` — an EOA with BNB for gas. It ends up with **no
  tokens and no privileges** (the token has no owner, the vault has no owner,
  the airdrop contract has no owner), so it is a throwaway.
- `OMC_MERKLE_ROOT` — derived from the frozen airdrop ledger, generated here.

### Sequencing that actually matters

The multisig must exist **before** deployment, because its address is baked into
the token constructor. Creating it afterwards would require a redeploy. So:

1. Create the Safe(s) on BNB Chain, collect the 3-of-5 signers, record addresses.
2. Hand the addresses over; this driver fills `cfg` from env vars.
3. `--dry-run` prints the plan and the three CREATE-predicted contract addresses.
4. `--deploy` sends it. Then bytecode verification, source verification, and the
   anti-fraud announcement in §5.
