#!/usr/bin/env bash
# Store the mainnet deployer key in one local file, once, without it ever
# touching the shell history, the screen, or any file in the repo.
#
# The key is the disposable EOA that deployed OMCToken (nonce 0) and
# OMCVesting (nonce 1). It is reused for OMCStaking at nonce 2, and it is the
# only account in this project that is meant to hold no funds and no power
# after a deployment finishes.
#
# Usage:
#   bash contracts/tools/set-deployer-key.sh
#
# Re-running overwrites the file, so a rotated key is one command away.

set -euo pipefail

DEST="${OMC_DEPLOYER_KEY_FILE:-$HOME/.omc-deployer-key}"
EXPECTED="${OMC_DEPLOYER_ADDRESS:-}"

if [ ! -t 0 ]; then
  echo "error: this needs an interactive terminal (it reads the key without echo)." >&2
  echo "       If you already have the key in a file, skip this and use:" >&2
  echo "         OMC_MAINNET_DEPLOYER_KEY=\$(cat <that-file>) node ..." >&2
  exit 1
fi

printf 'Deployer private key (0x + 64 hex, input hidden): '
IFS= read -rs KEY
printf '\n'

# Trim surrounding whitespace/newlines without echoing anything.
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"

if [ -z "$KEY" ]; then
  echo "error: empty input, nothing written." >&2
  exit 1
fi

case "$KEY" in
  0x*|0X*) ;;
  *) echo "error: expected the key to start with 0x, nothing written." >&2; exit 1 ;;
esac

if ! printf '%s' "$KEY" | grep -Eq '^0[xX][0-9a-fA-F]{64}$'; then
  echo "error: expected exactly 0x followed by 64 hex characters, nothing written." >&2
  exit 1
fi

umask 077
printf '%s\n' "$KEY" > "$DEST"
chmod 600 "$DEST" 2>/dev/null || true

KEY=""
unset KEY

echo "written: $DEST  (mode 600)"
echo

# Derive the address so the operator can confirm it is the expected account.
# The key is passed through the environment, never as an argv, so it does not
# show up in a process list.
ADDR="$(
  OMC_KEY_FOR_CHECK="$DEST" node -e '
    const fs = require("node:fs");
    let ethers;
    for (const p of [process.env.NODE_PATH, "/tmp/omc-evm/node_modules"].filter(Boolean)) {
      try { ethers = require(require("node:path").join(p, "ethers")); break; } catch {}
    }
    if (!ethers) { process.exit(3); }
    const k = fs.readFileSync(process.env.OMC_KEY_FOR_CHECK, "utf8").trim();
    const w = new ethers.Wallet(k);
    process.stdout.write(w.address);
  ' 2>/dev/null || true
)"

if [ -n "$ADDR" ]; then
  echo "address: $ADDR"
  if [ -n "$EXPECTED" ]; then
    if [ "$(printf '%s' "$ADDR" | tr 'A-Z' 'a-z')" = "$(printf '%s' "$EXPECTED" | tr 'A-Z' 'a-z')" ]; then
      echo "matches the expected deployer."
    else
      echo "WARNING: does not match the expected deployer ($EXPECTED)." >&2
      echo "         Do not deploy until this is explained." >&2
      exit 2
    fi
  fi
else
  echo "address: (skipped — ethers not found; verify with --dry-run instead)"
fi

cat <<'EOF'

Next, without exposing the key:

  OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
    NODE_PATH=<node_modules> \
    node contracts/tools/deploy-staking-mainnet.cjs --dry-run

The dry run prints the deployer address, its nonce and its balance, and stops.
EOF
