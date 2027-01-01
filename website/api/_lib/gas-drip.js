/**
 * Gas top-up ("gas drip") for marginal claimers.
 *
 * OMCInstantClaim requires msg.value == 0.01 BNB per entry, and gas is paid
 * on top. A wallet holding exactly the fee therefore cannot send the claim
 * transaction at all — the node rejects it for insufficient balance no matter
 * how little gas it needs. This module lets the operator top up a fixed dust
 * amount from the ops hot wallet so those wallets can complete the claim
 * themselves.
 *
 * Policy (deliberate):
 *  - Only wallets holding >= the per-entry fee get a drip. Below that we would
 *    be funding the fee itself, which is a giveaway, not a gas top-up.
 *  - Wallets above the window can just claim and get NOT_NEEDED.
 *  - The wallet must have something claimable (same ticketFor gate the claim
 *    button uses; USE_LEGACY frozen-tree wallets count too).
 *  - One drip per address ever (unique row), five per IP per day.
 *  - The sybil economics stay intact: every claimed wallet still locks its
 *    0.01 BNB fee into the contract. The drip only sells gas at a small loss
 *    to whoever is already willing to pay the fee.
 */
const { ethers, Wallet, JsonRpcProvider } = require("ethers");

const CHAIN_ID = 56;
const RPCS = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-dataseed.binance.org",
  "https://bsc-rpc.publicnode.com",
];
/* Must match instant-claim.js FEE_PER_ENTRY. */
const FEE_PER_ENTRY = 10n ** 16n;            // 0.01 BNB
/* Fixed dust per drip: covers a 21k-gas transfer at 3 gwei many times over,
   with head room for BSC gas spikes. */
const DRIP_WEI = 5n * 10n ** 14n;            // 0.0005 BNB
/* A wallet inside [FEE, FEE + NEED_MARGIN) cannot send a claim tx. */
const NEED_MARGIN = 10n ** 15n;              // 0.001 BNB
const OPS_WALLET = "0x4149d6e4221dde785237f9a378c93dc8a314ced0";
const GAS_LIMIT = 21000;
const GAS_PRICE_WEI = 3n * 10n ** 9n;        // 3 gwei, BSC floor price
const IP_DAILY_CAP = 5;

const providers = new Map();
function getProvider(url) {
  const u = url || RPCS[0];
  if (!providers.has(u)) {
    const p = new JsonRpcProvider(u, CHAIN_ID, { staticNetwork: true });
    p.disableCcipRead = true;
    providers.set(u, p);
  }
  return providers.get(u);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("RPC timeout")), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

const RPC_TIMEOUT_MS = 6000;
async function readChain(fn) {
  let lastErr = null;
  for (const url of RPCS) {
    try {
      return await withTimeout(fn(getProvider(url)), RPC_TIMEOUT_MS);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("RPC unavailable");
}

/* The drip wallet is pinned to the ops hot wallet: the environment key must
   be that exact address, mirroring how the ticket signer is pinned. */
let dripWallet = null;
function getDripWallet() {
  if (dripWallet !== null) return dripWallet;
  const raw = (process.env.GAS_DRIP_KEY || "").trim();
  const key = /^0x/i.test(raw) ? raw : raw ? "0x" + raw : "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) { dripWallet = false; return null; }
  const w = new Wallet(key);
  dripWallet = w.address.toLowerCase() === OPS_WALLET ? w : false;
  return dripWallet || null;
}

function isConfigured() {
  return Boolean(getDripWallet());
}

/* UTC+8 calendar day, matching the airdrop day_key convention. */
function dayKeyUTC8(date) {
  const ms = (date instanceof Date ? date.getTime() : Date.now()) + 8 * 3600 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Decide and (if warranted) execute a gas drip for one wallet.
 * Returns { ok:true, txHash, amountWei } or { ok:false, code }.
 */
async function maybeDrip(pool, address, ipHash) {
  const addr = ethers.getAddress(address);
  const w = getDripWallet();
  if (!w) return { ok: false, code: "DRIP_UNAVAILABLE" };

  const bal = await readChain((p) => p.getBalance(addr));
  if (bal < FEE_PER_ENTRY) return { ok: false, code: "INSUFFICIENT_FOR_FEE" };
  if (bal >= FEE_PER_ENTRY + NEED_MARGIN) return { ok: false, code: "NOT_NEEDED" };

  /* The wallet must actually be able to claim something. */
  const { ticketFor } = require("./instant-claim");
  const t = await ticketFor(pool, addr).catch(() => null);
  const claimable = t && (t.ok || t.code === "USE_LEGACY");
  if (!claimable) return { ok: false, code: "NOT_ELIGIBLE" };

  const day = dayKeyUTC8();
  const ip = String(ipHash || "");

  /* Per-IP daily cap first, so a capped IP does not burn other wallets' one
     and only lifetime drip. */
  const ipCount = await pool.query(
    "select count(*)::int n from airdrop_gas_drips where ip_hash = $1 and day_key = $2",
    [ip, day]
  );
  if (Number(ipCount.rows[0].n) >= IP_DAILY_CAP) return { ok: false, code: "RATE_LIMITED" };

  /* The unique address constraint is the lifetime cap. */
  try {
    await pool.query(
      "insert into airdrop_gas_drips (address, day_key, ip_hash, amount_wei) values ($1, $2, $3, $4)",
      [addr.toLowerCase(), day, ip, DRIP_WEI.toString()]
    );
  } catch (err) {
    if (err && err.code === "23505") return { ok: false, code: "ALREADY_DRIPPED" };
    throw err;
  }

  try {
    const tx = await withTimeout(
      w.connect(getProvider(RPCS[0])).sendTransaction({
        to: addr,
        value: DRIP_WEI,
        gasLimit: GAS_LIMIT,
        gasPrice: GAS_PRICE_WEI,
      }),
      20000
    );
    await pool.query(
      "update airdrop_gas_drips set tx_hash = $1 where address = $2",
      [tx.hash, addr.toLowerCase()]
    );
    return { ok: true, txHash: tx.hash, amountWei: DRIP_WEI.toString() };
  } catch (err) {
    /* Broadcast failed: free the lifetime slot so the wallet can retry later
       instead of being blocked forever by a row with no transaction. */
    await pool.query("delete from airdrop_gas_drips where address = $1", [addr.toLowerCase()]).catch(() => {});
    console.error("gas drip send failed", err && err.message);
    return { ok: false, code: "SEND_FAILED" };
  }
}

module.exports = {
  FEE_PER_ENTRY, DRIP_WEI, NEED_MARGIN, OPS_WALLET, IP_DAILY_CAP,
  dayKeyUTC8, isConfigured, maybeDrip,
};
