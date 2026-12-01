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
| Slither CI gate (0 High/Critical) | extended to all 6 contracts in `.github/workflows/security.yml` |
| ** treasury / multisig address (60/40 fee receiver)** | **NOT SET — user to provide at T-7 (2026-12-25)** |
| ** 3-of-5 signer set + Safe address** | **NOT SET — user to provide at T-7** |
| ** frozen airdrop Merkle root** | **NOT BUILT — generated from the frozen ledger at claim window** |
| ** mainnet deployer key + BNB for gas** | **NOT PROVIDED — user-controlled, never leaves their machine** |

The contracts are deployment-ready. The *addresses* they need are not, and two
of them (treasury, multisig) are explicitly scheduled for T-7 by the user.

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
   `ecosystem_` / `team_` = predicted vesting address, `airdrop_` = predicted
   airdrop address, `computeReservoir_` and `treasury_` = the real multisig
   addresses. The constructor mints each allocation to the predicted address;
   it asserts `totalSupply == MAX_SUPPLY` (stop if it reverts).
3. **Deploy `OMCVesting`** at `n+1`, passing the now-real token address and the
   five schedules from §1.
4. **Deploy `OMCAirdrop`** at `n+2`, passing the real token address, the frozen
   Merkle root and the two fee receivers.
5. The script asserts each deployed address equals its prediction, then checks
   `totalSupply == 1B`, vesting holds 450M, airdrop holds 20M.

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
| Treasury address (60/40 fee receiver) | T-7 = 2026-12-25 | `OMCAirdrop` real deployment |
| 3-of-5 signer set + Safe address | T-7 = 2026-12-25 | all role transfers, timelock |
| Mainnet deployer key + gas | deploy day | every contract deployment |
| Airdrop ledger freeze + Merkle root | claim window (TGE) | `OMCAirdrop` final root |

Until these are supplied, the contracts stay reviewed-but-undeployed. That is
the correct state — publishing an address before the multisig and treasury are
fixed would create an anti-fraud problem rather than solve one.
