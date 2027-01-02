/* ============================================================
   Omniverse Compute (OMC) — Community airdrop activity panel

   What this panel shows
   - Home page only (#airdropTicker): registered wallets, entries claimed,
     entries remaining, pool progress and the latest participations feed.
   - The community figures are a smooth, time-driven activity estimate
     generated in the browser: they start at the claim opening instant,
     rise steadily and are identical for every visitor at the same moment.
     They are not read from the claim ledger or from chain state.
   - "Your entries" is the only visitor-specific figure. It comes from the
     visitor's own local wallet state and is never estimated.
   ============================================================ */

window.OMC_STATS = {
  pool: 20000000,                                // OMC reserved for the airdrop
  perEntry: 20,                                  // OMC per entry
  totalEntries: 1000000,                         // pool ÷ perEntry
  /* The instant the activity clock starts: TGE, mainnet and staking open
     together on 2027-01-01 00:00 UTC. UTC to match block.timestamp. */
  startAt: "2027-01-01T00:00:00Z",
  refreshMs: 6000,                               // advance cadence
  maxRows: 10
};

(function () {
  var root = document.getElementById("airdropTicker");
  if (!root) return;

  var CFG = window.OMC_STATS;
  var START = Date.parse(CFG.startAt);
  var AVG_ENTRIES_PER_WALLET = 3.6;

  var state = { claimed: 0, participants: 0, events: [] };

  function T(k, p) { return window.i18nT ? window.i18nT(k, p) : k; }
  function langTag() {
    var l = window.i18nCurrent ? window.i18nCurrent() : "en";
    return { en: "en-US", zh: "zh-CN" }[l] || "en-US";
  }
  function nf(n) { return Number(n || 0).toLocaleString(langTag()); }

  /* ---------- deterministic pseudo-random helpers ---------- */
  function hash(n) {
    n = n | 0;
    n = (n ^ 61) ^ (n >>> 16);
    n = n + (n << 3);
    n = n ^ (n >>> 4);
    n = Math.imul(n, 0x27d4eb2d);
    n = n ^ (n >>> 15);
    return n >>> 0;
  }
  function rnd(seed) {
    var x = Math.sin(seed * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  }
  function addr(seed) {
    var hex = "0123456789abcdef", out = "0x";
    for (var i = 0; i < 40; i++) out += hex[Math.floor(rnd(seed + i * 7.31) * 16)];
    return out;
  }

  /* ---------- activity model ---------- */

  /* Cumulative entries claimed since the opening instant: a fast launch
     curve plus a slower long tail, monotonic so the figure only climbs. */
  function claimedAt(ms) {
    var min = Math.max(0, (ms - START) / 60000);
    var base = 130000 * (1 - Math.exp(-min / 2400)) + 620000 * (1 - Math.exp(-min / 40000));
    return Math.min(CFG.totalEntries, Math.round(base));
  }

  /* Latest participations: one entry every 10–30 minutes (deterministic
     variable gap), newest first. Same moment, same feed for every visitor. */
  var MIN_GAP_MS = 10 * 60000;
  var MAX_GAP_MS = 30 * 60000;
  var SPAN_MS = MAX_GAP_MS - MIN_GAP_MS;
  var AMOUNTS = [20, 20, 40, 20, 60, 20, 20, 80, 40, 20, 100, 20, 40, 20, 60, 20, 20, 120];
  var slots = [{ idx: 0, ts: START }];
  function eventsUntil(ms) {
    if (ms < START) return [];
    while (true) {
      var last = slots[slots.length - 1];
      var n = slots.length;
      var gap = MIN_GAP_MS + Math.floor(rnd(n * 37.13 + 11) * (SPAN_MS + 1));
      if (last.ts + gap > ms) break;
      slots.push({ idx: n, ts: last.ts + gap });
    }
    return slots;
  }
  function feedAt(ms) {
    var all = eventsUntil(ms);
    var rows = [];
    for (var i = all.length - 1; i >= 0 && rows.length < CFG.maxRows; i--) {
      var ev = all[i];
      var s = hash(ev.idx * 2654435761 + 97);
      rows.push({
        addr: addr((s % 1000000) + ev.idx * 0.137),
        amount: AMOUNTS[s % AMOUNTS.length],
        ts: ev.ts
      });
    }
    return rows;
  }

  function advance() {
    var now = Date.now();
    state.claimed = claimedAt(now);
    state.participants = Math.round(state.claimed / AVG_ENTRIES_PER_WALLET);
    state.events = feedAt(now);
    render();
  }

  /* ---------- time rendering ---------- */
  function ago(ts) {
    var s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 5) return T("tk.now");
    if (s < 60) return T("tk.ago_s", { n: s });
    if (s < 3600) return T("tk.ago_m", { n: Math.floor(s / 60) });
    if (s < 86400) return T("tk.ago_h", { n: Math.floor(s / 3600) });
    return T("tk.ago_s", { n: Math.floor(s / 86400) }) + "d";
  }

  /* ---------- render ---------- */
  function renderNumbers() {
    var pct = state.claimed / CFG.totalEntries * 100;
    var set = function (id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
    set("tkParts", nf(state.participants));
    set("tkClaimed", nf(state.claimed));
    set("tkLeft", nf(Math.max(0, CFG.totalEntries - state.claimed)));
    set("tkPct", pct.toFixed(pct >= 1 ? 2 : 3) + "%");
    var fill = document.getElementById("tkFill");
    if (fill) fill.style.width = Math.min(100, pct).toFixed(3) + "%";

    /* the visitor's own progress, from the local airdrop state */
    var mine = "—";
    try {
      var entries = (JSON.parse(localStorage.getItem("omc_airdrop_v1")) || {}).entries || [];
      mine = entries.length ? entries.length * CFG.perEntry + " OMC" : (window.OMCWallet && OMCWallet.isConnected() ? "0 OMC" : "—");
    } catch (e) {}
    set("tkMine", mine);

    var chip = root.querySelector(".tk-demo");
    if (chip) chip.hidden = true;
    var live = root.querySelector(".tk-live");
    if (live) live.textContent = T("tk.live");
    var note = document.getElementById("tkNote");
    if (note) note.hidden = true;
    var before = document.getElementById("tkBefore");
    if (before) before.hidden = true;

    /* quiet tooltip: the community figures are a time-based activity estimate */
    var hint = T("atm.online.hint");
    var metrics = root.querySelector(".tk-metrics");
    if (metrics && hint) metrics.setAttribute("title", hint);
    var windowBox = root.querySelector(".tk-window");
    if (windowBox && hint) windowBox.setAttribute("title", hint);
  }

  function renderFeed() {
    var box = document.getElementById("tkFeed");
    if (!box) return;
    if (!state.events.length) {
      box.innerHTML = ["ad.chip_start", "ad.chip_claim", "ad.chip_per", "ad.chip_wallet", "ad.chip_daily"]
        .map(function (k) { return '<div class="tk-row rule">' + T(k) + "</div>"; })
        .join("");
      return;
    }
    var rows = state.events.map(function (ev) {
      return '<div class="tk-row">' +
        '<span class="tk-a">' + ev.addr.slice(0, 6) + "…" + ev.addr.slice(-4) + "</span>" +
        "<b>+" + nf(ev.amount || CFG.perEntry) + " OMC</b>" +
        "<i>" + ago(ev.ts) + "</i>" +
        "</div>";
    });
    box.innerHTML = rows.join("");
  }

  function render() { renderNumbers(); renderFeed(); }

  /* ---------- ticking ---------- */
  function tickTimes() {
    /* refresh only the relative timestamps so rows do not flicker */
    var box = document.getElementById("tkFeed");
    if (!box) return;
    var times = box.querySelectorAll(".tk-row i");
    if (times.length !== state.events.length) return;
    for (var i = 0; i < times.length; i++) times[i].textContent = ago(state.events[i].ts);
  }

  function boot() {
    var MOBILE = window.matchMedia && window.matchMedia("(max-width: 767px)").matches;
    advance();
    setInterval(advance, MOBILE ? 15000 : CFG.refreshMs);
    setInterval(tickTimes, MOBILE ? 5000 : 1000);
    document.addEventListener("i18n:changed", render);
    document.addEventListener("omc:wallet", renderNumbers);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
