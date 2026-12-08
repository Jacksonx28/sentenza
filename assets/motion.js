// Sentenza v3 motion layer. Loaded after app.js and live.js.
// Everything here is presentation: no data is invented, nothing is sent.
// live.js re-renders parts of the page after it loads the case record, so
// every effect is applied through one MutationObserver-backed "enhance" pass.
(function () {
  "use strict";
  var root = document.documentElement;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var fine = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (!reduce) root.classList.add("motion-ok");

  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function $(sel, el) { return (el || document).querySelector(sel); }

  // ---------- visibility: one observer for reveals, one for pausing loops ----------
  var seen = new WeakSet();
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target;
      el.classList.add("is-in");
      io.unobserve(el);
      if (el.classList.contains("stamp")) slam(el);
      if (el.hasAttribute("data-count")) countUp(el);
    });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }) : null;

  var loopIO = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { e.target.classList.toggle("is-off", !e.isIntersecting); if (e.target.classList.contains("tape")) e.target.classList.toggle("paused", !e.isIntersecting); });
  }) : null;

  function watch(el) {
    if (seen.has(el)) return;
    seen.add(el);
    if (!io || reduce) { el.classList.add("is-in"); return; }
    io.observe(el);
  }

  // ---------- stamps ----------
  function tiltFor(el) {
    var s = el.textContent || "", h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return ((Math.abs(h) % 50) / 10 - 3).toFixed(1); // -3.0 .. +1.9 deg, stable per label
  }
  function armStamp(el) {
    if (el.classList.contains("rp-stamp")) return;
    el.style.setProperty("--tilt", tiltFor(el) + "deg");
    if (reduce || seen.has(el)) return;
    el.classList.add("is-armed");
    watch(el);
  }
  function slam(el) {
    el.classList.remove("is-armed", "is-slammed");
    void el.offsetWidth;
    el.classList.add("is-slammed");
  }

  // ---------- count-up for amounts ----------
  var NUM = /^(\D*?)(\d{1,3}(?:,\d{3})*|\d+)(\.\d+)?(.*)$/;
  function prepCount(el) {
    if (el.hasAttribute("data-count") || el.children.length > 1) return;
    var t = (el.firstChild && el.firstChild.nodeType === 3) ? el.textContent : null;
    if (!t) return;
    var m = t.trim().match(NUM);
    if (!m) return;
    var val = parseFloat((m[2] + (m[3] || "")).replace(/,/g, ""));
    if (!isFinite(val) || val === 0) return;
    el.setAttribute("data-count", t);
    watch(el);
  }
  function countUp(el) {
    var final = el.getAttribute("data-count");
    var m = final.trim().match(NUM);
    if (!m || reduce) return;
    var dec = m[3] ? m[3].length - 1 : 0, comma = m[2].indexOf(",") > -1;
    var target = parseFloat((m[2] + (m[3] || "")).replace(/,/g, ""));
    var t0 = performance.now(), dur = 900 + Math.min(600, dec * 80);
    function fmt(v) { var s = v.toFixed(dec); if (comma) { var p = s.split("."); p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ","); s = p.join("."); } return s; }
    function step(now) {
      if (el.getAttribute("data-count") !== final) return;
      var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = m[1] + fmt(target * e) + m[4];
      if (k < 1) requestAnimationFrame(step); else el.textContent = final;
    }
    requestAnimationFrame(step);
  }

  // ---------- receipts ----------
  function barcode(seed) {
    var html = "", h = 7;
    for (var i = 0; i < 64; i++) {
      h = (h * 33 + seed.charCodeAt(i % seed.length)) % 997;
      var w = 1 + (h % 3);
      html += '<span style="width:' + w + "px;--i:" + i + (h % 5 === 0 ? ";margin-right:3px" : "") + '"></span>';
    }
    return html;
  }
  function makeReceipt(file, kind) {
    if (!file || file.classList.contains("receipt")) return;
    file.classList.add("receipt");
    var head = $(".file-head", file), sec = $(".file-sec", file);
    if (!head || !sec) return;
    var paper = document.createElement("div");
    paper.className = "rc-paper";
    file.insertBefore(paper, head);
    paper.appendChild(head);
    paper.appendChild(sec);
    var caseId = (document.title.match(/SZ-\d+/) || ["SZ"])[0];
    var sub = document.createElement("span");
    sub.className = "rc-sub";
    sub.textContent = (kind === "tx" ? "Onchain receipt" : "Escrow receipt") + " · Solana devnet";
    head.appendChild(sub);
    var foot = document.createElement("div");
    foot.className = "rc-foot";
    var addr = $("a.sig[href*='/address/']") || $("a.sig");
    var seed = (addr ? addr.getAttribute("href") : caseId) + kind;
    foot.innerHTML = '<div class="rc-barcode" aria-hidden="true">' + barcode(seed) + "</div>" +
      '<p class="rc-thanks">' + (kind === "tx" ? "Every line verifiable on the explorer" : "Escrow reconciled · Case on the public record") + "</p>";
    sec.appendChild(foot);
    if (kind === "money") {
      var paid = document.createElement("div");
      paid.className = "rc-paid";
      paid.setAttribute("aria-hidden", "true");
      paid.innerHTML = "<span><b>Paid</b>out of escrow</span>";
      file.appendChild(paid);
    }
    watch(file);
  }

  // ---------- split words (hero h1, statement) ----------
  function splitWords(el) {
    if (!el || el.dataset.split) return;
    el.dataset.split = "1";
    var nodes = Array.prototype.slice.call(el.childNodes);
    nodes.forEach(function (n) {
      if (n.nodeType === 3) {
        var frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach(function (part) {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
          var s = document.createElement("span"); s.className = "w"; s.textContent = part; frag.appendChild(s);
        });
        el.replaceChild(frag, n);
      }
    });
  }

  // ---------- the enhance pass (idempotent) ----------
  function enhance() {
    $$(".stamp").forEach(armStamp);
    $$(".file:not(.receipt), .terms, .drow, .limit-item, .two-col-text > div, .empty").forEach(function (el, i) {
      if (seen.has(el)) return;
      if (el.closest(".docket")) { el.classList.add("rise"); }
      else el.classList.add(el.classList.contains("file") ? "reveal" : "rise");
      watch(el);
    });
    $$(".sec-head, .scale, .pbar-track, .bd-bar, .winbar, .stages, .record, .checks, .proc, table.compare, .page-head").forEach(watch);
    $$(".scale, .stages").forEach(function (el) { if (loopIO && !el.dataset.loop) { el.dataset.loop = "1"; loopIO.observe(el); } });
    $$(".stages").forEach(function (s) { $$(".stage", s).forEach(function (st, i) { st.style.setProperty("--i", i); }); });
    $$(".record").forEach(function (r) { $$(".rec", r).forEach(function (x, i) { x.style.setProperty("--i", i); }); });
    $$(".checks").forEach(function (c) { $$("li", c).forEach(function (x, i) { x.style.setProperty("--i", i); }); });
    $$(".docket .drow:not([data-tab])").forEach(function (r) { var n = $(".drow-no", r); if (n) r.setAttribute("data-tab", n.textContent.split("\u00b7")[0].trim()); });
    $$(".proc").forEach(function (c) { $$("li", c).forEach(function (x, i) { x.style.setProperty("--i", i); }); });
    $$("table.compare tbody tr").forEach(function (x, i) { x.style.setProperty("--i", i); });
    // receipts: on the case page the side files are evidence, money, transactions
    if (/case\.html/.test(location.pathname)) {
      var side = $$(".detail-side .file");
      makeReceipt(side[1], "money");
      makeReceipt(side[2], "tx");
    }
    $$("td.num, .bd-head strong").forEach(prepCount);
    $$(".file-sec dl .kv dd, .hero-side .kv dd").forEach(function (dd) { if (/mUSDC|tokens/.test(dd.textContent) && !dd.querySelector("*")) prepCount(dd); });
  }

  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; enhance(); }); }
  if ("MutationObserver" in window) {
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var t = muts[i].target;
        if (t.nodeType === 1 && (t.hasAttribute("data-count") || (t.parentNode && t.parentNode.hasAttribute && t.parentNode.hasAttribute("data-count")))) continue;
        if (muts[i].addedNodes.length) { schedule(); return; }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  // ---------- ticker tape: facts from the record, never invented ----------
  // Built from the cases live.js loads (the live service, or the recorded
  // export), newest first. Until they arrive the strip shows the network
  // note and the clock only.
  function money(x) { return Number(x).toLocaleString("en-US", { maximumFractionDigits: 6 }); }
  function price(x) { return "$" + Number(x).toFixed(2); }
  function tapeItems(cases) {
    var items = [], newest = cases.slice().reverse(), done = 0;
    newest.forEach(function (cs) {
      var s = cs.steps || {};
      if (cs.status === "settled" || cs.status === "resolved") {
        if (done >= 4) return;
        done++;
        var out = (s.resolve || s.ruling || {}).outcome;
        if (!out) return;
        var line = "<b>" + cs.id + "</b> ruled " + out.toUpperCase();
        if (s.dispute && s.ruling && s.ruling.proposalUpheld === false && s.settlement) line += " · proposal overruled · disputer paid <b>" + money(s.settlement.amount) + " mUSDC</b>";
        else if (s.dispute && s.ruling && s.ruling.proposalUpheld) line += " · dispute fell · proposer paid <b>" + money(s.settlement ? s.settlement.amount : cs.bond * 2) + " mUSDC</b>";
        else line += " · nobody disputed · bond returned";
        items.push([s.dispute ? "fa-gavel" : "fa-stamp", line]);
        if (done === 1 && s.expiryPrice) {
          var d = s.expiryPrice.price - cs.strike;
          items.push(["fa-chart-line", "Print <b>" + price(s.expiryPrice.price) + "</b> vs strike " + price(cs.strike) + ' <span class="up">' + (d >= 0 ? "+" : "\u2212") + "$" + Math.abs(d).toFixed(2) + "</span>"]);
        }
      } else if (cs.status === "trading") {
        items.push(["fa-chart-line", "<b>" + cs.id + "</b> trading · strike " + price(cs.strike)]);
      } else if (s.dispute) {
        items.push(["fa-flag", "<b>" + cs.id + "</b> disputed · waiting for the ruling"]);
      } else if (s.proposal) {
        items.push(["fa-clock", "<b>" + cs.id + "</b> in its dispute window · proposal " + s.proposal.outcome.toUpperCase()]);
      }
    });
    var last = newest[0];
    if (last) {
      var esc = null;
      newest.some(function (cs) { var st = cs.steps && cs.steps.settlement; if (st && st.escrowAfter != null) { esc = st.escrowAfter; return true; } return false; });
      if (esc != null) items.push(["fa-lock", "Escrow reconciled to <b>" + money(esc) + " mUSDC</b>"]);
      if (last.windowSecs) items.push(["fa-clock", "Dispute window <b>" + Math.round(last.windowSecs / 60) + " min</b> at demo pace"]);
      if (last.bond) items.push(["fa-scale-balanced", "Bond to propose <b>" + money(last.bond) + " mUSDC</b> · match it to dispute"]);
    }
    return items;
  }
  function tape() {
    var header = $(".site-header");
    if (!header || $(".tape")) return;
    var el = document.createElement("div");
    el.className = "tape";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = '<div class="tape-track"></div>';
    var clerk = $(".clerk"), clock = $(".clerk-clock");
    // Round 9: the clerk's strip was removed from the design, so the tape
    // and its UTC clock have nowhere to live. Bail out cleanly instead of
    // falling back to a bar above the header.
    if (!clerk) return;
    clerk.insertBefore(el, clock);
    if (loopIO) loopIO.observe(el);
    var sig = "";
    function fill(cases) {
      var items = tapeItems(cases || []);
      if (!items.length) return;
      var group = items.map(function (it) { return '<span class="tape-item"><i class="fa-solid ' + it[0] + '" aria-hidden="true"></i><span>' + it[1] + "</span></span>"; }).join("");
      if (group === sig) return;
      sig = group;
      $(".tape-track", el).innerHTML = '<div class="tape-group">' + group + '</div><div class="tape-group">' + group + "</div>";
      el.classList.add("has-items");
    }
    if (window.sentenzaData) fill(window.sentenzaData.cases);
    document.addEventListener("sentenza:render", function (e) { fill(e.detail && e.detail.cases); });
    if (clock) {
      var pad = function (n) { return (n < 10 ? "0" : "") + n; };
      var tick = function () { var d = new Date(); clock.textContent = "UTC " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()); };
      tick(); setInterval(tick, 1000);
    }
  }

  // ---------- footer wordmark ----------
  function wordmark() {
    var closing = $("footer.closing");
    if (!closing || $(".wordmark", closing)) return;
    var w = document.createElement("div");
    w.className = "wordmark";
    w.setAttribute("aria-hidden", "true");
    w.innerHTML = "Sentenza".split("").map(function (c) { return "<span>" + c + "</span>"; }).join("");
    closing.appendChild(w);
    if (reduce) return;
    w.addEventListener("click", function () {
      $$("span", w).forEach(function (s, i) { setTimeout(function () { s.classList.remove("bounce"); void s.offsetWidth; s.classList.add("bounce"); }, i * 55); });
    });
  }

  // ---------- hero ----------
  function hero() {
    var h1 = $(".hero h1");
    if (!h1) return;
    var em = $("em", h1);
    if (em && !$(".scribble", em)) {
      em.insertAdjacentHTML("beforeend", '<svg class="scribble" viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden="true"><path d="M3 15 C 60 5, 120 21, 180 11 S 270 6, 297 14"/></svg>');
      if (!reduce) {
        var p = $(".scribble path", em);
        p.animate([{ strokeDashoffset: 340 }, { strokeDashoffset: 0 }], { duration: 900, delay: 900, easing: "cubic-bezier(.65,0,.35,1)", fill: "backwards" });
      }
    }
    if (!reduce) {
      splitWords(h1); if (em) splitWords(em);
      $$(".w", h1).forEach(function (w, i) {
        w.animate([{ opacity: 0, transform: "translateY(.45em) rotate(4deg)" }, { opacity: 1, transform: "none" }], { duration: 650, delay: 80 + i * 55, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" });
      });
    }
    var heroEl = $(".hero");
    if (heroEl && !$(".bg-grid", heroEl)) { var g = document.createElement("div"); g.className = "bg-grid"; g.setAttribute("aria-hidden", "true"); heroEl.insertBefore(g, heroEl.firstChild); }
  }


  // ---------- courtroom replay (index) ----------
  function replay() {
    var box = $(".replay");
    if (!box) return;
    var chart = $(".rp-chart", box), svg = $("svg", chart);
    var W = 600, H = 150, PAD = 6;
    var strike = 62.61, print = 62.70, lo = 62.28, hi = 62.86;
    // Illustrative path: shape is generated, its two anchors (strike, print) come from the case record.
    var n = 56, pts = [], v = 62.47, seed = 11;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var i = 0; i < n; i++) {
      var k = i / (n - 1);
      var pull = (62.47 + (print - 62.47) * Math.pow(k, 1.4)) - v;
      v += pull * 0.35 + (rnd() - 0.5) * 0.075;
      if (i === n - 1) v = print;
      pts.push(v);
    }
    function x(i) { return PAD + (W - PAD * 2) * i / (n - 1); }
    function y(p) { return PAD + (H - PAD * 2) * (1 - (p - lo) / (hi - lo)); }
    var d = pts.map(function (p, i) { return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p).toFixed(1); }).join(" ");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.innerHTML =
      '<line class="rp-strike" x1="0" x2="' + W + '" y1="' + y(strike) + '" y2="' + y(strike) + '" vector-effect="non-scaling-stroke"/>' +
      '<path class="rp-area" d="' + d + " L" + x(n - 1) + " " + H + " L" + x(0) + " " + H + ' Z"/>' +
      '<path class="rp-line" d="' + d + '" vector-effect="non-scaling-stroke"/>';
    // dot + label are HTML so they are not stretched by preserveAspectRatio
    var dot = document.createElement("div");
    dot.style.cssText = "position:absolute;width:0;height:0;left:" + (x(n - 1) / W * 100) + "%;top:" + (y(print) / H * 100) + "%";
    dot.innerHTML = '<svg width="40" height="40" style="position:absolute;left:-20px;top:-20px;overflow:visible" aria-hidden="true"><circle class="rp-print-ring" cx="20" cy="20" r="8"/><circle class="rp-print" cx="20" cy="20" r="7"/></svg>';
    chart.appendChild(dot);
    var sl = document.createElement("span");
    sl.className = "rp-axis";
    sl.style.cssText = "position:absolute;left:0;font-family:var(--font-mono);font-size:.66rem;color:var(--ink-2);background:var(--surface);padding:0 .3rem;transform:translateY(-50%);top:" + (y(strike) / H * 100) + "%";
    sl.textContent = "Strike $62.61";
    chart.appendChild(sl);
    var line = $(".rp-line", svg);
    try { box.style.setProperty("--len", Math.ceil(line.getTotalLength() * 2)); } catch (e) {}

    // crosshair: hover or drag the chart to read the path
    var cross = $(".rp-cross", chart), crossLbl = $(".rp-cross span", chart);
    function move(ev) {
      var r = chart.getBoundingClientRect();
      var px = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      var idx = Math.round(px * (n - 1));
      cross.style.transform = "translateX(" + (px * r.width) + "px)";
      crossLbl.textContent = "$" + pts[idx].toFixed(2) + (pts[idx] > strike ? " · above" : " · below");
      chart.classList.add("hovering");
    }
    chart.addEventListener("pointermove", move);
    chart.addEventListener("pointerleave", function () { chart.classList.remove("hovering"); });

    if (reduce) return;
    var timers = [];
    var steps = [[0, "draw"], [2300, "print"], [2900, "e1"], [3700, "c1"], [4300, "e2"], [4500, "c2"], [5400, "gavel"], [5800, "stamp e3"], [6900, "payout"]];
    function run() {
      timers.forEach(clearTimeout); timers = [];
      box.setAttribute("data-s", "");
      void box.offsetWidth;
      var on = [];
      steps.forEach(function (s) {
        timers.push(setTimeout(function () {
          on = on.concat(s[1].split(" "));
          box.setAttribute("data-s", on.join(" "));
          if (s[1] === "c1" || s[1] === "c2") bump($(".rp-num", box), s[1] === "c1" ? 50 : 100);
          if (s[1] === "payout") setTimeout(function () { bump($(".rp-num", box), 0); }, 500);
        }, s[0]));
      });
    }
    function bump(el, to) { if (!el) return; el.textContent = to + " mUSDC"; el.animate([{ transform: "scale(1.35)" }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.34,1.56,.64,1)" }); }
    var btn = $(".rp-btn", box);
    if (btn) btn.addEventListener("click", function () { var n0 = $(".rp-num", box); if (n0) n0.textContent = "0 mUSDC"; run(); });
    var started = false;
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { if (es[0].isIntersecting && !started) { started = true; var n0 = $(".rp-num", box); if (n0) n0.textContent = "0 mUSDC"; run(); } }, { threshold: 0.35 }).observe(box);
    } else run();
  }

  // ---------- buttons: magnetic pull + ink burst ----------
  function buttons() {
    document.addEventListener("pointerdown", function (e) {
      var b = e.target.closest && e.target.closest(".btn");
      if (!b || reduce || b.disabled) return;
      var r = b.getBoundingClientRect();
      var ink = document.createElement("span");
      ink.className = "ink";
      ink.style.left = (e.clientX - r.left) + "px"; ink.style.top = (e.clientY - r.top) + "px";
      b.appendChild(ink);
      setTimeout(function () { ink.remove(); }, 650);
    });
    if (!fine || reduce) return;
    $$(".hero-actions .btn, .closing > .wrap > .btn, .header-cta").forEach(function (b) {
      var raf = 0;
      b.addEventListener("pointermove", function (e) {
        var r = b.getBoundingClientRect();
        var dx = (e.clientX - r.left - r.width / 2) / r.width, dy = (e.clientY - r.top - r.height / 2) / r.height;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(function () { b.style.translate = (dx * 8).toFixed(1) + "px " + (dy * 6).toFixed(1) + "px"; });
      });
      b.addEventListener("pointerleave", function () { cancelAnimationFrame(raf); b.style.transition += ", translate .4s cubic-bezier(.34,1.56,.64,1)"; b.style.translate = ""; });
    });
  }

  // ---------- stamps: click to re-stamp ----------
  function stampClicks() {
    if (reduce) return;
    document.addEventListener("click", function (e) {
      var s = e.target.closest && e.target.closest(".stamp");
      if (!s || s.closest("a") || s.classList.contains("rp-stamp")) return;
      slam(s);
    });
  }

  // ---------- sliding indicators (docket tabs, create form segmented control) ----------
  function slider(container, btnSel, inkClass, flag) {
    if (!container || $("." + inkClass, container)) return;
    var ink = document.createElement("span");
    ink.className = inkClass;
    ink.setAttribute("aria-hidden", "true");
    container.appendChild(ink);
    container.classList.add(flag);
    function place() {
      var act = $(btnSel + '[aria-pressed="true"]', container);
      if (!act) { ink.style.opacity = "0"; return; }
      ink.style.opacity = "1";
      ink.style.transform = "translateX(" + act.offsetLeft + "px) scaleX(" + act.offsetWidth + ")";
    }
    place();
    window.addEventListener("resize", place);
    new MutationObserver(place).observe(container, { attributes: true, subtree: true, attributeFilter: ["aria-pressed"] });
  }

  // ---------- docket filters: rows pop back in ----------
  function filters() {
    $$("[data-filter], [data-filter-reset]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (reduce) return;
        var i = 0;
        $$(".docket .drow").forEach(function (r) {
          r.classList.remove("pop");
          if (r.style.display === "none") return;
          r.classList.add("is-in");
          r.style.setProperty("--i", i++);
          void r.offsetWidth; r.classList.add("pop");
        });
      });
    });
  }

  // ---------- countdown: a little pop each tick ----------
  function countdownPop() {
    if (reduce) return;
    $$(".cd-time").forEach(function (el) {
      if (el.dataset.pop) return; el.dataset.pop = "1";
      new MutationObserver(function () { el.classList.remove("tick"); void el.offsetWidth; el.classList.add("tick"); }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  // ---------- theme swaps with a circular reveal ----------
  // app.js owns the palette and mode state; this only wraps its click in a view transition.
  window.sentenzaThemeSwap = function (ev, apply) {
    if (reduce || !document.startViewTransition) { apply(); return; }
    var x = ev && ev.clientX != null ? ev.clientX : innerWidth / 2, y = ev && ev.clientY != null ? ev.clientY : 0;
    root.style.setProperty("--vx", x + "px"); root.style.setProperty("--vy", y + "px");
    root.classList.add("vt-theme");
    var t = document.startViewTransition(apply);
    t.finished.finally(function () { root.classList.remove("vt-theme"); });
  };

  // ---------- statement words ----------
  function statement() { if (!reduce) $$(".statement .big").forEach(splitWords); }

  function init() {
    tape();
    hero();
    replay();
    wordmark();
    statement();
    enhance();
    buttons();
    stampClicks();
    filters();
    countdownPop();
    slider($(".tabs"), ".tab", "tab-ink", "has-ink");
    $$(".seg").forEach(function (s) { slider(s, "button", "seg-ink", "has-ink"); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
