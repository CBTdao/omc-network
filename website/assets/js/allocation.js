/* ============================================================
   OMC Allocation Registration — 0.01–1 BNB, 1–100 entries
   One transaction locks entries on OMCRegistration; OMC is paid
   in the project's unified distribution batch.
   ============================================================ */
(function () {
  "use strict";

  var CFG = {
    contract: "0x997E10Cf33e53ED5F1b90cF1fd3C9bD9CA72496f",
    chainId: 56,
    chainHex: "0x38",
    explorer: "https://bscscan.com",
    minEntries: 1,
    maxEntries: 100,
    feePerEntry: 10n ** 16n, // 0.01 BNB
    selector: "0x765718d7"   // register(uint256,bytes)
  };

  function T(k, p) { return window.i18nT ? window.i18nT(k, p) : k; }
  function wallet() { return window.OMCWallet || null; }
  function address() { var w = wallet(); return w ? w.address() : ""; }
  function $(id) { return document.getElementById(id); }
  function hex(n, width) {
    var s = BigInt(n).toString(16);
    return s.length >= width ? s : "0".repeat(width - s.length) + s;
  }
  function pad32(s) {
    return String(s || "").replace(/^0x/i, "").toLowerCase().padStart(64, "0").slice(-64);
  }
  /* register(uint256 entries, bytes signature) */
  function encodeRegister(entries, sig) {
    var s = String(sig || "").replace(/^0x/i, "").toLowerCase();
    return "0x" + CFG.selector.slice(2) +
      hex(entries, 64) +
      hex(64, 64) +
      hex(s.length / 2, 64) +
      s.padEnd(Math.ceil(s.length / 64) * 64, "0");
  }
  function errCode(err) {
    if (err && (err.code === 4001 || err.code === "ACTION_REJECTED")) return "USER_REJECTED";
    var m = (err && (err.message || (err.data && err.data.message))) || "";
    if (/insufficient funds|exceeds balance|insufficient balance/i.test(m)) return "INSUFFICIENT_FUNDS";
    return "SEND_FAILED";
  }

  function ensureChain() {
    var p = wallet().provider();
    return p.request({ method: "eth_chainId" }).then(function (cid) {
      if (parseInt(cid, 16) === CFG.chainId) return true;
      return p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CFG.chainHex }] })
        .then(function () { return true; })
        .catch(function (e) {
          if (e && e.code !== 4902) throw e;
          return p.request({
            method: "wallet_addEthereumChain",
            params: [{
              chainId: CFG.chainHex,
              chainName: "BNB Smart Chain",
              nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
              rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
              blockExplorerUrls: [CFG.explorer],
            }]
          }).then(function () { return true; });
        })
        .then(function () {
          return p.request({ method: "eth_chainId" }).then(function (c2) {
            if (parseInt(c2, 16) !== CFG.chainId) throw new Error("WRONG_CHAIN");
            return true;
          });
        });
    });
  }

  function setMsg(code, extra) {
    var el = $("alMsg");
    if (!el) return;
    el.textContent = T("al.err_" + code, extra || {}) || code;
    el.className = "grant-msg" + (code === "OK" ? " ok" : " err");
  }

  function entries() {
    var n = Number(($("alEntries") && $("alEntries").value) || "1");
    return Number.isInteger(n) && n >= CFG.minEntries && n <= CFG.maxEntries ? n : 0;
  }

  function render() {
    var a = address();
    var btn = $("alSubmit");
    var hint = $("alHint");
    var n = entries();
    if (btn) btn.disabled = !a || !n;
    if (hint) {
      if (!a) hint.textContent = T("al.hint_connect");
      else if (!n) hint.textContent = T("al.hint_entries");
      else hint.textContent = T("al.hint_ready", { n: n, bnb: (n * 0.01).toFixed(2) });
    }
    var walletLine = $("alWallet");
    if (walletLine) walletLine.textContent = a ? wallet().short(a) : "";
  }

  async function submit() {
    var a = address();
    var n = entries();
    if (!a || !n) return;
    var btn = $("alSubmit");
    if (btn) btn.disabled = true;
    setMsg("LOADING");
    try {
      await ensureChain();
      var p = wallet().provider();
      var bal = BigInt(await p.request({ method: "eth_getBalance", params: [a, "latest"] }));
      var need = BigInt(n) * CFG.feePerEntry + 500000000000000n; // fee + 0.0005 BNB gas buffer
      if (bal < need) { setMsg("INSUFFICIENT_FUNDS"); return render(); }

      var r = await fetch("/api/airdrop/register-auth?address=" + encodeURIComponent(a) + "&entries=" + n);
      var t = await r.json();
      if (!t.ok) {
        if (t.code === "USE_LEGACY") {
          setMsg("USE_LEGACY");
          return render();
        }
        setMsg(t.code === "CAP_EXCEEDED" ? "CAP_EXCEEDED" : "TICKET_UNAVAILABLE",
          t.allowed ? { allowed: t.allowed } : {});
        return render();
      }
      var hash = await p.request({
        method: "eth_sendTransaction",
        params: [{
          from: a,
          to: t.contract || CFG.contract,
          value: "0x" + BigInt(t.feeWei).toString(16),
          data: encodeRegister(t.entries, t.signature)
        }]
      });
      var done = $("alDone");
      if (done) {
        $("alDoneEntries").textContent = String(t.entries);
        var link = $("alDoneTx");
        if (link) { link.href = CFG.explorer + "/tx/" + hash; link.textContent = hash.slice(0, 10) + "…" + hash.slice(-6); }
        done.hidden = false;
      }
      try { localStorage.setItem("omc_allocation_v1", JSON.stringify({ entries: t.entries, tx: hash })); } catch (e) {}
      setMsg("OK");
    } catch (err) {
      setMsg(errCode(err));
    }
    render();
  }

  function boot() {
    var form = $("alForm");
    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
    var input = $("alEntries");
    if (input) input.addEventListener("input", render);
    document.querySelectorAll("[data-al-amt]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (input) input.value = b.getAttribute("data-al-amt");
        render();
      });
    });
    var btn = $("alConnect");
    if (btn) btn.addEventListener("click", function () { if (wallet()) wallet().connect(); });
    document.addEventListener("omc:wallet", render);
    document.addEventListener("i18n:changed", render);
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
