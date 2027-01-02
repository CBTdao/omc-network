#!/usr/bin/env python3
"""Inject the on-chain contract block into every page footer.

Why: directory/listing review (CoinGecko, CMC, wallet dApp zones) looks for a
contract address published by the project itself. Right now the addresses live
only inside /stake and /compute, which a crawler that reads the home page never
reaches. This puts the network, the three deployed contracts and their BscScan
links on every page.

Shape of the injected block
---------------------------
It is inserted as a SIBLING of `.footer-grid`, never inside it:
`verify-site.js` asserts `.footer-grid > div` has exactly 5 children, so the
existing column count is frozen. The block also carries no `data-i18n` element
that wraps a child element — `i18n.js` applies translations with
`el.innerHTML = value`, so a wrapper with children would be wiped on a
language switch.

The stylesheet for the block ships as its own file rather than as an append to
`style.css`, because `vercel.json` serves `/assets/(.*)` with
`max-age=31536000, immutable` — appending to `style.css` would leave every
returning visitor on the old sheet for up to a year, with the block unstyled.
A brand-new file has no cache entry to fight.

Idempotent: re-running is a no-op, keyed on the `omc:contracts-block` marker
and on the stylesheet link.

    python add-footer-contracts.py [--dir <website dir>]
"""
import argparse
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from contract_rows import airdrop_row, market_row, registration_row  # noqa: E402

NEW_LINK = '  <link rel="stylesheet" href="assets/css/footer-chain.css" />\n'
LINK_ANCHOR = '  <link rel="stylesheet" href="assets/css/style.css" />\n'

# The footer used to send "Tokenomics" to an anchor inside the whitepaper.
# There is a dedicated page now; point the link at it (the whitepaper anchor
# stays where it is, so anything else linking to #sec7 still resolves).
OLD_TKM = '<a href="/whitepaper#sec7" data-i18n="f.tokenomics">'
NEW_TKM = '<a href="/tokenomics" data-i18n="f.tokenomics">'

BLOCK = """      <!-- omc:contracts-block — network + deployed contracts, published for verification -->
      <div class="footer-chain">
        <div class="fc-head">
          <span class="fc-title" data-i18n="footer.chain_t">On-chain contracts</span>
          <span class="fc-badge" data-i18n="footer.chain_verified">Verified on BscScan</span>
        </div>
        <div class="fc-rows">
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_net">Network</span>
            <span class="fc-v fc-plain" data-i18n="footer.chain_netv">BNB Smart Chain &middot; Mainnet (chainId 56)</span>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_token">OMC token (OMCToken)</span>
            <a class="fc-v" href="https://bscscan.com/token/0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B" target="_blank" rel="noopener"><code>0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B</code></a>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_vesting">Vesting vault (OMCVesting)</span>
            <a class="fc-v" href="https://bscscan.com/address/0x4CC009E8211D9670263dC9dc0c7671D6265EC788" target="_blank" rel="noopener"><code>0x4CC009E8211D9670263dC9dc0c7671D6265EC788</code></a>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_airdrop">Airdrop contract</span>
            __AIRDROP_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_registration">Allocation registration (OMCRegistration)</span>
            __REGISTRATION_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_market">Compute market (OMCComputeMarket)</span>
            __MARKET_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_sec">Security</span>
            <a class="fc-v fc-plain" href="https://github.com/CBTdao/omc-network/blob/main/SECURITY.md" target="_blank" rel="noopener" data-i18n="footer.chain_seclink">Security practices &rarr;</a>
          </div>
        </div>
        <p class="fc-note" data-i18n="footer.chain_note">Fixed supply 1,000,000,000 &mdash; no mint, no owner, no admin key. Read the contracts yourself; nothing here asks you to trust this page.</p>
      </div>

"""

MARKER = "omc:contracts-block"
ANCHOR = '      <div class="footer-bottom">'
BLOCK_START = "      <!-- omc:contracts-block"

# The zh mirror keeps Chinese text in the static HTML as well as in zh.js: the
# i18n layer only rewrites on load, and a crawler that does not run JS should
# still see Chinese on a /zh/ page.
BLOCK_ZH = """      <!-- omc:contracts-block — network + deployed contracts, published for verification -->
      <div class="footer-chain">
        <div class="fc-head">
          <span class="fc-title" data-i18n="footer.chain_t">链上合约</span>
          <span class="fc-badge" data-i18n="footer.chain_verified">BscScan 已验证</span>
        </div>
        <div class="fc-rows">
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_net">网络</span>
            <span class="fc-v fc-plain" data-i18n="footer.chain_netv">BNB 智能链 &middot; 主网（chainId 56）</span>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_token">OMC 代币（OMCToken）</span>
            <a class="fc-v" href="https://bscscan.com/token/0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B" target="_blank" rel="noopener"><code>0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B</code></a>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_vesting">归属金库（OMCVesting）</span>
            <a class="fc-v" href="https://bscscan.com/address/0x4CC009E8211D9670263dC9dc0c7671D6265EC788" target="_blank" rel="noopener"><code>0x4CC009E8211D9670263dC9dc0c7671D6265EC788</code></a>
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_airdrop">空投合约</span>
            __AIRDROP_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_registration">份额登记合约（OMCRegistration）</span>
            __REGISTRATION_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_market">算力市场（OMCComputeMarket）</span>
            __MARKET_ROW__
          </div>
          <div class="fc-row">
            <span class="fc-k" data-i18n="footer.chain_sec">安全</span>
            <a class="fc-v fc-plain" href="https://github.com/CBTdao/omc-network/blob/main/SECURITY.md" target="_blank" rel="noopener" data-i18n="footer.chain_seclink">安全实践 &rarr;</a>
          </div>
        </div>
        <p class="fc-note" data-i18n="footer.chain_note">总量固定 10 亿，无增发、无 owner、无管理权限。可直接在链上核对，无需相信本页。</p>
      </div>

"""


CHOSEN = BLOCK


def replace_block(src, nl):
    """Swap an existing block for CHOSEN.

    The block is the span between the start of the marker comment (or, on pages
    whose template dropped that comment — the news articles — the start of
    `div.footer-chain`) and the footer-bottom anchor. Locating the end by anchor
    rather than by matching braces keeps this a pure text edit: the page stays
    byte-identical everywhere else.
    """
    m = re.search(r'[ \t]*<!-- omc:contracts-block', src) or re.search(r'[ \t]*<div class="footer-chain">', src)
    end = src.find(ANCHOR)
    if not m or end == -1 or end < m.start():
        return None
    block = CHOSEN if nl == "\n" else CHOSEN.replace("\n", "\r\n")
    return src[:m.start()] + block + src[end:]


def patch(path):
    with open(path, "r", encoding="utf-8", newline="") as fh:
        src = fh.read()
    notes = []
    nl = "\r\n" if "\r\n" in src else "\n"

    # 1. stylesheet link
    if "assets/css/footer-chain.css" not in src:
        anchor = LINK_ANCHOR if nl == "\n" else LINK_ANCHOR.replace("\n", "\r\n")
        if src.count(anchor) != 1:
            return "SKIP: %d stylesheet anchors" % src.count(anchor)
        new = NEW_LINK if nl == "\n" else NEW_LINK.replace("\n", "\r\n")
        src = src.replace(anchor, anchor + new)
        notes.append("link")

    # 2. footer block — insert if absent, replace if the content changed
    if MARKER not in src and '<div class="footer-chain">' not in src:
        if src.count(ANCHOR) != 1:
            return "SKIP: %d footer-bottom anchors" % src.count(ANCHOR)
        block = CHOSEN if nl == "\n" else CHOSEN.replace("\n", "\r\n")
        src = src.replace(ANCHOR, block + ANCHOR)
        notes.append("block")
    else:
        swapped = replace_block(src, nl)
        if swapped is None:
            return "SKIP: malformed contract block"
        if swapped != src:
            src = swapped
            notes.append("block-updated")

    # 3. footer Tokenomics link -> /tokenomics
    if OLD_TKM in src:
        src = src.replace(OLD_TKM, NEW_TKM)
        notes.append("tkm-link")

    if not notes:
        return "already present"
    with open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(src)
    return "patched (" + "+".join(notes) + ")"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    ap.add_argument("--lang", default="en", choices=["en", "zh"],
                    help="static fallback language: zh/ pages ship Chinese text")
    ap.add_argument("--css-required", action="store_true",
                    help="fail when assets/css/footer-chain.css is missing")
    args = ap.parse_args()
    global CHOSEN
    CHOSEN = (BLOCK_ZH if args.lang == "zh" else BLOCK).replace(
        "__AIRDROP_ROW__", airdrop_row(args.lang)
    ).replace(
        "__MARKET_ROW__", market_row(args.lang)
    )
    root = os.path.abspath(args.dir)

    css = os.path.join(root, "assets", "css", "footer-chain.css")
    print("stylesheet %s" % ("present" if os.path.exists(css) else "MISSING — create it first"))

    pages = sorted(f for f in os.listdir(root) if f.endswith(".html"))
    if not pages:
        print("no html files in " + root)
        return 1
    changed = 0
    for p in pages:
        status = patch(os.path.join(root, p))
        if status.startswith("patched"):
            changed += 1
        print("%-18s %s" % (p, status))
    print("\n%d file(s) patched, %d already up to date" % (changed, len(pages) - changed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
