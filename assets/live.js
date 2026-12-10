// Sentenza live wiring. The design pages were static; this script connects
// them to the resolver service. If the service answers, the pages show the
// LIVE cases and the action buttons drive a case through its steps. If it
// does not, the pages fall back to data/cases.json (every completed case,
// exported by app/export-cases.cjs) or, failing that, to
// data/latest-case.json (the newest completed case alone), with no banner
// announcement.
(function () {
  "use strict";
  var API_BASES = ["", "http://localhost:8787", "http://127.0.0.1:8787"];
  var S = { mode: "none", base: null, cases: [], status: null, recorded: null, current: null };
  var countdownTimer = null;

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]; }); }
  function txUrl(sig) { return "https://explorer.solana.com/tx/" + sig + "?cluster=devnet"; }
  function addrUrl(a) { return "https://explorer.solana.com/address/" + a + "?cluster=devnet"; }
  function short(a) { return a ? a.slice(0, 4) + "…" + a.slice(-4) : ""; }
  function sigLink(sig) { return sig ? '<a class="sig" href="' + txUrl(sig) + '" target="_blank" rel="noopener">' + short(sig) + ' <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>' : ""; }
  function fmtM(x) { return Number(x).toLocaleString("en-US", { maximumFractionDigits: 6 }); }
  function fmtP(x) { return "$" + Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtT(d) {
    var dt = (typeof d === "number") ? new Date(d * 1000) : new Date(d);
    function p(n) { return String(n).padStart(2, "0"); }
    return dt.getUTCDate() + " " + MONTHS[dt.getUTCMonth()] + ", " + p(dt.getUTCHours()) + ":" + p(dt.getUTCMinutes()) + " UTC";
  }
  function sourceLabel(src) {
    if (src === "pyth-hermes") return "Pyth Hermes";
    if (src === "kraken-fallback") return "Kraken public ticker (fallback while Pyth Hermes needs an API key)";
    if (src === "coingecko-fallback") return "CoinGecko (fallback while Pyth Hermes needs an API key)";
    return src || "price feed";
  }
  function fetchT(url, opts, ms) {
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, ms || 4000);
    return fetch(url, Object.assign({}, opts || {}, { signal: ctl.signal })).finally(function () { clearTimeout(t); });
  }

  // ---------- discovery ----------
  // The recorded case is same-origin and can never be gated, so it loads
  // FIRST and renders immediately. The live service is probed afterwards
  // and only upgrades the page if it answers. Reason: from a public HTTPS
  // origin, browsers can park fetches to localhost behind a Local Network
  // Access permission gate, and a parked fetch may never settle, so a
  // localhost probe must never sit in front of the same-origin fallback.
  // Every probe is also raced against a hard timer, not just its abort.
  // A recorded export is a list of public records, newest first, each the
  // same shape as latest-case.json: { exportedAt, escrowStart, escrowEnd,
  // case }. S.cases keeps the canonical order the service uses (oldest
  // first, matching /api/cases), so the export order is reversed here.
  function useRecorded(wrappers) {
    var cases = wrappers.map(function (w) { return w && w.case; }).filter(Boolean);
    if (!cases.length) return false;
    S.recorded = wrappers[0];
    if (S.mode !== "live") {
      S.mode = "recorded";
      S.cases = cases.slice().reverse();
    }
    return true;
  }

  function loadRecorded() {
    return fetchT("data/cases.json", {}, 4000).then(function (r) {
      if (!r.ok) return false;
      return r.json().then(function (j) {
        return Array.isArray(j) && j.length ? useRecorded(j) : false;
      });
    }).catch(function () { return false; }).then(function (ok) {
      if (ok) return true;
      // Fallback: the single-case export, exactly as before.
      return fetchT("data/latest-case.json", {}, 4000).then(function (r) {
        if (!r.ok) return false;
        return r.json().then(function (j) {
          if (!j || !j.case) return false;
          return useRecorded([j]);
        });
      }).catch(function () { return false; });
    });
  }

  function probeBase(base, ms) {
    var attempt = fetchT(base + "/api/status", {}, ms).then(function (r) {
      if (!r.ok) return null;
      return r.json().then(function (st) {
        return fetchT(base + "/api/cases", {}, 8000).then(function (r2) { return r2.json(); }).then(function (cases) {
          return { status: st, cases: cases || [] };
        });
      });
    }).catch(function () { return null; });
    var hardStop = new Promise(function (res) { setTimeout(function () { res(null); }, ms + 400); });
    return Promise.race([attempt, hardStop]);
  }

  function probeService() {
    var chain = Promise.resolve(null);
    API_BASES.forEach(function (base) {
      chain = chain.then(function (found) {
        if (found) return found;
        return probeBase(base, 2200).then(function (res) {
          return res ? { base: base, status: res.status, cases: res.cases } : null;
        });
      });
    });
    return chain;
  }

  function pickCase() {
    if (!S.cases.length) return null;
    var want = new URLSearchParams(location.search).get("case");
    var byId = want && S.cases.find(function (x) { return x.id === want; });
    if (byId) return byId;
    var settled = S.cases.filter(function (x) { return x.status === "settled"; });
    if (/case\.html/.test(location.pathname) && settled.length) return settled[settled.length - 1];
    return S.cases[S.cases.length - 1];
  }

  function banner() {
    // Round 9: the banner bar was removed from the design. The header now
    // carries a static devnet pill, and the pages move from recorded to
    // live data silently. render() still calls this, so it stays as a safe
    // no-op that only removes a banner an older cached script may have left.
    var old = $(".live-banner");
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }

  // ---------- shared case rendering ----------
  var STAMP = {
    trading: ["stamp-trading", "fa-chart-line", "Trading"],
    "awaiting-proposal": ["stamp-window", "fa-clock", "Awaiting proposal"],
    proposed: ["stamp-window", "fa-clock", "In window"],
    disputed: ["stamp-disputed", "fa-gavel", "Disputed"],
    ruled: ["stamp-disputed", "fa-gavel", "Ruled"],
    resolved: ["stamp-settled", "fa-stamp", "Resolved"],
    settled: ["stamp-settled", "fa-stamp", "Settled"]
  };
  function stampHTML(cs, extra) {
    var st = STAMP[cs.status] || STAMP.trading;
    var label = st[2];
    if (cs.status === "settled" && cs.steps.resolve) label = "Ruled " + cs.steps.resolve.outcome.toUpperCase() + " · Settled";
    return '<span class="stamp ' + st[0] + '"' + (extra || "") + '><i class="fa-solid ' + st[1] + '" aria-hidden="true"></i> ' + label + "</span>";
  }

  function stagesHTML(cs) {
    var s = cs.steps, nowS = Math.floor(Date.now() / 1000);
    var disputedOrRuled = Boolean(s.dispute || s.ruling || s.resolve);
    var stages = [
      { label: "Created", time: fmtT(cs.createdAt), done: true },
      { label: "Trading ended", time: fmtT(cs.endTs), done: nowS >= cs.endTs || Boolean(s.expiryPrice) },
      { label: "Proposed", time: s.proposal ? fmtT(s.proposal.at) : "Waiting", done: Boolean(s.proposal) },
      s.dispute
        ? { label: "Disputed", time: fmtT(s.dispute.at), done: true }
        : { label: disputedOrRuled ? "No dispute filed" : "Dispute window", time: disputedOrRuled ? "Closed" : "Waiting", done: disputedOrRuled },
      { label: "Ruled", time: s.ruling ? fmtT(s.ruling.at) : "Waiting", done: Boolean(s.ruling) },
      { label: "Settlement", time: s.settlement ? fmtT(s.settlement.at) : "Waiting", done: Boolean(s.settlement) }
    ];
    var currentSet = false;
    return stages.map(function (st) {
      var cls = "done";
      if (!st.done) { cls = currentSet ? "waiting" : "current"; currentSet = true; }
      return '<div class="stage ' + cls + '"><span class="st-dot"></span><span class="st-label">' + st.label + '</span><span class="st-time">' + st.time + "</span></div>";
    }).join("");
  }

  function scaleHTML(cs, print, printLabel) {
    var strike = cs.strike;
    var lo = Math.min(strike, print) * 0.97, hi = Math.max(strike, print) * 1.03;
    if (hi - lo < 1) { lo = strike * 0.97; hi = strike * 1.03; }
    function pct(v) { return Math.max(2, Math.min(98, (v - lo) / (hi - lo) * 100)); }
    function align(p) { return p < 34 ? "start" : (p > 66 ? "end" : "center"); }
    var verdict = print > strike ? "YES" : "NO";
    var diff = Math.abs(print - strike);
    var above = print > strike;
    var sPct = pct(strike), pPct = pct(print);
    var chip;
    if (diff < 0.005) {
      chip = '<span class="scale-chip chip-flat"><i class="fa-solid fa-equals" aria-hidden="true"></i> Exactly at the strike</span>';
    } else {
      chip = '<span class="scale-chip ' + (above ? "chip-up" : "chip-down") + '"><i class="fa-solid fa-arrow-trend-' + (above ? "up" : "down") + '" aria-hidden="true"></i> ' +
        (above ? "+" : "-") + fmtP(diff) + (above ? " above the strike" : " below the strike") + "</span>";
    }
    return {
      html:
        '<div class="scale-track">' +
          '<div class="scale-zone zone-below" style="width:' + sPct.toFixed(1) + '%"></div>' +
          '<div class="scale-zone zone-above" style="left:' + sPct.toFixed(1) + '%"></div>' +
        '</div>' +
        '<div class="scale-strike" style="left:' + sPct.toFixed(1) + '%" data-align="' + align(sPct) + '"><span class="scale-strike-tick"></span><span class="scale-strike-label">Strike ' + fmtP(strike) + "</span></div>" +
        '<div class="scale-print" style="left:' + pPct.toFixed(1) + '%" data-align="' + align(pPct) + '">' +
          '<span class="scale-print-label"><small>' + esc(printLabel) + '</small><span class="scale-print-row"><span class="scale-print-val">' + fmtP(print) + "</span>" + chip + "</span></span>" +
          '<span class="scale-print-stem"></span><span class="scale-pin"></span>' +
        "</div>" +
        '<span class="scale-min">' + fmtP(lo) + '</span><span class="scale-max">' + fmtP(hi) + "</span>",
      verdict: verdict,
      diff: diff,
      above: above
    };
  }

  function recordHTML(cs) {
    var s = cs.steps, items = [];
    items.push({ t: cs.createdAt, h: "Market created", p: "Opened through Sentenza with the Sentenza resolver as resolution authority, verified onchain. Seeded with " + fmtM(s.create.seed || 100) + " mUSDC. Create tx " + sigLink(s.create.sig) });
    (s.trades || []).forEach(function (tr) {
      items.push({ t: tr.at, h: "Demo trade: " + tr.side.toUpperCase(), p: "A demo trader bought " + fmtM(tr.tokens) + " " + tr.side.toUpperCase() + " tokens for " + fmtM(tr.amountIn) + " mUSDC (fee " + fmtM(tr.fee) + "). Tx " + sigLink(tr.sig) });
    });
    if (s.expiryPrice) {
      items.push({ t: s.expiryPrice.at, h: "Trading ended", p: sourceLabel(s.expiryPrice.source) + " printed SOL/USD at " + fmtP(s.expiryPrice.price) + " at expiry, " + (s.expiryPrice.price > cs.strike ? "above" : "below") + " the " + fmtP(cs.strike) + " strike. The feed settles " + s.expiryPrice.correctOutcome.toUpperCase() + "." });
    }
    if (s.proposal) {
      items.push({ t: s.proposal.at, h: "Outcome proposed: " + s.proposal.outcome.toUpperCase(), p: "Wallet " + short(s.proposal.by) + " proposed " + s.proposal.outcome.toUpperCase() + " and posted a " + fmtM(s.proposal.bond) + " mUSDC bond into escrow. " + (s.proposal.agreesWithFeed ? "The feed check agrees with this proposal." : "The feed check flagged the contradiction on arrival, in public.") + " Bond tx " + sigLink(s.proposal.sig) });
    }
    if (s.dispute) {
      items.push({ t: s.dispute.at, h: "Disputed", p: "Wallet " + short(s.dispute.by) + " matched the bond with " + fmtM(s.dispute.bond) + " mUSDC. Both bonds are locked in escrow and resolution is blocked until the ruling. Bond tx " + sigLink(s.dispute.sig) });
    }
    if (s.ruling) {
      var rulingText = "The named admin (the Sentenza resolver) ruled " + s.ruling.outcome.toUpperCase() + ". " + (s.ruling.proposalUpheld ? "The proposal stands." : "The proposal is overruled.");
      if (s.rulingCorrection) rulingText += " Correction on the record: the first ruling (" + s.rulingCorrection.originalOutcome.toUpperCase() + ", " + fmtT(s.rulingCorrection.originalAt) + ") contradicted the expiry print recorded on this case, so the named admin corrected it to " + s.ruling.outcome.toUpperCase() + " before the market was resolved. The original ruling is preserved in the case record.";
      items.push({ t: s.ruling.at, h: "Ruled " + s.ruling.outcome.toUpperCase(), p: rulingText });
    }
    if (s.resolve) {
      items.push({ t: s.resolve.at, h: "Settled", p: "The market resolved to " + s.resolve.outcome.toUpperCase() + ". " + (s.settlement ? esc(s.settlement.detail) : "") + " Resolution tx " + sigLink(s.resolve.sig) + (s.settlement ? " · Bond payout " + sigLink(s.settlement.sig) : "") });
    }
    if (s.claims) {
      var w = s.claims.winner, l = s.claims.loser;
      items.push({ t: w.at, h: "Claims", p: "The winner claimed " + fmtM(w.paid) + " mUSDC" + (w.sig ? " (tx " + sigLink(w.sig) + ")" : "") + ". The losing side was checked first: claimable 0, paid " + fmtM(l.paid) + ", and no claim transaction was sent for it." });
    }
    if (!s.settlement) {
      items.push({ t: null, h: cs.status === "trading" ? "Trading open" : "Settlement", p: cs.status === "trading" ? "Trading is open until " + fmtT(cs.endTs) + ". Then a bonded proposal opens the dispute window." : "Once the ruling lands, the resolver settles the market to the ruled outcome, the losing bond is paid out, and winners can claim.", pending: true });
    }
    return items.map(function (it) {
      return '<li class="rec' + (it.pending ? " pending" : "") + '"><span class="rec-time"><span class="rec-dot" aria-hidden="true"></span>' + (it.t ? fmtT(it.t) : "Next") + "</span><div><h3>" + it.h + "</h3><p>" + it.p + "</p></div></li>";
    }).join("");
  }

  // ---------- market.html (the case console) ----------
  function setCountdown(targetSecs, label) {
    var el = $("[data-window] .cd-time");
    var box = $("[data-window]");
    if (!el || !box) return;
    var lbl = $("[data-window] .cd-label");
    if (lbl) lbl.innerHTML = '<i class="fa-solid fa-clock" aria-hidden="true"></i> ' + label;
    if (countdownTimer) clearInterval(countdownTimer);
    var fill = box.querySelector(".winbar-fill");
    function tick() {
      var left = Math.max(0, targetSecs - Math.floor(Date.now() / 1000));
      var h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), sec = left % 60;
      el.textContent = (h > 0 ? h + "h " : "") + String(m).padStart(2, "0") + "m " + String(sec).padStart(2, "0") + "s";
      if (fill) {
        var total = parseInt(box.dataset.windowTotal, 10) * 60 || left;
        fill.style.width = Math.min(100, Math.max(0, (1 - left / total) * 100)).toFixed(1) + "%";
      }
      if (left <= 0) clearInterval(countdownTimer);
    }
    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  function actionButton(id, label, icon, primary) {
    return '<button class="btn ' + (primary ? "btn-primary" : "btn-ghost") + ' btn-block" type="button" data-action="' + id + '"><i class="fa-solid ' + icon + '" aria-hidden="true"></i> ' + label + "</button>";
  }

  function renderActions(cs) {
    var box = $("#case-actions");
    var status = $("#action-status");
    if (!box) return;
    if (S.mode !== "live") {
      box.innerHTML = '<p class="small muted">Recorded case. The action buttons wake up when this page is served by the resolver service.</p>';
      return;
    }
    var s = cs.steps, html = "";
    if (cs.status === "trading" && s.trades.length < 2) html += actionButton("trade", "Place both demo trades (10 mUSDC a side)", "fa-arrow-right-arrow-left", true);
    if (s.proposal && !s.dispute && !s.ruling) html += actionButton("dispute", "Dispute this proposal (match the " + fmtM(cs.bond) + " mUSDC bond)", "fa-gavel", true);
    if (s.proposal && !s.ruling) {
      html += actionButton("rule-yes", "Rule YES (named admin)", "fa-scale-balanced", false);
      html += actionButton("rule-no", "Rule NO (named admin)", "fa-scale-balanced", false);
    }
    if (s.ruling && !s.resolve) html += actionButton("resolve", "Resolve market and settle bonds", "fa-stamp", true);
    if (s.resolve && !s.claims) html += actionButton("claim", "Claim winnings", "fa-coins", true);
    if (s.claims) html += '<p class="small muted">This case is settled. The full record is on the <a href="case.html?case=' + cs.id + '">case page</a>.</p>';
    if (!html && cs.status === "awaiting-proposal") html = '<p class="small muted">Trading has ended. Propose the outcome with a bond in the form below; that opens the dispute window.</p>';
    if (!html) html = '<p class="small muted">No action is open at this stage. The next step unlocks as the case moves.</p>';
    box.innerHTML = html;
    $$("button[data-action]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { runAction(cs, btn.dataset.action, box, status); });
    });
  }

  function runAction(cs, action, box, status) {
    var map = {
      trade: ["trade", null], dispute: ["dispute", null],
      "rule-yes": ["rule", { outcome: "yes" }], "rule-no": ["rule", { outcome: "no" }],
      resolve: ["resolve", null], claim: ["claim", null]
    };
    var m = map[action];
    if (!m) return;
    $$("button", box).forEach(function (b) { b.disabled = true; });
    if (status) { status.className = "action-status"; status.textContent = "Sending… the chain confirms by polling, this can take a few seconds."; }
    fetchT(S.base + "/api/cases/" + cs.id + "/" + m[0], {
      method: "POST", headers: { "content-type": "application/json" },
      body: m[1] ? JSON.stringify(m[1]) : undefined
    }, 300000).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
        return j;
      });
    }).then(function (updated) {
      var i = S.cases.findIndex(function (x) { return x.id === updated.id; });
      if (i >= 0) S.cases[i] = updated;
      S.current = updated;
      renderMarket(updated);
      if (status) status.textContent = "Done. The record below is current.";
    }).catch(function (e) {
      if (status) { status.className = "action-status err"; status.textContent = "Step failed: " + e.message; }
      $$("button", box).forEach(function (b) { b.disabled = false; });
    });
  }

  function renderMarket(cs) {
    var s = cs.steps;
    document.title = "Case " + cs.id + ": SOL above " + fmtP(cs.strike) + " · Sentenza";
    var sec = document.querySelector('section[aria-label^="Case file"]');
    if (sec) sec.setAttribute("aria-label", "Case file " + cs.id);
    var h1 = $(".page-head h1");
    if (h1) h1.textContent = cs.question;
    var headStamp = $(".page-head .stamp");
    if (headStamp) headStamp.outerHTML = stampHTML(cs, ' style="margin-top:.5rem"');
    var crumb = $(".page-head .mono");
    if (crumb) crumb.innerHTML = '<a href="markets.html">The docket</a> · Case file ' + cs.id;
    var meta = $(".page-head .file-meta");
    if (meta) meta.innerHTML = "Price market · Strike " + fmtP(cs.strike) + " · Feed: SOL/USD · Market " +
      '<a class="sig" href="' + addrUrl(cs.market) + '" target="_blank" rel="noopener">' + short(cs.market) + "</a>" +
      " · Created through Sentenza, resolver authority held by Sentenza" + (cs.authorityIsResolver ? " (verified onchain)" : "");

    var stages = $(".stages");
    if (stages) stages.innerHTML = stagesHTML(cs);

    // Feed section
    var feedSec = $$(".file-sec")[1];
    var print = s.expiryPrice ? s.expiryPrice.price : (S.status && S.status.price ? S.status.price.price : cs.priceAtCreate.price);
    var printLabel = s.expiryPrice ? "Print at expiry" : "Latest print";
    var sc = scaleHTML(cs, print, printLabel);
    var scaleEl = $(".scale", feedSec);
    if (scaleEl) { scaleEl.innerHTML = sc.html; scaleEl.setAttribute("aria-label", "Strike " + fmtP(cs.strike) + ". Print " + fmtP(print) + ". The feed settles " + sc.verdict + "."); }
    var verdictEl = $(".scale-verdict", feedSec);
    if (verdictEl) {
      verdictEl.innerHTML = s.expiryPrice
        ? "The print sits <strong>" + fmtP(sc.diff) + " " + (sc.above ? "above" : "below") + " the strike</strong>, so the feed settles " + sc.verdict + "." + (s.proposal ? " The proposal on record says " + s.proposal.outcome.toUpperCase() + "." : "")
        : "Trading is open until " + fmtT(cs.endTs) + ". The print at expiry decides the feed verdict; the latest print sits <strong>" + fmtP(sc.diff) + " " + (sc.above ? "above" : "below") + " the strike</strong>.";
    }
    var flag = $(".flag-note", feedSec);
    if (flag) {
      if (s.proposal && !s.proposal.agreesWithFeed) {
        flag.style.display = "";
        flag.innerHTML = '<i class="fa-solid fa-flag" aria-hidden="true"></i><span><strong>Feed check: proposal contradicted.</strong> The feed printed ' + fmtP(s.expiryPrice.price) + " at expiry (" + esc(sourceLabel(s.expiryPrice.source)) + "), which settles " + s.expiryPrice.correctOutcome.toUpperCase() + ". The proposal says " + s.proposal.outcome.toUpperCase() + ". The flag is public from the minute the proposal lands, and it is part of the evidence the ruling reads.</span>";
      } else if (s.proposal) {
        flag.style.display = "";
        flag.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i><span><strong>Feed check: proposal agrees.</strong> The feed printed ' + fmtP(s.expiryPrice.price) + " at expiry, settling " + s.expiryPrice.correctOutcome.toUpperCase() + ", and the proposal says the same.</span>";
      } else {
        flag.style.display = "";
        flag.innerHTML = '<i class="fa-solid fa-circle-info" aria-hidden="true"></i><span><strong>No proposal yet.</strong> The first proposal is checked against the expiry print the moment it lands, and any contradiction is flagged here in public.</span>';
      }
    }

    // Trading record
    var yes = (s.trades || []).find(function (t) { return t.side === "yes"; });
    var no = (s.trades || []).find(function (t) { return t.side === "no"; });
    var totalTokens = (yes ? yes.tokens : 0) + (no ? no.tokens : 0);
    var yesShare = totalTokens > 0 ? Math.round(yes.tokens / totalTokens * 100) : 50;
    var pbLabels = $(".pbar-labels");
    if (pbLabels && totalTokens > 0) pbLabels.innerHTML = "<span>YES " + fmtM(yes.tokens) + " tokens</span><span class=\"pl-no\">NO " + fmtM(no.tokens) + " tokens</span>";
    var pbYes = $(".pb-yes"), pbNo = $(".pb-no");
    if (pbYes && totalTokens > 0) { pbYes.style.width = yesShare + "%"; pbNo.style.width = (100 - yesShare) + "%"; }
    var pbNote = $(".pbar-note");
    if (pbNote) pbNote.textContent = "Outcome token supply after the demo trades. Each winning token pays out 1 mUSDC at settlement.";
    var tradeSec = $$(".file-sec")[2];
    var dl = $("dl", tradeSec);
    if (dl) {
      dl.innerHTML =
        '<div class="kv"><dt>Total volume</dt><dd>' + fmtM((s.trades || []).reduce(function (a, t) { return a + t.amountIn; }, 0)) + " mUSDC</dd></div>" +
        '<div class="kv"><dt>Trades</dt><dd>' + (s.trades || []).length + " (demo traders, one a side)</dd></div>" +
        '<div class="kv"><dt>YES supply</dt><dd>' + (yes ? fmtM(yes.tokens) : "0") + " tokens</dd></div>" +
        '<div class="kv"><dt>NO supply</dt><dd>' + (no ? fmtM(no.tokens) : "0") + " tokens</dd></div>" +
        '<div class="kv"><dt>Trading ends</dt><dd>' + fmtT(cs.endTs) + "</dd></div>" +
        '<div class="kv"><dt>Market address</dt><dd class="mono"><a class="sig" href="' + addrUrl(cs.market) + '" target="_blank" rel="noopener">' + short(cs.market) + "</a></dd></div>";
    }

    var tradeNote = $("[data-trade-note]");
    if (tradeNote) {
      var isSettled = cs.status === "settled" || cs.status === "resolved";
      tradeNote.innerHTML = cs.status === "trading"
        ? "Trading is open until " + fmtT(cs.endTs) + ". The print at expiry decides what the feed says."
        : isSettled
          ? 'Trading is closed and the case is settled. The full receipt is on the <a href="case.html?case=' + cs.id + '">case page</a>.'
          : "Trading is closed. The case stays open until the window closes or a ruling lands, and winnings unlock at settlement.";
    }

    var rec = $(".record");
    if (rec) rec.innerHTML = recordHTML(cs);

    // Resolution
    var panel = $('.detail-side .file[aria-label="Resolution"]') || $(".detail-side .file");
    if (panel) {
      var pStamp = $(".stamp", panel);
      if (pStamp) pStamp.outerHTML = stampHTML(cs);
      var gateQ = $(".gate-q", panel);
      if (gateQ) {
        gateQ.textContent =
          !s.proposal ? "No outcome has been proposed yet. The first bonded proposal opens the dispute window." :
          s.ruling ? "The ruling is in: " + s.ruling.outcome.toUpperCase() + ". " + (s.resolve ? "The market has settled to it." : "Resolution is the next step.") :
          "One decision is open on this case: does the " + s.proposal.outcome.toUpperCase() + " proposal stand?";
      }
      var pdl = $("dl", panel);
      if (pdl) {
        pdl.innerHTML =
          '<div class="kv"><dt>Proposed outcome</dt><dd>' + (s.proposal ? s.proposal.outcome.toUpperCase() : "None yet") + "</dd></div>" +
          '<div class="kv"><dt>Ruling state</dt><dd>' + (s.ruling ? "Ruled " + s.ruling.outcome.toUpperCase() + ", named admin" : "Pending") + "</dd></div>" +
          '<div class="kv"><dt>Claim state</dt><dd>' + (s.claims ? '<i class="fa-solid fa-lock-open" aria-hidden="true"></i> Settled, winner paid ' + fmtM(s.claims.winner.paid) + " mUSDC" : '<i class="fa-solid fa-lock" aria-hidden="true"></i> Locked until settlement') + "</dd></div>";
      }
      var checks = $(".checks", panel);
      if (checks) {
        var items = [];
        if (s.expiryPrice) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Print recorded at expiry: <strong>" + fmtP(s.expiryPrice.price) + "</strong> (" + esc(sourceLabel(s.expiryPrice.source)) + ")"]);
        else items.push(['<i class="fa-regular fa-clock wait" aria-hidden="true"></i>', "Print at expiry: <strong>waiting for " + fmtT(cs.endTs) + "</strong>"]);
        if (s.proposal && s.expiryPrice) {
          items.push(s.proposal.agreesWithFeed
            ? ['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Proposal agrees with the print: <strong>both settle " + s.expiryPrice.correctOutcome.toUpperCase() + "</strong>"]
            : ['<i class="fa-solid fa-circle-xmark cross" aria-hidden="true"></i>', "Proposal contradicts the print: the print settles <strong>" + s.expiryPrice.correctOutcome.toUpperCase() + "</strong>, the proposal says <strong>" + s.proposal.outcome.toUpperCase() + "</strong>"]);
        }
        if (s.dispute) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Bonds matched and locked in escrow: <strong>" + fmtM(cs.bond * 2) + " mUSDC</strong>"]);
        else if (s.proposal) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Proposer bond locked in escrow: <strong>" + fmtM(cs.bond) + " mUSDC</strong>"]);
        if (s.proposal && !s.ruling) items.push(['<i class="fa-regular fa-clock wait" aria-hidden="true"></i>', "Dispute window: <strong>closes " + fmtT(s.proposal.windowClosesAt) + "</strong>"]);
        if (s.ruling) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Ruling published: <strong>" + s.ruling.outcome.toUpperCase() + "</strong>"]);
        if (s.settlement) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Bonds settled: <strong>" + fmtM(s.settlement.amount) + " mUSDC paid out of escrow</strong>"]);
        checks.innerHTML = items.map(function (it) { return "<li>" + it[0] + "<span>" + it[1] + "</span></li>"; }).join("");
      }
      var held = s.proposal ? (s.dispute ? cs.bond * 2 : cs.bond) - (s.settlement ? s.settlement.amount : 0) : 0;
      var bd = $(".breakdown", panel);
      if (bd) {
        var a = s.proposal && !s.settlement ? 50 : (s.dispute && !s.settlement ? 50 : 0);
        bd.innerHTML =
          '<div class="bd-head"><span>Held in escrow for this case</span><strong>' + fmtM(Math.max(held, 0)) + " mUSDC</strong></div>" +
          '<div class="bd-bar" role="img" aria-label="Escrow breakdown for this case"><div class="bd-seg seg-a" style="width:' + (s.proposal && !s.settlement ? 50 : 0) + '%"></div><div class="bd-seg seg-b" style="width:' + (s.dispute && !s.settlement ? 50 : 0) + '%"></div></div>' +
          '<div class="bd-labels"><span><span class="bd-dot dot-a"></span>Proposer bond · ' + fmtM(cs.bond) + '</span><span><span class="bd-dot dot-b"></span>Dispute bond · ' + (s.dispute ? fmtM(cs.bond) : "0") + "</span></div>";
      }
      var winBox = $("[data-window]", panel);
      if (winBox) {
        var labels = $$(".winbar-labels span", winBox);
        if (cs.status === "trading") {
          winBox.dataset.windowTotal = Math.max(1, Math.round(cs.durationSecs / 60));
          if (labels[0]) labels[0].textContent = "Opened " + fmtT(cs.createdAt);
          if (labels[1]) labels[1].textContent = "Trading ends " + fmtT(cs.endTs);
          setCountdown(cs.endTs, "Trading ends in");
        } else if (s.proposal && !s.ruling) {
          winBox.dataset.windowTotal = Math.round(cs.windowSecs / 60);
          if (labels[0]) labels[0].textContent = "Opened " + fmtT(s.proposal.at);
          if (labels[1]) labels[1].textContent = "Closes " + fmtT(s.proposal.windowClosesAt);
          setCountdown(Math.floor(new Date(s.proposal.windowClosesAt).getTime() / 1000), "Window closes in");
        } else if (!s.proposal) {
          // trading has ended but nobody has proposed: the window has not opened yet
          if (countdownTimer) clearInterval(countdownTimer);
          var cdl = $(".cd-label", winBox), cdt = $(".cd-time", winBox), wf = $(".winbar-fill", winBox);
          if (cdl) cdl.innerHTML = '<i class="fa-solid fa-clock" aria-hidden="true"></i> Dispute window';
          if (cdt) cdt.textContent = "Not open yet";
          if (wf) wf.style.width = "0%";
          if (labels[0]) labels[0].textContent = "Opens with the first proposal";
          if (labels[1]) labels[1].textContent = Math.round(cs.windowSecs / 60) + " min long";
        } else {
          if (countdownTimer) clearInterval(countdownTimer);
          var cdl2 = $(".cd-label", winBox), cdt2 = $(".cd-time", winBox), wf2 = $(".winbar-fill", winBox);
          if (cdl2) cdl2.innerHTML = '<i class="fa-solid fa-clock" aria-hidden="true"></i> Dispute window';
          if (cdt2) cdt2.textContent = "Closed";
          if (wf2) wf2.style.width = "100%";
          if (labels[0]) labels[0].textContent = s.proposal ? "Opened " + fmtT(s.proposal.at) : "";
          if (labels[1]) labels[1].textContent = s.ruling ? "Ruled " + s.ruling.outcome.toUpperCase() + " · " + fmtT(s.ruling.at) : "Window closed";
        }
      }
    }
    renderActions(cs);
    wireProposeForm(cs);
  }

  function wireProposeForm(cs) {
    var btn = $("#propose-btn");
    if (!btn) return;
    var sel = $("#outcome"), bondInput = $("#bond");
    if (bondInput) { bondInput.value = cs.bond; bondInput.readOnly = true; }
    var canPropose = S.mode === "live" && cs.status === "awaiting-proposal";
    btn.disabled = !canPropose;
    if (sel) sel.disabled = !canPropose;
    var note = $("#propose-note");
    if (note) {
      note.textContent = canPropose
        ? "Trading has ended and the expiry print is on record. Proposing posts the " + fmtM(cs.bond) + " mUSDC bond into escrow and opens the dispute window."
        : cs.steps.proposal
          ? "This case already has a proposal on record (" + cs.steps.proposal.outcome.toUpperCase() + ", bonded). The form opens on the next case whose trading has just ended."
          : "The form opens when this market's trading ends and the expiry print is recorded.";
    }
    if (canPropose && !btn.dataset.wired) {
      btn.dataset.wired = "1";
      btn.addEventListener("click", function () {
        btn.disabled = true;
        btn.textContent = "Posting bond…";
        fetchT(S.base + "/api/cases/" + cs.id + "/propose", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ outcome: sel.value.toLowerCase() })
        }, 300000).then(function (r) {
          return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; });
        }).then(function (updated) {
          var i = S.cases.findIndex(function (x) { return x.id === updated.id; });
          if (i >= 0) S.cases[i] = updated;
          S.current = updated;
          renderMarket(updated);
        }).catch(function (e) {
          btn.disabled = false;
          btn.textContent = "Propose with bond";
          if (note) note.textContent = "Proposal failed: " + e.message;
        });
      });
    }
  }

  // ---------- case.html (the receipt) ----------
  function renderCase(cs) {
    var s = cs.steps;
    var finalOutcome = s.resolve ? s.resolve.outcome : (s.ruling ? s.ruling.outcome : null);
    document.title = "Case " + cs.id + ": SOL above " + fmtP(cs.strike) + " · Sentenza";
    var sec = document.querySelector('section[aria-label^="Case file"]');
    if (sec) sec.setAttribute("aria-label", "Case file " + cs.id);
    var h1 = $(".page-head h1");
    if (h1) h1.textContent = cs.question;
    var headStamp = $(".page-head .stamp");
    if (headStamp) headStamp.outerHTML = stampHTML(cs, ' style="margin-top:.5rem"');
    var crumb = $(".page-head .mono");
    if (crumb) crumb.innerHTML = '<a href="markets.html">The docket</a> · Case file ' + cs.id;
    var meta = $(".page-head .file-meta");
    if (meta) meta.innerHTML = "Price market · Strike " + fmtP(cs.strike) + " · Feed: SOL/USD · Market address " +
      '<a class="sig" href="' + addrUrl(cs.market) + '" target="_blank" rel="noopener">' + short(cs.market) + "</a>";

    var rulingFile = $(".detail-main .file");
    if (rulingFile) {
      var fhStamp = $(".file-head .stamp", rulingFile);
      if (fhStamp && s.ruling) fhStamp.outerHTML = '<span class="stamp stamp-settled"><i class="fa-solid fa-stamp" aria-hidden="true"></i> Ruled ' + s.ruling.outcome.toUpperCase() + " · Named admin</span>";
      var stages = $(".stages", rulingFile);
      if (stages) stages.innerHTML = stagesHTML(cs);
      var judgment = $(".judgment", rulingFile);
      if (judgment && s.expiryPrice && s.proposal) {
        var ex = s.expiryPrice;
        var story = s.proposal.agreesWithFeed
          ? "The proposal claimed " + s.proposal.outcome.toUpperCase() + ", and the evidence agreed: " + sourceLabel(ex.source) + " printed SOL/USD at <strong>" + fmtP(ex.price) + "</strong> at expiry, " + (ex.price > cs.strike ? "above" : "below") + " the " + fmtP(cs.strike) + " strike, so the feed settles " + ex.correctOutcome.toUpperCase() + "."
          : "The proposal claimed " + s.proposal.outcome.toUpperCase() + ". The evidence said otherwise: " + sourceLabel(ex.source) + " printed SOL/USD at <strong>" + fmtP(ex.price) + "</strong> at expiry, " + (ex.price > cs.strike ? "above" : "below") + " the " + fmtP(cs.strike) + " strike, so the feed settles " + ex.correctOutcome.toUpperCase() + ".";
        if (s.dispute && s.ruling) story += " The dispute was filed, the named admin ruled <strong>" + s.ruling.outcome.toUpperCase() + "</strong>, and the market settled to " + s.ruling.outcome.toUpperCase() + (s.resolve ? " at " + fmtT(s.resolve.at) : "") + ".";
        else if (s.ruling) story += " No dispute stood against it, the named admin ruled <strong>" + s.ruling.outcome.toUpperCase() + "</strong>, and the bond was returned.";
        judgment.innerHTML = story;
      }
      var dl = $(".file-sec dl", rulingFile);
      if (dl && s.proposal) {
        var winnerSide = finalOutcome ? finalOutcome.toUpperCase() : "the winning side";
        dl.innerHTML =
          '<div class="kv"><dt>Proposed outcome</dt><dd>' + s.proposal.outcome.toUpperCase() + ", by " + short(s.proposal.by) + "</dd></div>" +
          '<div class="kv"><dt>Proposer bond</dt><dd>' + fmtM(s.proposal.bond) + " mUSDC" + (s.settlement ? (s.ruling && !s.ruling.proposalUpheld && s.dispute ? ", forfeited" : ", settled from escrow") : ", in escrow") + "</dd></div>" +
          '<div class="kv"><dt>Disputed by</dt><dd>' + (s.dispute ? short(s.dispute.by) + ", " + fmtM(s.dispute.bond) + " mUSDC matched" : "No dispute filed") + "</dd></div>" +
          '<div class="kv"><dt>Winners</dt><dd>' + winnerSide + " holders claim 1 mUSDC per token</dd></div>";
      }
      var checks = $(".checks", rulingFile);
      if (checks && s.expiryPrice) {
        var items = [];
        items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Print recorded at expiry: <strong>" + fmtP(s.expiryPrice.price) + "</strong> (" + esc(sourceLabel(s.expiryPrice.source)) + ")"]);
        if (s.proposal) {
          items.push(s.proposal.agreesWithFeed
            ? ['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Proposal agreed with the print: <strong>both settle " + s.expiryPrice.correctOutcome.toUpperCase() + "</strong>"]
            : ['<i class="fa-solid fa-circle-xmark cross" aria-hidden="true"></i>', "Proposal contradicted the print: <strong>it said " + s.proposal.outcome.toUpperCase() + ", the print settled " + s.expiryPrice.correctOutcome.toUpperCase() + "</strong>"]);
        }
        if (s.proposal) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Dispute window closed: <strong>" + fmtT(s.proposal.windowClosesAt) + "</strong>"]);
        if (s.ruling) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Ruling published: <strong>" + s.ruling.outcome.toUpperCase() + ", named admin</strong>"]);
        if (s.settlement) items.push(['<i class="fa-solid fa-circle-check tick" aria-hidden="true"></i>', "Bonds released from escrow: <strong>" + fmtM(s.settlement.amount) + " mUSDC</strong>"]);
        checks.innerHTML = items.map(function (it) { return "<li>" + it[0] + "<span>" + it[1] + "</span></li>"; }).join("");
      }
      var rec = $(".record", rulingFile);
      if (rec) rec.innerHTML = recordHTML(cs);
    }

    // Evidence panel
    var sideFiles = $$(".detail-side .file");
    var evFile = sideFiles[0];
    if (evFile && s.expiryPrice) {
      var sc = scaleHTML(cs, s.expiryPrice.price, "Print at expiry");
      var scaleEl = $(".scale", evFile);
      if (scaleEl) { scaleEl.innerHTML = sc.html; scaleEl.setAttribute("aria-label", "Print " + fmtP(s.expiryPrice.price) + " against strike " + fmtP(cs.strike) + ". The feed settles " + sc.verdict + "."); }
      var sv = $(".scale-verdict", evFile);
      if (sv) sv.innerHTML = "The print sits <strong>" + fmtP(sc.diff) + " " + (sc.above ? "above" : "below") + " the strike</strong>, so the feed settles " + sc.verdict + ". The price source for this read is recorded on the case, not assumed.";
      var edl = $("dl", evFile);
      if (edl) {
        edl.innerHTML =
          '<div class="kv"><dt>Feed verdict</dt><dd>' + s.expiryPrice.correctOutcome.toUpperCase() + "</dd></div>" +
          '<div class="kv"><dt>Proposal said</dt><dd>' + (s.proposal ? s.proposal.outcome.toUpperCase() : "None") + "</dd></div>" +
          '<div class="kv"><dt>Print source</dt><dd>' + esc(sourceLabel(s.expiryPrice.source)) + "</dd></div>" +
          '<div class="kv"><dt>Market address</dt><dd class="mono"><a class="sig" href="' + addrUrl(cs.market) + '" target="_blank" rel="noopener">' + short(cs.market) + "</a></dd></div>";
      }
    }
    // Money ledger
    var ledgerFile = sideFiles[1];
    if (ledgerFile && s.settlement) {
      var rows = "";
      if (s.dispute && s.ruling && !s.ruling.proposalUpheld) {
        rows =
          '<tr><td>Proposer bond<span class="sub">' + short(s.proposal.by) + '</span></td><td>Forfeited, paid to the disputer</td><td class="num">' + fmtM(cs.bond) + " mUSDC</td></tr>" +
          '<tr><td>Dispute bond<span class="sub">' + short(s.dispute.by) + '</span></td><td>Returned to the disputer</td><td class="num">' + fmtM(cs.bond) + " mUSDC</td></tr>" +
          '<tr><td>Proposer payout</td><td>None. The proposal fell.</td><td class="num">0 mUSDC</td></tr>' +
          '<tr class="total"><td colspan="2">Paid to the disputer in total</td><td class="num">' + fmtM(s.settlement.amount) + " mUSDC</td></tr>";
      } else if (s.dispute && s.ruling && s.ruling.proposalUpheld) {
        rows =
          '<tr><td>Dispute bond<span class="sub">' + short(s.dispute.by) + '</span></td><td>Forfeited, paid to the proposer</td><td class="num">' + fmtM(cs.bond) + " mUSDC</td></tr>" +
          '<tr><td>Proposer bond<span class="sub">' + short(s.proposal.by) + '</span></td><td>Returned to the proposer</td><td class="num">' + fmtM(cs.bond) + " mUSDC</td></tr>" +
          '<tr class="total"><td colspan="2">Paid to the proposer in total</td><td class="num">' + fmtM(s.settlement.amount) + " mUSDC</td></tr>";
      } else {
        rows =
          '<tr><td>Proposer bond<span class="sub">' + short(s.proposal.by) + '</span></td><td>Returned, proposal undisputed</td><td class="num">' + fmtM(cs.bond) + " mUSDC</td></tr>" +
          '<tr class="total"><td colspan="2">Paid out of escrow in total</td><td class="num">' + fmtM(s.settlement.amount) + " mUSDC</td></tr>";
      }
      if (s.claims) {
        rows += '<tr><td>Winner claim<span class="sub">' + short(s.claims.winner.by) + '</span></td><td>Claimed from the market at 1 mUSDC per winning token</td><td class="num">' + fmtM(s.claims.winner.paid) + " mUSDC</td></tr>";
      }
      var tbody = $("tbody", ledgerFile);
      if (tbody) tbody.innerHTML = rows;
    }
    // Transactions
    var txFile = sideFiles[2];
    if (txFile) {
      var note = $(".file-sec p.small", txFile);
      if (note) note.textContent = "Every signature opens the transaction on the Solana explorer (devnet cluster). Bond movements also carry a Memo program record onchain.";
      var rows2 = [];
      function txRow(label, sig) { if (sig) rows2.push('<tr><td>' + label + '</td><td class="mono"><a class="sig" href="' + txUrl(sig) + '" target="_blank" rel="noopener">' + short(sig) + ' <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a></td></tr>'); }
      txRow("Market created", s.create.sig);
      (s.trades || []).forEach(function (tr) { txRow("Trade " + tr.side.toUpperCase(), tr.sig); });
      if (s.proposal) txRow("Proposal bond", s.proposal.sig);
      if (s.dispute) txRow("Dispute bond", s.dispute.sig);
      if (s.resolve) txRow("Resolution", s.resolve.sig);
      if (s.settlement) txRow("Bond payout", s.settlement.sig);
      if (s.claims && s.claims.winner) txRow("Winner claim", s.claims.winner.sig);
      var tb2 = $("tbody", txFile);
      if (tb2) tb2.innerHTML = rows2.join("");
    }
  }

  // ---------- markets.html (the docket) ----------
  function renderMarkets() {
    var docket = $(".docket");
    if (!docket || !S.cases.length) return;
    var counts = { all: 0, trading: 0, window: 0, disputed: 0, settled: 0 };
    var rows = S.cases.slice().reverse().map(function (cs) {
      var s = cs.steps;
      var bucket = cs.status === "trading" ? "trading" : (cs.status === "disputed" || cs.status === "ruled") ? "disputed" : (cs.status === "resolved" || cs.status === "settled") ? "settled" : "window";
      counts.all++; counts[bucket]++;
      var href = bucket === "settled" ? "case.html?case=" + cs.id : "market.html?case=" + cs.id;
      var next;
      if (cs.status === "trading") next = "<strong>Trading ends " + fmtT(cs.endTs) + ".</strong> Strike " + fmtP(cs.strike) + ", set from the " + esc(sourceLabel(cs.priceAtCreate.source)) + " read at creation.";
      else if (s.proposal && !s.ruling) next = "<strong>" + (s.dispute ? "Disputed. " : "In its dispute window. ") + "</strong>Proposal on record: " + s.proposal.outcome.toUpperCase() + (s.expiryPrice ? ", against a print that settles " + s.expiryPrice.correctOutcome.toUpperCase() : "") + ", with " + fmtM(cs.bond) + " mUSDC bonded" + (s.dispute ? " on each side" : "") + ".";
      else if (s.settlement) next = "<strong>Ruled " + s.resolve.outcome.toUpperCase() + ".</strong> " + (s.expiryPrice ? "The print at expiry was " + fmtP(s.expiryPrice.price) + ", " + (s.expiryPrice.price > cs.strike ? "above" : "below") + " the " + fmtP(cs.strike) + " strike. " : "") + esc(s.settlement.detail) + " Settled " + fmtT(s.settlement.at) + ".";
      else if (cs.status === "awaiting-proposal") next = "<strong>Trading has ended.</strong> " + (s.expiryPrice ? "The print at expiry is " + fmtP(s.expiryPrice.price) + ", so the feed says " + s.expiryPrice.correctOutcome.toUpperCase() + ". " : "") + "Anyone can now propose the outcome with a " + fmtM(cs.bond) + " mUSDC bond.";
      else next = "<strong>Awaiting the next step.</strong> See the case file for the record so far.";
      return '<a class="drow" href="' + href + '" data-status="' + bucket + '">' +
        '<div class="drow-top"><span class="drow-no">Case ' + cs.id + " · Price market · Strike " + fmtP(cs.strike) + "</span>" + stampHTML(cs) + "</div>" +
        "<h3>" + esc(cs.question) + "</h3>" +
        '<p class="next"><i class="fa-solid fa-file-lines" aria-hidden="true"></i><span>' + next + "</span></p></a>";
    }).join("");
    docket.innerHTML = rows;
    $$("[data-filter]").forEach(function (btn) {
      var n = $(".n", btn);
      if (n) n.textContent = counts[btn.dataset.filter] != null ? counts[btn.dataset.filter] : "";
    });
    var lede = $(".page-head .lede");
    if (lede) lede.textContent = S.mode === "live"
      ? "Live from the resolver service: every market below was created through Sentenza and carries the Sentenza resolver as its resolution authority."
      : "Every completed case on file, recorded by the resolver service. Every market created through Sentenza carries the Sentenza resolver as its resolution authority.";
  }

  // ---------- index.html: court record counters (same math as the docket) ----------
  // "False claims" are proposals that contradicted the expiry print
  // (agreesWithFeed === false); the fraction is the overruled share of the
  // false claims that were decided. This matches the hero tally in v7.js
  // exactly, so both writers of these counters always agree.
  function renderStats() {
    var settled = S.cases.filter(function (cs) { return cs.status === "settled" || cs.status === "resolved"; });
    var decidedFalse = 0, overruled = 0, paid = 0;
    settled.forEach(function (cs) {
      var s = cs.steps;
      if (s.proposal && s.proposal.agreesWithFeed === false && s.ruling) {
        decidedFalse++;
        if (s.ruling.proposalUpheld === false) overruled++;
      }
      if (s.dispute && s.ruling && s.ruling.proposalUpheld === false && s.settlement) paid += Number(s.settlement.amount) || 0;
    });
    var elS = document.querySelector('[data-stat="settled"]');
    if (elS) elS.textContent = settled.length;
    var elO = document.querySelector('[data-stat="overruled"]');
    if (elO) elO.innerHTML = overruled + (decidedFalse ? "<small> of " + decidedFalse + "</small>" : "");
    var elP = document.querySelector('[data-stat="paid"]');
    if (elP) elP.textContent = fmtM(paid);
  }

  // The home page leads with the most recent settled case, never with a
  // case that is still open: the docket is the source of truth and the
  // hero must not get ahead of it.
  function pickHomeCase() {
    var settled = S.cases.filter(function (x) { return x.status === "settled" || x.status === "resolved"; });
    if (settled.length) return settled[settled.length - 1];
    return pickCase();
  }

  // ---------- index.html: recent rulings (newest three settled cases) ----------
  function rulingSummary(cs) {
    var s = cs.steps;
    var outcome = s.resolve ? s.resolve.outcome : (s.ruling ? s.ruling.outcome : null);
    var parts = [];
    if (s.proposal && s.expiryPrice) {
      parts.push("The proposal claimed " + s.proposal.outcome.toUpperCase() + " against a print of " + fmtP(s.expiryPrice.price) + ", " +
        (s.expiryPrice.price > cs.strike ? "above" : "below") + " the " + fmtP(cs.strike) + " strike.");
    }
    if (s.settlement && outcome) {
      var claim = s.claims ? ", and the " + outcome.toUpperCase() + " winner claimed " + fmtM(s.claims.winner.paid) + " mUSDC." : ".";
      if (s.dispute && s.ruling && !s.ruling.proposalUpheld) {
        parts.push("The proposer's " + fmtM(cs.bond) + " mUSDC bond was forfeited, the disputer was paid " + fmtM(s.settlement.amount) + " mUSDC" + claim);
      } else if (s.dispute && s.ruling && s.ruling.proposalUpheld) {
        parts.push("The dispute fell: the disputer's " + fmtM(cs.bond) + " mUSDC bond was forfeited, and the proposer was paid " + fmtM(s.settlement.amount) + " mUSDC in total" + claim);
      } else {
        parts.push("Nobody disputed, the proposer's " + fmtM(cs.bond) + " mUSDC bond was returned" + claim);
      }
    }
    return parts.join(" ");
  }

  function renderRulings() {
    var section = document.querySelector('section[aria-label="Recent rulings"]');
    if (!section) return;
    var docket = $(".docket", section);
    if (!docket) return;
    var settled = S.cases.filter(function (cs) {
      return cs.status === "settled" || cs.status === "resolved";
    }).slice().reverse().slice(0, 3);
    if (!settled.length) return;
    docket.innerHTML = settled.map(function (cs) {
      var s = cs.steps;
      var outcome = s.resolve ? s.resolve.outcome : (s.ruling ? s.ruling.outcome : null);
      var settledAt = s.settlement ? s.settlement.at : (s.resolve ? s.resolve.at : cs.createdAt);
      return '<a class="drow" href="case.html?case=' + cs.id + '">' +
        '<div class="drow-top"><span class="drow-no">Case ' + cs.id + " · Strike " + fmtP(cs.strike) + " · Settled " + fmtT(settledAt) + '</span>' +
        '<span class="stamp stamp-settled"><i class="fa-solid fa-stamp" aria-hidden="true"></i> Settled</span></div>' +
        "<h3>" + esc(cs.question) + "</h3>" +
        '<p class="verdict-line"><i class="fa-solid fa-gavel" aria-hidden="true"></i><span>' +
        (outcome ? "<strong>Ruled " + outcome.toUpperCase() + ".</strong> " : "") + esc(rulingSummary(cs)) +
        "</span></p></a>";
    }).join("");
  }

  // ---------- index.html (home: featured case + hero ruling card) ----------
  function renderHome(cs) {
    var s = cs.steps;
    var settled = cs.status === "settled" || Boolean(s.settlement);
    var outcome = s.resolve ? s.resolve.outcome : (s.ruling ? s.ruling.outcome : null);

    var cta = $(".hero-actions .btn-primary");
    if (cta) {
      cta.href = (settled ? "case.html?case=" : "market.html?case=") + cs.id;
      cta.innerHTML = (settled ? "Read the settled case " : "Read the open case ") + '<i class="fa-solid fa-arrow-right" aria-hidden="true"></i>';
    }

    var aside = $(".hero-side");
    if (aside) {
      aside.setAttribute("aria-label", settled ? "The most recent settled case" : "The case open now");
      var hsT = $(".hs-title", aside);
      if (hsT) hsT.textContent = settled ? "Most recent ruling" : "On the docket now";
      var adl = $("dl", aside);
      if (adl) {
        var rows = '<div class="kv"><dt>Case</dt><dd>' + cs.id + " · SOL above " + fmtP(cs.strike) + "</dd></div>";
        rows += '<div class="kv"><dt>State</dt><dd>' + (settled && outcome ? "Ruled " + outcome.toUpperCase() + " · Settled" : esc((STAMP[cs.status] || STAMP.trading)[2])) + "</dd></div>";
        if (s.settlement && s.dispute && s.ruling && !s.ruling.proposalUpheld) rows += '<div class="kv"><dt>Bonds</dt><dd>Proposer bond forfeited · Disputer paid ' + fmtM(s.settlement.amount) + " mUSDC</dd></div>";
        else if (s.settlement) rows += '<div class="kv"><dt>Bonds</dt><dd>Settled · ' + fmtM(s.settlement.amount) + " mUSDC paid out of escrow</dd></div>";
        else if (s.proposal) rows += '<div class="kv"><dt>Bonds</dt><dd>' + fmtM(s.proposal.bond + (s.dispute ? s.dispute.bond : 0)) + " mUSDC held in escrow</dd></div>";
        if (s.claims) rows += '<div class="kv"><dt>Winner claim</dt><dd>' + fmtM(s.claims.winner.paid) + " mUSDC</dd></div>";
        adl.innerHTML = rows;
      }
    }

    var file = $("main article.file");
    if (!file) return;
    var section = file.closest("section");
    if (section) {
      section.setAttribute("aria-label", settled ? "The most recent settled case" : "The case open now");
      var h2 = $(".sec-head h2", section);
      if (h2) h2.textContent = settled ? "The most recent case" : "The case open now";
      var intro = $(".sec-head p", section);
      if (intro) intro.textContent = settled
        ? "Case " + cs.id + ", complete. " + (s.dispute ? "The proposal, the evidence, the dispute and the ruling" : "The proposal, the evidence and the ruling") + " are all on the record, and the full file is on the case page."
        : "Case " + cs.id + ", as it stands. This file is what the ruling reads, and every line of it is public while the window runs.";
    }
    file.setAttribute("aria-label", "Case file " + cs.id);
    var fhNo = $(".fh-no", file);
    if (fhNo) fhNo.innerHTML = '<i class="fa-solid fa-file-lines" aria-hidden="true"></i> Case file ' + cs.id + " · Opened " + fmtT(cs.createdAt);
    var fhStamp = $(".file-head .stamp", file);
    if (fhStamp) fhStamp.outerHTML = stampHTML(cs);
    var fq = $(".file-q", file);
    if (fq) fq.textContent = cs.question;
    var fm = $(".file-meta", file);
    if (fm) fm.textContent = "Price market · Strike " + fmtP(cs.strike) + " · Feed: SOL/USD · Created through Sentenza, resolver authority held by Sentenza" + (cs.authorityIsResolver ? " and verified onchain" : "") + " · Trading ended " + fmtT(cs.endTs);

    var print = s.expiryPrice ? s.expiryPrice.price : cs.priceAtCreate.price;
    var sc = scaleHTML(cs, print, s.expiryPrice ? "Print at expiry" : "Latest print");
    var scaleEl = $(".scale", file);
    if (scaleEl) { scaleEl.innerHTML = sc.html; scaleEl.setAttribute("aria-label", "Strike " + fmtP(cs.strike) + ". Print " + fmtP(print) + ". The feed settles " + sc.verdict + "."); }
    var verdictEl = $(".scale-verdict", file);
    if (verdictEl) verdictEl.innerHTML = "The print sits <strong>" + fmtP(sc.diff) + " " + (sc.above ? "above" : "below") + " the strike</strong>, so the feed settles " + sc.verdict + "." + (s.proposal ? " The proposal on record says " + s.proposal.outcome.toUpperCase() + "." : "");
    var flag = $(".flag-note", file);
    if (flag && s.proposal && s.expiryPrice) {
      flag.innerHTML = s.proposal.agreesWithFeed
        ? '<i class="fa-solid fa-circle-check" aria-hidden="true"></i><span><strong>Feed check: proposal agrees.</strong> The feed printed ' + fmtP(s.expiryPrice.price) + " at expiry, settling " + s.expiryPrice.correctOutcome.toUpperCase() + ", and the proposal says the same.</span>"
        : '<i class="fa-solid fa-flag" aria-hidden="true"></i><span><strong>Feed check: proposal contradicted.</strong> The feed printed ' + fmtP(s.expiryPrice.price) + " at expiry (" + esc(sourceLabel(s.expiryPrice.source)) + "), which settles " + s.expiryPrice.correctOutcome.toUpperCase() + ". The proposal says " + s.proposal.outcome.toUpperCase() + ". The flag is public from the minute the proposal lands, and it is part of the evidence the ruling reads.</span>";
    }

    var tbody = $("tbody", file);
    if (tbody && s.proposal) {
      var brows = '<tr><td>Proposer bond<span class="sub">Outcome proposed: ' + s.proposal.outcome.toUpperCase() + '</span></td><td class="mono">' + short(s.proposal.by) + '<span class="sub">' + fmtT(s.proposal.at) + '</span></td><td class="num">' + fmtM(s.proposal.bond) + " mUSDC</td></tr>";
      if (s.dispute) brows += '<tr><td>Dispute bond<span class="sub">Disputes the proposal</span></td><td class="mono">' + short(s.dispute.by) + '<span class="sub">' + fmtT(s.dispute.at) + '</span></td><td class="num">' + fmtM(s.dispute.bond) + " mUSDC</td></tr>";
      if (s.settlement) brows += '<tr class="total"><td colspan="2">' + (s.dispute && s.ruling && !s.ruling.proposalUpheld ? "Paid to the disputer: own bond back plus the forfeited proposer bond" : "Paid out of escrow") + '</td><td class="num">' + fmtM(s.settlement.amount) + " mUSDC</td></tr>";
      else brows += '<tr class="total"><td colspan="2">Held in escrow until the ruling</td><td class="num">' + fmtM(s.proposal.bond + (s.dispute ? s.dispute.bond : 0)) + " mUSDC</td></tr>";
      tbody.innerHTML = brows;
    }

    var winBox = $("[data-window]", file);
    if (winBox) {
      var labels = $$(".winbar-labels span", winBox);
      if (s.proposal && !s.ruling) {
        winBox.dataset.windowTotal = Math.round(cs.windowSecs / 60);
        if (labels[0]) labels[0].textContent = "Opened " + fmtT(s.proposal.at);
        if (labels[1]) labels[1].textContent = "Closes " + fmtT(s.proposal.windowClosesAt);
        setCountdown(Math.floor(new Date(s.proposal.windowClosesAt).getTime() / 1000), "Time left to dispute");
      } else if (settled) {
        var cdLabel = $(".cd-label", winBox);
        if (cdLabel) cdLabel.innerHTML = '<i class="fa-solid fa-clock" aria-hidden="true"></i> Dispute window';
        var cdTime = $(".cd-time", winBox);
        if (cdTime) { cdTime.textContent = "Closed"; cdTime.removeAttribute("data-countdown-min"); }
        var fill = $(".winbar-fill", winBox);
        if (fill) fill.style.width = "100%";
        if (labels[0] && s.proposal) labels[0].textContent = "Opened " + fmtT(s.proposal.at);
        if (labels[1]) labels[1].textContent = outcome ? "Ruled " + outcome.toUpperCase() + " · Settled " + fmtT(s.settlement ? s.settlement.at : s.resolve.at) : "Window closed";
      }
    }
    var fullLink = $$("a", file).filter(function (a) { return /full case file/.test(a.textContent); })[0];
    if (fullLink) fullLink.href = (settled ? "case.html?case=" : "market.html?case=") + cs.id;
  }

  // ---------- create.html ----------
  // The sheet is fully real: every control on it is sent to the service.
  // Question (custom wording), end time (converted to a duration and
  // validated on both sides), and the dispute window (stored on the case)
  // are the inputs. Asset and feed are read-only facts, and there is no
  // strike input: the pm-AMM has no strike field, so the strike is the
  // live SOL price recorded when the market opens, and the sheet says so.
  function renderCreate() {
    var form = $("form");
    if (!form) return;
    var note = form.querySelector(".form-note");
    var qEl = $("#question", form);
    var endEl = $("#endtime", form);
    var winSel = $("#window", form);
    var errEl = $("#create-error", form);
    var btn = form.querySelector('button[type="submit"]');

    function showErr(msg) {
      if (!errEl) return;
      errEl.textContent = msg || "";
      errEl.hidden = !msg;
    }
    function endMs() {
      if (!endEl || !endEl.value) return NaN;
      var v = endEl.value;
      if (v.length === 16) v += ":00";
      return Date.parse(v + "Z"); // the sheet's end time is read as UTC, as labelled
    }
    function validateEnd() {
      var ms = endMs();
      if (!isFinite(ms)) { showErr("End time is not a valid date and time."); return 0; }
      var d = Math.round(ms / 1000) - Math.floor(Date.now() / 1000);
      if (d <= 300) { showErr("End time must be more than five minutes from now."); return 0; }
      if (d > 30 * 86400) { showErr("End time must be within 30 days."); return 0; }
      showErr("");
      return d;
    }
    function suggestQuestion() {
      if (!qEl || form.dataset.qEdited === "1") return;
      var price = S.status && S.status.price ? S.status.price.price : null;
      var ms = endMs();
      if (price == null || !isFinite(ms)) return;
      qEl.value = "Will SOL close above $" + Math.round(price) + " on " + fmtT(Math.floor(ms / 1000)) + "?";
    }

    if (S.mode === "live") {
      $$("input, select", form).forEach(function (el) { el.disabled = false; });
      if (btn && form.dataset.creating !== "1") btn.disabled = false;
      var feedLine = $("#feed-line", form);
      if (feedLine && S.status && S.status.price) {
        feedLine.textContent = "SOL/USD · " + sourceLabel(S.status.price.source);
      }
      if (endEl && form.dataset.endEdited !== "1" && !endEl.value) {
        var def = new Date(Math.ceil((Date.now() + 660 * 1000) / 60000) * 60000);
        var p2 = function (n) { return String(n).padStart(2, "0"); };
        endEl.value = def.getUTCFullYear() + "-" + p2(def.getUTCMonth() + 1) + "-" + p2(def.getUTCDate()) +
          "T" + p2(def.getUTCHours()) + ":" + p2(def.getUTCMinutes());
      }
      suggestQuestion();
      if (note) {
        note.classList.add("show");
        note.innerHTML = "<strong>Connected to the resolver service.</strong> This button creates a real devnet SOL/USD market with the Sentenza resolver as authority, seeded with 100 mUSDC from the resolver, and opens its case page. The strike is set from the live SOL price the moment the market opens.";
      }
    } else {
      // No service: the honest state, shown up front. Nothing on the
      // sheet pretends to work.
      $$("input, select", form).forEach(function (el) { el.disabled = true; });
      if (btn) btn.disabled = true;
      if (note) {
        note.classList.add("show");
        note.innerHTML = "<strong>Service not reachable.</strong> This page is not connected to the resolver service right now, so it cannot open a market. The last recorded case is on the <a href=\"case.html\">case page</a>.";
      }
    }

    if (form.dataset.wired) return;
    form.dataset.wired = "1";
    if (qEl) qEl.addEventListener("input", function () { form.dataset.qEdited = "1"; });
    if (endEl) endEl.addEventListener("change", function () {
      form.dataset.endEdited = "1";
      if (S.mode === "live") { validateEnd(); suggestQuestion(); }
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      function showNote(html) { if (note) { note.innerHTML = html; note.classList.add("show"); note.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }
      if (S.mode !== "live") {
        showNote("<strong>Service not reachable.</strong> This page is not connected to the resolver service right now, so it cannot open a market. The last recorded case is on the <a href=\"case.html\">case page</a>.");
        return;
      }
      if (!validateEnd()) {
        if (errEl) errEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }
      var body = {
        question: qEl ? qEl.value.trim() : "",
        endTime: new Date(endMs()).toISOString(),
        windowSecs: winSel ? Number(winSel.value) : 600
      };
      form.dataset.creating = "1";
      if (btn) { btn.disabled = true; btn.textContent = "Creating the market…"; }
      fetchT(S.base + "/api/cases", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      }, 300000).then(function (r) {
        return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; });
      }).then(function (cs) {
        location.href = "market.html?case=" + cs.id;
      }).catch(function (err) {
        delete form.dataset.creating;
        if (btn) { btn.disabled = false; btn.textContent = "Create market under Sentenza"; }
        showNote("<strong>Creation failed.</strong> " + esc(err.message));
      });
    });
  }

  // ---------- free-play pop-up ----------
  // Once the service connects, a visitor on the create or market page
  // gets one card per page per session explaining that play is free:
  // the resolver service signs and covers every step in devnet mock
  // USDC, so there is no wallet to fund and nothing to buy. Recorded
  // mode never shows it: there is nothing live to play against.
  function maybeFreePop(page) {
    var kind = page === "create.html" ? "create" : page === "market.html" ? "market" : null;
    if (!kind) return;
    if (kind === "market" && !S.current) return;
    var key = "sz-fpop-" + kind;
    try { if (sessionStorage.getItem(key)) return; } catch (e) {}
    setTimeout(function () { openFreePop(kind, key); }, 350);
  }

  function openFreePop(kind, key) {
    if ($(".fpop-backdrop")) return;
    try { sessionStorage.setItem(key, "1"); } catch (e) {}
    var isCreate = kind === "create";
    var wrap = document.createElement("div");
    wrap.className = "fpop-backdrop";
    wrap.innerHTML =
      '<div class="fpop-card" role="dialog" aria-modal="true" aria-labelledby="fpop-title">' +
      '<button class="fpop-close" type="button" aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>' +
      '<p class="fpop-icon"><i class="fa-solid fa-coins" aria-hidden="true"></i></p>' +
      '<h2 id="fpop-title">Claim free mUSDC to test</h2>' +
      '<p class="fpop-body">' + (isCreate
        ? "Testing on Sentenza is free. Markets here run on devnet mock USDC, and the resolver service signs and covers every step for you: no wallet to connect, no sign-up, nothing to buy. Fill in the form and the service opens your market."
        : "Testing on Sentenza is free. This console runs on devnet mock USDC, and the resolver service signs and covers every step for you, trades, bonds and claims included. No wallet to connect, no sign-up, nothing to buy.") + "</p>" +
      '<button class="btn btn-primary btn-block fpop-go" type="button">' + (isCreate ? "Start playing" : "Run the steps") + "</button>" +
      "</div>";
    document.body.appendChild(wrap);
    var prevFocus = document.activeElement;
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    var goBtn = $(".fpop-go", wrap);
    var closeBtn = $(".fpop-close", wrap);
    function focusTarget() {
      if (isCreate) { var q = $("#question"); if (q) { q.focus(); return; } }
      var act = $("#case-actions");
      if (act) {
        var b = $$("button", act).filter(function (x) { return !x.disabled; })[0];
        if (b) { b.focus(); return; }
        act.setAttribute("tabindex", "-1");
        act.focus();
        return;
      }
      var pb = $("#propose-btn");
      if (pb && !pb.disabled) pb.focus();
    }
    function close(jump) {
      document.removeEventListener("keydown", onKey, true);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      document.body.style.overflow = prevOverflow;
      if (jump) focusTarget();
      else if (prevFocus && prevFocus.focus) prevFocus.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); close(false); return; }
      if (e.key !== "Tab") return;
      if (e.shiftKey && document.activeElement === closeBtn) { e.preventDefault(); goBtn.focus(); }
      else if (!e.shiftKey && document.activeElement === goBtn) { e.preventDefault(); closeBtn.focus(); }
    }
    document.addEventListener("keydown", onKey, true);
    wrap.addEventListener("mousedown", function (e) { if (e.target === wrap) close(false); });
    closeBtn.addEventListener("click", function () { close(false); });
    goBtn.addEventListener("click", function () { close(true); });
    goBtn.focus();
  }

  // ---------- boot ----------
  // Other scripts (motion.js, v7.js) read the cases from this event instead
  // of fetching them again.
  function announce(page) {
    var detail = { page: page, mode: S.mode, cases: S.cases.slice(), recorded: S.recorded };
    window.sentenzaData = detail;
    try { document.dispatchEvent(new CustomEvent("sentenza:render", { detail: detail })); } catch (e) {}
  }

  function renderPage(page) {
    banner();
    try {
      if (page === "markets.html") { renderMarkets(); return; }
      if (page === "create.html") { renderCreate(); return; }
      if (page === "index.html") { renderStats(); var hcs = pickHomeCase(); if (hcs) renderHome(hcs); renderRulings(); return; }
      if (page !== "market.html" && page !== "case.html") return;
      var cs = pickCase();
      if (!cs) return;
      S.current = cs;
      if (page === "market.html") renderMarket(cs); else renderCase(cs);
    } catch (e) {
      if (window.console && console.error) console.error("Sentenza: render failed for " + page + ":", e);
    } finally {
      announce(page);
    }
  }

  function startLiveRefresh(page) {
    if (page !== "market.html" && page !== "case.html") return;
    setInterval(function () {
      fetchT(S.base + "/api/cases", {}, 8000).then(function (r) { return r.json(); }).then(function (cases) {
        S.cases = cases || [];
        var fresh = S.current && S.cases.find(function (x) { return x.id === S.current.id; });
        if (fresh && JSON.stringify(fresh) !== JSON.stringify(S.current)) {
          S.current = fresh;
          try {
            if (page === "market.html") renderMarket(fresh); else renderCase(fresh);
          } catch (e) {
            if (window.console && console.error) console.error("Sentenza: refresh render failed:", e);
          }
        }
      }).catch(function () {});
    }, 15000);
  }

  function boot() {
    var page = location.pathname.split("/").pop() || "index.html";
    // Recorded case first: same-origin, renders even if every service
    // probe is parked or refused. The live probe then upgrades in place.
    loadRecorded().then(function () {
      renderPage(page);
      return probeService();
    }).then(function (live) {
      if (live) {
        S.mode = "live"; S.base = live.base; S.status = live.status; S.cases = live.cases;
        renderPage(page);
        startLiveRefresh(page);
        maybeFreePop(page);
      }
    }).catch(function (e) {
      if (window.console && console.error) console.error("Sentenza: boot failed:", e);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
