# -*- coding: utf-8 -*-
"""Generator for the press / media kit page.

Writes /press and /zh/press. Nav and footer are sliced out of the existing
airdrop pages so the chrome never drifts, exactly like build_announcement.py.

Run from the repo root:  python website/tools/build_press.py
"""
from pathlib import Path

WEB = Path("website")
URL_EN = "https://omc.network/press"
URL_ZH = "https://omc.network/zh/press"
UPDATED = "2026-12-19"


def slice_between(text, start, end):
    i = text.index(start)
    j = text.index(end, i) + len(end)
    return text[i:j]


def chrome(template_path):
    src = Path(template_path).read_text(encoding="utf-8")
    return slice_between(src, '<nav class="nav">', "</nav>"), slice_between(src, "<footer>", "</footer>")


NAV_EN, FOOTER_EN = chrome(WEB / "airdrop.html")
NAV_ZH, FOOTER_ZH = chrome(WEB / "zh" / "airdrop.html")

CSS = """  <link rel="stylesheet" href="/assets/css/app.css?v=20261208e" />
  <link rel="stylesheet" href="/assets/css/headings.css?v=20261027a" />
  <link rel="stylesheet" href="/assets/css/footer-chain.css?v=20261027a" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/png" href="/assets/img/logo.png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />"""

SCRIPTS = """  <script src="/assets/js/lang/en.js?v=20261208e"></script>
  <script src="/assets/js/lang/zh.js?v=20261208e"></script>
  <script src="/assets/js/i18n.js?v=20261027a"></script>
  <script src="/assets/js/i18n-meta.js?v=20261027a"></script>
  <script src="/assets/js/main.js?v=20261208e"></script>
</body>
</html>"""

# Shared inline style so the three boilerplate blocks and the asset cards read
# as one system without adding a stylesheet rule for a single page.
BOILER = ("margin:14px 0;padding:16px 18px;border:1px solid rgba(128,128,128,.25);"
          "border-radius:12px;font-size:15px;line-height:1.75;background:rgba(128,128,128,.05);")
CARD = ("display:block;text-decoration:none;color:inherit;border:1px solid rgba(128,128,128,.25);"
        "border-radius:14px;overflow:hidden;background:rgba(128,128,128,.04);")
GRID = "display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin:22px 0;"


def table(rows):
    cells = "".join(
        '<tr><th scope="row" style="text-align:left;padding:11px 14px 11px 0;'
        'border-bottom:1px solid rgba(128,128,128,.22);font-weight:600;'
        'vertical-align:top;white-space:nowrap;">%s</th>'
        '<td style="padding:11px 0;border-bottom:1px solid rgba(128,128,128,.22);">%s</td></tr>' % (k, v)
        for k, v in rows
    )
    return ('<table style="width:100%;border-collapse:collapse;font-size:15px;line-height:1.6;'
            'margin:18px 0 26px;"><tbody>' + cells + "</tbody></table>")


def asset(href, img, name, meta, alt, fit="cover", ratio="16/9", bg="#111"):
    # Square marks get contain + a square frame; cards get cover in 16:9. Cropping
    # a logo to 16:9 cuts the wordmark in half, which is the one thing a press kit
    # must not do.
    return ('<a style="' + CARD + '" href="' + href + '" download>\n'
            '          <img src="' + img + '" alt="' + alt + '" loading="lazy" decoding="async" '
            'style="display:block;width:100%;height:auto;aspect-ratio:' + ratio + ';object-fit:' + fit +
            ';background:' + bg + ';" />\n'
            '          <span style="display:block;padding:12px 14px;">'
            '<b style="display:block;font-size:15px;">' + name + '</b>'
            '<small style="opacity:.68;font-size:13px;">' + meta + '</small></span>\n'
            "        </a>")


# ----------------------------------------------------------------- EN copy
EN_FACTS = table([
    ("Project", "Omniverse Compute — a decentralized GPU compute network"),
    ("Ticker", "OMC &middot; BEP-20 on BNB Smart Chain"),
    ("Total supply", "1,000,000,000 OMC — fixed; no inflation parameter exists"),
    ("Emission", "400,000,000 OMC over ten years from 1 January 2027: annual ceilings of "
                 "10M, 20M, 30M, 40M and 50M ×6, with the rate set on chain by the DAO one "
                 "year at a time. A further 100,000,000 is a DAO reserve locked until 2037."),
    ("Protocol fee", "3% of settled job volume, charged to the requester: 30% burned, "
                     "70% to the reputation reward pool"),
    ("What a node does", "Stakes OMC, registers hardware, executes compute jobs, proves "
                         "completion, earns rewards from the reward pool"),
    ("Airdrop", "20,000,000 OMC — 1,000,000 slots of 20 OMC. Free to join; first come, "
                "first served. Claiming opens 1 January 2027 with a 0.01 BNB processing "
                "charge per entry."),
    ("Mainnet contracts", "Live on BNB Smart Chain (chainId 56), verified on BscScan: OMCToken "
                          "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B and OMCVesting "
                          "0x4CC009E8211D9670263dC9dc0c7671D6265EC788 (1 December 2026); OMCStaking "
                          "0x4349e4011425Bcc68582021E848f75368cFe4287 (4 December 2026)"),
    ("TGE", '<time datetime="2027-01-01">1 January 2027</time> — claim window opens; not yet'),
    ("Live today", "Mainnet token, vesting vault and staking contract; public testnet (chainId 97) "
                   "compute market; node client; airdrop registration; published security self-review"),
    ("Not live yet", "Compute market on mainnet (scheduled ahead of TGE), airdrop claim contract "
                     "(deploys 31 December 2026), exchange listing, token price. Any contract naming "
                     "OMC that is not listed at omc.network is fraudulent."),
    ("Source", '<a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">'
               "github.com/CBTdao/omc-network</a> — public, including every number on this page"),
])

EN_ASSETS = asset("/assets/img/logo.png", "/assets/img/logo.png",
                  "Wordmark / app icon", "PNG &middot; 512&times;512 &middot; transparent",
                  "Omniverse Compute logo", fit="contain", ratio="1/1", bg="transparent") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-en-1200x630.png", "/assets/img/press/omc-airdrop-en-1200x630.png",
    "Airdrop card — English", "PNG &middot; 1200&times;630 &middot; X / OG / article header",
    "English airdrop share card") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-zh-1200x630.png", "/assets/img/press/omc-airdrop-zh-1200x630.png",
    "Airdrop card — 中文", "PNG &middot; 1200&times;630 &middot; 微博 / 公众号 / OG",
    "Chinese airdrop share card, landscape") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-zh-1080x1080.png", "/assets/img/press/omc-airdrop-zh-1080x1080.png",
    "Airdrop card — 中文方图", "PNG &middot; 1080&times;1080 &middot; 小红书 / 朋友圈",
    "Chinese airdrop share card, square") + "\n        " + asset(
    "/og-image.png", "/og-image.png",
    "Project card — OG image", "PNG &middot; 1200&times;630",
    "Omniverse Compute project card") + "\n        " + asset(
    "/assets/docs/OMC-Whitepaper-EN.pdf", "/og-image.png",
    "Whitepaper (PDF)", "PDF &middot; English &middot; 1.3 MB",
    "Whitepaper PDF")

EN_BODY = f"""
  <!-- ===== HEADER ===== -->
  <header class="hero" style="padding-bottom: 24px;">
    <div class="container">
      <div class="hero-badge"><span class="dot"></span><span>Press &amp; Media</span></div>
      <h1 style="max-width: 22ch;">Press Kit</h1>
      <p class="sub">Logos, boilerplate, share cards, and the source file behind every number on this site — so anything you publish about Omniverse Compute can be checked rather than trusted.</p>
      <p class="claim-note" style="margin-top: 14px;">Updated <time datetime="{UPDATED}">1 November 2026</time> &middot; maintained by the project team</p>
    </div>
  </header>

  <section class="section" style="padding-top: 6px;">
    <div class="container" style="max-width: 820px;">

      <p style="font-size: 17px; line-height: 1.75;">This page exists because most of what
      gets written about a pre-launch token is copied from another article that copied it
      from a listing site. Every figure below is generated from
      <a href="https://github.com/CBTdao/omc-network/blob/main/contracts/params.json" target="_blank" rel="noopener">contracts/params.json</a>,
      the file the contracts are deployed from, and republished machine-readable at
      <a href="/airdrop.json">omc.network/airdrop.json</a>. If you cite this page, you are
      citing the source rather than a summary of it.</p>

      <h2>Boilerplate</h2>
      <p style="line-height: 1.75;">Three lengths, ready to paste. They say the same thing;
      pick the one that fits the space.</p>

      <h3 style="font-size: 16px; margin-bottom: 4px;">One line &middot; 24 words</h3>
      <blockquote style="{BOILER}">Omniverse Compute is a decentralized GPU network on BNB Chain. Requesters pay for compute in OMC; node operators stake OMC, serve jobs, and earn rewards for verified work.</blockquote>

      <h3 style="font-size: 16px; margin-bottom: 4px;">Short &middot; 55 words</h3>
      <blockquote style="{BOILER}">Omniverse Compute (OMC) is a decentralized compute network on BNB Smart Chain. GPU operators stake OMC and register hardware; requesters pay for AI compute jobs in OMC. The protocol charges 3% of settled job volume — 30% burned, 70% to the reputation reward pool. Supply is fixed at one billion; new issuance follows a published ten-year schedule set by the DAO.</blockquote>

      <h3 style="font-size: 16px; margin-bottom: 4px;">Full &middot; 120 words</h3>
      <blockquote style="{BOILER}">Omniverse Compute (OMC) is a decentralized compute network on BNB Smart Chain that matches GPU operators with the people who need compute. Operators stake OMC as collateral — tier minimums are 20 / 100 / 500 / 1,000 / 5,000 OMC — register their hardware, and execute jobs. Requesters pay in OMC, with a 10% discount for paying in OMC rather than in stablecoins. The protocol takes 3% of settled volume: 30% burned, 70% to the reputation reward pool. Total supply is fixed at 1,000,000,000 with no inflation parameter, and node rewards follow a published ten-year emission schedule (10,000,000 OMC in year 1) paid from the reward pool the Treasury funds. The token, vesting vault and staking contract are live on mainnet; TGE is 1 January 2027.</blockquote>

      <h2>Fast facts</h2>
      {EN_FACTS}

      <h2>Brand assets</h2>
      <p style="line-height: 1.75;">Right-click to save, or click a card to download. Free to
      use in editorial coverage of Omniverse Compute. Please do not recolour the mark, stretch
      it, add effects, or place it where it looks like an endorsement — and do not use it to
      promote anything sold as an OMC investment, because nothing is.</p>
      <div style="{GRID}">
        {EN_ASSETS}
      </div>

      <h2>How to write about it without being wrong</h2>
      <p style="line-height: 1.75;">A short list, offered because these are the errors that
      show up most often in coverage of this category:</p>
      <ul style="line-height: 1.9; font-size: 15px;">
        <li><b>It is a network, not a coin.</b> OMC is the unit that settles work on it. The
            interesting claim is the fee flow, not the ticker.</li>
        <li><b>BEP-20, not ERC-20.</b> OMC is issued on BNB Smart Chain.</li>
        <li><b>There is no price.</b> OMC is not listed anywhere and is not sold by the
            project. Any figure quoted as "the OMC price" is invented.</li>
        <li><b>The airdrop is free to join.</b> A wallet signature is enough — the two X tasks
            (follow, retweet) are optional and gate nothing; skipping them does not affect
            registration or claiming.
            A separate 0.01 BNB per entry is charged at claim time, inside the claim
            transaction — a processing charge, not a purchase, and not a discount on OMC.</li>
        <li><b>Check the chain before calling something live.</b> On mainnet (chain 56) the token
            and vesting vault went live on 1 December 2026 and the staking contract on 4 December
            2026. The compute market still runs on testnet (chain 97), the airdrop claim contract
            deploys on 31 December 2026, and any exchange listing or token price is not ours to
            announce. The independent audit is scheduled for the first quarter of 2027.</li>
        <li><b>Staking APR is a division, not a promise.</b> It is annual emission divided by
            total staked, capped by the contract's maxAprBps — 2,000 bps (20%) on mainnet, the
            10,000 bps bound (100%) on testnet — and it is zero until the staking reward pool is
            funded. Do not quote an APR as a yield.</li>
      </ul>

      <h2>Airdrop, stated correctly</h2>
      <p style="line-height: 1.75;">20,000,000 OMC — 2% of supply — in 1,000,000 slots of
      20 OMC each, first come first served. Registration is open now and free: connect a BNB
      Smart Chain wallet and register up to five base entries (plus one per invited wallet that
      claims on chain, up to five more). Two optional X tasks (follow, retweet the pinned post) gate
      nothing. Claiming opens with mainnet on 1 January 2027 and has no closing date: it runs
      until the last of the 1,000,000 slots is claimed. Machine-readable terms:
      <a href="/airdrop.json">/airdrop.json</a>. Full announcement:
      <a href="/news/omc-airdrop-is-open">/news/omc-airdrop-is-open</a>.</p>

      <h2>Attributable statements</h2>
      <p style="line-height: 1.75;">Two paragraphs that can be quoted directly and attributed
      to the Omniverse Compute team. They are positions, not marketing lines.</p>
      <blockquote style="{BOILER}">"We charge a 3% protocol fee at settlement and burn 30% of it
      on chain. There is no buyback and no market purchase — the burn reduces totalSupply()
      directly, and the other 70% goes to the reward pool for verified work."</blockquote>
      <blockquote style="{BOILER}">"The airdrop is free and we say so on the page, in the
      announcement and in the machine-readable feed. The 0.01 BNB per entry is a processing
      charge at claim time and it is published before anyone connects a wallet, because the
      alternative — a number discovered at the wallet prompt — is how airdrops earn a
      reputation they never recover from."</blockquote>

      <h2>Corrections</h2>
      <p style="line-height: 1.75;">If something here is wrong, it is wrong everywhere it was
      generated from, so the fix happens once. Open an issue at
      <a href="https://github.com/CBTdao/omc-network/issues" target="_blank" rel="noopener">github.com/CBTdao/omc-network/issues</a>
      or message us on X; corrections are republished in
      <a href="/news">News</a> with the date they were made. If a third-party listing disagrees
      with this page, the listing is stale — the repository is the source.</p>

      <h2>Contact</h2>
      {table([
        ("X", '<a href="https://x.com/Omniverse_Depin" target="_blank" rel="noopener">@Omniverse_Depin</a> — direct messages open'),
        ("Telegram", '<a href="https://t.me/OmniverseCompute" target="_blank" rel="noopener">t.me/OmniverseCompute</a>'),
        ("Code &amp; issues", '<a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">github.com/CBTdao/omc-network</a>'),
        ("Site", '<a href="/about">About &amp; contact</a> &middot; <a href="/whitepaper">Whitepaper</a> &middot; <a href="/tokenomics">Tokenomics</a>'),
      ])}
      <p style="line-height: 1.75; opacity: .75; font-size: 14px;">Suggested citation:
      Omniverse Compute (OMC). <i>Press Kit</i>. omc.network/press. Accessed 19 December 2026.</p>

      <p style="margin-top: 34px;"><a class="btn btn-primary btn-lg" href="/airdrop">See the airdrop →</a></p>
    </div>
  </section>
"""

# ----------------------------------------------------------------- ZH copy
ZH_FACTS = table([
    ("项目", "Omniverse Compute（泛宇宙算力）——去中心化 GPU 算力网络"),
    ("代币", "OMC &middot; BNB Smart Chain 上的 BEP-20 代币"),
    ("总量", "1,000,000,000 OMC —— 固定，合约中不存在通胀参数"),
    ("释放", "自 2027 年 1 月 1 日起十年安排 400,000,000 OMC：年度上限为 1000 万、2000 万、3000 万、"
             "4000 万与 5000 万 ×6，链上速率由 DAO 逐年设置；另有 100,000,000 OMC 为 DAO 储备，2037 年前不可动用"),
    ("协议费", "按结算金额的 3% 向需求方收取：30% 销毁、70% 进入声誉奖励池"),
    ("节点做什么", "质押 OMC、登记硬件、执行算力任务、提交完成证明，从奖励池获得奖励"),
    ("空投", "20,000,000 OMC —— 1,000,000 份、每份 20 OMC。免费参与，先到先得。"
             "2027 年 1 月 1 日起可领取，每份收取 0.01 BNB 领取手续费。"),
    ("主网合约", "已在 BNB 智能链（chainId 56）上线并于 BscScan 验证：OMCToken 0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B "
                 "与 OMCVesting 0x4CC009E8211D9670263dC9dc0c7671D6265EC788（2026 年 12 月 1 日）；OMCStaking "
                 "0x4349e4011425Bcc68582021E848f75368cFe4287（2026 年 12 月 4 日）"),
    ("TGE", '<time datetime="2027-01-01">2027 年 1 月 1 日</time> —— 领取窗口开启，尚未发生'),
    ("今天已上线", "主网代币、归属金库与质押合约；公开测试网（chainId 97）的算力市场；节点客户端；空投报名；已公开的安全自审报告"),
    ("尚未上线", "主网算力市场（排在 TGE 之前）、空投领取合约（2026 年 12 月 31 日部署）、交易所上线、代币价格。"
                 "任何以 OMC 为名、却不在 omc.network 公布名单里的合约都是诈骗。"),
    ("源码", '<a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">'
             "github.com/CBTdao/omc-network</a> —— 公开，包含本页每一个数字的来源"),
])

ZH_ASSETS = asset("/assets/img/logo.png", "/assets/img/logo.png",
                  "字标 / 应用图标", "PNG &middot; 512&times;512 &middot; 透明背景",
                  "Omniverse Compute 标志", fit="contain", ratio="1/1", bg="transparent") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-zh-1200x630.png", "/assets/img/press/omc-airdrop-zh-1200x630.png",
    "空投横版卡（中文）", "PNG &middot; 1200&times;630 &middot; 公众号头图 / OG",
    "中文空投横版分享卡") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-zh-1080x1080.png", "/assets/img/press/omc-airdrop-zh-1080x1080.png",
    "空投方图（中文）", "PNG &middot; 1080&times;1080 &middot; 小红书 / 朋友圈",
    "中文空投方版分享卡") + "\n        " + asset(
    "/assets/img/press/omc-airdrop-en-1200x630.png", "/assets/img/press/omc-airdrop-en-1200x630.png",
    "空投卡（英文）", "PNG &middot; 1200&times;630 &middot; X / 海外渠道",
    "English airdrop share card") + "\n        " + asset(
    "/og-image.png", "/og-image.png",
    "项目卡（OG 图）", "PNG &middot; 1200&times;630",
    "Omniverse Compute 项目卡") + "\n        " + asset(
    "/assets/docs/OMC-Whitepaper-EN.pdf", "/og-image.png",
    "白皮书（PDF）", "PDF &middot; 英文 &middot; 1.3 MB",
    "白皮书 PDF")

ZH_BODY = f"""
  <!-- ===== HEADER ===== -->
  <header class="hero" style="padding-bottom: 24px;">
    <div class="container">
      <div class="hero-badge"><span class="dot"></span><span>媒体 &middot; 资料包</span></div>
      <h1 style="max-width: 22ch;">媒体资料包</h1>
      <p class="sub">标志、标准介绍、分享卡，以及站内每个数字背后的源文件——让关于泛宇宙算力的报道可以被核对，而不是只能被相信。</p>
      <p class="claim-note" style="margin-top: 14px;">更新于 <time datetime="{UPDATED}">2026 年 11 月 1 日</time> &middot; 由项目团队维护</p>
    </div>
  </header>

  <section class="section" style="padding-top: 6px;">
    <div class="container" style="max-width: 820px;">

      <p style="font-size: 17px; line-height: 1.8;">这一页之所以存在，是因为关于一个未上线代币的报道，
      多数是从另一篇抄自某个榜单的文章里抄来的。下面每一个数字都由
      <a href="https://github.com/CBTdao/omc-network/blob/main/contracts/params.json" target="_blank" rel="noopener">contracts/params.json</a>
      生成——合约正是依据这个文件部署的——并以机器可读形式发布于
      <a href="/airdrop.json">omc.network/airdrop.json</a>。引用本页，等于引用源头，而不是源头的摘要。</p>

      <h2>标准介绍</h2>
      <p style="line-height: 1.8;">三种长度，可直接粘贴。说的是同一件事，按版面选一个。</p>

      <h3 style="font-size: 16px; margin-bottom: 4px;">一句话 &middot; 约 50 字</h3>
      <blockquote style="{BOILER}">泛宇宙算力（Omniverse Compute，OMC）是 BNB Chain 上的去中心化 GPU 算力网络：需求方用 OMC 支付算力，节点质押 OMC 后接入硬件、执行任务，并按已验证的工作获得奖励。</blockquote>

      <h3 style="font-size: 16px; margin-bottom: 4px;">短版 &middot; 约 110 字</h3>
      <blockquote style="{BOILER}">泛宇宙算力（OMC）是 BNB Smart Chain 上的去中心化算力网络。GPU 运营方质押 OMC 并登记硬件，需求方用 OMC 支付 AI 算力任务。协议按结算金额收取 3%：30% 销毁、70% 进入声誉奖励池。总量固定为 10 亿枚，新增释放按 DAO 逐年设置的公开十年计划执行。</blockquote>

      <h3 style="font-size: 16px; margin-bottom: 4px;">完整版 &middot; 约 240 字</h3>
      <blockquote style="{BOILER}">泛宇宙算力（Omniverse Compute，OMC）是 BNB Smart Chain 上的去中心化算力网络，把 GPU 运营方与需要算力的人对接起来。运营方质押 OMC 作为保证金——各档最低质押为 20 / 100 / 500 / 1,000 / 5,000 OMC——登记硬件后执行任务。需求方用 OMC 支付，用 OMC 结算比用稳定币便宜 10%。协议抽取结算金额的 3%：30% 销毁、70% 进入声誉奖励池。总量固定为 1,000,000,000 枚，合约中没有通胀参数；节点奖励按公开的十年释放计划（第 1 年 1,000 万 OMC）从国库注资的奖励池中支付。代币、归属金库与质押合约已在主网运行；TGE 定于 2027 年 1 月 1 日。</blockquote>

      <h2>关键数据</h2>
      {ZH_FACTS}

      <h2>品牌素材</h2>
      <p style="line-height: 1.8;">右键保存，或点击卡片下载。可用于关于泛宇宙算力的编辑报道。
      请不要改色、拉伸、加特效，也不要放在看起来像背书的位置；更不要用它推广任何以「投资 OMC」
      为名的东西——因为并不存在这样的东西。</p>
      <div style="{GRID}">
        {ZH_ASSETS}
      </div>

      <h2>怎么写才不会写错</h2>
      <p style="line-height: 1.8;">一份短清单，因为下面这些是这个赛道的报道里最常出现的错误：</p>
      <ul style="line-height: 1.9; font-size: 15px;">
        <li><b>它是一个网络，不是一枚币。</b>OMC 是网络上结算算力的单位。值得写的是协议费流向，不是代码。</li>
        <li><b>BEP-20，不是 ERC-20。</b>OMC 发行在 BNB Smart Chain 上。</li>
        <li><b>目前没有价格。</b>OMC 未在任何地方上线，项目方也不出售。任何被称为「OMC 价格」的数字都是编的。</li>
        <li><b>空投是免费参与的。</b>一次钱包签名就够——两项 X 任务（关注、转推）为选做，不做也不影响登记和领取。每份 0.01 BNB 在领取时、在领取交易内收取，
            是处理手续费，不是购买，也不是对 OMC 的折价。</li>
        <li><b>说「已上线」之前先看链上。</b>主网（chain 56）的代币与归属金库于 2026 年 12 月 1 日上线，质押合约于 12 月 4 日上线；算力市场仍运行在测试网（chain 97），空投领取合约于 2026 年 12 月 31 日部署；交易所上线与代币价格不由我们宣布。独立审计排在 2027 年第一季度。</li>
        <li><b>质押年化是一次除法，不是承诺。</b>等于年释放量除以全网质押量，并受合约 maxAprBps 约束——主网 2,000 基点（20%）、测试网为其上限 10,000 基点（100%）；在奖励池注资之前为零。
            请不要把年化当作收益率引用。</li>
      </ul>

      <h2>关于空投，正确的说法</h2>
      <p style="line-height: 1.8;">20,000,000 OMC——总量的 2%——分为 1,000,000 份、每份 20 OMC，先到先得。
      报名现已开放且免费：连接 BNB Smart Chain 钱包登记最多 5 份基础名额
      （每有一个受邀钱包上链领取再加 1 份，最多 5 份）。两项 X 任务（关注、转推置顶帖）均为选做，不做也不影响登记与领取。领取随主网于 2027 年 1 月 1 日开启，
      不设截止日期，直到 1,000,000 份奖池领完。机器可读条款：
      <a href="/airdrop.json">/airdrop.json</a>。完整公告：
      <a href="/zh/news/omc-airdrop-is-open">/zh/news/omc-airdrop-is-open</a>。</p>

      <h2>可直接引用的表态</h2>
      <p style="line-height: 1.8;">以下两段可直接引用，署名「泛宇宙算力团队」。它们是立场，不是营销句。</p>
      <blockquote style="{BOILER}">「我们在结算时收取 3% 协议费，并把其中 30% 在链上直接销毁。没有回购，也不涉及市场购买——
      销毁直接减少 totalSupply()，其余 70% 进入奖励池，用于奖励已验证的工作。」</blockquote>
      <blockquote style="{BOILER}">「空投是免费的，这句话我们写在活动页、写在公告里，也写在给机器读的 feed 里。
      每份 0.01 BNB 是领取时的处理手续费，在任何人连接钱包之前就已公开——因为另一种做法，
      让用户在钱包弹窗上第一次看到这个数字，正是空投项目口碑崩掉、且再也修不回来的方式。」</blockquote>

      <h2>更正</h2>
      <p style="line-height: 1.8;">如果这里某处写错了，那它在所有由它生成的地方都错了，所以只需要改一次。
      可以在
      <a href="https://github.com/CBTdao/omc-network/issues" target="_blank" rel="noopener">GitHub 提交 issue</a>
      或在 X 上联系我们；更正会连同日期发布在<a href="/zh/news">新闻</a>页。
      如果某个第三方榜单与本页不一致，是榜单过期了——仓库才是源头。</p>

      <h2>联系方式</h2>
      {table([
        ("X", '<a href="https://x.com/Omniverse_Depin" target="_blank" rel="noopener">@Omniverse_Depin</a> —— 私信开放'),
        ("Telegram", '<a href="https://t.me/OmniverseCompute" target="_blank" rel="noopener">t.me/OmniverseCompute</a>'),
        ("代码与 issue", '<a href="https://github.com/CBTdao/omc-network" target="_blank" rel="noopener">github.com/CBTdao/omc-network</a>'),
        ("站内", '<a href="/zh/about">关于与联系</a> &middot; <a href="/whitepaper">白皮书</a> &middot; <a href="/zh/tokenomics">代币经济学</a>'),
      ])}
      <p style="line-height: 1.8; opacity: .75; font-size: 14px;">建议引用格式：
      泛宇宙算力（Omniverse Compute，OMC）。《媒体资料包》。omc.network/zh/press。2026 年 12 月 19 日访问。</p>

      <p style="margin-top: 34px;"><a class="btn btn-primary btn-lg" href="/zh/airdrop">查看空投 →</a></p>
    </div>
  </section>
"""

ORG_LD = ('{"@context":"https://schema.org","@type":"Organization","name":"Omniverse Compute",'
          '"alternateName":"泛宇宙算力","url":"https://omc.network","logo":"https://omc.network/assets/img/logo.png",'
          '"sameAs":["https://github.com/CBTdao","https://x.com/Omniverse_Depin","https://t.me/OmniverseCompute"]}')

EN_LD = """{
  "@context": "https://schema.org",
  "@type": "WebPage",
  "name": "Press Kit — Omniverse Compute (OMC)",
  "description": "Logos, boilerplate, share cards and verifiable figures for Omniverse Compute (OMC).",
  "url": "%s",
  "inLanguage": "en",
  "dateModified": "%s",
  "isAccessibleForFree": true,
  "about": {
    "@type": "Organization",
    "name": "Omniverse Compute",
    "url": "https://omc.network",
    "logo": "https://omc.network/assets/img/logo.png",
    "sameAs": ["https://github.com/CBTdao", "https://x.com/Omniverse_Depin", "https://t.me/OmniverseCompute"]
  },
  "primaryImageOfPage": {"@type": "ImageObject", "url": "https://omc.network/assets/img/press/omc-airdrop-en-1200x630.png", "width": 1200, "height": 630}
}""" % (URL_EN, UPDATED)

ZH_LD = """{
  "@context": "https://schema.org",
  "@type": "WebPage",
  "name": "媒体资料包 — 泛宇宙算力（OMC）",
  "description": "泛宇宙算力（OMC）的标志、标准介绍、分享卡与可核对的数字。",
  "url": "%s",
  "inLanguage": "zh-Hans",
  "dateModified": "%s",
  "isAccessibleForFree": true,
  "about": {
    "@type": "Organization",
    "name": "Omniverse Compute",
    "alternateName": "泛宇宙算力",
    "url": "https://omc.network",
    "logo": "https://omc.network/assets/img/logo.png",
    "sameAs": ["https://github.com/CBTdao", "https://x.com/Omniverse_Depin", "https://t.me/OmniverseCompute"]
  },
  "primaryImageOfPage": {"@type": "ImageObject", "url": "https://omc.network/assets/img/press/omc-airdrop-zh-1200x630.png", "width": 1200, "height": 630}
}""" % (URL_ZH, UPDATED)

EN_HEAD = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
  <title>Press Kit — Logos, Boilerplate &amp; Verifiable Facts | OMC</title>
  <link rel="canonical" href="{URL_EN}">
  <link rel="alternate" hreflang="en" href="{URL_EN}" />
  <link rel="alternate" hreflang="x-default" href="{URL_EN}" />
  <link rel="alternate" hreflang="zh" href="{URL_ZH}" />
  <script type="application/ld+json">
{ORG_LD}
  </script>
  <script type="application/ld+json">
{EN_LD}
  </script>
  <script type="application/ld+json">
{{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{{"@type":"ListItem","position":1,"name":"Home","item":"https://omc.network/"}},{{"@type":"ListItem","position":2,"name":"Press Kit","item":"{URL_EN}"}}]}}
  </script>
  <meta name="description" content="Press kit for Omniverse Compute (OMC): 512px logo, 1200x630 share cards, three boilerplate lengths, fast facts, and the repository file behind every number." />
  <meta property="og:site_name" content="Omniverse Compute">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Press Kit — Omniverse Compute (OMC)">
  <meta property="og:description" content="Logos, share cards, boilerplate and verifiable figures. Every number links to the file it comes from." />
  <meta property="og:url" content="{URL_EN}">
  <meta property="og:image" content="https://omc.network/assets/img/press/omc-airdrop-en-1200x630.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="OMC airdrop share card — 20,000,000 OMC in 1,000,000 free slots.">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@Omniverse_Depin">
  <meta name="twitter:title" content="Press Kit — Omniverse Compute (OMC)">
  <meta name="twitter:description" content="Logos, share cards, boilerplate and verifiable figures for Omniverse Compute." />
  <meta name="twitter:image" content="https://omc.network/assets/img/press/omc-airdrop-en-1200x630.png">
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
  <title>媒体资料包 — 标志、标准介绍与可核对数据 | 泛宇宙算力</title>
  <link rel="canonical" href="{URL_ZH}">
  <link rel="alternate" hreflang="en" href="{URL_EN}" />
  <link rel="alternate" hreflang="x-default" href="{URL_EN}" />
  <link rel="alternate" hreflang="zh" href="{URL_ZH}" />
  <script type="application/ld+json">
{ORG_LD}
  </script>
  <script type="application/ld+json">
{ZH_LD}
  </script>
  <script type="application/ld+json">
{{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{{"@type":"ListItem","position":1,"name":"首页","item":"https://omc.network/zh"}},{{"@type":"ListItem","position":2,"name":"媒体资料包","item":"{URL_ZH}"}}]}}
  </script>
  <meta name="description" content="泛宇宙算力（OMC）媒体资料包：512px 标志、1200x630 分享卡、三档标准介绍、关键数据，以及每个数字在仓库中的源文件。" />
  <meta property="og:site_name" content="Omniverse Compute">
  <meta property="og:type" content="website">
  <meta property="og:title" content="媒体资料包 — 泛宇宙算力（OMC）">
  <meta property="og:description" content="标志、分享卡、标准介绍与可核对的数据。每个数字都指向它的来源文件。" />
  <meta property="og:url" content="{URL_ZH}">
  <meta property="og:image" content="https://omc.network/assets/img/press/omc-airdrop-zh-1200x630.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="OMC 空投分享卡——20,000,000 OMC，1,000,000 份免费名额。">
  <meta property="og:locale" content="zh_CN">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@Omniverse_Depin">
  <meta name="twitter:title" content="媒体资料包 — 泛宇宙算力（OMC）">
  <meta name="twitter:description" content="泛宇宙算力（OMC）的标志、分享卡、标准介绍与可核对数据。" />
  <meta name="twitter:image" content="https://omc.network/assets/img/press/omc-airdrop-zh-1200x630.png">
{CSS}
</head>
<body>

  <!-- ===== NAV ===== -->
  {NAV_ZH}

"""

out_en = WEB / "press.html"
out_zh = WEB / "zh" / "press.html"
out_zh.parent.mkdir(parents=True, exist_ok=True)

out_en.write_text(EN_HEAD + EN_BODY + "\n  <!-- ===== FOOTER ===== -->\n  " + FOOTER_EN + "\n\n" + SCRIPTS, encoding="utf-8")
out_zh.write_text(ZH_HEAD + ZH_BODY + "\n  <!-- ===== FOOTER ===== -->\n  " + FOOTER_ZH + "\n\n" + SCRIPTS, encoding="utf-8")

print("wrote", out_en)
print("wrote", out_zh)
