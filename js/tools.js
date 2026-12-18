/* One-screen field calculators. No default survey values are assumed. */
(function (global) {
  "use strict";

  var USFT = 1200 / 3937;
  var INTL = 0.3048;
  var TOOLS = [
    { id: "units", label: "Units", sub: "Feet, chains, metres, DMS, slope" },
    { id: "inverse", label: "Inverse", sub: "Bearing and distance between two points" },
    { id: "traverse", label: "Traverse Closure", sub: "Misclosure, precision, and Compass adjustment" },
    { id: "bisector", label: "Bisector", sub: "Bearing and point on the angle bisector" },
    { id: "curve", label: "Horizontal Curve", sub: "Circular curve elements, points, and staking table" },
    { id: "vcurve", label: "Vertical Curve", sub: "Symmetrical parabolic curve and profile" },
    { id: "level", label: "Level loop", sub: "Closure and simple adjustment" },
    { id: "area", label: "Area", sub: "Area from coordinate list" },
    { id: "csf", label: "Grid ↔ ground", sub: "You enter the combined scale factor" },
    { id: "spc", label: "State plane ↔ lat/lon", sub: "All SPCS 83 zones, NAD83" },
    { id: "opus", label: "OPUS solution", sub: "Paste or load an OPUS report" }
  ];

  var api = null;
  var screenEl = null;
  var homeEl = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return api && api.esc ? api.esc(s) : String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); }
  function toast(m) { if (api && api.toast) api.toast(m); }
  function n(v) {
    var s = String(v == null ? "" : v).trim().replace(/,/g, "");
    if (!s) return null;
    var x = Number(s);
    return isFinite(x) ? x : null;
  }
  function fld(id, label, opts) {
    opts = opts || {};
    var typ = opts.type || "text";
    return '<label class="fld' + (opts.span ? " span-row" : "") + '"><span>' + esc(label) + "</span>" +
      (typ === "textarea"
        ? '<textarea id="' + id + '" rows="' + (opts.rows || 5) + '" placeholder="' + esc(opts.ph || "") + '">' + esc(opts.value || "") + "</textarea>"
        : typ === "select"
          ? '<select id="' + id + '">' + (opts.options || "") + "</select>"
          : '<input id="' + id + '" type="' + typ + '"' + (opts.len ? ' data-len="' + (opts.len === true ? 3 : opts.len) + '" autocapitalize="off" spellcheck="false" enterkeyhint="done"' : ((typ === "number" || opts.dec) ? ' inputmode="decimal"' : "")) +
            ' value="' + esc(opts.value || "") + '" placeholder="' + esc(opts.ph || "") + '">') +
      "</label>";
  }
  function resultBox(html, id) { return '<div class="tool-result" id="' + (id || "toolResult") + '">' + html + "</div>"; }

  /* Gunter's chain = 66 US survey feet = 100 links. Rod (pole/perch) = 16.5 US survey feet. */
  var CHAIN_USFT = 66;
  var LINK_USFT = 66 / 100;
  var ROD_USFT = 33 / 2;
  function usFtPerUnit(unit) {
    if (unit === "us-ft") return 1;
    if (unit === "chain") return CHAIN_USFT;
    if (unit === "link") return LINK_USFT;
    if (unit === "rod") return ROD_USFT;
    return null;
  }
  function toMeters(v, unit) {
    if (v == null) return null;
    if (unit === "intl-ft") return v * INTL;
    if (unit === "m") return v;
    var f = usFtPerUnit(unit);
    if (f != null) return v * f * USFT;
    return v;
  }
  function fromMeters(v, unit) {
    if (v == null) return null;
    if (unit === "intl-ft") return v / INTL;
    if (unit === "m") return v;
    var f = usFtPerUnit(unit);
    if (f != null) return v / (f * USFT);
    return v;
  }
  function unitLabel(u) {
    return ({ "us-ft": "US survey ft", "intl-ft": "international ft", "m": "m", "chain": "chains", "link": "links", "rod": "rods" })[u] || u;
  }
  function fmt(v, d) {
    if (v == null || !isFinite(v)) return "—";
    d = d == null ? 4 : d;
    return v.toFixed(d);
  }
  function jobUnits() {
    return (api && api.getCrs && api.getCrs().crsUnits) || "us-ft";
  }
  function lengthUnitOptions(sel) {
    return [
      "us-ft|US survey feet",
      "intl-ft|International feet",
      "m|Metres",
      "chain|Chains (Gunter's, 66 US ft)",
      "link|Links (100 per chain)",
      "rod|Rods (16.5 US ft)"
    ].map(function (p) {
      var a = p.split("|");
      return '<option value="' + a[0] + '"' + (sel === a[0] ? " selected" : "") + ">" + a[1] + "</option>";
    }).join("");
  }
  function unitOptions(sel) {
    return ["us-ft|US survey feet", "intl-ft|International feet", "m|Metres"].map(function (p) {
      var a = p.split("|");
      return '<option value="' + a[0] + '"' + (sel === a[0] ? " selected" : "") + ">" + a[1] + "</option>";
    }).join("");
  }
  function readLength(id, unitSel) {
    var el = $(id);
    if (!el) return null;
    var unit = (unitSel && $(unitSel) && $(unitSel).value) || jobUnits();
    if (global.FNUnits && FNUnits.parseLength) {
      var p = FNUnits.parseLength(el.value, { bareUnit: FNUnits.canonical(unit) || "sft" });
      if (!p || p.empty) return null;
      if (!p.ok) return null;
      return p.to(FNUnits.canonical(unit) || "sft");
    }
    return n(el.value);
  }
  function copyText(text, okMsg) {
    function ok() { toast(okMsg || "Copied"); }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); ok(); } catch (e) { toast("Could not copy"); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, fallback);
    } else fallback();
  }
  function formatRatio(ratio) {
    if (ratio == null) return "—";
    if (!isFinite(ratio)) return "Closes (no measurable misclosure)";
    return "1:" + Math.round(ratio).toLocaleString("en-US");
  }
  function currentToolUnit(selId) {
    return ($(selId) && $(selId).value) || jobUnits();
  }


    function parseAzimuth(text) {
    var t = String(text || "").trim();
    if (!t) return null;
    /* Bearing: N 45d30'00" E, N45d30m00sE, S45-12-30W, etc. */
    var b = t.match(/^\s*([NS])\s*(.+?)\s*([EW])\s*$/i);
    if (b && global.FNCrs && FNCrs.parseAngle) {
      var ang = FNCrs.parseAngle(b[2]);
      if (ang != null && isFinite(ang)) {
        ang = Math.abs(ang);
        var ns = b[1].toUpperCase(), ew = b[3].toUpperCase();
        var az;
        if (ns === "N" && ew === "E") az = ang;
        else if (ns === "N" && ew === "W") az = 360 - ang;
        else if (ns === "S" && ew === "E") az = 180 - ang;
        else az = 180 + ang;
        return ((az % 360) + 360) % 360;
      }
    }
    var deg = (global.FNCrs && FNCrs.parseAngle) ? FNCrs.parseAngle(t) : Number(t);
    if (deg == null || !isFinite(deg)) return null;
    return ((deg % 360) + 360) % 360;
  }
  function parseSlope(text) {
    var t = String(text || "").trim();
    if (!t) return null;
    var ratio = t.match(/^([+-]?\d+(?:\.\d+)?)\s*[:/]\s*([+-]?\d+(?:\.\d+)?)$/);
    if (ratio) {
      var h = Number(ratio[1]), v = Number(ratio[2]);
      if (!isFinite(h) || h === 0) return null;
      return v / h;
    }
    var x = n(t.replace(/%/g, ""));
    if (x == null) return null;
    return x / 100;
  }
  function solveGrade(dist, slope, dElev) {
    var hasD = dist != null, hasS = slope != null, hasE = dElev != null;
    var out = { dist: dist, slope: slope, dElev: dElev, solved: null };
    var known = (hasD ? 1 : 0) + (hasS ? 1 : 0) + (hasE ? 1 : 0);
    if (known < 2) return out;
    if (hasD && hasS && !hasE) { out.dElev = dist * slope; out.solved = "dElev"; }
    else if (hasD && hasE && !hasS) {
      if (dist === 0) return out;
      out.slope = dElev / dist; out.solved = "slope";
    } else if (hasS && hasE && !hasD) {
      if (slope === 0) return out;
      out.dist = dElev / slope; out.solved = "dist";
    }
    return out;
  }
  function angleHint() {
    return '<p class="hint">Use d for ° — 34d14\'44.9", 34d14m44.9s, 34d14 44.9, or decimal degrees.</p>';
  }
  function azToBearing(az) {
    az = ((Number(az) % 360) + 360) % 360;
    var ns, ew, ang;
    if (az <= 90) { ns = "N"; ew = "E"; ang = az; }
    else if (az <= 180) { ns = "S"; ew = "E"; ang = 180 - az; }
    else if (az <= 270) { ns = "S"; ew = "W"; ang = az - 180; }
    else { ns = "N"; ew = "W"; ang = 360 - az; }
    var d = Math.floor(ang + 1e-12);
    var mFull = (ang - d) * 60;
    var m = Math.floor(mFull + 1e-12);
    var s = (mFull - m) * 60;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    function p(n, w) { return String(n).padStart(w, "0"); }
    return ns + " " + d + "° " + p(m, 2) + "' " + s.toFixed(2) + '" ' + ew;
  }

  function renderHome() {
    if (!homeEl || !screenEl) return;
    homeEl.classList.remove("hidden");
    screenEl.classList.add("hidden");
    homeEl.innerHTML = '<p class="hint">Simple calculators for the field. Each tool is one screen. Nothing is filled in for you.</p>' +
      '<div class="menu-grid menu-grid-3" id="toolsGrid">' + TOOLS.map(function (t) {
        return '<button type="button" class="circle-btn sm" data-tool="' + t.id + '" title="' + esc(t.sub) + '">' + esc(t.label) + "</button>";
      }).join("") +
      "</div>";
    homeEl.querySelectorAll("[data-tool]").forEach(function (btn) {
      btn.addEventListener("click", function () { openTool(btn.getAttribute("data-tool")); });
    });
  }

  function openTool(id) {
    homeEl.classList.add("hidden");
    screenEl.classList.remove("hidden");
    var tool = TOOLS.filter(function (t) { return t.id === id; })[0];
    var body = "";
    if (id === "units") body = unitsHtml();
    else if (id === "inverse") body = inverseHtml();
    else if (id === "traverse") body = traverseHtml();
    else if (id === "bisector") body = bisectorHtml();
    else if (id === "curve") body = curveHtml();
    else if (id === "vcurve") body = vcurveHtml();
    else if (id === "level") body = levelHtml();
    else if (id === "area") body = areaHtml();
    else if (id === "csf") body = csfHtml();
    else if (id === "spc") body = spcHtml();
    else if (id === "opus") body = opusHtml();
    screenEl.innerHTML = '<div class="tool-bar"><button type="button" class="btn hidden" id="toolBack">All tools</button><h2 style="margin:0">' + esc(tool ? tool.label : "") + "</h2></div>" + body;
    $("toolBack").onclick = function () { if (api && api.onToolBack) api.onToolBack(); else renderHome(); };
    if (api && api.onToolOpen) api.onToolOpen(id);
    if (id === "units") bindUnits();
    if (id === "inverse") bindInverse();
    if (id === "traverse") bindTraverse();
    if (id === "bisector") bindBisector();
    if (id === "curve") bindCurve();
    if (id === "vcurve") bindVcurve();
    if (id === "level") bindLevel();
    if (id === "area") bindArea();
    if (id === "csf") bindCsf();
    if (id === "spc") bindSpc();
    if (id === "opus") bindOpus();
    bindToolLengths(id);
    enhancePickers();
  }
  /* v51: a "Search points" button beside every job-point select (and on Inverse) opens the shared point dialog. */
  var pickObserver = null;
  function enhancePickers() {
    if (!screenEl) return;
    screenEl.querySelectorAll("select[id$='Pick']").forEach(function (sel) {
      if (sel.getAttribute("data-pt-enh")) return;
      sel.setAttribute("data-pt-enh", "1");
      var prefix = sel.id.replace(/Pick$/, "");
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm pt-pick-btn";
      b.textContent = "Search points";
      b.setAttribute("data-fill-n", prefix + "N");
      b.setAttribute("data-fill-e", prefix + "E");
      b.setAttribute("data-fill-sel", sel.id);
      var host = sel.closest("label") || sel;
      host.parentNode.insertBefore(b, host.nextSibling);
    });
    screenEl.querySelectorAll("[data-fill-n]").forEach(function (b) {
      if (b.getAttribute("data-pt-bound")) return;
      b.setAttribute("data-pt-bound", "1");
      b.addEventListener("click", function () {
        openPointDialog({
          title: "Pick a point", multi: false,
          onDone: function (list) {
            var p = list[0];
            if (!p) return;
            var sel = b.getAttribute("data-fill-sel") ? $(b.getAttribute("data-fill-sel")) : null;
            if (sel && Array.prototype.some.call(sel.options, function (o) { return o.value === p.name; })) {
              sel.value = p.name;
              sel.dispatchEvent(new Event("change", { bubbles: true }));
              return;
            }
            var nEl = $(b.getAttribute("data-fill-n")), eEl = $(b.getAttribute("data-fill-e"));
            if (nEl) { nEl.value = fmt(p.n, 4); nEl.dispatchEvent(new Event("input", { bubbles: true })); }
            if (eEl) { eEl.value = fmt(p.e, 4); eEl.dispatchEvent(new Event("input", { bubbles: true })); }
          }
        });
      });
    });
    if (!pickObserver && global.MutationObserver) {
      pickObserver = new MutationObserver(function () { enhancePickers(); });
      pickObserver.observe(screenEl, { childList: true, subtree: true });
    }
  }
  function toolBareUnit(id) {
    var selId = { units: "uFrom", inverse: "invUnits", traverse: "trUnits", bisector: "biUnits", curve: "cuUnits", vcurve: "vcUnits", spc: "spUnits" }[id];
    if (selId && $(selId)) return (global.FNUnits && FNUnits.canonical($(selId).value)) || $(selId).value || "sft";
    return (global.FNUnits && FNUnits.canonical(jobUnits())) || jobUnits() || "sft";
  }
  function bindToolLengths(id) {
    if (!global.FNUnits) return;
    FNUnits.bind(screenEl, { bareUnit: function () { return toolBareUnit(id); } });
  }

  function unitsHtml() {
    return '<div class="card"><h2>Length</h2><div class="grid g2">' +
      fld("uLen", "Value", { dec: true, len: 7, ph: "number, or 2m / 15cm" }) +
      fld("uFrom", "From", { type: "select", options: lengthUnitOptions("us-ft") }) +
      "</div>" + resultBox('<p class="hint">Enter a length to convert.</p>', 'uLenBox') + "</div>" +
      '<div class="card"><h2>Angle</h2><div class="grid g2">' +
      fld("uAng", "Decimal degrees or DMS", { ph: "e.g. 117.5 or 34d14'44.9\"" }) +
      "</div>" + angleHint() + resultBox('<p class="hint">Enter an angle.</p>', 'uAngBox') + "</div>" +
      '<div class="card"><h2>Grade / slope</h2><p class="hint">Enter any one field. Ratio is run:rise (H:V), e.g. 2:1.</p><div class="grid g2">' +
      fld("uPct", "Percent (%)", { dec: true }) +
      fld("uRatio", "Ratio (H:V)", { ph: "e.g. 2:1" }) +
      fld("uDeg", "Degrees", { dec: true }) +
      "</div>" + resultBox('<p class="hint">Enter a slope.</p>', 'uGradeBox') +
      "<h3>Distance, slope, and elevation</h3>" +
      '<p class="hint">Enter any two of horizontal distance, slope, and change in elevation to solve the third. Slope is percent (2 or 2%) or a ratio H:V (50:1).</p><div class="grid g2">' +
      fld("uGDist", "Horizontal distance (ft)", { dec: true, len: true, ph: "ft, or 8m" }) +
      fld("uGSlope", "Slope (% or ratio H:V)", { ph: "e.g. 2, 2%, or 50:1" }) +
      fld("uGStart", "Start elevation (ft, optional)", { dec: true, len: true }) +
      fld("uGElev", "Change in elevation (ft)", { dec: true, len: true }) +
      "</div>" + resultBox('<p class="hint">Enter any two values.</p>', 'uGSolveBox') + "</div>";
  }
  function bindUnits() {
    function convLen() {
      var v = n($("uLen").value), from = $("uFrom").value;
      var box = $("uLenBox");
      if (v == null) { box.innerHTML = '<p class="hint">Enter a length to convert.</p>'; return; }
      var m = toMeters(v, from);
      box.innerHTML = "<div class=\"row\"><span>Chains (Gunter's)</span><span>" + fmt(fromMeters(m, "chain"), 7) + "</span></div>" +
        "<div class=\"row\"><span>Links</span><span>" + fmt(fromMeters(m, "link"), 7) + "</span></div>" +
        "<div class=\"row\"><span>Rods</span><span>" + fmt(fromMeters(m, "rod"), 7) + "</span></div>" +
        "<div class=\"row\"><span>US survey feet</span><span>" + fmt(fromMeters(m, "us-ft"), 7) + "</span></div>" +
        "<div class=\"row\"><span>International feet</span><span>" + fmt(fromMeters(m, "intl-ft"), 7) + "</span></div>" +
        "<div class=\"row\"><span>Metres</span><span>" + fmt(m, 7) + "</span></div>" +
        '<p class="hint">Gunter’s chain = 66 US survey feet = 100 links. 1 rod = 16.5 US survey feet = 25 links. 1 US survey foot = 1200/3937 m (exact). 1 international foot = 0.3048 m (exact). So 1 chain = 20.1168402 m.</p>';
    }
    function convAng() {
      var deg = FNCrs.parseAngle($("uAng").value);
      var box = $("uAngBox");
      if (!box) return;
      if (deg == null) { box.innerHTML = '<p class="hint">Enter an angle.</p>'; return; }
      box.innerHTML = "<div class=\"row\"><span>Decimal degrees</span><span>" + fmt(deg, 8) + "</span></div>" +
        "<div class=\"row\"><span>DMS</span><span>" + esc(FNCrs.degToDms(deg, "lat").replace(/ [NS]$/, "")) + "</span></div>";
    }
    function convGrade() {
      var pct = n($("uPct").value), deg = n($("uDeg").value), ratio = String($("uRatio").value || "").trim();
      var slope = null;
      if (document.activeElement === $("uPct") && pct != null) slope = pct / 100;
      else if (document.activeElement === $("uDeg") && deg != null) slope = Math.tan(deg * Math.PI / 180);
      else if (ratio) {
        var p = ratio.split(/[:/]/);
        if (p.length === 2 && n(p[0]) && n(p[1])) slope = n(p[1]) / n(p[0]);
      } else if (pct != null) slope = pct / 100;
      else if (deg != null) slope = Math.tan(deg * Math.PI / 180);
      var box = $("uGradeBox");
      if (!box) return;
      if (slope == null) { box.innerHTML = '<p class="hint">Enter a slope.</p>'; return; }
      var run = 1, rise = slope;
      /* present ratio as run:rise with run >= 1 when possible */
      var rRun = slope !== 0 ? Math.abs(1 / slope) : null;
      box.innerHTML = "<div class=\"row\"><span>Percent</span><span>" + fmt(slope * 100, 4) + " %</span></div>" +
        "<div class=\"row\"><span>Degrees</span><span>" + fmt(Math.atan(slope) * 180 / Math.PI, 4) + "°</span></div>" +
        "<div class=\"row\"><span>Ratio (run:rise)</span><span>" + (rRun == null ? "vertical" : fmt(rRun, 4) + ":1") + "</span></div>";
    }
    function convGradeSolve() {
      var dist = n($("uGDist").value), slope = parseSlope($("uGSlope").value), dElev = n($("uGElev").value);
      var start = n($("uGStart").value);
      var box = $("uGSolveBox");
      if (!box) return;
      var filled = (dist != null ? 1 : 0) + (slope != null ? 1 : 0) + (dElev != null ? 1 : 0);
      if (filled < 2) { box.innerHTML = '<p class="hint">Enter any two values.</p>'; return; }
      var s = solveGrade(dist, slope, dElev);
      if (filled === 2 && !s.solved) { box.innerHTML = '<p class="hint">Cannot solve from those two values.</p>'; return; }
      var html = "<div class=\"row\"><span>Horizontal distance</span><span>" + fmt(s.dist, 4) + " ft" + (s.solved === "dist" ? " (solved)" : "") + "</span></div>" +
        "<div class=\"row\"><span>Slope</span><span>" + (s.slope == null ? "—" : fmt(s.slope * 100, 4) + " % · " + (s.slope === 0 ? "level" : (fmt(Math.abs(1 / s.slope), 4) + ":1 H:V"))) + (s.solved === "slope" ? " (solved)" : "") + "</span></div>" +
        "<div class=\"row\"><span>Change in elevation</span><span>" + fmt(s.dElev, 4) + " ft" + (s.solved === "dElev" ? " (solved)" : "") + "</span></div>";
      if (start != null && s.dElev != null) html += "<div class=\"row\"><span>End elevation</span><span>" + fmt(start + s.dElev, 4) + " ft</span></div>";
      box.innerHTML = html;
    }
    ["uLen", "uFrom"].forEach(function (id) { $(id).addEventListener("input", convLen); $(id).addEventListener("change", convLen); });
    $("uAng").addEventListener("input", convAng);
    ["uPct", "uRatio", "uDeg"].forEach(function (id) { $(id).addEventListener("input", convGrade); });
    ["uGDist", "uGSlope", "uGElev", "uGStart"].forEach(function (id) {
      $(id).addEventListener("input", convGradeSolve); $(id).addEventListener("change", convGradeSolve);
    });
  }

  function inverseHtml() {
    return '<p class="hint">Horizontal inverse. Elevations are optional (for slope distance only).</p><div class="card"><div class="grid g2">' +
      fld("invUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      '<div class="span-row"><button type="button" class="btn btn-sm pt-pick-btn" data-fill-n="invN1" data-fill-e="invE1">Search points: From</button> <button type="button" class="btn btn-sm pt-pick-btn" data-fill-n="invN2" data-fill-e="invE2">Search points: To</button></div>' +
      fld("invN1", "From North", { dec: true, len: 4 }) + fld("invE1", "From East", { dec: true, len: 4 }) +
      fld("invZ1", "From elev (optional)", { dec: true, len: 4 }) +
      fld("invN2", "To North", { dec: true, len: 4 }) + fld("invE2", "To East", { dec: true, len: 4 }) +
      fld("invZ2", "To elev (optional)", { dec: true, len: 4 }) +
      "</div>" + resultBox('<p class="hint">Enter both points.</p>') + "</div>";
  }
  function bindInverse() {
    function run() {
      var N1 = n($("invN1").value), E1 = n($("invE1").value), N2 = n($("invN2").value), E2 = n($("invE2").value);
      var box = $("toolResult");
      if (N1 == null || E1 == null || N2 == null || E2 == null) { box.innerHTML = '<p class="hint">Enter both points.</p>'; return; }
      var dN = N2 - N1, dE = E2 - E1;
      var hd = Math.sqrt(dN * dN + dE * dE);
      var az = ((Math.atan2(dE, dN) * 180 / Math.PI) + 360) % 360;
      var Z1 = n($("invZ1").value), Z2 = n($("invZ2").value);
      var extra = "";
      if (Z1 != null && Z2 != null) {
        var dZ = Z2 - Z1;
        var sd = Math.sqrt(hd * hd + dZ * dZ);
        extra = "<div class=\"row\"><span>ΔZ</span><span>" + fmt(dZ, 4) + "</span></div>" +
          "<div class=\"row\"><span>Slope distance</span><span>" + fmt(sd, 4) + "</span></div>" +
          "<div class=\"row\"><span>Grade</span><span>" + (hd ? fmt((dZ / hd) * 100, 4) + " %" : "—") + "</span></div>";
      }
      box.innerHTML = "<div class=\"row\"><span>ΔN</span><span>" + fmt(dN, 4) + "</span></div>" +
        "<div class=\"row\"><span>ΔE</span><span>" + fmt(dE, 4) + "</span></div>" +
        "<div class=\"row\"><span>Horizontal distance</span><span>" + fmt(hd, 4) + " " + esc(unitLabel($("invUnits").value)) + "</span></div>" +
        "<div class=\"row\"><span>Azimuth</span><span>" + fmt(az, 6) + "°</span></div>" +
        "<div class=\"row\"><span>Bearing</span><span>" + esc(azToBearing(az)) + "</span></div>" + extra;
    }
    ["invN1","invE1","invZ1","invN2","invE2","invZ2","invUnits"].forEach(function (id) {
      $(id).addEventListener("input", run); $(id).addEventListener("change", run);
    });
  }

  function traverseHtml() {
    return '<p class="hint">Traverse closure from a starting point and two or more legs. Enter each leg as a bearing or azimuth plus a distance, or pick/type the next point (N/E). A closed loop closes on the start; a link traverse closes on a different known point. Nothing is filled in for you.</p>' +
      angleHint() +
      '<div class="card">' +
      fld("trUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      '<fieldset class="bi-pt"><legend>Kind of traverse</legend>' +
      '<label class="chk"><input type="radio" name="trKind" id="trLoop" value="loop" checked> Closed loop (closes on the start)</label>' +
      '<label class="chk"><input type="radio" name="trKind" id="trLink" value="link"> Link traverse (closes on a different known point)</label>' +
      "</fieldset>" +
      pointPicker("trStart", "Starting point") +
      fld("trStartName", "Start name (optional)", { ph: "Used on the table and when saving" }) +
      '<div id="trCloseWrap">' + pointPicker("trClose", "Closing point") + "</div>" +
      '<h3>Legs</h3>' +
      '<p class="hint">Add or remove legs as needed. A picked to-point fills northing, easting, and the inverse bearing and distance from the previous station.</p>' +
      '<div id="trLegs"></div>' +
      '<div class="actions"><button type="button" class="btn" id="trAddLeg">Add leg</button></div>' +
      fld("trRatio", "Required precision 1:N (optional)", { ph: "e.g. 10000 or 1:10000", span: true }) +
      '<p class="hint"><button type="button" class="btn btn-sm" id="trSample">Load SAMPLE 1000×1000 square</button> Uses SAMPLE numbers only, with a deliberate 2-unit misclosure on the last leg. Not field measurements.</p>' +
      resultBox('<p class="hint">Enter a start and at least two legs.</p>', "trResult") +
      '<div id="trSaveBlock" hidden>' +
      "<h3>Save adjusted points</h3>" +
      '<p class="hint">Names you supply are saved as calculated / Compass-adjusted points. Existing imported, control, or logged points are never overwritten.</p>' +
      '<div id="trSaveNames"></div>' +
      '<div class="actions">' +
      '<button type="button" class="btn btn-primary" id="trSave">Save adjusted points</button>' +
      '<button type="button" class="btn" id="trCopy">Copy</button>' +
      "</div></div></div>";
  }
  function traverseLegHtml(i, total) {
    return '<fieldset class="bi-pt tr-leg" data-leg="' + i + '"><legend>Leg ' + (i + 1) + "</legend><div class=\"grid g2\">" +
      fld("trL" + i + "Az", "Azimuth or bearing", { ph: "e.g. 90 or N 90d00'00\" E" }) +
      fld("trL" + i + "Dist", "Horizontal distance", { dec: true, len: 4, ph: "or 2m" }) +
      fld("trL" + i + "Pick", "To job point (optional)", { type: "select", options: jobPointOptions(""), span: true }) +
      fld("trL" + i + "N", "To northing", { dec: true, len: 4 }) +
      fld("trL" + i + "E", "To easting", { dec: true, len: 4 }) +
      fld("trL" + i + "Name", "To name (optional)", { ph: "Station name" }) +
      "</div>" +
      (total > 2 ? '<button type="button" class="btn btn-sm tr-del" data-leg="' + i + '">Remove leg</button>' : "") +
      "</fieldset>";
  }
  function traverseDiagram(res) {
    if (!res || !res.ok) return "";
    var pts = [{ n: res.start.n, e: res.start.e, name: res.start.name || "Start" }];
    res.stations.slice(1).forEach(function (s, i) {
      pts.push({ n: s.unN, e: s.unE, name: s.name || String(i + 1), adjN: s.adjN, adjE: s.adjE });
    });
    pts.push({ n: res.close.n, e: res.close.e, name: res.close.name || "Close", close: true });
    var all = [];
    pts.forEach(function (p) {
      all.push(p);
      if (p.adjN != null) all.push({ n: p.adjN, e: p.adjE });
    });
    var minN = all[0].n, maxN = all[0].n, minE = all[0].e, maxE = all[0].e;
    all.forEach(function (q) {
      if (q.n < minN) minN = q.n; if (q.n > maxN) maxN = q.n;
      if (q.e < minE) minE = q.e; if (q.e > maxE) maxE = q.e;
    });
    var span = Math.max(maxN - minN, maxE - minE, 1);
    var pad = span * 0.22;
    minN -= pad; maxN += pad; minE -= pad; maxE += pad;
    var W = 300, H = 300;
    function x(e) { return ((e - minE) / (maxE - minE)) * W; }
    function y(nn) { return H - ((nn - minN) / (maxN - minN)) * H; }
    function dot(px, py, label, fill) {
      return '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="3.5" fill="' + (fill || "#1a1a1a") + '"></circle>' +
        '<text x="' + (px + 5).toFixed(1) + '" y="' + (py - 5).toFixed(1) + '" font-size="10" font-family="sans-serif">' + esc(label) + "</text>";
    }
    var i, p0, p1, lines = "";
    var sx = x(res.start.e), sy = y(res.start.n);
    p0 = { x: sx, y: sy };
    lines += dot(sx, sy, res.start.name || "Start", "#1a1a1a");
    for (i = 0; i < res.legs.length; i++) {
      p1 = { x: x(res.legs[i].unE), y: y(res.legs[i].unN) };
      lines += '<line x1="' + p0.x.toFixed(1) + '" y1="' + p0.y.toFixed(1) + '" x2="' + p1.x.toFixed(1) + '" y2="' + p1.y.toFixed(1) + '" stroke="#1d3b70" stroke-width="1.6"></line>';
      lines += dot(p1.x, p1.y, res.legs[i].name || String(i + 1), "#1d3b70");
      p0 = p1;
    }
    var cx = x(res.close.e), cy = y(res.close.n);
    lines += '<line x1="' + p0.x.toFixed(1) + '" y1="' + p0.y.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + cy.toFixed(1) + '" stroke="#a33" stroke-width="1.6" stroke-dasharray="5 4"></line>';
    if (!res.loop) lines += dot(cx, cy, res.close.name || "Close", "#a33");
    return '<svg class="bi-fig" viewBox="0 0 ' + W + " " + H + '" width="300" height="300" aria-hidden="true">' + lines + "</svg>" +
      '<p class="hint">Solid line: unadjusted traverse. Dashed red: misclosure to the known close.</p>';
  }
  function bindTraverse() {
    var last = null;
    var legCount = 2;
    var Cogo = function () { return global.FNCogo; };
    function isLoop() { return !$("trLink") || !$("trLink").checked; }
    function fillFromPick(prefix, nameId) {
      var sel = $(prefix + "Pick");
      if (!sel || !sel.value || !api || !api.listPoints) return;
      var found = (api.listPoints() || []).filter(function (p) { return p.name === sel.value; })[0];
      if (!found) return;
      if ($(prefix + "N")) $(prefix + "N").value = fmt(found.n, 4);
      if ($(prefix + "E")) $(prefix + "E").value = fmt(found.e, 4);
      if (nameId && $(nameId) && !$(nameId).value) $(nameId).value = found.name;
    }
    function readStart() {
      var N = n($("trStartN") && $("trStartN").value), E = n($("trStartE") && $("trStartE").value);
      if (N == null || E == null) return null;
      var pick = $("trStartPick");
      var nm = ($("trStartName") && $("trStartName").value.trim()) || (pick && pick.value) || "";
      return { n: N, e: E, name: nm };
    }
    function readClose() {
      if (isLoop()) return null;
      var N = n($("trCloseN") && $("trCloseN").value), E = n($("trCloseE") && $("trCloseE").value);
      if (N == null || E == null) return null;
      var pick = $("trClosePick");
      return { n: N, e: E, name: (pick && pick.value) || "Close" };
    }
    function readLegs() {
      var out = [], i, az, dist, toN, toE, has;
      for (i = 0; i < legCount; i++) {
        az = Cogo() ? Cogo().azToBearing && (global.FNTools && FNTools.parseAzimuth($("trL" + i + "Az") && $("trL" + i + "Az").value)) : parseAzimuth($("trL" + i + "Az") && $("trL" + i + "Az").value);
        az = parseAzimuth($("trL" + i + "Az") && $("trL" + i + "Az").value);
        dist = readLength("trL" + i + "Dist", "trUnits");
        toN = n($("trL" + i + "N") && $("trL" + i + "N").value);
        toE = n($("trL" + i + "E") && $("trL" + i + "E").value);
        has = !!(az != null || dist != null || toN != null || toE != null || ($("trL" + i + "Name") && $("trL" + i + "Name").value.trim()));
        out.push({
          az: az, dist: dist, toN: toN, toE: toE,
          name: ($("trL" + i + "Name") && $("trL" + i + "Name").value.trim()) || "",
          present: has
        });
      }
      return out;
    }
    function renderLegs() {
      var wrap = $("trLegs");
      if (!wrap) return;
      var i, html = "";
      for (i = 0; i < legCount; i++) html += traverseLegHtml(i, legCount);
      wrap.innerHTML = html;
      bindToolLengths("traverse");
    }
    function toggleClose() {
      var wrap = $("trCloseWrap");
      if (wrap) wrap.hidden = isLoop();
    }
    function run() {
      toggleClose();
      var box = $("trResult"), save = $("trSaveBlock");
      if (!box || !Cogo()) return;
      var start = readStart();
      var res = Cogo().computeTraverseClosure({
        start: start || {},
        close: readClose(),
        loop: isLoop(),
        link: !isLoop(),
        legs: readLegs(),
        requiredRatio: Cogo().parseRatio($("trRatio") && $("trRatio").value)
      });
      last = res && res.ok ? res : null;
      if (!res.ok) {
        box.innerHTML = '<p class="hint">' + esc(res.error) + "</p>";
        if (save) save.hidden = true;
        return;
      }
      var u = unitLabel(currentToolUnit("trUnits"));
      var html = "";
      if (res.pass === true) html += '<p class="opus-flag pass">Meets the required precision ' + esc(formatRatio(res.requiredRatio)) + ".</p>";
      if (res.pass === false) html += '<p class="opus-flag fail">Does not meet the required precision ' + esc(formatRatio(res.requiredRatio)) + " (computed " + esc(formatRatio(res.ratio)) + ").</p>";
      html += "<div class=\"row\"><span>Misclosure δN</span><span>" + fmt(res.misN, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Misclosure δE</span><span>" + fmt(res.misE, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Linear misclosure</span><span>" + fmt(res.linear, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Bearing of misclosure</span><span>" + (res.linear < 1e-12 ? "—" : esc(res.misBearing) + "  (" + fmt(res.misAz, 6) + "°)") + "</span></div>" +
        "<div class=\"row\"><span>Total traverse length</span><span>" + fmt(res.total, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Precision ratio</span><span>" + esc(formatRatio(res.ratio)) + "</span></div>";
      if (res.area != null) html += "<div class=\"row\"><span>Area of closed figure (adjusted)</span><span>" + fmt(res.area, 2) + " sq " + esc(u) + "</span></div>";
      html += '<p class="hint">Misclosure is computed end minus the known close. Adjustment uses the Compass (Bowditch) rule: corrections proportional to each leg length.</p>';
      html += '<div class="tool-table-wrap"><table class="tool-table"><thead><tr><th>Sta</th><th>Unadj. N</th><th>Unadj. E</th><th>Adj. N</th><th>Adj. E</th><th>Adj. bearing</th><th>Adj. dist</th></tr></thead><tbody>';
      res.stations.forEach(function (s, i) {
        var leg = i === 0 ? null : res.legs[i - 1];
        html += "<tr><td>" + esc(s.name) + "</td><td>" + fmt(s.unN, 4) + "</td><td>" + fmt(s.unE, 4) + "</td><td>" + fmt(s.adjN, 4) + "</td><td>" + fmt(s.adjE, 4) + "</td><td>" +
          (leg ? esc(leg.adjBearing) : "—") + "</td><td>" + (leg ? fmt(leg.adjDist, 4) : "—") + "</td></tr>";
      });
      html += "</tbody></table></div>";
      html += traverseDiagram(res);
      box.innerHTML = html;
      var names = $("trSaveNames");
      if (names) {
        var nhtml = '<div class="grid g2">';
        res.stations.forEach(function (s, i) {
          if (s.isStart && !s.isClose) {
            nhtml += fld("trSave" + i, "Name for start (optional)", { value: "", ph: "Leave blank to skip the known start" });
          } else if (s.isClose && res.loop) {
            nhtml += fld("trSave" + i, "Name for close (optional)", { value: "", ph: "Leave blank — same as start" });
          } else {
            nhtml += fld("trSave" + i, "Name for " + (s.name || ("STA " + i)), { value: s.isStart ? "" : (s.name || ""), ph: "Required to save this station" });
          }
        });
        nhtml += "</div>";
        names.innerHTML = nhtml;
      }
      if (save) save.hidden = false;
    }
    function afterLegChange(ev) {
      var t = ev && ev.target;
      if (t && t.id && /Pick$/.test(t.id)) {
        var i = t.id.replace("trL", "").replace("Pick", "");
        fillFromPick("trL" + i, "trL" + i + "Name");
        /* fill inverse from previous unadjusted if possible */
        var start = readStart(), prevN, prevE, toN, toE, dN, dE, dist, az;
        if (start) {
          prevN = start.n; prevE = start.e;
          var k, legs = readLegs();
          for (k = 0; k < Number(i); k++) {
            var preview = Cogo().computeTraverseClosure({ start: start, close: isLoop() ? start : (readClose() || start), loop: isLoop(), link: !isLoop(), legs: legs.slice(0, k + 1).concat([{ az: 0, dist: 1 }]) });
            /* simpler: accumulate BD or points without requiring 2 legs */
          }
          /* walk prior complete legs */
          for (k = 0; k < Number(i); k++) {
            var lg = legs[k];
            if (lg.az != null && lg.dist != null) {
              prevN = prevN + lg.dist * Math.cos(lg.az * Math.PI / 180);
              prevE = prevE + lg.dist * Math.sin(lg.az * Math.PI / 180);
            } else if (lg.toN != null && lg.toE != null) {
              prevN = lg.toN; prevE = lg.toE;
            }
          }
          toN = n($("trL" + i + "N") && $("trL" + i + "N").value);
          toE = n($("trL" + i + "E") && $("trL" + i + "E").value);
          if (toN != null && toE != null) {
            dN = toN - prevN; dE = toE - prevE;
            dist = Math.sqrt(dN * dN + dE * dE);
            if (dist > 0 && $("trL" + i + "Dist")) $("trL" + i + "Dist").value = fmt(dist, 4);
            if (dist > 0 && $("trL" + i + "Az")) {
              az = ((Math.atan2(dE, dN) * 180 / Math.PI) + 360) % 360;
              $("trL" + i + "Az").value = fmt(az, 6);
            }
          }
        }
      }
      run();
    }
    function bindAll() {
      toggleClose();
      ["trStartPick", "trClosePick"].forEach(function (id) {
        if ($(id)) $(id).addEventListener("change", function () {
          fillFromPick(id.replace("Pick", ""), id === "trStartPick" ? "trStartName" : null);
          run();
        });
      });
      ["trStartN","trStartE","trStartName","trCloseN","trCloseE","trUnits","trRatio","trLoop","trLink"].forEach(function (id) {
        if (!$(id)) return;
        $(id).addEventListener("input", run);
        $(id).addEventListener("change", run);
      });
      var wrap = $("trLegs");
      if (wrap) {
        wrap.addEventListener("input", afterLegChange);
        wrap.addEventListener("change", afterLegChange);
        wrap.addEventListener("click", function (ev) {
          var btn = ev.target.closest ? ev.target.closest(".tr-del") : null;
          if (!btn) return;
          if (legCount <= 2) return;
          var idx = Number(btn.getAttribute("data-leg"));
          var saved = readLegs();
          saved.splice(idx, 1);
          legCount = saved.length;
          renderLegs();
          saved.forEach(function (lg, i) {
            if ($("trL" + i + "Az") && lg.az != null) $("trL" + i + "Az").value = String(lg.az);
            if ($("trL" + i + "Dist") && lg.dist != null) $("trL" + i + "Dist").value = String(lg.dist);
            if ($("trL" + i + "N") && lg.toN != null) $("trL" + i + "N").value = String(lg.toN);
            if ($("trL" + i + "E") && lg.toE != null) $("trL" + i + "E").value = String(lg.toE);
            if ($("trL" + i + "Name") && lg.name) $("trL" + i + "Name").value = lg.name;
          });
          bindAll.rebound = true;
          run();
        });
      }
    }
    if ($("trAddLeg")) $("trAddLeg").onclick = function () {
      var saved = readLegs();
      legCount += 1;
      renderLegs();
      saved.forEach(function (lg, i) {
        if ($("trL" + i + "Az") && lg.az != null) $("trL" + i + "Az").value = String(lg.az);
        if ($("trL" + i + "Dist") && lg.dist != null) $("trL" + i + "Dist").value = String(lg.dist);
        if ($("trL" + i + "N") && lg.toN != null) $("trL" + i + "N").value = String(lg.toN);
        if ($("trL" + i + "E") && lg.toE != null) $("trL" + i + "E").value = String(lg.toE);
        if ($("trL" + i + "Name") && lg.name) $("trL" + i + "Name").value = lg.name;
      });
      run();
    };
    if ($("trSample")) $("trSample").onclick = function () {
      if ($("trLoop")) $("trLoop").checked = true;
      if ($("trLink")) $("trLink").checked = false;
      if ($("trStartPick")) $("trStartPick").value = "";
      if ($("trStartN")) $("trStartN").value = "1000";
      if ($("trStartE")) $("trStartE").value = "1000";
      if ($("trStartName")) $("trStartName").value = "SAMPLE-A";
      if ($("trRatio")) $("trRatio").value = "10000";
      var sample = [
        { az: "90", dist: "1000", name: "SAMPLE-B" },
        { az: "0", dist: "1000", name: "SAMPLE-C" },
        { az: "270", dist: "1000", name: "SAMPLE-D" },
        { az: "180", dist: "1002", name: "SAMPLE-A'" }
      ];
      legCount = 4;
      renderLegs();
      sample.forEach(function (lg, i) {
        if ($("trL" + i + "Az")) $("trL" + i + "Az").value = lg.az;
        if ($("trL" + i + "Dist")) $("trL" + i + "Dist").value = lg.dist;
        if ($("trL" + i + "Name")) $("trL" + i + "Name").value = lg.name;
      });
      run();
      var test = Cogo().traverseSelfTest();
      var box = $("trResult");
      if (box) {
        box.innerHTML += '<p class="hint" id="trSelfTest">' + (test.ok
          ? "SAMPLE self-test passed: misclosure δN = −2, δE = 0, linear 2, ratio 1:2001, Bowditch corrections and close check against an independent computation."
          : "SAMPLE self-test failed.") + "</p>";
      }
    };
    if ($("trCopy")) $("trCopy").onclick = function () {
      if (!last) { toast("Nothing to copy yet"); return; }
      var u = unitLabel(currentToolUnit("trUnits"));
      var lines = [
        "Traverse closure (" + (last.loop ? "closed loop" : "link") + ")",
        "Misclosure δN: " + fmt(last.misN, 4) + " " + u,
        "Misclosure δE: " + fmt(last.misE, 4) + " " + u,
        "Linear misclosure: " + fmt(last.linear, 4) + " " + u,
        "Bearing of misclosure: " + (last.misBearing || "—"),
        "Total length: " + fmt(last.total, 4) + " " + u,
        "Precision ratio: " + formatRatio(last.ratio)
      ];
      if (last.requiredRatio) lines.push("Required: " + formatRatio(last.requiredRatio) + " — " + (last.pass ? "pass" : "fail"));
      if (last.area != null) lines.push("Adjusted area: " + fmt(last.area, 2) + " sq " + u);
      last.stations.forEach(function (s, i) {
        var leg = i === 0 ? null : last.legs[i - 1];
        lines.push((s.name || ("STA " + i)) + ": unadj " + fmt(s.unN, 4) + " / " + fmt(s.unE, 4) + "  adj " + fmt(s.adjN, 4) + " / " + fmt(s.adjE, 4) + (leg ? ("  " + leg.adjBearing + "  " + fmt(leg.adjDist, 4)) : ""));
      });
      copyText(lines.join("\n"));
    };
    if ($("trSave")) $("trSave").onclick = function () {
      if (!last) { toast("Compute a closure first"); return; }
      if (!api || !api.addCalculatedPoint) { toast("Open a job first to save a point"); return; }
      var saved = 0, skipped = [], errors = [], i, name, pt, out, u;
      u = unitLabel(currentToolUnit("trUnits"));
      for (i = 0; i < last.stations.length; i++) {
        name = ($("trSave" + i) && $("trSave" + i).value.trim()) || "";
        if (!name) continue;
        pt = {
          name: name,
          n: fmt(last.stations[i].adjN, 4),
          e: fmt(last.stations[i].adjE, 4),
          z: "",
          desc: "Compass (Bowditch) adjusted traverse point (" + (last.loop ? "closed loop" : "link") + ", ratio " + formatRatio(last.ratio) + ", " + u + ")",
          code: (api.codeAllowed && api.codeAllowed("TRAV ADJ")) ? "TRAV ADJ" : "",
          calculated: true,
          source: "traverse-closure",
          importedFrom: "Traverse Closure calculator"
        };
        out = api.addCalculatedPoint(pt);
        if (out && out.error) errors.push(name + ": " + out.error);
        else saved += 1;
      }
      if (!saved && !errors.length) toast("Enter at least one point name to save");
      else if (errors.length && saved) toast("Saved " + saved + ". " + errors.join(" "));
      else if (errors.length) toast(errors.join(" "));
      else toast("Saved " + saved + " calculated point" + (saved === 1 ? "" : "s"));
    };
    renderLegs();
    bindAll();
    toggleClose();
  }

  function curveHtml() {
    return '<p class="hint">Horizontal circular curve. Enter any two elements to solve the rest. Radius and degree of curve are the same element (arc or chord definition, 100-unit). If you also enter a PC, PI, or PT (picked or typed N/E), a back-tangent bearing, and left or right, the tool reports PC, PT, PI, and radius-point coordinates. Nothing is invented.</p>' +
      angleHint() +
      '<div class="card">' +
      fld("cuUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      '<fieldset class="bi-pt"><legend>Degree of curve definition</legend>' +
      '<label class="chk"><input type="radio" name="cuDef" id="cuDefArc" value="arc" checked> 100-unit arc (D = 18,000 / (π R))</label>' +
      '<label class="chk"><input type="radio" name="cuDef" id="cuDefChord" value="chord"> 100-unit chord (R = 50 / sin(D/2))</label>' +
      "</fieldset>" +
      "<h3>Curve elements — any two</h3>" +
      '<div class="grid g2">' +
      fld("cuR", "Radius R", { dec: true, len: 4 }) +
      fld("cuDeg", "Degree of curve D", { ph: "degrees or DMS" }) +
      fld("cuD", "Delta Δ", { ph: "e.g. 90 or 12d30'00\"" }) +
      fld("cuL", "Arc length L", { dec: true, len: 4 }) +
      fld("cuT", "Tangent T", { dec: true, len: 4 }) +
      fld("cuC", "Long chord C / LC", { dec: true, len: 4 }) +
      fld("cuE", "External E", { dec: true, len: 4 }) +
      fld("cuM", "Middle ordinate M", { dec: true, len: 4 }) +
      "</div>" +
      "<h3>Layout (optional)</h3>" +
      '<p class="hint">Back-tangent bearing is the direction of the incoming tangent toward the PI. Curve direction is left or right from that tangent.</p>' +
      '<div class="grid g2">' +
      fld("cuBackAz", "Back-tangent azimuth or bearing", { ph: "e.g. 0 or N 0d00'00\" E" }) +
      fld("cuDir", "Curve direction", { type: "select", options: '<option value="">Select</option><option value="right">Right</option><option value="left">Left</option>' }) +
      "</div>" +
      pointPicker("cuPc", "PC (optional)") +
      pointPicker("cuPi", "PI (optional)") +
      pointPicker("cuPt", "PT (optional)") +
      '<div class="grid g2">' +
      fld("cuPcSta", "PC station", { ph: "e.g. 10+00" }) +
      fld("cuPiSta", "PI station", { ph: "e.g. 12+00" }) +
      fld("cuPtSta", "PT station", { ph: "e.g. 14+00" }) +
      fld("cuInt", "Staking interval (optional)", { dec: true, len: 4, ph: "e.g. 50" }) +
      fld("cuAtSta", "Station to compute (optional)", { ph: "e.g. 11+50" }) +
      fld("cuOff", "Offset at that station (optional, + right)", { dec: true, len: 4 }) +
      "</div>" +
      '<p class="hint"><button type="button" class="btn btn-sm" id="cuSample">Load SAMPLE R=1000, Δ=90° curve</button> Uses SAMPLE numbers only, not field measurements.</p>' +
      resultBox('<p class="hint">Enter any two curve elements.</p>', "cuResult") +
      '<div id="cuSaveBlock" hidden>' +
      "<h3>Save calculated points</h3>" +
      '<p class="hint">PC, PT, PI, and the radius point can be saved as calculated points. Existing imported, control, or logged points are never overwritten.</p>' +
      '<div class="grid g2">' +
      fld("cuNamePc", "PC name", { value: "PC", ph: "Leave blank to skip" }) +
      fld("cuNamePt", "PT name", { value: "PT", ph: "Leave blank to skip" }) +
      fld("cuNamePi", "PI name", { value: "PI", ph: "Leave blank to skip" }) +
      fld("cuNameRp", "Radius point name", { value: "RP", ph: "Leave blank to skip" }) +
      "</div>" +
      '<div class="actions">' +
      '<button type="button" class="btn btn-primary" id="cuSave">Save as calculated points</button>' +
      '<button type="button" class="btn" id="cuCopy">Copy</button>' +
      "</div></div></div>";
  }
  function readOptPoint(prefix) {
    var N = n($(prefix + "N") && $(prefix + "N").value), E = n($(prefix + "E") && $(prefix + "E").value);
    if (N == null || E == null) return null;
    var pick = $(prefix + "Pick");
    return { n: N, e: E, name: pick && pick.value ? pick.value : "" };
  }
  function hcurveDiagram(res) {
    if (!res || !res.ok || !res.pc || !res.pt || !res.pi || !res.rp) return "";
    var pts = [res.pc, res.pt, res.pi, res.rp];
    var minN = pts[0].n, maxN = pts[0].n, minE = pts[0].e, maxE = pts[0].e;
    pts.forEach(function (q) {
      if (q.n < minN) minN = q.n; if (q.n > maxN) maxN = q.n;
      if (q.e < minE) minE = q.e; if (q.e > maxE) maxE = q.e;
    });
    var span = Math.max(maxN - minN, maxE - minE, 1);
    var pad = span * 0.28;
    minN -= pad; maxN += pad; minE -= pad; maxE += pad;
    var W = 300, H = 300;
    function x(e) { return ((e - minE) / (maxE - minE)) * W; }
    function y(nn) { return H - ((nn - minN) / (maxN - minN)) * H; }
    function dot(p, label) {
      return '<circle cx="' + x(p.e).toFixed(1) + '" cy="' + y(p.n).toFixed(1) + '" r="3.5" fill="#1a1a1a"></circle>' +
        '<text x="' + (x(p.e) + 5).toFixed(1) + '" y="' + (y(p.n) - 5).toFixed(1) + '" font-size="10" font-family="sans-serif">' + esc(label) + "</text>";
    }
    function ln(a, b, dash) {
      return '<line x1="' + x(a.e).toFixed(1) + '" y1="' + y(a.n).toFixed(1) + '" x2="' + x(b.e).toFixed(1) + '" y2="' + y(b.n).toFixed(1) +
        '" stroke="#1d3b70" stroke-width="1.4"' + (dash ? ' stroke-dasharray="5 4"' : "") + "></line>";
    }
    /* approximate the arc with a polyline from deflection steps */
    var i, p, d, ptsArc = "", steps = 16;
    if (global.FNCogo && res.pcSta != null) {
      for (i = 0; i <= steps; i++) {
        d = global.FNCogo.pointAtStation(res, res.pcSta + res.L * (i / steps), 0);
        if (d && d.ok) ptsArc += (i ? " L " : "M ") + x(d.e).toFixed(1) + " " + y(d.n).toFixed(1);
      }
    }
    return '<svg class="bi-fig" viewBox="0 0 ' + W + " " + H + '" width="300" height="300" aria-hidden="true">' +
      ln(res.pc, res.pi) + ln(res.pi, res.pt) + ln(res.pc, res.rp, true) + ln(res.pt, res.rp, true) +
      (ptsArc ? '<path d="' + ptsArc + '" fill="none" stroke="#1a1a1a" stroke-width="1.8"></path>' : ln(res.pc, res.pt)) +
      dot(res.pc, "PC") + dot(res.pt, "PT") + dot(res.pi, "PI") + dot(res.rp, "RP") +
      "</svg>";
  }
  function bindCurve() {
    var last = null;
    var Cogo = function () { return global.FNCogo; };
    function fillFromPick(prefix) {
      var sel = $(prefix + "Pick");
      if (!sel || !sel.value || !api || !api.listPoints) return;
      var found = (api.listPoints() || []).filter(function (p) { return p.name === sel.value; })[0];
      if (!found) return;
      if ($(prefix + "N")) $(prefix + "N").value = fmt(found.n, 4);
      if ($(prefix + "E")) $(prefix + "E").value = fmt(found.e, 4);
    }
    function run() {
      var box = $("cuResult"), save = $("cuSaveBlock");
      if (!box || !Cogo()) return;
      var delta = (global.FNCrs && FNCrs.parseAngle) ? FNCrs.parseAngle($("cuD") && $("cuD").value) : n($("cuD") && $("cuD").value);
      var Deg = (global.FNCrs && FNCrs.parseAngle) ? FNCrs.parseAngle($("cuDeg") && $("cuDeg").value) : n($("cuDeg") && $("cuDeg").value);
      var res = Cogo().computeHorizontalCurve({
        R: readLength("cuR", "cuUnits"),
        D: Deg,
        delta: delta,
        L: readLength("cuL", "cuUnits"),
        T: readLength("cuT", "cuUnits"),
        C: readLength("cuC", "cuUnits"),
        E: readLength("cuE", "cuUnits"),
        M: readLength("cuM", "cuUnits"),
        degreeDef: ($("cuDefChord") && $("cuDefChord").checked) ? "chord" : "arc",
        backAz: parseAzimuth($("cuBackAz") && $("cuBackAz").value),
        direction: $("cuDir") && $("cuDir").value,
        pc: readOptPoint("cuPc"),
        pi: readOptPoint("cuPi"),
        pt: readOptPoint("cuPt"),
        pcSta: Cogo().parseStation($("cuPcSta") && $("cuPcSta").value),
        piSta: Cogo().parseStation($("cuPiSta") && $("cuPiSta").value),
        ptSta: Cogo().parseStation($("cuPtSta") && $("cuPtSta").value),
        interval: readLength("cuInt", "cuUnits"),
        atSta: Cogo().parseStation($("cuAtSta") && $("cuAtSta").value),
        offset: readLength("cuOff", "cuUnits")
      });
      last = res && res.ok ? res : null;
      if (!res.ok) {
        box.innerHTML = '<p class="hint">' + esc(res.error) + "</p>";
        if (save) save.hidden = true;
        return;
      }
      var u = unitLabel(currentToolUnit("cuUnits"));
      var html = "<div class=\"row\"><span>Radius R</span><span>" + fmt(res.R, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Degree of curve D (" + esc(res.degreeDef) + ")</span><span>" + fmt(res.D, 6) + "° · " + esc(Cogo().angToDms(res.D)) + "</span></div>" +
        "<div class=\"row\"><span>Delta Δ</span><span>" + fmt(res.delta, 6) + "° · " + esc(Cogo().angToDms(res.delta)) + "</span></div>" +
        "<div class=\"row\"><span>Arc length L</span><span>" + fmt(res.L, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Tangent T</span><span>" + fmt(res.T, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Long chord C / LC</span><span>" + fmt(res.C, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>External E</span><span>" + fmt(res.E, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>Middle ordinate M</span><span>" + fmt(res.M, 4) + " " + esc(u) + "</span></div>";
      if (res.chordBearing) html += "<div class=\"row\"><span>Chord bearing PC→PT</span><span>" + esc(res.chordBearing) + "  (" + fmt(res.chordAz, 6) + "°)</span></div>";
      if (res.aheadBearing) html += "<div class=\"row\"><span>Forward-tangent bearing</span><span>" + esc(res.aheadBearing) + "</span></div>";
      if (res.radialPcBearing) html += "<div class=\"row\"><span>Radial bearing PC→RP</span><span>" + esc(res.radialPcBearing) + "</span></div>";
      if (res.pcSta != null) {
        html += "<div class=\"row\"><span>PC station</span><span>" + esc(Cogo().formatStation(res.pcSta)) + "</span></div>" +
          "<div class=\"row\"><span>PI station</span><span>" + esc(Cogo().formatStation(res.piSta)) + "</span></div>" +
          "<div class=\"row\"><span>PT station</span><span>" + esc(Cogo().formatStation(res.ptSta)) + "</span></div>";
      }
      if (res.pc) {
        html += "<div class=\"row\"><span>PC N / E</span><span>" + fmt(res.pc.n, 4) + "  /  " + fmt(res.pc.e, 4) + "</span></div>" +
          "<div class=\"row\"><span>PI N / E</span><span>" + fmt(res.pi.n, 4) + "  /  " + fmt(res.pi.e, 4) + "</span></div>" +
          "<div class=\"row\"><span>PT N / E</span><span>" + fmt(res.pt.n, 4) + "  /  " + fmt(res.pt.e, 4) + "</span></div>" +
          "<div class=\"row\"><span>Radius point N / E</span><span>" + fmt(res.rp.n, 4) + "  /  " + fmt(res.rp.e, 4) + "</span></div>";
      }
      if (res.atPoint) {
        if (res.atPoint.ok) {
          html += "<div class=\"row\"><span>Point at " + esc(Cogo().formatStation(res.atPoint.sta)) +
            (res.atPoint.offset ? (", offset " + fmt(res.atPoint.offset, 4)) : "") + "</span><span>" +
            fmt(res.atPoint.n, 4) + "  /  " + fmt(res.atPoint.e, 4) + "</span></div>" +
            "<div class=\"row\"><span>Deflection from PC tangent</span><span>" + esc(Cogo().angToDms(res.atPoint.deflection)) + "</span></div>";
        } else html += '<p class="hint">' + esc(res.atPoint.error) + "</p>";
      }
      if (res.table && res.table.length) {
        html += '<div class="tool-table-wrap"><table class="tool-table"><thead><tr><th>Station</th><th>Deflection</th><th>Chord from PC</th><th>N</th><th>E</th></tr></thead><tbody>';
        res.table.forEach(function (row) {
          html += "<tr><td>" + esc(Cogo().formatStation(row.sta)) + "</td><td>" + esc(Cogo().angToDms(row.deflection)) + "</td><td>" + fmt(row.chordFromPc, 4) + "</td><td>" + fmt(row.n, 4) + "</td><td>" + fmt(row.e, 4) + "</td></tr>";
        });
        html += "</tbody></table></div>";
      }
      html += hcurveDiagram(res);
      box.innerHTML = html;
      if (save) save.hidden = !res.pc;
    }
    ["cuPcPick","cuPiPick","cuPtPick"].forEach(function (id) {
      if ($(id)) $(id).addEventListener("change", function () { fillFromPick(id.replace("Pick", "")); run(); });
    });
    ["cuUnits","cuDefArc","cuDefChord","cuR","cuDeg","cuD","cuL","cuT","cuC","cuE","cuM","cuBackAz","cuDir","cuPcN","cuPcE","cuPiN","cuPiE","cuPtN","cuPtE","cuPcSta","cuPiSta","cuPtSta","cuInt","cuAtSta","cuOff"].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener("input", run);
      $(id).addEventListener("change", run);
    });
    if ($("cuSample")) $("cuSample").onclick = function () {
      if ($("cuR")) $("cuR").value = "1000";
      if ($("cuD")) $("cuD").value = "90";
      if ($("cuDeg")) $("cuDeg").value = "";
      if ($("cuL")) $("cuL").value = "";
      if ($("cuT")) $("cuT").value = "";
      if ($("cuC")) $("cuC").value = "";
      if ($("cuE")) $("cuE").value = "";
      if ($("cuM")) $("cuM").value = "";
      if ($("cuDefArc")) $("cuDefArc").checked = true;
      if ($("cuBackAz")) $("cuBackAz").value = "0";
      if ($("cuDir")) $("cuDir").value = "right";
      if ($("cuPcPick")) $("cuPcPick").value = "";
      if ($("cuPcN")) $("cuPcN").value = "5000";
      if ($("cuPcE")) $("cuPcE").value = "5000";
      if ($("cuPiN")) $("cuPiN").value = "";
      if ($("cuPiE")) $("cuPiE").value = "";
      if ($("cuPtN")) $("cuPtN").value = "";
      if ($("cuPtE")) $("cuPtE").value = "";
      if ($("cuPcSta")) $("cuPcSta").value = "10+00";
      if ($("cuInt")) $("cuInt").value = "100";
      run();
      var test = Cogo().hcurveSelfTest();
      var box = $("cuResult");
      if (box) {
        box.innerHTML += '<p class="hint" id="cuSelfTest">' + (test.ok
          ? "SAMPLE self-test passed: R=1000, Δ=90° gives T=1000, L=πR/2, C=1414.2136, and PC 5000/5000 north to the right places PI at 6000/5000, RP at 5000/6000, PT at 6000/6000, checked independently."
          : "SAMPLE self-test failed.") + "</p>";
      }
    };
    if ($("cuCopy")) $("cuCopy").onclick = function () {
      if (!last) { toast("Nothing to copy yet"); return; }
      var u = unitLabel(currentToolUnit("cuUnits"));
      var lines = [
        "Horizontal curve",
        "R: " + fmt(last.R, 4) + " " + u,
        "D (" + last.degreeDef + "): " + fmt(last.D, 6) + "°",
        "Delta: " + Cogo().angToDms(last.delta) + " (" + fmt(last.delta, 6) + "°)",
        "L: " + fmt(last.L, 4),
        "T: " + fmt(last.T, 4),
        "Long chord: " + fmt(last.C, 4),
        "E: " + fmt(last.E, 4),
        "M: " + fmt(last.M, 4)
      ];
      if (last.chordBearing) lines.push("Chord bearing: " + last.chordBearing);
      if (last.pcSta != null) lines.push("PC " + Cogo().formatStation(last.pcSta) + "  PI " + Cogo().formatStation(last.piSta) + "  PT " + Cogo().formatStation(last.ptSta));
      if (last.pc) {
        lines.push("PC N/E: " + fmt(last.pc.n, 4) + " / " + fmt(last.pc.e, 4));
        lines.push("PI N/E: " + fmt(last.pi.n, 4) + " / " + fmt(last.pi.e, 4));
        lines.push("PT N/E: " + fmt(last.pt.n, 4) + " / " + fmt(last.pt.e, 4));
        lines.push("RP N/E: " + fmt(last.rp.n, 4) + " / " + fmt(last.rp.e, 4));
      }
      copyText(lines.join("\n"));
    };
    if ($("cuSave")) $("cuSave").onclick = function () {
      if (!last || !last.pc) { toast("Enter layout points first"); return; }
      if (!api || !api.addCalculatedPoint) { toast("Open a job first to save a point"); return; }
      var items = [
        { key: "cuNamePc", p: last.pc, kind: "PC" },
        { key: "cuNamePt", p: last.pt, kind: "PT" },
        { key: "cuNamePi", p: last.pi, kind: "PI" },
        { key: "cuNameRp", p: last.rp, kind: "RP" }
      ];
      var saved = 0, errors = [], u = unitLabel(currentToolUnit("cuUnits"));
      items.forEach(function (it) {
        var name = ($(it.key) && $(it.key).value.trim()) || "";
        if (!name || !it.p) return;
        var out = api.addCalculatedPoint({
          name: name,
          n: fmt(it.p.n, 4),
          e: fmt(it.p.e, 4),
          z: "",
          desc: "Calculated " + it.kind + " of a horizontal curve (R " + fmt(last.R, 4) + " " + u + ", Δ " + Cogo().angToDms(last.delta) + ")",
          code: (api.codeAllowed && api.codeAllowed("HCURVE CALC")) ? "HCURVE CALC" : "",
          calculated: true,
          source: "horizontal-curve",
          importedFrom: "Horizontal Curve calculator"
        });
        if (out && out.error) errors.push(name + ": " + out.error);
        else saved += 1;
      });
      if (!saved && !errors.length) toast("Enter at least one point name to save");
      else if (errors.length && saved) toast("Saved " + saved + ". " + errors.join(" "));
      else if (errors.length) toast(errors.join(" "));
      else toast("Saved " + saved + " calculated point" + (saved === 1 ? "" : "s"));
    };
  }

  function vcurveHtml() {
    return '<p class="hint">Symmetrical parabolic vertical curve. Enter g1 and g2 in percent, the curve length L (or a K value, where L = K × |A|), and the PVI station and elevation. Stations accept 12+34.56 or a raw number (100-unit stationing). Unsymmetrical (unequal tangent) curves are not included yet.</p>' +
      '<div class="card">' +
      fld("vcUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      '<div class="grid g2">' +
      fld("vcG1", "Grade g1 (%)", { ph: "e.g. 2 or 2%" }) +
      fld("vcG2", "Grade g2 (%)", { ph: "e.g. -2 or -2%" }) +
      fld("vcL", "Curve length L", { dec: true, len: 4 }) +
      fld("vcK", "K value (optional, L = K × |A|)", { dec: true }) +
      fld("vcPviSta", "PVI station", { ph: "e.g. 20+00" }) +
      fld("vcPviElev", "PVI elevation", { dec: true, len: 4 }) +
      fld("vcInt", "Table interval (optional)", { dec: true, len: 4, ph: "e.g. 50" }) +
      fld("vcAt", "Stations to compute (optional)", { ph: "e.g. 18+50, 20+00", span: true }) +
      "</div>" +
      '<p class="hint"><button type="button" class="btn btn-sm" id="vcSample">Load SAMPLE crest curve</button> Uses SAMPLE numbers only: g1=+2%, g2=−2%, L=400, PVI 20+00 at elev 100. Not field measurements.</p>' +
      resultBox('<p class="hint">Enter grades, length (or K), and the PVI.</p>', "vcResult") +
      '<div class="actions" id="vcActions" hidden><button type="button" class="btn" id="vcCopy">Copy</button></div>' +
      "</div>";
  }
  function vcurveDiagram(res) {
    if (!res || !res.ok) return "";
    var W = 320, H = 160, pad = 18;
    var stas = [res.bvcSta, res.pviSta, res.evcSta];
    var elevs = [res.bvcElev, res.pviElev, res.evcElev];
    if (res.turn) { stas.push(res.turn.sta); elevs.push(res.turn.elev); }
    var i, s, y, minS = Math.min.apply(null, stas), maxS = Math.max.apply(null, stas);
    var minY = Math.min.apply(null, elevs), maxY = Math.max.apply(null, elevs);
    var mid = 0.5 * (minY + maxY) || 0;
    if (maxY - minY < 1) { minY = mid - 1; maxY = mid + 1; }
    var ds = (maxS - minS) || 1, dy = (maxY - minY) || 1;
    function x(sta) { return pad + ((sta - minS) / ds) * (W - 2 * pad); }
    function yy(elev) { return H - pad - ((elev - minY) / dy) * (H - 2 * pad); }
    var d = "", steps = 24;
    for (i = 0; i <= steps; i++) {
      s = res.bvcSta + res.L * (i / steps);
      y = res.elevAtSta(s);
      d += (i ? " L " : "M ") + x(s).toFixed(1) + " " + yy(y).toFixed(1);
    }
    function dot(sta, elev, label) {
      return '<circle cx="' + x(sta).toFixed(1) + '" cy="' + yy(elev).toFixed(1) + '" r="3" fill="#1a1a1a"></circle>' +
        '<text x="' + (x(sta) + 4).toFixed(1) + '" y="' + (yy(elev) - 6).toFixed(1) + '" font-size="10" font-family="sans-serif">' + esc(label) + "</text>";
    }
    var grade = '<line x1="' + x(res.bvcSta).toFixed(1) + '" y1="' + yy(res.bvcElev).toFixed(1) + '" x2="' + x(res.pviSta).toFixed(1) + '" y2="' + yy(res.pviElev).toFixed(1) + '" stroke="#888" stroke-width="1" stroke-dasharray="4 3"></line>' +
      '<line x1="' + x(res.pviSta).toFixed(1) + '" y1="' + yy(res.pviElev).toFixed(1) + '" x2="' + x(res.evcSta).toFixed(1) + '" y2="' + yy(res.evcElev).toFixed(1) + '" stroke="#888" stroke-width="1" stroke-dasharray="4 3"></line>';
    var tdot = res.turn ? dot(res.turn.sta, res.turn.elev, res.turn.kind === "high" ? "High" : "Low") : "";
    return '<svg class="bi-fig" viewBox="0 0 ' + W + " " + H + '" width="320" height="160" aria-hidden="true">' +
      grade + '<path d="' + d + '" fill="none" stroke="#1d3b70" stroke-width="1.8"></path>' +
      dot(res.bvcSta, res.bvcElev, "BVC") + dot(res.pviSta, res.pviElev, "PVI") + dot(res.evcSta, res.evcElev, "EVC") + tdot +
      "</svg><p class=\"hint\">Dashed: tangent grades through the PVI. Solid: the parabolic curve.</p>";
  }
  function bindVcurve() {
    var last = null;
    var Cogo = function () { return global.FNCogo; };
    function parseAtStas(text) {
      return String(text || "").split(/[,\s]+/).map(function (p) { return Cogo().parseStation(p); }).filter(function (v) { return v != null; });
    }
    function run() {
      var box = $("vcResult"), acts = $("vcActions");
      if (!box || !Cogo()) return;
      var res = Cogo().computeVerticalCurve({
        g1: Cogo().parseGradePct($("vcG1") && $("vcG1").value),
        g2: Cogo().parseGradePct($("vcG2") && $("vcG2").value),
        L: readLength("vcL", "vcUnits"),
        K: n($("vcK") && $("vcK").value),
        pviSta: Cogo().parseStation($("vcPviSta") && $("vcPviSta").value),
        pviElev: n($("vcPviElev") && $("vcPviElev").value),
        interval: readLength("vcInt", "vcUnits"),
        atStas: parseAtStas($("vcAt") && $("vcAt").value)
      });
      last = res && res.ok ? res : null;
      if (!res.ok) {
        box.innerHTML = '<p class="hint">' + esc(res.error) + "</p>";
        if (acts) acts.hidden = true;
        return;
      }
      var u = unitLabel(currentToolUnit("vcUnits"));
      var html = "<div class=\"row\"><span>Algebraic difference A (g2 − g1)</span><span>" + fmt(res.A, 4) + " %</span></div>" +
        "<div class=\"row\"><span>K (L / |A|)</span><span>" + (isFinite(res.K) ? fmt(res.K, 4) : "— (A is zero)") + "</span></div>" +
        "<div class=\"row\"><span>Curve length L</span><span>" + fmt(res.L, 4) + " " + esc(u) + "</span></div>" +
        "<div class=\"row\"><span>BVC station / elev</span><span>" + esc(Cogo().formatStation(res.bvcSta)) + "  /  " + fmt(res.bvcElev, 3) + "</span></div>" +
        "<div class=\"row\"><span>PVI station / elev</span><span>" + esc(Cogo().formatStation(res.pviSta)) + "  /  " + fmt(res.pviElev, 3) + "</span></div>" +
        "<div class=\"row\"><span>EVC station / elev</span><span>" + esc(Cogo().formatStation(res.evcSta)) + "  /  " + fmt(res.evcElev, 3) + "</span></div>";
      if (res.turn) html += "<div class=\"row\"><span>" + (res.turn.kind === "high" ? "High point" : "Low point") + " station / elev</span><span>" +
        esc(Cogo().formatStation(res.turn.sta)) + "  /  " + fmt(res.turn.elev, 3) + "</span></div>";
      else html += '<p class="hint">There is no high or low point on this curve (the grade does not change sign between BVC and EVC).</p>';
      if (res.at && res.at.length) {
        res.at.forEach(function (a) {
          if (a.ok) html += "<div class=\"row\"><span>Elev at " + esc(Cogo().formatStation(a.sta)) + "</span><span>" + fmt(a.elev, 3) + "</span></div>";
          else html += '<p class="hint">' + esc(a.error) + "</p>";
        });
      }
      if (res.table && res.table.length) {
        html += '<div class="tool-table-wrap"><table class="tool-table"><thead><tr><th>Station</th><th>x from BVC</th><th>Elevation</th></tr></thead><tbody>';
        res.table.forEach(function (row) {
          html += "<tr><td>" + esc(Cogo().formatStation(row.sta)) + "</td><td>" + fmt(row.x, 3) + "</td><td>" + fmt(row.elev, 3) + "</td></tr>";
        });
        html += "</tbody></table></div>";
      }
      html += vcurveDiagram(res);
      box.innerHTML = html;
      if (acts) acts.hidden = false;
    }
    ["vcUnits","vcG1","vcG2","vcL","vcK","vcPviSta","vcPviElev","vcInt","vcAt"].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener("input", run);
      $(id).addEventListener("change", run);
    });
    if ($("vcSample")) $("vcSample").onclick = function () {
      if ($("vcG1")) $("vcG1").value = "2";
      if ($("vcG2")) $("vcG2").value = "-2";
      if ($("vcL")) $("vcL").value = "400";
      if ($("vcK")) $("vcK").value = "";
      if ($("vcPviSta")) $("vcPviSta").value = "20+00";
      if ($("vcPviElev")) $("vcPviElev").value = "100";
      if ($("vcInt")) $("vcInt").value = "50";
      if ($("vcAt")) $("vcAt").value = "20+00, 18+00, 22+00";
      run();
      var test = Cogo().vcurveSelfTest();
      var box = $("vcResult");
      if (box) {
        box.innerHTML += '<p class="hint" id="vcSelfTest">' + (test.ok
          ? "SAMPLE self-test passed: A = −4%, K = 100, BVC 18+00 elev 96, EVC 22+00 elev 96, high point at 20+00 elev 98, checked independently."
          : "SAMPLE self-test failed.") + "</p>";
      }
    };
    if ($("vcCopy")) $("vcCopy").onclick = function () {
      if (!last) { toast("Nothing to copy yet"); return; }
      var lines = [
        "Vertical curve (symmetrical parabolic)",
        "g1: " + fmt(last.g1, 4) + " %",
        "g2: " + fmt(last.g2, 4) + " %",
        "A: " + fmt(last.A, 4) + " %",
        "L: " + fmt(last.L, 4),
        "K: " + (isFinite(last.K) ? fmt(last.K, 4) : "—"),
        "BVC: " + Cogo().formatStation(last.bvcSta) + "  elev " + fmt(last.bvcElev, 3),
        "PVI: " + Cogo().formatStation(last.pviSta) + "  elev " + fmt(last.pviElev, 3),
        "EVC: " + Cogo().formatStation(last.evcSta) + "  elev " + fmt(last.evcElev, 3)
      ];
      if (last.turn) lines.push((last.turn.kind === "high" ? "High" : "Low") + " point: " + Cogo().formatStation(last.turn.sta) + "  elev " + fmt(last.turn.elev, 3));
      (last.at || []).forEach(function (a) {
        if (a.ok) lines.push("Elev at " + Cogo().formatStation(a.sta) + ": " + fmt(a.elev, 3));
      });
      copyText(lines.join("\n"));
    };
  }

  function levelHtml() {
    var calc = api && api.levelCalc ? api.levelCalc() : null;
    var fromDay = calc && calc.misclosure != null
      ? '<p class="hint">Today’s level notes have a misclosure of ' + fmt(calc.misclosure, 3) + ' over ' + calc.setups + ' setups. You can use those figures or type your own. Adjustment is a simple equal split to each turning point (or by sight distance if you enter distances).</p>'
      : '<p class="hint">Enter the loop yourself, or fill level notes for the day first. Adjustment is a simple equal split (or by sight distance if entered). This is not a least-squares adjustment.</p>';
    return fromDay + '<div class="card"><div class="grid g2">' +
      fld("lvMis", "Misclosure (computed − known)", { dec: true, len: true, value: calc && calc.misclosure != null ? String(calc.misclosure) : "" }) +
      fld("lvSetups", "Number of setups (turns)", { dec: true, value: calc && calc.setups ? String(calc.setups) : "" }) +
      fld("lvDist", "Total sight distance (optional)", { dec: true, len: true, value: calc && calc.distN ? String(calc.dist) : "", span: true }) +
      "</div>" + resultBox('<p class="hint">Enter misclosure and setups.</p>') + "</div>";
  }
  function bindLevel() {
    function run() {
      var mis = n($("lvMis").value), k = n($("lvSetups").value), dist = n($("lvDist").value);
      var box = $("toolResult");
      if (mis == null || k == null || k <= 0) { box.innerHTML = '<p class="hint">Enter misclosure and setups.</p>'; return; }
      var per = -mis / k;
      var html = "<div class=\"row\"><span>Correction per setup (equal)</span><span>" + fmt(per, 4) + "</span></div>" +
        "<p class=\"hint\">Sign is opposite the misclosure so that computed + correction → known. Apply one increment after each setup along the loop.</p>";
      if (dist != null && dist > 0) {
        html += "<div class=\"row\"><span>Correction per unit of sight distance</span><span>" + fmt(-mis / dist, 6) + "</span></div>";
      }
      box.innerHTML = html;
    }
    ["lvMis","lvSetups","lvDist"].forEach(function (id) { $(id).addEventListener("input", run); });
    run();
  }

  /* ---------- v51 point selection dialog (shared by Area, Inverse, Bisector, Curves, Traverse) ---------- */
  var pickDlg = null;
  function ensurePickDlg() {
    if (pickDlg && document.body.contains(pickDlg)) return pickDlg;
    pickDlg = document.createElement("div");
    pickDlg.className = "pt-pick-dlg hidden";
    pickDlg.id = "ptPickDlg";
    pickDlg.setAttribute("role", "dialog");
    pickDlg.setAttribute("aria-modal", "true");
    document.body.appendChild(pickDlg);
    return pickDlg;
  }
  function closePickDlg() {
    if (pickDlg) { pickDlg.classList.add("hidden"); pickDlg.innerHTML = ""; }
  }
  function ptLabel(p) {
    return (p.name || "") + (p.desc ? "  " + p.desc : "");
  }
  /* opts: { title, multi, onDone(list), order (existing selection for multi) } */
  function openPointDialog(opts) {
    opts = opts || {};
    var dlg = ensurePickDlg();
    var src = (api && api.listPointSources) ? api.listPointSources() : { activeDay: true, sources: [] };
    var chosen = [];
    var all = [];
    var query = "";
    var needSource = !src.activeDay;
    var sourceKey = "";
    function render() {
      var html = '<div class="pt-pick-card"><div class="pt-pick-head"><strong>' + esc(opts.title || "Pick points") + '</strong>' +
        '<button type="button" class="btn btn-sm" id="ptPickCancel">Cancel</button></div>';
      if (needSource) {
        html += '<label class="fld"><span>Job / day</span><select id="ptPickSource"><option value="">Choose a job and day\u2026</option>' +
          src.sources.map(function (d) {
            var k = d.jobId + "|" + d.dayId;
            return '<option value="' + esc(k) + '"' + (k === sourceKey ? " selected" : "") + ">" + esc(d.job + " \u2014 " + d.day) + "</option>";
          }).join("") + "</select></label>";
        if (!src.sources.length) html += '<p class="hint">No jobs or days on this device yet.</p>';
      }
      html += '<label class="fld"><span>Search</span><input id="ptPickSearch" type="search" placeholder="Point number or description" value="' + esc(query) + '" autocomplete="off"></label>';
      if (opts.multi) {
        html += '<div class="pt-pick-order" id="ptPickOrder">' + (chosen.length
          ? chosen.map(function (p, i) {
            return '<span class="pt-chip">' + (i + 1) + ". " + esc(p.name || "typed") +
              ' <button type="button" data-ord-up="' + i + '" aria-label="Move up">\u2191</button>' +
              '<button type="button" data-ord-dn="' + i + '" aria-label="Move down">\u2193</button>' +
              '<button type="button" data-ord-rm="' + i + '" aria-label="Remove">\u00d7</button></span>';
          }).join("")
          : '<span class="hint">Tap points below to add them in order.</span>') + "</div>";
      }
      var q = query.trim().toLowerCase();
      var list = all.filter(function (p) {
        if (!q) return true;
        return String(p.name || "").toLowerCase().indexOf(q) >= 0 || String(p.desc || "").toLowerCase().indexOf(q) >= 0;
      });
      html += '<div class="pt-pick-list" id="ptPickList">';
      if (!list.length) html += '<p class="hint">' + (needSource && !sourceKey ? "Choose a job and day to see its points." : "No points with northing and easting here.") + "</p>";
      list.forEach(function (p, i) {
        var idx = chosen.indexOf(p);
        html += '<button type="button" class="pt-pick-item' + (idx >= 0 ? " on" : "") + '" data-pick="' + all.indexOf(p) + '">' +
          '<span class="pt-pick-name">' + esc(p.name || "") + "</span>" +
          (p.desc ? '<span class="pt-pick-desc">' + esc(p.desc) + "</span>" : "") +
          '<span class="pt-pick-ne">N ' + esc(fmt(p.n, 3)) + "  E " + esc(fmt(p.e, 3)) + "</span>" +
          (idx >= 0 ? '<span class="pt-pick-ord">' + (idx + 1) + "</span>" : "") + "</button>";
      });
      html += "</div>";
      html += '<div class="pt-pick-foot">' + (opts.multi
        ? '<button type="button" class="btn btn-primary" id="ptPickDone">Use ' + chosen.length + " point" + (chosen.length === 1 ? "" : "s") + "</button>"
        : '<span class="hint">Tap a point to use it.</span>') + "</div></div>";
      dlg.innerHTML = html;
      dlg.classList.remove("hidden");
      $("ptPickCancel").onclick = closePickDlg;
      var se = $("ptPickSearch");
      se.oninput = function () {
        query = se.value;
        var pos = se.selectionStart;
        render();
        var s2 = $("ptPickSearch");
        s2.focus();
        try { s2.setSelectionRange(pos, pos); } catch (e) {}
      };
      if ($("ptPickSource")) $("ptPickSource").onchange = function () {
        sourceKey = this.value;
        var parts = sourceKey.split("|");
        if (parts.length === 2 && api.loadPointsForDay) {
          api.loadPointsForDay(parts[0], parts[1]).then(function (pts) { all = pts || []; render(); });
        } else { all = []; render(); }
      };
      dlg.querySelectorAll("[data-pick]").forEach(function (b) {
        b.onclick = function () {
          var p = all[Number(b.getAttribute("data-pick"))];
          if (!p) return;
          if (!opts.multi) {
            closePickDlg();
            if (opts.onDone) opts.onDone([p]);
            return;
          }
          var idx = chosen.indexOf(p);
          if (idx >= 0) chosen.splice(idx, 1);
          else chosen.push(p);
          render();
        };
      });
      dlg.querySelectorAll("[data-ord-up]").forEach(function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          var i = Number(b.getAttribute("data-ord-up"));
          if (i > 0) { var t = chosen[i - 1]; chosen[i - 1] = chosen[i]; chosen[i] = t; }
          render();
        };
      });
      dlg.querySelectorAll("[data-ord-dn]").forEach(function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          var i = Number(b.getAttribute("data-ord-dn"));
          if (i < chosen.length - 1) { var t = chosen[i + 1]; chosen[i + 1] = chosen[i]; chosen[i] = t; }
          render();
        };
      });
      dlg.querySelectorAll("[data-ord-rm]").forEach(function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          chosen.splice(Number(b.getAttribute("data-ord-rm")), 1);
          render();
        };
      });
      if ($("ptPickDone")) $("ptPickDone").onclick = function () {
        var out = chosen.slice();
        closePickDlg();
        if (opts.onDone) opts.onDone(out);
      };
    }
    if (!needSource) {
      all = (api && api.listPoints) ? (api.listPoints() || []) : [];
    }
    render();
  }
  function pickButton(id, label) {
    return '<button type="button" class="btn btn-sm pt-pick-btn" id="' + id + '">' + esc(label || "Pick points") + "</button>";
  }

  /* ---------- Area ---------- */
  var areaVerts = [];
  function areaHtml() {
    return '<p class="hint">Pick points from the day, or add a vertex by typing northing and easting. The figure is closed back to the first vertex automatically. Area uses the shoelace formula.</p><div class="card">' +
      fld("arUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      '<div class="actions" style="margin:6px 0"><button type="button" class="btn btn-primary" id="arPick">Pick points</button></div>' +
      '<div id="arList" class="ar-list"></div>' +
      '<details class="ar-manual"><summary>Add a vertex by typing N / E</summary><div class="grid g2" style="margin-top:6px">' +
      fld("arManName", "Label (optional)", { ph: "e.g. corner" }) +
      fld("arManN", "Northing", { dec: true, len: 4 }) +
      fld("arManE", "Easting", { dec: true, len: 4 }) +
      '</div><div class="actions"><button type="button" class="btn" id="arManAdd">Add vertex</button></div></details>' +
      '<details class="ar-manual"><summary>Or paste a coordinate list</summary>' +
      fld("arPts", "One point per line: N, E", { type: "textarea", rows: 5, ph: "N, E", span: true }) +
      '<div class="actions"><button type="button" class="btn" id="arPasteAdd">Add pasted points</button></div></details>' +
      resultBox('<p class="hint">Add at least three vertices.</p>') +
      '<h3 style="margin-top:12px">Figure</h3><div class="ar-fig-wrap"><canvas id="arFig" width="640" height="480"></canvas></div>' +
      "</div>";
  }
  function renderAreaList() {
    var root = $("arList");
    if (!root) return;
    if (!areaVerts.length) { root.innerHTML = '<p class="hint">No vertices yet.</p>'; return; }
    root.innerHTML = '<table class="ar-table"><thead><tr><th>#</th><th>Point</th><th>Northing</th><th>Easting</th><th></th></tr></thead><tbody>' +
      areaVerts.map(function (v, i) {
        return '<tr><td>' + (i + 1) + "</td><td>" + esc(v.name || "") + "</td><td>" + esc(fmt(v.n, 3)) + "</td><td>" + esc(fmt(v.e, 3)) + "</td>" +
          '<td class="ar-row-acts"><button type="button" class="btn btn-sm" data-ar-up="' + i + '" aria-label="Move up"' + (i === 0 ? " disabled" : "") + '>\u2191</button>' +
          '<button type="button" class="btn btn-sm" data-ar-dn="' + i + '" aria-label="Move down"' + (i === areaVerts.length - 1 ? " disabled" : "") + '>\u2193</button>' +
          '<button type="button" class="btn btn-sm" data-ar-rm="' + i + '" aria-label="Remove">\u00d7</button></td></tr>';
      }).join("") + "</tbody></table>";
    root.querySelectorAll("[data-ar-up]").forEach(function (b) {
      b.onclick = function () { var i = Number(b.getAttribute("data-ar-up")); if (i > 0) { var t = areaVerts[i - 1]; areaVerts[i - 1] = areaVerts[i]; areaVerts[i] = t; } runArea(); };
    });
    root.querySelectorAll("[data-ar-dn]").forEach(function (b) {
      b.onclick = function () { var i = Number(b.getAttribute("data-ar-dn")); if (i < areaVerts.length - 1) { var t = areaVerts[i + 1]; areaVerts[i + 1] = areaVerts[i]; areaVerts[i] = t; } runArea(); };
    });
    root.querySelectorAll("[data-ar-rm]").forEach(function (b) {
      b.onclick = function () { areaVerts.splice(Number(b.getAttribute("data-ar-rm")), 1); runArea(); };
    });
  }
  function segCross(a, b, c, d) {
    function o(p, q, r) { return (q.e - p.e) * (r.n - p.n) - (q.n - p.n) * (r.e - p.e); }
    var o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
    return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0) && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
  }
  function selfIntersections(pts) {
    var hits = [], m = pts.length;
    if (m < 4) return hits;
    for (var i = 0; i < m; i++) {
      for (var j = i + 1; j < m; j++) {
        if (j === i + 1) continue;
        if (i === 0 && j === m - 1) continue;
        if (segCross(pts[i], pts[(i + 1) % m], pts[j], pts[(j + 1) % m])) hits.push([i, j]);
      }
    }
    return hits;
  }
  function drawAreaFigure(pts, bad) {
    var c = $("arFig");
    if (!c) return;
    var ctx = c.getContext("2d");
    var W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#fbfaf5";
    ctx.fillRect(0, 0, W, H);
    /* north arrow */
    ctx.save();
    ctx.strokeStyle = "#1a1a1a"; ctx.fillStyle = "#1a1a1a"; ctx.lineWidth = 2;
    var nx = W - 34, ny = 26;
    ctx.beginPath(); ctx.moveTo(nx, ny + 34); ctx.lineTo(nx, ny); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(nx, ny - 6); ctx.lineTo(nx - 7, ny + 10); ctx.lineTo(nx + 7, ny + 10); ctx.closePath(); ctx.fill();
    ctx.font = "bold 16px sans-serif"; ctx.textAlign = "center"; ctx.fillText("N", nx, ny + 54);
    ctx.restore();
    if (!pts.length) {
      ctx.fillStyle = "#6b6b6b"; ctx.font = "16px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("Add vertices to see the figure.", W / 2, H / 2);
      return;
    }
    var pad = 56;
    var minN = Infinity, maxN = -Infinity, minE = Infinity, maxE = -Infinity;
    pts.forEach(function (p) { minN = Math.min(minN, p.n); maxN = Math.max(maxN, p.n); minE = Math.min(minE, p.e); maxE = Math.max(maxE, p.e); });
    var spanE = Math.max(maxE - minE, 1e-9), spanN = Math.max(maxN - minN, 1e-9);
    var sc = Math.min((W - pad * 2 - 40) / spanE, (H - pad * 2) / spanN);
    var offX = (W - 40 - spanE * sc) / 2, offY = (H - spanN * sc) / 2;
    function X(e) { return offX + (e - minE) * sc; }
    function Y(nn) { return H - offY - (nn - minN) * sc; }
    if (pts.length >= 3) {
      ctx.beginPath();
      pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(X(p.e), Y(p.n)); else ctx.lineTo(X(p.e), Y(p.n)); });
      ctx.closePath();
      ctx.fillStyle = bad ? "rgba(190, 40, 30, 0.12)" : "rgba(60, 120, 190, 0.14)";
      ctx.fill();
    }
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = bad ? "#b3261e" : "#1f4e79";
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(X(p.e), Y(p.n)); else ctx.lineTo(X(p.e), Y(p.n)); });
    if (pts.length >= 3) ctx.closePath();
    ctx.stroke();
    pts.forEach(function (p, i) {
      ctx.beginPath();
      ctx.arc(X(p.e), Y(p.n), 5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff"; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = "#1a1a1a"; ctx.stroke();
      var lab = (i + 1) + (p.name ? "  " + p.name : "");
      ctx.font = "15px sans-serif"; ctx.fillStyle = "#1a1a1a"; ctx.textAlign = "left";
      ctx.fillText(lab, X(p.e) + 8, Y(p.n) - 8);
    });
  }
  function runArea() {
    renderAreaList();
    var unit = $("arUnits") ? $("arUnits").value : "us-ft";
    var pts = areaVerts;
    var box = $("toolResult");
    var bad = selfIntersections(pts);
    drawAreaFigure(pts, bad.length > 0);
    if (!box) return;
    if (pts.length < 3) { box.innerHTML = '<p class="hint">Add at least three vertices.</p>'; return; }
    var sum = 0, per = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      sum += a.e * b.n - b.e * a.n;
      per += Math.sqrt(Math.pow(b.n - a.n, 2) + Math.pow(b.e - a.e, 2));
    }
    var area = Math.abs(sum) / 2;
    var ul = esc(unitLabel(unit));
    var html = "<div class=\"row\"><span>Vertices</span><span>" + pts.length + "</span></div>" +
      "<div class=\"row\"><span>Area</span><span>" + fmt(area, 2) + " sq " + ul + "</span></div>";
    if (unit === "m") html += "<div class=\"row\"><span>Acres</span><span>" + fmt(area / 4046.8564224, 4) + "</span></div>";
    else html += "<div class=\"row\"><span>Acres</span><span>" + fmt(area / 43560, 4) + "</span></div>";
    html += "<div class=\"row\"><span>Perimeter</span><span>" + fmt(per, 3) + " " + ul + "</span></div>";
    if (bad.length) html += '<div class="row ar-bad"><span>Figure</span><span>Self-intersecting \u2014 check vertex order</span></div>';
    box.innerHTML = html;
  }
  function bindArea() {
    areaVerts = [];
    $("arUnits").addEventListener("change", runArea);
    $("arPick").onclick = function () {
      openPointDialog({
        title: "Pick area points", multi: true,
        onDone: function (list) {
          list.forEach(function (p) { areaVerts.push({ name: p.name || "", n: p.n, e: p.e }); });
          runArea();
        }
      });
    };
    $("arManAdd").onclick = function () {
      var nn = n($("arManN").value), ee = n($("arManE").value);
      if (nn == null || ee == null) { toast("Enter northing and easting"); return; }
      areaVerts.push({ name: String($("arManName").value || "").trim(), n: nn, e: ee });
      $("arManN").value = ""; $("arManE").value = ""; $("arManName").value = "";
      runArea();
    };
    $("arPasteAdd").onclick = function () {
      var added = 0;
      String($("arPts").value || "").split(/\r?\n/).forEach(function (line) {
        var p = line.trim().split(/[,\s\t]+/).filter(Boolean);
        if (p.length >= 3 && n(p[1]) != null && n(p[2]) != null && n(p[0]) == null) { areaVerts.push({ name: p[0], n: n(p[1]), e: n(p[2]) }); added++; }
        else if (p.length >= 2 && n(p[0]) != null && n(p[1]) != null) { areaVerts.push({ name: "", n: n(p[0]), e: n(p[1]) }); added++; }
      });
      if (added) $("arPts").value = "";
      runArea();
    };
    runArea();
  }

  function csfHtml() {
    return '<p class="hint">You enter the combined scale factor (CSF). This app does not assume one. Convention used here: <strong>Grid = Ground × CSF</strong>, so <strong>Ground = Grid ÷ CSF</strong>. That matches the Combined Factor reported by OPUS (typically slightly less than 1).</p><div class="card"><div class="grid g2">' +
      fld("csfVal", "Combined scale factor", { dec: true, ph: "e.g. 0.99993456" }) +
      fld("csfGrid", "Grid distance", { dec: true, len: 4 }) +
      fld("csfGnd", "Ground distance", { dec: true, len: 4 }) +
      "</div>" + resultBox('<p class="hint">Enter a CSF and one distance.</p>') + "</div>";
  }
  function bindCsf() {
    function run(from) {
      var csf = n($("csfVal").value);
      var grid = n($("csfGrid").value), gnd = n($("csfGnd").value);
      var box = $("toolResult");
      if (csf == null || csf === 0) { box.innerHTML = '<p class="hint">Enter a combined scale factor.</p>'; return; }
      if (from === "grid" && grid != null) {
        gnd = grid / csf;
        if (document.activeElement !== $("csfGnd")) $("csfGnd").value = fmt(gnd, 6);
      } else if (from === "gnd" && gnd != null) {
        grid = gnd * csf;
        if (document.activeElement !== $("csfGrid")) $("csfGrid").value = fmt(grid, 6);
      } else if (grid != null) {
        gnd = grid / csf;
      } else if (gnd != null) {
        grid = gnd * csf;
      } else { box.innerHTML = '<p class="hint">Enter a CSF and one distance.</p>'; return; }
      box.innerHTML = "<div class=\"row\"><span>Grid</span><span>" + fmt(grid, 6) + "</span></div>" +
        "<div class=\"row\"><span>Ground</span><span>" + fmt(gnd, 6) + "</span></div>" +
        "<div class=\"row\"><span>Area factor (CSF²)</span><span>" + fmt(csf * csf, 10) + "</span></div>";
    }
    $("csfVal").addEventListener("input", function () { run(); });
    $("csfGrid").addEventListener("input", function () { run("grid"); });
    $("csfGnd").addEventListener("input", function () { run("gnd"); });
  }

  function spcZoneOptions(selected) {
    var groups = {}, order = [];
    FNCrs.zoneOptions().forEach(function (z) {
      if (z.group === "UTM" || z.group === "Geographic") return;
      if (!groups[z.group]) { groups[z.group] = []; order.push(z.group); }
      groups[z.group].push(z);
    });
    return order.map(function (g) {
      return '<optgroup label="' + esc(g) + '">' + groups[g].map(function (z) {
        var sel = (z.id === selected || (FNCrs.resolveZoneId && FNCrs.resolveZoneId(selected) === z.id));
        return '<option value="' + esc(z.id) + '"' + (sel ? " selected" : "") + ">" + esc(z.label) + "</option>";
      }).join("") + "</optgroup>";
    }).join("");
  }
  function spcHtml() {
    var cur = api && api.getCrs && api.getCrs().crsZone;
    var zopts = spcZoneOptions(cur);
    return '<p class="hint">NAD83 State Plane (SPCS 83) for every official zone — Lambert, Transverse Mercator, and Alaska Zone 1 Oblique Mercator — in US survey feet, international feet, or metres. Positions are on the GRS80 ellipsoid. No silent datum shift to WGS 84. Parameters are official NGS values. California Zone 4 is verified against NGS datasheet PID GT1811 (WHITNEY); other zones were checked against NGS NCAT.</p><div class="card"><div class="grid g2">' +
      fld("spZone", "Zone", { type: "select", options: zopts, span: true }) +
      fld("spUnits", "Grid units", { type: "select", options: unitOptions((api && api.getCrs && api.getCrs().crsUnits) || "m") }) +
      "</div><h3>Grid → lat/lon</h3><div class=\"grid g2\">" +
      fld("spN", "North", { dec: true, len: 4 }) + fld("spE", "East", { dec: true, len: 4 }) +
      "</div><h3>Lat/lon → grid</h3><div class=\"grid g2\">" +
      fld("spLat", "Latitude (decimal or DMS)", { ph: "e.g. 36.57858 or 36d34'42.89133\" N" }) +
      fld("spLon", "Longitude (decimal or DMS)", { ph: "e.g. -118.29199 or 118d17'31.18182\" W" }) +
      "</div>" + angleHint() + resultBox('<p class="hint">Enter either a grid pair or a lat/lon pair.</p>') + "</div>";
  }
  function bindSpc() {
    function fromGrid() {
      var N = n($("spN").value), E = n($("spE").value);
      if (N == null || E == null) return;
      try {
        var ll = FNCrs.gridToLonLat(E, N, $("spZone").value, $("spUnits").value);
        $("spLat").value = fmt(ll.lat, 10);
        $("spLon").value = fmt(ll.lon, 10);
        var dmsLat = FNCrs.degToDmsCompact(ll.lat, "lat");
        var dmsLon = FNCrs.degToDmsCompact(ll.lon, "lon");
        $("toolResult").innerHTML = "<div class=\"row\"><span>Latitude</span><span>" + fmt(ll.lat, 10) + " · " + esc(dmsLat) + "</span></div>" +
          "<div class=\"row\"><span>Longitude</span><span>" + fmt(ll.lon, 10) + " · " + esc(dmsLon) + "</span></div>" +
          "<div class=\"row\"><span>DMS</span><span>" + esc(dmsLat + " " + dmsLon) + "</span></div>";
      } catch (err) { $("toolResult").innerHTML = '<p class="hint">Could not convert: ' + esc(err.message || err) + "</p>"; }
    }
    function fromLl() {
      var lat = FNCrs.parseAngle($("spLat").value), lon = FNCrs.parseAngle($("spLon").value);
      if (lat == null || lon == null) return;
      try {
        var en = FNCrs.lonLatToGrid(lon, lat, $("spZone").value, $("spUnits").value);
        $("spN").value = fmt(en.n, 4);
        $("spE").value = fmt(en.e, 4);
        $("toolResult").innerHTML = "<div class=\"row\"><span>North</span><span>" + fmt(en.n, 4) + " " + esc(unitLabel($("spUnits").value)) + "</span></div>" +
          "<div class=\"row\"><span>East</span><span>" + fmt(en.e, 4) + " " + esc(unitLabel($("spUnits").value)) + "</span></div>";
      } catch (err) { $("toolResult").innerHTML = '<p class="hint">Could not convert: ' + esc(err.message || err) + "</p>"; }
    }
    ["spN","spE"].forEach(function (id) { $(id).addEventListener("change", fromGrid); $(id).addEventListener("blur", fromGrid); });
    ["spLat","spLon"].forEach(function (id) { $(id).addEventListener("change", fromLl); $(id).addEventListener("blur", fromLl); });
    $("spZone").addEventListener("change", function () { if (n($("spN").value) != null) fromGrid(); });
    $("spUnits").addEventListener("change", function () { if (n($("spN").value) != null) fromGrid(); });
  }

  var lastOpus = null;
  function opusHtml() {
    return '<p class="hint">Paste or load an NGS OPUS text report or XML (OPUS-S or OPUS-RS). Only fields that appear in the report are shown. Contributor email is removed and is never stored.</p><div class="card">' +
      fld("opusText", "OPUS report", { type: "textarea", rows: 8, span: true, ph: "Paste an NGS OPUS text report or XML…" }) +
      '<div class="actions" style="margin-top:0"><button type="button" class="btn" id="opusFile">Load .txt or .xml</button>' +
      '<button type="button" class="btn btn-primary" id="opusParse">Read report</button></div>' +
      '<input id="opusInput" class="hidden" type="file" accept=".txt,.xml,text/plain,application/xml,text/xml">' +
      '<div id="opusCard"></div></div>';
  }
  function bindOpus() {
    $("opusFile").onclick = function () { $("opusInput").click(); };
    $("opusInput").addEventListener("change", function () {
      var f = this.files && this.files[0];
      this.value = "";
      if (!f) return;
      var r = new FileReader();
      r.onload = function () { $("opusText").value = String(r.result || ""); showOpus(); };  /* showOpus redacts email in the box */
      r.readAsText(f);
    });
    $("opusParse").onclick = showOpus;
    $("opusText").addEventListener("change", showOpus);
  }
  function opusUsftHtml(sol) {
    if (!FNOpus.usftBlock) return "";
    var b = FNOpus.usftBlock(sol);
    return '<div class="opus-usft"><div class="opus-usft-title">' + esc(b.title) + '</div>' +
      '<div class="opus-usft-zone">' + esc(b.zone) + "</div>" +
      b.rows.map(function (r) {
        return '<div class="row"><span>' + esc(r.label) + "</span><span>" +
          (r.missing ? '<em class="opus-usft-missing">' + esc(r.value) + "</em>" : esc(r.value) + " US survey ft") +
          (r.note ? '<span class="sub">' + esc(r.note) + "</span>" : "") + "</span></div>";
      }).join("") + "</div>";
  }
  function showOpus() {
    if (!global.FNOpus) { toast("OPUS parser is not loaded"); return; }
    var raw = $("opusText").value;
    if (FNOpus.redactEmail) {
      var cleaned = FNOpus.redactEmail(raw);
      if (cleaned !== raw && $("opusText")) $("opusText").value = cleaned;
    }
    var sol = FNOpus.parse(raw);
    lastOpus = sol;
    var box = $("opusCard");
    if (!sol || !sol.ok) {
      box.innerHTML = '<p class="hint">' + esc(sol && sol.error || "Could not read that report.") + "</p>";
      return;
    }
    if (api && api.saveOpus) api.saveOpus(sol);
    var q = sol.quality || { rows: [], overall: "" };
    var flags = q.rows.map(function (r) {
      var cls = r.pass === true ? "pass" : (r.pass === false ? "fail" : "incomplete");
      return '<div class="opus-flag ' + cls + '"><strong>' + esc(r.label) + "</strong> " + esc(r.value) +
        (r.note ? '<span class="sub">' + esc(r.note) + "</span>" : "") + "</div>";
    }).join("");
    var rows = (FNOpus.summaryFields(sol) || []).map(function (f) {
      return "<div class=\"row\"><span>" + esc(f.label) + "</span><span>" + esc(f.value) + "</span></div>";
    }).join("");
    var html = '<div class="opus-summary"><div class="opus-kicker">' + esc(sol.kind) + " · " + esc(q.overall) + "</div>" +
      rows +
      '<div class="opus-flags">' + flags + "</div>" +
      '<p class="hint">' + esc(q.source) + " This is a field checklist, not a pass/fail of the survey.</p>" +
      '<div class="actions"><label class="fld" style="flex:1"><span>Point name for control</span>' +
      '<input id="opusPtName" type="text" placeholder="Point name" value="' + esc((sol.rinex || "").replace(/\.[^.]+$/, "")) + '"></label></div>' +
      '<div class="actions"><button type="button" class="btn btn-primary" id="opusAdd">Add to job control</button>' +
      '<button type="button" class="btn" id="opusCsv">Download CSV</button></div>' +
      opusUsftHtml(sol) + "</div>";
    box.innerHTML = html;
    $("opusAdd").onclick = function () {
      if (!api || !api.addControl) { toast("Control list is not available"); return; }
      var name = ($("opusPtName") && $("opusPtName").value.trim()) || "";
      if (!name) { toast("Enter a point name first"); return; }
      var pt = FNOpus.toControlPoint(sol, name);
      if (!pt.lat && !pt.n) { toast("That report has no coordinates to add"); return; }
      api.addControl(pt);
      toast("Added " + name + " to job control");
    };
    $("opusCsv").onclick = function () {
      if (!api || !api.saveBlob) return;
      api.saveBlob(new Blob([FNOpus.toCsv(sol)], { type: "text/csv" }), "opus-solution.csv");
    };
  }

  function angToDms(deg) {
    if (deg == null || !isFinite(deg)) return "—";
    var x = Math.abs(Number(deg));
    var d = Math.floor(x + 1e-12);
    var mFull = (x - d) * 60;
    var m = Math.floor(mFull + 1e-12);
    var s = (mFull - m) * 60;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    function pad(n, w) { return String(n).padStart(w, "0"); }
    return d + "° " + pad(m, 2) + "' " + s.toFixed(2) + '"';
  }
  function vlen(dn, de) { return Math.sqrt(dn * dn + de * de); }
  function computeBisector(A, B, C, opts) {
    opts = opts || {};
    if (!A || !B || !C || !isFinite(A.n) || !isFinite(A.e) || !isFinite(B.n) || !isFinite(B.e) || !isFinite(C.n) || !isFinite(C.e)) {
      return { ok: false, error: "Enter northing and easting for all three points." };
    }
    var dnA = A.n - B.n, deA = A.e - B.e;
    var dnC = C.n - B.n, deC = C.e - B.e;
    var lenA = vlen(dnA, deA), lenC = vlen(dnC, deC);
    if (lenA < 1e-8 || lenC < 1e-8) {
      return { ok: false, error: "Two of those points are in the same place. The back, corner, and ahead points must be distinct." };
    }
    var uAn = dnA / lenA, uAe = deA / lenA;
    var uCn = dnC / lenC, uCe = deC / lenC;
    var dot = uAn * uCn + uAe * uCe;
    if (dot > 1) dot = 1;
    if (dot < -1) dot = -1;
    var interior = Math.acos(dot) * 180 / Math.PI;
    var sumN = uAn + uCn, sumE = uAe + uCe;
    var sumL = vlen(sumN, sumE);
    if (sumL < 1e-8 || interior > 180 - 1e-6) {
      return { ok: false, error: "Those three points are collinear (180°). There is no unique bisector.", interior: interior };
    }
    var iN = sumN / sumL, iE = sumE / sumL;
    var dN = uAn - uCn, dE = uAe - uCe;
    var dL = vlen(dN, dE);
    var exterior = !!opts.exterior;
    var bN, bE;
    if (exterior) {
      if (dL < 1e-8) {
        return { ok: false, error: "Points A and C are in the same direction from the corner, so the exterior bisector is not defined.", interior: interior };
      }
      bN = dN / dL;
      bE = dE / dL;
    } else {
      bN = iN;
      bE = iE;
    }
    var az = ((Math.atan2(bE, bN) * 180 / Math.PI) + 360) % 360;
    return {
      ok: true,
      interior: interior,
      exteriorAngle: 360 - interior,
      az: az,
      bearing: azToBearing(az),
      dirN: bN,
      dirE: bE,
      mode: exterior ? "exterior" : "interior",
      A: { n: A.n, e: A.e, name: A.name || "" },
      B: { n: B.n, e: B.e, name: B.name || "" },
      C: { n: C.n, e: C.e, name: C.name || "" }
    };
  }
  function pointOnBisector(res, dist) {
    if (!res || !res.ok || dist == null || !isFinite(dist)) return null;
    return { n: res.B.n + dist * res.dirN, e: res.B.e + dist * res.dirE };
  }
  function bisectorSelfTest() {
    var rows = [];
    function close(a, b, tol) { return Math.abs(a - b) <= (tol == null ? 1e-8 : tol); }
    /* SAMPLE 90° corner, independently: B is east of A and south of C; interior 90°; bisector N 45° W (az 315°). */
    var r = computeBisector({ n: 1000, e: 1000 }, { n: 1000, e: 2000 }, { n: 2000, e: 2000 }, {});
    var p = pointOnBisector(r, 100);
    var rad = 315 * Math.PI / 180;
    var expN = 1000 + 100 * Math.cos(rad);
    var expE = 2000 + 100 * Math.sin(rad);
    rows.push({
      name: "SAMPLE 90° corner → 45° bisector and point at 100",
      pass: !!(r && r.ok && close(r.interior, 90) && close(r.az, 315) && r.bearing.indexOf("N") === 0 && r.bearing.indexOf("W") >= 0 && p && close(p.n, expN) && close(p.e, expE)),
      detail: r && r.ok ? ("interior " + r.interior.toFixed(8) + "°  az " + r.az.toFixed(8) + "°  " + r.bearing + (p ? ("  P N " + p.n.toFixed(8) + "  E " + p.e.toFixed(8)) : "")) : ((r && r.error) || "failed")
    });
    var r180 = computeBisector({ n: 0, e: 0 }, { n: 0, e: 100 }, { n: 0, e: 200 }, {});
    rows.push({ name: "collinear 180° is rejected", pass: !!(!r180.ok && /180/.test(r180.error || "")), detail: r180.error || "no error" });
    var r0 = computeBisector({ n: 5, e: 5 }, { n: 5, e: 5 }, { n: 8, e: 9 }, {});
    rows.push({ name: "coincident points are rejected", pass: !!(!r0.ok && /same place/.test(r0.error || "")), detail: r0.error || "no error" });
    var ok = rows.every(function (row) { return row.pass; });
    return { ok: ok, rows: rows };
  }

  function jobPointOptions(selName) {
    var pts = (api && api.listPoints) ? (api.listPoints() || []) : [];
    var html = '<option value="">Type N/E, or pick a job point</option>';
    pts.forEach(function (p) {
      var lab = (p.name || "") + "  (N " + fmt(p.n, 4) + "  E " + fmt(p.e, 4) + (p.source ? ", " + p.source : "") + ")";
      html += '<option value="' + esc(p.name) + '"' + (selName && selName === p.name ? " selected" : "") + ">" + esc(lab) + "</option>";
    });
    return html;
  }
  function pointPicker(prefix, title) {
    return '<fieldset class="bi-pt"><legend>' + esc(title) + "</legend><div class=\"grid g2\">" +
      fld(prefix + "Pick", "Job point", { type: "select", options: jobPointOptions(""), span: true }) +
      fld(prefix + "N", "Northing", { dec: true, len: 4 }) +
      fld(prefix + "E", "Easting", { dec: true, len: 4 }) +
      "</div></fieldset>";
  }
  function bisectorHtml() {
    return '<p class="hint">The bisector is computed from three grid points: back (A), the corner (B), and ahead (C). Pick each from the job, or type northing and easting. Units follow the job unless you change them below. Nothing is filled in for you.</p>' +
      '<div class="card">' +
      fld("biUnits", "Units", { type: "select", options: unitOptions(jobUnits()) }) +
      pointPicker("biA", "Back / Point A") +
      pointPicker("biB", "Center / Corner B") +
      pointPicker("biC", "Ahead / Point C") +
      '<label class="chk"><input type="checkbox" id="biExterior"> Exterior bisector</label>' +
      '<p class="hint">The interior angle at B (the smaller angle between A–B and C–B, 0–180°) is bisected by default.</p>' +
      '<p class="hint"><button type="button" class="btn btn-sm" id="biSample">Load SAMPLE 90° example</button> Uses SAMPLE numbers only, not field measurements.</p>' +
      resultBox('<p class="hint">Enter all three points.</p>', "biResult") +
      "<h3>Point on the bisector</h3>" +
      '<p class="hint">Optional. Distance is from the corner along the chosen bisector (positive in the bisector direction shown).</p>' +
      '<div class="grid g2">' +
      fld("biDist", "Distance from corner", { dec: true, len: 4, ph: "or 2m" }) +
      fld("biPtName", "Point name (to save)", { ph: "Required only to save" }) +
      "</div>" +
      resultBox('<p class="hint">Enter a distance to get northing and easting.</p>', "biPtBox") +
      '<div class="actions" id="biActions" hidden>' +
      '<button type="button" class="btn btn-primary" id="biSave">Save calculated point</button>' +
      '<button type="button" class="btn" id="biCopy">Copy</button>' +
      "</div></div>";
  }
  function readBiPoint(prefix) {
    var N = n($(prefix + "N") && $(prefix + "N").value);
    var E = n($(prefix + "E") && $(prefix + "E").value);
    if (N == null || E == null) return null;
    var pick = $(prefix + "Pick");
    return { n: N, e: E, name: pick && pick.value ? pick.value : "" };
  }
  function bisectorDiagram(res, pt) {
    if (!res || !res.ok) return "";
    var pts = [res.A, res.B, res.C];
    if (pt) pts.push(pt);
    var minN = pts[0].n, maxN = pts[0].n, minE = pts[0].e, maxE = pts[0].e;
    pts.forEach(function (q) {
      if (q.n < minN) minN = q.n;
      if (q.n > maxN) maxN = q.n;
      if (q.e < minE) minE = q.e;
      if (q.e > maxE) maxE = q.e;
    });
    var span = Math.max(maxN - minN, maxE - minE, 1);
    var pad = span * 0.28;
    minN -= pad; maxN += pad; minE -= pad; maxE += pad;
    var W = 280, H = 280;
    function x(e) { return ((e - minE) / (maxE - minE)) * W; }
    function y(nn) { return H - ((nn - minN) / (maxN - minN)) * H; }
    var ray = span * 0.9;
    var bx = x(res.B.e), by = y(res.B.n);
    var ax = x(res.A.e), ay = y(res.A.n);
    var cx = x(res.C.e), cy = y(res.C.n);
    var rx = x(res.B.e + res.dirE * ray), ry = y(res.B.n + res.dirN * ray);
    function dot(px, py, label) {
      return '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="4" fill="#1a1a1a"></circle>' +
        '<text x="' + (px + 6).toFixed(1) + '" y="' + (py - 6).toFixed(1) + '" font-size="11" font-family="sans-serif">' + esc(label) + "</text>";
    }
    var extra = "";
    if (pt) extra = dot(x(pt.e), y(pt.n), "P");
    return '<svg class="bi-fig" viewBox="0 0 ' + W + " " + H + '" width="280" height="280" aria-hidden="true">' +
      '<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1) + '" x2="' + ax.toFixed(1) + '" y2="' + ay.toFixed(1) + '" stroke="#444" stroke-width="1.6"></line>' +
      '<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + cy.toFixed(1) + '" stroke="#444" stroke-width="1.6"></line>' +
      '<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1) + '" x2="' + rx.toFixed(1) + '" y2="' + ry.toFixed(1) + '" stroke="#1d3b70" stroke-width="1.6" stroke-dasharray="5 4"></line>' +
      dot(ax, ay, res.A.name || "A") + dot(bx, by, res.B.name || "B") + dot(cx, cy, res.C.name || "C") + extra +
      "</svg>";
  }
  function bindBisector() {
    var last = { res: null, pt: null, dist: null };
    function fillFromPick(prefix) {
      var sel = $(prefix + "Pick");
      if (!sel || !sel.value || !api || !api.listPoints) return;
      var found = (api.listPoints() || []).filter(function (p) { return p.name === sel.value; })[0];
      if (!found) return;
      if ($(prefix + "N")) $(prefix + "N").value = fmt(found.n, 4);
      if ($(prefix + "E")) $(prefix + "E").value = fmt(found.e, 4);
    }
    function run() {
      var A = readBiPoint("biA"), B = readBiPoint("biB"), C = readBiPoint("biC");
      var box = $("biResult"), pbox = $("biPtBox"), acts = $("biActions");
      if (!box) return;
      if (!A || !B || !C) {
        last = { res: null, pt: null, dist: null };
        box.innerHTML = '<p class="hint">Enter all three points.</p>';
        if (pbox) pbox.innerHTML = '<p class="hint">Enter a distance to get northing and easting.</p>';
        if (acts) acts.hidden = true;
        return;
      }
      var res = computeBisector(A, B, C, { exterior: !!($("biExterior") && $("biExterior").checked) });
      last.res = res;
      if (!res.ok) {
        last.pt = null;
        box.innerHTML = '<p class="hint">' + esc(res.error) + "</p>";
        if (pbox) pbox.innerHTML = '<p class="hint">Fix the three points first.</p>';
        if (acts) acts.hidden = true;
        return;
      }
      var which = res.mode === "exterior" ? "Exterior angle at B (bisected)" : "Interior angle at B (bisected)";
      var html = "<div class=\"row\"><span>Interior angle at B</span><span>" + esc(angToDms(res.interior)) + "  (" + fmt(res.interior, 6) + "°)</span></div>";
      if (res.mode === "exterior") {
        html += "<div class=\"row\"><span>Exterior angle at B</span><span>" + esc(angToDms(res.exteriorAngle)) + "  (" + fmt(res.exteriorAngle, 6) + "°)</span></div>";
      }
      html += "<div class=\"row\"><span>Bisector azimuth</span><span>" + fmt(res.az, 6) + "°</span></div>" +
        "<div class=\"row\"><span>Bisector bearing from B</span><span>" + esc(res.bearing) + "</span></div>" +
        '<p class="hint">' + esc(which) + ". Azimuth is degrees from north, clockwise.</p>";
      var dist = n($("biDist") && $("biDist").value);
      var pt = pointOnBisector(res, dist);
      last.pt = pt;
      last.dist = dist;
      html += bisectorDiagram(res, pt);
      box.innerHTML = html;
      if (pbox) {
        if (dist == null) {
          pbox.innerHTML = '<p class="hint">Enter a distance to get northing and easting.</p>';
          if (acts) acts.hidden = true;
        } else {
          var u = unitLabel($("biUnits") ? $("biUnits").value : jobUnits());
          pbox.innerHTML = "<div class=\"row\"><span>Calculated North</span><span>" + fmt(pt.n, 4) + "</span></div>" +
            "<div class=\"row\"><span>Calculated East</span><span>" + fmt(pt.e, 4) + "</span></div>" +
            "<div class=\"row\"><span>Distance from B</span><span>" + fmt(dist, 4) + " " + esc(u) + "</span></div>";
          if (acts) acts.hidden = false;
        }
      }
    }
    function loadSample() {
      function setPt(prefix, nn, ee) {
        if ($(prefix + "Pick")) $(prefix + "Pick").value = "";
        if ($(prefix + "N")) $(prefix + "N").value = String(nn);
        if ($(prefix + "E")) $(prefix + "E").value = String(ee);
      }
      setPt("biA", 1000, 1000);
      setPt("biB", 1000, 2000);
      setPt("biC", 2000, 2000);
      if ($("biDist")) $("biDist").value = "100";
      if ($("biExterior")) $("biExterior").checked = false;
      if ($("biPtName")) $("biPtName").value = "";
      run();
      var test = bisectorSelfTest();
      var box = $("biResult");
      if (box) {
        var line = '<p class="hint" id="biSelfTest">' + (test.ok
          ? "SAMPLE self-test passed: a 90° corner gives a 45° bisector (N 45° 00' 00.00\" W, azimuth 315°) and the point at 100 checks against an independent computation."
          : "SAMPLE self-test failed.") + "</p>";
        box.innerHTML += line;
      }
    }
    function copyText() {
      var res = last.res, pt = last.pt, dist = last.dist;
      if (!res || !res.ok) { toast("Nothing to copy yet"); return; }
      var u = unitLabel($("biUnits") ? $("biUnits").value : jobUnits());
      var lines = [
        "Bisector bearing from corner: " + res.bearing,
        "Azimuth: " + fmt(res.az, 6) + "°",
        "Interior angle at B: " + angToDms(res.interior) + " (" + fmt(res.interior, 6) + "°)"
      ];
      if (res.mode === "exterior") lines.push("Exterior angle at B: " + angToDms(res.exteriorAngle) + " (" + fmt(res.exteriorAngle, 6) + "°)");
      if (pt) {
        lines.push("Distance from corner: " + fmt(dist, 4) + " " + u);
        lines.push("Calculated North: " + fmt(pt.n, 4));
        lines.push("Calculated East: " + fmt(pt.e, 4));
      }
      var text = lines.join("\n");
      function ok() { toast("Copied"); }
      function fallback() {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); ok(); } catch (e) { toast("Could not copy"); }
        document.body.removeChild(ta);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(ok, fallback);
      } else fallback();
    }
    function savePt() {
      if (!last.res || !last.res.ok || !last.pt) { toast("Enter a distance first"); return; }
      if (!api || !api.addCalculatedPoint) { toast("Open a job first to save a point"); return; }
      var name = ($("biPtName") && $("biPtName").value.trim()) || "";
      if (!name) { toast("Enter a point name first"); return; }
      var u = unitLabel($("biUnits") ? $("biUnits").value : jobUnits());
      var res = last.res;
      var bits = [
        "Calculated point on the " + res.mode + " bisector",
        "of " + (res.A.name || "A") + "–" + (res.B.name || "B") + "–" + (res.C.name || "C"),
        "at " + fmt(last.dist, 4) + " " + u + " from the corner"
      ];
      var code = "";
      if (api.codeAllowed && api.codeAllowed("BISECT CALC")) code = "BISECT CALC";
      var pt = {
        name: name,
        n: fmt(last.pt.n, 4),
        e: fmt(last.pt.e, 4),
        z: "",
        desc: bits.join(" "),
        code: code,
        calculated: true,
        source: "bisector",
        importedFrom: "Bisector calculator"
      };
      var out = api.addCalculatedPoint(pt);
      if (out && out.error) { toast(out.error); return; }
      toast("Saved " + name + " as a calculated point" + (code ? " (" + code + ")" : ""));
    }
    ["biAPick", "biBPick", "biCPick"].forEach(function (id) {
      if ($(id)) $(id).addEventListener("change", function () {
        fillFromPick(id.replace("Pick", ""));
        run();
      });
    });
    ["biAN","biAE","biBN","biBE","biCN","biCE","biUnits","biDist","biExterior"].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener("input", run);
      $(id).addEventListener("change", run);
    });
    if ($("biSample")) $("biSample").onclick = loadSample;
    if ($("biCopy")) $("biCopy").onclick = copyText;
    if ($("biSave")) $("biSave").onclick = savePt;
  }

  function mount(home, screen, hooks) {
    homeEl = home;
    screenEl = screen;
    api = hooks || {};
    renderHome();
  }

  global.FNTools = { mount: mount, list: TOOLS, open: function (id) { openTool(id); }, renderHome: renderHome, isOpen: function () { return !!(screenEl && !screenEl.classList.contains("hidden")); }, parseAzimuth: parseAzimuth, parseSlope: parseSlope, solveGrade: solveGrade, computeBisector: computeBisector, pointOnBisector: pointOnBisector, bisectorSelfTest: bisectorSelfTest, azToBearing: azToBearing, computeTraverseClosure: function (o) { return global.FNCogo && FNCogo.computeTraverseClosure(o); }, traverseSelfTest: function () { return global.FNCogo && FNCogo.traverseSelfTest(); }, computeHorizontalCurve: function (o) { return global.FNCogo && FNCogo.computeHorizontalCurve(o); }, hcurveSelfTest: function () { return global.FNCogo && FNCogo.hcurveSelfTest(); }, computeVerticalCurve: function (o) { return global.FNCogo && FNCogo.computeVerticalCurve(o); }, vcurveSelfTest: function () { return global.FNCogo && FNCogo.vcurveSelfTest(); } };
})(window);
