/**
 * EIP-712 claim tickets for OMCInstantClaim (post-freeze registrations).
 *
 * The frozen Merkle tree stays authoritative for the 2,261 wallets in it.
 * Wallets that register after the 2026-12-31 freeze get a signed ticket from
 * this module and call OMCInstantClaim.claim(entries, signature) themselves,
 * paying 0.01 BNB per entry in their own transaction. The server never holds
 * user funds and never broadcasts a payout; the signer key can only authorise
 * entries, never move pool tokens or fees.
 */
const { ethers, Wallet, JsonRpcProvider } = require("ethers");
const LEDGER = require("./ledger.generated");

const CONTRACT = "0xF794d9B2B60746cfEDB86Fe2e56126879349AdD9";
const OMC = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const CHAIN_ID = 56;
/* Public read-only endpoints, tried in order: one slow or flaky node must not
   turn a ticket request into a 503. */
const RPCS = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-dataseed.binance.org",
  "https://bsc-rpc.publicnode.com",
];
const NAME = "OMC Instant Claim";
const VERSION = "1";
const MAX_ENTRIES = 10;
const FEE_PER_ENTRY = 10n ** 16n;               // 0.01 BNB
const PER_ENTRY_OMC = 20;

const TYPES = {
  Claim: [
    { name: "wallet", type: "address" },
    { name: "entries", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

const ABI = [
  "function nonces(address) view returns (uint256)",
  "function instantClaimed(address) view returns (uint256)",
];
const OMC_ABI = ["function balanceOf(address) view returns (uint256)"];
const OMC_UNIT = 10n ** 18n;

/** The instant pool is 100,000 OMC = 5,000 entries; the contract's own
 *  MAX_ENTRIES_TOTAL cannot gate on pool balance, so the ticket issuer must. */
function poolEntriesFromBalance(balanceWei) {
  const cost = BigInt(PER_ENTRY_OMC) * OMC_UNIT;
  return balanceWei > 0n ? Number(balanceWei / cost) : 0;
}

function computeEntries({ earned, claimed, poolBalanceWei }) {
  const poolEntries = poolEntriesFromBalance(poolBalanceWei);
  return {
    poolEntries,
    exhausted: poolEntries <= 0,
    remaining: Math.max(0, Math.min(earned - claimed, MAX_ENTRIES - claimed, poolEntries)),
  };
}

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

const RPC_TIMEOUT_MS = 6000;
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("RPC timeout")), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

/* Run a read against the first RPC that answers in time. */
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

let signer = null;
function getSigner() {
  if (signer) return signer;
  const key = process.env.INSTANT_CLAIM_SIGNER_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key.trim())) return null;
  signer = new Wallet(key.trim());
  return signer;
}

function isConfigured() {
  return Boolean(getSigner());
}

function domain() {
  return { name: NAME, version: VERSION, chainId: CHAIN_ID, verifyingContract: CONTRACT };
}

/**
 * Build a fresh ticket for one wallet.
 * Returns null when nothing is claimable, or { ok:false, code } on a hard
 * precondition (in frozen tree, signer not configured, chain read failed).
 */
async function ticketFor(pool, address, opts) {
  const addr = ethers.getAddress(address);
  const lower = addr.toLowerCase();
  if ((LEDGER.claims || {})[lower]) return { ok: false, code: "USE_LEGACY" };
  const s = getSigner();
  if (!s) return { ok: false, code: "SIGNER_NOT_CONFIGURED" };
  if (s.address.toLowerCase() !== "0x4149d6e4221dde785237f9a378c93dc8a314ced0") {
    return { ok: false, code: "SIGNER_MISMATCH" };
  }

  const { getStatus, ensureInstantEntry } = require("./store");
  /* A wallet that has never registered can still claim in one transaction:
     the claim tx is sent from the wallet and pays 0.01 BNB per entry, which
     proves control of the address. Record today's free entry first so caps
     and the ledger stay identical to a signed registration. */
  let entry = null;
  try {
    entry = await ensureInstantEntry(pool, {
      address: addr,
      referrer: (opts && opts.referrer) || null,
      refCode: (opts && opts.refCode) || null,
      ipHash: opts && opts.ipHash,
    });
  } catch (err) {
    console.error("instant entry failed", err && err.message);
  }
  const status = await getStatus(pool, addr);
  const earned = Number((entry && entry.code === "OK" ? entry.total : status.total) || 0);
  if (earned <= 0) return null;

  const [chainInstant, nonce, poolBalance] = await readChain((p) => {
    const c = new ethers.Contract(CONTRACT, ABI, p);
    const omc = new ethers.Contract(OMC, OMC_ABI, p);
    return Promise.all([
      c.instantClaimed(addr),
      c.nonces(addr),
      omc.balanceOf(CONTRACT),
    ]);
  });
  const { poolEntries, exhausted, remaining } = computeEntries({
    earned,
    claimed: Number(chainInstant),
    poolBalanceWei: poolBalance,
  });
  if (exhausted) return { ok: false, code: "POOL_EXHAUSTED" };
  if (remaining <= 0) return null;

  const signature = await s.signTypedData(domain(), TYPES, {
    wallet: addr,
    entries: remaining,
    nonce: Number(nonce),
  });
  return {
    ok: true,
    contract: CONTRACT,
    wallet: addr,
    entries: remaining,
    nonce: Number(nonce),
    signature,
    feeWei: (BigInt(remaining) * FEE_PER_ENTRY).toString(),
    amountOmc: remaining * PER_ENTRY_OMC,
    poolRemaining: poolEntries,
  };
}

/** Best-effort ticket attached to an entry response; never fails registration. */
async function attachTicket(pool, address) {
  try {
    const t = await ticketFor(pool, address);
    return t && t.ok ? t : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  CONTRACT, OMC, CHAIN_ID, NAME, VERSION, TYPES, domain,
  isConfigured, poolEntriesFromBalance, computeEntries, ticketFor, attachTicket,
};
