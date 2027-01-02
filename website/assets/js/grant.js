/* Compute Grant page: application form → /api/grant/apply, public wall ← /api/grant/list.
   No dependencies. All user-supplied text is rendered with textContent. */
(function initGrant() {
  var form = document.getElementById("grantForm");
  var wall = document.getElementById("grantWall");
  var countsEl = document.getElementById("grantCounts");
  var msgEl = document.getElementById("grantMsg");
  var submitBtn = document.getElementById("grantSubmit");
  var amountEl = document.getElementById("gAmount");
  if (!form || !wall) return;
  var closed = false;

  /* The page's own language at load time (before i18n can swap text in place). */
  var LANG = (document.documentElement.lang || "en").toLowerCase().indexOf("zh") === 0 ? "zh" : "en";

  var S = LANG === "zh"
    ? {
        loading: "正在加载申请…",
        empty: "还没有申请。提交你的申请，它会立刻显示在这里。",
        unavailable: "申请服务暂时不可用，请稍后再试。",
        counts: function (c) {
          return "共 " + c.total + " 份申请 · 已通过 " + (c.approved + c.granted) + " 份 · 已发放 " + c.granted + " 份";
        },
        status: { pending: "审核中", approved: "已通过", granted: "已发放" },
        sampleTag: "样板 · 第一方需求",
        sampleNote: "标注「样板」的条目是 OMC 自身作为需求方的真实采购示例，用来展示填写格式；不计入上方申请总数。",
        locale: "zh-CN",
        sending: "正在提交…",
        submit: "提交申请 →",
        ok: "已提交并公示。你的申请已出现在下方列表中。",
        closed: "本期申请已结束（截至 2027-04-02）。",
        notOpen: "本期申请尚未开放。",
        err: {
          BAD_STUDIO: "请填写 2–80 个字符的工作室名称。",
          BAD_USE_CASE: "请填写至少 8 个字符的用途说明。",
          BAD_AMOUNT: "申请额度需为 $100–$500 之间的整数。",
          BAD_CONTACT: "请填写有效的邮箱或 X 账号（如 @studio）。",
          BAD_LINK: "链接需以 http:// 或 https:// 开头。",
          CONSENT_REQUIRED: "请先勾选同意公示。",
          DUPLICATE: "该工作室已有一份进行中的申请，无需重复提交。",
          RATE_LIMITED: "提交过于频繁，请 24 小时后再试。",
          CAMPAIGN_CLOSED: "本期申请已结束（截至 2027-04-02）。",
          CAMPAIGN_NOT_OPEN: "本期申请尚未开放。",
          DEFAULT: "提交失败，请稍后再试。"
        }
      }
    : {
        loading: "Loading applications…",
        empty: "No applications yet. Submit yours and it will appear here right away.",
        unavailable: "The application service is temporarily unavailable. Please try again shortly.",
        counts: function (c) {
          return c.total + (c.total === 1 ? " application" : " applications") +
            " · " + (c.approved + c.granted) + " approved · " + c.granted + " credited";
        },
        status: { pending: "Under review", approved: "Approved", granted: "Credited" },
        sampleTag: "Sample · first-party demand",
        sampleNote: "Entries marked Sample are real internal demand from OMC itself, shown to illustrate the format. They are not counted in the application total above.",
        locale: "en-GB",
        sending: "Submitting…",
        submit: "Submit application →",
        ok: "Submitted and listed. Your application now appears on the wall below.",
        closed: "The open call has closed (ended 2027-04-02).",
        notOpen: "The open call is not open yet.",
        err: {
          BAD_STUDIO: "Enter a studio name of 2–80 characters.",
          BAD_USE_CASE: "Describe the use case in at least 8 characters.",
          BAD_AMOUNT: "Request a whole-dollar amount between $100 and $500.",
          BAD_CONTACT: "Enter a valid email or X handle (e.g. @studio).",
          BAD_LINK: "The link must start with http:// or https://.",
          CONSENT_REQUIRED: "Please tick the consent box first.",
          DUPLICATE: "This studio already has a live application.",
          RATE_LIMITED: "Too many submissions from this connection. Try again in 24 hours.",
          CAMPAIGN_CLOSED: "The open call has closed (ended 2027-04-02).",
          CAMPAIGN_NOT_OPEN: "The open call is not open yet.",
          DEFAULT: "Submission failed. Please try again shortly."
        }
      };

  function setMsg(text, kind) {
    msgEl.textContent = text || "";
    msgEl.className = "grant-msg" + (kind ? " " + kind : "");
  }

  function fmtDate(iso) {
    try {
      return new Intl.DateTimeFormat(S.locale, {
        timeZone: "Asia/Shanghai", year: "numeric", month: "short", day: "2-digit"
      }).format(new Date(iso));
    } catch (e) {
      return String(iso || "").slice(0, 10);
    }
  }

  /* ---- amount quick-picks ---- */
  var chips = Array.prototype.slice.call(document.querySelectorAll(".grant-chip"));
  function syncChips() {
    var v = String(amountEl.value).trim();
    chips.forEach(function (c) {
      c.classList.toggle("on", c.getAttribute("data-amt") === v);
    });
  }
  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      amountEl.value = c.getAttribute("data-amt");
      syncChips();
    });
  });
  if (amountEl) amountEl.addEventListener("input", syncChips);
  syncChips();

  /* ---- wall ---- */
  function renderWall(data) {
    wall.textContent = "";
    var counts = data.counts || { pending: 0, approved: 0, granted: 0, total: 0 };
    if (countsEl) countsEl.textContent = S.counts(counts);

    var samples = data.samples || [];
    var items = data.items || [];
    if (!samples.length && !items.length) {
      var e = document.createElement("div");
      e.className = "grant-empty";
      e.textContent = S.empty;
      wall.appendChild(e);
      return;
    }

    if (samples.length) {
      var note = document.createElement("p");
      note.className = "grant-sample-note";
      note.textContent = S.sampleNote;
      wall.appendChild(note);
    }

    samples.concat(items).forEach(function (it) {
      var row = document.createElement("article");
      row.className = "grant-item" + (it.sample ? " is-sample" : "");

      var ava = document.createElement("div");
      ava.className = "grant-ava";
      ava.setAttribute("aria-hidden", "true");
      ava.textContent = String(it.studio || "?").trim().charAt(0).toUpperCase() || "?";

      var main = document.createElement("div");
      main.className = "grant-main";
      var h = document.createElement("h4");
      h.textContent = it.studio;
      if (it.sample) {
        var tag = document.createElement("span");
        tag.className = "grant-sample-tag";
        tag.textContent = S.sampleTag;
        h.appendChild(tag);
      }
      var p = document.createElement("p");
      p.textContent = LANG === "zh" && it.useCaseZh ? it.useCaseZh : it.useCase;
      main.appendChild(h);
      main.appendChild(p);

      var meta = document.createElement("div");
      meta.className = "grant-meta";
      var amt = document.createElement("span");
      amt.className = "grant-amt";
      amt.textContent = "$" + Number(it.amountUsd);
      var st = document.createElement("span");
      st.className = "grant-status is-" + it.status;
      st.textContent = S.status[it.status] || it.status;
      var dt = document.createElement("span");
      dt.className = "grant-date";
      dt.textContent = fmtDate(it.createdAt);
      meta.appendChild(amt);
      meta.appendChild(st);
      meta.appendChild(dt);

      row.appendChild(ava);
      row.appendChild(main);
      row.appendChild(meta);
      wall.appendChild(row);
    });
  }

  function loadWall() {
    if (countsEl) countsEl.textContent = S.loading;
    fetch("/api/grant/list", { headers: { Accept: "application/json" }, cache: "no-store" })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (data) {
        if (!data || !data.ok) {
          wall.textContent = "";
          var e = document.createElement("div");
          e.className = "grant-empty";
          e.textContent = S.unavailable;
          wall.appendChild(e);
          if (countsEl) countsEl.textContent = "";
          return;
        }
        renderWall(data);
        if (data.state === "closed" || data.state === "before") {
          closed = true;
          submitBtn.disabled = true;
          setMsg(data.state === "closed" ? S.closed : S.notOpen, "err");
        }
      })
      .catch(function () {
        wall.textContent = "";
        var e = document.createElement("div");
        e.className = "grant-empty";
        e.textContent = S.unavailable;
        wall.appendChild(e);
        if (countsEl) countsEl.textContent = "";
      });
  }

  /* ---- submit ---- */
  function payload() {
    return {
      studio: form.elements.studio.value,
      link: form.elements.link.value,
      amount_usd: form.elements.amount_usd.value,
      contact: form.elements.contact.value,
      use_case: form.elements.use_case.value,
      consent: !!form.elements.consent.checked
    };
  }

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var HANDLE_RE = /^@[A-Za-z0-9_]{1,15}$/;

  function clientCheck(d) {
    var studio = String(d.studio || "").trim();
    if (studio.length < 2 || studio.length > 80) return "BAD_STUDIO";
    var useCase = String(d.use_case || "").trim();
    if (useCase.length < 8 || useCase.length > 400) return "BAD_USE_CASE";
    var amt = Number(String(d.amount_usd || "").trim());
    if (!Number.isInteger(amt) || amt < 100 || amt > 500) return "BAD_AMOUNT";
    var contact = String(d.contact || "").trim();
    if (!EMAIL_RE.test(contact) && !HANDLE_RE.test(contact)) return "BAD_CONTACT";
    var link = String(d.link || "").trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) return "BAD_LINK";
    if (!d.consent) return "CONSENT_REQUIRED";
    return null;
  }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var data = payload();
    var bad = clientCheck(data);
    if (bad) {
      setMsg(S.err[bad] || S.err.DEFAULT, "err");
      return;
    }
    submitBtn.disabled = true;
    var oldLabel = submitBtn.textContent;
    submitBtn.textContent = S.sending;
    setMsg("", "");

    fetch("/api/grant/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (out) {
        if (out && out.ok) {
          form.reset();
          if (amountEl) amountEl.value = "250";
          syncChips();
          setMsg(S.ok, "ok");
          loadWall();
        } else {
          var code = (out && out.code) || "DEFAULT";
          setMsg(S.err[code] || S.err.DEFAULT, "err");
        }
      })
      .catch(function () {
        setMsg(S.err.DEFAULT, "err");
      })
      .then(function () {
        if (!closed) submitBtn.disabled = false;
        submitBtn.textContent = oldLabel;
      });
  });

  loadWall();
})();
