/* ============================================================
   Omniverse Compute (OMC) — Site Script
   Nav / reveal animations / clipboard / airdrop participate flow
   ============================================================ */

/* ---------- Mobile nav ---------- */
const burger = document.getElementById("navBurger");
const navLinks = document.getElementById("navLinks");
if (burger && navLinks) {
  burger.addEventListener("click", () => navLinks.classList.toggle("open"));
  navLinks.querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", () => navLinks.classList.remove("open"))
  );
}

/* ---------- Nav dropdowns ----------
   Exactly one panel is open at a time. Hover does NOT open it: with hover AND
   click both bound, a hovered group and a clicked group could stay open
   together and two panels would overlap the hero. */
function closeDrops(except) {
  document.querySelectorAll(".nav-drop.open").forEach((d) => {
    if (d === except) return;
    d.classList.remove("open");
    const b = d.querySelector(".nav-drop-btn");
    if (b) b.setAttribute("aria-expanded", "false");
  });
}
document.querySelectorAll(".nav-drop-btn").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const drop = btn.closest(".nav-drop");
    const willOpen = !drop.classList.contains("open");
    closeDrops(drop);
    drop.classList.toggle("open", willOpen);
    btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".nav-drop")) closeDrops();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDrops();
});
document.querySelectorAll(".nav-drop-menu a").forEach((a) =>
  a.addEventListener("click", () => closeDrops())
);

/* ---------- Active nav link ----------
   Canonical URLs are extensionless ("/compute"), but location.pathname may
   arrive as "/compute", "/compute.html" or "/compute/". Normalise both sides. */
(function markActive() {
  const norm = (p) => {
    const s = (p || "").split("?")[0].split("#")[0].replace(/\/+$/, "").replace(/\.html$/, "");
    return s === "" || s === "/index" ? "/" : s;
  };
  const path = norm(location.pathname);
  document.querySelectorAll(".nav-links a").forEach((a) => {
    if (norm(a.getAttribute("href")) !== path) return;
    a.classList.add("active");
    const drop = a.closest(".nav-drop");
    const btn = drop && drop.querySelector(".nav-drop-btn");
    if (btn) btn.classList.add("active");
  });
})();

/* ---------- Scroll reveal ----------
   threshold must be 0: a threshold above 0 never fires for elements taller
   than the viewport (e.g. the whole whitepaper body is one .reveal block —
   12% of ~20,000px can never be on screen, so it stayed opacity:0 forever). */
const io = new IntersectionObserver(
  (entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add("in");
        io.unobserve(e.target);
      }
    });
  },
  { threshold: 0, rootMargin: "0px 0px -40px 0px" }
);
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

/* ---------- Copy endpoint ---------- */
function copyText(text, btn) {
  const done = () => {
    if (!btn) return;
    const old = btn.textContent;
    btn.textContent = window.i18nT ? i18nT("js.copy_done") : "Copied ✓";
    setTimeout(() => (btn.textContent = old), 1400);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); done(); } catch (e) {}
  document.body.removeChild(ta);
}
document.querySelectorAll("[data-copy]").forEach((btn) => {
  btn.addEventListener("click", () => copyText(btn.getAttribute("data-copy"), btn));
});

/* ---------- Toast ---------- */
let toastTimer = null;
function showToast(msg) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.className = "toast";
    t.innerHTML = '<span class="ic">✓</span><span id="toastMsg"></span>';
    document.body.appendChild(t);
  }
  document.getElementById("toastMsg").textContent = msg;
  requestAnimationFrame(() => t.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3400);
}

/* ============================================================
   AIRDROP — participate & accumulate
   Rules:
   - Pool: 20,000,000 OMC = 1,000,000 entries × 20 OMC
   - Per wallet: base 5 entries (lifetime) = 100 OMC; with referrals the cap
     is 10 entries = 200 OMC
   - Referral bonus: each friend who joins through your link adds +1 entry,
     up to +5, so the cap can reach 10 entries = 200 OMC. The bonus is
     read from window.OMCReferral (assets/js/referral.js); the pool itself
     is unchanged — referral entries only redistribute slots inside it.
   - Daily cap: 1 entry / calendar day (resets 00:00 UTC+8)
   - PARTICIPATION is open now (no calendar gate) — see the two-gate note
     below for why participation and claim are separate dates
   - During the campaign: page DISPLAYS accumulated OMC
   - Claim window OPENS AT TGE (mainnet launch). The whitepaper releases
     the whole entry at claim (no cliff, no tail), in a single transaction on
     this page; the claim carries a 0.01 BNB fee per entry that the treasury
     keeps (see ECONOMICS.md §5 and models/claim.mjs). The transaction itself
     lives in airdrop-claim.js — this file only drives the button.
   ============================================================ */
const AIRDROP_KEY = "omc_airdrop_v1";
const PER_ENTRY = 20;                                   // OMC per entry
const MAX_TOTAL = 5;                                    // base per wallet, lifetime
const MAX_DAILY = 1;                                    // per UTC+8 calendar day
/* ============================================================
   AIRDROP COST — PUBLIC: free to participate; the UI never quotes
   a network-fee figure. Any wallet-level fee is shown by the wallet
   itself at signing time, not by this page.
   ============================================================ */
/* ============================================================
   GAS FEE (fuel fee) — PUBLIC: described only as "a small amount".
   The exact amount and the receiving address are NOT disclosed:
   never render them in the UI or in visible copy.
   ============================================================ */
/* internal only — the UI never quotes a network-fee figure */
/* Airdrop has TWO independent gates — do not merge them:
   1) PARTICIPATION (connect a wallet, register entries, invite friends) is
      open now. The three social tasks are OPTIONAL: they gate nothing, and a
      wallet that never follows, retweets or joins still registers and still
      claims. Early joiners accumulate entries before the token exists; an
      entry is a reservation against the pool, not a token.
   2) CLAIM is tied to the token existing: it opens with TGE, mainnet and
      staking on 2027-01-01 00:00 UTC and then has NO closing date. The
      campaign ends when the 1,000,000-slot pool is empty — the pool is the
      deadline, not the calendar. The contract's only powers are ledger-side
      (rotate the Merkle root, transfer the role, renounce it): no pause, no
      sweep, no way to close the window early, and the fee, the per-entry
      amount, the caps, the treasuries and the opening time are immutable.
   The instant is 00:00 UTC because the claim contract compares against
   block.timestamp, and OMCVesting.start() was set to the same second on
   chain. Anything shown in UTC+8 must be derived from this value, never
   written out as a separate literal.
   airdrop-stats.js carries the same instants for the home-page ticker. */
const CLAIM_OPEN = new Date("2027-01-01T00:00:00Z").getTime();
const TASK_IDS = ["follow", "retweet", "telegram"];

function i18n(key, params) {
  return window.i18nT ? window.i18nT(key, params) : key;
}

/* Wallet session lives in wallet.js (shared by every page) */
function walletAddress() {
  return window.OMCWallet ? window.OMCWallet.address() : "";
}

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(AIRDROP_KEY)) || {};
    if (!Array.isArray(s.entries)) s.entries = [];
    return s;
  } catch (e) { return { entries: [] }; }
}
function saveState(s) {
  try { localStorage.setItem(AIRDROP_KEY, JSON.stringify(s)); } catch (e) {}
}

/* Calendar-day key (YYYY-MM-DD) in UTC+8 for a timestamp */
function dayKeyUTC8(ts) {
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function todayCount(entries) {
  const today = dayKeyUTC8(Date.now());
  let n = 0;
  (entries || []).forEach((ts) => { if (dayKeyUTC8(ts) === today) n++; });
  return n;
}
function shortAddr(a) { return a.slice(0, 6) + "…" + a.slice(-4); }

/* Per-wallet entry cap = base 5 + referral bonus (0…5), read from
   assets/js/referral.js. Falls back to the base cap when that script is
   absent, so main.js stays usable on its own. */
function maxTotal() {
  var r = window.OMCReferral;
  if (r && typeof r.totalCap === "function") {
    var v = Number(r.totalCap());
    if (v >= MAX_TOTAL) return v;
  }
  return MAX_TOTAL;
}
function maxTotalDisplay() {
  var r = window.OMCReferral;
  var top = r && r.bonusMax ? MAX_TOTAL + Number(r.bonusMax) : MAX_TOTAL;
  return maxTotal() + " / " + top;
}

/* ---------- Where the numbers come from ----------
   With the ledger configured the server is the source of truth (entries follow
   the wallet across browsers and devices); localStorage is only there to paint
   the first frame. Without it, the old browser-local preview is used and the
   rules note says so explicitly. */
function airdropTotals() {
  const state = loadState();
  const s = state.server;
  if (s && typeof s.total === "number") {
    return {
      total: s.total,
      today: typeof s.today === "number" ? s.today : 0,
      cap: typeof s.cap === "number" ? s.cap : maxTotal(),
      server: true
    };
  }
  const entries = state.entries || [];
  return { total: entries.length, today: todayCount(entries), cap: maxTotal(), server: false };
}

function applyServerEntries(entries) {
  if (!entries) return;
  const state = loadState();
  state.server = {
    total: Number(entries.total || 0),
    today: Number(entries.today || 0),
    cap: Number(entries.cap || maxTotal()),
    amount: Number(entries.amount || 0),
    at: Date.now()
  };
  saveState(state);
}

let syncing = false;
function syncServer() {
  if (!window.OMCAirdrop || syncing) return;
  const addr = walletAddress();
  if (!addr) return;
  syncing = true;
  OMCAirdrop.summary(addr)
    .then((b) => {
      if (b && b.ok) { applyServerEntries(b.entries); }
      renderAirdrop();
      syncRulesNote();
    })
    .catch(() => {})
    .then(() => { syncing = false; });
}

/* The participation rule text differs by mode, so it is never wrong. */
function syncRulesNote() {
  const el = document.querySelector('[data-i18n="rules.r6"]');
  if (!el || !window.OMCAirdrop) return;
  const key = OMCAirdrop.isOnline() ? "rules.r6_ledger" : "rules.r6";
  if (el.getAttribute("data-i18n") === key) return;
  el.setAttribute("data-i18n", key);
  el.innerHTML = i18n(key);
}

/* Set emoji + span text of a labeled button ("🦊 <span>…</span>") */
function setLabeledBtn(btn, emoji, text) {
  if (!btn) return;
  const first = btn.firstChild;
  if (first && first.nodeType === 3) first.nodeValue = emoji + " ";
  const span = btn.querySelector("span");
  if (span) span.textContent = text;
}

function renderAirdrop() {
  const state = loadState();
  const { total, today, cap } = airdropTotals();
  const now = Date.now();
  /* There is no closing date to compare against any more. The campaign stops
     when the pool reports empty on chain; participation itself never expires. */
  const ended = false;

  /* Task verify buttons + progress */
  const tasks = document.querySelectorAll(".task[data-task]");
  let doneCount = 0;
  tasks.forEach((task) => {
    const id = task.getAttribute("data-task");
    const done = !!state[id];
    task.classList.toggle("done", done);
    if (done) doneCount++;
    const btn = task.querySelector(".t-btn.verify");
    if (btn) {
      btn.classList.toggle("verified", done);
      btn.textContent = done ? i18n("js.btn_verified") : i18n("js.btn_verify");
    }
  });
  const cnt = document.getElementById("taskCount");
  const fill = document.getElementById("progressFill");
  if (cnt) cnt.textContent = doneCount + " / " + TASK_IDS.length;
  if (fill) fill.style.width = (doneCount / TASK_IDS.length) * 100 + "%";

  /* Wallet (session owned by wallet.js) */
  const connectBtn = document.getElementById("connectBtn");
  const wa = document.getElementById("walletAddr");
  const wallet = walletAddress();
  const connected = !!wallet;
  if (connectBtn) {
    setLabeledBtn(connectBtn, "🦊", connected ? (window.OMCWallet ? OMCWallet.short(wallet) : shortAddr(wallet)) : i18n("claim.connect"));
  }
  if (wa) wa.textContent = connected ? wallet : "";

  /* Accumulated rewards (display only during the airdrop) */
  const accum = document.getElementById("accumNum");
  if (accum) accum.textContent = (total * PER_ENTRY).toLocaleString("en-US");

  /* Stats */
  const ct = document.getElementById("claimsTotal");
  const cd = document.getElementById("claimsToday");
  if (ct) ct.textContent = total + " / " + cap;
  if (cd) cd.textContent = today + " / " + MAX_DAILY;

  /* Participate button + hint */
  const p = document.getElementById("participateBtn");
  const hint = document.getElementById("claimHint");
  /* Participation is gated by a wallet and the caps only. The three social
     tasks are optional since the campaign went open-ended: a wallet that never
     follows, retweets or joins still registers and still claims. Claiming is
     the part that waits for TGE. */
  const ready = !ended && connected && total < cap && today < MAX_DAILY;
  if (p) p.disabled = !ready;
  if (hint) {
    if (ended) hint.textContent = i18n("js.hint_ended");
    else if (!connected) hint.textContent = i18n("js.hint_step1");
    else if (total >= cap) hint.textContent = i18n("js.hint_limit_total", { n: cap });
    else if (today >= MAX_DAILY) hint.textContent = i18n("js.hint_limit_daily");
    else hint.textContent = i18n("js.hint_ready");
  }

  renderClaimButton(now);
}

/* ---------- Claim button state ----------
   The claim is a real transaction, so the button reports what the transaction
   would actually do: how many of the wallet's frozen entries are left, what
   they cost in BNB, or why nothing can be sent right now. It never enables
   itself on a guess. */
let claimStatus = null;

function renderClaimButton(now) {
  const btn = document.getElementById("claimAllBtn");
  if (!btn) return;
  now = now || Date.now();

  if (now < CLAIM_OPEN) {
    btn.disabled = true;
    setLabeledBtn(btn, "🔒", i18n("claim.btn_claim_all_locked"));
    return;
  }
  if (!window.OMCClaim || !OMCClaim.isDeployed()) {
    btn.disabled = true;
    setLabeledBtn(btn, "⏳", i18n("claim.btn_pending"));
    return;
  }
  if (!walletAddress()) {
    btn.disabled = true;
    setLabeledBtn(btn, "🦊", i18n("claim.btn_need_wallet"));
    return;
  }
  const st = claimStatus;
  if (!st || st === "loading") {
    btn.disabled = true;
    setLabeledBtn(btn, "⏳", i18n("claim.btn_checking"));
    return;
  }
  if (st.ok === false) {
    btn.disabled = true;
    setLabeledBtn(btn, "⚠️", i18n("claim.btn_unavailable"));
    return;
  }
  if (!st.eligible) {
    btn.disabled = true;
    setLabeledBtn(btn, "🗒️", i18n("claim.btn_not_in_ledger"));
    return;
  }
  if (typeof st.remaining === "number" && st.remaining === 0) {
    btn.disabled = true;
    setLabeledBtn(btn, "✅", i18n("claim.btn_already", { n: st.frozen }));
    return;
  }
  if (st.degraded) {
    btn.disabled = true;
    setLabeledBtn(btn, "⚠️", i18n("claim.btn_unavailable"));
    return;
  }
  btn.disabled = false;
  setLabeledBtn(btn, "🏆", i18n("claim.btn_claim_n", {
    n: st.remaining,
    omc: st.amountOmc,
    fee: (Number(st.feeWei) / 1e18).toFixed(2)
  }));
}

function refreshClaimStatus() {
  if (!window.OMCClaim || !OMCClaim.isDeployed()) { claimStatus = null; renderClaimButton(); return; }
  if (!walletAddress()) { claimStatus = null; renderClaimButton(); return; }
  claimStatus = "loading";
  renderClaimButton();
  OMCClaim.status()
    .then((st) => { claimStatus = st; renderClaimButton(); })
    .catch(() => { claimStatus = { ok: false }; renderClaimButton(); });
}

/* ---------- Verify buttons ---------- */
document.querySelectorAll(".t-btn.verify").forEach((btn) => {
  btn.addEventListener("click", () => {
    const task = btn.closest(".task");
    if (!task) return;
    const id = task.getAttribute("data-task");
    const state = loadState();
    if (state[id]) return;
    state[id] = true;
    saveState(state);
    renderAirdrop();
    let n = 0;
    TASK_IDS.forEach((k) => { if (state[k]) n++; });
    showToast(i18n("js.toast_verified", { n: n }));
  });
});

/* ---------- Wallet connect (shared session via wallet.js) ---------- */
const connectBtn = document.getElementById("connectBtn");
if (connectBtn) {
  connectBtn.addEventListener("click", () => {
    if (!window.OMCWallet) return;
    if (OMCWallet.isConnected()) { OMCWallet.signOut(); return; }
    OMCWallet.open();          /* sign-in modal (connect + personal_sign) */
  });
}

/* wallet.js owns the session and broadcasts every change */
document.addEventListener("omc:wallet", renderAirdrop);
/* A different wallet means a different frozen allocation and a different
   claimed() counter, so the claim button is re-read, not just re-painted. */
document.addEventListener("omc:wallet", refreshClaimStatus);

/* ---------- Participate: +20 OMC (open now — no calendar gate) ---------- */
const ERR_KEY = {
  LIMIT_DAILY: "js.err_daily",
  LIMIT_TOTAL: "js.err_total",
  STALE_MESSAGE: "js.err_stale",
  BAD_SIGNATURE: "js.err_sig",
  BAD_MESSAGE: "js.err_sig",
  NO_WALLET: "js.hint_step1",
  NO_PROVIDER: "js.err_provider",
  USER_REJECTED: "js.err_rejected",
  UNAVAILABLE: "js.err_unavailable",
  NETWORK: "js.err_net",
  SERVER_ERROR: "js.err_net"
};

const participateBtn = document.getElementById("participateBtn");
if (participateBtn) {
  participateBtn.addEventListener("click", () => {
    const { total, today, cap } = airdropTotals();
    if (!walletAddress()) { showToast(i18n("js.hint_step1")); return; }
    if (total >= cap) { showToast(i18n("js.hint_limit_total", { n: cap })); return; }
    if (today >= MAX_DAILY) { showToast(i18n("js.hint_limit_daily")); return; }

    /* Ledger mode: sign, then let the server record the entry against the
       wallet. The server re-checks the address, the day and both caps. */
    if (window.OMCAirdrop && OMCAirdrop.isOnline()) {
      participateBtn.disabled = true;
      OMCAirdrop.register().then((r) => {
        participateBtn.disabled = false;
        if (!r.ok) { showToast(i18n(ERR_KEY[r.code] || "js.err_net")); return; }
        const e = r.entries || {};
        applyServerEntries(e);
        document.dispatchEvent(new CustomEvent("omc:participated", {
          detail: { total: e.total, first: (e.base || 0) <= 1 }
        }));
        renderAirdrop();
        showToast(i18n("js.toast_participated", { t: e.total, c: e.cap || cap, d: e.today }));
      });
      return;
    }

    /* No ledger configured: keep the browser-local preview rather than
       pretending an entry was stored, and say so in the rules. */
    const state = loadState();
    const entries = state.entries || [];
    const first = entries.length === 0;
    entries.push(Date.now());
    state.entries = entries;
    saveState(state);
    /* referral.js listens for this and credits the inviter on the first entry */
    document.dispatchEvent(new CustomEvent("omc:participated", {
      detail: { total: entries.length, first: first }
    }));
    renderAirdrop();
    showToast(
      i18n("js.toast_participated", {
        t: entries.length,
        c: maxTotal(),
        d: todayCount(entries)
      })
    );
  });
}

/* ---------- Claim all — the real transaction ----------
   What the button used to do: clear a localStorage counter and show a toast
   saying tokens were sent. Nothing left the pool, nothing reached the wallet,
   and a user who trusted it would have waited for a transfer that was never
   created. What it does now: fetch the published proof, read how much of the
   frozen allocation is already claimed on chain, and send claim(...) with
   0.01 BNB per remaining entry attached. */
const claimAllBtn = document.getElementById("claimAllBtn");
if (claimAllBtn) {
  claimAllBtn.addEventListener("click", () => {
    if (Date.now() < CLAIM_OPEN) { showToast(i18n("js.toast_claim_locked")); return; }
    if (!window.OMCClaim) return;
    if (!walletAddress()) { showToast(i18n("js.hint_step1")); return; }

    claimAllBtn.disabled = true;
    setLabeledBtn(claimAllBtn, "⏳", i18n("js.claim_sending"));

    OMCClaim.claim().then((r) => {
      if (!r.ok) {
        showToast(i18n(CLAIM_ERR_KEY[r.code] || "js.err_net"));
        renderClaimButton();
        return;
      }
      showToast(i18n("js.toast_claim_sent", { n: r.amountOmc, fee: (Number(r.feeWei) / 1e18).toFixed(2) }));
      OMCClaim.waitForReceipt(r.hash).then((rc) => {
        if (rc.ok) {
          showToast(i18n("js.toast_claim_done", { n: r.amountOmc }));
          /* The prompt is earned by a confirmed claim, not by a broadcast hash. */
          showPostClaimStake(r.amountOmc);
        } else if (rc.code === "TIMEOUT") {
          /* Sent, not yet mined. The hash is the receipt the user needs. */
          showToast(i18n("js.toast_claim_pending"));
          console.log("claim pending", r.url);
        } else {
          showToast(i18n("js.err_claim_reverted"));
        }
        claimStatus = null;
        refreshClaimStatus();
      });
    });
  });
}

const CLAIM_ERR_KEY = {
  NO_WALLET: "js.hint_step1",
  NO_PROVIDER: "js.err_provider",
  NOT_DEPLOYED: "js.err_not_deployed",
  LEDGER_NOT_PUBLISHED: "js.err_ledger_pending",
  NOT_ELIGIBLE: "js.err_not_eligible",
  ALREADY_CLAIMED: "js.err_already_claimed",
  USER_REJECTED: "js.err_rejected",
  WRONG_CHAIN: "js.err_wrong_chain",
  BUSY: "js.err_busy",
  SEND_FAILED: "js.err_net",
  NETWORK: "js.err_net"
};

/* ---------- Post-claim staking prompt ----------
   Only a confirmed claim earns this prompt (see the rc.ok branch above).
   The one-click path is honest about what is actually deployed: it sends
   approve + stake only when a mainnet staking contract is configured. Until
   then the primary control is a real link to the staking guide — no fake
   button, no simulated success, and above all no transaction. */
let stakeClaimAmountText = "";
let stakeBusy = false;
let stakeDone = false;

function omcAmountToWei(v) {
  /* The claim returns a whole number of OMC. Convert as text so no IEEE-754
     rounding ever enters an 18-decimal token amount. */
  const s = String(v == null ? "" : v).trim().replace(/,/g, "");
  if (!/^\d+(?:\.0+)?$/.test(s)) return null;
  try { return BigInt(s.split(".")[0]) * 1000000000000000000n; } catch (e) { return null; }
}

/* The mainnet profile of the staking client. The default export is the testnet
   client that drives /stake, so a claimed OMC must never be approved to it. */
function mainnetStake() {
  const S = window.OMCStake;
  return S && S.mainnet ? S.mainnet : null;
}

function mainnetStakeReady(S) {
  if (!S || !S.CFG || typeof S.isAddr !== "function") return false;
  if (S.CFG.chainId === 56 && S.CFG.chainHex === "0x38") {
    return S.isAddr(S.CFG.staking) && S.isAddr(S.CFG.token);
  }
  return false;
}

function stakeGuideHref() {
  const lang = (document.documentElement.lang || "").toLowerCase();
  if (lang.indexOf("zh") === 0 || /^\/zh(\/|$)/.test(location.pathname)) return "/zh/stake";
  return "/stake";
}

function turnStakeIntoGuide() {
  const btn = document.getElementById("stakeNowBtn");
  if (!btn || btn.tagName === "A") return;
  const a = document.createElement("a");
  a.id = "stakeNowBtn";
  a.className = btn.className;
  a.href = stakeGuideHref();
  a.textContent = i18n("js.stake_not_open");
  btn.replaceWith(a);
}

function renderStakeCard() {
  const card = document.getElementById("postClaimStake");
  if (!card || card.hidden) return;
  const amount = document.getElementById("stakeClaimAmount");
  if (amount && stakeClaimAmountText) amount.textContent = stakeClaimAmountText;
  const now = document.getElementById("stakeNowBtn");
  if (now && now.tagName === "A" && !stakeDone) {
    now.href = stakeGuideHref();
    now.textContent = i18n("js.stake_not_open");
  }
}

function showPostClaimStake(amountOmc) {
  const card = document.getElementById("postClaimStake");
  if (!card) return;
  stakeClaimAmountText = String(amountOmc == null ? 0 : amountOmc);
  stakeDone = false;
  card.hidden = false;
  const later = document.getElementById("stakeLaterBtn");
  if (later) later.hidden = false;
  const tx = document.getElementById("stakeTxLink");
  if (tx) tx.hidden = true;
  /* Without a configured mainnet contract the control becomes a link, not a
     dead button that looks like it can stake. */
  if (!mainnetStakeReady(mainnetStake())) turnStakeIntoGuide();
  renderStakeCard();
}

function hidePostClaimStake() {
  const card = document.getElementById("postClaimStake");
  if (card) card.hidden = true;
}

function stakeReceiptOk(r) {
  return !!(r && (r.ok === true || r.status === "0x1"));
}

function onStakeNow() {
  if (stakeBusy) { showToast(i18n("js.stake_busy")); return; }
  const S = mainnetStake();
  if (!mainnetStakeReady(S)) {
    /* No mainnet staking contract is configured. Send nothing at all. */
    turnStakeIntoGuide();
    return;
  }

  const amountWei = omcAmountToWei(stakeClaimAmountText);
  if (amountWei === null || amountWei <= 0n) {
    showToast(i18n("js.stake_failed"));
    return;
  }

  const btn = document.getElementById("stakeNowBtn");
  stakeBusy = true;
  if (btn && btn.tagName === "BUTTON") btn.disabled = true;
  showToast(i18n("js.stake_approving"));

  S.send(S.CFG.token, S.enc.approve(S.CFG.staking, amountWei), 60000)
    .then((hash) => S.rcpt(hash).then((r) => {
      if (!stakeReceiptOk(r)) throw new Error("APPROVE_REVERTED");
      showToast(i18n("js.stake_confirming"));
      return S.send(S.CFG.staking, S.enc.stake(amountWei, 1n), 250000);
    }))
    .then((hash) => S.rcpt(hash).then((r) => {
      if (!stakeReceiptOk(r)) throw new Error("STAKE_REVERTED");
      return hash;
    }))
    .then((hash) => {
      stakeBusy = false;
      stakeDone = true;
      const desc = document.querySelector("#postClaimStake .pcs-desc");
      if (desc) desc.textContent = i18n("js.stake_done", { n: stakeClaimAmountText, t: 1 });
      const tx = document.getElementById("stakeTxLink");
      if (tx) {
        tx.href = (S.CFG.explorer || "https://bscscan.com") + "/tx/" + hash;
        tx.hidden = false;
      }
      if (btn) btn.hidden = true;
      const later = document.getElementById("stakeLaterBtn");
      if (later) later.hidden = true;
      showToast(i18n("js.stake_done_toast", { n: stakeClaimAmountText }));
    })
    .catch((err) => {
      stakeBusy = false;
      if (btn && btn.tagName === "BUTTON") btn.disabled = false;
      showToast(i18n("js.stake_failed"));
      console.warn("stake failed", err);
    });
}

(function bindStakeCard() {
  const card = document.getElementById("postClaimStake");
  if (!card) return;
  card.addEventListener("click", (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== "function") return;
    if (t.closest("#stakeNowBtn")) {
      const el = document.getElementById("stakeNowBtn");
      /* Already a guide link: let the browser follow it. */
      if (el && el.tagName === "A") return;
      e.preventDefault();
      onStakeNow();
    } else if (t.closest("#stakeLaterBtn")) {
      hidePostClaimStake();
    }
  });
})();
document.addEventListener("i18n:changed", renderStakeCard);

/* ---------- Live countdown — counts down to the claim window opening ---------- */
/* Once the window is open the countdown retires: there is no closing instant
   to count towards, because the window ends on the pool, not on a date. */
function tickCountdown() {
  const box = document.getElementById("countdown");
  if (!box) return;
  const now = Date.now();
  let target, labelText;
  if (now < CLAIM_OPEN) { target = CLAIM_OPEN; labelText = i18n("cd.label_claim"); }
  else { box.hidden = true; return; }

  box.hidden = false;
  const diff = Math.max(0, target - now);
  const pad = (n) => String(n).padStart(2, "0");
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = pad(v); };
  set("cdD", Math.floor(diff / 86400000));
  set("cdH", Math.floor((diff % 86400000) / 3600000));
  set("cdM", Math.floor((diff % 3600000) / 60000));
  set("cdS", Math.floor((diff % 60000) / 1000));

  const lb = document.getElementById("cdLabel");
  if (lb && lb.textContent !== labelText) lb.textContent = labelText;
}

/* ---------- Re-render on language switch ---------- */
document.addEventListener("i18n:changed", renderAirdrop);
document.addEventListener("i18n:changed", tickCountdown);

renderAirdrop();
if (document.getElementById("claimAllBtn")) refreshClaimStatus();
if (document.getElementById("countdown")) {
  tickCountdown();
  setInterval(tickCountdown, 1000);
}

/* ---------- Ledger sync ----------
   Probe once whether the airdrop ledger is wired up, then pull this wallet's
   recorded entries. Both are no-ops on the offline preview. */
if (window.OMCAirdrop) {
  OMCAirdrop.probe().then(() => {
    syncRulesNote();
    syncServer();
  });
  document.addEventListener("omc:wallet", syncServer);
}

/* ============================================================
   LIVE ATMOSPHERE LAYER (site-wide)
   Adds motion and ambience to every page from the shared script:
     1. announcement marquee under the nav
     2. scroll progress bar
     3. breathing glow on key numbers
     4. "Happening now" horizontal card rail
     5. a gently scrolling pill reel above the footer
   Every string comes from i18nT() (en/zh dictionaries) and states a
   published, verifiable fact. No invented counters or "live" users.
   Purely decorative: disabled under prefers-reduced-motion, hidden in print.
   ============================================================ */
(function initLiveAtmosphere() {
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const T = (k) => (typeof window.i18nT === "function" ? window.i18nT(k) : k);
  const tidy = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

  function buildTicker() {
    if (document.querySelector(".omc-ticker")) return;
    const nav = document.querySelector("nav.nav");
    if (!nav) return;
    const items = [
      T("atm.t1"), T("atm.t2"), T("atm.t3"),
      T("atm.t4"), T("atm.t5"), T("atm.t6")
    ].filter(Boolean);
    if (!items.length) return;
    const ticker = document.createElement("div");
    ticker.className = "omc-ticker";
    ticker.setAttribute("aria-label", tidy(T("atm.notice")));
    const row = items.map((s) => '<span class="omc-ticker-item">' + tidy(s) + "</span>").join("");
    ticker.innerHTML =
      '<span class="omc-ticker-tag"><span class="omc-ticker-dot"></span>' + tidy(T("atm.notice")) + "</span>" +
      '<div class="omc-ticker-viewport"><div class="omc-ticker-track">' + row + row + "</div></div>";
    nav.insertAdjacentElement("afterend", ticker);
  }

  function buildProgress() {
    if (document.querySelector(".omc-progress")) return;
    const bar = document.createElement("div");
    bar.className = "omc-progress";
    bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);
    let queued = false;
    const update = () => {
      queued = false;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      const p = h > 0 ? Math.min(100, Math.max(0, (window.scrollY / h) * 100)) : 0;
      bar.style.width = p + "%";
    };
    window.addEventListener("scroll", () => {
      if (!queued) { queued = true; requestAnimationFrame(update); }
    }, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
  }

  function buildHappenings() {
    if (document.querySelector(".omc-happen")) return;
    const anchor = document.querySelector(".hero") || document.querySelector("main") || document.querySelector(".container");
    if (!anchor) return;
    const cards = [
      { tag: T("atm.h1.tag"), t: T("atm.h1.t"), d: T("atm.h1.d"), cta: T("atm.h1.cta"), href: "/airdrop" },
      { tag: T("atm.h2.tag"), t: T("atm.h2.t"), d: T("atm.h2.d"), cta: T("atm.h2.cta"), href: "/about#contracts" },
      { tag: T("atm.h3.tag"), t: T("atm.h3.t"), d: T("atm.h3.d"), cta: T("atm.h3.cta"), href: "/stake" },
      { tag: T("atm.h4.tag"), t: T("atm.h4.t"), d: T("atm.h4.d"), cta: T("atm.h4.cta"), href: "/post-quantum" }
    ];
    const rail = cards.map((c) =>
      '<article class="omc-rail-card">' +
        '<span class="omc-rail-tag">' + tidy(c.tag) + "</span>" +
        "<b>" + tidy(c.t) + "</b>" +
        "<p>" + tidy(c.d) + "</p>" +
        '<a class="omc-rail-link" href="' + c.href + '">' + tidy(c.cta) + "</a>" +
      "</article>"
    ).join("");
    const wrap = document.createElement("section");
    wrap.className = "omc-happen";
    wrap.setAttribute("aria-label", tidy(T("atm.happen")));
    wrap.innerHTML =
      '<div class="container">' +
        '<div class="omc-happen-head">' +
          '<span class="omc-happen-title"><span class="omc-live">' + tidy(T("atm.live")) + "</span>" + tidy(T("atm.happen")) + "</span>" +
          '<span class="omc-happen-hint">' + tidy(T("atm.swipe")) + "</span>" +
        "</div>" +
        '<div class="omc-rail">' + rail + "</div>" +
      "</div>";
    anchor.insertAdjacentElement("afterend", wrap);
  }

  function buildReel() {
    if (document.querySelector(".omc-reel")) return;
    const footer = document.querySelector("footer");
    if (!footer) return;
    const items = [
      T("atm.r1"), T("atm.r2"), T("atm.r3"),
      T("atm.r4"), T("atm.r5"), T("atm.r6")
    ].filter(Boolean);
    if (!items.length) return;
    const pills = items.map((s) => '<span class="omc-reel-pill">' + tidy(s) + "</span>").join("");
    const reel = document.createElement("div");
    reel.className = "omc-reel";
    reel.setAttribute("aria-hidden", "true");
    reel.innerHTML =
      '<div class="omc-reel-viewport"><div class="omc-reel-track">' + pills + pills + "</div></div>";
    footer.insertAdjacentElement("beforebegin", reel);
  }

  function buildPulses() {
    if (reduced) return;
    document.querySelectorAll(".stats .num, .airdrop-hero-num, .countdown .cd-unit b").forEach((el) => {
      if (!el.classList.contains("omc-pulse")) el.classList.add("omc-pulse");
    });
  }

  function liftCards() {
    if (reduced) return;
    document.querySelectorAll(".card, .reward-card").forEach((el) => {
      if (!el.classList.contains("omc-lift")) el.classList.add("omc-lift");
    });
  }

  function build() {
    try { buildTicker(); } catch (e) {}
    try { buildProgress(); } catch (e) {}
    try { buildPulses(); } catch (e) {}
    try { liftCards(); } catch (e) {}
    try { buildHappenings(); } catch (e) {}
    try { buildReel(); } catch (e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", build);
  } else {
    build();
  }
  /* Re-render text on an explicit language switch; nodes are rebuilt lazily
     by removing ours so the new dictionary values are picked up. */
  document.addEventListener("i18n:changed", () => {
    document.querySelectorAll(".omc-ticker, .omc-happen, .omc-reel").forEach((el) => el.remove());
    buildTicker(); buildHappenings(); buildReel();
  });
})();
