/* ============================================================
   OMC — on-chain airdrop claim
   ------------------------------------------------------------
   The page used to simulate this: a click cleared a localStorage counter and
   showed a toast, while the chain saw nothing at all. This module does the real
   thing — fetch the published Merkle proof for the wallet, ask the contract how
   much of the frozen allocation is already claimed, and send

       claim(entries, frozenEntries, proof)   with 0.01 BNB per entry

   to OMCAirdrop on BNB Smart Chain.

   Three rules shape the code:

   1. The chain is the only source of truth. `claimed(address)` is read on every
      click instead of being inferred from this browser's localStorage, so a
      second device, a cleared cache or a wallet restored from a seed phrase all
      claim exactly what is left and never revert on "exceeds frozen".

   2. The proof is fetched, never computed. The tree is built off-chain
      (scripts/airdrop-ledger.mjs) and republished every time the owner rotates
      the root, so a cached proof goes stale after a rotation. Each claim reads
      the current root and its proof together.

   3. Nothing is sent before the contract exists. Until stage two deploys, the
      address is null and the module answers NOT_DEPLOYED — a transaction to
      address(0) is not a fallback, it is a loss.

   Selectors are precomputed with keccak256 because the browser has no ABI
   library here; scripts/airdrop-claim.test.mjs re-derives them with ethers and
   fails if this file drifts from the compiled contract.
   ============================================================ */
(function () {
  "use strict";

  var CFG = {
    chainId: 56,
    chainHex: "0x38",
    chainName: "BNB Smart Chain",
    rpc: [
      "https://bsc-dataseed.bnbchain.org",
      "https://bsc-rpc.publicnode.com",
      "https://bsc-dataseed1.defibit.io"
    ],
    explorer: "https://bscscan.com",
    /* Stage two. The claim contract, deployed on BNB Smart Chain with the
       first allocation tree as its constructor argument; airdrop.json
       publishes the same value under airdrop.claimContract and the test
       suite keeps the two in sync. */
    airdrop: "0x0A25dfe1Df62c457c94F8656B552341c0B5b62B6",
    instantClaim: "0xF794d9B2B60746cfEDB86Fe2e56126879349AdD9",
    token: "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B"
  };

  var PER_ENTRY = 20n * 10n ** 18n;        /* 20 OMC per entry */
  var FEE_PER_ENTRY = 10n ** 16n;          /* 0.01 BNB per entry */
  var PER_ENTRY_OMC = 20;                  /* display only */

  /* keccak256(signature)[0..4] — see scripts/airdrop-claim.test.mjs */
  var SEL = {
    claim: "0xae0b51df",          /* claim(uint256,uint256,bytes32[]) */
    claimed: "0xc884ef83",        /* claimed(address)                 */
    merkleRoot: "0x2eb4a7ab",     /* merkleRoot()                     */
    poolRemaining: "0xa4554484",  /* poolRemaining()                  */
    instantClaim: "0x38926b6d"    /* claim(uint256,bytes)             */
  };

  function T(key, params) {
    return window.i18nT ? window.i18nT(key, params) : key;
  }
  function wallet() { return window.OMCWallet || null; }
  function address() { var w = wallet(); return w ? w.address() : ""; }

  function hex(n, width) {
    var s = BigInt(n).toString(16);
    return s.length >= width ? s : "0".repeat(width - s.length) + s;
  }
  function pad32(hexStr) {
    var s = String(hexStr || "").replace(/^0x/i, "").toLowerCase();
    return s.padStart(64, "0").slice(-64);
  }

  /* claim(uint256 entries, uint256 frozenEntries, bytes32[] proof) —
     three head slots then the tail: length, then one word per node. */
  function encodeClaim(entries, frozenEntries, proof) {
    var nodes = proof || [];
    var head =
      SEL.claim.slice(2) +
      hex(entries, 64) +
      hex(frozenEntries, 64) +
      hex(96, 64) +            /* offset of the array, past the three head words */
      hex(nodes.length, 64);
    var tail = "";
    for (var i = 0; i < nodes.length; i++) tail += pad32(nodes[i]);
    return "0x" + head + tail;
  }

  /* claim(uint256 entries, bytes signature) — head word 0 = entries,
     head word 1 = offset 64, then signature length and padded bytes. */
  function encodeInstantClaim(entries, signature) {
    var sig = String(signature || "").replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{130}$/.test(sig)) return "0x";
    return "0x" +
      SEL.instantClaim.slice(2) +
      hex(entries, 64) +
      hex(64, 64) +
      hex(65, 64) +
      sig.padEnd(130, "0");
  }

  function encodeAddressCall(selector, addr) {
    return selector + pad32(addr);
  }

  /* ---------------- JSON-RPC over public read-only endpoints ---------------- */

  var rpcIdx = 0;
  function rpcPost(method, params, url) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: method, params: params })
    })
      .then(function (res) { return res.json(); })
      .then(function (j) {
        if (j.error) throw new Error(j.error.message || "rpc error");
        return j.result;
      });
  }
  function rpc(method, params) {
    var url = CFG.rpc[rpcIdx % CFG.rpc.length];
    return rpcPost(method, params, url).catch(function (e) {
      rpcIdx++;
      var alt = CFG.rpc[rpcIdx % CFG.rpc.length];
      if (alt === url) throw e;
      return rpcPost(method, params, alt);
    });
  }

  function ethCall(to, data) {
    return rpc("eth_call", [{ to: to, data: data }, "latest"]);
  }

  /* Frozen allocation already consumed by this wallet, straight from storage. */
  function readClaimed(addr) {
    return ethCall(CFG.airdrop, encodeAddressCall(SEL.claimed, addr)).then(function (out) {
      return out && out !== "0x" ? Number(BigInt(out)) : 0;
    });
  }

  function readPoolRemaining() {
    return ethCall(CFG.airdrop, SEL.poolRemaining).then(function (out) {
      return out && out !== "0x" ? Number(BigInt(out)) : 0;
    });
  }

  /* Same-origin API fetch with a hard timeout: a hung request on a phone
     network must fail fast and be retried, not spin forever. */
  function apiFetch(url, opts) {
    var o = Object.assign({ headers: { Accept: "application/json" } }, opts || {});
    if (typeof AbortController === "function") {
      var c = new AbortController();
      o.signal = c.signal;
      setTimeout(function () { c.abort(); }, 8000);
    }
    return fetch(url, o);
  }

  /* ---------------- the published ledger ---------------- */

  /* Resolves to { ok, eligible, entries, proof, root } — the proof the contract
     accepts right now. A stale proof only ever fails closed (bad proof), it can
     never pay the wrong amount. */
  function fetchProof(addr) {
    var a = String(addr || "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a)) return Promise.resolve({ ok: false, code: "BAD_ADDRESS" });
    return apiFetch("/api/airdrop/proof?address=" + encodeURIComponent(a), {
      headers: { Accept: "application/json" }
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (b) { return { status: res.status, body: b }; });
      })
      .then(function (r) {
        var b = r.body || {};
        if (r.status === 503) return { ok: false, code: b.code || "LEDGER_NOT_PUBLISHED" };
        if (!r.ok) return { ok: false, code: b.code || "SERVER_ERROR" };
        if (!b || b.ok !== true) return { ok: false, code: (b && b.code) || "SERVER_ERROR" };
        if (!b.eligible) return { ok: true, eligible: false, root: b.root, entries: 0, proof: [] };
        return {
          ok: true,
          eligible: true,
          root: b.root,
          entries: Number(b.entries),
          proof: b.proof || []
        };
      })
      .catch(function () { return { ok: false, code: "NETWORK" }; });
  }

  /* The share link's inviter, when the visitor arrived through one. The server
     records it with the wallet's first entry and settles the +1 after the
     invitee's claim; it never gates the claim itself. */
  function inviter() {
    try {
      var r = window.OMCReferral;
      if (r && typeof r.inviterAddress === "function") {
        var a = String(r.inviterAddress() || "").toLowerCase();
        if (/^0x[0-9a-f]{40}$/.test(a)) return a;
      }
    } catch (e) {}
    try {
      var m = /[?&]ref=([^&#]+)/.exec(location.search);
      if (m) {
        var p = decodeURIComponent(m[1]).toLowerCase();
        if (/^0x[0-9a-f]{40}$/.test(p)) return p;
      }
    } catch (e) {}
    return "";
  }
  function ownCode() {
    try {
      var r = window.OMCReferral;
      if (r && typeof r.myCode === "function") {
        var c = r.myCode() || "";
        if (/^OMC-[A-Z0-9]{8}$/.test(c)) return c;
      }
    } catch (e) {}
    return "";
  }

  /* Post-freeze wallets, and any wallet new today, get an EIP-712 ticket:
     the server records today's entry and signs it, the wallet sends one
     claim(entries, signature) transaction paying 0.01 BNB per entry. */
  function fetchTicket(addr) {
    var a = String(addr || "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a)) return Promise.resolve({ ok: false, code: "BAD_ADDRESS" });
    var url = "/api/airdrop/instant-auth?address=" + encodeURIComponent(a);
    var ref = inviter() && inviter() !== a ? inviter() : "";
    if (ref) url += "&ref=" + ref;
    var code = ownCode();
    if (code) url += "&code=" + encodeURIComponent(code);
    return apiFetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store"
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (b) { return { status: res.status, body: b }; });
      })
      .then(function (r) {
        var b = r.body || {};
        if (r.status === 503 || b.ok === false) return { ok: false, code: b.code || "TICKET_UNAVAILABLE" };
        if (!b.eligible) return { ok: true, eligible: false, entries: 0 };
        return {
          ok: true,
          eligible: true,
          entries: Number(b.entries),
          nonce: Number(b.nonce),
          signature: b.signature,
          contract: b.contract || CFG.instantClaim,
          feeWei: BigInt(b.feeWei),
          amountOmc: Number(b.amountOmc)
        };
      })
      .catch(function () { return { ok: false, code: "NETWORK" }; });
  }

  /* ---------------- chain switching ---------------- */

  function ensureChain() {
    var w = wallet();
    var p = w ? w.provider() : null;
    if (!p) return Promise.reject(new Error("NO_PROVIDER"));
    return p.request({ method: "eth_chainId" }).then(function (cid) {
      if (parseInt(cid, 16) === CFG.chainId) return true;
      return p
        .request({ method: "wallet_switchEthereumChain", params: [{ chainId: CFG.chainHex }] })
        .catch(function (e) {
          /* 4902 = the wallet has never seen this chain. Add it, once. */
          if (e && (e.code === 4902 || /unrecognized|not added|add chain/i.test(e.message || ""))) {
            return p.request({
              method: "wallet_addEthereumChain",
              params: [{
                chainId: CFG.chainHex,
                chainName: CFG.chainName,
                nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
                rpcUrls: [CFG.rpc[0]],
                blockExplorerUrls: [CFG.explorer]
              }]
            });
          }
          throw e;
        })
        .then(function () {
          return p.request({ method: "eth_chainId" }).then(function (cid2) {
            if (parseInt(cid2, 16) !== CFG.chainId) throw new Error("WRONG_CHAIN");
            return true;
          });
        });
    });
  }

  /* ---------------- status for the page ---------------- */

  /* { frozen, already, remaining, feeWei, amountOmc, pool } for the button.
     Every call is best-effort: a failing RPC hides the number, it never
     invents one. */
  function status(addr) {
    var a = String(addr || address() || "").toLowerCase();
    if (!a) return Promise.resolve({ ok: false, code: "NO_WALLET" });
    /* Both sources in parallel: the frozen Merkle proof for pre-freeze
       wallets, the instant ticket for everyone else. If one endpoint is
       unreachable from the visitor's network, the other still decides. */
    return Promise.all([fetchProof(a), fetchTicket(a)]).then(function (rs) {
      var p = rs[0];
      var t = rs[1];

      if (t && t.ok && t.eligible && t.entries > 0) {
        return {
          ok: true, eligible: true, instant: true, frozen: t.entries,
          already: 0, remaining: t.entries, feeWei: t.feeWei,
          amountOmc: t.amountOmc, ticket: t
        };
      }
      if (t && !t.ok && t.code === "POOL_EXHAUSTED") {
        return { ok: true, eligible: false, exhausted: true, reason: "POOL_EXHAUSTED" };
      }

      if (p.ok && p.eligible) {
        var base = { ok: true, eligible: true, frozen: p.entries };
        if (!CFG.airdrop) return Object.assign(base, { deployed: false, already: 0, remaining: p.entries });
        return readClaimed(a)
          .then(function (already) {
            var remaining = Math.max(0, p.entries - already);
            return Object.assign(base, {
              deployed: true,
              already: already,
              remaining: remaining,
              feeWei: BigInt(remaining) * FEE_PER_ENTRY,
              amountOmc: remaining * PER_ENTRY_OMC
            });
          })
          .catch(function () { return Object.assign(base, { deployed: true, degraded: true }); });
      }

      if (p.ok) {
        /* The proof endpoint answered and the wallet is not in the tree; the
           ticket agrees (or there is simply nothing to claim). */
        return { ok: true, eligible: false, frozen: 0, already: 0, remaining: 0, reason: "NOTHING_TO_CLAIM" };
      }

      /* The proof endpoint is unreachable. A USE_LEGACY ticket means the
         wallet is in the frozen tree, so its proof really is required. */
      if (t && !t.ok && t.code === "USE_LEGACY") {
        return { ok: false, code: p.code || "NETWORK" };
      }
      return { ok: false, code: (t && !t.ok && t.code) || p.code || "NETWORK" };
    });
  }

  /* ---------------- claim ---------------- */

  /* A fraction of BNB kept back for network gas on top of the per-entry fee.
     If the wallet cannot cover fee + this buffer the page says so before the
     wallet popup, instead of letting the node reject the transaction. */
  var GAS_BUFFER = 5n * 10n ** 14n;   /* 0.0005 BNB */

  function canAfford(addr, value) {
    return rpc("eth_getBalance", [addr, "latest"])
      .then(function (out) { return BigInt(out || "0x0") >= value + GAS_BUFFER; })
      .catch(function () { return true; });   /* RPC hiccup: let the wallet decide */
  }

  /* "poor" = cannot even pay the fee (no rescue, the visitor must top up).
     "short" = holds the fee but not fee + gas: the ops wallet drips a fixed
     dust amount server-side so the claim can go out. Anything else = "ok". */
  function affordKind(addr, value) {
    return rpc("eth_getBalance", [addr, "latest"])
      .then(function (out) {
        var bal = BigInt(out || "0x0");
        if (bal >= value + GAS_BUFFER) return "ok";
        if (bal >= value) return "short";
        return "poor";
      })
      .catch(function () { return "ok"; });
  }

  function waitForGas(addr, value) {
    var need = value + 2n * 10n ** 13n;     /* fee + 0.00002 BNB */
    var tries = 0;
    function poll() {
      return rpc("eth_getBalance", [addr, "latest"])
        .then(function (out) { return BigInt(out || "0x0") >= need; })
        .catch(function () { return false; })
        .then(function (there) {
          if (there || tries >= 8) return;  /* ~24 s, then let the wallet decide */
          tries += 1;
          return new Promise(function (res) { setTimeout(res, 3000); }).then(poll);
        });
    }
    return poll();
  }

  function dripThen(run, addr, value) {
    return apiFetch("/api/airdrop/gas-drip?address=" + encodeURIComponent(addr), {
      headers: { Accept: "application/json" }
    })
      .then(function (res) { return res.json().catch(function () { return null; }); })
      .catch(function () { return null; })
      .then(function (d) {
        if (!d || !d.ok) return { ok: false, code: "GAS_DRIP_FAILED", feeWei: value };
        return waitForGas(addr, value).then(run);
      });
  }

  function sendErrCode(err) {
    if (err && (err.code === 4001 || err.code === "ACTION_REJECTED")) return "USER_REJECTED";
    var m = (err && (err.message || (err.data && err.data.message))) || "";
    if (/insufficient funds|exceeds balance|insufficient balance/i.test(m)) return "INSUFFICIENT_FUNDS";
    return "SEND_FAILED";
  }

  function sendInstantClaim(a, t) {
    var value = BigInt(t.feeWei);
    var provider = wallet().provider();
    return provider
      .request({
        method: "eth_sendTransaction",
        params: [{
          from: a,
          to: t.contract,
          value: "0x" + value.toString(16),
          data: encodeInstantClaim(t.entries, t.signature)
        }]
      })
      .then(function (hash) {
        return {
          ok: true,
          hash: hash,
          entries: t.entries,
          amountOmc: t.amountOmc,
          feeWei: value,
          url: CFG.explorer + "/tx/" + hash
        };
      })
      .catch(function (err) { return { ok: false, code: sendErrCode(err) }; });
  }

  var busy = false;

  function claim() {
    if (busy) return Promise.resolve({ ok: false, code: "BUSY" });
    var a = address();
    if (!a) return Promise.resolve({ ok: false, code: "NO_WALLET" });
    if (!CFG.airdrop) return Promise.resolve({ ok: false, code: "NOT_DEPLOYED" });

    busy = true;
    return ensureChain()
      .then(function () { return Promise.all([fetchProof(a), fetchTicket(a)]); })
      .then(function (rs) {
        var p = rs[0];
        var t = rs[1];
        /* The instant ticket is self-contained (entry + signature), so it is
           tried first: it covers every non-tree wallet even when the proof
           endpoint is unreachable from the visitor's network. */
        if (t && t.ok && t.eligible && t.entries > 0) {
          return affordKind(a, BigInt(t.feeWei)).then(function (kind) {
            if (kind === "poor") return { ok: false, code: "INSUFFICIENT_FUNDS", feeWei: BigInt(t.feeWei) };
            if (kind === "short") return dripThen(function () { return sendInstantClaim(a, t); }, a, BigInt(t.feeWei));
            return sendInstantClaim(a, t);
          });
        }
        if (!p.ok) return p;
        if (!p.eligible) {
          if (t && !t.ok && t.code === "POOL_EXHAUSTED") return t;
          return { ok: false, code: "NOT_ELIGIBLE" };
        }
        /* Re-read the consumed entries on chain: the button may have been open
           on a shared screen for a while, and the wallet may hold a claim that
           this browser never saw. */
        return readClaimed(a).then(function (already) {
          var remaining = p.entries - already;
          if (remaining <= 0) return { ok: false, code: "ALREADY_CLAIMED", entries: p.entries };

          var value = BigInt(remaining) * FEE_PER_ENTRY;
          return affordKind(a, value).then(function (kind) {
            if (kind === "poor") return { ok: false, code: "INSUFFICIENT_FUNDS", feeWei: value };
            if (kind === "short") {
              return dripThen(function () {
                var provider = wallet().provider();
                return provider
                  .request({
                    method: "eth_sendTransaction",
                    params: [{
                      from: a,
                      to: CFG.airdrop,
                      value: "0x" + value.toString(16),
                      data: encodeClaim(remaining, p.entries, p.proof)
                    }]
                  })
                  .then(function (hash) {
                    return {
                      ok: true,
                      hash: hash,
                      entries: remaining,
                      amountOmc: remaining * PER_ENTRY_OMC,
                      feeWei: value,
                      url: CFG.explorer + "/tx/" + hash
                    };
                  })
                  .catch(function (err) { return { ok: false, code: sendErrCode(err) }; });
              }, a, value);
            }
            var provider = wallet().provider();
            return provider
              .request({
                method: "eth_sendTransaction",
                params: [{
                  from: a,
                  to: CFG.airdrop,
                  value: "0x" + value.toString(16),
                  data: encodeClaim(remaining, p.entries, p.proof)
                }]
              })
              .then(function (hash) {
                return {
                  ok: true,
                  hash: hash,
                  entries: remaining,
                  amountOmc: remaining * PER_ENTRY_OMC,
                  feeWei: value,
                  url: CFG.explorer + "/tx/" + hash
                };
              })
              .catch(function (err) { return { ok: false, code: sendErrCode(err) }; });
          });
        });
      })
      .catch(function (err) {
        var m = (err && err.message) || "";
        if (m === "NO_PROVIDER") return { ok: false, code: "NO_PROVIDER" };
        if (m === "WRONG_CHAIN") return { ok: false, code: "WRONG_CHAIN" };
        if (err && err.code === 4001) return { ok: false, code: "USER_REJECTED" };
        return { ok: false, code: "NETWORK" };
      })
      .then(function (r) { busy = false; return r; });
  }

  /* Poll for the receipt so the page can say "claimed" rather than "sent". */
  function waitForReceipt(hash, onTick) {
    var tries = 0;
    return new Promise(function (resolve) {
      (function poll() {
        tries++;
        rpc("eth_getTransactionReceipt", [hash])
          .then(function (r) {
            if (r && r.blockNumber) {
              resolve({ ok: r.status === "0x1", hash: hash, block: parseInt(r.blockNumber, 16), receipt: r });
              return;
            }
            if (tries > 40) { resolve({ ok: false, code: "TIMEOUT", hash: hash }); return; }
            if (onTick) onTick(tries);
            setTimeout(poll, 3000);
          })
          .catch(function () {
            if (tries > 40) { resolve({ ok: false, code: "TIMEOUT", hash: hash }); return; }
            setTimeout(poll, 3000);
          });
      })();
    });
  }

  window.OMCClaim = {
    config: CFG,
    isDeployed: function () { return !!CFG.airdrop; },
    perEntryOmc: PER_ENTRY_OMC,
    encodeClaim: encodeClaim,
    encodeInstantClaim: encodeInstantClaim,
    sel: SEL,
    proof: fetchProof,
    ticket: fetchTicket,
    status: status,
    claim: claim,
    waitForReceipt: waitForReceipt,
    claimedOf: readClaimed,
    poolRemaining: readPoolRemaining,
    T: T
  };
})();
