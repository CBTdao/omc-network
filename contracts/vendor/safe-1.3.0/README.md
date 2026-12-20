# Vendored Safe 1.3.0 sources

These files are copied verbatim from
[safe-global/safe-smart-account](https://github.com/safe-global/safe-smart-account)
(tag **`v1.3.0`**, commit `186a21a74b327f17fc41217a927dea7064f74604`), the
version this Safe runs on BNB Smart Chain.

| File | Upstream path |
|---|---|
| `GnosisSafe.sol` | `contracts/GnosisSafe.sol` |
| `base/*.sol` | `contracts/base/*.sol` |
| `common/*.sol` | `contracts/common/*.sol` |
| `external/*.sol` | `contracts/external/*.sol` |
| `interfaces/ISignatureValidator.sol` | `contracts/interfaces/ISignatureValidator.sol` |
| `libraries/MultiSendCallOnly.sol` | `contracts/libraries/MultiSendCallOnly.sol` |
| `proxies/GnosisSafeProxy.sol` | `contracts/proxies/GnosisSafeProxy.sol` |

## Why they are vendored

The local rehearsal (`contracts/tools/prove-safe-batch-local.cjs`) deploys the
real Safe singleton and runs the real batch through `Safe.execTransaction`.
A build that reaches the network is a build that breaks on the day it matters,
so the sources are pinned in the repository rather than fetched.

Only the files `GnosisSafe.sol` imports are included. The rest of the upstream
repository holds handler contracts and interfaces written against other
compiler versions (`0.5.x` pragmas, conflicting data locations), and none of
it is needed to run the singleton.

## Licence

**LGPL-3.0-only.** Upstream's LICENSE file is the GNU Lesser General Public
License v3 in full — see
<https://github.com/safe-global/safe-smart-account/blob/v1.3.0/LICENSE>.

Every file keeps its original `// SPDX-License-Identifier: LGPL-3.0-only`
header. These are unmodified upstream copies, redistributed under the same
terms as the originals.

The upstream repository was moved to `safe-global/safe-smart-account` (formerly
`safe-fndn`); the tag and the files are the same either way.
