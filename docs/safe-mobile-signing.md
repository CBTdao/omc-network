# 手机端 Safe 批次填表清单

TokenPocket / Trust 内置浏览器里打开的 Safe 网页版，Transaction Builder 的
每一格都照这张表填。**顺序不能换**。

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
| value (uint256) | `5000000` |

→ 点 **Add new transaction**

### 第 4 笔 — OMCStaking.fundRewards

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Enter ABI | `abi-OMCStaking.json` 的内容（和第 2 笔同一个） |
| To Address | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Value (BNB) | `0` |
| Contract Method Selector | `fundRewards` |
| amount (uint256) | `5000000` |

→ 点 **Add new transaction**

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

**A. 桌面浏览器**（推荐）——同样的 Transaction Builder，把
`contracts/deployments/safe-batch-funding.json` 拖进去就行，四笔带函数名一次成型。

**B. 用「导入文件」按钮**——Transaction Builder 首页有
`Drag and drop a JSON file or choose a file`。手机浏览器也能点 `choose a file`
选文件，但前提是那个 JSON 已经在手机里（先发给自己或存到下载目录）。

两条路产出的是同一批 calldata，不会走样。
