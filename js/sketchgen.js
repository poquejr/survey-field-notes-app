/* Generated sketches (v63): Control (overview + per-point detail) and Topo, built from the day's points.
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
  function north(obj, pg) {
    var nx = pg.w - 48, ny = 76;
    obj.push({ type: "line", x1: nx, y1: ny, x2: nx, y2: ny - 34, dashed: false, width: 1.3 });
    obj.push({ type: "line", x1: nx, y1: ny - 34, x2: nx - 6, y2: ny - 24, dashed: false, width: 1.3 });
    obj.push({ type: "line", x1: nx, y1: ny - 34, x2: nx + 6, y2: ny - 24, dashed: false, width: 1.3 });
    obj.push({ type: "text", x: nx - 4, y: ny - 40, text: "N", fontSize: 22 });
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

  /* ---- Control overview: every chosen control point on one sheet ---- */
  function controlOverview(ctrls, o) {
    o = o || {};
    var f = fit(ctrls, { maxPxPerM: 6, minSpanM: 30 });
    var obj = [];
    ctrls.forEach(function (c) {
      var p = f.toPx(c.e, c.n);
      obj.push({ type: "symbol", kind: monKind(c.mon), x: p.x, y: p.y, size: 14, labelSize: 16, label: c.pt + (c.mon ? " " + c.mon : ""), pointNo: c.pt, code: c.mon || "", angle: 0 });
    });
    north(obj, f.page);
    obj.push({ type: "text", x: 24, y: 40, text: "Control Sketch: overview (" + ctrls.length + " point" + (ctrls.length === 1 ? "" : "s") + ")", fontSize: 24, labelPinned: true, labelDx: 0, labelDy: 0 });
    return { kind: "control-overview", title: "Control overview", objects: obj, orientation: f.orientation, page: f.page, toPx: f.toPx, rect: { x0: 20, y0: 92, x1: f.page.w - 20, y1: f.page.h - 40 },
      feats: ctrls, avoid: ctrls.map(function (c) { return f.toPx(c.e, c.n); }), ring: 0 };
  }

  /* ---- Control detail: one point, its ties, photo and "to find it" note ----
     c: { pt, code, e, n, mon, note, photo:{ src, w, h } }, ties: [{ pt, code, e, n }], o: { unitLabel(m) -> "12.34'" } */
  function controlDetail(c, ties, o) {
    o = o || {};
    var fmt = o.fmtDist || function (m) { return m.toFixed(2) + " m"; };
    var pg = PAGES.portrait, cx = 280, cy = 300, R = 175;
    var far = ties.reduce(function (m, t) { return Math.max(m, dist(c, t)); }, 0);
    var s = Math.min(R / Math.max(far, 12), 14);
    var toPx = function (e, n) { return { x: r1(cx + (e - c.e) * s), y: r1(cy - (n - c.n) * s) }; };
    var obj = [], avoid = [{ x: cx, y: cy }];
    ties.forEach(function (t) {
      var p = toPx(t.e, t.n), L = Math.hypot(p.x - cx, p.y - cy);
      avoid.push(p);
      if (L > 20) {
        var ux = (p.x - cx) / L, uy = (p.y - cy) / L;
        obj.push({ type: "line", x1: r1(cx + ux * 12), y1: r1(cy + uy * 12), x2: r1(p.x - ux * 6), y2: r1(p.y - uy * 6), dashed: false, width: 0.8, tie: t.pt });
        var mx = (cx + p.x) / 2, my = (cy + p.y) / 2;
        obj.push({ type: "text", x: r1(mx + (-uy) * 10 - 18), y: r1(my + ux * 10 + 4), text: fmt(dist(c, t)), fontSize: 13, tie: t.pt });
      }
      obj.push({ type: "symbol", kind: "shot", x: p.x, y: p.y, size: 8, labelSize: 13, label: t.pt + (t.code ? " " + t.code : ""), pointNo: t.pt, code: t.code || "", angle: 0 });
    });
    obj.push({ type: "symbol", kind: monKind(c.mon), x: cx, y: cy, size: 16, labelSize: 17, label: c.pt + (c.mon ? " " + c.mon : ""), pointNo: c.pt, code: c.mon || "", angle: 0 });
    north(obj, pg);
    obj.push({ type: "text", x: 24, y: 40, text: "Control " + c.pt + (c.code ? " (" + c.code + ")" : ""), fontSize: 24, labelPinned: true, labelDx: 0, labelDy: 0 });
    /* bottom block: ties list, photo, "to find it" */
    var y = 532, colW = c.photo ? 40 : 66;
    if (ties.length) {
      obj.push({ type: "text", x: 24, y: y, text: "Ties (grid):", fontSize: 15, labelPinned: true, labelDx: 0, labelDy: 0 }); y += 20;
      ties.forEach(function (t) { obj.push({ type: "text", x: 24, y: y, text: "to " + t.pt + (t.code ? " " + t.code : "") + ": " + fmt(dist(c, t)) + "  " + bearing(c, t), fontSize: 14, tie: t.pt, labelPinned: true, labelDx: 0, labelDy: 0 }); y += 19; });
      y += 8;
    }
    if (c.note) {
      obj.push({ type: "text", x: 24, y: y, text: "To find it:", fontSize: 15, labelPinned: true, labelDx: 0, labelDy: 0 }); y += 20;
      wrap(c.note, colW).slice(0, 8).forEach(function (ln) { obj.push({ type: "text", x: 24, y: y, text: ln, fontSize: 14, labelPinned: true, labelDx: 0, labelDy: 0 }); y += 19; });
    }
    if (c.photo && c.photo.src) {
      var w = 200, h = Math.round(w * (c.photo.h / c.photo.w || 0.75));
      if (h > 200) { w = Math.round(w * 200 / h); h = 200; }
      obj.push({ type: "image", x: pg.w - 24 - w, y: 520, w: w, h: h, src: c.photo.src, caption: c.pt });
    }
    return { kind: "control-detail", title: "Control " + c.pt, objects: obj, orientation: "portrait", page: pg, toPx: toPx,
      rect: { x0: 20, y0: 92, x1: pg.w - 20, y1: 505 }, noteY: pg.h - 12, feats: [c], avoid: avoid, ring: 45 };
  }

  /* nearest shot features for ties: not the control itself, not another control, within maxM, nearest first */
  function nearestTies(c, pts, n, maxM, skip) {
    return pts.filter(function (p) { return p !== c && !(skip && skip(p)) && isFinite(p.e) && isFinite(p.n) && dist(c, p) > 0.15 && dist(c, p) <= (maxM || 60); })
      .sort(function (a, b) { return dist(c, a) - dist(c, b); }).slice(0, n || 3);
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

  /* ---- Topo (and Markout): every point plotted with number and code, strings joined by the linework engine ---- */
  function topo(pts, o) {
    o = o || {};
    var f = fit(pts, { maxPxPerM: 10, minSpanM: 20 });
    var strings = lineStrings(pts, o);
    var lw = linework(strings, f.toPx), obj = lw.objects;
    var lab = pts.length <= 150;
    pts.forEach(function (p) {
      var q = f.toPx(p.e, p.n);
      obj.push({ type: "symbol", kind: "shot", x: q.x, y: q.y, size: 7, labelSize: 12, label: lab ? p.pt + (p.code ? " " + p.code : "") : p.pt, pointNo: p.pt, code: lab ? (p.code || "") : "", angle: 0 });
    });
    north(obj, f.page);
    var title = o.title || "Topo Sketch";
    obj.push({ type: "text", x: 24, y: 40, text: title + " (" + pts.length + " point" + (pts.length === 1 ? "" : "s") + ")", fontSize: 24, labelPinned: true, labelDx: 0, labelDy: 0 });
    var e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    pts.forEach(function (p) { e0 = Math.min(e0, p.e); e1 = Math.max(e1, p.e); n0 = Math.min(n0, p.n); n1 = Math.max(n1, p.n); });
    var grid = [];
    [0, 0.5, 1].forEach(function (a) { [0, 0.5, 1].forEach(function (b) { grid.push({ e: e0 + (e1 - e0) * a, n: n0 + (n1 - n0) * b }); }); });
    return { kind: o.kind || "topo", title: title, objects: obj, orientation: f.orientation, page: f.page, toPx: f.toPx, rect: { x0: 20, y0: 92, x1: f.page.w - 20, y1: f.page.h - 40 },
      feats: grid, avoid: pts.map(function (p) { return f.toPx(p.e, p.n); }), ring: 0,
      counts: { points: pts.length, strings: strings.length, segments: lw.segments, curves: lw.curves, ids: strings.map(function (s) { return s.id; }) } };
  }

  global.FNSketchGen = { PAGES: PAGES, fit: fit, controlOverview: controlOverview, controlDetail: controlDetail, nearestTies: nearestTies, topo: topo, lineStrings: lineStrings, linework: linework, LINE_CTRL_DEF: LINE_CTRL_DEF, bearing: bearing, monFromText: monFromText, wrap: wrap };
})(typeof window !== "undefined" ? window : globalThis);
