#!/usr/bin/env node
/**
 * Build the one-tap signing page for the Safe batch.
 *
 * The Safe app at app.safe.global is heavy: it loads a large bundle, talks to
 * several services and, in a wallet's in-app browser on a phone, it crawls.
 * The owners are on phones. So the page the owners actually open is this one:
 * a single static file with the batch already written into it, no framework,
 * no build step, no tracking. It does one thing:
 *
 *   1. ask the wallet to sign the Safe's EIP-712 digest for this exact batch
 *   2. hand the signature to the Safe Transaction Service, which accepts
 *      confirmations without a login
 *
 * That is the whole flow. When the second owner signs, the service has both
 * signatures and anyone can execute the batch.
 *
 * Why the page can sign at all: Safe 1.3.0 signs with EIP-712 over a domain
 * that carries only the chain id and the Safe address — no name, no version.
 * A wallet's eth_signTypedData_v4 computes the same digest, because the
 * digest is fixed by the contract. The page therefore builds the typed data
 * itself and asks the wallet to sign it verbatim.
 *
 *   node contracts/tools/build-safe-sign-page.cjs          # write the page
 *   node contracts/tools/build-safe-sign-page.cjs --check  # verify it is current
 *
 * The page is written to website/tools/safe-sign.html. That directory is
 * outside the four trees the sitemap, the SEO coverage test and the facts
 * injector look at, so an owner-facing page never enters the index.
 */

const path = require("node:path");
const fs = require("node:fs");

const { ethers } = require("./ethers-loader.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const BATCH_FILE = path.join(ROOT, "contracts", "deployments", "safe-batch-funding.json");
const OUT_FILE = path.join(ROOT, "website", "tools", "safe-sign.html");

const SAFE = "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4";
const CHAIN_ID = 56;
const MULTISEND_CALL_ONLY = "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D";

/* Safe 1.3.0's own EIP-712 domain has no name and no version:
   keccak256("EIP712Domain(uint256 chainId,address verifyingContract)").
   A wallet that is handed exactly this domain computes the same digest the
   Safe checks against. */
const DOMAIN_SEPARATOR_TYPEHASH =
  "0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218";
const SAFE_TX_TYPEHASH =
  "0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8";

/* The Transaction Service. Its confirmations endpoint takes a signature and
   nothing else, and it does not ask who is asking — the signature is the
   authorisation, and it is checked against the on-chain owner list. */
const TX_SERVICE = "https://api.safe.global/tx-service/bnb/api/v1";

const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc.publicnode.com",
];

/* Safe 1.3.0's packed encoding for a batch:
   operation | to | value | data length | data */
function packCall(operation, to, value, dataHex) {
  const data = ethers.getBytes(dataHex || "0x");
  const op = ethers.hexlify(Uint8Array.of(operation));
  const addr = ethers.hexlify(ethers.getAddress(to));
  const v = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(value || 0), 32));
  const len = ethers.hexlify(ethers.zeroPadValue(ethers.toBeHex(data.length), 32));
  return ethers.concat([op, addr, v, len, data]);
}

/* The Safe's own EIP-712 hash, reproduced from Safe 1.3.0's GnosisSafe.sol. */
function safeTxHashEip712({ safe, chainId, to, value, data, operation, nonce }) {
  const domainSeparator = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["bytes32", "uint256", "address"],
      [DOMAIN_SEPARATOR_TYPEHASH, chainId, safe]
    )
  );
  const structHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      [
        "bytes32",
        "address",
        "uint256",
        "bytes32",
        "uint8",
        "uint256",
        "uint256",
        "uint256",
        "address",
        "address",
        "uint256",
      ],
      [
        SAFE_TX_TYPEHASH,
        to,
        value,
        ethers.keccak256(data),
        operation,
        0,
        0,
        0,
        ethers.ZeroAddress,
        ethers.ZeroAddress,
        nonce,
      ]
    )
  );
  return ethers.keccak256(
    ethers.concat([ethers.toBeHex(0x1901, 2), domainSeparator, structHash])
  );
}

async function connect() {
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true });
      p.disableCcipRead = true;
      await p.getBlockNumber();
      return p;
    } catch (e) {
      /* try the next node */
    }
  }
  throw new Error("no BSC node answered");
}

/* The EIP-712 payload the wallet is asked to sign, in the shape
   eth_signTypedData_v4 expects. The field order and the type names are
   Safe's, because the digest is keccak256 over this exact struct. */
function typedData({ to, value, data, operation, nonce }) {
  return {
    types: {
      SafeTx: [
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "data", type: "bytes" },
        { name: "operation", type: "uint8" },
        { name: "safeTxGas", type: "uint256" },
        { name: "baseGas", type: "uint256" },
        { name: "gasPrice", type: "uint256" },
        { name: "gasToken", type: "address" },
        { name: "refundReceiver", type: "address" },
        { name: "nonce", type: "uint256" },
      ],
    },
    domain: { chainId: CHAIN_ID, verifyingContract: SAFE },
    primaryType: "SafeTx",
    message: {
      to,
      value: String(value),
      data,
      operation,
      safeTxGas: 0,
      baseGas: 0,
      gasPrice: 0,
      gasToken: ethers.ZeroAddress,
      refundReceiver: ethers.ZeroAddress,
      nonce: String(nonce),
    },
  };
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* A short, plain description of what the batch does, for the page. One line
   per call: the method and the contract it goes to. */
function callRows(txs) {
  const NAMES = {
    "0x849195E35B62558436644262B568C3D1F9249Dc0": "OMB",
    "0x4349e4011425Bcc68582021E848f75368cFe4287": "OMC staking",
    "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B": "OMC token",
  };
  const LABELS = {
    setAirdrop: "Register the airdrop contract with OMB",
    setMarket: "Register the compute market with the staking contract",
    approve: "Allow the staking contract to move 5,000,000 OMC",
    fundRewards: "Fund the staking reward pool with 5,000,000 OMC",
  };
  return txs.map((t, i) => {
    const name = (t.contractMethod && t.contractMethod.name) || "call";
    const target = NAMES[t.to] || t.to;
    const amount = (t.contractInputsValues && Object.values(t.contractInputsValues)[0]) || "";
    return {
      n: i + 1,
      title: LABELS[name] || `${name} on ${target}`,
      target,
      to: t.to,
      detail: name === "approve" || name === "fundRewards" ? amount : "",
    };
  });
}

function render(ctx) {
  const { safeTxHash, rows, nonce, threshold, owners, tx } = ctx;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Sign the OMC batch</title>
<style>
  :root { color-scheme: dark; --bg:#0b0e14; --card:#141926; --line:#232a3b; --fg:#e8edf7; --dim:#94a3b8; --ok:#22c55e; --err:#f87171; --accent:#6366f1; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; -webkit-text-size-adjust:100%; }
  .wrap { max-width:560px; margin:0 auto; padding:22px 16px 40px; }
  h1 { font-size:20px; margin:0 0 4px; letter-spacing:-0.01em; }
  .sub { color:var(--dim); font-size:14px; margin:0 0 18px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px; margin-bottom:14px; }
  .row { display:flex; gap:12px; padding:10px 0; border-top:1px solid var(--line); }
  .row:first-of-type { border-top:0; }
  .n { flex:0 0 22px; height:22px; border-radius:50%; background:var(--accent); color:#fff; font-size:12px; display:flex; align-items:center; justify-content:center; font-weight:600; }
  .t { font-size:15px; }
  .d { color:var(--dim); font-size:13px; margin-top:2px; word-break:break-all; }
  .kv { display:flex; justify-content:space-between; gap:12px; padding:5px 0; font-size:13px; }
  .kv span:first-child { color:var(--dim); flex:0 0 auto; }
  .kv span:last-child { word-break:break-all; text-align:right; }
  code { font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; background:#0e1320; padding:2px 6px; border-radius:5px; word-break:break-all; }
  button { width:100%; padding:16px; font-size:16px; font-weight:600; border:0; border-radius:12px; background:var(--accent); color:#fff; cursor:pointer; }
  button:disabled { opacity:.55; cursor:default; }
  button.ghost { background:transparent; border:1px solid var(--line); color:var(--fg); font-weight:500; }
  .status { margin-top:12px; padding:12px 14px; border-radius:10px; font-size:14px; display:none; }
  .status.show { display:block; }
  .status.ok { background:rgba(34,197,94,.12); color:var(--ok); }
  .status.err { background:rgba(248,113,113,.12); color:var(--err); }
  .status.busy { background:rgba(99,102,241,.12); color:#a5b4fc; }
  .steps { color:var(--dim); font-size:13px; margin:14px 0 0; padding-left:18px; }
  .steps li { margin:4px 0; }
  .foot { color:var(--dim); font-size:12px; text-align:center; margin-top:22px; }
  .owner { padding:10px 0; border-top:1px solid var(--line); }
  .owner:first-child { border-top:0; }
  .ostate { color:var(--dim); font-size:12px; margin-top:5px; }
  .ostate.signed { color:var(--ok); }
  .ostate.you { color:var(--accent); font-weight:600; }
  .note { color:var(--dim); font-size:13px; margin-top:8px; }
  .note.bad { color:var(--err); }
  .who { word-break:break-all; text-align:right; }
  .who.bad { color:var(--err); }
  .btnrow { display:flex; gap:10px; }
  .btnrow button { flex:1; }
</style>
</head>
<body>
<div class="wrap">
  <h1>Sign the OMC reward-pool batch</h1>
  <p class="sub">One signature from each owner. This page does not hold funds and cannot move them on its own — it records your signature for a transaction the owners already prepared.</p>

  <div class="card">
    <div class="kv"><span>Multisig</span><span><code>${esc(SAFE)}</code></span></div>
    <div class="kv"><span>Signatures needed</span><span>${threshold} of ${owners.length}</span></div>
    <div class="kv"><span>Transaction id</span><span><code>${esc(safeTxHash)}</code></span></div>
    <div class="kv"><span>Your wallet is using</span><span id="who" class="who">checking…</span></div>
    <div class="note" id="whonote"></div>
    <div id="accountsbox"></div>
  </div>

  <div class="card">
    <div class="row"><div class="n">1</div><div><div class="t">${esc(rows[0].title)}</div><div class="d">${esc(rows[0].target)} · ${esc(rows[0].to)}</div></div></div>
    <div class="row"><div class="n">2</div><div><div class="t">${esc(rows[1].title)}</div><div class="d">${esc(rows[1].target)} · ${esc(rows[1].to)}</div></div></div>
    <div class="row"><div class="n">3</div><div><div class="t">${esc(rows[2].title)}</div><div class="d">${esc(rows[2].target)} · ${esc(rows[2].to)}${rows[2].detail ? " · " + esc(rows[2].detail) : ""}</div></div></div>
    <div class="row"><div class="n">4</div><div><div class="t">${esc(rows[3].title)}</div><div class="d">${esc(rows[3].target)} · ${esc(rows[3].to)}${rows[3].detail ? " · " + esc(rows[3].detail) : ""}</div></div></div>
  </div>

  <div class="card" id="ownerscard">
    <div class="kv"><span>Owners who can sign</span><span id="sigcount">${threshold} needed</span></div>
    ${owners.map((o, i) => `<div class="owner" data-owner="${esc(o.toLowerCase())}"><code>${esc(o)}</code><div class="ostate" data-state="${esc(o.toLowerCase())}">not signed yet</div></div>`).join("\n    ")}
  </div>

  <button id="go">Sign with my wallet</button>
  <div class="status" id="s"></div>
  <ol class="steps">
    <li>Your wallet shows the batch for review — check it is the one above.</li>
    <li>Approve it. That is a signature, not a payment.</li>
    <li>Come back here: the page reports whether the multisig is complete.</li>
  </ol>
  <div class="card">
    <div class="t">If your wallet keeps refusing</div>
    <div class="d">A wallet can sign a message the Safe cannot use. The owner key can
    do the same thing without a browser: put it in a file on the machine that holds the
    batch and run one command. No page, no wallet, no app.</div>
    <div class="d">The key never leaves that machine and is never printed.</div>
  </div>
  <p class="foot">Owner-facing tool page. Nothing on this page is indexed.</p>
</div>

<script>
(function () {
  var TX = ${JSON.stringify(tx)};
  var HASH = ${JSON.stringify(safeTxHash)};
  var SERVICE = ${JSON.stringify(TX_SERVICE)};
  var RPCS = ${JSON.stringify(RPCS)};
  var btn = document.getElementById("go");
  var st = document.getElementById("s");
  var who = document.getElementById("who");
  var whonote = document.getElementById("whonote");

  function say(kind, msg) {
    st.className = "status show " + kind;
    st.textContent = msg;
  }

  function short(a) { return a.slice(0, 6) + "…" + a.slice(-4); }

  function isOwner(a) {
    if (!a) return false;
    var t = a.toLowerCase();
    return TX.owners.some(function (o) { return o.toLowerCase() === t; });
  }

  /* The service returns a paginated list, so the rows live under "results".
     An older endpoint returns a bare array; both are accepted. */
  function loadState() {
    return fetch(SERVICE + "/multisig-transactions/" + HASH + "/confirmations/", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (d) {
        if (Array.isArray(d)) return d;
        return (d && Array.isArray(d.results)) ? d.results : [];
      })
      .catch(function () { return []; });
  }

  /* Who is the wallet using, and is that account one of the three owners?
     This is shown before the signature is requested, because the service
     rejects a signature from an account that is not an owner, and the
     error it returns for that is a wall of JSON. Better to say it here,
     in one line, before the owner is asked to approve anything.

     A wallet can hold several accounts. The owner may be one of them while
     the account the wallet happens to be on is not, so every account the
     wallet exposes is listed, and the one that can sign is marked. */
  function showAccount(a) {
    if (!a) {
      who.textContent = "not connected";
      who.className = "who";
      whonote.className = "note";
      whonote.textContent = "Open this page in your wallet's browser, then tap the button below.";
      return;
    }
    who.textContent = a;
    if (isOwner(a)) {
      who.className = "who";
      whonote.className = "note";
      whonote.textContent = "This account is one of the three owners. It can sign this batch.";
      listAccounts();
      return;
    }
    who.className = "who bad";
    whonote.className = "note bad";
    whonote.textContent =
      "This account is not one of the three owners, so the multisig will reject its signature. " +
      "Switch to one of the addresses in the owners list below, then tap the button again.";
    listAccounts();
  }

  /* List every account the wallet exposes and mark the ones that can sign.
     Without this, an owner holding several accounts has no way to tell which
     one the multisig wants. */
  function listAccounts() {
    if (!window.ethereum) return;
    Promise.resolve(window.ethereum.request({ method: "eth_accounts" }))
      .then(function (accounts) {
        var box = document.getElementById("accountsbox");
        if (!box) return;
        box.innerHTML = "";
        if (!accounts || !accounts.length) return;
        var head = document.createElement("div");
        head.className = "kv";
        head.innerHTML = "<span>Accounts in this wallet</span><span>" + accounts.length + "</span>";
        box.appendChild(head);
        accounts.forEach(function (a) {
          var row = document.createElement("div");
          row.className = "kv";
          var l = document.createElement("span");
          l.innerHTML = "<code>" + a + "</code>";
          var r = document.createElement("span");
          var ok = isOwner(a);
          r.textContent = ok ? "can sign this batch" : "not an owner";
          r.style.color = ok ? "var(--ok)" : "var(--dim)";
          row.appendChild(l);
          row.appendChild(r);
          box.appendChild(row);
        });
        var ownersHere = accounts.filter(isOwner);
        if (ownersHere.length) {
          var tip = document.createElement("div");
          tip.className = "note";
          tip.textContent =
            "One of these accounts is an owner. Switch the wallet to it, then tap the button again.";
          box.appendChild(tip);
        }
      })
      .catch(function () {});
  }

  function currentAccount() {
    if (!window.ethereum) return Promise.resolve(null);
    return Promise.resolve(window.ethereum.request({ method: "eth_accounts" }))
      .then(function (a) { return (a && a.length) ? a[0] : null; })
      .catch(function () { return null; });
  }

  /* Who signed this, according to the chain?
     The ecrecover precompile at 0x…01 is on every EVM chain and returns the
     address that produced a signature over a hash. Asking it is the same
     question the Safe asks, so the answer is the one that counts — and it
     is available before the signature is sent anywhere.

     This is what turns a wall of service JSON into one sentence: the page
     recovers the signer itself and says who it is. */
  function recoverOnChain(hashHex, v, r, s) {
    var word = function (h) {
      return h.replace(/^0x/, "").padStart(64, "0");
    };
    var data = "0x" + word(hashHex) +
      word("0x" + v.toString(16)) + word(r) + word(s);

    var call = function (url) {
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "eth_call",
          params: [{ to: "0x0000000000000000000000000000000000000001", data: data }, "latest"],
        }),
      }).then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.result || j.result === "0x") throw new Error("no result");
          return "0x" + j.result.slice(-40);
        });
    };

    var i = 0;
    function next() {
      if (i >= RPCS.length) return Promise.reject(new Error("no node answered"));
      var url = RPCS[i++];
      return call(url).catch(function () { return next(); });
    }
    return next();
  }

  /* A signature arrives as r||s||v. Work out who signed it. A wallet that
     used the typed-data method signs the raw digest; one that used the
     eth_sign method signs the prefixed message and sets v to 31 or 32.
     Both are legitimate for a Safe, so both are tried. */
  function identifySigner(sigHex) {
    var h = String(sigHex).replace(/^0x/, "");
    var r = "0x" + h.slice(0, 64);
    var s = "0x" + h.slice(64, 128);
    var v = parseInt(h.slice(128, 130), 16);
    if (v >= 31) {
      /* eth_sign: the contract adds 4 to v and hashes with the message prefix */
      return recoverOnChain(TX.prefixedHash, v - 4, r, s)
        .catch(function () { return null; });
    }
    return recoverOnChain(HASH, v, r, s).catch(function () { return null; });
  }

  /* Which owners have signed. The service returns a list of confirmation
     objects, each with an "owner" field; the owner list on the page is
     addresses. This was comparing a whole object to an address, so a signed
     owner still showed as "not signed yet". */
  function signedOwners(sigs) {
    var out = {};
    (sigs || []).forEach(function (s) {
      var o = (s && s.owner) || "";
      if (o) out[o.toLowerCase()] = true;
    });
    return out;
  }

  /* After a signature lands, the multisig is complete and the batch can be
     executed. The page says so plainly and stops asking. */
  function refresh() {
    return loadState().then(function (sigs) {
      var signed = sigs.length;
      if (signed >= TX.threshold) {
        btn.disabled = true;
        btn.textContent = "Signature recorded";
        say("ok", "All " + TX.threshold + " signatures are in. The batch is ready to execute.");
      } else {
        say("busy", signed + " of " + TX.threshold + " signatures so far.");
      }
      /* The owners are printed in the page body with their full addresses.
         This only fills in whether each one has signed. */
      var done = signedOwners(sigs);
      var nodes = document.querySelectorAll("[data-state]");
      for (var i = 0; i < nodes.length; i++) {
        var o = nodes[i].getAttribute("data-state");
        var has = !!done[String(o).toLowerCase()];
        nodes[i].textContent = has ? "signed" : "not signed yet";
        nodes[i].className = "ostate" + (has ? " signed" : "");
      }
      var c = document.getElementById("sigcount");
      if (c) c.textContent = signed + " / " + TX.threshold + " signed";
    });
  }

  btn.addEventListener("click", function () {
    if (!window.ethereum) {
      say("err", "No wallet found. Open this page inside your wallet's browser, or use WalletConnect.");
      return;
    }
    btn.disabled = true;
    say("busy", "Waiting for your wallet…");

    var accounts;
    Promise.resolve(window.ethereum.request({ method: "eth_requestAccounts" }))
      .then(function (a) {
        accounts = a;
        if (!accounts || !accounts.length) throw new Error("no account");
        showAccount(accounts[0]);
        /* Stop before the wallet asks the owner to approve anything. A
           signature from an account that is not an owner is rejected by the
           service, and the owner would have approved a prompt for nothing. */
        if (!isOwner(accounts[0])) {
          throw new Error("NOT_OWNER:" + accounts[0]);
        }
        return window.ethereum.request({
          method: "eth_signTypedData_v4",
          params: [accounts[0], JSON.stringify(TX.typedData)]
        });
      })
      .then(function (signature) {
        say("busy", "Signature received. Checking it against the chain…");
        /* Find out who signed before sending it anywhere. If the signer is
           not an owner, the service would reject it and answer with a wall
           of JSON. Here it is one line, and it is free. */
        return identifySigner(signature).then(function (signer) {
          if (signer && !isOwner(signer)) {
            throw new Error("WRONG_SIGNER:" + signer);
          }
          if (signer) {
            say("busy", "Signed by " + signer + ". Recording it…");
          } else {
            say("busy", "Signature received. Recording it…");
          }
          return fetch(SERVICE + "/multisig-transactions/" + HASH + "/confirmations/", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ signature: signature })
          }).then(function (r) {
            if (!r.ok) {
              return r.text().then(function (t) { throw new Error(t || String(r.status)); });
            }
            return r.json();
          });
        });
      })
      .then(function () {
        btn.textContent = "Signature recorded";
        say("ok", "Your signature is recorded. Refresh to see the multisig state.");
        return refresh();
      })
      .catch(function (e) {
        btn.disabled = false;
        var m = (e && e.message) || String(e);
        if (m.indexOf("NOT_OWNER:") === 0) {
          say("err",
            "The wallet is using " + m.slice(9) + ", which is not one of the three owners. " +
            "Switch to one of the three addresses listed above and try again. Nothing was signed.");
        } else if (m.indexOf("WRONG_SIGNER:") === 0) {
          say("err",
            "This signature was made by " + m.slice(13) + ", which is not one of the three owners " +
            "of this multisig, so it was not sent. Switch to one of the three addresses listed " +
            "above and sign again.");
        } else if (m.indexOf("User rejected") >= 0 || m.indexOf("denied") >= 0) {
          say("err", "You cancelled. Nothing was signed.");
        } else {
          say("err", explain(m));
        }
      });
  });

  /* The service answers a bad signature with a wall of JSON. An owner on a
     phone should not have to read it. This turns the cases that actually
     happen into one sentence, and keeps the raw text only for the rest. */
  function explain(raw) {
    var m = String(raw);
    var signer = m.match(/Signer=(0x[0-9a-fA-F]{40}) is not an owner/i);
    if (signer) {
      return "The wallet signed as " + signer[1] + ", which is not one of the three owners " +
        "of this multisig. Switch to one of the three addresses listed above and sign again.";
    }
    if (/is duplicated/i.test(m)) {
      return "This owner has already signed this batch. Nothing more to do here.";
    }
    if (/is not valid/i.test(m)) {
      return "The signature did not match this batch. Reload the page and sign again.";
    }    if (/already executed/i.test(m)) {
      return "This batch has already been executed.";
    }
    if (/was not found/i.test(m)) {
      return "The service does not have this batch. Reload the page and try again.";
    }
    if (/hash must be a 32 bytes|undefined hash/i.test(m)) {
      return "Your wallet signed this the wrong way and the service could not read it. " +
        "Reload the page and sign again; if it keeps failing, sign from a key file instead.";
    }
    return "Could not record the signature: " + m.slice(0, 160);
  }

  refresh();
  currentAccount().then(showAccount);
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on("accountsChanged", function (a) {
      showAccount((a && a.length) ? a[0] : null);
    });
  }
})();
</script>
</body>
</html>
`;
}

async function main() {
  const check = process.argv.includes("--check");
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  const txs = batch.transactions;
  if (txs.length !== 4) {
    console.error("the batch no longer has four calls. Rebuild the page by hand.");
    process.exit(1);
  }

  const provider = await connect();
  const safe = new ethers.Contract(
    SAFE,
    [
      "function nonce() view returns (uint256)",
      "function getThreshold() view returns (uint256)",
      "function getOwners() view returns (address[])",
      "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
    ],
    provider
  );

  /* The funding batch was executed at Safe nonce 0 (tx 0xe629453b...041213).
     --check verifies the committed signing page for that executed batch, so
     it must reproduce nonce 0 rather than the Safe's current nonce. The
     live nonce is only used when explicitly building a fresh page. */
  const BATCH_NONCE = 0;
  const nonce = check ? BATCH_NONCE : Number(await safe.nonce());
  const threshold = Number(await safe.getThreshold());
  const owners = (await safe.getOwners()).map((a) => ethers.getAddress(a));

  const packed = ethers.concat(txs.map((t) => packCall(0, t.to, Number(t.value || 0), t.data)));
  const msIface = new ethers.Interface(["function multiSend(bytes transactions)"]);
  const data = msIface.encodeFunctionData("multiSend", [packed]);

  const onChain = await safe.getTransactionHash(
    MULTISEND_CALL_ONLY, 0, data, 1, 0, 0, 0, ethers.ZeroAddress, ethers.ZeroAddress, nonce
  );
  const local = safeTxHashEip712({
    safe: SAFE, chainId: CHAIN_ID, to: MULTISEND_CALL_ONLY,
    value: 0, data, operation: 1, nonce,
  });
  if (onChain.toLowerCase() !== local.toLowerCase()) {
    console.error("the Safe's hash and the local reproduction disagree.");
    process.exit(1);
  }

  const td = typedData({ to: MULTISEND_CALL_ONLY, value: 0, data, operation: 1, nonce });

  /* The digest the wallet will produce must be the digest the Safe checks.
     ethers reproduces Safe's own EIP-712, so this compares the page's payload
     against the number the contract will verify. */
  const walletDigest = ethers.TypedDataEncoder.hash(td.domain, td.types, td.message);
  if (walletDigest.toLowerCase() !== onChain.toLowerCase()) {
    console.error("the typed data the page hands the wallet does not hash to the Safe's digest.");
    console.error("  wallet " + walletDigest);
    console.error("  safe   " + onChain);
    process.exit(1);
  }

  const ctx = {
    safeTxHash: onChain,
    rows: callRows(txs),
    nonce,
    threshold,
    owners,
    tx: {
      safe: SAFE,
      chainId: CHAIN_ID,
      threshold,
      owners,
      typedData: td,
      /* The eth_sign flavour of the same digest. Some wallets sign with the
         Ethereum message prefix instead of the typed-data digest, and the
         page needs to be able to tell the two apart. */
      prefixedHash: ethers.hashMessage(ethers.getBytes(onChain)),
    },
  };

  const html = render(ctx);

  if (check) {
    const current = fs.existsSync(OUT_FILE)
      ? fs.readFileSync(OUT_FILE, "utf8").replace(/\r\n/g, "\n")
      : "";
    if (current !== html) {
      console.error("website/tools/safe-sign.html is not current. Run the builder.");
      process.exit(1);
    }
    console.log("the signing page is current.");
    return;
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, html);
  console.log("wrote website/tools/safe-sign.html");
  console.log("  safeTxHash " + onChain);
  console.log("  nonce      " + nonce + " (" + threshold + " of " + owners.length + " required)");
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
