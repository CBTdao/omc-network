# 手机端 Safe 批次签批指南

> **首选路径：批次已经由我组装好、验证好、并推成待签条目了。**
> 手机上要做的只有一件事——**打开 Safe，点签名**。
> 下面这份手填清单是**备选**（万一你更想自己看一遍 calldata），不是必经之路。

---

## 路径 0：手机上只签一次名（推荐）

### 这批交易是什么

一笔 MultiSend 批次，把四笔 owner 权限的调用一次做完：

| # | 调用 | 目的 |
|---|---|---|
| 1 | `OMCReferral.setAirdrop(0x0A25dfe1…)` | 让 OMB 推荐奖励能判断"被邀请人已领取" |
| 2 | `OMCStaking.setMarket(0x996289D0…)` | 注册算力市场（任务失败罚没路径依赖它） |
| 3 | `OMCToken.approve(staking, 5000000)` | 给质押合约授权额度 |
| 4 | `OMCStaking.fundRewards(5000000)` | 质押奖励池注资 500 万 OMC |

顺序不能动：`approve` 必须在 `fundRewards` 之前，否则第 4 笔必然
revert（`OMC: insufficient allowance`）。

### 我已经做完的部分

- **组装**：四笔打包成一笔 MultiSend，用 Safe 1.3.0 的 packed 编码
  （`operation(1) | to(20) | value(32) | len(32) | data`）。
- **回环自检**：把刚生成的字节重新解一遍，四笔逐笔对得上，一个字节不差。
- **端到端演练**：在一次性本地链上部署**真实的** Safe 1.3.0（Safe 官方
  tag `v1.3.0` 源码编译）+ 官方 `MultiSendCallOnly` + 真实 OMCToken/OMCStaking/
  OMCReferral，用两把钥匙按 owner 地址升序签名，经 `Safe.execTransaction`
  真实执行。结果：`status 1`，gas 179491，`rewardLiquidity == 5000000`，
  `market()` / `airdrop()` 已设置，allowance 归零（fundRewards 消耗掉）。
- **哈希对拍**：Safe 1.3.0 用 EIP-712 算 safeTxHash。我按它源码里的算法
  离线复算，与链上 Safe 返回的值**逐字符相同**：
  `0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814`
- **推进待签队列**：用 Safe Queue Service 提交**带一把 owner 签名**的提案，
  safeTxHash `0xc8a72fd4…814`，确认数 `1/2`。Safe App 的 Dashboard 上已经
  能看到它：`Pending transactions → Batch · 4 actions · 1/2`，Audit Log 里
  是 `Created by 0xB3C3…8408` 和 `Signed (1/2) by 0xB3C3…8408`。

> **为什么签名这一步不能省**：Safe App 读的待签队列来自 Safe Queue Service，
> 而 Transaction Service 里的提案只有变成 `trusted` 才会被复制过去 ——
> `trusted` 的判定是「有没有签名」。所以免签提案是一条谁也看不见的提案。
> Queue Service 的接口说明写得很直白：*the first signature determines the
> proposer and can come from a Safe owner*。

复算命令（可随时重跑自证）：

```bash
node contracts/tools/cross-check-safe-hash.cjs
```

### 你要做的

1. 打开 Safe（TP 钱包内置浏览器或 <https://app.safe.global>，
   切到 **BNB Chain** 网络）。
2. 首页右侧 **Pending transactions** 里那笔 **Batch**（4 actions，1/2）
   —— 或者左侧 **Transactions** 标签进去，点它。
3. 点右上角 **Confirm**，钱包里确认。第一个 owner 签完显示 `2/2`。
4. 任意一个 owner 点 **Execute** 上链。

> **gas 谁付**：Safe 自己没有 BNB，**gas 由点 Execute 的那个钱包付**。
> 执行前确认那把钱包里有一点 BNB（几毛钱够）。owner B 钱包里现在有
> 0.0298 BNB，够这一笔。

### 验收

```bash
node contracts/tools/verify-safe-batch.cjs
```

四项应全 PASS：`referral.airdrop()` → `0x0A25…`、`staking.market()` →
`0x9962…`、`rewardLiquidity == 5000000`、余额与 allowance 对得上。

---

## 路径 1：自己看一遍 calldata（备选）

如果你想在手机上手动填，下面是完整填表清单。**顺序不能换**。

## 0. 先把 Cookie 弹窗关掉

弹窗上有两个绿按钮：`Accept all` 和 `Save settings`。**点 `Save settings`**
（左边那个），只保留 Necessary 勾选、把 Beamer 和 Analytics 取消勾选。
点 `Accept all` 也无所谓，只是会多两个统计 cookie。

## 1. 为什么用这一套填法（重要）

Safe 的 Transaction Builder 有一个 `Custom data` 开关（截图里 "New Transaction"
标题右边的那个圆点开关）。**把它打开**，界面会变成：

- `Enter Address or ENS Name` — 合约地址
- `Enter ABI` — ABI JSON
- `To Address` — 同一个合约地址
- `Value (BNB)` — 0
- `Data (Hex encoded)` — **这一格留空**

开了 `Custom data` 之后，Safe 会用你自己给的 hex 编码，**不校验函数名**。
所以 `Enter ABI` 那一格**可以完全不填**——留空时 `abiStatus` 走 NOT_ASKED 分支，
`showNewTransactionForm` 会变成 false，整个表单不显示。

**所以：ABI 必须填。** 填了之后 Safe 才能列出函数名给你选，界面才是可读的。

下面的表是两种填法任选一种。

---

## 填法 A（推荐）：选函数名，字段可读

`Enter ABI` 格里粘贴对应的 ABI（三个文件在 `contracts/deployments/mobile/`），
然后在 `Contract Method Selector` 下拉里选函数名，参数按表填。

### 第 1 笔 — OMCReferral.setAirdrop

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x849195E35B62558436644262B568C3D1F9249Dc0` |
| Enter ABI | `abi-OMCReferral.json` 的内容 |
| To Address | `0x849195E35B62558436644262B568C3D1F9249Dc0` |
| Value (BNB) | `0` |
| Contract Method Selector | `setAirdrop` |
| newAirdrop (address) | `0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6` |

→ 点 **Add new transaction**

### 第 2 笔 — OMCStaking.setMarket

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Enter ABI | `abi-OMCStaking.json` 的内容 |
| To Address | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Value (BNB) | `0` |
| Contract Method Selector | `setMarket` |
| m (address) | `0x996289D03FDFC945CaEfD914378183BdFAFa14FB` |

→ 点 **Add new transaction**

### 第 3 笔 — OMCToken.approve

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` |
| Enter ABI | `abi-OMCToken.json` 的内容 |
| To Address | `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B` |
| Value (BNB) | `0` |
| Contract Method Selector | `approve` |
| spender (address) | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| value (uint256) | `5000000000000000000000000` |

→ 点 **Add new transaction**

### 第 4 笔 — OMCStaking.fundRewards

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Enter ABI | `abi-OMCStaking.json` 的内容（和第 2 笔同一个） |
| To Address | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Value (BNB) | `0` |
| Contract Method Selector | `fundRewards` |
| amount (uint256) | `5000000000000000000000000` |

→ 点 **Add new transaction**

> **金额单位**：`uint256` 收的是**最小单位**。500 万 OMC = 18 位小数，
> 所以填 `5000000000000000000000000`（25 个零）。填 `5000000` 会变成
> 0.000000000005 OMC，钱池等于没注。

---

## 填法 B：直接贴 hex（ABI 拉不下来时用）

把 `Custom data` 开关**打开**，`Enter ABI` 留空，然后在 `Data (Hex encoded)`
格里贴对应的 hex。

### 第 1 笔

- Enter Address or ENS Name: `0x849195E35B62558436644262B568C3D1F9249Dc0`
- To Address: `0x849195E35B62558436644262B568C3D1F9249Dc0`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x72820dbc0000000000000000000000000a25dfe1df62c457c94f8656b552341c0b5b62b6
  ```

### 第 2 笔

- Enter Address or ENS Name: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- To Address: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x6dcea85f000000000000000000000000996289d03fdfc945caefd914378183bdfafa14fb
  ```

### 第 3 笔

- Enter Address or ENS Name: `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`
- To Address: `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x095ea7b30000000000000000000000004349e4011425bcc68582021e848f75368cfe42870000000000000000000000000000000000000000000422ca8b0a00a425000000
  ```

### 第 4 笔

- Enter Address or ENS Name: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- To Address: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x93707a190000000000000000000000000000000000000000000422ca8b0a00a425000000
  ```

---

## 2. 四笔加完之后

1. 列表里应该有 4 笔，顺序就是上面 1→4。
2. 点 **Create Batch**。
3. 核对页面：确认 `approve` 在 `fundRewards` **前面**。顺序错了就回去重填。
4. 点 **Send Batch**。
5. 弹出确认页，核对链是 **BNB Chain**（chainId 56），点创建。

## 3. 签名

Safe 是 2-of-3，所以要两把钥匙：

- 用 owner 钱包在钱包里签名（TokenPocket / MetaMask / 任何能签 BSC 的钱包）。
- 凑齐 2 个签名后，任意一把点 Execute。

**Safe 自己没有 BNB，gas 由提交交易的那个钱包付**——执行前那个钱包里留一点 BNB。

## 4. 验收

签完执行后跑：

```bash
node contracts/tools/verify-safe-batch.cjs
```

四项应全 PASS：`referral.airdrop()` 指向 `0x0A25…`、`staking.market()` 指向
`0x9962…`、`rewardLiquidity == 5000000`、余额与 allowance 对得上。

---

## 手机上更省事的做法

如果上面四格填着麻烦，还有两条路：

**A. 桌面浏览器**——同样的 Transaction Builder，把
`contracts/deployments/safe-batch-funding.json` 拖进去就行，四笔带函数名一次成型。

**B. 用「导入文件」按钮**——Transaction Builder 首页有
`Drag and drop a JSON file or choose a file`。手机浏览器也能点 `choose a file`
选文件，但前提是那个 JSON 已经在手机里（先发给自己或存到下载目录）。

两条路产出的是同一批 calldata，不会走样。

---

## 自己重建这份待签提案（需要时）

```bash
# 1. 组装 + 自检 + 从链上 Safe 取哈希（不发送任何东西）
node contracts/tools/propose-safe-batch.cjs --dry-run

# 2. 推成待签队列条目（需要一枚交易服务 key）
SAFE_TX_SERVICE_KEY=... node contracts/tools/propose-safe-batch.cjs \
  --propose --sender 0xB3C388B7ddCa2b6c53F244Ff09529E62cfe68408
```

`--sender` 填 Safe 的任一 owner 地址。交易服务 key 在
<https://app.safe.global/settings/api-keys> 免费申请。

这个工具**不签名、不发交易、不碰私钥**——它只在队列里放一条待签记录，
动 token 需要两个 owner 各自确认。

## 相关工具

| 文件 | 干什么 |
|---|---|
| `contracts/tools/propose-safe-batch.cjs` | 组装批次 + 回环自检 + 取哈希 + 推待签提案 |
| `contracts/tools/prove-safe-batch-local.cjs` | 本地真链端到端演练（部署真实 Safe/合约并执行） |
| `contracts/tools/cross-check-safe-hash.cjs` | safeTxHash 离线复算 vs 链上取值对拍 |
| `contracts/tools/check-safe-batch.cjs` | 检查批次文件能被 Safe 正确识别 |
| `contracts/tools/verify-safe-batch.cjs` | 执行之后核对链上终态 |
