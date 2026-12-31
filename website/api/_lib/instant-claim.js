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
const CHAIN_ID = 56;
const RPC = "https://bsc-dataseed.binance.org";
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

let provider = null;
function getProvider() {
  if (!provider) {
    provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
    provider.disableCcipRead = true;
  }
  return provider;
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
async function ticketFor(pool, address) {
  const addr = ethers.getAddress(address);
  const lower = addr.toLowerCase();
  if ((LEDGER.claims || {})[lower]) return { ok: false, code: "USE_LEGACY" };
  const s = getSigner();
  if (!s) return { ok: false, code: "SIGNER_NOT_CONFIGURED" };
  if (s.address.toLowerCase() !== "0x4149d6e4221dde785237f9a378c93dc8a314ced0") {
    return { ok: false, code: "SIGNER_MISMATCH" };
  }

  const { getStatus } = require("./store");
  const status = await getStatus(pool, addr);
  const earned = Number(status.total || 0);
  if (earned <= 0) return null;

  const c = new ethers.Contract(CONTRACT, ABI, getProvider());
  const [chainInstant, nonce] = await Promise.all([c.instantClaimed(addr), c.nonces(addr)]);
  const claimed = Number(chainInstant);
  const remaining = Math.min(earned - claimed, MAX_ENTRIES - claimed);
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

module.exports = { CONTRACT, CHAIN_ID, NAME, VERSION, TYPES, domain, isConfigured, ticketFor, attachTicket };
