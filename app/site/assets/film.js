/* Sentenza: "Sit in on a ruling" (home page).
   Scrolling walks through the courthouse doors to the bench, where case
   SZ-2002 plays out on a brass balance, chapter by chapter. The scene is
   WebGL (assets/court3d.js, fetched once the page has loaded); the cards, the
   chapter index and the stamp are HTML on top of it and follow the scene.
   Without WebGL the picture stays and the chapters are listed under it; with
   reduced motion the scene renders one still frame of the ruling. */
(function () {
  "use strict";
  var me = document.currentScript && document.currentScript.src;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var AT = [0, .16, .32, .46, .62, .8], ROOM0 = .3, ROOM1 = .985, STILL = .81;
  function $(s, e) { return (e || document).querySelector(s); }
  function $$(s, e) { return [].slice.call((e || document).querySelectorAll(s)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function seg(p, a, b) { return clamp((p - a) / (b - a), 0, 1); }
  function outBack(t) { var c = 1.9; return t >= 1 ? 1 : 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
  function webgl() {
    try { var c = document.createElement("canvas"); return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl"))); }
    catch (e) { return false; }
  }

  function film() {
    var f = $(".film");
    if (!f) return;
    var stage = $(".film-stage", f), canvas = $(".film-canvas", f), open = $(".film-open", f), stamp = $(".film-stamp", f);
    var list = $(".film-chapters", f), index = $(".film-index", f), cards = $$(".fc", f), links = $$(".film-index a", f);
    var hdr = $(".site-header");
    var gl = webgl(), live = gl && !reduce, court = null, loading = null;

    function load() {
      if (loading) return loading;
      loading = import(new URL("court3d.js", me || location.href).href)
        .then(function (m) { return m.createCourt(canvas, { onFrame: onFrame }); })
        .then(function (c) { court = c; f.sentenzaCourt = c; return c; })
        .catch(function (e) {
          f.classList.add("no-3d");
          if (window.console) console.warn("Sentenza: the 3D court could not start, showing the picture instead.", e);
          return null;
        });
      return loading;
    }
    function whenIdle(fn) {
      var go = function () { (window.requestIdleCallback || function (cb) { return setTimeout(cb, 200); })(fn, { timeout: 1500 }); };
      if (document.readyState === "complete") go(); else window.addEventListener("load", go);
    }

    // ---------- still picture ----------
    if (!live) {
      f.classList.add("is-static");
      if (!gl) return;
      var sizeStill = function () { if (court) court.resize(stage.clientWidth, Math.round(Math.min(stage.clientWidth * 9 / 16, innerHeight * .78))); };
      var near = new IntersectionObserver(function (es) {
        if (!es[0].isIntersecting) return;
        near.disconnect();
        load().then(function (c) { if (!c) return; f.classList.add("is-still"); sizeStill(); c.still(STILL); });
      }, { rootMargin: "60% 0px" });
      near.observe(f);
      window.addEventListener("resize", sizeStill);
      return;
    }

    // ---------- the film ----------
    f.classList.add("is-live");
    function hdrH() { return hdr ? hdr.offsetHeight : 0; }
    function setHdr() { f.style.setProperty("--hdr", hdrH() + "px"); }
    function total() { return Math.max(1, f.offsetHeight - stage.offsetHeight); }
    function read() { return clamp((hdrH() - f.getBoundingClientRect().top) / total(), 0, 1); }
    function yFor(p) { return f.getBoundingClientRect().top + window.scrollY - hdrH() + p * total(); }

    var wide = matchMedia("(min-width: 900px) and (min-aspect-ratio: 23/20)");

    // the free part of the frame, where the scene puts its subject
    function region() {
      var s = stage.getBoundingClientRect(), w = s.width, h = s.height;
      if (wide.matches) {
        var L = list.getBoundingClientRect(), I = index.getBoundingClientRect();
        return { x0: L.right - s.left + 24, y0: 18, x1: (I.width ? I.left - s.left : w) - 18, y1: h - 18 };
      }
      var maxH = 0;
      cards.forEach(function (c) { maxH = Math.max(maxH, c.offsetHeight); });
      var top = index.getBoundingClientRect().bottom - s.top;
      return { x0: 8, y0: Math.max(10, top + 6), x1: w - 8, y1: Math.max(top + 140, h - maxH - 22) };
    }

    // the stamp lands on the corner of the card for the ruling and the payout
    function placeStamp() {
      var c = cards[Math.max(4, lastIdx)];
      if (!c) return;
      var ch = c.offsetHeight, sh = stamp.offsetHeight;
      stamp.style.translate = "0 " + Math.round(wide.matches ? -ch / 2 - sh / 2 : -ch + sh / 2) + "px";
    }

    var lastIdx = -2, inRoom = null, lastOpen = -1;
    function overlay(p) {
      var o = seg(p, .012, .07);
      if (o !== lastOpen) {
        open.style.opacity = (1 - o).toFixed(3);
        open.style.transform = "translateY(" + (-36 * o).toFixed(1) + "px)";
        open.style.visibility = o >= 1 ? "hidden" : "";
        lastOpen = o;
      }
      var room = p > .275;
      if (room !== inRoom) { f.classList.toggle("in-room", room); inRoom = room; }
      var q = seg(p, ROOM0, ROOM1), idx = -1;
      if (p >= .285) for (var i = 0; i < AT.length; i++) if (q >= AT[i]) idx = i;
      if (idx !== lastIdx) {
        cards.forEach(function (c, i) { c.classList.toggle("on", i === idx); c.classList.toggle("past", i < idx); });
        links.forEach(function (a, i) {
          if (i === idx) a.setAttribute("aria-current", "step"); else a.removeAttribute("aria-current");
          a.classList.toggle("past", i < idx);
        });
        lastIdx = idx;
        if (idx >= 4) placeStamp();
      }
      if (idx >= 0) cards[idx].style.setProperty("--cp", seg(q, AT[idx], idx < AT.length - 1 ? AT[idx + 1] : 1).toFixed(4));
      var ss = seg(q, .69, .73);
      stamp.style.opacity = ss > 0 ? "1" : "0";
      stamp.style.transform = "rotate(-8deg) scale(" + (2.2 - 1.2 * outBack(ss)).toFixed(3) + ")";
    }

    // until the scene is up, the overlay follows the scroll on its own
    var target = 0, cur = 0, raf = 0, shown = false;
    function onFrame(p) {
      overlay(p);
      if (!shown) { shown = true; f.classList.add("is-ready"); }
    }
    function tick() {
      raf = 0;
      if (court) return;
      cur += (target - cur) * .16;
      if (Math.abs(target - cur) < .0004) cur = target;
      overlay(cur);
      if (cur !== target) raf = requestAnimationFrame(tick);
    }
    function onScroll() {
      target = read();
      if (court) court.setProgress(target);
      else if (!raf) raf = requestAnimationFrame(tick);
    }
    function fit() {
      setHdr();
      if (court) { court.resize(stage.clientWidth, stage.clientHeight); court.setRegion(region()); }
      placeStamp();
      onScroll();
    }

    // jump to a chapter from the index
    function goTo(i) {
      var q = i === 0 ? .07 : AT[i] + .03;
      window.scrollTo({ top: yFor(ROOM0 + q * (ROOM1 - ROOM0)), behavior: reduce ? "auto" : "smooth" });
      var card = cards[i];
      if (card) { card.setAttribute("tabindex", "-1"); setTimeout(function () { card.focus({ preventScroll: true }); }, 700); }
    }
    links.forEach(function (a, i) { a.addEventListener("click", function (e) { e.preventDefault(); goTo(i); history.replaceState(null, "", a.getAttribute("href")); }); });

    setHdr();
    cur = target = read();
    overlay(cur);
    placeStamp();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", fit);
    var visible = false;
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        f.classList.toggle("is-off", !visible);
        if (court) court.setActive(visible);
      }).observe(f);
    } else visible = true;

    whenIdle(function () {
      load().then(function (c) {
        if (!c) return;
        c.resize(stage.clientWidth, stage.clientHeight);
        c.setRegion(region());
        c.jump(read());
        c.setActive(visible || !("IntersectionObserver" in window));
      });
    });

    var m = /^#ch-([1-6])$/.exec(location.hash);
    if (m) setTimeout(function () { goTo(+m[1] - 1); }, 60);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", film); else film();
})();
