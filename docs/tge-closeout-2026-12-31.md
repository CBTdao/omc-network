# TGE 收尾清单 · 2026-12-31 → 2027-01-01

> 这份清单是 12 月 31 号当天的操作顺序。每一项都写清楚了**谁执行**、
> **跑什么命令**、**怎么算做完**。命令都可以在仓库根目录
> `omc-network/` 下直接跑。
>
> **核心原则：站点与链上必须是同一棵分配树，在同一次 commit 里发布。**
> 站点发的 proof 对应的树和合约校验的树不一致 → 所有人的领取都会 revert。
> 这是整个收尾里唯一不能出错的地方。

---

## 0. 当前状态（2026-12-20 收盘）

| 项目 | 状态 |
|---|---|
| `OMCToken` | ✅ 主网 `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` |
| `OMCVesting` | ✅ 主网 `0x4CC009E8211D9670263dC9dc0c7671D6265EC788` |
| `OMCStaking` | ✅ 主网 `0x4349e4011425Bcc68582021E848f75368cFe4287`，market 槽仍为 0 |
| `OMCAirdrop` | ✅ 主网 `0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6`，池内 20M OMC，已 BscScan 验证 |
| `OMCReferral` (OMB) | ✅ 主网 `0x849195E35B62558436644262B568C3D1F9249Dc0`，**airdrop 槽仍为 0** |
| `OMCComputeMarket` | ✅ 已部署 2026-12-20 — `0x996289D03FDFC945CaEfD914378183BdFAFa14FB`，BscScan Exact Match，owner/scheduler 已交多签 |
| 空投链上 root | `0xc298a17a23039a8959afd88cee5a2447b119c82edd387ade058faca4e9d6d25a`（accruing 树，2,189 钱包 / 8,184 份） |
| 站点发布的树 | 同上（`website/api/_lib/ledger.generated.js`） |

**当前站点与链上是自洽的**——今天不需要任何动作。今天做的事只是把 31 号
当天要用的工具备齐。

---

## 1. 12-31 当天（顺序固定，不要跳步）

### 步骤 1 · 结算推荐奖励（先把 +1 的份额算进新树）

推荐份额只有在被邀请人**已经领取**之后才算数，所以要先把已领取的结算进台账，
再冻结、再建树。顺序反了，这批 +1 就得等下一次轮换。

```bash
# 演练（不发任何写操作）
DATABASE_URL="$(cat ~/.omc-keys/database-url.txt)" \
  node db/scripts/settle-referrals.mjs

# 确认数字对得上后再执行
DATABASE_URL="$(cat ~/.omc-keys/database-url.txt)" \
  node db/scripts/settle-referrals.mjs --execute
```

**做完的判据**：脚本报告 `settled` 条数；重复跑一次应报告 0 条新结算
（幂等）。

> 注：TGE（1 月 1 日）之前链上还没有人领取过，所以这一步大概率是 0 条。
> 但流程要走一遍，因为**领取窗口在 1 月 1 日 00:00 UTC 开启**，
> 31 号冻结之后 1 月 1 日之前不可能再有新结算——这正是要在 31 号冻结的原因。

---

### 步骤 2 · 冻结台账

这是一条 SQL，**不自动化**，需要手动执行一次。

```sql
select freeze_airdrop_allocations();
```

返回冻结的行数。

**做完的判据**：再跑一次返回 0（`freeze_airdrop_allocations()` 对已冻结行
是 no-op）。

---

### 步骤 3 · 导出 + 建树 + 发布

```bash
# 3.1 导出冻结后的台账
DATABASE_URL="$(cat ~/.omc-keys/database-url.txt)" \
  node db/scripts/export-snapshot.mjs --status frozen \
  --out contracts/.mainnet-build/airdrop-snapshot-frozen.json

# 3.2 用生产树构建器建树，并写成站点要发布的那份分配表
node scripts/airdrop-ledger.mjs \
  --input contracts/.mainnet-build/airdrop-snapshot-frozen.json \
  --module website/api/_lib/ledger.generated.js \
  --out contracts/.mainnet-build/airdrop-root-frozen.json

# 3.3 看一眼新的 root，和钱包数/份数
cat contracts/.mainnet-build/airdrop-root-frozen.json
```

**做完的判据**：
- `summary.wallets` / `summary.entries` / `summary.amount` 与冻结前的
  accruing 数一致或更大（步骤 1 结算的 +1 会让它变大）；
- 新 root ≠ 旧 root `0xc298a17a…6d25a`（如果一样，说明冻结没有生效，
  停下来查）。

---

### 步骤 4 · 链上轮换 root

```bash
# 4.1 先演练 —— 工具会校验链上 root、站点发布的 root、签名人身份
OMC_AIRDROP_ADDRESS=0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6 \
  node contracts/tools/rotate-airdrop-root.cjs --dry-run

# 4.2 确认无误后执行
OMC_AIRDROP_ADDRESS=0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6 \
  node contracts/tools/rotate-airdrop-root.cjs --execute
```

**做完的判据**：工具打印 `ROOT ROTATED`，且 `merkleRoot()` 等于步骤 3 的
新 root。

**工具会拒绝的情况**（这是设计，不是 bug）：
- 链上 root 与站点发布的 root 不一致 → 站点发 proof 的树和合约校验的树
  不是同一棵，所有人领取都会 revert；
- 签名人不是合约 owner；
- 目标 root 就是当前链上 root。

---

### 步骤 5 · 发布（站点与链上必须同一个 commit）

```bash
node scripts/publish.mjs
```

**做完的判据**：
- `website/api/_lib/ledger.generated.js` 里 `root` == 链上 `merkleRoot()`；
- 线上 `/api/airdrop/proof?address=<任一已登记地址>` 返回 `published: true`
  且 root 匹配；
- 线上 `/airdrop` 页页脚指向 `0x0A25dfe1…`；
- 全量 `node --test scripts/*.test.mjs` 通过。

**验证命令**：

```bash
# 链上 root
node -e "
const {ethers}=require('./db/node_modules/ethers');
const p=new ethers.JsonRpcProvider('https://bsc-dataseed.binance.org',56,{staticNetwork:true});
new ethers.Contract('0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6',
 ['function merkleRoot() view returns (bytes32)'],p)
 .merkleRoot().then(r=>console.log('on-chain:',r));
"
# 站点发布的 root
node -e "console.log('site    :',require('./website/api/_lib/ledger.generated.js').root)"
# 线上 proof 接口
curl -s -H "Cache-Control: no-cache" \
  "https://omc.network/api/airdrop/proof?address=0x<任一已登记地址>"
```

---

### 步骤 6 · 空投 owner 的最终归属（需要用户拍板）

`OMCAirdrop` 的 owner 目前是 **EOA B**（`0xB3C388B7ddCa2b6c53F244Ff09529E62cfe68408`），
不是多签。这样 31 号轮换 root 最稳，不必凑多签签名。

owner 只有一个权限：`setMerkleRoot`（换分配树）。owner 随时可以
`transferOwnership` 转给 `SAFE_PROTOCOL`。

**建议**：31 号轮换完成、验证无误之后，再由 EOA B 发一笔
`transferOwnership(SAFE_PROTOCOL)`，把权限交给多签。这样 31 号当天不受
多签签名进度影响，事后又不留一个 EOA 握着关键权限。

```bash
# 到时候用这个工具生成 calldata（不发交易）
node -e "
const {ethers}=require('./db/node_modules/ethers');
const i=new ethers.Interface(['function transferOwnership(address newOwner)']);
console.log('to   0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6');
console.log('data '+i.encodeFunctionData('transferOwnership',['0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4']));
"
```

> **这一步不急，但别忘。** EOA B 手上还有 0.0299 BNB gas，私钥在本机
> `~/.omc-keys/treasury-b.key`，从不出本机。

---

## 2. 多签要发的交易（Safe 手动执行，我不能代签）

**这四笔由 `SAFE_PROTOCOL`（`0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`，2-of-3）
一个 Safe、一次批次签完。** 三笔 owner 权限的调用（setAirdrop / setMarket /
approve）都归它，而 approve + fundRewards 也必须由同一个 Safe 发起——
`fundRewards` 走 `token.transferFrom(msg.sender)`，msg.sender 就是 Safe 自己，
所以「谁 approve 就必须谁 fundRewards」。SAFE_PROTOCOL 持有 400M compute
reservoir（就是 `funds staking rewards` 那一桶），付 5,000,000 OMC 后还剩
395M，不碰任何锁仓桶。

| # | 交易 | 目的 | 不做的后果 |
|---|---|---|---|
| 1 | `OMCReferral.setAirdrop(0x0A25dfe1…)` | 让 OMB 推荐奖励能问 `claimed(wallet) > 0` | 槽是 0 地址，推荐奖励路径全部 revert |
| 2 | `OMCStaking.setMarket(0x996289D0…)` | 注册算力市场 | 任务失败的罚没路径 revert，买家拿不到退款 |
| 3 | `OMCToken.approve(staking, 5000000)` | 给质押合约授权额度 | 第 4 笔必然 revert |
| 4 | `OMCStaking.fundRewards(5000000)` | 质押奖励池注资 5,000,000 OMC | 没有这笔钱，质押奖励一分发不出 |

**第 3 笔的金额：2026-12-20 用户拍板 5,000,000 OMC。**

> 为什么必须是同一个 Safe、且顺序不能反：`fundRewards` 用
> `transferFrom(msg.sender, staking, amount)` 拉钱，msg.sender 是发起方。
> Safe 的 allowance 挂在 `allowance[safe][staking]` 上，所以 approve 和
> fundRewards 必须来自同一个 Safe 账户，且 approve 在前。Safe 余额 0 BNB 不影响
> —— Safe 交易的 gas 由提交者付。

### 2.0 批次已经备好，手机上只剩签名（首选）

**这四笔已经被组装、验证并推成待签条目了。** owner 要做的只有一件事：
打开 <https://omc.network/tools/safe-sign> → 点 **Sign with my wallet** →
钱包里确认 → 页面显示「签名已记录」。

不用进 Safe App，不用填 calldata。这个签名页是本站自己的一个静态文件，
一个框架都没有，批次内容已写死在页面里：让钱包对这一批的确切摘要签一次名，
再把签名交给 Safe Transaction Service（该接口免鉴权，服务自己拿链上 owner
列表核对签名者与摘要）。

准备工作都做完了，并且每一项都做了可复现的验证：

| 验证项 | 工具 | 结果 |
|---|---|---|
| 编码回环自检 | `propose-safe-batch.cjs --dry-run` | 四笔逐字节解回，完全一致 |
| 端到端演练 | `prove-safe-batch-local.cjs` | 本地真链（真实 Safe 1.3.0 + 官方 MultiSendCallOnly + 真实三合约）`status 1`，gas 179491，四个槽全部到位 |
| 哈希对拍 | `cross-check-safe-hash.cjs` | 离线 EIP-712 复算 == 链上 Safe 返回值 `0xc8a72fd4…814` |
| 文件可识别 | `check-safe-batch.cjs` | `IMPORT CHECK PASS` |
| 队列可见 | `propose-safe-batch-signed.cjs` | 已入 Safe Queue Service，`proposedVia=OWNER`，确认数 `1/2`；Safe App Dashboard 显示 `Batch · 4 actions · 1/2` |
| 签名页摘要 | `build-safe-sign-page.cjs` | 页面内联 typed data 独立复算 == 链上 Safe 摘要 `0xc8a72fd4…814`；`safe-sign-page.test.mjs` 钉死 |

safeTxHash（nonce 0）：
`0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814`

手机上具体怎么点，见 **[docs/safe-mobile-signing.md](safe-mobile-signing.md)** 的
「路径 0」。

> **为什么签名页能替代 Safe App**：Safe 1.3.0 的 EIP-712 域只有 chainId 和
> Safe 地址（没有 name/version），摘要由合约定死；钱包的
> `eth_signTypedData_v4` 拿到同一个域就算出同一个摘要。实测页面内联的那份
> typed data 复算出的摘要与链上 Safe 的 `getTransactionHash()` **逐字符相同**，
> 所以钱包签出的 v=27/28 签名链上直接认。
>
> **TP 钱包内建多签队列也值得翻一眼**：TP 的多签本身基于 Gnosis Safe，
> 提案现在已是 `trusted=true` 且在默认待处理列表里读得到，TP 队列若读同一
> 套服务，在 TP 里点它签完更快。这一条只能你在手机上确认——TP 的接口是
> IP 白名单的，服务端探测不到。

> **第一把签名已经用 owner B 的钥匙签好了**（`~/.omc-keys/treasury-b.key`，
> 地址 `0xB3C388B7ddCa2b6c53F244Ff09529E62cfe68408`）。
> owner 要做的只剩：**打开签名页 → 点签名 → 凑齐 2/2 → 点 Execute**。
>
> 提交命令（可重跑，服务返回 409 表示已存在、无副作用）：
>
> ```bash
> node contracts/tools/propose-safe-batch-signed.cjs \
>   --key-file ~/.omc-keys/treasury-b.key
> ```
>
> 该工具**只提案，不执行、不碰链上资产**：它签名后把提案交给 Safe Queue
> Service，剩下的由 owners 在 App 里确认。密钥只从本地文件读，不打印、
> 不写进请求体、只送出签名本身。
>
> **为什么必须是"带签名的提案"而不是免签提案**：Safe App 读的队列来自 Safe
> Queue Service。Transaction Service 里的提案要变成 `trusted` 才会被复制过去，
> 而 `trusted` 的判定就是「有没有签名」。所以免签提案是一条谁也看不见的
> 提案 —— 之前那条就卡在这里。Queue Service 的接口说明写得很直白：
> *the first signature determines the proposer and can come from a Safe owner*。

### 2.1 网页版操作步骤（Safe{Wallet}）—— 兜底 / 手动导入批次时的做法

> **这一节是兜底。** 首选是 2.0 的签名页（打开就签）；这一节适合需要从零
> 重建批次、或者想在桌面浏览器里看清每一步的时候用。
>
> Safe App 在钱包内置浏览器里很卡是已知问题。卡到动不了就别耗——回 2.0。

批次文件已经生成好了，位置：

```
contracts/deployments/safe-batch-funding.json
```

**A. 把 Safe 加进你的账号（一次就够）**

1. 打开 <https://app.safe.global>
2. 右上角 **Connect Wallet** → 用 owner 钱包连接（A/B/C 任意一把）
3. 顶部标签切到 **My accounts** → 选 **Watch any account**
4. **Name** 填 `OMC Protocol Safe`，**网络**选 **BNB Chain**，**Safe account** 粘 `0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`
5. 点 **Add Safe account**

> 也可以直接访问 `https://app.safe.global/home?safe=bnb:0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`。
> 页面顶部显示 **2/3** 就是对的（三个 owner，阈值 2）。

**B. 导入批次**

1. Safe 页面左栏点 **New transaction**
2. 选 **Transaction Builder**
3. 把 `safe-batch-funding.json` **拖进页面**（或点上传区选文件）
4. Safe 会解码成四条可读的调用（不是十六进制）：
   - `setAirdrop(address newAirdrop)` → `0x0A25dfe1…`
   - `setMarket(address m)` → `0x996289D0…`
   - `approve(address spender, uint256 value)` → `0x4349e401…` / `5000000`
   - `fundRewards(uint256 amount)` → `5000000`
5. 点 **Create batch** → **Send batch**

> **顺序不能动。** approve 必须在 fundRewards 之前落地，否则第 4 条必然
> revert（`OMC: insufficient allowance`）。

**C. 签名与执行**

- 三个 owner 里凑齐 **2 个签名**：A/B/C 任意两把，钱包里点确认即可
- 凑齐 2 个签名后，任何一个 owner 点 **Execute** 就上链
- Safe 本身没有 BNB，**gas 由执行者钱包付**——所以执行前确认那把钱包里
  有一点 BNB（几毛钱够）

**D. 验收**

```bash
node contracts/tools/check-safe-batch.cjs    # 签之前：确认文件会被 Safe 接受
node contracts/tools/verify-safe-batch.cjs   # 执行之后：确认链上真的落地
```

`verify-safe-batch.cjs` 应当四项全 PASS：
`referral.airdrop()` 指向 `0x0A25dfe1…`、`staking.market()` 指向
`0x996289D0…`、`rewardLiquidity == 5,000,000 OMC`、余额与 allowance 对得上。

### 2.2 自己打印 calldata（不想用 JSON 文件时）

```bash
node contracts/tools/safe-tx-calldata.cjs --funding 5000000   # 市场地址已内置
```

四笔的 to / value / data 都打出来，逐笔在 Safe 界面里手填。

### 2.3 签之前先演练（不签名、不发交易）

```bash
node contracts/tools/rehearse-safe-batch.cjs
```

它以 Safe 地址在链上 `estimateGas` 这四笔，输出每笔的 gas 估计与 preflight
结论（余额够不够、owner 是不是这个 Safe）。`fundRewards` 此刻会 revert
`OMC: insufficient allowance`——**这是对的**，因为 approve 还没落地，顺序反了
就是这个报错。

### 2.4 不走网页版的替代路径

如果不想用浏览器，还有两条路：

- **Safe CLI**（`npx @safe-global/safe-cli`）：`safe tx import` 读同一个 JSON
  文件，然后 `safe tx sign` / `safe tx execute`。适合想用硬件钱包的人。
- **Protocol Kit**（`@safe-global/protocol-kit`）：写脚本离线签两把钥匙，
  再推给交易服务或直接上链执行。适合要做成可重复流程。

两条路用的都是**同一个 JSON 文件**，所以 calldata 不会走样。

---

### 2.5 池子结构说明（500 万能撑多久）

链上现值（2026-12-20 读）：`emissionPerSecond = 0.317097919837645865` OMC/s
（≈ 年 1,000 万，与已发布曲线一致）、`maxAprBps = 2000`（20%）、`rewardLiquidity
= 0`。

实际放款速度取二者较小值：

```
min( emissionPerSecond , totalStake × 20% / 年 )
```

- `totalStake ≤ 2,500 万 OMC` 时，20% 的 APR 上限先绑定，年放款 ≤ 500 万，
  **这 500 万池子够用**；
- `totalStake` 超过 2,500 万后，年放款会超过池子余额，需要再注资一次。

所以 500 万不是随手取的数，它是「池子覆盖 20% APR 时的年化支出」。池子欠着
只会压低赔付上限（`claimRewards` 里 `paid = min(pending, rewardLiquidity)`），
不会动到质押本金。

---

## 3. 12-31 之前可以先做完的（不依赖冻结）

### 3.1 部署 `OMCComputeMarket`（stage 3）—— ✅ 2026-12-20 已完成

市场合约已在主网部署完毕，地址 `0x996289D03FDFC945CaEfD914378183BdFAFa14FB`。

- 创建交易 `0xf3996278…a47e88`，block 140451094，构造参数 160 字节
- 费率常量读回 300 / 3000 / 7000，争议窗 172800 秒（48 小时）
- feeBurn 落到 dead address，所以销毁是真的 `token.burn()`，总量会降
- 交接两笔：`setScheduler` `0x35dcd91c…4abac` → `transferOwnership`
  `0xf4756a86…5072c4`，owner 与 scheduler 现在都是多签
- BscScan 已 Exact Match 验证

**剩下的**：多签发第 2 项 `setMarket`（`OMCStaking.market()` 现在还是零地址，
不做的话任务失败的罚没退款路径 revert）。calldata 已经由
`node contracts/tools/safe-tx-calldata.cjs` 打好并内置了市场地址。

> 部署用的是 EOA B（`~/.omc-keys/treasury-b.key`）——用户 12-20 拍板复用，
> 因为交接逻辑一样，交接完 B 对市场合约没有任何权力。

### 3.3 计算页切主网口径

`website/compute.html` 现在整页是测试网口径：「Phase 1 — Requester side on
testnet」「Testnet only」「BNB Smart Chain Testnet · Chain 97」「Jobs settle
in tOMC」，以及 `website/assets/js/compute-core.js` 顶部的配置块
（chainId 97 / rpc / explorer / token / staking / market 六个地址）。

市场合约已部署，这些都要切：链 ID 改 56、RPC 改主网、explorer 改
bscscan.com、token 改 `0x1957Fbbe…`、staking 改 `0x4349e401…`、market 改
`0x996289D0…`，并同步中英两版文案与 i18n 字典（`website/assets/js/lang/en.js`、
`zh.js`）。

**另外**：测试网的「Claim test tOMC」水龙头按钮在主网没有对应合约（那个
faucet 是 tOMC 代币上的功能，主网 OMC 没有），按钮与相关说明要一起处理，
不能留一个点了会失败的入口。

**注意**：这一项不是把「Testnet」换成「Mainnet」就完事。测试网那句
「tOMC 和 tBNB 没有货币价值，���不要往这些地址发真钱」的免责，在主网页面
上必须换掉——主网上发过去的就是真钱。改口径时按主网实际规则重写，不要
留着测试网的免责声明。

---

## 4. 1 月 1 日（TGE 当天）

- **00:00 UTC 领取窗口开启**（`claimOpen = 1798761600`）。合约里没有
  关闭时间——窗口开多久由池子决定，池子空了就是结束。
- **用户亲自实测一次完整领取**：0.01 BNB/份手续费、60/40 分到两个多签、
  领取后 `claimed[wallet]` 增加、同一地址第二次领取应 revert。
- 领取页要能实际跑通：approve + claim 两步。

---

## 5. 私钥与数据库

| 东西 | 位置 | 规则 |
|---|---|---|
| 空投托管方私钥（EOA B） | `~/.omc-keys/treasury-b.key` | 只在本机，绝不进对话、绝不进仓库 |
| 生产数据库连接串 | `~/.omc-keys/database-url.txt` | 同上 |
| 主网部署者私钥 | 不再需要 —— 市场合约 12-20 已用 EOA B 部署完并交权 | （无） |
| Safe 三把私钥（A/B/C） | 用户自己保管 | 从不上机器 |

`~/.omc-keys/` 和 `~/.omc-pat` 都在 `.gitignore` 里。

---

## 6. 一句话版

```
结算推荐 → 冻结台账 → 导出建树 → 轮换链上 root → 发布（同一个 commit）
                                              ↑
                        多签三笔：setAirdrop / setMarket / approve+fundRewards
```
