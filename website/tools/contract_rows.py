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

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
FEED = os.path.join(WEB, "airdrop.json")

_ADDR_LEN = 42  # "0x" + 40 hex characters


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
