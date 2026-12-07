// Sentenza v2 design build: theme switching, countdowns, window bars, filters.
// No chain calls. Motion lives in motion.js.
(function () {
  var root = document.documentElement;
  // Theme changes run through motion.js's circular reveal when it is loaded.
  function swap(ev, apply) { if (window.sentenzaThemeSwap) window.sentenzaThemeSwap(ev, apply); else apply(); }

  // Colour direction switcher
  var swatches = document.querySelectorAll("[data-set-palette]");
  swatches.forEach(function (btn) {
    btn.setAttribute("aria-pressed", btn.dataset.setPalette === root.dataset.palette ? "true" : "false");
    btn.addEventListener("click", function (ev) {
      swap(ev, function () {
        root.dataset.palette = btn.dataset.setPalette;
        try { localStorage.setItem("sentenza-palette", btn.dataset.setPalette); } catch (e) {}
        swatches.forEach(function (b) { b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
      });
    });
  });

  // Light / dark toggle
  var modeBtn = document.querySelector("[data-mode-toggle]");
  if (modeBtn) {
    modeBtn.addEventListener("click", function (ev) {
      swap(ev, function () {
        root.dataset.mode = root.dataset.mode === "dark" ? "light" : "dark";
        try { localStorage.setItem("sentenza-mode", root.dataset.mode); } catch (e) {}
      });
    });
  }

  // Dispute window countdowns. Targets are offsets from page load so the
  // design always shows a live window; wiring will use real end times.
  // A countdown inside a [data-window] block also drives that block's
  // window bar: data-window-total is the full window length in minutes.
  document.querySelectorAll("[data-countdown-min]").forEach(function (el) {
    var target = Date.now() + parseInt(el.dataset.countdownMin, 10) * 60000;
    var box = el.closest("[data-window]");
    var fill = box ? box.querySelector(".winbar-fill") : null;
    var total = box ? parseInt(box.dataset.windowTotal, 10) * 60000 : 0;
    function tick() {
      var left = Math.max(0, target - Date.now());
      var h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000), s = Math.floor(left % 60000 / 1000);
      el.textContent = (h > 0 ? h + "h " : "") + String(m).padStart(2, "0") + "m " + String(s).padStart(2, "0") + "s";
      if (fill && total > 0) {
        var elapsed = Math.min(1, Math.max(0, 1 - left / total));
        fill.style.width = (elapsed * 100).toFixed(1) + "%";
      }
      if (left > 0) setTimeout(tick, 1000);
    }
    tick();
  });

  // Market status filters (docket rows carry data-status). When a filter
  // matches nothing, the docket shows its empty state instead of a blank.
  var filterBtns = document.querySelectorAll("[data-filter]");
  var emptyState = document.querySelector("[data-empty-state]");
  function applyFilter(f) {
    filterBtns.forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.filter === f ? "true" : "false"); });
    var visible = 0;
    document.querySelectorAll("[data-status]").forEach(function (row) {
      var show = (f === "all" || row.dataset.status === f);
      row.style.display = show ? "" : "none";
      if (show) visible++;
    });
    if (emptyState) emptyState.hidden = visible > 0;
  }
  if (filterBtns.length) {
    filterBtns.forEach(function (btn) {
      btn.addEventListener("click", function () { applyFilter(btn.dataset.filter); });
    });
    var resetBtn = document.querySelector("[data-filter-reset]");
    if (resetBtn) resetBtn.addEventListener("click", function () { applyFilter("all"); });
  }

  // Segmented controls (create form)
  document.querySelectorAll(".seg").forEach(function (seg) {
    var btns = seg.querySelectorAll("button");
    btns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        btns.forEach(function (b) { b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
        var target = btn.dataset.toggleTarget ? document.querySelector(btn.dataset.toggleTarget) : null;
        if (target) target.style.display = btn.dataset.toggleShow === "yes" ? "" : "none";
      });
    });
  });

  // Create form: design only, show the note instead of submitting
  var form = document.querySelector("[data-demo-form]");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var note = form.querySelector(".form-note");
      if (note) { note.classList.add("show"); note.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    });
  }
})();
