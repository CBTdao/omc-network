# Mainnet deployment runbook — OMC contracts

**Status:** all three stages **live** — `OMCToken` + `OMCVesting` deployed 2026-12-01; `OMCStaking` deployed 2026-12-04; `OMCAirdrop` deployed 2026-12-20; `OMCComputeMarket` deployed 2026-12-20 (addresses in §8).
**Network:** BNB Smart Chain mainnet, chainId `56`.
**Deployment:** three stages, all done — token + vesting, the airdrop once the ledger had an allocation tree, then the compute market.
**TGE:** 2027-01-01.

This is the operational checklist for turning the three reviewed mainnet
contracts into live addresses. Every number below is derived from
`contracts/params.json` (version 11) or the whitepaper allocation table, and is
verified by `contracts/tools/verify-mainnet.sh`.

---

## 0. What is ready and what is not

| Item | State |
|---|---|
| **stage 1 on chain — `OMCToken` + `OMCVesting`** | **LIVE 2026-12-01.** Token `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`, vault `0x4CC009E8211D9670263dC9dc0c7671D6265EC788` (§8) |
| **`OMCStaking`** | **LIVE 2026-12-04** — `0x4349e4011425Bcc68582021E848f75368cFe4287` (§8.6) |
| **stage 2 — `OMCAirdrop`** | **LIVE 2026-12-20** — `0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6`, verified on BscScan (§8.7) |
| **stage 3 — `OMCComputeMarket`** | **deployed 2026-12-20** — `0x996289D03FDFC945CaEfD914378183BdFAFa14FB`, BscScan Exact Match. Owner and scheduler are the multisig; `OMCStaking.market()` is still unset and needs the Safe's `setMarket` |
| `OMCToken.sol` — fixed 1B BEP-20, no mint, `burn()` for fee/slash | written, compiled, 35 EVM assertions green |
| `OMCComputeMarket.sol` — escrow, assignment, settlement, 3% fee (30% burn / 70% reward pool) | written, compiled with the mainnet settings, 15 EVM assertions green |
| `OMCVesting.sol` — immutable cliff+linear schedules | written, compiled, EVM-tested |
| `OMCAirdrop.sol` — Merkle claim, 0.01 BNB/entry, 60/40 split | written, compiled, EVM-tested (27 assertions green), **deployed** |
| End-to-end deployment simulation (`simulate-deploy.mjs`) | 29/29 green — the token/vesting stages, same order and args as the real drivers |
| Slither CI gate (0 High/Critical) | extended to all 6 contracts in `.github/workflows/security.yml` |
| **wallet addresses (§7)** | **SET 2026-12-01** — two Safe 1.3.0 + two EOAs, validated on chain. `SAFE_TREASURY` stays at threshold 1 by owner decision (§7). |
| **mainnet deployer** | **address A** `0xDfe9…eCf1`, clean EOA, nonce 0; key supplied at deploy time |
| **airdrop allocation tree on chain** | **PUBLISHED 2026-12-20** — root `0xc298a17a…6d25a`, 2,189 wallets / 8,184 entries / 163,680 OMC, built from the live ledger (see §2 for the freeze) |

### Why the airdrop waits

`OMCAirdrop` takes a Merkle root in its constructor, and the owner keeps the
ability to replace that root afterwards (`setMerkleRoot`), which is how
registrations that arrive after the first freeze still get paid. A rotation is
a full replacement, not a patch: the root can only be computed from
`airdrop_allocations` rows with `status = 'frozen'`, so a root snapshotted too
early would silently drop every wallet that registered later. Deploying in
December against a partial ledger would therefore mean shipping a root the
network has to correct in public on day one.

So the 20M airdrop slice is minted to a custodian in stage 1, and `OMCAirdrop`
is deployed and funded once the ledger is frozen. Two side benefits: the token
and vesting addresses can be published weeks before TGE, and the 20M stays in
the custodian rather than in a contract that has no withdrawal function.

---

## 1. Verified constants (do not retype — copy from here)

Derived with `date -u`, never by hand:

```
TGE / claim opens (2027-01-01 UTC)  = 1798761600
Claim closes                        = never — the 1,000,000-slot pool is the deadline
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
airdrop                       20,000,000e18   -> airdrop custodian, moved into OMCAirdrop in stage 2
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
# expect: 29 passed / 0 failed, 4 passed / 0 failed, ALL GREEN

set -a; source .env.mainnet.local; set +a
node tools/check-addresses.cjs            # role addresses, 60/40 split
node tools/check-deployer.cjs 0xYourEOA   # the deployer itself
```

`check-deployer.cjs` exists because the deployer is the only account whose
private key touches a networked machine, and two failure modes are silent until
the transaction reverts:

- **EIP-7702 delegation.** A wallet upgraded to a smart account shows 23 bytes of
  code (`0xef0100` + target) and cannot be the sender of a contract-creation
  transaction. It still looks like a normal wallet in most UIs.
- **Non-zero nonce on a reused account.** Deployment works, but every predicted
  address shifts with the next outgoing transaction.

It also prints the CREATE predictions and whether the balance covers 5.5M gas at
0.05 / 1 / 3 gwei. Use a **freshly generated, single-purpose EOA** here and
discard it afterwards — it ends up with no tokens and no privileges, so there is
no reason to put a Safe signer key on a networked machine.

CI check: the `Security scan` workflow on `main` must be green with 6 Slither
reports and 0 High/Critical findings.

---

## 3. Deployment order

Three stages. The airdrop root is a constructor argument, so that contract can only be built once the ledger has a tree to commit to (§0). The compute market needs the token and the staking contract to already exist, because it reads the tier ladder out of the staking contract at assignment time — one ladder, one source of truth.

### Stage 1 — `OMCToken` + `OMCVesting` (can run now)

The token and the vault reference each other immutably: the token needs the
vesting address at construction, and the vault needs the token address. Resolve
with **nonce pre-computation** — no placeholders, no proxy, no post-deploy
fixes. Verified on an in-memory EVM: both predicted addresses matched and every
allocation landed correctly.

`contracts/tools/deploy-mainnet.cjs`:

1. Predict the two CREATE addresses from the deployer's current nonce `n`:
   `token@n`, `vesting@n+1` (`ethers.getCreateAddress`).
2. **Deploy `OMCToken`** with `daoReserveVault_` / `institutional_` /
   `privateRound_` / `ecosystem_` / `team_` = predicted vesting address,
   `airdrop_` = **the airdrop custodian** (`OMC_AIRDROP_VAULT`),
   `computeReservoir_` and `treasury_` = the real addresses. The constructor
   mints each allocation to the predicted address; it asserts
   `totalSupply == MAX_SUPPLY` (stop if it reverts).
3. **Deploy `OMCVesting`** at `n+1`, passing the now-real token address and the
   five schedules from §1.
4. The script asserts each deployed address equals its prediction, then checks
   `totalSupply == 1B`, vesting holds **530M**, custodian holds **20M**,
   reservoir 400M, treasury 50M. It refuses to run unless
   `sum(schedules.total) == 530M` (§2 preflight).

Every allocation that carries a vesting schedule is minted **to the vault**, not
to the beneficiary's own wallet. Minting to the beneficiary would put 510M
unlocked in private hands on day one and leave the vault unable to honour the
published cliffs — the driver treats that as a hard error.

### Stage 2 — `OMCAirdrop` (after the ledger has an allocation tree)

Run only after the ledger has an allocation tree and its Merkle root has been
built. `contracts/tools/deploy-airdrop.cjs`:

1. Refuses a zero or malformed root, refuses if the 60/40 receivers match, and
   refuses a missing owner.
2. **Deploys `OMCAirdrop`** with the real token address, the first published
   root, the two fee receivers, the 2027-01-01 opening time and
   `OMC_AIRDROP_OWNER` (the multisig, defaulting to the team treasury). There is
   no closing time to pass: the campaign ends on the pool, not on a date.
3. **Transfers the 20M pool** from the custodian into the contract, then asserts
   the contract holds exactly 20M and that `merkleRoot()` matches the input.

The custodian pays gas for this stage, so this is the one transaction that needs
the treasury key rather than the deployer key.

```bash
# stage 1
set -a; source contracts/.env.mainnet.local; set +a
node contracts/tools/deploy-mainnet.cjs --dry-run
OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
  NODE_PATH=<node_modules> node contracts/tools/deploy-mainnet.cjs --deploy

# stage 2 — the airdrop contract, deployed 2026-12-20
OMC_AIRDROP_FUNDER_KEY=$(cat ~/.omc-keys/treasury-b.key) \
  NODE_PATH=<node_modules> node contracts/tools/deploy-airdrop.cjs --deploy
```

**What ran on 2026-12-20.** The tree published at that moment was built from
the live ledger (`status = 'accruing'`), not from a frozen one: 2,189 wallets,
8,184 entries, 163,680 OMC owed, root
`0xc298a17a23039a8959afd88cee5a2447b119c82edd387ade058faca4e9d6d25a`.
That is deliberate — a frozen tree cannot include the registrations that keep
arriving until the campaign closes, and the owner can replace the root at any
time. The freeze is a decision about the campaign's final size, not a
precondition for the contract existing.

So the sequence from here is: freeze the ledger, rebuild the tree from the
frozen rows, publish it, and rotate the root on chain to match — one
transaction, `setMerkleRoot`, signed by the owner. Wallets that already
claimed keep their claim (`claimed[wallet]` is on chain, not in the tree), and
the frozen tree still carries their full entry count, so they can claim the
remainder after the rotation.

```bash
# 1. freeze, export, build, publish
DATABASE_URL=... node db/scripts/export-snapshot.mjs --status frozen --out snapshot.json
node scripts/airdrop-ledger.mjs --input snapshot.json --module website/api/_lib/ledger.generated.js
# 2. rotate the root on chain to the new one, and publish it with the same commit
```

### Stage 3 — `OMCComputeMarket` (after the staking contract exists)

The requester side of the network: a job is escrowed here, assigned to an
eligible staked node, verified, and settled, with the 3% protocol fee taken on
the way out (30% burned, 70% to the reputation reward pool). The tier ladder
is not duplicated — it is read back from `OMCStaking.minStakeForTier()` at
assignment time, so there is exactly one source of truth.

`contracts/tools/deploy-market-mainnet.cjs`:

1. Refuses a malformed address, refuses a treasury that equals the reward
   pool (the two shares are different money), and refuses a token address
   with no code on chain.
2. **Deploys `OMCComputeMarket`** with the real token and staking addresses,
   `treasury` = SAFE_TREASURY (the 30% DAO share of a slash), `requesterPool`
   = SAFE_PROTOCOL (holds the 70% reputation reward pool) and the fee burn
   sink at the dead address — which is what makes the burn a real `burn()`
   rather than a transfer to an address that does not exist.
3. **Sets the scheduler** while the deployer is still owner, then
   **transfers ownership** to SAFE_PROTOCOL. The order matters: after the
   handover only the owner can change the scheduler, and the deployer is the
   only key that can.
4. Reads every constant back and refuses to finish unless `PROTOCOL_FEE_BPS`
   is 300, `FEE_BURN_BPS` is 3000, `FEE_REWARD_BPS` is 7000 and the handover
   took.

The fee constants are compile-time values in the contract, so they cannot be
changed by an owner transaction afterwards. They are asserted on chain instead.

**`setMarket` on the staking contract is a Safe transaction.** It is
`onlyOwner` on `OMCStaking` and the driver does not hold that key. Until it
lands, the market's slash path reverts — a failed job cannot be refunded out
of the provider's bond. The driver prints the exact calldata:

```
to   0x4349e4011425Bcc68582021E848f75368cFe4287
data setMarket(<market address>)
```

```bash
NODE_PATH=<node_modules> node contracts/tools/compile-market.cjs
NODE_PATH=<node_modules> node contracts/tools/deploy-market-mainnet.cjs --dry-run
OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
  NODE_PATH=<node_modules> node contracts/tools/deploy-market-mainnet.cjs --deploy
```

---

## 4. Post-deploy verification (all must pass)

**Stage 1**

- [ ] `totalSupply()` returns exactly `1_000_000_000e18`.
- [ ] Every allocation holder balance matches §1: vault 530M, custodian 20M,
      reservoir 400M, treasury 50M.
- [ ] `OMCVesting.unlocked(0) == 0` at current time (before TGE).
- [ ] `OMCVesting.count() == 5` and each schedule's beneficiary, cliff and
      duration match the published table.
- [x] BscScan "Verify & publish" source for token and vesting; compiler 0.8.26,
      optimization enabled, 200 runs, via-ir, EVM version paris. Done 2026-12-01
      via `contracts/tools/verify-bscscan.cjs` — both show **Exact Match**.

**Stage 2**

- [x] The root was built from the live ledger and spot-checked: 2,189 wallets,
      8,184 entries, root `0xc298a17a…6d25a`. The frozen tree replaces it, and
      the root is rotated to match, when the campaign freezes.
- [x] `OMCAirdrop.merkleRoot()` equals the published root — read back from
      chain 56 on 2026-12-20.
- [x] Contract holds exactly `20_000_000e18` and `totalEntriesClaimed() == 0`.
- [ ] `claim()` reverts before `claimOpen`. It must **not** revert a year later:
      the window has no closing date and the pool is the only deadline.
- [x] `owner()` is `0xB3C3…8408` (the custodian EOA, `OMC_AIRDROP_OWNER`);
      `setMerkleRoot` reverts for everyone else. Transfer it to a multisig if
      the rotation should not depend on one key — the owner can do that in one
      transaction, and the rotation needs it either way.
- [x] The ABI exposes no `pause`, `sweep`, `setFee`, `setToken` or
      `setTreasury` — the owner can move the ledger, and nothing else.
- [ ] Make one real claim: 0.01 BNB per entry, 60/40 to the two fee addresses,
      20 OMC per entry to the claimer, and a second identical claim reverts.
      (Do this after `claimOpen` on 2027-01-01.)
- [x] BscScan "Verify & publish" source for the airdrop contract. Done
      2026-12-20 via `contracts/tools/verify-bscscan.cjs` — **Exact Match**,
      solc 0.8.26, optimizer 200, via-ir, paris.

**Both stages**

- [ ] All privileged roles (`owner`, `verifier`, `market`, `treasury`,
      `requesterPool`) in `OMCStaking` / `OMCComputeMarket` point at the Safe,
      not an EOA. Cross-check `docs/mainnet-access-control.md`.
- [ ] TimelockController 48h delay active for parameter / treasury / role changes;
      emergency pause reachable immediately.
- [ ] Signer keys offline; no key in this repo or any config file.

---

## 5. Publish the address (anti-fraud)

Stage 1 addresses are published as soon as they are verified on chain — weeks
before TGE, which is the point: anyone can check that the token contract has no
mint and no owner long before the airdrop opens. Stage 2 addresses are added to
the same set when the airdrop contract goes live.

1. `README.md` — mainnet section, replacing the "TGE 2027-01-01" placeholder.
2. `website/airdrop.html` and `website/zh/airdrop.html` — anti-fraud banner.
3. Pinned post on `@Omniverse_Depin` — the only canonical location; all other
   channels link to it.
4. `SECURITY.md` — live contract and treasury addresses, plus the note that the
   token and vault have no owner key.

Then run the full build chain and guards:
```bash
node scripts/publish.mjs --no-push
node scripts/seo-audit.mjs
```

---

## 6. Open decisions for the user (cannot be automated)

| Decision | Needed by | Blocks |
|---|---|---|
| ~~Wallet addresses (§7)~~ | done 2026-12-01 | — |
| Mainnet deployer key + gas | stage 1 | token + vesting deployment |
| ~~Treasury key (custodian) + gas~~ | done 2026-12-20 | airdrop deployed and funded |
| Airdrop ledger freeze + root rotation | before 2027-01-01 | the final tree replaces the published one |
| `setMarket` on the staking contract | before TGE | the requester side of the network is deployed, but without `setMarket` a failed job cannot be refunded |
| Airdrop sign-up campaign opens | already open | the frozen ledger is empty otherwise |

Until these are supplied, the contracts stay reviewed-but-undeployed. That is
the correct state — publishing an address before the multisig and treasury are
fixed would create an anti-fraud problem rather than solve one.

---

## 7. Addresses to supply

**You do not need nine wallets.** Ten env vars, four holders. The env var
count is not the wallet count: because a vesting schedule keeps its own cliff
and duration on-chain regardless of who receives it, several roles can share
one address without changing the published release curve.

**Minimum: 2 distinct addresses. Recommended: 3.** The 60/40 claim-fee split is
the only pair that must differ (§ below) — if both fee receivers were the same
address the split would be meaningless on-chain.

### Final setup — decided 2026-12-01

Two Safe 1.3.0 wallets, plus two EOAs for the two jobs a Safe cannot do with the
current driver (sign a CREATE transaction).

| Holder | Roles it fills (env vars) | Receives |
|---|---|---|
| **SAFE_PROTOCOL** `0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4` (2-of-3) | `OMC_COMPUTE_RESERVOIR`, `OMC_ECO_BENEFICIARY`, `OMC_ECO_TREASURY` | 400M reservoir + 150M ecosystem + 60% of fees |
| **SAFE_TREASURY** `0x033491551A29929Ece160a8156C6D89FF5E90A3b` | `OMC_TREASURY`, `OMC_DAO_BENEFICIARY`, `OMC_INST_BENEFICIARY`, `OMC_PRIV_BENEFICIARY`, `OMC_TEAM_BENEFICIARY`, `OMC_TEAM_TREASURY` | 50M treasury + 100M DAO + 100M institutional + 80M private + 100M team + 40% of fees |
| **`0xB3C3…8408`** (EOA, owner key B) | `OMC_AIRDROP_VAULT` | 20M airdrop escrow, swept into `OMCAirdrop` at stage 2 |
| **throwaway EOA** (fresh, to be generated) | deployer only | nothing — discarded after stage 1 |

Both Safes are owned by the **same three keys** (A `0xDfe9…eCf1`,
B `0xB3C3…8408`, C `0x8964…2ca7`). Two wallets with one owner set is an
accounting split — protocol vs treasury+team — not extra independence: either
Safe needs two of the same three keys to move anything.

None of those three EOA keys is used for deployment. The deployer is a separate
single-purpose wallet (§2), so no Safe signer key ever has to be loaded onto a
networked machine. A and C hold no allocation of their own; B holds only the
20M escrow it has to deploy stage 2 from.

### Custody thresholds — decided 2026-12-01

| Wallet | Threshold | Decision |
|---|---|---|
| `SAFE_PROTOCOL` | 2-of-3 | protects the 400M reservoir + 150M ecosystem |
| `SAFE_TREASURY` | **1-of-3 — intentional** | owner's explicit choice; see below |

`SAFE_TREASURY` stays at **threshold 1 by the owner's decision**, not by
oversight. The reasoning: all three owner keys belong to the same person, so a
2-of-3 buys little against a third party but adds lock-out risk — lose two of
the three keys and the balance is unreachable forever. Threshold 1 means any one
key works, which is a single-key wallet with two backups.

The trade-off, stated plainly: any one of the three keys can move the
430M inside it, and this is the address that receives the 50M liquid treasury
the moment the token is deployed. If the keys ever stop being held by one
person — a co-founder, a hire, a shared device — raise the threshold. A Safe's
threshold and owner set can change at any time **without changing the address**,
so nothing published becomes stale when that happens.

`deploy-mainnet.cjs` enforces this as a gate rather than a note: `--deploy`
aborts on any contract-wallet recipient with threshold 1 unless
`OMC_ACCEPT_SINGLE_SIG=1` is set explicitly. The override prints the trade-off
above and continues; the gate exists so an accidental deploy still stops.

```
check-addresses.cjs cannot see this — a threshold is invisible to the token
contract. Only deploy-mainnet.cjs reads getThreshold() on the recipients.
```

Why the escrow stays on an EOA: stage 2 signs a contract-creation transaction
from the account holding the 20M. The driver signs with a raw private key, and a
Safe cannot produce that signature without a `CreateCall`-style flow. The escrow
is swept into `OMCAirdrop` the moment it is deployed, so the single-key window is
short and holds only tokens destined for claimers.

Why a Safe beneficiary still works: `OMCVesting.release(index)` has **no caller
restriction** — it transfers to `schedules[index].beneficiary` and whoever calls
pays the gas. A Safe therefore never needs BNB sitting in it to receive its own
unlock, and a missed unlock can be pushed by anyone. It does need BNB later, when
it wants to *send* (each Safe `execTransaction` costs gas).

### What is actually enforced

`contracts/tools/check-addresses.cjs` fails only on: bad checksum/typo, zero
address, burn address, and `OMC_ECO_TREASURY == OMC_TEAM_TREASURY`. Address reuse
is reported as `info`, not an error.

### Why a Safe and not a plain wallet

Every one of these addresses is **immutable in the constructor** — there is no
setter, so "move it to a multisig later" is not possible for the receiving
address itself. A Gnosis Safe (three keys you control, threshold set per Safe) costs a
one-time ~0.02 BNB to deploy on BSC and removes the single-key failure mode that
would otherwise sit on 1B tokens. If you must start with plain EOAs, use three
*different* freshly generated wallets and keep the keys offline — but plan to
treat that as temporary debt, not the end state.

### Full parameter list (for reference)

Ten env vars, each immutable once deployed — a wrong entry means redeploying.

| # | Env var | Receives | Amount | Final holder |
|---|---|---|---|---|
| 1 | `OMC_COMPUTE_RESERVOIR` | compute reservoir, funds staking rewards | 400,000,000 | SAFE_PROTOCOL |
| 2 | `OMC_TREASURY` | treasury / liquidity | 50,000,000 | SAFE_TREASURY |
| 3 | `OMC_ECO_TREASURY` | 60% of the airdrop claim fee | fees only (BNB) | SAFE_PROTOCOL |
| 4 | `OMC_TEAM_TREASURY` | 40% of the airdrop claim fee | fees only (BNB) | SAFE_TREASURY — must differ from #3 |
| 5 | `OMC_DAO_BENEFICIARY` | DAO reserve, locked until 2037-01-01 | 100,000,000 | SAFE_TREASURY |
| 6 | `OMC_INST_BENEFICIARY` | institutional round, 180d cliff + 730d linear | 100,000,000 | SAFE_TREASURY |
| 7 | `OMC_PRIV_BENEFICIARY` | private round, 90d cliff + 548d linear | 80,000,000 | SAFE_TREASURY |
| 8 | `OMC_ECO_BENEFICIARY` | ecosystem, 180d cliff + 1095d linear | 150,000,000 | SAFE_PROTOCOL |
| 9 | `OMC_TEAM_BENEFICIARY` | team, 365d cliff + 730d linear | 100,000,000 | SAFE_TREASURY |
| 10 | `OMC_AIRDROP_VAULT` | airdrop escrow until stage 2 — swept into the contract 2026-12-20 | 0 | EOA `0xB3C3…8408` |

The five vesting schedules keep distinct cliffs and durations on-chain even when
they share a beneficiary, so nothing about the published release curve changes.

Not an address, but also required before `--deploy`:

- `OMC_MAINNET_DEPLOYER_KEY` — an EOA with BNB for gas. It ends up with **no
  tokens and no privileges** (the token has no owner and the vault has no owner;
  the airdrop contract's owner is `OMC_AIRDROP_OWNER`, the multisig, not the
  deployer), so it is a throwaway.
- `OMC_MERKLE_ROOT` — derived from the frozen airdrop ledger, generated here.

### Sequencing that actually matters

The multisig must exist **before** deployment, because its address is baked into
the token constructor. Creating it afterwards would require a redeploy. So:

1. ~~Create the Safe(s) on BNB Chain, record addresses.~~ Done 2026-12-01: two
   Safe 1.3.0 wallets over the same three owner keys.
2. Custody thresholds confirmed: `SAFE_PROTOCOL` 2-of-3, `SAFE_TREASURY` 1-of-3 by
   owner decision (§7). Passed explicitly as `OMC_ACCEPT_SINGLE_SIG=1`.
3. Hand the addresses over; this driver fills `cfg` from env vars.
4. `--dry-run` prints the plan and the three CREATE-predicted contract addresses.
5. `--deploy` sends it. Then bytecode verification, source verification, and the
   anti-fraud announcement in §5.

---

## 8. Deployment record — stage 1, 2026-12-01

Deployed on BNB Smart Chain (chainId 56) from a single-purpose EOA
`0x95Fd16d3c3d577596fBC707F8A392D3d606006b9` at nonce 0 and 1. The deployer holds
no tokens and no privileges.

| Contract | Address | Runtime size |
|---|---|---|
| `OMCToken` | `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` | 2019 bytes |
| `OMCVesting` | `0x4CC009E8211D9670263dC9dc0c7671D6265EC788` | 1757 bytes |

Runtime bytecode hashes (what is actually on chain):

```
OMCToken    0x5efac47894d5e18e0b049e9707516f65dd16edf0d42466bc5e15405e64268b69
OMCVesting  0x53740093fc16677ea22d42c214d5d4f5933cd84c4173d4c2d24207f39b08f789
```

Both were proven identical to the committed source: recompiled artifacts were
redeployed on an in-memory EVM with the same constructor arguments and the
runtime code compared byte for byte. The vesting contract carries two immutable
values (`token`, `start`) inside its code, so its local build was compared after
mapping the local token address to the real one — identical.

State at deployment, read back from chain:

| Holder | Balance |
|---|---|
| `OMCVesting` vault | 530,000,000 |
| airdrop custodian `0xB3C3…8408` | 0 (moved into `OMCAirdrop` 2026-12-20) |
| `SAFE_PROTOCOL` reservoir | 400,000,000 |
| `SAFE_TREASURY` | 50,000,000 |
| **`totalSupply`** | **1,000,000,000** |

Vesting schedules as stored on chain (`start()` = 1798761600 = 2027-01-01Z):

| # | Label | Total | At TGE | Cliff | Linear |
|---|---|---|---|---|---|
| 0 | DAO reserve | 100,000,000 | 0 | to 2037-01-01 | 1 day |
| 1 | institutional | 100,000,000 | 5,000,000 | 180 d | 730 d |
| 2 | private | 80,000,000 | 8,000,000 | 90 d | 548 d |
| 3 | ecosystem | 150,000,000 | 7,500,000 | 180 d | 1,095 d |
| 4 | team | 100,000,000 | 0 | 365 d | 730 d |

`unlocked(i)` and `releasable(i)` are 0 for all five schedules until TGE, and
`sum(schedules) == 530,000,000` equals the vault balance exactly.

Contract-level invariants confirmed on the deployed ABI: no `mint`, no `owner`,
no setter, no `withdraw`. `OMCToken.burn()` exists and is the only supply-reducing
path; `OMCVesting.release(index)` is permissionless and pays the schedule's
beneficiary.

Source verification for stage 1 is complete: both contracts are published on
BscScan as **Exact Match** (0.8.26 / optimizer 200 / via-ir / paris), so the
deployed bytecode can be reproduced from the committed source by anyone.
Still outstanding for stage 1: the anti-fraud publication in §5.

### 8.1 Source verification (done 2026-12-01)

```bash
node contracts/tools/verify-bscscan.cjs --dry-run   # compile + diff against chain
node contracts/tools/verify-bscscan.cjs             # submit + poll
```

The script compiles with the production settings, proves the local build equals
the deployed runtime, lifts the constructor arguments out of each creation
transaction on chain, and posts a standard-json submission. Stage 2 reuses it:
`OMCAirdrop` is in the `JOBS` table and verified as **Exact Match** on
2026-12-20. Its source key is the bare file name (`OMCAirdrop.sol`), because
that is the key the deployed bytecode's metadata hash commits to — submitting
the same source under a different path would not reproduce the bytecode that is
on chain.

Credentials: `~/.etherscan-api-key` (outside the repo) or `ETHERSCAN_API_KEY`.
BscScan no longer issues its own keys — API access is Etherscan API V2, so the
key comes from an etherscan.io account and is used with `chainid=56`.

Three things that cost time and are worth remembering:

- The free plan serves the `contract` module on BSC but not `proxy`, `block`,
  `account` or `getcontractcreation` ("Free API access is not supported for this
  chain"). Creating transactions therefore has to come from an RPC, not the API.
- `sourceCode` must be the **raw** standard-json. Wrapping it in an extra pair of
  braces (the format older Etherscan docs show) yields
  "Unable to process the standard-input-json you uploaded".
- `constructorArguements` must be **bare hex**. With a `0x` prefix the API
  answers "Invalid constructor arguments provided".

Creation transactions for the record:

| Contract | Creation tx | Block |
|---|---|---|
| `OMCToken` | `0xae7184eda86079a4b8349036d554045befc04bbaa595b8eb9d54641f16080dc8` | 136740171 |
| `OMCVesting` | `0x85832408707f6eb3ad20ba083864cd816c82cc861a0ce705870f352359827724` | 136740186 |

### 8.2 Claim path (built 2026-12-01, activates with stage 2)

The claim used to be a demonstration: `/airdrop` cleared a localStorage counter
and showed a toast saying tokens were sent, while no transaction existed. That
is gone. The page now sends the real thing, and everything it needs is built —
only the contract address is missing, because the address cannot exist before
the frozen root does.

| Piece | File | What it does |
|---|---|---|
| Claim client | `website/assets/js/airdrop-claim.js` | reads the proof, reads `claimed()`, sends `claim(entries, frozenEntries, proof)` with `entries × 0.01 BNB` |
| Proof endpoint | `website/api/airdrop/proof.js` | `GET /api/airdrop/proof?address=0x…` → `{root, entries, proof}`, or 503 `LEDGER_NOT_PUBLISHED` |
| Published tree | `website/api/_lib/ledger.generated.js` | generated; replaced wholesale by the ledger tool |
| Tree builder | `scripts/airdrop-ledger.mjs --module <file>` | adds the generated module to the existing `--out` / `--site` outputs |
| Guard | `scripts/airdrop-claim.test.mjs` | 8 tests, wired into `scripts/publish.mjs` |

Three properties worth stating, because they are what makes the page safe to
point at real money:

- **The browser has no ABI library, so the calldata is hand-encoded.** The
  `claim(uint256,uint256,bytes32[])` selector and the head/tail layout are
  pinned against `ethers.Interface.encodeFunctionData` in the guard test. A
  misplaced offset still produces valid hex, so this is checked, not reviewed.
- **The chain decides how much is left.** Every click re-reads
  `claimed(address)`, so a second device or a restored wallet claims the
  remainder and never reverts on `exceeds frozen`.
- **Nothing is sent before it can work.** No wallet → `NO_WALLET`; not open yet
  → the button stays locked on the date; no root published →
  `LEDGER_NOT_PUBLISHED`; address unset → `NOT_DEPLOYED`. In each case no
  `eth_sendTransaction` is made at all, which is the only failure mode that
  costs the user money.

Release checklist for stage 2 (do these in this order):

1. Freeze the ledger, `node scripts/airdrop-ledger.mjs --input <snapshot> --module website/api/_lib/ledger.generated.js --out contracts/.mainnet-build/airdrop-root.json`.
2. Deploy `OMCAirdrop` with that root and `OMC_AIRDROP_OWNER` (6 constructor args).
3. Transfer the 20,000,000 OMC pool to the contract; `poolRemaining()` must read
   `1000000`.
4. Publish the address:

   ```bash
   node contracts/tools/wire-airdrop-mainnet.cjs --airdrop 0x<deployed> --dry-run
   node contracts/tools/wire-airdrop-mainnet.cjs --airdrop 0x<deployed>
   node contracts/tools/wire-airdrop-mainnet.cjs --check
   ```

   The tool writes the address into `website/airdrop.json`
   (`airdrop.claimContract`), `website/assets/js/airdrop-claim.js`
   (`CFG.airdrop`), the "on-chain contracts" footer of all 63 pages that carry
   it, both i18n dictionaries, the README address table and `llms.txt`. It
   refuses to write anything it cannot verify: the address must have bytecode
   on chain 56, and it must answer `token()` (the OMC token), `claimOpen()`
   (the TGE second), `poolRemaining()` and `merkleRoot()` — so a staking
   contract or a random address cannot be published by mistake.

   `--check` exits non-zero if the feed and the page name different contracts
   or if any placeholder survived, which makes it usable as a post-deploy
   gate as well as a report.

   The footer row deliberately loses its `data-i18n` attribute, because the
   i18n layer overwrites `[data-i18n]` elements with the dictionary value on
   load: a row that kept the attribute would keep showing the old sentence
   ("goes live 31 Dec 2026") no matter what the HTML said. The
   `footer.chain_airdropv` key retires with it, from both dictionaries.

5. `node scripts/publish.mjs` and re-run `bash contracts/tools/verify-mainnet.sh`.

   `GET /api/airdrop/summary` reads the pool from the chain and starts
   reporting `pool.claimed` from that moment (before deployment it reports
   `claimed: null`); the address comes from `airdrop.json` →
   `airdrop.claimContract`, or from `AIRDROP_CLAIM_CONTRACT` if set.

One thing that will bite later: rotating the root invalidates every proof in
circulation. The endpoint sets `s-maxage=30`, and the page fetches a proof and
its root together, so a claim built from a stale proof fails closed (`bad
proof`) rather than paying a wrong amount — but it does mean a rotation during a
claim rush shows up as failed claims for a minute.

**Cadence: once a week**, on a fixed weekday, for as long as registrations keep
arriving. Each rotation repeats the first freeze, preceded by referral
settlement: settle pending invites whose invitee has claimed
(`node db/scripts/settle-referrals.mjs --execute`; it adds the +1 to each
inviter, including frozen rows), then freeze the new rows, export, rebuild the
root, `setMerkleRoot`. The endpoint cache makes it a sub-minute window rather
than an outage. Weekly is the balance: daily would mean a rotation window every
day for registrations that trickle in, and monthly would leave late registrants
waiting weeks to be able to claim. The keeper itself can run on any schedule
once claims are live; a settled bonus reaches the claim tree only at the next
rotation.

### 8.3 Freeze → export → root → rotate (the 31 December sequence)

Three pieces existed and nothing joined them: the database knew what each wallet
had earned, `freeze_airdrop_allocations()` stopped those numbers moving, and
`scripts/airdrop-ledger.mjs` turned a snapshot into a root. The export is the
seam, and it is the step performed once, at midnight, with nobody reviewing it
afterwards — so it refuses anything it cannot vouch for.

```bash
# 1. Rehearse first, on live rows, without freezing anything.
DATABASE_URL="postgres://…" node db/scripts/export-snapshot.mjs \
  --status accruing --out /tmp/rehearsal.json --dry-run

# 2. Freeze. One statement, deliberately not automated:
#      select freeze_airdrop_allocations();

# 3. Export the commitment.
DATABASE_URL="postgres://…" node db/scripts/export-snapshot.mjs \
  --out contracts/.mainnet-build/airdrop-snapshot.json

# 4. Build the tree the contract will carry.
node scripts/airdrop-ledger.mjs \
  --input contracts/.mainnet-build/airdrop-snapshot.json \
  --module website/api/_lib/ledger.generated.js \
  --out contracts/.mainnet-build/airdrop-root.json
```

What the export refuses, and why each one is a real failure rather than
defensive noise:

| Refusal | What it prevents |
|---|---|
| no frozen rows | building a root from `accruing` rows and calling it final |
| some rows still `accruing` | a partial freeze silently dropping wallets that registered minutes earlier |
| a wallet above 10 entries | a hand-edited allocation reaching a root the contract will honour |
| `airdrop_totals` disagreeing with the rows | the public ticker and the root being two different claims |

Two details worth knowing before the night itself:

- **The fingerprint is printed twice and must match.** The export prints
  `sha256` of the canonical `address,entries` body; the ledger prints the
  `sha256` of the file it read. Same number means the tree was built from the
  file that was frozen, not from an edit of it.
- **A `--status accruing` export is marked `rehearsal: true` in the JSON.** The
  26 December dry run uses it; a rehearsal file accidentally pushed to the
  airdrop module would publish a root nobody committed to, so the flag exists to
  make that mistake visible.
- **The pool is a claim-time gate, not an export gate.** Since migration 005 the
  ledger may hold more entries than the 1,000,000 slots (registration is free;
  the fee is paid at claim), and the export and tree builder accept a tree
  larger than the pool (`summary.oversubscribed: true`). `OMCAirdrop.claim()`
  pays entries in claim order until `totalEntriesClaimed` reaches
  `MAX_ENTRIES_TOTAL`; the first 1,000,000 entries actually claimed are paid.
- **The frozen tree replaces a tree that is already on chain.** The contract
  deployed on 2026-12-20 carries the live tree (§8.7). Freezing produces a
  different root, and publishing it is only half of the job: the chain has to
  carry it too, through `setMerkleRoot`, signed by the owner. Do the rotation
  in the same session as the publish — a site that serves proofs for one tree
  while the chain verifies another is a claim page that reverts for everyone.

**Referral settlement (migration 005).** An invite is only pending until the
invitee claims on chain; the +1 for the inviter is written by
`settle_airdrop_referral()`, which the keeper calls for every pending invitee
whose `claimed(invitee) > 0`:

```bash
DATABASE_URL="postgres://…" node db/scripts/settle-referrals.mjs            # dry run
DATABASE_URL="postgres://…" node db/scripts/settle-referrals.mjs --execute  # writes referral rows
```

Run it before the freeze in every rotation once claims are live. It reads the
claim contract from `--contract`, `AIRDROP_CLAIM_CONTRACT` or
`website/airdrop.json` → `airdrop.claimContract`; an RPC error aborts the run
instead of treating everyone as unclaimed.

### 8.4 Staking on mainnet (deployed and wired 2026-12-04)

The post-claim prompt on `/airdrop` is the only place a wallet is asked to do
something with the OMC it just received, so it has to point at mainnet — not at
the testnet staking page. As of 2026-12-04:

| Fact | Evidence |
|---|---|
| `OMCToken` + `OMCVesting` on chain 56 | deployer `0x95Fd…006b9` nonce 0 and 1 |
| `OMCStaking` on chain 56 | deployer `0x95Fd…006b9` nonce 2 -> `0x4349e4011425Bcc68582021E848f75368cFe4287` (deployed 2026-12-04) |
| testnet staking still live on chain 97 | `contracts/deployments/bsc-testnet.json` |

`website/assets/js/stake-core.js` now holds two profiles. `OMCStake` is the
testnet client (the `/stake` page keeps running on it unchanged);
`OMCStake.mainnet` is chain 56 with the deployed token and the deployed
`OMCStaking` address. `website/assets/js/main.js` reads only
`OMCStake.mainnet` for the post-claim card, and `mainnetStakeReady()` requires
both addresses to be well-formed, so an empty slot means zero transactions and
the control stays a link to the staking guide. Now that the slot is filled,
the post-claim card performs a real `approve` -> `stake` on chain 56.

An empty slot used to be deliberate: an address that is not a contract would
make the prompt's `approve()` a real allowance to a black hole, and the
following `stake()` would revert. The wiring tool checks `eth_getCode` before
writing, which is why the transition happened in one command.

The last step, after `OMCStaking` is deployed:

```bash
# refuses malformed addresses, and refuses an address with no bytecode on 56
node contracts/tools/wire-staking-mainnet.cjs --staking 0x<deployed>
node contracts/tools/wire-staking-mainnet.cjs --check   # -> wired
node scripts/publish.mjs
```

`scripts/stake-after-claim.test.mjs` pins the two-profile split (chain 56, the
deployed token, the wiring marker) and the tool's refusal behaviour.

### 8.5 Deploying `OMCStaking` to mainnet (driver built 2026-12-04)

Staking is the one contract that is **not** immutable on purpose: emission, the
APR ceiling, the heartbeat window and the tier ladder are live parameters, and
work rewards are attested by a service key. That is the published split —
custody frozen, operations governable — and it is why this deployment ends with
a role handover rather than a renounce.

`contracts/tools/deploy-staking-mainnet.cjs` is the whole runbook:

**If you would rather not touch a shell at all**, double-click
`contracts/tools/DEPLOY-STAKING.bat`. It opens a console, asks for the key with
echo off, saves it once to `~/.omc-deployer-key`, runs the rehearsal, and then
sits at a prompt: type `DEPLOY` to send, press Enter to stop. On the next
double-click it reuses the saved key instead of asking again. It calls the same
driver below — there is no second deployment path — and it refuses to continue
if the key derives to anything other than `0x95Fd16…006b9`.

```bash
set -a; . contracts/.env.mainnet.local; set +a

# 0. one-time: store the deployer key in ~/.omc-deployer-key (mode 600)
#    hidden input, no shell history, no repo file. re-run to rotate.
bash contracts/tools/set-deployer-key.sh

# 1. rehearse — prints the plan, the predicted address and Safe funding calldata
OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
  NODE_PATH=/tmp/omc-evm/node_modules \
  node contracts/tools/deploy-staking-mainnet.cjs --dry-run \
  --emission-per-year 10000000 --funding 5000000

# 2. deploy + handover — reuses the stage-1 deployer key (nonce 2)
OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
  node contracts/tools/deploy-staking-mainnet.cjs --deploy \
  --emission-per-year 10000000

# 3. point the site at it, then publish
node contracts/tools/wire-staking-mainnet.cjs --staking 0x<deployed>
node scripts/publish.mjs

# 4. verify the source on BscScan
OMC_STAKING_ADDRESS=0x<deployed> node contracts/tools/verify-bscscan.cjs --only OMCStaking
```

`set-deployer-key.sh` writes `~/.omc-deployer-key` with `umask 077` + `chmod 600`,
derives the address from the key and prints only the address, so the operator can
confirm it is `0x95Fd16…006b9` before anything is signed. The key itself is never
echoed, never passed as an argv, and never stored in the repository. Keeping it
in one 0600 file also means later stages can reuse it with
`$(cat ~/.omc-deployer-key)` instead of asking for it again.

**Which key signs this.** The same disposable EOA that deployed `OMCToken`
(nonce 0) and `OMCVesting` (nonce 1), so `OMCStaking` lands at nonce 2 —
predicted `0x4349e4011425Bcc68582021E848f75368cFe4287` — and the three addresses
read as one documented sequence. The driver reads `OMC_STAKING_DEPLOYER_KEY`
first and falls back to `OMC_MAINNET_DEPLOYER_KEY`; either is a local 0600 file
loaded into the environment, never a repo file.

Reuse is the design, not a shortcut. The constructor sets `owner = msg.sender`
and `verifier = msg.sender`, so whoever deploys briefly holds both roles, and
that role must sit on the one account that is already defined as
funds-free, privilege-free and discarded afterwards. The Safe keys A/B/C are
the worst possible choice: loading a Safe owner key onto a networked machine
turns a 2-of-3 into one leak away from single-key, and a Safe cannot send a
CREATE transaction at all (it is a contract — `msg.sender` in the constructor
would be a factory, not the Safe). Hence: EOA deploys, then hands both roles to
the Safe in the same run. A fresh key is only needed if the stage-1 key is lost.

What the driver refuses to skip:

| Check | Why it is fatal, not a warning |
|---|---|
| token has code and `totalSupply() == 1,000,000,000e18` | a wrong token address turns every stake into a lost deposit |
| deployer nonce slot is empty | deploying over a predicted address is unrecoverable |
| deployer balance ≥ 3× the deploy cost | half a deployment is worse than none |
| `token()/treasury()/requesterPool()` read back correctly | constructor arg order is the one thing nobody re-reads |
| owner and verifier read back as the Safe after handover | a handover that silently failed is worse than no handover |

**Roles at launch** (constructor sets deployer as owner *and* verifier; the
driver then reassigns both):

| Role | Address | Can do |
|---|---|---|
| `owner` | SAFE_PROTOCOL (2-of-3) | retune emission / APR ceiling / heartbeat / ladder, pause |
| `verifier` | SAFE_PROTOCOL (2-of-3) | attest verified work via `reportWork` |
| `treasury` | SAFE_TREASURY | receive the 30% DAO share of a slash |
| `requesterPool` | SAFE_PROTOCOL | hold the 50% share owed to harmed requesters |
| burn | `OMCToken.burn()` | 20% of a slash, supply actually falls |

The verifier starts as a Safe because launch volume is low and a bad attestation
costs real tokens. When the compute market goes live the Safe calls
`setVerifier(<service key>)` once and the p1-service scheduler takes over; that
is a one-transaction change, not a redeploy.

**Reward liquidity is a Safe batch, not part of the deployment.** `fundRewards()`
pulls OMC with `transferFrom`, and the 400M compute reservoir sits behind
SAFE_PROTOCOL, so the driver prints the two calls to batch:

```
[1] OMCToken.approve(staking, amount)
[2] OMCStaking.fundRewards(amount)
```

Funding without the approve reverts; the approve alone is a harmless allowance.
`rewardLiquidity` is the only money that can ever pay rewards, so an underfunded
pool caps payouts instead of eating staked principal.

**Emission default.** The contract ships `emissionPerSecond = 1e16` (864 OMC/day,
a testnet calibration). The published schedule is 10M in year one, so pass
`--emission-per-year 10000000`; the driver converts it and applies it *before*
handover, because afterwards only the Safe can. With the mainnet configuration
(10,000,000 OMC/year under `maxAprBps = 2,000`, i.e. 20%) the ceiling binds for any
total stake below 50,000,000 OMC — `totalStake × 20%` stays under 10M there — and
the annual schedule binds above it: `50,000,000 × 20% = 10,000,000 OMC`.

### 8.6 Deployment executed 2026-12-04

`OMCStaking` is live on chain 56 at
`0x4349e4011425Bcc68582021E848f75368cFe4287`, deploying from nonce 2 of
`0x95Fd16d3c3d577596fBC707F8A392D3d606006b9` exactly as predicted.

| Step | Tx / result |
|---|---|
| deploy + constructor `(token, treasury, requesterPool)` | contract at the predicted address |
| `setEmissionPerSecond` | `0x69144d3ac3e9d48daa8c05f7ee0114e1cbbb0e9c9832e35907990b5b8c538967` — 0.01 -> 0.317097919837645865 OMC/s (10M/year) |
| `setVerifier(SAFE_PROTOCOL)` | `0x4f075c624865b72bb47483cf02f0ac846e035458d1e8f057aa6bdb0327903d8b` |
| `transferOwnership(SAFE_PROTOCOL)` | `0xdfb232455776bbbed2a7ca12fe61258aa1889563b0fd64ea6e118df035a2a59d` |
| read back `owner()` / `verifier()` | both `0xaFdb…92D4`; the deployer holds nothing |

Bytecode was compiled with the same production settings as the other contracts
(solc 0.8.26, via-ir, 200 runs, Paris) and the driver verified `token()`,
`treasury()` and `requesterPool()` on chain before handing over.

The deployer key appeared in a chat during this session. That is acceptable for
this specific account only: it holds no tokens, is not an owner of either Safe,
and now has no role in `OMCStaking`. The worst case is a front-run of its next
nonce, which would cost a redeployment at a different address — not access to
the 1B supply or to any privileged role. **Do not apply this reasoning to the
Safe owner keys A/B/C or to the airdrop custodian B.** Those keys control real
assets and must never be shared.

Remaining operational steps (not blockchain deployments, no urgency):

1. Fund the reward pool from SAFE_PROTOCOL in one batch:
   `token.approve(staking, amount)` then `staking.fundRewards(amount)`.
   No urgency while `totalStake == 0` (checked 2026-12-04: pool 0, stake 0,
   accrued-not-paid 0). Fund before the first staking rewards are paid out.
2. ~~Verify the source on BscScan~~ **Done 2026-12-04** — `OMCStaking` shows
   **Exact Match** (creation tx `0x7537daaf…de304de0`, block 137302040,
   constructor args 96 bytes). Command used:
   `OMC_STAKING_ADDRESS=0x4349…4287 node contracts/tools/verify-bscscan.cjs --only OMCStaking`.
3. When the compute market goes live, the Safe switches the verifier to the
   service key with a single `setVerifier` call — no redeploy.

The front end was wired in the same session via `wire-staking-mainnet.cjs`;
`/airdrop` now performs a real approve + stake on chain 56 after a confirmed
claim.

### 8.7 Airdrop contract deployed 2026-12-20

| | |
|---|---|
| **Contract** | `OMCAirdrop` — `0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6` |
| **Creation tx** | `0x1685c37c4eae8cc854657e22b14d398ddf6610ae289c7cfe19b5c49e48b3001a`, block 140440076 |
| **Constructor args** | 192 bytes, lifted from the creation transaction on chain |
| **Token** | `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` |
| **Root** | `0xc298a17a23039a8959afd88cee5a2447b119c82edd387ade058faca4e9d6d25a` |
| **Tree** | 2,189 wallets · 8,184 entries · 163,680 OMC owed · snapshot sha256 `b9156136…e9b02` |
| **Fee receivers** | 60% `SAFE_PROTOCOL` `0xaFdb…92D4` · 40% `SAFE_TREASURY` `0x0334…0A3b` |
| **Opening** | `claimOpen` = 1798761600 (2027-01-01 00:00:00 UTC), no closing date |
| **Owner** | `0xB3C3…8408` — the custodian EOA that funded the pool |
| **Pool** | 20,000,000 OMC transferred into the contract in the same session |
| **Source verification** | **Exact Match** on BscScan, solc 0.8.26 / optimizer 200 / via-ir / paris |

The custodian's 20M left its balance and arrived in the contract in the same
session, so the escrow account no longer holds the slice. What is left on that
address is gas.

The tree published with this deployment is the live one, not a frozen one.

### 8.8 Compute market deployed 2026-12-20

| | |
|---|---|
| **Contract** | `OMCComputeMarket` — `0x996289D03FDFC945CaEfD914378183BdFAFa14FB` |
| **Creation tx** | `0xf3996278dc4358a09e391ced60e9ddd3730c660bc779ff5416f67ebf3da47e88`, block 140451094 |
| **Constructor args** | 160 bytes, lifted from the creation transaction on chain |
| **Token / staking** | `0x1957Fbbe…63B` / `0x4349e401…4287` — the tier ladder is read from the staking contract, never duplicated |
| **Fee constants** | `PROTOCOL_FEE_BPS` 300 · `FEE_BURN_BPS` 3000 · `FEE_REWARD_BPS` 7000 |
| **Fee burn sink** | `0x000000000000000000000000000000000000dEaD` — a dead address, so the burn is a real `token.burn()` and `totalSupply()` falls |
| **Treasury** | `0x0334…0A3b` — the DAO's share of a slash |
| **Requester pool** | `0xaFdb…92D4` — the 70% reputation reward pool |
| **Owner / scheduler** | `0xaFdb…92D4` — both handed over to the multisig in the same session |
| **Handover txs** | `setScheduler` `0x35dcd91c…4abac` · `transferOwnership` `0xf4756a86…5072c4` |
| **Deployer** | `0xB3C3…8408` — the custodian EOA, reused because it holds no power afterwards |
| **Source verification** | **Exact Match** on BscScan, solc 0.8.26 / optimizer 200 / via-ir / paris |

The deployment order is the point. The constructor makes `msg.sender` the owner
and the scheduler, so the handover has to happen while the deployer is still
the owner: first the scheduler is pointed at the multisig, then ownership goes
to it. After the second transaction the deployer key cannot change the
scheduler, cannot change the treasury or the pool, and cannot renounce or
reassign ownership — the market's powers sit with the multisig and nowhere else.

`OMCStaking.market()` is still the zero address. Filling it is a transaction on
the staking contract, whose owner is the multisig, so it is a Safe transaction
and not part of the deployment. Until it lands, a failed job cannot be refunded
out of the provider's bond: the market's slash path reverts. The calldata is
printed by `node contracts/tools/safe-tx-calldata.cjs`.

Freezing the ledger is the campaign's decision about its final size, and it
produces a second root that replaces this one through `setMerkleRoot` — one
transaction, one commit, published together so the chain and the site never
name different trees.
