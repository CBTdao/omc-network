# -*- coding: utf-8 -*-
"""The footer row that depends on what is actually deployed.

Why this file exists
--------------------
The airdrop contract's address is published in exactly one place: the
machine-readable feed, `website/airdrop.json`. The page footers, the browser
client and the feed all have to name the same contract, and the footers are
*generated* — the news pages are rebuilt from a template on every publish, and
the footer block is injected into the other pages by a script. If the
generator carried the address itself, a rebuild would be a chance to publish a
stale one, and the page would contradict the feed in public.

So the generators read the address from the feed, at build time, and render
the row in the same shape as the token and vesting rows above it. Before the
deployment the feed carries `null` and the row says the campaign is coming;
after it, the row links to the contract like its neighbours do.

No `data-i18n` on the deployed form, on purpose: `i18n.js` writes dictionary
values with `el.innerHTML`, so an attribute here would overwrite the address
with whatever the dictionary says. The dictionary key that used to carry the
placeholder retires with it.
"""

import json
import os

WEB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
REPO = os.path.dirname(WEB)
FEED = os.path.join(WEB, "airdrop.json")
PARAMS = os.path.join(REPO, "contracts", "params.json")

_ADDR_LEN = 42  # "0x" + 40 hex characters


def market_address():
    """The mainnet compute-market contract's address, or None before it exists.

    Read from the parameter file rather than from a copy of its own: the
    parameter file is the source of truth the contracts are deployed from, and
    a second copy of an address is a second thing that can go stale.
    """
    try:
        with open(PARAMS, "r", encoding="utf-8") as fh:
            params = json.load(fh)
    except (OSError, ValueError):
        return None
    addr = (((params.get("fees") or {}).get("onChain") or {}).get("mainnet") or {}).get("contract")
    if isinstance(addr, str) and addr.startswith("0x") and len(addr) == _ADDR_LEN:
        return addr
    return None


def market_row(lang):
    """The footer row for the compute market, in the page's language.

    Same shape as the airdrop row: a plain link, no data-i18n, so nothing
    overwrites the address at runtime.
    """
    addr = market_address()
    if not addr:
        return ""
    return (
        '<a class="fc-v" href="https://bscscan.com/address/%s" '
        'target="_blank" rel="noopener"><code>%s</code></a>' % (addr, addr)
    )


def airdrop_address():
    """The deployed claim contract's address, or None before the deployment."""
    try:
        with open(FEED, "r", encoding="utf-8") as fh:
            feed = json.load(fh)
    except (OSError, ValueError):
        return None
    addr = (feed.get("airdrop") or {}).get("claimContract")
    if isinstance(addr, str) and addr.startswith("0x") and len(addr) == _ADDR_LEN:
        return addr
    return None


def airdrop_row(lang):
    """The footer row for the airdrop contract, in the page's language.

    The deployed form is the same plain link the token and vesting rows use —
    no data-i18n, so nothing overwrites it at runtime. The pre-deployment form
    carries the placeholder sentence and the dictionary key, which the two
    dictionaries must keep until the contract exists.
    """
    addr = airdrop_address()
    if addr:
        return (
            '<a class="fc-v" href="https://bscscan.com/address/%s" '
            'target="_blank" rel="noopener"><code>%s</code></a>' % (addr, addr)
        )
    sentence = "2026-12-31 上线" if lang == "zh" else "goes live 31 Dec 2026"
    return '<span class="fc-v fc-plain" data-i18n="footer.chain_airdropv">%s</span>' % sentence


def registration_address():
    """The deployed allocation-registration contract, or None before it exists."""
    try:
        with open(FEED, "r", encoding="utf-8") as fh:
            feed = json.load(fh)
    except (OSError, ValueError):
        return None
    addr = (feed.get("allocation") or {}).get("contract")
    if isinstance(addr, str) and addr.startswith("0x") and len(addr) == _ADDR_LEN:
        return addr
    return None


def registration_row(lang):
    """The footer row for the allocation-registration contract."""
    addr = registration_address()
    if not addr:
        return ""
    return (
        '<a class="fc-v" href="https://bscscan.com/address/%s" '
        'target="_blank" rel="noopener"><code>%s</code></a>' % (addr, addr)
    )
