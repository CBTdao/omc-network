# Security

**Deployment status.** On BNB Smart Chain mainnet (chainId 56) the token
(`OMCToken`), the vesting vault (`OMCVesting`) and the staking contract
(`OMCStaking`) are live and verified — deployed 2026-12-01 and 2026-12-04. The
compute market (`OMCComputeMarket`) runs on testnet (chainId 97); its mainnet
deployment and TGE are scheduled for **1 January 2027**, with the community
airdrop contract (`OMCAirdrop`) deploying on 2026-12-31 once the claim ledger is
frozen. Nothing here promises or implies a return.

## Security review and independent audit

The team runs its own static analysis, property-based tests and a line-by-line manual
review, and publishes the full results below. An independent audit of the contracts and
the node client is scheduled for the first quarter after mainnet, with the report
published in this repository on completion. A vulnerability bounty opens at mainnet so
reports keep arriving after launch. The limits of automated tooling are worth stating
plainly:

> Free automated tooling is weak by measurement. A 2024 study of 127 incidents
> (~$2.3 B of losses) found that five mainstream automated analysers together would
> have flagged about **8%**. A 2023 study of 516 exploitable vulnerabilities found
> that **more than 80%** were outside what those tools can see.

The material below is a self-review, not an independent audit. The audit report will be
linked here as soon as it is published.

## What is published

| Document | Contents |
|---|---|
| [`docs/security-review.md`](docs/security-review.md) | Full self-review of the testnet contracts: scope, method, tool versions, every finding, residual risk, reproduction commands |
| [`docs/mainnet-security-review.md`](docs/mainnet-security-review.md) | Self-review of the mainnet token / vesting / airdrop contracts: EVM test results, Merkle cross-check, design decisions and residual risk |
| [`docs/mainnet-deployment.md`](docs/mainnet-deployment.md) | Deployment runbook: verified constants, nonce-precomputed order, post-deploy checks and address publication |
| [`docs/threat-model.md`](docs/threat-model.md) | Threat model, asset flows and privilege matrix — the map for external reviewers |
| [`contracts/security/`](contracts/security/) | The harnesses and the raw triaged tool output |

Summary of the 2026-10-11 self-review of `OMCTestToken.sol`, `OMCStaking.sol` and
`OMCComputeMarket.sol`:

| Tool | Result |
|---|---|
| solhint 6.2.5 | 0 errors, 502 warnings — all style / gas / natspec |
| Slither 0.11.6 (102 detectors) | **0 Critical, 0 High**, 26 Medium, 46 Low (72 findings before the fixes, 69 after) |
| Property-based tests, `anvil` + `web3.py` | 5 properties, 2,762 assertions over randomised inputs — pass |
| Manual review | all 1,573 lines |

**Three defects were found and fixed. All three are live on testnet now — the
addresses in §Deployments run the fixed bytecode, verified against the chain.**

The High-severity one:

> `OMCComputeMarket.fail()` applied the published 50/30/20 slashing split twice — once
> in `OMCStaking.slashFor()`, then again out of the market's own balance. It was short
> by exactly half of every slash, so **`fail()` reverted for every non-zero penalty**:
> the failure/refund path, the mechanism that makes a requester whole out of a
> provider's bond, could not execute at all.

And two lower-severity ones, both about a promise the code did not keep:

> The "burn" halves of the slashing split and the protocol fee were paid with
> `transfer(0x…dEaD, amount)` rather than a real burn, so `totalSupply()` never fell —
> the published rule that those burns reduce supply was not enforced by the code.
>
> The whitepaper described a market buy-back ("buy back OMC on the market and burn
> it") that no contract has ever performed. Jobs are escrowed and settled in OMC, so
> the fee is already denominated in the token; the sentence has been corrected rather
> than implemented, because there is nothing to implement.

[`contracts/security/bytecode-report.json`](contracts/security/bytecode-report.json)
records the hashes proving the deployed code is the reviewed build, and
[`docs/security-review.md`](docs/security-review.md) §4 carries the full findings list
and the two defects this second pass *also* turned up off-chain.

## Mainnet deployments (live)

BNB Smart Chain mainnet, chainId 56. `OMCToken` and `OMCVesting` were deployed
2026-12-01 and have **no owner, no admin role and no upgrade path**; there is no
key that can change them, which also means there is no key to steal that could
change them. `OMCStaking` was deployed 2026-12-04 and has an owner (the protocol
multisig listed below) for tuning emission, the APR ceiling, the heartbeat window
and the tier ladder, plus pause; it holds no user funds beyond staked OMC.

| Contract | Address | Supply / holdings |
|---|---|---|
| `OMCToken` | `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` | 1,000,000,000 fixed; no `mint`; `burn()` reduces `totalSupply` |
| `OMCVesting` | `0x4CC009E8211D9670263dC9dc0c7671D6265EC788` | 530,000,000, released on five published cliffs; `release()` is permissionless |
| `OMCStaking` | `0x4349e4011425Bcc68582021E848f75368cFe4287` | staking and heartbeat liveness; emission 0.317097919837645865 OMC/s (10,000,000 OMC/year), `maxAprBps` 2,000 (20%), heartbeat 30 min + 10 min grace, ladder 20 / 100 / 500 / 1,000 / 5,000 OMC |

All three sources are published on BscScan as **Exact Match** (Solidity 0.8.26,
optimizer 200, via-ir, EVM Paris), so the deployed bytecode can be rebuilt from
`contracts/` and compared hash for hash. The constructor arguments shown on
BscScan are the ones lifted straight out of each creation transaction, not
retyped. The mainnet staking contract's stored tier ladder is still the
constructor ladder (20 / 100 / 500 / 1,000 / 5,000 OMC); the USD-denominated
targets are published policy that the owner applies with `setTierMinStake`.

`OMCAirdrop` goes live on 2026-12-31, once the claim ledger is frozen and its
Merkle root can be computed. Until then the 20M airdrop slice sits in a custodian
address and no claim contract exists — anyone offering a mainnet airdrop claim
before that date is not us.

Beneficiary and treasury addresses are recorded in
`docs/mainnet-deployment.md` §7–§8, with the reasoning behind each threshold.

## Deployments under review

BNB Smart Chain testnet (chainId 97). Every address in this section is a testnet
deployment and is not a mainnet asset.

| Contract | Address |
|---|---|
| `OMCTestToken` (tOMC) | `0xBEB21E40FB50A0F4ba9287C2058DC7851e450671` |
| `OMCStaking` | `0xa70B8506a1a614Fd83D0C70d73Da1E21fdcf1fB6` |
| `OMCComputeMarket` | `0x7664f1e73c2CBCbaFE636a653C173378C369C40A` |

These are the post-fix deployments. Earlier addresses are kept in
`contracts/deployments/bsc-testnet.json` under the `prev*` keys, so every revision that
was ever live can still be located on chain.

## Trusted roles

Stated plainly rather than buried, because they are the largest remaining risk:

- `owner` — retunes the emission rate, the published APR ceiling, the heartbeat
  window and the tier ladder; can pause staking and market operations.
- `scheduler` — off-chain role; the only address that can assign, settle, fail or
  resolve a job. Compute actually runs off chain; the contract is the escrow and
  verdict state machine around it.
- `verifier` — attests verified work on `OMCStaking`.

On the current testnet deployment those roles sit on **two** addresses, and neither is
a multisig:

- `owner` on both staking and market, plus `scheduler` — the deployer address,
  `0x6126b78a560D7edFC68179f064B26ba820Ee690e`
- `verifier`, `treasury`, `requesterPool`, and the token's `owner` —
  `0xc35711aa6128B8208FA534dbf94d3aF24BA22B4B`

Read directly from the chain rather than from the deployment record, which names a
different address in its `owner` key. Acceptable for a testnet — a single key that
can retune emission and reassign the scheduler would be the largest remaining risk
in this system, larger than anything the automated tooling can see. On mainnet
`OMCStaking`'s owner, verifier and requesterPool are the protocol multisig
`0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4` (safe threshold 2), its treasury is
`0x033491551A29929Ece160a8156C6D89FF5E90A3b`, and its `market` is unset (zero
address) until the compute market deploys.

## Mainnet access control (multisig + timelock)

Of the contracts live on BSC mainnet, `OMCToken` and `OMCVesting` (since
2026-12-01) carry **no configurable role**: there is no owner on either.
`OMCStaking` (since 2026-12-04) has an owner for tuning emission, the APR
ceiling, heartbeat window and tier ladder, plus pause; ownership, verifier and
requesterPool already sit on the protocol multisig, and the airdrop owner (once
`OMCAirdrop` deploys) can only rotate the claim ledger, transfer ownership or
renounce. This section therefore applies in full to `OMCComputeMarket` when it
is deployed to mainnet, and the timelock/cold-key parts to `OMCStaking`.

The testnet deployment of those two uses single-signature keys. That is
acceptable for a testnet but is the largest remaining risk (see
`docs/security-review.md` §6) and **must change before they go to mainnet**:

- **Multisig.** `owner`, `verifier`, `market`, `treasury` and `requesterPool` are
  plain `address` fields. `transferOwnership` already accepts any non-zero
  address, so pointing them at a Gnosis Safe multisig needs **no contract
  change** — only a deployment decision. The deployed Safes run three keys held
  separately; the threshold on each is a deliberate custody choice, recorded in
  `docs/mainnet-deployment.md` §7.
- **Timelock.** Sensitive operations (emission tuning, treasury changes, market
  registration) are wrapped behind a timelock so the community has a delay window
  to observe and react.
- **Emergency pause.** `OMCStaking` and `OMCComputeMarket` already expose a
  `paused` flag; confirm it is held by the multisig and reachable quickly.
- **Cold-key custody.** Signer keys stay offline; no key ever enters application
  code or this repository.

See [`docs/post-quantum-roadmap.md`](docs/post-quantum-roadmap.md) §3 for the
theft-resistance track and
[`docs/mainnet-access-control.md`](docs/mainnet-access-control.md) for the concrete
multisig + timelock spec.

## Post-quantum readiness

OMC runs on an EVM-compatible chain (BNB Chain), so a user's token custody rests
on the EVM's ECDSA / secp256k1 signatures. OMC **cannot** change the signing
algorithm of a user's account, and the token is **not** quantum-resistant today.
What OMC controls is real and is planned:

- Off-chain signing the project fully owns (e.g. `ai-tools-service` job
  authentication) can move to **Dilithium / SPHINCS+** now, independent of the
  chain.
- The contract upgrade path (proxy / account abstraction) is designed so a future
  base-layer post-quantum upgrade can be followed without stranding users.
- User address hygiene (no address reuse, hardware wallets) is documented — it
  reduces exposure for both theft and *harvest-now-decrypt-later*.

This is a tracking-and-preparation effort, **not** a claim of current quantum
resistance. Full plan: [`docs/post-quantum-roadmap.md`](docs/post-quantum-roadmap.md).

## Reproducing the review

```bash
cd contracts/security

# property-based tests against the current build (no compiler required)
python fuzz_props.py

# reproduces the defects that were found, against the revisions that had them
python fuzz_props.py --artifacts pre-fix-snapshot --only p3   # F-1: fail() reverts
python fuzz_props.py --artifacts pre-f5-snapshot  --only p5   # F-12: the burn does not burn

# compares the chain against the reviewed build and every historical snapshot
python verify_live_bytecode.py
```

Static analysis and the primary Foundry suite are documented in
[`docs/security-review.md` §7](docs/security-review.md#7-how-to-reproduce).

## Reporting a vulnerability

Please open a GitHub issue on this repository. Please do not disclose an
unpatched issue publicly before it has been addressed.
