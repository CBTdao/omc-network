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
  </div>

  <div class="card">
    <div class="row"><div class="n">1</div><div><div class="t">${esc(rows[0].title)}</div><div class="d">${esc(rows[0].target)} · ${esc(rows[0].to)}</div></div></div>
    <div class="row"><div class="n">2</div><div><div class="t">${esc(rows[1].title)}</div><div class="d">${esc(rows[1].target)} · ${esc(rows[1].to)}</div></div></div>
    <div class="row"><div class="n">3</div><div><div class="t">${esc(rows[2].title)}</div><div class="d">${esc(rows[2].target)} · ${esc(rows[2].to)}${rows[2].detail ? " · " + esc(rows[2].detail) : ""}</div></div></div>
    <div class="row"><div class="n">4</div><div><div class="t">${esc(rows[3].title)}</div><div class="d">${esc(rows[3].target)} · ${esc(rows[3].to)}${rows[3].detail ? " · " + esc(rows[3].detail) : ""}</div></div></div>
  </div>

  <button id="go">Sign with my wallet</button>
  <div class="status" id="s"></div>
  <ol class="steps">
    <li>Your wallet shows the batch for review — check it is the one above.</li>
    <li>Approve it. That is a signature, not a payment.</li>
    <li>Come back here: the page reports whether the multisig is complete.</li>
  </ol>
  <p class="foot">Owner-facing tool page. Nothing on this page is indexed.</p>
</div>

<script>
(function () {
  var TX = ${JSON.stringify(tx)};
  var HASH = ${JSON.stringify(safeTxHash)};
  var SERVICE = ${JSON.stringify(TX_SERVICE)};
  var btn = document.getElementById("go");
  var st = document.getElementById("s");

  function say(kind, msg) {
    st.className = "status show " + kind;
    st.textContent = msg;
  }

  function short(a) { return a.slice(0, 6) + "…" + a.slice(-4); }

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

  /* After a signature lands, the multisig is complete and the batch can be
     executed. The page says so plainly and stops asking. */
  function refresh() {
    return loadState().then(function (sigs) {
      var owners = TX.owners;
      var signed = sigs.length;
      if (signed >= TX.threshold) {
        btn.disabled = true;
        btn.textContent = "Signature recorded";
        say("ok", "All " + TX.threshold + " signatures are in. The batch is ready to execute.");
      } else {
        say("busy", signed + " of " + TX.threshold + " signatures so far.");
      }
      var old = document.getElementById("ownersbox");
      if (old) old.remove();
      var box = document.createElement("div");
      box.id = "ownersbox";
      box.className = "card";
      var h = document.createElement("div");
      h.className = "kv";
      h.innerHTML = "<span>Owners</span><span>" + signed + " / " + TX.threshold + " signed</span>";
      box.appendChild(h);
      owners.forEach(function (o) {
        var isSigned = sigs.some(function (s) { return s.toLowerCase() === o.toLowerCase(); });
        var r = document.createElement("div");
        r.className = "kv";
        var l = document.createElement("span");
        l.textContent = short(o);
        var rr = document.createElement("span");
        rr.textContent = isSigned ? "signed" : "not yet";
        rr.style.color = isSigned ? "var(--ok)" : "var(--dim)";
        r.appendChild(l); r.appendChild(rr);
        box.appendChild(r);
      });
      var anchor = btn.parentNode;
      anchor.insertBefore(box, btn);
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
        return window.ethereum.request({
          method: "eth_signTypedData_v4",
          params: [accounts[0], JSON.stringify(TX.typedData)]
        });
      })
      .then(function (signature) {
        say("busy", "Signature received. Recording it…");
        return fetch(SERVICE + "/multisig-transactions/" + HASH + "/confirmations/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ signature: signature })
        }).then(function (r) {
          if (!r.ok) return r.text().then(function (t) { throw new Error(t || r.status); });
          return r.json();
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
        if (m.indexOf("User rejected") >= 0 || m.indexOf("denied") >= 0) {
          say("err", "You cancelled. Nothing was signed.");
        } else {
          say("err", "Could not record the signature: " + m.slice(0, 160));
        }
      });
  });

  refresh();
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

  const nonce = Number(await safe.nonce());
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
    },
  };

  const html = render(ctx);

  if (check) {
    const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8") : "";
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
