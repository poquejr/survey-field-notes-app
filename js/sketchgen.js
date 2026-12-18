/* Generated sketches (v63): Control, Monument Preservation (v66) and Topo, built from the day's points.
   Pure logic, no DOM. Every position comes from a point's own coordinates; nothing is invented. Output is plain sketch objects
   (symbols, lines, text, image) so the sheet opens in the normal sketch editor to move, add, erase or relabel anything. */
(function (global) {
  "use strict";
  var PAGES = { portrait: { w: 560, h: 800 }, landscape: { w: 800, h: 560 } };
  /* default linework control words (the app passes the user's own from App roles) */
  var LINE_CTRL_DEF = { begin: ["B", "BEG", "BEGIN"], end: ["E", "END"], curveBegin: ["BC"], curveEnd: ["EC"], close: ["CLO", "CLOSE"] };

  function r1(v) { return Math.round(v * 10) / 10; }
  function dist(a, b) { return Math.hypot(a.e - b.e, a.n - b.n); }

  /* fit features into a page: -> { orientation, page, s, toPx, toGrid, rect } */
  function fit(feats, o) {
    o = o || {};
    var m = o.margin || { l: 70, r: 70, t: 110, b: 80 };
    var e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    feats.forEach(function (f) { e0 = Math.min(e0, f.e); e1 = Math.max(e1, f.e); n0 = Math.min(n0, f.n); n1 = Math.max(n1, f.n); });
    var minSpan = o.minSpanM || 20;
    var dE = Math.max(e1 - e0, minSpan), dN = Math.max(n1 - n0, minSpan);
    var best = null;
    (o.orientations || ["portrait", "landscape"]).forEach(function (k) {
      var pg = PAGES[k];
      var s = Math.min((pg.w - m.l - m.r) / dE, (pg.h - m.t - m.b) / dN, o.maxPxPerM || 10);
      if (!best || s > best.s * 1.05) best = { o: k, s: s };
    });
    var pg = PAGES[best.o], cE = (e0 + e1) / 2, cN = (n0 + n1) / 2;
    var ox = m.l + (pg.w - m.l - m.r) / 2, oy = m.t + (pg.h - m.t - m.b) / 2, s = best.s;
    return {
      orientation: best.o, page: pg, s: s,
      toPx: function (e, n) { return { x: r1(ox + (e - cE) * s), y: r1(oy - (n - cN) * s) }; },
      toGrid: function (x, y) { return { e: cE + (x - ox) / s, n: cN - (y - oy) / s }; },
      rect: { x0: 20, y0: 92, x1: pg.w - 20, y1: pg.h - 40 }
    };
  }
  /* v67: classic survey-plat north arrow, one shared vector object for every sketch type.
     Slim split arrowhead (left half filled, right half outlined), crisp bold N above the tip.
     Tip at (x, y); size ~ 1/12 of the sheet height. */
  function northArrow(pg, o) {
    o = o || {};
    var size = r1(pg.h / 12);
    return { type: "northArrow", x: r1(pg.w - 46), y: r1(22 + size * 0.34), size: size, north: true };
  }
  function north(obj, pg) {
    obj.push(northArrow(pg));
  }
  /* old (pre-v67) north arrows: shaft + two head lines + "N" text near the top right. Returns the upgraded list. */
  function upgradeNorth(objs, pg) {
    if (!Array.isArray(objs) || objs.some(function (o) { return o && o.type === "northArrow"; })) return objs;
    var nx = pg.w - 48, drop = {}, found = false;
    objs.forEach(function (o, i) {
      if (!o) return;
      if (o.type === "text" && String(o.text || "").trim() === "N" && Math.abs(o.x - (nx - 4)) < 3 && Math.abs(o.y - 36) < 3) { drop[i] = 1; found = true; }
    });
    if (!found) return objs;
    objs.forEach(function (o, i) {
      if (!o || o.type !== "line") return;
      var near = function (x, y, X, Y) { return Math.abs(x - X) < 1.5 && Math.abs(y - Y) < 1.5; };
      var a1 = near(o.x1, o.y1, nx, 76) || near(o.x2, o.y2, nx, 76), a2 = near(o.x1, o.y1, nx, 42) || near(o.x2, o.y2, nx, 42);
      var head = (near(o.x1, o.y1, nx, 42) || near(o.x2, o.y2, nx, 42)) && (near(o.x1, o.y1, nx - 6, 52) || near(o.x2, o.y2, nx - 6, 52) || near(o.x1, o.y1, nx + 6, 52) || near(o.x2, o.y2, nx + 6, 52));
      if ((a1 && a2) || head) drop[i] = 1;
    });
    var out = objs.filter(function (o, i) { return !drop[i]; });
    out.push(northArrow(pg));
    return out;
  }
  function monKind(m) { return m === "SET" ? "monSet" : (m === "FND" ? "monFound" : "control"); }
  /* FND / SET only when the code or description says so */
  function monFromText(code, desc) {
    var t = " " + String(code || "") + " " + String(desc || "") + " ";
    if (/[^A-Z0-9](SET|SETS)[^A-Z0-9]/i.test(t)) return "SET";
    if (/[^A-Z0-9](FND|FOUND|FD)[^A-Z0-9]/i.test(t)) return "FND";
    return "";
  }
  /* quadrant bearing from a to b, grid north, to the nearest minute */
  function bearing(a, b) {
    var az = Math.atan2(b.e - a.e, b.n - a.n) * 180 / Math.PI;
    if (az < 0) az += 360;
    var ns = (az <= 90 || az >= 270) ? "N" : "S", ew = az <= 180 ? "E" : "W";
    var q = ns === "N" ? (ew === "E" ? az : 360 - az) : (ew === "E" ? 180 - az : az - 180);
    var d = Math.floor(q), mm = Math.round((q - d) * 60);
    if (mm === 60) { d++; mm = 0; }
    return ns + " " + d + "\u00b0" + (mm < 10 ? "0" : "") + mm + "' " + ew;
  }
  function wrap(text, n) {
    var out = [];
    String(text || "").split(/\n/).forEach(function (para) {
      var line = "";
      para.split(/\s+/).forEach(function (w) {
        if (!w) return;
        if ((line + " " + w).trim().length > n && line) { out.push(line); line = w; }
        else line = (line + " " + w).trim();
      });
      if (line) out.push(line);
    });
    return out;
  }

  /* ---- Control overview (v66: one plain sheet; v67: neat sheet)
     Every chosen point is drawn with its own control triangle, never a "to Pt" edge arrow. The extent fits ALL points.
     When the spread is extreme (the main cluster would shrink to a small patch), the sheet is drawn not to scale:
     the cluster keeps its shape on the left, a broken-line break separates it, and the far points are placed beyond the
     break in their true order and direction (schematic). sh.ntsAuto tells the app to switch the sheet to NTS.
     Nearly coincident points: one triangle with a combined callout (both numbers and descriptions). */
  function controlOverview(ctrls, o) {
    o = o || {};
    var sp = splitOutliers(ctrls), main = sp.main.length ? sp.main : ctrls, outs = sp.main.length ? sp.out : [];
    var fAll = fit(ctrls, { maxPxPerM: 6, minSpanM: 30 });
    var extreme = false;
    if (outs.length && ctrls.length >= 5) {
      var xm = extent(main), xa = extent(ctrls);
      var cm = Math.max(xm.e1 - xm.e0, xm.n1 - xm.n0, 1), ca = Math.max(xa.e1 - xa.e0, xa.n1 - xa.n0, 1);
      extreme = cm / ca < 0.45;
    }
    var f = extreme ? fit(main, { maxPxPerM: 6, minSpanM: 30, orientations: [fAll.orientation], margin: { l: 70, r: 250, t: 110, b: 80 } }) : fAll;
    var pg = f.page, obj = [], placed = [];
    main.forEach(function (c) { var p = f.toPx(c.e, c.n); placed.push({ c: c, x: p.x, y: p.y }); });
    if (extreme) {
      var bx = pg.w - 215;
      var rectR = { x0: bx + 34, y0: 120, x1: pg.w - 40, y1: pg.h - 80 };
      var fp = outs.map(function (c) { return { c: c, q: f.toPx(c.e, c.n) }; });
      var e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
      fp.forEach(function (z) { e0 = Math.min(e0, z.q.x); e1 = Math.max(e1, z.q.x); n0 = Math.min(n0, z.q.y); n1 = Math.max(n1, z.q.y); });
      var sw = rectR.x1 - rectR.x0 - 60, shh = rectR.y1 - rectR.y0 - 60;
      var k = Math.min(e1 - e0 > 1 ? sw / (e1 - e0) : 1e9, n1 - n0 > 1 ? shh / (n1 - n0) : 1e9);
      if (!isFinite(k) || k > 1e8) k = 1;
      var cxq = (e0 + e1) / 2, cyq = (n0 + n1) / 2, tcx = (rectR.x0 + rectR.x1) / 2, tcy = (rectR.y0 + rectR.y1) / 2;
      fp.forEach(function (z) {
        var x = tcx + (z.q.x - cxq) * k, y = tcy + (z.q.y - cyq) * k;
        if (fp.length === 1) { x = tcx; y = tcy; }
        placed.push({ c: z.c, x: r1(x), y: r1(y), far: true });
      });
      var y0b = 100, y1b = pg.h - 50;
      [bx - 4, bx + 4].forEach(function (x) {
        var yy = y0b;
        while (yy < y1b) { var ye = Math.min(y1b, yy + 16); obj.push({ type: "line", x1: r1(x), y1: r1(yy), x2: r1(x), y2: r1(ye), width: 0.9, brk: true }); yy += 26; }
      });
      obj.push({ type: "text", x: r1(bx - 50), y: r1(pg.h - 54), text: "break - not to scale", fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0, brk: true });
    }
    var groups = [];
    placed.forEach(function (z) {
      var g = groups.filter(function (g) { return Math.hypot(g.x - z.x, g.y - z.y) < 16 && !!g.items[0].far === !!z.far; })[0];
      if (g) g.items.push(z); else groups.push({ x: z.x, y: z.y, items: [z] });
    });
    groups.forEach(function (g) {
      var nums = g.items.map(function (z) { return String(z.c.pt); });
      var descs = g.items.map(function (z) { return String(z.c.desc || z.c.code || "").trim(); });
      obj.push({ type: "symbol", kind: "control", x: r1(g.x), y: r1(g.y), size: 14, labelSize: 17, gen: true, angle: 0, ctrlCallout: true,
        pointNo: nums[0], code: descs[0], label: nums.join(" / "), callNums: nums, callDescs: descs, gx: r1(g.x), gy: r1(g.y) });
    });
    north(obj, pg);
    if (!extreme) scaleBar(obj, pg, f.s, o.fmtDist, o.units);
    obj.push({ type: "text", x: 24, y: 40, text: "Control Sketch (" + ctrls.length + " point" + (ctrls.length === 1 ? "" : "s") + ")", fontSize: 24, labelPinned: true, labelDx: 0, labelDy: 0 });
    return { kind: "control-overview", title: "Control Sketch", objects: obj, orientation: f.orientation, page: pg, toPx: fAll.toPx, rect: { x0: 20, y0: 92, x1: pg.w - 20, y1: pg.h - 40 },
      feats: extreme ? main : ctrls, avoid: placed.map(function (z) { return { x: z.x, y: z.y }; }), ring: 0, ntsAuto: extreme, noStreetLines: true };
  }
  /* graphic scale bar, bottom left; fmtDist(metres) -> label in the display unit */
  function scaleBar(obj, pg, s, fmtDist, units) {
    if (!s || !isFinite(s)) return;
    var fmt = fmtDist || function (m) { return m.toFixed(2) + " m"; };
    /* v67: round values in the display unit (e.g. 0, 50, 100 sFt) */
    var upm = units && units.perM ? units.perM : 0, tag = units && units.tag ? units.tag : "";
    var nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000], best, len, half, endLab;
    if (upm) {
      var targetU = 130 / s * upm; best = nice[0];
      nice.forEach(function (v) { if (Math.abs(v - targetU) < Math.abs(best - targetU)) best = v; });
      len = best / upm * s; half = String(best / 2); endLab = best + " " + tag;
    } else {
      var target = 130 / s; best = nice[0];
      nice.forEach(function (v) { if (Math.abs(v - target) < Math.abs(best - target)) best = v; });
      len = best * s; half = ""; endLab = fmt(best);
    }
    var x0 = 30, y = pg.h - 52;
    obj.push({ type: "line", x1: x0, y1: y, x2: r1(x0 + len), y2: y, width: 2, scaleBar: true });
    [x0, x0 + len / 2, x0 + len].forEach(function (x) { obj.push({ type: "line", x1: r1(x), y1: y - 6, x2: r1(x), y2: y + 6, width: 1.5, scaleBar: true }); });
    /* labels centred under their ticks, below the bar */
    obj.push({ type: "text", x: x0, y: y + 22, text: "0", fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0, sbLabel: "c", scaleBar: true });
    if (half) obj.push({ type: "text", x: r1(x0 + len / 2), y: y + 22, text: half, fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0, sbLabel: "c", scaleBar: true });
    obj.push({ type: "text", x: r1(x0 + len), y: y + 22, text: endLab, fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0, sbLabel: "c", scaleBar: true });
  }
  /* ---- Monument Ties (v72, corner-record-style sketch page; not a filed corner record):
     one monument and 3+ tie points, clockwise-lettered A..Z from north, editable title/legend/street/blank lines,
     and Data Table showing either clockwise Angles or grid Bearings.
     c: { pt, code, desc, e, n, mon, photo?:{ src, w, h } }
     ties: [{ pt, code, desc, e, n }]
     o: { fmtDist(m), tableMode: "angles"|"bearings", day: { job, jobNo, date }, ewStreet, nsStreet, title } */
  function dmsStr(deg) {
    var total = Math.round(((deg % 360 + 360) % 360) * 3600) % (360 * 3600);
    var d = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return d + "\u00b0" + (m < 10 ? "0" : "") + m + "'" + (s < 10 ? "0" : "") + s + "\"";
  }
  function azDeg(a, b) {
    return ((Math.atan2(b.e - a.e, b.n - a.n) * 180 / Math.PI) % 360 + 360) % 360;
  }
  function gridBearing(a, b) {
    var az = azDeg(a, b);
    if (az <= 90) return "N " + dmsStr(az) + " E";
    if (az <= 180) return "S " + dmsStr(180 - az) + " E";
    if (az <= 270) return "S " + dmsStr(az - 180) + " W";
    return "N " + dmsStr(360 - az) + " W";
  }
  function rectLines(obj, x0, y0, x1, y1, w) {
    obj.push({ type: "line", x1: r1(x0), y1: r1(y0), x2: r1(x1), y2: r1(y0), dashed: false, width: w });
    obj.push({ type: "line", x1: r1(x1), y1: r1(y0), x2: r1(x1), y2: r1(y1), dashed: false, width: w });
    obj.push({ type: "line", x1: r1(x1), y1: r1(y1), x2: r1(x0), y2: r1(y1), dashed: false, width: w });
    obj.push({ type: "line", x1: r1(x0), y1: r1(y1), x2: r1(x0), y2: r1(y0), dashed: false, width: w });
  }
  function pinText(x, y, text, fontSize, center) {
    var t = { type: "text", x: r1(x), y: r1(y), text: String(text || ""), fontSize: fontSize || 12, labelPinned: true, labelDx: 0, labelDy: 0 };
    if (center) t.sbLabel = "c";
    return t;
  }
  function monumentSheet(c, ties, o) {
    o = o || {};
    var fmt = o.fmtDist || function (m) { return (m * 3937 / 1200).toFixed(2) + "'"; };
    var mode = o.tableMode === "bearings" ? "bearings" : "angles";
    var day = o.day || {};
    var pg = PAGES.portrait; /* 560 x 800 */
    var obj = [];

    /* sort ties clockwise from north and assign letters A, B, C, ... */
    var sorted = (ties || []).slice().sort(function (a, b) { return azDeg(c, a) - azDeg(c, b); }).map(function (t, i) {
      var L = i < 26 ? String.fromCharCode(65 + i) : ("T" + (i + 1));
      return { pt: t.pt, code: t.code, desc: t.desc, e: t.e, n: t.n, L: L, az: azDeg(c, t) };
    });
    var baseAz = sorted.length ? sorted[0].az : 0;

    /* 1. Outer sheet border */
    rectLines(obj, 14, 14, 546, 786, 1.2);

    /* 2. Editable Title + Job / Job No. / Date line */
    var titleText = String(o.title || "Monument Ties").trim() || "Monument Ties";
    obj.push(pinText(28, 22, titleText, 24));
    var jobVal = String(day.job || "").trim();
    var jobNoVal = String(day.jobNo || "").trim();
    var dateVal = String(day.date || "").trim();
    obj.push(pinText(28, 56, "Job  " + jobVal, 12));
    obj.push(pinText(218, 56, "Job No.  " + jobNoVal, 12));
    obj.push(pinText(418, 56, "Date  " + dateVal, 12));

    /* 3. Legend box */
    rectLines(obj, 26, 80, 534, 156, 0.9);
    obj.push(pinText(36, 86, "LEGEND:", 13));
    var mon = String(c.mon || "").trim().toUpperCase();
    var monDesc = String(c.desc || c.code || "").trim();
    var monVerb = mon === "SET" ? "SET MONUMENT" : "FOUND MONUMENT";
    obj.push({ type: "symbol", kind: monKind(mon), x: 46, y: 117, size: 7, label: "", angle: 0 });
    obj.push(pinText(62, 110, monVerb + "  " + c.pt + (monDesc ? "  " + monDesc : ""), 12));
    obj.push({ type: "symbol", kind: "shot", x: 46, y: 141, size: 9, label: "", angle: 0 });
    obj.push(pinText(62, 134, "TIE POINT  (lettered on sketch, see Data Table)", 12));

    /* 4. Street name lines (editable text + underlines; never invented) */
    var ew = String(o.ewStreet || "").trim();
    var ns = String(o.nsStreet || "").trim();
    obj.push(pinText(34, 174, "East-west street", 12));
    obj.push({ type: "line", x1: 152, y1: 190, x2: 278, y2: 190, dashed: false, width: 0.8 });
    if (ew) obj.push(pinText(158, 174, ew, 12));
    obj.push(pinText(294, 174, "North-south street", 12));
    obj.push({ type: "line", x1: 424, y1: 190, x2: 534, y2: 190, dashed: false, width: 0.8 });
    if (ns) obj.push(pinText(430, 174, ns, 12));

    /* 5. Sketch area (middle): fit monument + ties into [58..502] x [218..486] */
    var skRect = { x0: 26, y0: 202, x1: 534, y1: 500 };
    var allPts = [c].concat(sorted);
    var minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    allPts.forEach(function (p) {
      if (p.e < minE) minE = p.e; if (p.e > maxE) maxE = p.e;
      if (p.n < minN) minN = p.n; if (p.n > maxN) maxN = p.n;
    });
    var spanE = Math.max(maxE - minE, 1);
    var spanN = Math.max(maxN - minN, 1);
    var boxW = 410, boxH = 248;
    var s = Math.min(boxW / spanE, boxH / spanN, 14);
    var midE = (minE + maxE) / 2, midN = (minN + maxN) / 2;
    var boxCx = 274, boxCy = 352;
    var toPx = function (e, n) { return { x: r1(boxCx + (e - midE) * s), y: r1(boxCy - (n - midN) * s) }; };
    var mc = toPx(c.e, c.n);
    var avoid = [mc];

    /* dashed tie lines from monument to each tie */
    sorted.forEach(function (t) {
      var p = toPx(t.e, t.n);
      t._px = p;
      avoid.push(p);
      var L = Math.hypot(p.x - mc.x, p.y - mc.y);
      if (L > 18) {
        var ux = (p.x - mc.x) / L, uy = (p.y - mc.y) / L;
        obj.push({ type: "line", x1: r1(mc.x + ux * 13), y1: r1(mc.y + uy * 13), x2: r1(p.x - ux * 6), y2: r1(p.y - uy * 6), dashed: true, width: 1.0, tie: t.pt });
      }
      obj.push({ type: "symbol", kind: "shot", x: p.x, y: p.y, size: 9, label: "", angle: 0 });
    });

    /* circled tie letters placed outside the fan so they don't collide with tie lines or dots */
    function ptSegDist(px, py, ax, ay, bx, by) {
      var vx = bx - ax, vy = by - ay, d2 = vx * vx + vy * vy;
      if (d2 < 0.001) return Math.hypot(px - ax, py - ay);
      var tt = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / d2));
      return Math.hypot(px - (ax + tt * vx), py - (ay + tt * vy));
    }
    var placedLetters = [];
    sorted.forEach(function (t) {
      var p = t._px;
      var dx = p.x - mc.x, dy = p.y - mc.y, L = Math.hypot(dx, dy) || 1;
      var ux = dx / L, uy = dy / L;
      var cands = [
        { x: p.x + (-uy) * 16, y: p.y + ux * 16 },
        { x: p.x - (-uy) * 16, y: p.y - ux * 16 },
        { x: p.x + ux * 16 + (-uy) * 10, y: p.y + uy * 16 + ux * 10 },
        { x: p.x + ux * 16 - (-uy) * 10, y: p.y + uy * 16 - ux * 10 },
        { x: p.x + ux * 18, y: p.y + uy * 18 },
        { x: p.x + 16, y: p.y - 8 },
        { x: p.x + 16, y: p.y + 8 },
        { x: p.x - 16, y: p.y - 8 },
        { x: p.x - 16, y: p.y + 8 }
      ];
      var best = cands[0], bestScore = Infinity;
      cands.forEach(function (q) {
        var qx = Math.max(skRect.x0 + 12, Math.min(skRect.x1 - 12, q.x));
        var qy = Math.max(skRect.y0 + 12, Math.min(skRect.y1 - 12, q.y));
        var sc = 0;
        placedLetters.forEach(function (pl) { var d = Math.hypot(qx - pl.x, qy - pl.y); if (d < 22) sc += (22 - d) * 15; });
        sorted.forEach(function (o2) {
          var ds = ptSegDist(qx, qy, mc.x, mc.y, o2._px.x, o2._px.y);
          if (ds < 14) sc += (14 - ds) * 14;
          if (o2 !== t) { var d = Math.hypot(qx - o2._px.x, qy - o2._px.y); if (d < 18) sc += (18 - d) * 10; }
        });
        var dm = Math.hypot(qx - mc.x, qy - mc.y); if (dm < 24) sc += (24 - dm) * 12;
        if (sc < bestScore) { bestScore = sc; best = { x: qx, y: qy }; }
      });
      placedLetters.push(best);
      obj.push({ type: "circle", x: r1(best.x), y: r1(best.y), r: 8.5, dashed: false, width: 1.0, tie: t.pt });
      obj.push(pinText(best.x, best.y - 5.5, t.L, 10, true));
    });

    /* monument symbol + label beside it */
    obj.push({ type: "symbol", kind: monKind(mon), x: mc.x, y: mc.y, size: 11, label: "", angle: 0 });
    var monLabel = c.pt + (mon ? "  " + mon : "");
    var monLx = mc.x + 16;
    if (monLx + monLabel.length * 9 > skRect.x1 - 8) monLx = Math.max(skRect.x0 + 6, mc.x - 16 - monLabel.length * 8.5);
    obj.push(pinText(monLx, mc.y - 8, monLabel, 14));

    /* 6. Data Table (lower left) */
    var rows = sorted.length;
    var rh = rows > 6 ? 19 : (rows > 4 ? 22 : 24);
    var tableH = rh * (rows + 1);
    var ty0 = Math.min(516, 706 - tableH - 22);
    var tx0 = 34;
    var colW = mode === "bearings" ? [82, 86, 78, 118] : [88, 92, 84, 92];
    var tw = colW[0] + colW[1] + colW[2] + colW[3];
    var colX = [0, colW[0], colW[0] + colW[1], colW[0] + colW[1] + colW[2]];
    obj.push(pinText(tx0, ty0, "DATA TABLE", 13));
    var hy = ty0 + 20;
    rectLines(obj, tx0, hy, tx0 + tw, hy + tableH, 1.0);
    for (var ci = 1; ci < colX.length; ci++) {
      obj.push({ type: "line", x1: r1(tx0 + colX[ci]), y1: r1(hy), x2: r1(tx0 + colX[ci]), y2: r1(hy + tableH), dashed: false, width: 0.8 });
    }
    for (var ri = 0; ri < rows; ri++) {
      obj.push({ type: "line", x1: r1(tx0), y1: r1(hy + rh * (ri + 1)), x2: r1(tx0 + tw), y2: r1(hy + rh * (ri + 1)), dashed: false, width: 0.8 });
    }
    var heads = ["LINE", "POINT", "DISTANCE", mode === "bearings" ? "BEARING" : "ANGLE RT."];
    var cellFs = rows > 6 ? 10 : 11;
    heads.forEach(function (h, i) {
      obj.push(pinText(tx0 + colX[i] + colW[i] / 2, hy + (rh - cellFs) / 2 - 1, h, cellFs, true));
    });
    sorted.forEach(function (t, i) {
      var yy = hy + rh * (i + 1) + (rh - cellFs) / 2 - 1;
      var desc = String(t.desc || t.code || "").trim();
      if (desc.length > 9) desc = desc.slice(0, 9);
      var ptCell = t.pt + (desc ? " " + desc : "");
      var lastVal = mode === "bearings" ? gridBearing(c, t) : dmsStr((t.az - baseAz + 360) % 360);
      var vals = [c.pt + " TO " + t.L, ptCell, fmt(dist(c, t)), lastVal];
      vals.forEach(function (v, ci) {
        var fs = (mode === "bearings" && ci === 3) ? Math.min(cellFs, 10) : cellFs;
        obj.push(pinText(tx0 + colX[ci] + colW[ci] / 2, yy + (cellFs - fs) / 2, v, fs, true));
      });
    });
    var noteY = hy + tableH + 8;
    var noteTxt = mode === "bearings"
      ? "Bearings are grid bearings from the job coordinates."
      : ("ANGLE RT. = clockwise angle at " + c.pt + " from " + c.pt + " TO " + (sorted[0] ? sorted[0].L : "A") + ".");
    obj.push(pinText(tx0, noteY, noteTxt, 10));

    /* 7. North arrow + NOT TO SCALE (lower right, beside table) */
    var naY = Math.min(620, hy + Math.max(40, tableH * 0.45));
    obj.push({ type: "northArrow", x: 492, y: r1(naY), size: 54, nts: false });
    obj.push(pinText(420, r1(naY - 4), "NOT TO", 11));
    obj.push(pinText(425, r1(naY + 11), "SCALE", 11));

    /* 8. Optional blank lines at bottom (editable labels) */
    var yb = 746;
    obj.push(pinText(34, yb, "Record reference", 11));
    obj.push({ type: "line", x1: 146, y1: yb + 14, x2: 280, y2: yb + 14, dashed: false, width: 0.8 });
    obj.push(pinText(294, yb, "Basis of bearings", 11));
    obj.push({ type: "line", x1: 412, y1: yb + 14, x2: 534, y2: yb + 14, dashed: false, width: 0.8 });

    /* Optional monument photo if explicitly requested */
    if (c.photo && c.photo.src) {
      var pw = 120, ph = Math.round(pw * (c.photo.h / c.photo.w || 0.75));
      if (ph > 105) { pw = Math.round(pw * 105 / ph); ph = 105; }
      obj.push({ type: "image", x: pg.w - 24 - pw, y: 206, w: pw, h: ph, src: c.photo.src, caption: c.pt });
    }

    return {
      kind: "monument-ties",
      title: titleText + " " + c.pt,
      objects: obj,
      orientation: "portrait",
      page: pg,
      toPx: toPx,
      rect: skRect,
      noteY: yb - 18,
      feats: [c],
      avoid: avoid,
      ring: 36,
      ntsAuto: false
    };
  }
  /* ---- Shared linework engine (Topo and Markout), CAD style ----
     The first word of the code is the string ID, number suffix included (BG1, BG2 and ECPM are separate strings, all open at once).
     Control words after it: B begins a string, BC begins a curve, EC ends it, E ends the string, CLO closes it back to its first point.
     A desc that is only a control word counts too. Points of a string join in shot order; points from BC to EC draw as one smooth
     curve through the points (an editable stroke), everything else as straight segments (editable lines).
     isLine(id) -> true joins that code even with no control words (codebook line type). */
  function ctrlOf(p, C) {
    var words = String(p.code || "").trim().split(/\s+/).slice(1).map(function (w) { return w.toUpperCase(); });
    var d = String(p.desc || "").trim().toUpperCase(); if (d && !/\s/.test(d)) words.push(d);
    var out = {};
    words.forEach(function (w) { Object.keys(C).forEach(function (k) { if ((C[k] || []).indexOf(w) >= 0) out[k] = 1; }); });
    return out;
  }
  function lineStrings(pts, o) {
    o = o || {};
    var C = o.ctrl || LINE_CTRL_DEF, isLine = o.isLine || function () { return false; };
    var strings = [], open = {};
    pts.forEach(function (p) {
      var id = (String(p.code || "").trim().split(/\s+/)[0] || "").toUpperCase();
      if (!id) return;
      var c = ctrlOf(p, C), any = Object.keys(c).length > 0;
      if (!open[id] && !any && !isLine(id)) return;
      if (c.begin || !open[id]) { open[id] = { id: id, pts: [], curve: [], inCurve: false }; strings.push(open[id]); }
      var st = open[id];
      if (c.curveBegin) st.inCurve = true;
      st.pts.push(p); st.curve.push(st.inCurve);   // curve[i]: point i is inside a BC..EC run
      if (c.curveEnd) st.inCurve = false;
      if (c.close) { st.pts.push(st.pts[0]); st.curve.push(false); open[id] = null; }
      else if (c.end) open[id] = null;
    });
    return strings.filter(function (s) { return s.pts.length > 1; });
  }
  /* centripetal-ish Catmull-Rom through q[], about 8 px per step */
  function smooth(q) {
    if (q.length < 3) return q.slice();
    var out = [q[0]];
    for (var i = 0; i < q.length - 1; i++) {
      var p0 = q[i - 1] || q[i], p1 = q[i], p2 = q[i + 1], p3 = q[i + 2] || q[i + 1];
      var n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 8));
      for (var k = 1; k <= n; k++) {
        var t = k / n, t2 = t * t, t3 = t2 * t;
        out.push({ x: r1(0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3)),
                   y: r1(0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)) });
      }
    }
    return out;
  }
  function linework(strings, toPx) {
    var obj = [], segs = 0, curves = 0;
    strings.forEach(function (st) {
      var q = st.pts.map(function (p) { return toPx(p.e, p.n); }), i = 0;
      while (i < q.length - 1) {
        if (st.curve[i] && st.curve[i + 1]) {           // a curve run: i .. j
          var j = i + 1; while (j < q.length - 1 && st.curve[j + 1]) j++;
          var run = q.slice(i, j + 1);
          obj.push({ type: "stroke", points: smooth(run), width: 1.1, line: st.id, curve: true }); curves++; segs += j - i; i = j; continue;
        }
        var a = q[i], b = q[i + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) >= 1) { obj.push({ type: "line", x1: a.x, y1: a.y, x2: b.x, y2: b.y, dashed: false, width: 1.1, line: st.id }); segs++; }
        i++;
      }
    });
    return { objects: obj, segments: segs, curves: curves };
  }

  /* ---- v64: extent from the main cluster ----
     Points are grouped by single linkage: a point joins a group when it is within a gap limit of one of its points.
     The limit is 4x the median nearest-neighbour spacing (at least 15 m). The biggest group is the cluster, plus any group
     at least a quarter of its size; the rest are far-away points, drawn as edge arrows instead of stretching the sheet. */
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }
  function nnDist(pts) {
    return pts.map(function (p, i) {
      var m = Infinity;
      pts.forEach(function (q, j) { if (i !== j) { var d = dist(p, q); if (d > 0.01 && d < m) m = d; } });
      return isFinite(m) ? m : 0;
    });
  }
  function splitOutliers(pts) {
    if (pts.length < 5) return { main: pts.slice(), out: [], nn: median(nnDist(pts)) };
    var nn = nnDist(pts), lim = Math.max(15, 4 * median(nn.filter(function (d) { return d > 0; })));
    var par = pts.map(function (_, i) { return i; });
    function root(i) { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; }
    for (var i = 0; i < pts.length; i++) for (var j = i + 1; j < pts.length; j++) if (dist(pts[i], pts[j]) <= lim) par[root(i)] = root(j);
    var groups = {};
    pts.forEach(function (p, i) { var r = root(i); (groups[r] = groups[r] || []).push(i); });
    var gs = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return b.length - a.length; });
    var keep = {}, big = gs[0].length;
    gs.forEach(function (g) { if (g.length >= Math.max(3, big / 4)) g.forEach(function (i) { keep[i] = 1; }); });
    var main = [], out = [];
    pts.forEach(function (p, i) { (keep[i] ? main : out).push(p); });
    return { main: main, out: out, nn: median(main.map(function (p) { return nn[pts.indexOf(p)]; }).filter(function (d) { return d > 0; })) };
  }
  function extent(pts) {
    var x = { e0: Infinity, e1: -Infinity, n0: Infinity, n1: -Infinity };
    pts.forEach(function (p) { x.e0 = Math.min(x.e0, p.e); x.e1 = Math.max(x.e1, p.e); x.n0 = Math.min(x.n0, p.n); x.n1 = Math.max(x.n1, p.n); });
    return x;
  }
  /* edge arrows for far-away points: from the cluster centre toward the point, arrow at the sheet edge, label "to Pt X" */
  function outlierArrows(obj, outs, main, toPx, rect) {
    if (!outs.length) return;
    var x = extent(main), c = toPx((x.e0 + x.e1) / 2, (x.n0 + x.n1) / 2);
    var cx = (rect.x0 + rect.x1) / 2, cy = (rect.y0 + rect.y1) / 2, placed = [];
    outs.forEach(function (p) {
      var q = toPx(p.e, p.n), dx = q.x - c.x, dy = q.y - c.y, L = Math.hypot(dx, dy) || 1;
      dx /= L; dy /= L;
      var tx = dx > 0 ? (rect.x1 - 14 - cx) / dx : dx < 0 ? (rect.x0 + 14 - cx) / dx : Infinity;
      var ty = dy > 0 ? (rect.y1 - 14 - cy) / dy : dy < 0 ? (rect.y0 + 14 - cy) / dy : Infinity;
      var t = Math.min(tx, ty), ex = cx + dx * t, ey = cy + dy * t;
      // spread arrows that land close together along the edge
      for (var k = 0; k < 8 && placed.some(function (z) { return Math.hypot(z.x - ex, z.y - ey) < 46; }); k++) {
        var px = -dy, py = dx, sgn = k % 2 ? -1 : 1, step = (Math.floor(k / 2) + 1) * 48 * sgn;
        ex = cx + dx * t + px * step; ey = cy + dy * t + py * step;
        ex = Math.max(rect.x0 + 14, Math.min(rect.x1 - 14, ex)); ey = Math.max(rect.y0 + 14, Math.min(rect.y1 - 14, ey));
      }
      placed.push({ x: ex, y: ey });
      var bx = ex - dx * 34, by = ey - dy * 34, nx = -dy, ny = dx;
      obj.push({ type: "line", x1: r1(bx), y1: r1(by), x2: r1(ex), y2: r1(ey), width: 1.3, outlier: true });
      obj.push({ type: "line", x1: r1(ex), y1: r1(ey), x2: r1(ex - dx * 10 + nx * 5), y2: r1(ey - dy * 10 + ny * 5), width: 1.3, outlier: true });
      obj.push({ type: "line", x1: r1(ex), y1: r1(ey), x2: r1(ex - dx * 10 - nx * 5), y2: r1(ey - dy * 10 - ny * 5), width: 1.3, outlier: true });
      var lx = bx - dx * 6, ly = by - dy * 6;
      obj.push({ type: "text", x: r1(Math.max(rect.x0 + 4, Math.min(rect.x1 - 70, lx - (dx < -0.3 ? 60 : dx > 0.3 ? 0 : 30)))), y: r1(ly + 4), text: "to Pt " + p.pt, fontSize: 13, outlier: true });
    });
  }
  /* Liang-Barsky clip of a segment to a rectangle; null when outside */
  function clipSeg(a, b, r) {
    var t0 = 0, t1 = 1, dx = b.x - a.x, dy = b.y - a.y;
    var p = [-dx, dx, -dy, dy], q = [a.x - r.x0, r.x1 - a.x, a.y - r.y0, r.y1 - a.y];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return null; }
      else { var t = q[i] / p[i]; if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; } }
    }
    return [{ x: r1(a.x + t0 * dx), y: r1(a.y + t0 * dy) }, { x: r1(a.x + t1 * dx), y: r1(a.y + t1 * dy) }];
  }
  function clipObjs(objs, r) {
    var out = [];
    objs.forEach(function (o) {
      if (o.type === "line") { var c = clipSeg({ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, r); if (c) out.push(Object.assign({}, o, { x1: c[0].x, y1: c[0].y, x2: c[1].x, y2: c[1].y })); }
      else if (o.type === "stroke") {
        var run = [];
        for (var i = 1; i < o.points.length; i++) {
          var c2 = clipSeg(o.points[i - 1], o.points[i], r);
          if (!c2) { if (run.length > 1) out.push(Object.assign({}, o, { points: run })); run = []; continue; }
          if (!run.length) run.push(c2[0]);
          run.push(c2[1]);
        }
        if (run.length > 1) out.push(Object.assign({}, o, { points: run }));
      } else out.push(o);
    });
    return out;
  }
  function shotLabel(p, lab) {
    var code = String(p.code || "").trim().split(/\s+/)[0];
    return { label: lab ? p.pt + (code ? " " + code : "") : p.pt, code: lab ? code : "" };
  }
  function gridFeats(pts) {
    var x = extent(pts), grid = [];
    [0, 0.5, 1].forEach(function (a) { [0, 0.5, 1].forEach(function (b) { grid.push({ e: x.e0 + (x.e1 - x.e0) * a, n: x.n0 + (x.n1 - x.n0) * b }); }); });
    return grid;
  }

  /* ---- Topo (and Markout): points plotted with number and first code word, strings joined by the linework engine.
     v64: extent from the main cluster (far-away points become edge arrows), and tiled sheets with match lines plus a key
     sheet when the cluster would not fit at a readable scale. -> array of sheets ---- */
  var READABLE_PX = 30;   // wanted spacing between neighbouring points, px
  function topo(pts, o) {
    o = o || {};
    var title = o.title || "Topo Sketch";
    var sp = splitOutliers(pts), main = sp.main, outs = sp.out;
    var strings = lineStrings(pts, o);
    var m = Object.assign({ l: 70, r: 70, t: 110, b: 80 }, o.margin || {});
    if (outs.length) { m.l += 30; m.r += 30; m.b += 20; m.t += 10; }
    var f = fit(main, { maxPxPerM: 10, minSpanM: 20, margin: m });
    var tiled = sp.nn > 0 && f.s * sp.nn < READABLE_PX * 0.8 && main.length > 12;
    var sheets = [];
    var counts = { points: pts.length, outliers: outs.length, strings: strings.length };
    if (!tiled) {
      var lw = linework(strings, f.toPx), obj = lw.objects;
      var lab = main.length <= 150;
      main.forEach(function (p) {
        var q = f.toPx(p.e, p.n), L = shotLabel(p, lab);
        obj.push({ type: "symbol", kind: "shot", x: q.x, y: q.y, size: 7, labelSize: 12, label: L.label, code: L.code, pointNo: p.pt, gen: true, angle: 0 });
      });
      outlierArrows(obj, outs, main, f.toPx, f.rect);
      north(obj, f.page);
      obj.push({ type: "text", x: 24, y: 40, text: title + " (" + pts.length + " point" + (pts.length === 1 ? "" : "s") + ")", fontSize: 24, labelPinned: true, labelDx: 0, labelDy: 0 });
      counts.segments = lw.segments; counts.curves = lw.curves; counts.ids = strings.map(function (s) { return s.id; });
      sheets.push({ kind: o.kind || "topo", title: title, objects: obj, orientation: f.orientation, page: f.page, toPx: f.toPx, rect: f.rect,
        feats: gridFeats(main), avoid: main.map(function (p) { return f.toPx(p.e, p.n); }), ring: 0, counts: counts });
      return sheets;
    }
    /* tiled: choose a readable scale, split the cluster into a grid of tiles */
    var s = Math.min(10, Math.max(READABLE_PX / sp.nn, f.s));
    var x = extent(main), dE = Math.max(x.e1 - x.e0, 1), dN = Math.max(x.n1 - x.n0, 1);
    var best = null;
    ["portrait", "landscape"].forEach(function (k) {
      var pg = PAGES[k], tw = (pg.w - m.l - m.r) / s, th = (pg.h - m.t - m.b) / s;
      var cols = Math.max(1, Math.ceil(dE / tw)), rows = Math.max(1, Math.ceil(dN / th));
      if (!best || cols * rows < best.n || (cols * rows === best.n && k === f.orientation)) best = { k: k, pg: pg, tw: tw, th: th, cols: cols, rows: rows, n: cols * rows };
    });
    var pg = best.pg, tiles = [];
    // centre the grid on the cluster
    var gE0 = (x.e0 + x.e1) / 2 - best.cols * best.tw / 2, gN1 = (x.n0 + x.n1) / 2 + best.rows * best.th / 2;
    for (var r = 0; r < best.rows; r++) for (var c = 0; c < best.cols; c++) {
      var t = { e0: gE0 + c * best.tw, e1: gE0 + (c + 1) * best.tw, n1: gN1 - r * best.th, n0: gN1 - (r + 1) * best.th, r: r, c: c };
      t.pts = main.filter(function (p) { return p.e >= t.e0 && p.e <= t.e1 && p.n >= t.n0 && p.n <= t.n1; });
      if (t.pts.length) tiles.push(t);
    }
    tiles.forEach(function (t, i) { t.no = i + 2; });   // sheet 1 is the key sheet
    var total = tiles.length + 1;
    var allLw = linework(strings, function (e, n) { return { x: e, y: n }; });   // grid space, mapped per tile
    counts.segments = allLw.segments; counts.curves = allLw.curves; counts.ids = strings.map(function (st) { return st.id; });
    counts.tiles = tiles.length;
    /* key sheet */
    var fk = fit(main.concat(outs.length ? [] : []), { maxPxPerM: 4, minSpanM: 20, orientations: [best.k] });
    var ko = [];
    main.forEach(function (p) { var q = fk.toPx(p.e, p.n); ko.push({ type: "symbol", kind: "shot", x: q.x, y: q.y, size: 5, label: "", pointNo: "", angle: 0 }); });
    tiles.forEach(function (t) {
      var a = fk.toPx(t.e0, t.n1), b = fk.toPx(t.e1, t.n0);
      [[a.x, a.y, b.x, a.y], [b.x, a.y, b.x, b.y], [b.x, b.y, a.x, b.y], [a.x, b.y, a.x, a.y]].forEach(function (l) { ko.push({ type: "line", x1: l[0], y1: l[1], x2: l[2], y2: l[3], dashed: true, width: 1, ref: true }); });
      ko.push({ type: "text", x: r1((a.x + b.x) / 2 - 24), y: r1((a.y + b.y) / 2), text: "SHEET " + t.no, fontSize: 16, labelPinned: true, labelDx: 0, labelDy: 0 });
    });
    north(ko, pg);
    ko.push({ type: "text", x: 24, y: 40, text: title + " (" + pts.length + " points) - sheet 1 of " + total + ": key", fontSize: 22, labelPinned: true, labelDx: 0, labelDy: 0 });
    if (outs.length) ko.push({ type: "text", x: 24, y: pg.h - 44, text: "Far-away points shown on the sheets as arrows: " + outs.map(function (p) { return "Pt " + p.pt; }).join(", "), fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0 });
    sheets.push({ kind: o.kind || "topo", title: title + " key", objects: ko, orientation: best.k, page: pg, toPx: fk.toPx, rect: fk.rect, feats: gridFeats(main), avoid: [], ring: 0, counts: counts });
    /* tile sheets */
    tiles.forEach(function (t) {
      var ox = m.l, oy = m.t;
      var toPx = function (e, n) { return { x: r1(ox + (e - t.e0) * s), y: r1(oy + (t.n1 - n) * s) }; };
      var rect = { x0: 20, y0: 92, x1: pg.w - 20, y1: pg.h - 40 };
      var mapPt = function (q) { var g = { e: q.x, n: q.y }; return toPx(g.e, g.n); };
      var lwT = allLw.objects.map(function (ob) {
        if (ob.type === "line") { var p1 = mapPt({ x: ob.x1, y: ob.y1 }), p2 = mapPt({ x: ob.x2, y: ob.y2 }); return Object.assign({}, ob, { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }); }
        return Object.assign({}, ob, { points: ob.points.map(function (q) { return mapPt(q); }) });
      });
      var obj = clipObjs(lwT, rect);
      var lab = t.pts.length <= 150;
      t.pts.forEach(function (p) { var q = toPx(p.e, p.n), L = shotLabel(p, lab); obj.push({ type: "symbol", kind: "shot", x: q.x, y: q.y, size: 7, labelSize: 12, label: L.label, code: L.code, pointNo: p.pt, gen: true, angle: 0 }); });
      // match lines on edges shared with another tile
      var tl = toPx(t.e0, t.n1), br = toPx(t.e1, t.n0);
      function neighbour(dr, dc) { return tiles.filter(function (u) { return u.r === t.r + dr && u.c === t.c + dc; })[0]; }
      function matchLine(x1, y1, x2, y2, other, vertical) {
        obj.push({ type: "line", x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2), dashed: true, width: 1, match: true });
        /* v65: slide the label along the match line to the spot with the fewest points (and their labels) nearby */
        var LW = 150, LH = 14, best = null;
        var inside = y1 > (tl.y + br.y) / 2 ? -1 : 1;   // horizontal: side 0 = toward the tile inside
        [[0, 0.5], [0, 0.3], [0, 0.7], [0, 0.15], [0, 0.85], [1, 0.5], [1, 0.3], [1, 0.7], [1, 0.15], [1, 0.85]].forEach(function (c) {
          var f = c[1], side = c[0], ax, ay, bx, by, bw = LW, bh = LH;
          if (vertical) { ax = side ? x1 - 4 - LW : x1 + 4; ay = y1 + (y2 - y1) * f; bx = ax; by = ay - LH / 2; }
          else { ax = x1 + (x2 - x1) * f - LW / 2; ay = ((side === 0) === (inside < 0)) ? y1 - 5 - LH : y1 + 5; bx = ax; by = ay - LH; }
          var score = 0;
          obj.forEach(function (q) {
            if (q.kind !== "shot") return;
            var px0 = q.x - 8, py0 = q.y - 10, px1 = q.x + 8 + (q.label ? String(q.label).length * 6.5 : 0), py1 = q.y + 10;
            if (px0 < bx + bw + 3 && px1 > bx - 3 && py0 < by + bh + 3 && py1 > by - 3) score++;
          });
          if (!best || score < best.score) best = { score: score, x: ax, y: ay };
        });
        var tx = best.x, ty = best.y;
        obj.push({ type: "text", x: r1(tx), y: r1(ty), text: "MATCH LINE - SEE SHEET " + other.no, fontSize: 12, labelPinned: true, labelDx: 0, labelDy: 0, match: true });
      }
      var nb;
      if ((nb = neighbour(0, 1))) matchLine(br.x, tl.y, br.x, br.y, nb, true);
      if ((nb = neighbour(0, -1))) matchLine(tl.x, tl.y, tl.x, br.y, nb, true);
      if ((nb = neighbour(1, 0))) matchLine(tl.x, br.y, br.x, br.y, nb, false);
      if ((nb = neighbour(-1, 0))) matchLine(tl.x, tl.y, br.x, tl.y, nb, false);
      // arrows for far-away points that lie beyond this tile
      var mine = outs.filter(function (p) {
        var dx = p.e < t.e0 ? -1 : p.e > t.e1 ? 1 : 0, dy = p.n < t.n0 ? -1 : p.n > t.n1 ? 1 : 0;
        if (!dx && !dy) return true;
        return !neighbour(dy > 0 ? -1 : dy < 0 ? 1 : 0, dx) || (!dx || !dy ? false : !neighbour(dy > 0 ? -1 : 1, dx));
      });
      outlierArrows(obj, mine, t.pts.length ? t.pts : main, toPx, rect);
      north(obj, pg);
      obj.push({ type: "text", x: 24, y: 40, text: title + " - sheet " + t.no + " of " + total, fontSize: 22, labelPinned: true, labelDx: 0, labelDy: 0 });
      sheets.push({ kind: o.kind || "topo", title: title + " sheet " + t.no, objects: obj, orientation: best.k, page: pg, toPx: toPx, rect: rect, feats: gridFeats(t.pts), avoid: t.pts.map(function (p) { return toPx(p.e, p.n); }), ring: 0, counts: counts });
    });
    return sheets;
  }

  global.FNSketchGen = { northArrow: northArrow, upgradeNorth: upgradeNorth, PAGES: PAGES, fit: fit, controlOverview: controlOverview, monumentSheet: monumentSheet, scaleBar: scaleBar, topo: topo, splitOutliers: splitOutliers, lineStrings: lineStrings, linework: linework, LINE_CTRL_DEF: LINE_CTRL_DEF, bearing: bearing, monFromText: monFromText, wrap: wrap };
})(typeof window !== "undefined" ? window : globalThis);
