/* ============================================================
   Omniverse Compute (OMC) — i18n engine
   Dictionaries: assets/js/lang/{en,zh}.js

   Language policy
   ---------------
   The URL is the single source of truth: /zh/… is Chinese, everything else
   is English. There is deliberately NO navigator.language / geo detection
   and NO localStorage override — the visible language switch is a plain
   link to the other URL, so a stale stored preference can never repaint an
   English page in Chinese. Crawlers that never run this script already see
   the correct static HTML for each language.
   ============================================================ */

(function () {
  var SUPPORTED = ["en", "zh"];
  var LS_KEY = "omc_lang";
  var LS_RESET_KEY = "omc_lang_reset";

  /* Bump when the default-language policy changes: every visitor is
     re-judged once, ignoring whatever was stored before. */
  var LANG_VERSION = "3";

  /* Lazy dictionary loading: pages ship only their own language dictionary,
     saving ~90 KB on mobile first load. Switching languages fetches the other
     dictionary once, on demand. Pages that still ship both dictionaries are
     unaffected (ensureDict sees them already loaded). */
  var DICT_VERSION = "20270102e";
  var LANG_BASE = (document.currentScript && document.currentScript.src
      ? document.currentScript.src.replace(/i18n\.js[^/]*$/, "lang/")
      : (/^\/zh(\/|$)/.test(location.pathname) ? "/assets/js/lang/" : "assets/js/lang/"));

  function ensureDict(lang, cb) {
    if (window.I18N && window.I18N[lang]) return cb();
    var s = document.createElement("script");
    s.src = LANG_BASE + lang + ".js?v=" + DICT_VERSION;
    s.onload = cb;
    s.onerror = cb;
    document.head.appendChild(s);
  }

  /* Hard default — not configurable, not detected. */
  var DEFAULT_LANG = "en";

  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function drop(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /* One-off migration. Earlier builds resolved the language from the browser
     and persisted it, so some visitors still carry a stale non-English value.
     Drop it once, then re-judge from scratch. After this runs, a visitor only
     ever sees a non-English page if they picked that language themselves. */
  function migrate() {
    if (read(LS_RESET_KEY) === LANG_VERSION) return;
    drop(LS_KEY);
    store(LS_RESET_KEY, LANG_VERSION);
  }

  /* The /zh/ static copies (website/zh/, built by website/tools/build_zh.py)
     are real Chinese HTML at a distinct URL; the language switch links to
     them. The URL alone decides the language. */
  function pathLang() {
    return /^\/zh(\/|$)/.test(location.pathname) ? "zh" : null;
  }

  function currentLang() {
    return pathLang() || DEFAULT_LANG;
  }

  function dict(lang) {
    return (window.I18N && window.I18N[lang]) || (window.I18N && window.I18N[DEFAULT_LANG]) || {};
  }

  function applyNow(lang) {
    if (SUPPORTED.indexOf(lang) === -1) lang = DEFAULT_LANG;

    var d = dict(lang);
    var fallback = dict(DEFAULT_LANG);

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var k = el.getAttribute("data-i18n");
      var v = d[k] !== undefined ? d[k] : fallback[k];
      if (v !== undefined) el.innerHTML = v;
    });

    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) {
      var k = el.getAttribute("data-i18n-ph");
      var v = d[k] !== undefined ? d[k] : fallback[k];
      if (v !== undefined) el.setAttribute("placeholder", v);
    });

    document.documentElement.lang = lang;
    document.dispatchEvent(new CustomEvent("i18n:changed", { detail: { lang: lang } }));
  }

  function apply(lang) {
    ensureDict(lang, function () { applyNow(lang); });
  }

  /* Translate with {param} substitution — used by main.js for dynamic strings */
  function t(key, params) {
    var lang = currentLang();
    var d = dict(lang);
    var s = d[key] !== undefined ? d[key] : (dict(DEFAULT_LANG)[key] !== undefined ? dict(DEFAULT_LANG)[key] : key);
    if (params) {
      Object.keys(params).forEach(function (p) {
        s = s.split("{" + p + "}").join(params[p]);
      });
    }
    return s;
  }

  function init() {
    migrate();
    apply(currentLang());
  }

  window.i18nT = t;
  window.i18nApply = apply;
  window.i18nCurrent = currentLang;
  window.i18nDefault = DEFAULT_LANG;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
