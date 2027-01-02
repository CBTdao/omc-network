/**
 * EIP-712 registration tickets for OMCRegistration (new allocation cohort).
 *
 * The frozen Merkle tree (OMCAirdrop) and OMCInstantClaim stay authoritative
 * for their cohorts; wallets with legacy eligibility are directed to the
 * one-step claim path (USE_LEGACY). Everyone else can register 1–100 entries
 * (0.01 BNB per entry) in this batch with a signed ticket, with the OMC held
 * in the contract until the protocol Safe settles the unified distribution.
 *
 * The server never holds user funds and never broadcasts a payout; the signer
 * key can only authorise entries, never move pool tokens or fees.
 */
const { ethers, Wallet, JsonRpcProvider } = require("ethers");
const LEDGER = require("./ledger.generated");

const CONTRACT = "0x997E10Cf33e53ED5F1b90cF1fd3C9bD9CA72496f";
const OMC = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
const CHAIN_ID = 56;
const RPCS = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-dataseed.binance.org",
  "https://bsc-rpc.publicnode.com",
];
const NAME = "OMC Allocation Registration";
const VERSION = "1";
const MIN_ENTRIES = 1;
const MAX_ENTRIES_PER_WALLET = 100;
const MAX_ENTRIES_TOTAL = 10000;
const REGISTRATION_CLOSE = 1806681599; // 2027-04-02 23:59:59 UTC+8
const FEE_PER_ENTRY = 10n ** 16n;      // 0.01 BNB
const PER_ENTRY_OMC = 20;
const SIGNER_ADDR = "0x4149d6e4221dde785237f9a378c93dc8a314ced0";

const TYPES = {
  Register: [
    { name: "wallet", type: "address" },
    { name: "entries", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

const ABI = [
  "function nonces(address) view returns (uint256)",
  "function registered(address) view returns (uint256)",
  "function totalRegistered() view returns (uint256)",
];
const OMC_ABI = ["function balanceOf(address) view returns (uint256)"];
const OMC_UNIT = 10n ** 18n;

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

async function readChain(fn) {
  let lastErr = null;
  for (const url of RPCS) {
    try { return await withTimeout(fn(getProvider(url)), 6000); }
    catch (err) { lastErr = err; }
  }
  throw lastErr || new Error("RPC unavailable");
}

let signer = null;
function getSigner() {
  if (signer) return signer;
  const key = process.env.INSTANT_CLAIM_SIGNER_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key.trim())) return null;
  const w = new Wallet(key.trim());
  if (w.address.toLowerCase() !== SIGNER_ADDR) return null;
  signer = w;
  return signer;
}

function domain() {
  return { name: NAME, version: VERSION, chainId: CHAIN_ID, verifyingContract: CONTRACT };
}

function batchStatus() {
  return {
    open: Math.floor(Date.now() / 1000) <= REGISTRATION_CLOSE,
    closeAt: REGISTRATION_CLOSE,
    maxEntriesPerWallet: MAX_ENTRIES_PER_WALLET,
    maxEntriesTotal: MAX_ENTRIES_TOTAL,
    feePerEntry: "0.01",
    perEntryOmc: PER_ENTRY_OMC,
    contract: CONTRACT,
  };
}

/**
 * Build a signed ticket for one wallet.
 * Returns { ok:false, code } on a hard precondition, { ok:true, ... } otherwise.
 */
async function ticketFor(address, requestedEntries) {
  const addr = ethers.getAddress(address);
  const lower = addr.toLowerCase();
  if ((LEDGER.claims || {})[lower]) return { ok: false, code: "USE_LEGACY" };
  const s = getSigner();
  if (!s) return { ok: false, code: "SIGNER_NOT_CONFIGURED" };
  const e = Number(requestedEntries);
  if (!Number.isInteger(e) || e < MIN_ENTRIES || e > MAX_ENTRIES_PER_WALLET) {
    return { ok: false, code: "BAD_ENTRIES" };
  }
  if (Math.floor(Date.now() / 1000) > REGISTRATION_CLOSE) return { ok: false, code: "CLOSED" };

  const [registered, nonce, totalRegistered, poolBalance] = await readChain((p) => {
    const c = new ethers.Contract(CONTRACT, ABI, p);
    const omc = new ethers.Contract(OMC, OMC_ABI, p);
    return Promise.all([
      c.registered(addr), c.nonces(addr), c.totalRegistered(), omc.balanceOf(CONTRACT),
    ]);
  });
  const poolEntries = Number(poolBalance / (BigInt(PER_ENTRY_OMC) * OMC_UNIT));
  const walletRoom = MAX_ENTRIES_PER_WALLET - Number(registered);
  const batchRoom = MAX_ENTRIES_TOTAL - Number(totalRegistered);
  const allowed = Math.max(0, Math.min(walletRoom, batchRoom, poolEntries));
  if (allowed <= 0) return { ok: false, code: "BATCH_FULL" };
  if (e > allowed) return { ok: false, code: "CAP_EXCEEDED", allowed };

  const signature = await s.signTypedData(domain(), TYPES, {
    wallet: addr,
    entries: e,
    nonce: Number(nonce),
  });
  return {
    ok: true,
    contract: CONTRACT,
    wallet: addr,
    entries: e,
    nonce: Number(nonce),
    signature,
    feeWei: (BigInt(e) * FEE_PER_ENTRY).toString(),
    registered: Number(registered),
    batchRemaining: batchRoom,
  };
}

module.exports = {
  CONTRACT, OMC, CHAIN_ID, NAME, VERSION, TYPES, domain,
  MIN_ENTRIES, MAX_ENTRIES_PER_WALLET, MAX_ENTRIES_TOTAL, REGISTRATION_CLOSE,
  batchStatus, ticketFor,
};
