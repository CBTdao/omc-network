/* Real or AI — atmosphere layer. Zero-integration: observes DOM changes,
   never touches the answer logic. Decorative motion only. */
(function () {
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function hash32(n) {
    n = (n ^ 61) ^ (n >>> 16);
    n = n + (n << 3);
    n = n ^ (n >>> 4);
    n = Math.imul(n, 0x27d4eb2d);
    n = n ^ (n >>> 15);
    return n >>> 0;
  }

  function confetti() {
    if (reduced) return;
    var old = document.querySelector(".game-fx-confetti");
    if (old) old.remove();
    var cv = document.createElement("canvas");
    cv.className = "game-fx-confetti";
    var ctx = cv.getContext("2d");
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = cv.width = window.innerWidth * dpr;
    var H = cv.height = window.innerHeight * dpr;
    cv.style.width = "100%";
    cv.style.height = "100%";
    document.body.appendChild(cv);
    var colors = ["#4da3ff", "#7c3aed", "#34d399", "#f59e0b", "#ff7a7a"];
    var pieces = [];
    for (var i = 0; i < 80; i++) {
      var h = hash32(i * 2654435761 + Date.now());
      pieces.push({
        x: h % W, y: -20 - ((h >>> 8) % 180),
        vx: ((h >>> 16) % 90) - 45, vy: 130 + ((h >>> 4) % 200),
        size: 4 + ((h >>> 12) % 5),
        color: colors[h % colors.length], rot: 0
      });
    }
    var last = performance.now(), elapsed = 0;
    function frame(ts) {
      var dt = Math.min(0.04, (ts - last) / 1000);
      last = ts; elapsed += dt;
      ctx.clearRect(0, 0, W, H);
      pieces.forEach(function (p) {
        p.vy += 260 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += 3 * dt;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * .6);
        ctx.restore();
      });
      if (elapsed < 2.2) requestAnimationFrame(frame); else cv.remove();
    }
    requestAnimationFrame(frame);
  }

  function pulse(el, cls) {
    if (reduced || !el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function boot() {
    if (document.querySelector("[id=pair]")) {
      // Answer feedback: observe verdict nodes appended by mark()
      var pair = document.getElementById("pair");
      var obs = new MutationObserver(function (records) {
        records.forEach(function (r) {
          r.addedNodes.forEach(function (n) {
            if (n.nodeType !== 1) return;
            if (n.classList && n.classList.contains("verdict")) {
              if (n.classList.contains("ok")) {
                confetti();
                var real = pair.querySelector('[data-side="real"]');
                pulse(real, "game-fx-correct");
              } else {
                pulse(pair, "game-fx-shake");
              }
            }
          });
        });
      });
      obs.observe(pair, { childList: true, subtree: true });

      // Streak pulse: watch the streak badge text
      var streak = document.getElementById("streak");
      if (streak) {
        var prev = streak.textContent;
        new MutationObserver(function () {
          if (streak.textContent !== prev) {
            prev = streak.textContent;
            pulse(streak, "game-fx-streak");
          }
        }).observe(streak, { childList: true, characterData: true, subtree: true });
      }
    }
    // Result card entrance
    var result = document.getElementById("result");
    if (result) {
      new MutationObserver(function (records) {
        records.forEach(function (r) {
          r.addedNodes.forEach(function (n) {
            if (n.nodeType === 1 && n.classList && n.classList.contains("card")) pulse(n, "game-fx-rise");
          });
        });
      }).observe(result, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
