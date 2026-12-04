#!/usr/bin/env bash
# One-shot local verification of the three mainnet contracts.
#
# Prerequisites (installed once, outside the repo):
#   - Python 3.13 + solc-select 0.8.26  (solc --version must show 0.8.26)
#   - A scratch Node prefix with ganache@7, ethers@6, merkletreejs@0.3
#     exported as NODE_PATH (see README / docs/mainnet-deployment.md)
#
# This script compiles with the exact production settings and executes the
# bytecode on an in-memory EVM. It does NOT push anything to a chain.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

SOLC="${SOLC:-/c/Users/workbuddy-b/.workbuddy/binaries/python/versions/3.13.12/Scripts/solc.exe}"
BUILD="$ROOT/contracts/.mainnet-build"
NODE_PATH_ENV="${NODE_PATH:-/tmp/omc-evm/node_modules}"

echo "=== 1/3 compile (solc 0.8.26 / via-ir / optimizer 200 / paris) ==="
rm -rf "$BUILD" && mkdir -p "$BUILD"
"$SOLC" --optimize --optimize-runs 200 --via-ir --abi --bin --evm-version paris \
  -o "$BUILD" \
  contracts/OMCToken.sol contracts/OMCVesting.sol contracts/OMCAirdrop.sol \
  contracts/OMCStaking.sol

echo "=== 2/4 EVM integration tests ==="
NODE_PATH="$NODE_PATH_ENV" node contracts/tools/test-mainnet-evm.mjs "$BUILD"

echo "=== 3/4 Merkle cross-check ==="
NODE_PATH="$NODE_PATH_ENV" node contracts/tools/verify-merkle.mjs "$BUILD"

echo "=== 4/4 end-to-end deployment simulation (same path as deploy-mainnet.cjs) ==="
NODE_PATH="$NODE_PATH_ENV" node contracts/tools/simulate-deploy.mjs "$BUILD"

echo "ALL GREEN"
