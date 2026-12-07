// Sentenza v7: header menus, theme sync, the court record panel and the
// ruling cards. app.js still owns the palette and mode state and live.js
// still owns every number on the page; this file only listens to them.
(function () {
  "use strict";
  var root = document.documentElement;
  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }

  var NAMES = { oxblood: ["Oxblood", "Oxblood Court"], parchment: ["Parchment", "Ink and Parchment"], indigo: ["Indigo", "Indigo Docket"] };
  // the clerk's strip colour, so the browser chrome matches the top of the page
  var CHROME = {
    oxblood: { light: "#6E1423", dark: "#7E1B30" },
    parchment: { light: "#7F1D2D", dark: "#8E2438" },
    indigo: { light: "#3F3D9E", dark: "#4A48B8" }
  };

  // ---------- popovers: the theme list and the menu sheet ----------
  // A button with aria-expanded controls a panel. Escape or a click outside
  // closes it, and Escape hands focus back to the button.
  function popover(btn, panel, opts) {
    if (!btn || !panel) return null;
    opts = opts || {};
    var open = false, hideT = 0;
    function set(v, focusBack) {
      if (v === open) return;
      open = v;
      btn.setAttribute("aria-expanded", v ? "true" : "false");
      clearTimeout(hideT);
      if (v) {
        panel.hidden = false;
        void panel.offsetWidth;
        panel.classList.add("open");
        if (opts.onOpen) opts.onOpen();
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", key);
      } else {
        panel.classList.remove("open");
        hideT = setTimeout(function () { if (!open) panel.hidden = true; }, 260);
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("keydown", key);
        if (focusBack) btn.focus();
      }
    }
    function outside(e) { if (!panel.contains(e.target) && !btn.contains(e.target)) set(false); }
    function key(e) {
      if (e.key === "Escape") { e.preventDefault(); set(false, true); return; }
      if (opts.onKey) opts.onKey(e);
    }
    btn.addEventListener("click", function () { set(!open); });
    return { close: function (f) { set(false, f); }, get open() { return open; } };
  }

  function header() {
    var tBtn = $(".theme-btn"), tList = $("#theme-list");
    var themeMenu = popover(tBtn, tList, {
      onOpen: function () {
        var cur = $('.theme-opt[aria-pressed="true"]', tList) || $(".theme-opt", tList);
        if (cur) cur.focus({ preventScroll: true });
      },
      onKey: function (e) {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
        var items = $$(".theme-opt", tList), i = items.indexOf(document.activeElement);
        e.preventDefault();
        if (e.key === "Home") i = 0;
        else if (e.key === "End") i = items.length - 1;
        else i = (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[i].focus();
      }
    });
    if (tList) $$(".theme-opt", tList).forEach(function (b) {
      // app.js applies the palette on the same click; close once it has
      b.addEventListener("click", function () { setTimeout(function () { if (themeMenu) themeMenu.close(true); }, 140); });
    });

    var mBtn = $(".menu-btn"), sheet = $("#site-menu");
    var menu = popover(mBtn, sheet, {
      onOpen: function () { var a = $(".sm-links a", sheet); if (a) a.focus({ preventScroll: true }); }
    });
    if (menu) {
      var wide = matchMedia("(min-width: 1024px)");
      var onWide = function () { if (wide.matches) menu.close(); };
      if (wide.addEventListener) wide.addEventListener("change", onWide); else if (wide.addListener) wide.addListener(onWide);
    }
  }

  // ---------- keep every palette control, the favicon and the chrome in step ----------
  function syncTheme() {
    var p = NAMES[root.dataset.palette] ? root.dataset.palette : "oxblood";
    var mode = root.dataset.mode === "dark" ? "dark" : "light";
    $$("[data-set-palette]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.setPalette === p ? "true" : "false"); });
    var tBtn = $(".theme-btn");
    if (tBtn) {
      tBtn.setAttribute("aria-label", "Colour theme: " + NAMES[p][1]);
      var n = $(".tp-name", tBtn);
      if (n) n.textContent = NAMES[p][0];
    }
    var icon = $('link[rel="icon"][type="image/svg+xml"]');
    if (icon) {
      var href = "assets/favicon-" + p + ".svg";
      if (icon.getAttribute("href") !== href) icon.setAttribute("href", href);
    }
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", CHROME[p][mode]);
  }

  // ---------- the court record in the hero ----------
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function tally(cases) {
    var t = { settled: 0, open: 0, decidedFalse: 0, overruled: 0, paid: 0 };
    cases.forEach(function (cs) {
      var s = cs.steps || {};
      if (cs.status === "settled" || cs.status === "resolved") t.settled++; else t.open++;
      var falseClaim = s.proposal && s.proposal.agreesWithFeed === false;
      if (falseClaim && s.ruling) {
        t.decidedFalse++;
        if (s.ruling.proposalUpheld === false) t.overruled++;
      }
      if (s.dispute && s.ruling && s.ruling.proposalUpheld === false && s.settlement) t.paid += Number(s.settlement.amount) || 0;
    });
    return t;
  }
  function fmt(n) { return Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }); }
  function countTo(el, to, suffix) {
    var from = el.dataset.v != null ? +el.dataset.v : 0;
    el.dataset.v = to;
    var tail = suffix ? "<small>" + suffix + "</small>" : "";
    if (reduce || from === to || !el.isConnected) { el.innerHTML = fmt(to) + tail; return; }
    var t0 = performance.now(), dur = 900;
    (function step(now) {
      if (+el.dataset.v !== to) return;
      var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.innerHTML = fmt(Math.round(from + (to - from) * e)) + tail;
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }
  function record(detail) {
    var card = $(".hero-side.court-record");
    if (!card || !detail || !detail.cases || !detail.cases.length) return;
    var t = tally(detail.cases), live = detail.mode === "live";
    card.setAttribute("data-mode", live ? "live" : "recorded");
    var st = $(".cr-state", card);
    if (st) st.textContent = live ? "Live" : "On file";
    var n = function (k) { return $('[data-stat="' + k + '"]', card); };
    if (n("settled")) countTo(n("settled"), t.settled);
    if (n("overruled")) countTo(n("overruled"), t.overruled, t.decidedFalse ? " of " + t.decidedFalse : "");
    if (n("paid")) countTo(n("paid"), t.paid);
    var open = $(".cr-open", card);
    if (open) {
      open.hidden = !t.open;
      open.textContent = t.open + (t.open === 1 ? " case open now" : " cases open now");
    }
  }

  // ---------- ruling cards: the folder tab carries the case id ----------
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function cards() {
    $$(".docket .drow").forEach(function (row) {
      var no = $(".drow-no", row);
      if (no && !$(".dn-id", no)) {
        var t = no.textContent, i = t.indexOf("\u00b7");
        if (i > 0) {
          var id = t.slice(0, i).trim();
          var rest = t.slice(i + 1).trim().replace(/^Price market \u00b7 /, "");
          no.innerHTML = '<span class="dn-id">' + esc(id) + ' \u00b7 </span><span class="dn-rest">' + esc(rest) + "</span>";
          row.setAttribute("data-tab", id);
        }
      }
      if (row.tagName === "A" && !$(".drow-foot", row)) {
        var label = /market\.html/.test(row.getAttribute("href") || "") ? "Open the case console" : "Read the case file";
        row.insertAdjacentHTML("beforeend", '<span class="drow-foot" aria-hidden="true">' + label + ' <i class="fa-solid fa-arrow-right"></i></span>');
      }
    });
  }

  // ---------- case page: the closing statement fits the case on screen ----------
  function statement(detail) {
    if (!detail || detail.page !== "case.html" || !detail.cases || !detail.cases.length) return;
    var box = $('.statement[aria-label="Why this page exists"]');
    if (!box) return;
    var want = new URLSearchParams(location.search).get("case");
    var cs = want && detail.cases.filter(function (c) { return c.id === want; })[0];
    if (!cs) {
      var settled = detail.cases.filter(function (c) { return c.status === "settled"; });
      cs = settled.length ? settled[settled.length - 1] : detail.cases[detail.cases.length - 1];
    }
    var s = cs.steps || {}, big = $(".big", box), body = $("p:not(.big)", box);
    if (!s.proposal || !big || !body) return;
    var lines;
    if (s.proposal.agreesWithFeed === false) {
      lines = ["The attempt, the catch and the cost of trying sit on one public page.",
        "A market without a referee would have paid the wrong side in this case and left no trace of it. On Sentenza the proposal, the flag, the dispute, the ruling and the payout stay on the record for good. That record is the product."];
    } else if (s.dispute) {
      lines = ["The claim, the challenge and what the challenge cost sit on one public page.",
        "Here the proposal matched the print, so the dispute fell and its bond paid for being wrong. The proposal, the dispute, the ruling and the payout stay on the record for good. That record is the product."];
    } else {
      lines = ["A claim that matched the print, on the same public page as every other.",
        "Here the proposal agreed with the price print, nobody disputed it, and the bond came back. A wrong claim would have been flagged on this page the minute it landed, with anyone free to dispute it. That record is the product."];
    }
    if (big.textContent.trim() === lines[0]) return;
    if (big.dataset.split) {
      // motion.js inks these words in as they scroll past: keep the word spans
      big.innerHTML = lines[0].split(" ").map(function (w) { return '<span class="w">' + esc(w) + "</span>"; }).join(" ");
    } else big.textContent = lines[0];
    body.textContent = lines[1];
  }

  function init() {
    header();
    syncTheme();
    if (window.sentenzaData) statement(window.sentenzaData);
    document.addEventListener("sentenza:render", function (e) { statement(e.detail); });
    cards();
    document.addEventListener("sentenza:render", cards);
    if (window.sentenzaData) record(window.sentenzaData);
    document.addEventListener("sentenza:render", function (e) { record(e.detail); });
    if ("MutationObserver" in window) new MutationObserver(syncTheme).observe(root, { attributes: true, attributeFilter: ["data-palette", "data-mode"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
