# Security review — OMC mainnet contracts

**Scope:** `OMCToken.sol`, `OMCVesting.sol`, `OMCAirdrop.sol` (three new,
self-contained contracts; ~470 lines total). None is deployed yet.
**Date:** 2026-12-01.
**Reviewer:** the OMC team (self-review), using free tooling only.
**Status:** written, compiled and executed on an in-memory EVM; Slither CI gate
extended to cover all three.

> **Update 2027-01-02:** these contracts, together with the staking, compute
> market, instant-claim and referral contracts, are now live on BNB Smart Chain
> mainnet (chainId 56). This page preserves the pre-deployment self-review
> record; current deployment status, addresses and the bug bounty are on
> [SECURITY.md](../SECURITY.md) and the
> [Security & Bug Bounty page](https://omc.network/security). The claim ledger
> was frozen and its Merkle root deployed on 2026-12-31.

---

## 0. This is not an audit — read this first

Same honest boundary as [`security-review.md`](security-review.md): this is a
self-review with free tools, **not** a third-party audit. Automated analysis
misses the large majority of real-world exploits; passing this document does
not mean the contracts are safe to hold value. The independent audit is
scheduled for the first quarter after mainnet, with its report published when
complete.

---

## 1. What was reviewed and how

| Check | Tool | Result |
|---|---|---|
| Compile | solc 0.8.26, optimizer 200, via-ir, paris | 3/3 contracts compile, bytecode 3.2–3.3 KB each (well under the 24 KB limit) |
| Static analysis | Slither 0.11.6 in CI (`security.yml`), solc framework | gate blocks any new High/Critical; baseline 0 High/Critical |
| Execution | Ganache 7 in-memory EVM + ethers v6 (`tools/test-mainnet-evm.mjs`) | **35 assertions passed** |
| Merkle cross-check | merkletreejs off-chain vs on-chain `_verifyProof` (`tools/verify-merkle.mjs`) | **4/4 wallets claimed with off-chain proofs** |
| Deploy order | nonce pre-computation rehearsed on EVM | 3/3 predicted addresses matched, allocations correct |

Reproduce everything with:
```bash
bash contracts/tools/verify-mainnet.sh
```

---

## 2. Design decisions that reduce attack surface

- **No mint after construction.** `OMCToken` has no mint function; the entire
  1B supply is minted once and the constructor asserts the exact total. This
  removes the single most common token-level failure mode.
- **No owner / pause / blacklist / upgrade path on the token.** There is no key
  to compromise for inflation or freeze. This is deliberate.
- **`burn()` debits `totalSupply()`**, so the protocol's 50% fee burn and
  slashing burn actually shrink supply (a transfer to a dead address would not).
- **Vesting is immutable and ownerless.** All five schedules are fixed in the
  constructor; nobody can accelerate a release. The DAO reserve is locked to
  2037-01-01 on chain.
- **Airdrop fee receivers are immutable.** The 60/40 split goes to two
  addresses fixed at deployment; no setter can redirect the BNB.
- **Claim is bounded three ways:** Merkle proof of the frozen allocation, a
  per-wallet `claimed` counter, and a global `MAX_ENTRIES_TOTAL` pool cap — all
  before the external token transfer (checks-effects-interactions + a reentry
  guard).

---

## 3. Known limits and residual risk

- **Frozen Merkle root is not yet built.** It must be generated from the frozen
  allocation ledger (`airdrop_allocations` with `status='freeze'`) and checked
  against the leaf format before deployment. A wrong root makes claims fail or
  admits ineligible wallets.
- **Economic logic is untested by tools.** No automated analyser can tell
  whether the 0.01 BNB fee / 60-40 split / 3% protocol fee split / emission
  schedule are *economically* sound. That is a design judgement, not a code
  property.
- **Multisig and timelock are deployment concerns, not code.** If the deployer
  hands privileged roles to an EOA instead of the Safe, the on-chain
  access control is only as strong as that one key. See
  `docs/mainnet-access-control.md`.
- **The vesting vault's `release()` anyone-can-call** design is intentional
  (it only pays the fixed beneficiary), but it means release timing depends on
  whoever calls it — never before the encoded cliff, so the schedule holds.
- **Independent audit remains outstanding.** Zero-budget mitigations (this
  review, the Slither gate, the bug bounty after launch) reduce risk but do not
  eliminate it.

---

## 4. Findings

No High or Critical findings in the self-review. The one pre-deployment issue
found during testing — a wrong TGE timestamp (`1767225600` = 2026-01-01) in the
test harness — was caught by cross-checking against `date -u` and corrected to
`1798761600` (2027-01-01) in all four places. This is exactly why the deploy
script derives timestamps from one documented constant set rather than retyping
them.
