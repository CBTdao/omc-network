# 手机端 Safe 批次签批指南

> **手机上只有两件事：打开一个网页，点一次「签名」。**
> 不用进 Safe App，不用填 calldata，不用建批次。
>
> 打开 <https://omc.network/tools/safe-sign> →
> 点 **Sign with my wallet** → 钱包里确认 → 页面显示「签名已记录」。
> 完。

---

## 这批交易是什么

一笔 MultiSend 批次，把四笔 owner 权限的调用一次做完：

| # | 调用 | 目的 |
|---|---|---|
| 1 | `OMCReferral.setAirdrop(0x0A25dfe1…)` | 让 OMB 推荐奖励能判断「被邀请人已领取」 |
| 2 | `OMCStaking.setMarket(0x996289D0…)` | 注册算力市场（任务失败罚没路径依赖它） |
| 3 | `OMCToken.approve(staking, 5000000)` | 给质押合约授权额度 |
| 4 | `OMCStaking.fundRewards(5000000)` | 质押奖励池注资 500 万 OMC |

顺序不能动：`approve` 必须在 `fundRewards` 之前，否则第 4 笔必然
revert（`OMC: insufficient allowance`）。

- 多签地址：`0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4`（Safe 1.3.0，2-of-3）
- 交易 id：`0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814`
- 当前状态：**1/2 已签**（owner B 已签），等另一位 owner 补上第二把

---

## 路径 0：点一次签名（推荐）

### 为什么不是 Safe App

Safe App 在钱包内置浏览器里加载一个很大的包、连好几个服务，在手机上
经常卡到点不动。这个页面是本站自己的一个静态文件：一个框架都没有，
批次内容已经写死在页面里，**只做一件事**——

1. 让钱包对这一批的确切摘要签一次名；
2. 把签名交给 Safe Transaction Service。

第 2 步不需要登录、不需要 API key：交易服务自己会拿链上的 owner 列表
核对签名者是不是 owner、签名对不对 safeTxHash。对得上就收。

### 为什么这样签出来的名字，链上认

Safe 1.3.0 用 EIP-712 算 safeTxHash，它的域**只有 chainId 和 Safe 地址**，
没有 name、没有 version：

```
keccak256("EIP712Domain(uint256 chainId,address verifyingContract)")
```

钱包的 `eth_signTypedData_v4` 拿到完全一样的域，算出来的摘要就是同一个
摘要——摘要由合约定死，不由钱包定。我们实测过两件事：

- 页面内联的那份 typed data，用 ethers 独立复算出的摘要 =
  `0xc8a72fd4059ad6b21d3fda691fc238383de22edc50cacd62594e894e69cbd814`
- 这个值 = 链上 Safe 自己 `getTransactionHash()` 返回的值

**逐字符相同。** 所以钱包签出来的 EIP-712 签名，链上直接认（v=27/28 走
Safe 的裸 `ecrecover` 分支）。

### 你要做的

1. 用 TP 钱包（或任何 BSC 钱包）的**内置浏览器**打开
   <https://omc.network/tools/safe-sign>
   —— TP 里可以直接在地址栏贴网址。
2. 页面会显示这批的四笔调用、多签地址、需要的签名数、交易 id。
   **核对一下交易 id** 和上面那串一致。
3. 点 **Sign with my wallet**。
4. 钱包弹出签名请求，确认。
5. 页面变成绿色「Signature recorded」，并显示当前是几比几。

> 这一步**不花钱**。签的是名，不是转账。页面本身也不碰钱——
> 它只是把签名递给交易服务。

### 签名之后

凑够 2 把之后，任何一个 owner 都可以执行上链。**gas 由点 Execute 的
那个钱包付**，执行前那个钱包里留一点 BNB（几毛钱够）。

owner B 钱包里现在有 0.0298 BNB，够这一笔。

### 验收

```bash
node contracts/tools/verify-safe-batch.cjs
```

四项应全 PASS：`referral.airdrop()` → `0x0A25…`、`staking.market()` →
`0x9962…`、`rewardLiquidity == 5000000`、余额与 allowance 对得上。

---

## 路径 1：TP 钱包内建的多签队列（试试看）

TP 钱包的多签本身是基于 Gnosis Safe 的（官方帮助文档和 KeyPal 的教程都
这么写），把多签地址导进 TP 之后，TP 会自己读链上的 owner 列表和阈值。

**所以这条路径可能是通的**：TP 的「多签队列」里如果能看到这笔
`Batch · 4 actions`，那在 TP 里点它、签名、确认就行，比网页还快。

这个提案已经满足在第三方钱包里可见的前提：

- 它在 Safe Transaction Service 里已经是 `trusted=true`（有第一把签名
  才会有这个状态，免签提案是所有人都看不见的）
- 它在默认的待处理列表接口里读得到（`?executed=false` 和 `?trusted=true`
  都返回它）

但有一处没法从服务端证明：**TP 的队列到底读哪个服务**。TP 的接口是
IP 白名单的，从我们这边探测全部被挡（`403 Your IP is not allowed`），
所以只能你在手机上翻一眼队列才知道。

**结论**：TP 队列里看到 → 在 TP 里签，最省事；看不到 → 用上面的网页，
一样两下。

---

## 路径 2：Safe App（兜底）

万一前两条都不顺，Safe App 还在，提案也已经躺在它的队列里：

1. 打开 <https://app.safe.global>，切到 **BNB Chain**。
2. **Pending transactions** 里那笔 **Batch**（4 actions，1/2）。
3. 点 **Confirm**，钱包里确认。第一个 owner 签完显示 `2/2`。
4. 任意一个 owner 点 **Execute** 上链。

> Safe App 在 TP 内置浏览器里很卡。真卡到动不了，就别在那个标签页里
> 硬耗——换路径 0 的网页，两下就完。

---

## 路径 3：自己看一遍 calldata（备选）

如果你想在手机上逐笔手填，下面是完整填表清单。**顺序不能换**。

### 0. 先把 Cookie 弹窗关掉

弹窗上有两个绿按钮：`Accept all` 和 `Save settings`。**点 `Save settings`**
（左边那个），只保留 Necessary 勾选、把 Beamer 和 Analytics 取消勾选。

### 1. 为什么用这一套填法（重要）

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

### 填法 A（推荐）：选函数名，字段可读

`Enter ABI` 格里粘贴对应的 ABI（三个文件在 `contracts/deployments/mobile/`），
然后在 `Contract Method Selector` 下拉里选函数名，参数按表填。

#### 第 1 笔 — OMCReferral.setAirdrop

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x849195E35B62558436644262B568C3D1F9249Dc0` |
| Enter ABI | `abi-OMCReferral.json` 的内容 |
| To Address | `0x849195E35B62558436644262B568C3D1F9249Dc0` |
| Value (BNB) | `0` |
| Contract Method Selector | `setAirdrop` |
| newAirdrop (address) | `0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6` |

→ 点 **Add new transaction**

#### 第 2 笔 — OMCStaking.setMarket

| 格 | 填什么 |
|---|---|
| Enter Address or ENS Name | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Enter ABI | `abi-OMCStaking.json` 的内容 |
| To Address | `0x4349e4011425Bcc68582021E848f75368cFe4287` |
| Value (BNB) | `0` |
| Contract Method Selector | `setMarket` |
| m (address) | `0x996289D03FDFC945CaEfD914378183BdFAFa14FB` |

→ 点 **Add new transaction**

#### 第 3 笔 — OMCToken.approve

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

#### 第 4 笔 — OMCStaking.fundRewards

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

### 填法 B：直接贴 hex（ABI 拉不下来时用）

把 `Custom data` 开关**打开**，`Enter ABI` 留空，然后在 `Data (Hex encoded)`
格里贴对应的 hex。

#### 第 1 笔

- Enter Address or ENS Name: `0x849195E35B62558436644262B568C3D1F9249Dc0`
- To Address: `0x849195E35B62558436644262B568C3D1F9249Dc0`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x72820dbc0000000000000000000000000a25dfe1df62c457c94f8656b552341c0b5b62b6
  ```

#### 第 2 笔

- Enter Address or ENS Name: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- To Address: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x6dcea85f000000000000000000000000996289d03fdfc945caefd914378183bdfafa14fb
  ```

#### 第 3 笔

- Enter Address or ENS Name: `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`
- To Address: `0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x095ea7b30000000000000000000000004349e4011425bcc68582021e848f75368cfe42870000000000000000000000000000000000000000000422ca8b0a00a425000000
  ```

#### 第 4 笔

- Enter Address or ENS Name: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- To Address: `0x4349e4011425Bcc68582021E848f75368cFe4287`
- Value (BNB): `0`
- Data (Hex encoded):
  ```
  0x93707a190000000000000000000000000000000000000000000422ca8b0a00a425000000
  ```

---

### 2. 四笔加完之后

1. 列表里应该有 4 笔，顺序就是上面 1→4。
2. 点 **Create Batch**。
3. 核对页面：确认 `approve` 在 `fundRewards` **前面**。顺序错了就回去重填。
4. 点 **Send Batch**。
5. 弹出确认页，核对链是 **BNB Chain**（chainId 56），点创建。

### 3. 签名

Safe 是 2-of-3，所以要两把钥匙：

- 用 owner 钱包在钱包里签名（TokenPocket / MetaMask / 任何能签 BSC 的钱包）。
- 凑齐 2 个签名后，任意一把点 Execute。

**Safe 自己没有 BNB，gas 由提交交易的那个钱包付**——执行前那个钱包里留一点 BNB。

### 4. 验收

签完执行后跑：

```bash
node contracts/tools/verify-safe-batch.cjs
```

四项应全 PASS：`referral.airdrop()` 指向 `0x0A25…`、`staking.market()` 指向
`0x9962…`、`rewardLiquidity == 5000000`、余额与 allowance 对得上。

---

## 桌面浏览器（备选）

同样的 Transaction Builder，把 `contracts/deployments/safe-batch-funding.json`
拖进去就行，四笔带函数名一次成型。**或者直接用手机上的签名页**
（<https://omc.network/tools/safe-sign>）——桌面上打开也一样，浏览器有
任意 BSC 钱包扩展就行。

---

## 自己重建这份待签提案（需要时）

```bash
# 1. 组装 + 自检 + 从链上 Safe 取哈希 + 用 owner B 的钥匙签第一把
node contracts/tools/propose-safe-batch-signed.cjs --dry-run
node contracts/tools/propose-safe-batch-signed.cjs --key-file ~/.omc-keys/treasury-b.key

# 2. 重建手机签名页（顺带核对哈希与链上一致）
node contracts/tools/build-safe-sign-page.cjs
node contracts/tools/build-safe-sign-page.cjs --check
```

复算 safeTxHash（离线，与链上对拍）：

```bash
node contracts/tools/cross-check-safe-hash.cjs
```

> 私钥只走本地文件路径或环境变量，不进对话、不进仓库。

---

## 用第二把 owner 私钥跑完全程（不用再碰手机）

owner A `0x8964849D…2ca7` 或 owner C `0xDfe97289…eCf1` 的私钥只要有一把
落到本机文件里，这批就能一次跑完——签名、凑齐 2/2、上链执行，全程不经
Safe 网页、不经 TP、不用点任何按钮。

三条命令：

```bash
# 1. 体检：这把钥匙是不是 owner？余额够不够付 gas？签过没有？
#    只读，不签不发，私钥不打印
node contracts/tools/check-owner-key.cjs --key-file ~/.omc-keys/owner-a.key

# 2. 先看一遍将要发生什么，不发交易
node contracts/tools/execute-safe-batch.cjs --key-file ~/.omc-keys/owner-a.key --dry-run

# 3. 真的执行
node contracts/tools/execute-safe-batch.cjs --key-file ~/.omc-keys/owner-a.key
```

第 1 步必须先跑。它会在这些情况直接停住，而不是浪费一次链上尝试：

- 钥匙控制的地址不在三个 owner 里（导错账户了）
- 这个 owner 已经签过这一批（同一把签名不计入门槛）
- 账户余额是 0（签得了，但付不了 gas——换个账户发交易即可）

第 3 步执行前会用合约自己的 `checkNSignatures` 做一次 eth_call 预检，
签名字节序或 owner 排序不对会当场拒绝，不会发出一笔失败交易。

执行完核对链上终态：

```bash
node contracts/tools/verify-safe-batch.cjs
```

---

## 手机签名页读到的信息（不要跳过）

`https://omc.network/tools/safe-sign` 在你点签名前会显示三件事：

1. **Your wallet is using** —— 钱包当前连的账户
2. **Accounts in this wallet** —— 钱包里所有账户，并标出哪个能签
3. **Owners who can sign** —— 三个 owner 的完整地址 + 各自签没签

如果显示的账户不是 owner，页面会在签之前拦住（"not an owner"），不会白签。
TP 钱包里如果有多账户，切到上面标着 "can sign this batch" 的那个。

> 页面已实测两种签名形式都能识别签名人：typed data 裸签（v=27/28）与
> eth_sign 前缀签（v=31/32），并在本地反解出签名人后才提交给服务端。

---

## 相关工具

| 文件 | 干什么 |
|---|---|
| `contracts/tools/build-safe-sign-page.cjs` | 生成手机签名页 + 核对摘要与链上一致 |
| `contracts/tools/propose-safe-batch-signed.cjs` | 组装批次 + 回环自检 + 取哈希 + 推带签名的待签提案 |
| `contracts/tools/check-owner-key.cjs` | 私钥体检：是不是 owner、有没有 BNB、签过没有（只读，不签不发） |
| `contracts/tools/execute-safe-batch.cjs` | 用第二把 owner 私钥签 + 凑齐 2/2 + 上链执行 |
| `contracts/tools/prove-safe-batch-local.cjs` | 本地真链端到端演练（部署真实 Safe/合约并执行） |
| `contracts/tools/cross-check-safe-hash.cjs` | safeTxHash 离线复算 vs 链上取值对拍 |
| `contracts/tools/check-safe-batch.cjs` | 检查批次文件能被 Safe 正确识别 |
| `contracts/tools/verify-safe-batch.cjs` | 执行之后核对链上终态 |
| `website/tools/safe-sign.html` | 生成出来的手机签名页（产物，勿手改） |
