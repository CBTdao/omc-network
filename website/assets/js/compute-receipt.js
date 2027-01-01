/* Interactive before/after comparison for the live mainnet job receipt.
   Both images are the real input and real 4x output of OMCComputeMarket job #1.
   No chain calls, no wallet access, no external dependencies. */
(function () {
  function init() {
    var cmp = document.getElementById("rcCompare");
    if (!cmp) return;
    var clip = document.getElementById("rcClip");
    var handle = document.getElementById("rcHandle");
    var proofBtn = document.getElementById("rcProof");
    var proofBody = document.getElementById("rcProofBody");
    var dragging = false;

    function setPos(clientX) {
      var r = cmp.getBoundingClientRect();
      if (!r.width) return;
      var p = Math.min(98, Math.max(2, ((clientX - r.left) / r.width) * 100));
      clip.style.clipPath = "inset(0 0 0 " + p.toFixed(2) + "%)";
      handle.style.left = p.toFixed(2) + "%";
    }

    cmp.addEventListener("pointerdown", function (e) {
      dragging = true;
      try { cmp.setPointerCapture(e.pointerId); } catch (_) {}
      setPos(e.clientX);
    });
    cmp.addEventListener("pointermove", function (e) { if (dragging) setPos(e.clientX); });
    cmp.addEventListener("pointerup", function () { dragging = false; });
    cmp.addEventListener("pointercancel", function () { dragging = false; });

    function syncProof() {
      if (!proofBtn || !proofBody) return;
      var open = proofBody.classList.contains("open");
      var t = window.i18nT || function (k) { return k; };
      proofBtn.textContent = open ? t("receipt.less") : t("receipt.more");
    }
    if (proofBtn && proofBody) {
      proofBtn.addEventListener("click", function () {
        proofBody.classList.toggle("open");
        syncProof();
      });
      document.addEventListener("i18n:changed", syncProof);
      syncProof();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
