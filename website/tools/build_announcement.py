# -*- coding: utf-8 -*-
"""One-off generator for the airdrop announcement pages.

Rebuilds nav/footer from the existing pages so the chrome never drifts, and
writes /news/omc-airdrop-is-open plus its Chinese mirror under /zh/news/.
Run from the repo root:  python _gen_announcement.py
"""
import re
from pathlib import Path

WEB = Path("website")
SLUG = "omc-airdrop-is-open"
URL_EN = f"https://omc.network/news/{SLUG}"
URL_ZH = f"https://omc.network/zh/news/{SLUG}"


def slice_between(text, start, end):
    i = text.index(start)
    j = text.index(end, i) + len(end)
    return text[i:j]


def chrome(template_path, assets_prefix):
    src = Path(template_path).read_text(encoding="utf-8")
    nav = slice_between(src, '<nav class="nav">', "</nav>")
    footer = slice_between(src, "<footer>", "</footer>")
    return nav, footer


NAV_EN, FOOTER_EN = chrome(WEB / "airdrop.html", "/")
NAV_ZH, FOOTER_ZH = chrome(WEB / "zh" / "airdrop.html", "/")

CSS = """  <link rel="stylesheet" href="/assets/css/app.css?v=20261208f" />
  <link rel="stylesheet" href="/assets/css/headings.css?v=20261027a" />
  <link rel="stylesheet" href="/assets/css/footer-chain.css?v=20261027a" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/png" href="/assets/img/logo.png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />"""

SCRIPTS = """  <script src="/assets/js/lang/en.js?v=20261220a"></script>
  <script src="/assets/js/lang/zh.js?v=20261220a"></script>
  <script src="/assets/js/i18n.js?v=20261027a"></script>
  <script src="/assets/js/i18n-meta.js?v=20261027a"></script>
  <script src="/assets/js/main.js?v=20261220a"></script>
</body>
</html>"""

ROW = ('<tr><th scope="row" style="text-align:left;padding:11px 14px 11px 0;'
       'border-bottom:1px solid rgba(128,128,128,.22);font-weight:600;'
       'vertical-align:top;white-space:nowrap;">{k}</th>'
       '<td style="padding:11px 0;border-bottom:1px solid rgba(128,128,128,.22);">'
       '{v}</td></tr>')

def table(rows):
    body = "".join(ROW.format(k=k, v=v) for k, v in rows)
    return ('<table style="width:100%;border-collapse:collapse;font-size:15px;'
            'line-height:1.6;margin:18px 0 26px;"><tbody>' + body + "</tbody></table>")


# ----------------------------------------------------------------- EN body
EN_FACTS = table([
    ("Token", "OMC — BEP-20 on BNB Smart Chain"),
    ("Total pool", "20,000,000 OMC — 2% of a fixed 1,000,000,000 supply"),
    ("Per entry", "20 OMC, delivered in full in the claim transaction"),
    ("Slots", "1,000,000 — first come, first served, no lottery"),
    ("Cost to join", "<b>Free</b> — no purchase, no presale, no deposit"),
    ("Entry cap", "5 base entries + up to 5 referral entries = 10 entries (200 OMC) per wallet"),
    ("Daily limit", "1 entry per calendar day"),
    ("Claim processing fee", "0.01 BNB per entry, not refunded (0.05 BNB for a base claim)"),
    ("Registration", 'Open now — since <time datetime="2026-10-27">27 October 2026</time>'),
    ("Claim window", 'Opens <time datetime="2027-01-01">1 January 2027</time> and stays open — the campaign ends when the pool is empty, not on a date'),
])

EN_TIMELINE = table([
    ('<time datetime="2026-10-27">27 October 2026</time>', "Registration opens. One wallet, two optional X tasks, no payment."),
    ('<time datetime="2027-01-01">1 January 2027</time>', "Mainnet and TGE. The claim window opens; the first entries are claimed."),
    ('<span>When the pool empties</span>', "The 1,000,000th entry is claimed and the campaign ends. No closing date exists before that, and no switch can be flipped early."),
])

EN_BODY = f"""
  <!-- ===== HEADER ===== -->
  <header class="hero" style="padding-bottom: 24px;">
    <div class="container">
      <div class="hero-badge"><span class="dot"></span><span>Announcement &middot; Airdrop</span></div>
      <h1 style="max-width: 20ch;">OMC Airdrop Is Open</h1>
      <p class="sub">20,000,000 OMC across 1,000,000 slots of 20 OMC each. Free to join — no purchase, no presale. Claiming opens 1 January 2027.</p>
      <p class="claim-note" style="margin-top: 14px;">Published 27 October 2026 &middot; updated 19 December 2026</p>
    </div>
  </header>

  <section class="section" style="padding-top: 6px;">
    <div class="container" style="max-width: 780px;">

      <p style="font-size: 17px; line-height: 1.75;">Omniverse Compute has opened its
      community airdrop. <b>20,000,000 OMC</b> — two percent of the fixed 1,000,000,000
      supply — is reserved for <b>1,000,000 slots of 20 OMC each</b>, distributed first
      come, first served. Joining is free: a wallet signature is enough — two optional X
      tasks, no payment, no token purchase, no deposit. Claiming opens with mainnet on <b>1 January 2027</b>, and each
      entry carries a flat <b>0.01 BNB</b> processing fee at that point.</p>

      <h2>Key facts</h2>
      {EN_FACTS}

      <h2>How to take part</h2>
      <ol style="line-height: 1.9; font-size: 16px;">
        <li>Connect a BNB Smart Chain wallet on <a href="/airdrop">omc.network/airdrop</a> and register
            up to 5 base entries. Registering is a signature, not a transaction — it costs no gas.
            Each invited wallet that claims on chain adds one entry for the inviter, up to 5 more.</li>
        <li><b>Optional, not a gate:</b> follow <a href="https://x.com/Omniverse_Depin" target="_blank" rel="noopener">@Omniverse_Depin</a> on X and retweet the pinned post (both are verified on the airdrop page, not on X).
            Skipping these two X tasks does not affect registration or claiming.</li>
      </ol>

      <h2>What is free, and what the 0.01 BNB covers</h2>
      <p style="line-height: 1.75;">Free is the whole participation layer. The two X tasks
      are optional ordinary social actions, registering is a wallet signature that costs no gas, and
      no OMC is sold at any point — there is no presale, no private round, and nothing to buy
      to become eligible.</p>
      <p style="line-height: 1.75;">The 0.01 BNB per entry is charged once, when you claim,
      inside the claim transaction. It is a processing charge for that transaction in the way
      the network charges gas, and it is deliberately not indexed to the token price: the same
      0.01 BNB applies whether OMC trades at $0.01 or at $1. It is not refunded, because it
      funds work that has already happened — 60% to ecosystem development (audits, testnet
      incentives, RPC and indexer costs, the node client) and 40% to team operations. Every
      one of the 20 OMC in an entry still arrives in full.</p>
      <p style="line-height: 1.75;">This is stated in the announcement rather than in a
      footnote because the alternative — a number discovered at the wallet prompt — is how
      airdrops earn a reputation they do not recover from.</p>

      <h2>Timeline</h2>
      {EN_TIMELINE}

      <h2>The token behind it</h2>
      <p style="line-height: 1.75;">OMC settles compute jobs on BNB Chain. The protocol fee is
      3% of settled job volume, charged to the requester on top of the provider's quoted
      price: 30% is burned at settlement and 70% goes to the reputation reward pool. Supply
      is fixed at 1,000,000,000 with no inflation parameter; node rewards follow a published
      ten-year emission schedule (10,000,000 OMC in year 1), paid from the reward pool the
      Treasury funds. Circulating supply at TGE is 52,500,000 OMC. The airdrop is the only
      allocation delivered in full at claim; the lock-ups sit on the other allocations —
      including the institutional reserve and the private reserve, neither of which has been
      sold (no private round closed, no institutional investor to date).
      Full detail: <a href="/tokenomics">Tokenomics</a> and
      <a href="/whitepaper">Whitepaper</a>.</p>

      <h2>What is live, and what is not yet</h2>
      <p style="line-height: 1.75;"><b>Updated 19 December 2026.</b> The token contract and
      the vesting vault (both 1 December 2026) and the staking contract (4 December 2026) are
      live on BNB Smart Chain mainnet and verified on BscScan — the addresses are on the
      <a href="/tokenomics">Tokenomics page</a> and in the repository. The airdrop contract
      deploys on 31 December 2026, once the claim ledger is frozen; the claim window opens
      with TGE on 1 January 2027. Still to come: the compute market on mainnet (scheduled
      ahead of TGE), an exchange listing, and an independent audit (scheduled for Q1 2027).
      Today the compute market runs on a public testnet, alongside a working node client and
      this registration flow. When this announcement was first published on 27 October 2026
      none of the mainnet contracts existed; this paragraph records what has shipped since.</p>

      <h2>Scam warning</h2>
      <p style="line-height: 1.75;">No airdrop claim contract exists before 31 December 2026.
      Any contract, presale, or "claim portal" naming OMC that is not listed on omc.network
      or in the <a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">repository</a>
      is fraudulent, including any that asks you to send BNB to a wallet for gas. The team
      will never ask for a seed phrase or a private key. The only addresses that matter are
      the ones published on omc.network and in the repository.</p>

      <h2>Where to check any number in this post</h2>
      <p style="line-height: 1.75;">Every figure here is generated from
      <a href="https://github.com/CBTdao/omc-network/blob/main/contracts/params.json" target="_blank" rel="noopener">contracts/params.json</a>,
      the single source of truth the contracts are deployed from. The same figures are
      published machine-readable at <a href="/airdrop.json">omc.network/airdrop.json</a> for
      listing sites and answer engines, and summarised at
      <a href="/llms.txt">omc.network/llms.txt</a>. If a third-party listing disagrees with
      this post, the listing is stale.</p>

      <p style="margin-top: 34px;"><a class="btn btn-primary btn-lg" href="/airdrop">Register free →</a></p>
    </div>
  </section>
"""

# ----------------------------------------------------------------- ZH body
ZH_FACTS = table([
    ("代币", "OMC — BNB Smart Chain 上的 BEP-20 代币"),
    ("奖池总量", "20,000,000 OMC — 占固定总量 10 亿的 2%"),
    ("每份", "20 OMC，在领取交易中一次性全额到账"),
    ("份数", "1,000,000 份 — 先到先得，不抽签"),
    ("参与成本", "<b>免费</b> — 无需购买、无需预付、无押金"),
    ("每人上限", "5 份基础名额 + 最多 5 份邀请名额 = 10 份（200 OMC）"),
    ("每日上限", "每个自然日 1 份"),
    ("领取手续费", "每份 0.01 BNB，不退还（基础 5 份为 0.05 BNB）"),
    ("报名状态", '现已开放——自 <time datetime="2026-10-27">2026 年 10 月 27 日</time> 起'),
    ("领取窗口", '<time datetime="2027-01-01">2027 年 1 月 1 日</time> 开启后持续开放——以奖池领完为结束条件，不设截止日期'),
])

ZH_TIMELINE = table([
    ('<time datetime="2026-10-27">2026 年 10 月 27 日</time>', "报名开放。一个钱包、两项选做的 X 任务，无需支付。"),
    ('<time datetime="2027-01-01">2027 年 1 月 1 日</time>', "主网上线与 TGE。领取窗口开启，开始处理第一批领取。"),
    ('<span>奖池领完之时</span>', "第 1,000,000 份被领走，活动结束。在此之前没有关闭日期，也没有任何开关可以提前把它关掉。"),
])

ZH_BODY = f"""
  <!-- ===== HEADER ===== -->
  <header class="hero" style="padding-bottom: 24px;">
    <div class="container">
      <div class="hero-badge"><span class="dot"></span><span>公告 &middot; 空投</span></div>
      <h1 style="max-width: 24ch;">OMC 空投已开放</h1>
      <p class="sub">20,000,000 OMC，共 1,000,000 份、每份 20 OMC。免费参与——无需购买，无预售。2027 年 1 月 1 日起可领取。</p>
      <p class="claim-note" style="margin-top: 14px;">发布于 2026 年 10 月 27 日 &middot; 更新于 2026 年 12 月 19 日</p>
    </div>
  </header>

  <section class="section" style="padding-top: 6px;">
    <div class="container" style="max-width: 780px;">

      <p style="font-size: 17px; line-height: 1.8;">Omniverse Compute 的社区空投已经开放。
      <b>20,000,000 OMC</b>——占固定总量 10 亿的 2%——分为 <b>1,000,000 份、每份 20 OMC</b>，
      先到先得。参与是免费的：一次钱包签名即可登记，两项 X 任务为选做，无需付款、无需买币、无需押金。
      领取随主网于 <b>2027 年 1 月 1 日</b>开启，届时每份收取固定的 <b>0.01 BNB</b> 领取手续费。</p>

      <h2>关键数据</h2>
      {ZH_FACTS}

      <h2>如何参与</h2>
      <ol style="line-height: 1.9; font-size: 16px;">
        <li>在 <a href="/zh/airdrop">omc.network/zh/airdrop</a> 连接 BNB Smart Chain 钱包，登记最多 5 份基础名额。
            登记是钱包签名、不是交易，不消耗 gas。每有一个受邀钱包上链领取，邀请人多得 1 份，最多 5 份。</li>
        <li><b>选做，不是门槛：</b>在 X 上关注 <a href="https://x.com/Omniverse_Depin" target="_blank" rel="noopener">@Omniverse_Depin</a>，并转发置顶推文（两项都在空投页内验证，不在 X 上验证）。
            不做这两项 X 任务，不影响登记，也不影响领取。</li>
      </ol>

      <h2>哪些是免费的，0.01 BNB 又是什么</h2>
      <p style="line-height: 1.8;">免费覆盖的是整个参与环节。两项 X 任务都是普通的选做社交动作，
      登记是钱包签名、不消耗 gas，全程不出售任何 OMC——没有预售、没有私募，
      也不需要买任何东西才具备资格。</p>
      <p style="line-height: 1.8;">每份 0.01 BNB 只在领取时收取一次，包含在领取交易里。
      它是这笔交易的处理手续费，性质与网络收取的 gas 相同，并且刻意不与币价挂钩：
      无论 OMC 是 $0.01 还是 $1，都是同样的 0.01 BNB。它不退还，因为它支付的是已经发生的工作——
      60% 用于生态开发（审计、测试网激励、RPC 与索引服务、节点客户端），40% 用于团队运营。
      每份里的 20 OMC 仍然全额到账。</p>
      <p style="line-height: 1.8;">这些话写在公告正文里，而不是塞进脚注，是因为另一种做法——
      让用户在钱包弹窗上第一次看到这个数字——正是空投项目口碑崩掉的方式。</p>

      <h2>时间表</h2>
      {ZH_TIMELINE}

      <h2>背后的代币</h2>
      <p style="line-height: 1.8;">OMC 用于在 BNB Chain 上结算算力任务。协议费为结算金额的 3%，
      在提供方报价之上向需求方收取：30% 在结算时销毁、70% 进入声誉奖励池。总量固定为 1,000,000,000，
      没有通胀参数；节点奖励按公开的十年释放计划（第 1 年 1,000 万 OMC）从国库注资的奖励池中支付。
      TGE 时流通量为 52,500,000 OMC。空投是唯一一笔领取即全额到账的份额，
      锁仓安排在其他份额上——包括机构储备与私募储备，两者均未出售（没有完成任何私募轮，也没有任何机构投资者）。详见 <a href="/zh/tokenomics">代币经济学</a> 与
      <a href="/whitepaper">白皮书</a>。</p>

      <h2>已经上线什么，还没有上线什么</h2>
      <p style="line-height: 1.8;"><b>2026 年 12 月 19 日更新。</b>代币合约与归属金库（均为 2026 年 12 月 1 日）
      以及质押合约（2026 年 12 月 4 日）已在 BNB 智能链主网上线，并在 BscScan 验证通过——地址见
      <a href="/zh/tokenomics">代币经济学页面</a>与代码仓库。空投合约在 2026 年 12 月 31 日台账冻结后部署；
      领取窗口随 TGE 于 2027 年 1 月 1 日开启。尚未到来的：主网的算力市场（排在 TGE 之前）、交易所上线、
      以及独立审计（排在 2027 年第一季度）。目前算力市场运行在公开测试网上，同时有可用的节点客户端与本报名流程。
      本文最初发布于 2026 年 10 月 27 日时，主网合约都还不存在；本段记录此后已经交付的部分。</p>

      <h2>防骗提示</h2>
      <p style="line-height: 1.8;">2026 年 12 月 31 日之前不存在空投领取合约。任何以 OMC 为名、又不在 omc.network 或
      <a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">代码仓库</a>
      公布的合约、预售、「领取门户」都是诈骗，包括要求你为 gas 向某钱包转 BNB 的。团队不会索要助记词或私钥。
      只有 omc.network 与代码仓库公布的地址才算数。</p>

      <h2>这篇里的数字去哪核对</h2>
      <p style="line-height: 1.8;">文中每个数字都来自
      <a href="https://github.com/CBTdao/omc-network/blob/main/contracts/params.json" target="_blank" rel="noopener">contracts/params.json</a>——
      合约部署所依据的唯一来源。同样一组数字以机器可读形式发布在
      <a href="/airdrop.json">omc.network/airdrop.json</a>，供聚合站与 AI 引擎读取，
      另有摘要版 <a href="/llms.txt">omc.network/llms.txt</a>。
      若第三方榜单与本文不一致，是榜单过期了。</p>

      <p style="margin-top: 34px;"><a class="btn btn-primary btn-lg" href="/zh/airdrop">免费登记 →</a></p>
    </div>
  </section>
"""

ORG_LD = ('{"@context":"https://schema.org","@type":"Organization","name":"Omniverse Compute",'
          '"url":"https://omc.network","logo":"https://omc.network/assets/img/logo.png",'
          '"sameAs":["https://github.com/CBTdao","https://x.com/Omniverse_Depin"]}')


def article_ld(url, lang, headline, desc, section):
    return f'''{{
  "@context": "https://schema.org",
  "@type": "NewsArticle",
  "headline": {headline},
  "description": {desc},
  "datePublished": "2026-10-27T09:00:00+08:00",
  "dateModified": "2026-10-30T18:00:00+08:00",
  "inLanguage": "{lang}",
  "articleSection": {section},
  "author": {{"@type": "Organization", "name": "Omniverse Compute", "url": "https://omc.network"}},
  "publisher": {{
    "@type": "Organization",
    "name": "Omniverse Compute",
    "logo": {{"@type": "ImageObject", "url": "https://omc.network/assets/img/logo.png", "width": 512, "height": 512}}
  }},
  "image": ["https://omc.network/og-image.png"],
  "mainEntityOfPage": {{"@type": "WebPage", "@id": "{url}"}},
  "isAccessibleForFree": true
}}'''


en_ld = article_ld(
    URL_EN, "en",
    '"OMC Airdrop Is Open: 20,000,000 OMC Across 1,000,000 Free Slots"',
    '"Omniverse Compute has opened its community airdrop: 20,000,000 OMC in 1,000,000 slots of 20 OMC each, free to join, first come first served. Claiming opens 1 January 2027 with a 0.01 BNB processing fee per entry."',
    '"Airdrop"')

zh_ld = article_ld(
    URL_ZH, "zh-Hans",
    '"OMC 空投已开放：20,000,000 OMC，1,000,000 份免费名额"',
    '"Omniverse Compute 社区空投已开放：20,000,000 OMC 分为 1,000,000 份、每份 20 OMC，免费参与、先到先得。2027 年 1 月 1 日起可领取，每份收取 0.01 BNB 领取手续费。"',
    '"空投"')

EN_HEAD = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
  <title>OMC Airdrop Is Open — 20M OMC, Free to Join | Omniverse Compute</title>
  <link rel="canonical" href="{URL_EN}">
  <link rel="alternate" hreflang="en" href="{URL_EN}" />
  <link rel="alternate" hreflang="x-default" href="{URL_EN}" />
  <link rel="alternate" hreflang="zh" href="{URL_ZH}" />
  <script type="application/ld+json">
{ORG_LD}
  </script>
  <script type="application/ld+json">
{en_ld}
  </script>
  <script type="application/ld+json">
{{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{{"@type":"ListItem","position":1,"name":"Home","item":"https://omc.network/"}},{{"@type":"ListItem","position":2,"name":"News","item":"https://omc.network/news"}},{{"@type":"ListItem","position":3,"name":"OMC Airdrop Is Open","item":"{URL_EN}"}}]}}
  </script>
  <meta name="description" content="Omniverse Compute has opened its community airdrop: 20,000,000 OMC in 1,000,000 slots of 20 OMC each. Free to join, no purchase. Claiming opens 1 January 2027." />
  <meta property="og:site_name" content="Omniverse Compute">
  <meta property="og:type" content="article">
  <meta property="og:title" content="OMC Airdrop Is Open — 20,000,000 OMC, Free to Join">
  <meta property="og:description" content="20,000,000 OMC across 1,000,000 slots of 20 OMC each. Free to join, no purchase, no presale. Claiming opens 1 January 2027." />
  <meta property="og:url" content="{URL_EN}">
  <meta property="og:image" content="https://omc.network/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Omniverse Compute — Decentralized GPU Infrastructure. Project card with the omc.network wordmark on a violet gradient.">
  <meta property="og:locale" content="en_US">
  <meta property="article:published_time" content="2026-10-27T09:00:00+08:00">
  <meta property="article:modified_time" content="2026-10-30T18:00:00+08:00">
  <meta property="article:section" content="Airdrop">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@Omniverse_Depin">
  <meta name="twitter:title" content="OMC Airdrop Is Open — 20,000,000 OMC, Free to Join">
  <meta name="twitter:description" content="20,000,000 OMC across 1,000,000 slots of 20 OMC each. Free to join, no purchase. Claiming opens 1 January 2027." />
  <meta name="twitter:image" content="https://omc.network/og-image.png">
{CSS}
</head>
<body>

  <!-- ===== NAV ===== -->
  {NAV_EN}

"""

ZH_HEAD = f"""<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
  <title>OMC 空投已开放 — 2000 万 OMC，免费参与 | Omniverse Compute</title>
  <link rel="canonical" href="{URL_ZH}">
  <link rel="alternate" hreflang="en" href="{URL_EN}" />
  <link rel="alternate" hreflang="x-default" href="{URL_EN}" />
  <link rel="alternate" hreflang="zh" href="{URL_ZH}" />
  <script type="application/ld+json">
{ORG_LD}
  </script>
  <script type="application/ld+json">
{zh_ld}
  </script>
  <script type="application/ld+json">
{{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{{"@type":"ListItem","position":1,"name":"首页","item":"https://omc.network/zh"}},{{"@type":"ListItem","position":2,"name":"新闻","item":"https://omc.network/zh/news"}},{{"@type":"ListItem","position":3,"name":"OMC 空投已开放","item":"{URL_ZH}"}}]}}
  </script>
  <meta name="description" content="Omniverse Compute 社区空投已开放：20,000,000 OMC 分为 1,000,000 份、每份 20 OMC。免费参与、无需购买，2027 年 1 月 1 日起可领取。" />
  <meta property="og:site_name" content="Omniverse Compute">
  <meta property="og:type" content="article">
  <meta property="og:title" content="OMC 空投已开放 — 2000 万 OMC，免费参与">
  <meta property="og:description" content="20,000,000 OMC 分为 1,000,000 份、每份 20 OMC。免费参与、无需购买、无预售，2027 年 1 月 1 日起可领取。" />
  <meta property="og:url" content="{URL_ZH}">
  <meta property="og:image" content="https://omc.network/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Omniverse Compute — 去中心化 GPU 基础设施。紫色渐变背景上的 omc.network 字标项目卡。">
  <meta property="og:locale" content="zh_CN">
  <meta property="article:published_time" content="2026-10-27T09:00:00+08:00">
  <meta property="article:modified_time" content="2026-10-30T18:00:00+08:00">
  <meta property="article:section" content="空投">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@Omniverse_Depin">
  <meta name="twitter:title" content="OMC 空投已开放 — 2000 万 OMC，免费参与">
  <meta name="twitter:description" content="20,000,000 OMC 分为 1,000,000 份、每份 20 OMC。免费参与，2027 年 1 月 1 日起可领取。" />
  <meta name="twitter:image" content="https://omc.network/og-image.png">
{CSS}
</head>
<body>

  <!-- ===== NAV ===== -->
  {NAV_ZH}

"""

out_en = WEB / "news" / f"{SLUG}.html"
out_zh = WEB / "zh" / "news" / f"{SLUG}.html"
out_en.parent.mkdir(parents=True, exist_ok=True)
out_zh.parent.mkdir(parents=True, exist_ok=True)

def root_absolute(page: str) -> str:
    # news pages live in /news/<slug>, so the relative asset paths valid on
    # /airdrop would resolve under /news/assets. The link guard enforces this.
    return page.replace('="assets/', '="/assets/')


out_en.write_text(root_absolute(EN_HEAD + EN_BODY + "\n  <!-- ===== FOOTER ===== -->\n  " + FOOTER_EN + "\n\n" + SCRIPTS), encoding="utf-8")
out_zh.write_text(root_absolute(ZH_HEAD + ZH_BODY + "\n  <!-- ===== FOOTER ===== -->\n  " + FOOTER_ZH + "\n\n" + SCRIPTS), encoding="utf-8")

print("wrote", out_en)
print("wrote", out_zh)
