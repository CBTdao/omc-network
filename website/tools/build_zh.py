# -*- coding: utf-8 -*-
"""Build static /zh/ copies of the main-site pages that the zh dictionary
already covers, so crawlers get Chinese HTML at a distinct URL instead of
having to execute the client-side language switcher.

  python website/tools/build_zh.py            # (re)generate website/zh/*.html
  python website/tools/build_zh.py --patch-en # add hreflang="zh" to the en pages

Two batches, two mechanisms.

Batch 1 (index/airdrop/tokenomics/stake/compute/testnet/ai-tools/news) is
dictionary-driven: the markup carries data-i18n keys, and anything left
untagged is in MANUAL below.

Batch 2 (whitepaper/about/calculator/privacy/aup) is inline English inside
inline markup, so it is translated per *block element* from the tables compiled
out of website/tools/zh-batch2/*.txt — see zh_extract.py. Positional, with a
fingerprint per block, so editing a paragraph reports CHANGED instead of
silently shifting every sentence below it.

  python website/tools/zh_extract.py about --html --full   # read the source blocks
  python website/tools/zh_extract.py --compile             # .txt -> zh-batch2.json
"""

import copy
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

from lxml import html as LH

WEB = Path(__file__).resolve().parent.parent
LANG_ZH = WEB / "assets" / "js" / "lang" / "zh.js"

# slug "" is the home page: file index.html, URL https://omc.network/
BATCH = {
    "index": "",
    "airdrop": "airdrop",
    "tokenomics": "tokenomics",
    "stake": "stake",
    "compute": "compute",
    "testnet": "testnet",
    "ai-tools": "ai-tools",
    "news": "news",
    "about": "about",
    "aup": "aup",
    "calculator": "calculator",
    "privacy": "privacy",
    "whitepaper": "whitepaper",
}

ORIGIN = "https://omc.network"


def zh_url(slug):
    # no trailing slash: vercel.json sets trailingSlash:false, so /zh/ 308s to /zh
    return f"{ORIGIN}/zh/{slug}" if slug else f"{ORIGIN}/zh"


def en_url(slug):
    return f"{ORIGIN}/{slug}" if slug else f"{ORIGIN}/"


def load_zh_dict():
    out = subprocess.run(
        ["node", "-e",
         "global.window={};require(process.argv[1]);"
         "process.stdout.write(JSON.stringify(window.I18N.zh))",
         str(LANG_ZH)],
        capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


# ---------------------------------------------------------------------------
# Hand-authored replacements for visible text that carries no data-i18n key.
# Matched on whitespace-normalised exact text of a text node (el.text or a
# child's tail) that is NOT inside a data-i18n element. Numbers, addresses,
# contract names, code identifiers and brand marks are matched implicitly and
# left alone by not having an entry.
# ---------------------------------------------------------------------------

# head JSON-LD: the builder copies the EN head verbatim, but the zh pages
# hand-keep a Chinese disambiguatingDescription for crawlers. Applied as a
# plain string replace on the serialised page before writing.
HEAD_MANUAL = {
    "Omniverse Compute (OMC) is an independent BNB Chain DePIN project building a decentralised GPU compute network that rents out idle GPUs. The name is distinct from NVIDIA's Omniverse 3D platform, from the Federal Open Market Committee (FOMC) and from any central bank.":
        "泛宇宙算力（OMC）是 BNB Chain 上一个独立的 DePIN 项目，做的是出租闲置 GPU 的去中心化算力网络；该名称与 NVIDIA 的 Omniverse 3D 平台、美联储公开市场委员会（FOMC）及任何中央银行的机构无关。",
}

GLOBAL_MANUAL = {
    # breadcrumb crumb on every page (the rest of the crumb is a data-i18n key)
    "About": "关于",
    # "Related documents" strip on the policy pages
    "Related documents.": "相关文档。",
    "Privacy Policy": "隐私政策",
    "About & Contact": "关于与联系",
    "Whitepaper v3.0": "白皮书 v3.0",
    # card badges on /calculator
    "Wall-clock billing": "按时钟计费",
    "Data transfer": "数据传输",
    # whitepaper table of contents: the anchors are not block elements, so they
    # are matched by text. Keep these strings identical to the section headings
    # in zh-batch2/whitepaper.txt or the TOC stops matching the page.
    "1 · Executive Summary": "1 · 摘要",
    "2 · Problem and Opportunity": "2 · 问题与机会",
    "3 · Supported Workloads and Limits": "3 · 支持的工作负载与限制",
    "4 · Architecture": "4 · 架构",
    "5 · Verification and Trust": "5 · 验证与信任",
    "6 · Security and Privacy": "6 · 安全与隐私",
    "7 · Economics and the OMC Token": "7 · 经济模型与 OMC 代币",
    "8 · Governance": "8 · 治理",
    "9 · Competitive Landscape": "9 · 竞争格局",
    "10 · Roadmap": "10 · 路线图",
    "11 · Team, Audits and Legal": "11 · 团队、审计与法律",
    "12 · Risk Factors": "12 · 风险因素",
    "13 · References and Data Sources": "13 · 参考文献与数据来源",
    # breadcrumb crumb on the policy pages, and the line under the storage list
    "Legal": "法律",
    "You can clear these at any time in your browser settings.":
        "你随时可以在浏览器设置中清除这些数据。",
    # wallet / shared UI
    "Connect wallet": "连接钱包",
    "Not connected": "未连接",
    "Unregistered": "未登记",
    "Copy": "复制",
    "Contract": "合约",
    "Address": "地址",
    "BNB Smart Chain Testnet": "BNB 智能链测试网",
    # airdrop page
    "Verify": "验证",
    "Progress": "进度",
    "Rules": "规则",
    "Anti-scam": "防骗提示",
    "Wallet + Participate": "钱包 + 参与任务",
    "Task 1": "任务 1",
    "Task 2": "任务 2",
    "Task 3": "任务 3",
    "Referral — invite friends, earn extra entries (no tokens move)":
        "邀请好友，获得额外份数（不转移任何代币）",
    # verify hub under the claim box — four primary sources, hand-kept in
    # website/zh/airdrop.html; listed here so a full rebuild stays Chinese
    "Verify before you claim": "领取之前，先自己核一遍",
    "Only omc.network": "只认 omc.network",
    "Contracts": "合约地址",
    "Token and vault on BscScan, verified byte for byte.":
        "代币与释放金库，BscScan 上逐字节验证通过。",
    "Whitepaper": "白皮书",
    "1B fixed supply, 2% to the community, no mint.":
        "总量 10 亿固定，2% 给社区，无 mint。",
    "Developer docs": "开发者文档",
    "Chain 56, public RPC, the proof endpoint.": "chain 56、公共 RPC、proof 端点。",
    "Security": "安全",
    "Review report, CI gates, audit schedule.": "审查报告、CI 门禁、审计排期。",
    # index page
    "Live": "实时",
    "Verification policy": "验证政策",
    # index page — YouTube band (untagged in markup, hand-kept in zh)
    "Watch on YouTube": "在 YouTube 看我们的视频",
    "Explainers on distributed vs decentralized compute, public benchmark data and honest shipping updates. New videos land on our channel first.":
        "分布式算力与去中心化算力的区别、公开算力价格基准、项目进展——新视频第一时间发在 YouTube 频道。",
    "▶ Watch on YouTube": "▶ 在 YouTube 观看",
    "Omniverse Compute YouTube channel": "Omniverse Compute YouTube 频道",
    "Omniverse Compute on YouTube": "Omniverse Compute YouTube 频道",
    # footer facts version line (every page, untagged; norm() strips the
    # trailing space of the text node, so the key has none either)
    "Facts v13 · 2026-12-20 ·": "数据版本 v13 · 2026-12-20 ·",
    "source": "来源",
    # compute page — deep dives strip (untagged, hand-kept in zh)
    "Deep dives": "延伸阅读",
    "Three deeper reads on where the network is heading: always-on agent workloads, verification priced per result, and the signature migration path.":
        "三篇延伸阅读，讲网络正在走向哪里：常驻智能体负载、按结果计费的验证机制，以及签名迁移路径。",
    "Compute for the Agent Economy": "面向智能体经济的算力",
    "Verifiable Compute": "可验证算力",
    "Post-Quantum Signature Migration": "后量子签名迁移",
    # tokenomics tables
    "Tokenomics": "代币经济",
    "🪙 Token": "🪙 代币",
    "🔥 Maximum supply": "🔥 最大供应量",
    "📈 At TGE": "📈 TGE 时",
    "At TGE": "TGE 时",
    "⛓ Chain": "⛓ 公链",
    "5.25% circulating": "流通 5.25%",
    "Category": "类别",
    "Share": "份额",
    "Amount (OMC)": "数量（OMC）",
    "Total": "合计",
    "Unlocked (OMC)": "解锁（OMC）",
    "Circulating at TGE": "TGE 流通量",
    "Cliff": "锁定期",
    "Then": "之后",
    "Community airdrop": "社区空投",
    "Compute mining and node rewards": "算力挖矿与节点奖励",
    "Ecosystem and grants": "生态与资助",
    "Institutional reserve (unsold)": "机构储备（未售出）",
    "Team and core contributors": "团队与核心贡献者",
    "Private reserve (unsold)": "私募储备（未售出）",
    "Treasury and liquidity": "国库与流动性",
    "3 months": "3 个月",
    "6 months": "6 个月",
    "12 months": "12 个月",
    "6 months lock": "锁定 6 个月",
    "Linear by the second over 18 months": "18 个月内按秒线性释放",
    "Linear by the second over 24 months": "24 个月内按秒线性释放",
    "Linear by the second over 36 months": "36 个月内按秒线性释放",
    "Paid in full at claim; 0.01 BNB per entry, not refundable":
        "领取时全额到账；每份 0.01 BNB，不退还",
    "Remainder managed by the DAO Treasury": "其余由 DAO 国库管理",
    "Emission schedule, section 5": "释放曲线见第 5 节",
    "0.01 BNB claim fee per entry that is not refunded":
        "每份 0.01 BNB 的领取手续费，不退还",
    "Airdrop page": "空投页",
    "Tier": "档位",
    "Hardware class": "硬件类别",
    "Minimum stake (OMC)": "最低质押（OMC）",
    "Consumer GPU, up to 24 GB VRAM (RTX 3090 / 4090 class)":
        "消费级 GPU，显存 ≤ 24 GB（RTX 3090 / 4090 级）",
    "Workstation / professional GPU (RTX A6000, L40S class)":
        "工作站 / 专业 GPU（RTX A6000、L40S 级）",
    "Data-centre GPU, 80 GB class (A100 / H100 single card)":
        "数据中心 GPU，80 GB 级（A100 / H100 单卡）",
    "Multi-GPU data-centre node (2–8 accelerators)":
        "多卡数据中心节点（2–8 张加速卡）",
    "Cluster-scale deployment (multi-node)": "集群级部署（多节点）",
    "Offence": "违规行为",
    "Penalty": "罚没比例",
    "Job timeout": "任务超时",
    "Unexpected offline during an active job": "任务执行中意外离线",
    "Incorrect output (failed verification)": "输出错误（未通过验证）",
    "Proven fraud or fake heartbeat": "查实作弊或伪造心跳",
    "50% to compensate affected requesters, 30% to the DAO Treasury and 20% burned":
        "50% 赔偿受影响的需求方，30% 进 DAO 国库，20% 销毁",
    "It is a maximum, not a promise.": "它是上限，不是承诺。",
    "It needs no price oracle.": "它不需要价格预言机。",
    "It releases itself.": "它会自我解除。",
    "Staking page": "质押页",
    "Testnet page": "测试网",
    "Whitepaper page": "白皮书",
    "Whitepaper section 7": "白皮书第 7 节",
    "Repository": "代码仓库",
    "OMC token (tOMC)": "OMC 代币（tOMC）",
    "That is not an audit, and we do not describe it as one":
        "这不是审计，我们也不把它说成审计",
    "Not financial advice": "非财务建议",
    # testnet page
    "Faucet": "领水",
    "Earn tOMC": "赚取 tOMC",
    "Ladder: 20/100/500/1000/5000 tOMC — same on mainnet":
        "质押阶梯：20/100/500/1000/5000 tOMC——主网同额",
}

TOKENOMICS_MANUAL = {
    "1,000,000,000 OMC, fixed at deployment. Here is where every token sits, who can move it, and when.":
        "1,000,000,000 OMC，部署时固定。每个代币在哪里、谁能动它、什么时候能动，都在这一页。",
    "Parameters marked": "白皮书中标记为",
    "in the whitepaper are validated on the testnet and may change through governance before mainnet. Where a figure can be read directly from a contract, this page links to it so you can check it yourself rather than take our word for it.":
        "的参数正在测试网验证，主网前可能经治理调整。凡能直接从合约读出的数字，本页都给出链接，你可以自行核对，而不是听我们说。",
    "Every number on this page is a design target published in advance, not a promise of performance.":
        "本页所有数字都是提前公布的设计目标，不是对业绩的承诺。",
    "proposed": "拟议",
    "1 · Supply": "1 · 供应",
    "OMC is a BEP-20 token on BNB Chain with a fixed maximum supply of":
        "OMC 是 BNB Chain 上的 BEP-20 代币，最大供应量固定为",
    ". There is no inflation parameter and no mechanism that can raise the cap.":
        "。没有通胀参数，也没有任何机制能提高上限。",
    "Two mechanisms reduce supply. Nothing increases it:":
        "有两种机制减少供应，没有任何机制增加供应：",
    "Every settled job pays a": "每笔完成的任务支付",
    "protocol fee, charged to the requester on top of the provider's quoted price.":
        "协议费，向需求方收取，在提供者报价之外。",
    "30% of that fee is destroyed": "该费用的 30%",
    "by the contract at settlement, which reduces total supply directly. That is":
        "在结算时由合约直接销毁，直接减少总供应量，相当于",
    "0.9% of settled job volume": "已结算任务量的 0.9%",
    "Fee burn.": "手续费销毁。",
    "20% of any slashed stake is burned. See section 6.": "罚没质押的 20% 被销毁，见第 6 节。",
    "Slashing burn.": "罚没销毁。",
    "The remaining 70% of the fee goes to the": "其余 70% 进入",
    "reputation reward pool": "声誉奖励池",
    ", held by the treasury-side pool address. Paying in OMC takes 10% off the protocol fee (3% → 2.7%).":
        "（由国库一侧的池地址持有）。用 OMC 支付可减免 10% 协议费（3% → 2.7%）。",
    "2 · Distribution": "2 · 分配",
    "The full 1,000,000,000 supply is allocated at deployment. Nothing is held back outside these seven categories.":
        "全部 1,000,000,000 供应在部署时即完成分配，七类之外没有任何保留。",
    "The community airdrop is listed separately from the other allocations on purpose: no round sits behind it — no price was set for it, and nobody bought into it. Nor has either reserve been sold: the institutional reserve and the private reserve are unsold, no private round has closed and no institutional investor has committed to date. Both sit in on-chain vesting with the treasury multisig as beneficiary; the amounts unlocked at TGE (8M private, 5M institutional) go to that multisig and are held there as treasury holdings, so they are not counted in the circulating float on day one. Entries are registered with a wallet signature, and claiming carries a":
        "社区空投与其他份额分开列示，是有意的：它背后没有轮次——没有为它定过价，也没有人按价买入。两个储备也都未出售：机构储备与私募储备均为未售资产，迄今没有完成任何私募轮，也没有任何机构投资者出资。两者都在链上归属合约中，受益人为国库多签；TGE 解锁的部分（私募 800 万、机构 500 万）归该多签并作为国库持锁仓持有，因此不计入首日流通量。份数通过钱包签名登记，领取时收取",
    "— 0.05 BNB for a base claim of five entries. It is a flat processing fee, charged per entry and independent of the token price; it funds development and operations, and the":
        "——基础 5 份即 0.05 BNB。这是按份平收的固定手续费，与代币价格无关；用于开发与运营，",
    "publishes the amount and the split.": "公布金额与分配比例。",
    "3 · Circulating supply at TGE": "3 · TGE 流通量",
    "About": "约",
    "enters circulation on day one (1 January 2027):": "在首日（2027 年 1 月 1 日）进入流通：",
    "52,500,000 OMC — 5.25% of maximum supply —": "52,500,000 OMC——最大供应量的 5.25%——",
    "Treasury and liquidity — 50% of the allocation, for initial liquidity":
        "国库与流动性——份额的 50%，用于初始流动性",
    "Community airdrop — delivered in full at claim": "社区空投——领取时全额到账",
    "Private reserve (unsold) — unlocked at TGE to the treasury multisig, held there": "私募储备（未售出）——TGE 解锁至国库多签并由其持有",
    "Ecosystem and grants — 5% of the allocation": "生态与资助——份额的 5%",
    "Institutional reserve (unsold) — unlocked at TGE to the treasury multisig, held there": "机构储备（未售出）——TGE 解锁至国库多签并由其持有",
    "That allocation is subject to a 12-month cliff and then vests monthly over 24 months, so it cannot reach the market before 2028. Node rewards likewise start at zero and are released only against verified work (section 5).":
        "团队份额有 12 个月锁定期，之后 24 个月按月释放，2028 年前不可能进入市场。节点奖励同样从零开始，只随已验证的工作释放（第 5 节）。",
    "No team or core-contributor tokens unlock at TGE.": "TGE 时没有任何团队或核心贡献者代币解锁。",
    "A public vesting dashboard is planned to show locked and unlocked balances for every category against the contract balance.":
        "计划上线公开的释放面板，对照合约余额展示每一类的锁定与解锁数量。",
    "4 · Vesting and cliffs": "4 · 释放与锁定期",
    "5 · Emission schedule for node rewards": "5 · 节点奖励释放曲线",
    "The 500,000,000 OMC node-reward pool is": "500,000,000 OMC 的节点奖励池由",
    "that cannot be minted before 2037 without a governance vote. The scheduled ceilings are 10,000,000 in year 1, 20,000,000 in year 2, 30,000,000 in year 3, 40,000,000 in year 4 and 50,000,000 a year from year 5 to year 10, released linearly by the second within each year. They are ceilings, not entitlements.":
        "组成；其中 DAO 储备不经治理投票，2037 年前无法铸造。计划上限为：第 1 年 10,000,000、第 2 年 20,000,000、第 3 年 30,000,000、第 4 年 40,000,000，第 5 至 10 年每年 50,000,000，年内按秒线性释放。这些是上限，不是应得额度。",
    "400,000,000 scheduled plus a 100,000,000 DAO reserve":
        "400,000,000 计划额度与 100,000,000 DAO 储备两部分",
    "The curve is deliberately back-loaded. A flat 50,000,000 OMC in year 1 is":
        "曲线刻意后置。第 1 年就平发 50,000,000 OMC，相当于",
    "(52,500,000 OMC), paid to a network with no paying demand yet — dilution against a use case that does not exist, and new tokens whose only buyer is a market maker. A halving curve errs the other way, spending three quarters of the pool inside four years. Starting at 10,000,000 cuts first-year dilution to 19% of float.":
        "（总流通 52,500,000 OMC），发给一个尚无付费需求的网络——对着不存在的用例稀释，新代币唯一的买家是做市商。减半曲线则是另一个极端，四年内花掉池子的四分之三。从 10,000,000 起步，把首年稀释压到流通量的 19%。",
    "95% of the entire TGE float": "整个 TGE 流通盘的 95%",
    "6 · Staking ladder and slashing": "6 · 质押阶梯与罚没",
    "Slashing penalties, as a percentage of the stake:": "罚没比例（占质押金的百分比）：",
    "Slashed tokens are split": "罚没的代币分配为",
    ". The whole split is applied by the staking contract itself; the compute-market contract does not pay any of it a second time.":
        "。整个分配由质押合约执行；算力市场合约不会重复支付。",
    "7 · The staking reward ceiling": "7 · 质押奖励上限",
    "Node rewards are emitted at a rate per second, and a fixed rate pays the same absolute amount however little is staked — which, over a nearly empty pool, would imply a meaningless annualised figure. The scope of that problem is bounded by arithmetic, not by policy:":
        "节点奖励按每秒费率释放，固定费率下无论质押多少，支付的都是同样的绝对数量——在几乎空置的池子上，这会推出一个毫无意义的年化数字。这个问题的边界由算术而非政策决定：",
    "the staking contract clamps the rate it actually pays to a ceiling derived from the total amount staked":
        "质押合约把实际支付的费率钳制在一个由总质押量推导出的上限之内",
    ", and both the ceiling and the rate in force are readable from the contract at any time.":
        "，上限与当前费率随时可以从合约读出。",
    "Three properties matter, and all three are enforced on-chain:":
        "三个性质很关键，而且全部在链上强制执行：",
    "It bounds what a staker can be paid per unit of stake. It never raises that bound, and it never guarantees a payout.":
        "它限定每单位质押最多能被支付多少；从不抬高这个界限，也从不保证有支付。",
    "Rewards and stake are denominated in the same token, so the bound is pure arithmetic and cannot be dodged by moving a price.":
        "奖励与质押以同一种代币计价，界限是纯算术，无法通过操纵价格绕开。",
    "While total stake is small the ceiling binds and the emission schedule is irrelevant; as stake grows the ceiling stops binding on its own and the schedule in section 5 takes over.":
        "总质押量小时由上限约束，释放曲线无关紧要；质押量增长后，上限自然失效，第 5 节的曲线接管。",
    "This site publishes no advertised rate of return, because none exists. Staking on OMC is a security deposit that can be partially or fully slashed, not a yield product. The live rate in force is shown on the":
        "本站不公布任何预期收益率，因为不存在这回事。质押 OMC 是一笔可能被部分或全部罚没的保证金，不是收益产品。当前生效的费率显示在",
    ", read from the contract.": "，从合约读取。",
    "8 · Contracts": "8 · 合约",
    "The live contracts are on": "已部署的合约在",
    "(chainId 97). They are published here so that everything above can be checked against the chain rather than against this page.":
        "（chainId 97）。在此公布，是为了让上文的一切都能对照链上数据核验，而不是对照本页。",
    "It is not sold anywhere, it is not listed on any exchange, and it will not carry over to mainnet. Never send real funds to these addresses.":
        "它不在任何地方出售、不上任何交易所，也不会映射到主网。切勿向这些地址发送真实资金。",
    "20% of the 52,500,000 OMC TGE float (10,500,000)": "TGE 流通量 52,500,000 OMC 的 20%（10,500,000）",
    "These are testnet contracts and tOMC has no monetary value.":
        "以上为测试网合约，tOMC 没有任何货币价值。",
    "9 · Where to verify all of this": "9 · 在哪里核验这些内容",
    "— the authoritative text for payments, distribution, the emission schedule and slashing, on the":
        "——支付、分配、释放曲线与罚没的权威文本，在",
    "— RPC endpoints, deployment records and the node onboarding guide, at":
        "——RPC 端点、部署记录与节点接入指南，在",
    "— the ladder, the live emission rate in force and the exit procedure, at":
        "——阶梯、当前生效的释放费率与退出流程，在",
    "— contract sources, deployment manifests and the automated security-testing evidence, at":
        "——合约源码、部署清单与自动化安全测试证据，在",
    ". The contracts have been through automated security testing.":
        "。合约已通过自动化安全测试。",
    "— see": "——见",
    "Nothing on this page is an offer to sell, or a solicitation of an offer to buy, any token or security. OMC is a utility token for a decentralized computing network. Digital assets are volatile and carry the risk of total loss. Do your own research and comply with the laws of your jurisdiction.":
        "本页任何内容均不构成出售任何代币或证券的要约，也不构成任何购买要约的邀请。OMC 是去中心化计算网络的实用型代币。数字资产价格波动剧烈，存在血本无归的风险。请自行研究并遵守所在司法辖区的法律。",
    # --- 3% fee / 70% reward pool / emission set by DAO (matches deployed contracts)
    "The remaining 70% of the fee goes to the": "其余 70% 进入",
    "reputation reward pool": "声誉奖励池",
    ", held by the treasury-side pool address. Paying in OMC takes 10% off the protocol fee (3% → 2.7%).":
        "（由国库一侧的池地址持有）。用 OMC 支付可减免 10% 协议费（3% → 2.7%）。",
    "Emission is a ceiling, not an entitlement.": "增发是上限，不是应得额度。",
    "The annual ceilings above are published policy; on chain the emission rate is a parameter the DAO (the staking contract owner) sets one year at a time. The mainnet staking contract is currently set to the year-1 rate of":
        "上述年度上限是公开政策；链上释放速率由 DAO（质押合约 owner）逐年设置。主网质押合约当前设为第 1 年速率",
    "10,000,000 OMC per year": "10,000,000 OMC / 年",
    ". Rewards are paid only out of the reward pool the Treasury has funded, so an unfunded pool pays nothing, and the APR ceiling in the staking contract caps what any period can distribute.":
        "。奖励只从国库已注入的奖励池中支付，奖励池没有资金就一分不发；质押合约的 APR 上限也约束任一期间可分配的数额。",
    "The token is live on": "代币已在",
    "BNB Smart Chain mainnet": "BNB 智能链主网",
    "(chainId 56), with the vesting vault beside it. Everything above can be checked against these two addresses rather than against this page.":
        "（chainId 56）上线，归属金库与它并列部署。上文的一切都可以对照这两个地址核验，而不是对照本页。",
    "OMC token (OMCToken)": "OMC 代币（OMCToken）",
    "Vesting vault (OMCVesting)": "归属金库（OMCVesting）",
    "There is no": "没有",
    "function, no": "函数，没有",
    "and no admin role, so no key anywhere can issue more OMC or move an allocation. The vault holds 530,000,000 and releases it on the cliffs in section 5; the release function is permissionless, so anyone can trigger a due unlock and the tokens go straight to the beneficiary.":
        "，也没有任何管理角色，因此没有任何密钥能增发 OMC 或挪动某一份分配。金库持有 530,000,000，按第 5 节的悬崖释放；释放函数无调用者限制，任何人都能触发到期解锁，代币直接进入受益人地址。",
    "The supply is fixed at 1,000,000,000 in the token constructor.": "总量在代币构造函数里固定为 1,000,000,000。",
    "Staking and the compute market are still the": "质押与算力市场目前仍是",
    "testnet": "测试网",
    "deployments listed on the": "部署，列在",
    ", and the community airdrop contract goes live on": "；空投合约将在",
    "31 December 2026": "2026 年 12 月 31 日",
    "once the claim ledger is frozen. tOMC has no monetary value, is not sold or listed anywhere, and will not carry over to mainnet — never send real funds to a testnet address.":
        "台账冻结后上线。tOMC 没有任何货币价值，不在任何地方出售、不上任何交易所，也不会映射到主网——切勿向测试网地址发送真实资金。",
    ". The contracts have been through automated security testing, with the published security self-review open for inspection and an independent audit scheduled for the first quarter after mainnet — see":
        "。合约已通过自动化安全测试，安全自审报告已公开可查，独立审计安排在主网后首个季度——见",
}

# Batch 2: whitepaper, about, calculator, privacy, aup. Their visible text is
# inline English rather than data-i18n keys, and a lot of it sits inside inline
# markup (<a>, <strong>), so it is translated per *block element* instead of per
# text node: translating "…, never ask for your seed phrase" as a bare text
# fragment produces Chinese with the emphasis in the wrong place.
#
# Keys are positional (the Nth block element in document order) because the
# English is already in the HTML — repeating it in the table would double the
# file and rot silently. The positional scheme is made safe by a fingerprint of
# the English text per block: if a block is edited, the build reports CHANGED
# with the new text instead of shifting every translation below it.
BATCH2_JSON = Path(__file__).resolve().parent / "zh-batch2.json"

# Slug -> (card path, alt text) for pages whose share card has words on it.
# Keyed by slug rather than derived from the English page: a card is a designed
# artefact, not a translated string, so the mapping has to be stated somewhere.
# The alt text is built from params.json, not typed, for the same reason the
# cards are: an image that says 20,000,000 next to an alt that says 两千万 is
# two different claims about the same campaign.
PARAMS = json.loads((WEB.parent / "contracts" / "params.json").read_text(encoding="utf-8"))
AIRDROP = PARAMS["airdrop"]


def zh_count(n):
    """2000 万 reads faster than 20,000,000: the Chinese unit is the number."""
    return f"{n // 10_000} 万" if n >= 10_000 and n % 10_000 == 0 else f"{n:,}"


def zh_date(iso):
    y, m, d = iso.split("-")
    return f"{int(y)} 年 {int(m)} 月 {int(d)} 日"


ZH_OG = {
    "airdrop": (
        "assets/img/press/omc-airdrop-zh-1200x630.png",
        f"OMC 空投分享卡 —— {zh_count(AIRDROP['pool'])} OMC，"
        f"{zh_count(AIRDROP['poolSlots'])}份免费名额，"
        f"每份 {AIRDROP['perEntry']} OMC，{zh_date(AIRDROP['claimOpens'])}起领取。",
    ),
}


def load_batch2():
    """Blocks and fingerprints, generated by zh_extract.py --compile."""
    if not BATCH2_JSON.exists():
        return {}, {}
    data = json.loads(BATCH2_JSON.read_text(encoding="utf-8"))
    blocks = {f"{k}.html": v["blocks"] for k, v in data.items() if not k.startswith("_")}
    fps = {f"{k}.html": v["fp"] for k, v in data.items() if not k.startswith("_")}
    return blocks, fps


BLOCK_ZH, BLOCK_FP = load_batch2()

MANUAL_PER_PAGE = {"tokenomics.html": {**GLOBAL_MANUAL, **TOKENOMICS_MANUAL}}

# Elements translated as a unit. Table cells are included: on the whitepaper and
# the calculator they carry prose ("TGE + 12 months, then linear over 18"), not
# just numbers, and a cell is the smallest unit that can be rewritten safely.
BLOCK_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "td", "th",
              "dt", "dd", "figcaption", "blockquote", "summary", "caption"}

SKIP_ANCESTORS = {"nav", "footer", "script", "style", "svg"}


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def fingerprint(text):
    """Short, stable hash of a block's English text, used to detect drift."""
    return hashlib.sha1(norm(text).encode("utf-8")).hexdigest()[:10]


def iter_blocks(doc):
    """Yield translatable block elements in document order.

    Shared with website/tools/zh_extract.py, so the positions the tables were
    authored against and the positions the build looks up cannot diverge.
    """
    for el in doc.iter():
        if not isinstance(el.tag, str) or el.tag not in BLOCK_TAGS:
            continue
        if not any(True for _ in el.itertext() if _.strip()):
            continue
        if any(a.tag in SKIP_ANCESTORS for a in el.iterancestors() if isinstance(a.tag, str)):
            continue
        # Blocks the dictionary already owns are not in the table: one string,
        # one owner. Keeps the positional table aligned with what the extractor
        # prints, and stops two translations of the same sentence diverging.
        if el.get("data-i18n") or any(a.get("data-i18n") for a in el.iterancestors()):
            continue
        yield el


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


# Pages that have their own /zh/ mirror but are written by other builders
# (topic pillars, OMB, developers, press). Without them here, links to them
# from a rebuilt zh page would drop the visitor back to the English page.
EXTRA_MIRRORS = ("agent-economy", "verifiable-compute", "post-quantum", "omb", "developers", "press")


def zh_href_map():
    """Both forms: body links are root-relative ("/airdrop"), but some
    generated blocks use absolute URLs."""
    m = {}
    for slug in list(BATCH.values()) + list(EXTRA_MIRRORS):
        en = en_url(slug)
        zh = zh_url(slug)
        m[en] = zh
        m[en.replace(ORIGIN, "")] = zh.replace(ORIGIN, "")
        # "/" for the home page
    m["/"] = "/zh"
    return m


def set_i18n_inner(el, value):
    frag = LH.fragment_fromstring("<div>" + value + "</div>")
    for c in list(el):
        el.remove(c)
    el.text = frag.text or ""
    for c in frag:
        el.append(copy.deepcopy(c))


def add_zh_hreflang(doc, zh_target):
    if doc.xpath('//link[@hreflang="zh"]'):
        return
    anchor = doc.xpath('//link[@rel="alternate" and @hreflang="x-default"]')
    link = LH.fragment_fromstring(
        f'<link rel="alternate" hreflang="zh" href="{zh_target}"/>')
    if anchor:
        anchor[0].addnext(link)
    else:  # fall back: after head's canonical
        doc.xpath('//head/link[@rel="canonical"]')[0].addnext(link)


def patch_en_page(path, slug):
    """Insert the zh hreflang line right after x-default. Text-level edit on
    purpose: routing the en pages through the lxml serializer rewrites every
    line of them (attribute order, entities), which is churn the diff does
    not need."""
    text = path.read_text(encoding="utf-8")
    if 'hreflang="zh"' in text:
        return
    target = zh_url(slug)
    m = re.search(r'([ \t]*<link rel="alternate" hreflang="x-default"[^\n]*\n)', text)
    assert m, f"{path.name}: x-default link not found"
    line = m.group(1)
    indent = re.match(r"[ \t]*", line).group(0)
    text = text.replace(
        line,
        line + f'{indent}<link rel="alternate" hreflang="zh" href="{target}" />\n',
        1)
    path.write_text(text, encoding="utf-8")


def build_page(name, slug, zh):
    src = WEB / f"{name}.html"
    doc = LH.parse(str(src)).getroot()
    report = []

    doc.set("lang", "zh-CN")

    # Snapshot before any replacement: the dictionary pass below rewrites tagged
    # blocks in place, so a fingerprint taken afterwards would be a hash of the
    # Chinese and every table entry would read as CHANGED.
    blocks = list(iter_blocks(doc))
    block_en = [norm(" ".join(el.itertext())) for el in blocks]

    # head metadata
    for title in doc.xpath("//head/title"):
        k = title.get("data-i18n")
        if k and k in zh:
            title.text = zh[k]
    for meta in doc.xpath("//meta[@data-i18n-content]"):
        k = meta.get("data-i18n-content")
        if k in zh:
            meta.set("content", zh[k])
        if meta.get("property") == "og:locale":
            meta.set("content", zh.get("meta.og_locale", "zh_CN"))
    for el in doc.xpath('//link[@rel="canonical"]') + doc.xpath('//meta[@property="og:url"]'):
        el.set("href" if el.tag == "link" else "content", zh_url(slug))
    add_zh_hreflang(doc, zh_url(slug))

    # A card with words on it cannot be shared across languages: a Chinese
    # reader who sees an English card in a group chat has to read English to
    # decide whether to tap, and most will not. Only pages whose card carries
    # text are listed here; a page using the wordless brand card keeps sharing
    # it with the English page, because there is nothing on it to translate.
    card = ZH_OG.get(slug)
    if card:
        img, alt = card
        for meta in doc.xpath('//meta[@property="og:image"] | //meta[@name="twitter:image"]'):
            meta.set("content", "https://omc.network/" + img)
        for meta in doc.xpath('//meta[@property="og:image:alt"] | //meta[@name="twitter:image:alt"]'):
            meta.set("content", alt)

    # body: dictionary-driven replacements
    # (snapshot first: set_i18n_inner rewrites subtrees, which breaks iter())
    used = set()
    for el in list(doc.body.iter()):
        k = el.get("data-i18n")
        if k and k in zh:
            set_i18n_inner(el, zh[k])
            used.add(k)
    # every data-i18n key used on this page must exist in the dictionary
    for el in doc.body.iter():
        k = el.get("data-i18n")
        if k and k not in zh:
            report.append(f"MISSING dict key: {k}")
    for el in list(doc.body.iter()):
        ph = el.get("data-i18n-ph")
        if ph and ph in zh:
            el.set("placeholder", zh[ph])
            used.add(ph)

    # block-level translations (batch 2), before the short-label table below
    table = BLOCK_ZH.get(f"{name}.html")
    if table is not None:
        fps = BLOCK_FP.get(f"{name}.html", [])
        for i, el in enumerate(blocks):
            en = block_en[i]
            if i >= len(table):
                report.append(f"MISSING block #{i}: {en[:60]!r}")
                continue
            if i >= len(fps) or fingerprint(en) != fps[i]:
                report.append(f"CHANGED block #{i}: {en[:60]!r} — English edited, retranslate")
                continue
            set_i18n_inner(el, table[i])

    # manual replacements on untagged text nodes (text + tails)
    manual = MANUAL_PER_PAGE.get(f"{name}.html", GLOBAL_MANUAL)
    hit = set()

    def try_replace(owner, attr):
        is_attr = attr not in ("text", "tail")
        if is_attr:
            # lxml has no getattr for hyphenated attribute names ("aria-label"),
            # so attribute-type replacements go through get()/set() instead.
            raw = owner.get(attr) or ""
        else:
            try:
                raw = getattr(owner, attr) or ""
            except AttributeError:
                return
        if not raw.strip():
            return
        # skip anything inside a tagged element
        if owner.get("data-i18n") or any(a.get("data-i18n") for a in owner.iterancestors()):
            return
        t = norm(raw)
        if t in manual:
            if is_attr:
                owner.set(attr, manual[t])
            else:
                setattr(owner, attr, manual[t])
            hit.add(t)

    for el in list(doc.body.iter()):
        try_replace(el, "text")
        try_replace(el, "alt")         # img alt labels, hand-kept in zh
        try_replace(el, "aria-label")  # accessible names, hand-kept in zh
    for el in list(doc.body.iter()):
        for c in list(el):
            try_replace(c, "tail")
    for k in TOKENOMICS_MANUAL:
        if name == "tokenomics.html" and k not in hit:
            report.append(f"UNUSED manual entry: {k[:60]!r}")

    # keep the visitor inside /zh/ for pages that exist there
    hrefs = zh_href_map()
    for a in doc.body.xpath("//a[@href]"):
        h = a.get("href")
        if h in hrefs:
            a.set("href", hrefs[h])

    # the en pages ship only the en dictionary (lazy i18n.js loads the other
    # language on demand); zh mirrors ship only the zh dictionary instead.
    for el in doc.iter():
        s = el.get("src")
        if s and "/lang/en.js" in s:
            el.set("src", s.replace("/lang/en.js", "/lang/zh.js"))

    # the en pages reference assets relative to the site root ("assets/...").
    # From /zh/<page> that would resolve to /zh/assets/... — 404. Make the
    # zh copies root-absolute.
    for el in doc.iter():
        for attr_name in ("href", "src"):
            v = el.get(attr_name)
            if v and v.startswith("assets/"):
                el.set(attr_name, "/" + v)

    out = WEB / "zh" / f"{name}.html"
    out.parent.mkdir(exist_ok=True)
    text = "<!DOCTYPE html>\n" + LH.tostring(doc, encoding="unicode")
    # head JSON-LD: the builder copies the EN head verbatim, but the zh pages
    # hand-keep a Chinese disambiguatingDescription for crawlers. Restore it.
    for old, new in HEAD_MANUAL.items():
        text = text.replace(old, new)
    out.write_text(text, encoding="utf-8")
    return report, out


def main():
    do_patch_en = "--patch-en" in sys.argv
    zh = load_zh_dict()
    failures = []
    for name, slug in BATCH.items():
        if do_patch_en:
            patch_en_page(WEB / f"{name}.html", slug)
            print(f"patched en: {name}.html")
            continue
        report, out = build_page(name, slug, zh)
        for line in report:
            print(f"{name}: {line}")
        if any(line.startswith(("MISSING", "CHANGED")) for line in report):
            failures.append(name)
        print(f"built {out.relative_to(WEB.parent)}")
    if failures:
        print("FAILURES:", failures)
        sys.exit(1)


if __name__ == "__main__":
    main()
