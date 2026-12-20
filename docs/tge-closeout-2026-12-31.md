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
| `OMCComputeMarket` | ❌ 主网未部署（驱动器已备好，15/15 EVM 演练通过） |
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

打印 calldata：

```bash
node contracts/tools/safe-tx-calldata.cjs --market 0x<市场地址> --funding 5000000
```

| # | 交易 | 目的 | 不做的后果 |
|---|---|---|---|
| 1 | `OMCReferral.setAirdrop(0x0A25dfe1…)` | 让 OMB 推荐奖励能问 `claimed(wallet) > 0` | 槽是 0 地址，推荐奖励路径全部 revert |
| 2 | `OMCStaking.setMarket(<市场地址>)` | 注册算力市场 | 任务失败的罚没路径 revert，买家拿不到退款 |
| 3 | `OMCToken.approve(staking, N)` + `OMCStaking.fundRewards(N)` | 质押奖励池注资 | 没有这笔钱，质押奖励一分发不出 |

**第 3 项的金额由用户定。** 已发布的曲线是年 1,000 万 OMC，池子里的钱是
唯一能付奖励的钱——池子欠着只会压低赔付上限，不会动到质押本金。

---

## 3. 12-31 之前可以先做完的（不依赖冻结）

### 3.1 部署 `OMCComputeMarket`（stage 3）

驱动器已备好，演练通过，31 号当天跑一条命令即可：

```bash
# 编译
NODE_PATH=db/node_modules node contracts/tools/compile-market.cjs

# 演练
NODE_PATH=db/node_modules \
OMC_SAFE_PROTOCOL=0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4 \
OMC_SAFE_TREASURY=0x033491551A29929Ece160a8156C6D89FF5E90A3b \
  node contracts/tools/deploy-market-mainnet.cjs --dry-run

# 部署（需要主网部署者私钥）
OMC_MAINNET_DEPLOYER_KEY="$(cat ~/.omc-deployer-key)" \
NODE_PATH=db/node_modules \
OMC_SAFE_PROTOCOL=0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4 \
OMC_SAFE_TREASURY=0x033491551A29929Ece160a8156C6D89FF5E90A3b \
  node contracts/tools/deploy-market-mainnet.cjs --deploy
```

部署完还需要多签发第 2 项 `setMarket`。

> 注意：主网部署者私钥（`0x95Fd16d3…006b9`）**不在本机**。如果找不到，
> 可以复用 EOA B 部署（它的 owner 交接逻辑一样），但那样 EOA B 会短暂
> 持有市场合约的 owner，交接完就没有了。

### 3.2 BscScan 验证市场合约源码

source key 必须是裸文件名 `OMCComputeMarket.sol`（不是路径）——metadata
hash 绑定的。

```bash
node contracts/tools/verify-bscscan.cjs --only OMCComputeMarket
```

### 3.3 计算页切主网口径

`website/compute.html` 现在整页是测试网口径：「Phase 1 — Requester side on
testnet」「Testnet only」「BNB Smart Chain Testnet · Chain 97」「Jobs settle
in tOMC」，以及 `website/assets/js/compute-core.js` 顶部的配置块
（chainId 97 / rpc / explorer / token / staking / market 六个地址）。

主网市场部署完之后这些都要切：链 ID 改 56、RPC 改主网、explorer 改
bscscan.com、token 改 `0x1957Fbbe…`、staking 改 `0x4349e401…`、market 改
新地址，并同步中英两版文案与 i18n 字典（`website/assets/js/lang/en.js`、
`zh.js`）。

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
| 主网部署者私钥 | `~/.omc-deployer-key`（**当前缺失**） | 需要时用户自己放 |
| Safe 三把私钥（A/B/C） | 用户自己保管 | 从不上机器 |

`~/.omc-keys/` 和 `~/.omc-pat` 都在 `.gitignore` 里。

---

## 6. 一句话版

```
结算推荐 → 冻结台账 → 导出建树 → 轮换链上 root → 发布（同一个 commit）
                                              ↑
                        多签三笔：setAirdrop / setMarket / approve+fundRewards
```
