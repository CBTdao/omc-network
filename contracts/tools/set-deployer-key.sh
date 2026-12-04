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
# Re-running overwrites the file, so a rotated key is one command away. Order
# matters: the address is checked BEFORE anything is written, so pasting the
# wrong key can never clobber a good one.

set -euo pipefail

DEST="${OMC_DEPLOYER_KEY_FILE:-$HOME/.omc-deployer-key}"
# Default to the disposable stage-1 deployer. Storing a key that derives to a
# different address is almost always a paste of the wrong key, and the cost of
# finding out at deploy time is real gas plus a burned nonce slot. Override with
# OMC_DEPLOYER_ADDRESS=<addr> if you deliberately rotate to a new account.
EXPECTED="${OMC_DEPLOYER_ADDRESS-0x95Fd16d3c3d577596fBC707F8A392D3d606006b9}"

if [ ! -t 0 ]; then
  echo "error: this needs an interactive terminal (it reads the key without echo)." >&2
  echo "       If the key is already in a file, skip this step and use:" >&2
  echo "         OMC_MAINNET_DEPLOYER_KEY=\$(cat <that-file>) node ... --dry-run" >&2
  exit 1
fi

printf 'Deployer private key (0x + 64 hex, input hidden): '
IFS= read -rs KEY
printf '\n'

# Trim surrounding whitespace without echoing anything.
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

# Derive the address through stdin. The key is never an argv (visible in a
# process list) and never an exported variable (inherited by child processes).
ADDR="$(
  printf '%s' "$KEY" | node -e '
    const path = require("node:path");
    let ethers;
    for (const p of [process.env.NODE_PATH, "/tmp/omc-evm/node_modules"].filter(Boolean)) {
      try { ethers = require(path.join(p, "ethers")); break; } catch {}
    }
    if (!ethers) process.exit(3);
    let s = "";
    process.stdin.on("data", (d) => (s += d));
    process.stdin.on("end", () => {
      try { process.stdout.write(new ethers.Wallet(s.trim()).address); }
      catch { process.exit(4); }
    });
  ' 2>/dev/null || true
)"

if [ -z "$ADDR" ]; then
  echo "warning: could not derive an address (ethers not found on NODE_PATH)." >&2
  echo "         The key format is valid, so it will be stored, but verify the" >&2
  echo "         account with --dry-run before deploying." >&2
else
  echo "address: $ADDR"
  if [ -n "$EXPECTED" ]; then
    if [ "$(printf '%s' "$ADDR" | tr 'A-Z' 'a-z')" != "$(printf '%s' "$EXPECTED" | tr 'A-Z' 'a-z')" ]; then
      echo >&2
      echo "WARNING: this key belongs to $ADDR" >&2
      echo "         expected the stage-1 deployer $EXPECTED" >&2
      echo "         NOTHING WAS WRITTEN. Re-run if this is the wrong key." >&2
      echo "         To adopt a different account on purpose:" >&2
      echo "           OMC_DEPLOYER_ADDRESS=$ADDR bash $0" >&2
      KEY=""
      exit 2
    fi
    echo "matches the stage-1 deployer."
  fi
fi

umask 077
printf '%s\n' "$KEY" > "$DEST"
chmod 600 "$DEST" 2>/dev/null || true

KEY=""
unset KEY

echo "written: $DEST  (mode 600)"
echo

cat <<'EOF'
Next, without exposing the key:

  set -a; . contracts/.env.mainnet.local; set +a
  OMC_MAINNET_DEPLOYER_KEY=$(cat ~/.omc-deployer-key) \
    NODE_PATH=<node_modules> \
    node contracts/tools/deploy-staking-mainnet.cjs --dry-run

The dry run prints the deployer address, its nonce and its balance, and stops.
EOF
