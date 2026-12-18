#!/usr/bin/env python3
"""Create website/omb.html and website/zh/omb.html from the pillar-page template.

OMB is a hand-maintained pillar page (like agent-economy / post-quantum), so it
is intentionally NOT added to build_zh.py's BATCH map. Re-running this script is
idempotent: it always rebuilds both pages from the template plus the bodies
below.
"""
from pathlib import Path
import re

WEB = Path(__file__).resolve().parent.parent
ADDRESS = "0x849195E35B62558436644262B568C3D1F9249Dc0"
BS = f"https://bscscan.com/token/{ADDRESS}"

EN_BODY = """<p><strong>OMB (OMC Bonus) is OMC's referral reward token — a transferable on-chain keepsake that goes to the person who brings a friend to the network.</strong> When someone you invited claims their airdrop, one OMB is sent to you automatically. It is an extra reward, layered on top of the existing entry bonus; the invitation mechanism you already know does not change.</p>

<h2 class="as-h3">What OMB is</h2>
<p>OMB is a standard ERC-20 token on BNB Chain. Supply is fixed at 100,000, minted once at deployment, with no mint function and no upgrade path. One token represents one successful referral — a real person joining and claiming, not a signup. It is freely transferable, so it can move the same way any other token does.</p>
<p>The name keeps the family: <strong>OM</strong> from OMC, <strong>B</strong> for Bonus. Every OMB marks one verified contribution to growing the network.</p>

<h2 class="as-h3">One person, one token</h2>
<p>Rewards are counted by the invited address, not by the number of claims. A friend who claims five days in a row still earns you exactly one OMB. Invite ten different people who each claim, and you receive ten. Self-invites are rejected, and the reward only goes to the inviter — never to the invited person.</p>
<p>Two independent conditions must be met before a token moves: the invited address must have a real claim recorded on chain, and the invitation itself must be backed by the project's signed ledger. That pairing is what makes the reward both automatic and verifiable.</p>

<h2 class="as-h3">On-chain by construction</h2>
<p>The contract was deployed to BNB Chain mainnet and its source verified on BscScan. Ownership was handed to the protocol multisig at deployment — the deploying account never held a privileged role. The signer that endorses invitations holds no tokens and cannot transfer any; it only signs.</p>
<p>Airdrop claims open on 1 January 2027. As claims come in, rewards settle in batches against the on-chain record. No action is needed from the inviter beyond the original invitation.</p>

<h2 class="as-h3">The parameters</h2>
<table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:.95rem"><tbody><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Token</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">OMC Bonus (OMB) · ERC-20 on BNB Chain</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Supply</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">100,000 fixed · minted once at deployment</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Decimals</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">0 — one reward is exactly one token</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Transferable</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">yes — standard ERC-20 transfer</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Earned when</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">an invited address claims its airdrop</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Counting</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">one invited address = one OMB, regardless of claim count</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Ownership</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">protocol multisig from deployment</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>Contract</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><a href="{BS}" target="_blank" rel="noopener"><code>{ADDRESS}</code></a> · source verified</td></tr></tbody></table>

<h2 class="as-h3">Questions</h2>
<h3>How do I earn OMB?</h3>
<p>Share your invitation link. When a friend you invited claims their airdrop, one OMB is sent to you automatically — no separate claim step.</p>
<h3>Can the same friend earn me more than one?</h3>
<p>No. One invited address produces at most one OMB, however many days that address claims. The reward follows the person, not the number of claims.</p>
<h3>Is this the same as the extra airdrop entries?</h3>
<p>No. The entry bonus on a successful invitation is unchanged. OMB is an additional token, on its own contract, awarded for the same event.</p>
<h3>When does it start?</h3>
<p>With airdrop claims on 1 January 2027. Rewards settle in batches against the on-chain claim record as claims arrive.</p>

<h2 class="as-h3">Verify it yourself</h2>
<ul><li><a href="{BS}" target="_blank" rel="noopener">OMB contract on BscScan — verified source</a></li><li><a href="/airdrop">Airdrop and the existing invitation bonus</a></li><li><a href="/tokenomics">Tokenomics</a></li><li><a href="/whitepaper">Whitepaper</a></li><li><a href="/news">Project news</a></li></ul>"""

ZH_BODY = """<p><strong>OMB（OMC Bonus）是 OMC 的推荐奖励凭证——一枚可转让的链上纪念代币，发给把朋友带进网络的人。</strong>你邀请的人领取空投时，系统会自动送你一枚 OMB。它是在原有邀请奖励之上的额外一层，你熟悉的邀请机制本身不变。</p>

<h2 class="as-h3">OMB 是什么</h2>
<p>OMB 是 BNB Chain 上的标准 ERC-20 代币。总量固定 10 万枚，部署时一次性铸造，没有增发函数、没有升级路径。一枚代币对应一次成功的推荐——一个真实的人加入并完成领取，而不是一次注册。它可自由转让，和任何其他代币一样流转。</p>
<p>命名沿用家族：<strong>OM</strong> 来自 OMC，<strong>B</strong> 代表 Bonus。每一枚 OMB 都记着一次为网络增长作出的、可核验的贡献。</p>

<h2 class="as-h3">一个人，一枚币</h2>
<p>奖励按被邀请的地址计，不按领取次数计。一位朋友连续领五天，你也只得到一枚 OMB；邀请十位不同的朋友各自领取，就是十枚。自邀会被拒绝，奖励只给邀请人，不给被邀请人。</p>
<p>代币转出前要满足两个彼此独立的前提：被邀请地址在链上确有领取记录，且这段邀请关系有项目方签名台账背书。两者配合，才让这份奖励既能自动发放、又能被核验。</p>

<h2 class="as-h3">设计上就在链上</h2>
<p>合约已部署到 BNB Chain 主网，源码在 BscScan 验证通过。所有权在部署时即移交协议多签——部署账户从不持有任何特权角色。负责背书邀请关系的签名者不持有、也无法转移任何代币，它只负责签名。</p>
<p>空投于 2027 年 1 月 1 日开放领取。领取发生后，奖励按链上记录分批结算。邀请人除了最初那次邀请，无需任何额外操作。</p>

<h2 class="as-h3">参数</h2>
<table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:.95rem"><tbody><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>代币</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">OMC Bonus（OMB）· BNB Chain 上的 ERC-20</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>总量</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">固定 10 万枚 · 部署时一次铸造</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>小数位</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">0——一份奖励就是整一枚</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>可转让</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">是——标准 ERC-20 转账</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>发放条件</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">被邀请地址完成空投领取</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>去重口径</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">一个被邀请地址 = 一枚 OMB，与领取天数无关</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>所有权</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)">部署时即移交协议多签</td></tr><tr><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><strong>合约</strong></td><td style="padding:8px 12px;border-bottom:1px solid rgba(128,128,128,.28)"><a href="{BS}" target="_blank" rel="noopener"><code>{ADDRESS}</code></a> · 源码已验证</td></tr></tbody></table>

<h2 class="as-h3">常见问题</h2>
<h3>怎么获得 OMB？</h3>
<p>分享你的邀请链接。你邀请的朋友领取空投时，一枚 OMB 会自动发到你的地址——不需要单独的领取步骤。</p>
<h3>同一个朋友能让我拿到多枚吗？</h3>
<p>不能。一个被邀请地址最多产生一枚 OMB，无论它领取多少天。奖励认的是这个人，不是领取次数。</p>
<h3>这和额外的空投份数是一回事吗？</h3>
<p>不是。成功邀请带来的份数奖励保持不变。OMB 是额外的代币，走独立合约，对应同一个事件发放。</p>
<h3>什么时候开始？</h3>
<p>随 2027 年 1 月 1 日空投开放领取同步启动。奖励按链上领取记录分批结算。</p>

<h2 class="as-h3">自行核验</h2>
<ul><li><a href="{BS}" target="_blank" rel="noopener">BscScan 上的 OMB 合约——源码已验证</a></li><li><a href="/zh/airdrop">空投与现有邀请奖励</a></li><li><a href="/zh/tokenomics">代币经济</a></li><li><a href="/zh/whitepaper">白皮书</a></li><li><a href="/zh/news">项目动态</a></li></ul>"""

EN_PAGE = {
    "title": "OMB Referral Reward Token — OMC",
    "desc": "OMB (OMC Bonus) is OMC's transferable referral reward token: 100,000 fixed supply on BNB Chain, one token per invited address that claims. Verified source, ownership held by the protocol multisig.",
    "h1": "OMB — the referral reward token",
    "badge": "Referral reward · OMB",
    "sub": "One person, one token. Invite a friend; when they claim, you earn a transferable OMB.",
    "lang": "en", "locale": "en_US", "slug": "omb", "prefix": "",
}
ZH_PAGE = {
    "title": "OMB 推荐奖励币 — OMC 泛宇宙算力",
    "desc": "OMB（OMC Bonus）是 OMC 可转让的推荐奖励币：BNB Chain 上固定 10 万枚，每个完成领取的被邀请地址对应一枚。源码已验证，所有权由协议多签持有。",
    "h1": "OMB — 推荐奖励币",
    "badge": "推荐奖励 · OMB",
    "sub": "一个人，一枚币。邀请朋友领取空投，你得到一枚可转让的 OMB。",
    "lang": "zh-CN", "locale": "zh_CN", "slug": "omb", "prefix": "/zh",
}


def build(src: Path, out: Path, meta: dict, body: str) -> None:
    s = src.read_text(encoding="utf-8")
    slug = meta["slug"]
    en_url = f"https://omc.network/{slug}"
    zh_url = f"https://omc.network/zh/{slug}"
    self_url = zh_url if meta["prefix"] else en_url
    home = "/zh" if meta["prefix"] else "/"
    # head: replace language-agnostically so en and zh templates both work.
    s = re.sub(r'<html lang="[^"]*">', f'<html lang="{meta["lang"]}">', s, count=1)
    s = re.sub(r'<title>.*?</title>', f'<title>{meta["title"]}</title>', s, count=1)
    s = re.sub(r'(<meta name="description" content=")[^"]*(")',
               lambda m: m.group(1) + meta["desc"] + m.group(2), s, count=1)
    s = re.sub(r'<link rel="canonical" href="[^"]*"\s*/?>',
               f'<link rel="canonical" href="{self_url}" />', s, count=1)
    s = re.sub(r'hreflang="en" href="[^"]*"', f'hreflang="en" href="{en_url}"', s)
    s = re.sub(r'hreflang="x-default" href="[^"]*"', f'hreflang="x-default" href="{en_url}"', s)
    s = re.sub(r'hreflang="zh" href="[^"]*"', f'hreflang="zh" href="{zh_url}"', s)
    # og / twitter: title / description / url / locale
    s = re.sub(r'(<meta property="og:title" content=")[^"]*(")',
               lambda m: m.group(1) + meta["title"] + m.group(2), s)
    s = re.sub(r'(<meta property="og:description" content=")[^"]*(")',
               lambda m: m.group(1) + meta["desc"] + m.group(2), s)
    s = re.sub(r'(<meta property="og:url" content=")[^"]*(")',
               lambda m: m.group(1) + self_url + m.group(2), s)
    s = re.sub(r'(<meta name="twitter:title" content=")[^"]*(")',
               lambda m: m.group(1) + meta["title"] + m.group(2), s)
    s = re.sub(r'(<meta name="twitter:description" content=")[^"]*(")',
               lambda m: m.group(1) + meta["desc"] + m.group(2), s)
    s = re.sub(r'(<meta property="og:locale" content=")[^"]*(")',
               lambda m: m.group(1) + meta["locale"] + m.group(2), s)
    # json-ld WebPage + Breadcrumb (both languages)
    s = re.sub(r'("name":")[^"]*(","url":")[^"]*agent-economy([^"]*","description":")[^"]*(")',
               lambda m: m.group(1) + meta["title"].split(" — ")[0]
               + m.group(2) + self_url + m.group(3) + meta["desc"] + m.group(4), s, count=1)
    s = re.sub(r'("name":")[^"]*(","item":")[^"]*agent-economy([^"]*")',
               lambda m: m.group(1) + meta["title"].split(" — ")[0] + m.group(2) + self_url + m.group(3), s, count=1)
    # nav + footer brand home links
    s = s.replace('href="/"', f'href="{home}"')
    s = s.replace('href="/zh"', f'href="{home}"')
    # hero + body (replace the whole wp-body inner between its opening and closing)
    s = s.replace('<span>Agent economy</span>', f'<span>{meta["badge"]}</span>')
    s = s.replace('<span>智能体经济</span>', f'<span>{meta["badge"]}</span>')
    s = s.replace('<h1>Compute for the Agent Economy</h1>', f'<h1>{meta["h1"]}</h1>')
    s = s.replace('<h1>面向智能体经济的算力</h1>', f'<h1>{meta["h1"]}</h1>')
    s = s.replace('<p class="sub">Always-on inference, machine-to-machine payment, and settlement per verified result.</p>',
                  f'<p class="sub">{meta["sub"]}</p>')
    s = s.replace('<p class="sub">常驻推理、机器对机器支付，按可验证结果结算。</p>',
                  f'<p class="sub">{meta["sub"]}</p>')
    start = s.index('<div class="wp-body reveal"')
    open_end = s.index('>', start) + 1
    close = s.index('</div>', open_end)
    s = s[:open_end] + "\n\n" + body + "\n\n      " + s[close:]
    # date: today, will be normalized by inject_facts.py
    s = s.replace('"dateModified": "2026-12-08"', '"dateModified": "2026-12-18"')
    out.write_text(s, encoding="utf-8")
    print(f"built {out.relative_to(WEB.parent)}")


def main():
    build(WEB / "agent-economy.html", WEB / "omb.html", EN_PAGE,
          EN_BODY.replace("{BS}", BS).replace("{ADDRESS}", ADDRESS))
    build(WEB / "zh" / "agent-economy.html", WEB / "zh" / "omb.html", ZH_PAGE,
          ZH_BODY.replace("{BS}", BS).replace("{ADDRESS}", ADDRESS))


if __name__ == "__main__":
    main()
