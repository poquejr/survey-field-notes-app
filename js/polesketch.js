/* Pole Sketch (v56): builds sketch sheets for a pole line from imported JobXML points.
   Pure logic, no DOM. Every number comes from the file; nothing is invented. */
(function (global) {
  "use strict";

  /* ---- the one small table that decides what a point is. Add codes here (for example from a codebook preset). ---- */
  var RULES = {
    /* (the pole / anchor / new code lists are DEFAULT_CODES below, editable in the dialog) */
    /* a NEW / PROPOSED point with no ECPP / ECGY is still a new pole when it carries a pole number (P838253) or a pole-setting word.
       "NEW PROPOSED INTERSET" (an intermediate pole to be set) is read as an unnumbered new pole; any other NEW PROPOSED text is not drawn. */
    newPoleHint: [/(^|[^A-Z0-9])P\s?\d{4,}/i, /INTER-?\s?SET/i],
    /* pole number as written in the file: P838253, P2390668627, "P 237230" (never made up) */
    poleNoToken: /(?:^|[^A-Z0-9])(P)\s?(\d{4,})/i,
    /* "ECGY CPN70010": the anchor's connected pole is point 70010 */
    connectedPole: /(?:^|[^A-Z0-9])CPN\s*[-:#]?\s*([A-Z0-9][A-Z0-9-]*)/i
  };
  /* sheets */
  var POLES_PER_SHEET = 4;      /* poles drawn on one sheet; the last pole repeats as the first on the next sheet */
  var MAX_ANCHOR_REACH_M = 100; /* an anchor farther than this from every pole is not attached (and not drawn) */
  var STREETS_PER_SHEET = 3;
  var PAGES = { portrait: { w: 560, h: 800 }, landscape: { w: 800, h: 560 } };
  var MARGIN = { l: 90, r: 90, t: 96, b: 70 };
  var MAX_PX_PER_M = 14;
  var POLE_SIZE_BASE = 18;
  var POLE_SCALE = 0.75 * 0.75; /* v57: 3/4 of the old size; v59: another 3/4 (about 10.1 px; labels keep their old size) */
  var POLE_SIZE_V59 = Math.round(POLE_SIZE_BASE * POLE_SCALE * 10) / 10; /* 10.1 px (v59) */
  var POLE_SIZE = Math.round(POLE_SIZE_V59 * 0.7 * 100) / 100; /* v71: another 30% smaller: 10.1 -> 7.07 px; labels keep labelSize 18 */
  var ANCHOR_SIZE = Math.round(POLE_SIZE_V59 * 0.5 * 100) / 100; /* v71: anchor U ends half of their v59 size: 10.1 -> 5.05 (not tied to the pole size any more) */
  var POLE_RADIUS = POLE_SIZE * 0.85;          /* drawn radius of a pole circle */
  var CROWD_PX = 3 * POLE_RADIUS;              /* v57: poles whose drawn spots are closer than about 1.5 symbol widths are pulled apart */
  var POLE_INSET = Math.round(Math.round(16 * POLE_SCALE) * 0.7 * 10) / 10;   /* span ends stop at the pole circle: 16 old, 12 in v57, 9 in v59, 6.3 in v71 */
  var MIN_GUY_PX = 48;          /* a guy shorter than this on the page would hide behind its pole, so it is drawn this long, in the true direction */

  function anyMatch(list, s) { for (var i = 0; i < list.length; i++) if (list[i].test(s)) return true; return false; }

  /* ---- the four code lists (editable in the Create Pole Sketch dialog, "Codes"). Each is one or more codes / words, comma-separated, matched as whole words
     (PROP does not match PROPERTY), case-insensitive. The defaults are the built-in behaviour:
       existing pole = ECPP or POLE, existing anchor = ECGY, and NEW / PROPOSED / PROP are "new" markers.
     A word in New pole / New anchor that is NEW, PROPOSED or PROP is a marker (it makes a pole or anchor new). Any other word there is a full code
     that is itself a new pole / new anchor (for example NPP, NGUY). ---- */
  var DEFAULT_CODES = { exPole: "ECPP, POLE", newPole: "NEW, PROPOSED, PROP", exAnchor: "ECGY", newAnchor: "NEW, PROPOSED, PROP" };
  var MARKER_WORDS = { NEW: 1, PROPOSED: 1, PROP: 1 };
  var CODES = null, COMPILED = null;
  function splitCodes(str) {
    var seen = {}, out = [];
    String(str == null ? "" : str).split(/[,;\n]/).forEach(function (w) {
      w = w.replace(/\s+/g, " ").trim();
      if (!w || seen[w.toUpperCase()]) return;
      seen[w.toUpperCase()] = 1; out.push(w);
    });
    return out;
  }
  function wordRx(w) {
    var esc = w.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/ /g, "\\s+");
    return new RegExp("(^|[^A-Z])" + esc + "(?![A-Z])", "i");
  }
  function normCodes(c) {
    var out = {};
    ["exPole", "newPole", "exAnchor", "newAnchor"].forEach(function (k) {
      out[k] = (c && typeof c[k] === "string") ? splitCodes(c[k]).join(", ") : DEFAULT_CODES[k];
    });
    return out;
  }
  function setCodes(c) {
    CODES = normCodes(c);
    var exP = splitCodes(CODES.exPole), exA = splitCodes(CODES.exAnchor);
    var nP = splitCodes(CODES.newPole), nA = splitCodes(CODES.newAnchor);
    var markers = [], newP = [], newA = [];
    nP.concat(nA).forEach(function (w) { if (MARKER_WORDS[w.toUpperCase()] && markers.indexOf(w.toUpperCase()) < 0) markers.push(w.toUpperCase()); });
    nP.forEach(function (w) { if (!MARKER_WORDS[w.toUpperCase()]) newP.push(w); });
    nA.forEach(function (w) { if (!MARKER_WORDS[w.toUpperCase()]) newA.push(w); });
    COMPILED = {
      exPole: exP.map(wordRx), newPole: newP.map(wordRx), exAnchor: exA.map(wordRx), newAnchor: newA.map(wordRx),
      markers: markers.map(wordRx),
      poleWords: exP.concat(newP), markerWords: markers
    };
    return CODES;
  }
  function getCodes() { return Object.assign({}, CODES); }
  function codesAreDefault(c) {
    var n = normCodes(c || CODES);
    return Object.keys(DEFAULT_CODES).every(function (k) { return n[k].toUpperCase() === DEFAULT_CODES[k].toUpperCase(); });
  }
  setCodes(DEFAULT_CODES);

  /* which of the four lists a text matches: returns { kind, isNew } or null (isNew only from a full new code; markers are checked separately) */
  function kindIn(text) {
    var C = COMPILED;
    if (anyMatch(C.newAnchor, text)) return { kind: "anchor", isNew: true };
    if (anyMatch(C.exAnchor, text)) return { kind: "anchor", isNew: false };
    if (anyMatch(C.newPole, text)) return { kind: "pole", isNew: true };
    if (anyMatch(C.exPole, text)) return { kind: "pole", isNew: false };
    return null;
  }

  /* -> { kind: "pole"|"anchor"|null, isNew, poleNo, cpn, newOther } */
  function classify(pt) {
    var C = COMPILED;
    var code = String((pt && pt.code) || "");
    var desc = String((pt && pt.desc) || "");
    var both = code + " " + desc;
    var hit = kindIn(code) || kindIn(desc);
    var kind = hit ? hit.kind : null;
    var isNew = (hit && hit.isNew) || anyMatch(C.markers, both);
    if (!kind && isNew) {
      if (anyMatch(RULES.newPoleHint, both)) kind = "pole";
      else return { kind: null, isNew: true, poleNo: "", cpn: "", newOther: true };
    }
    if (!kind) return { kind: null, isNew: false, poleNo: "", cpn: "", newOther: false };
    var poleNo = "", cpn = "";
    if (kind === "pole") {
      /* a pole number only when the file says one: P838253 / P2390668627, "POLE 12345", "POLE NO. 12345", "POLE #12345",
         or digits right after a pole code in the code ("ECPP 12345"). Never made up. */
      var t = both.match(RULES.poleNoToken);
      if (t) poleNo = t[1].toUpperCase() + t[2];
      else {
        var m = desc.match(/(?:^|[^A-Z])POLE\s*(?:NO\.?|NUMBER|#)?\s*[:#-]?\s*([A-Z]?\d[A-Z0-9-]*)/i);
        if (!m) {
          var stripped = code;
          C.markerWords.forEach(function (w) { stripped = stripped.replace(new RegExp("(^|[^A-Z])" + w + "(?![A-Z])", "ig"), "$1 "); });
          for (var wi = 0; wi < C.poleWords.length && !m; wi++) {
            var w = C.poleWords[wi].replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/ /g, "\\s+");
            m = stripped.match(new RegExp("(?:^|[^A-Z])" + w + "[\\s:#-]*([A-Z]?\\d[A-Z0-9-]*)", "i"));
          }
        }
        if (m) poleNo = m[1];
      }
    } else {
      var c = both.match(RULES.connectedPole);
      if (c) cpn = c[1];
    }
    return { kind: kind, isNew: isNew, poleNo: poleNo, cpn: cpn, newOther: false };
  }

  function dist(a, b) { return Math.hypot(a.e - b.e, a.n - b.n); }

  function pathLength(list) { var s = 0; for (var i = 1; i < list.length; i++) s += dist(list[i - 1], list[i]); return s; }

  /* Nearest-neighbour chain from one end of the line. Point numbers are not used: new and existing poles are numbered
     from different ranges, so number order is not line order. The end is the pole farthest from the centroid
     (and the pole farthest from that one); both ends are tried and the shorter path wins. Result runs west to east. */
  function chain(poles) {
    var n = poles.length;
    if (n < 2) return poles.slice();
    var cx = 0, cy = 0;
    poles.forEach(function (p) { cx += p.e; cy += p.n; });
    cx /= n; cy /= n;
    function far(from, skip) {
      var best = null, bd = -1;
      poles.forEach(function (p) { var d = Math.hypot(p.e - from.e, p.n - from.n); if (d > bd) { bd = d; best = p; } });
      return best;
    }
    var endA = far({ e: cx, n: cy });
    var endB = far(endA);
    function walk(start) {
      var left = poles.slice(), out = [];
      var cur = start;
      left.splice(left.indexOf(cur), 1); out.push(cur);
      while (left.length) {
        var bi = 0, bd = Infinity;
        for (var i = 0; i < left.length; i++) { var d = dist(cur, left[i]); if (d < bd) { bd = d; bi = i; } }
        cur = left.splice(bi, 1)[0]; out.push(cur);
      }
      return out;
    }
    var a = walk(endA), b = walk(endB);
    var best = pathLength(b) < pathLength(a) ? b : a;
    if (best[best.length - 1].e < best[0].e) best = best.slice().reverse();
    return best;
  }

  /* consecutive groups of `per` poles; the last pole of a group starts the next one */
  function splitSheets(list, per) {
    per = Math.max(2, per || POLES_PER_SHEET);
    var out = [];
    if (list.length <= per) return [list.slice()];
    for (var s = 0; s < list.length - 1; s += per - 1) out.push(list.slice(s, s + per));
    return out;
  }

  /* split the file's points into poles / anchors / others */
  function sort(points) {
    var seen = {}, poles = [], anchors = [], other = 0, noCoord = 0, newOther = 0;
    /* a name can appear several times in a job file; the last record that has coordinates wins */
    var byName = {}, order = [];
    (points || []).forEach(function (p) {
      var name = String(p.pt || p.name || "").trim();
      if (!name) return;
      var e = parseFloat(p.e), n = parseFloat(p.n);
      var has = isFinite(e) && isFinite(n) && String(p.e) !== "" && String(p.n) !== "";
      if (!has) { if (!byName[name]) { byName[name] = { rec: p, has: false }; order.push(name); } return; }
      if (!byName[name]) order.push(name);
      byName[name] = { rec: p, has: true, e: e, n: n };
    });
    order.forEach(function (name) {
      var r = byName[name];
      var c = classify(r.rec);
      if (!c.kind) { other++; if (c.newOther) newOther++; return; }
      if (!r.has) { noCoord++; return; }
      var item = { name: name, e: r.e, n: r.n, code: String(r.rec.code || ""), desc: String(r.rec.desc || ""), isNew: c.isNew, poleNo: c.poleNo, cpn: c.cpn };
      (c.kind === "pole" ? poles : anchors).push(item);
    });
    return { poles: poles, anchors: anchors, other: other, noCoord: noCoord, newOther: newOther };
  }

  /* ---- geometry helpers (sheet pixels) ---- */
  function segInter(a, b, c, d) {
    var r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
    var den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-9) return null;
    var t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    var u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return { x: a.x + t * r.x, y: a.y + t * r.y };
  }
  function nearOnSeg(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    var q = { x: a.x + t * dx, y: a.y + t * dy };
    return { x: q.x, y: q.y, d: Math.hypot(p.x - q.x, p.y - q.y) };
  }
  function clipSeg(a, b, r) {
    var t0 = 0, t1 = 1, dx = b.x - a.x, dy = b.y - a.y;
    function edge(p, q) {
      if (p === 0) return q >= 0;
      var t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
      return true;
    }
    if (edge(-dx, a.x - r.x0) && edge(dx, r.x1 - a.x) && edge(-dy, a.y - r.y0) && edge(dy, r.y1 - a.y)) {
      return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }];
    }
    return null;
  }
  function r1(v) { return Math.round(v * 10) / 10; }

  /* ---- plan the sheets: which poles, which anchors, scale, page ---- */
  function plan(points, opts) {
    opts = opts || {};
    var per = opts.polesPerSheet || POLES_PER_SHEET;
    var sorted = sort(points);
    var res = { counts: { poles: sorted.poles.length, newPoles: 0, anchors: sorted.anchors.length, newAnchors: 0, other: sorted.other, newOther: sorted.newOther, noCoord: sorted.noCoord, anchorsUnattached: 0, anchorsByCpn: 0 }, sheets: [], chain: [] };
    sorted.poles.forEach(function (p) { if (p.isNew) res.counts.newPoles++; });
    sorted.anchors.forEach(function (a) { if (a.isNew) res.counts.newAnchors++; });
    if (!sorted.poles.length) return res;
    var line = chain(sorted.poles);
    res.chain = line;
    var groups = splitSheets(line, per);
    /* each anchor goes with its nearest pole, drawn on the first sheet that pole appears on */
    var firstSheet = {};
    groups.forEach(function (g, gi) { g.forEach(function (p) { if (firstSheet[p.name] == null) firstSheet[p.name] = gi; }); });
    var anchorsBySheet = groups.map(function () { return []; });
    var poleByName = {};
    line.forEach(function (p) { poleByName[String(p.name).toLowerCase()] = p; });
    sorted.anchors.forEach(function (a) {
      var best = null, bd = Infinity, byCpn = false;
      /* "CPN<pt>" in the code names the connected pole; use it when that pole is in the line, otherwise the nearest pole */
      if (a.cpn && poleByName[String(a.cpn).toLowerCase()]) { best = poleByName[String(a.cpn).toLowerCase()]; bd = dist(a, best); byCpn = true; }
      else line.forEach(function (p) { var d = dist(a, p); if (d < bd) { bd = d; best = p; } });
      if (!best || bd > MAX_ANCHOR_REACH_M) { res.counts.anchorsUnattached++; return; }
      if (byCpn) res.counts.anchorsByCpn++;
      anchorsBySheet[firstSheet[best.name]].push({ a: a, pole: best });
    });
    groups.forEach(function (g, gi) {
      var feats = g.map(function (p) { return { e: p.e, n: p.n }; });
      anchorsBySheet[gi].forEach(function (x) { feats.push({ e: x.a.e, n: x.a.n }); });
      var e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
      feats.forEach(function (f) { e0 = Math.min(e0, f.e); e1 = Math.max(e1, f.e); n0 = Math.min(n0, f.n); n1 = Math.max(n1, f.n); });
      var dE = Math.max(e1 - e0, 1), dN = Math.max(n1 - n0, 1);
      var best = null;
      ["portrait", "landscape"].forEach(function (o) {
        var pg = PAGES[o];
        var s = Math.min((pg.w - MARGIN.l - MARGIN.r) / dE, (pg.h - MARGIN.t - MARGIN.b) / dN, MAX_PX_PER_M);
        if (!best || s > best.s * 1.05) best = { o: o, s: s };
      });
      var pg = PAGES[best.o];
      var cxE = (e0 + e1) / 2, cxN = (n0 + n1) / 2;
      var ox = MARGIN.l + (pg.w - MARGIN.l - MARGIN.r) / 2, oy = MARGIN.t + (pg.h - MARGIN.t - MARGIN.b) / 2;
      res.sheets.push({
        index: gi, total: groups.length, poles: g, anchors: anchorsBySheet[gi],
        orientation: best.o, page: pg, scale: best.s,
        grid: { e0: e0, e1: e1, n0: n0, n1: n1 },
        line: line, /* v71: the whole pole line in line order, so a sheet can continue the existing line toward an off-sheet existing pole */
        toPx: function (e, n) { return { x: r1(ox + (e - cxE) * best.s), y: r1(oy - (n - cxN) * best.s) }; },
        toGrid: function (x, y) { return { e: cxE + (x - ox) / best.s, n: cxN - (y - oy) / best.s }; },
        objects: []
      });
    });
    res.sheets.forEach(function (sh) { build(sh, res.sheets); });
    return res;
  }

  /* v57: schematic de-overlap. Poles whose true spots are closer than about 1.5 symbol widths are moved apart on the sheet only:
     along the perpendicular of the pole line, existing poles to the left of the direction of travel and new poles to the right;
     poles of the same kind that are still crowded are spread along the line. Stored point coordinates are never changed.
     -> [{ t: true px, d: drawn px }] parallel to pts */
  /* distance from point c to segment ab */
  function segDist(c, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    var t = L2 ? ((c.x - a.x) * dx + (c.y - a.y) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(c.x - (a.x + t * dx), c.y - (a.y + t * dy));
  }
  function segHitsSeg(a, b, c, d) {
    function cr(o, p, q) { return (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x); }
    var d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function segHitsBox(a, b, box, pad) {
    var x0 = box.x - pad, y0 = box.y - pad, x1 = box.x + box.w + pad, y1 = box.y + box.h + pad;
    function inside(p) { return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1; }
    if (inside(a) || inside(b)) return true;
    var c = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    for (var i = 0; i < 4; i++) if (segHitsSeg(a, b, c[i], c[(i + 1) % 4])) return true;
    return false;
  }
  /* rough label size for the stacked "Pt …" / "Pole …" annotation (pole label font is the old 18 px symbol's) */
  function labelBoxFor(p, at) {
    var lines = 1 + (p.poleNo ? 1 : 0);
    var pfx = p.isNew ? "NEW " : "EX ";
    var chars = Math.max(("# " + p.name).length, p.poleNo ? (pfx + p.poleNo).length : 0);
    var w = chars * 7.6 + 6, h = lines * 18;
    var r = POLE_RADIUS + 2;
    return { x: at.x + r + 8, y: at.y - h / 2, w: w, h: h };
  }

  function spreadPoles(pts, sh) {
    var n = pts.length, i, j;
    var res = pts.map(function (q) { return { t: { x: q.xy.x, y: q.xy.y }, d: { x: q.xy.x, y: q.xy.y } }; });
    if (n < 2) return res;
    var parent = pts.map(function (_, k) { return k; });
    function find(k) { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; }
    function near(p1, p2) { return Math.hypot(pts[p1].xy.x - pts[p2].xy.x, pts[p1].xy.y - pts[p2].xy.y) < CROWD_PX; }
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      if (!near(i, j) || find(i) === find(j)) continue;
      var gi = [], gj = [], ok = true;
      for (var m = 0; m < n; m++) { if (find(m) === find(i)) gi.push(m); else if (find(m) === find(j)) gj.push(m); }
      gi.forEach(function (x) { gj.forEach(function (y) { if (!near(x, y)) ok = false; }); });
      if (ok) parent[find(i)] = find(j);
    }
    var groups = {};
    for (i = 0; i < n; i++) { var r = find(i); (groups[r] = groups[r] || []).push(i); }
    var clusters = [];
    Object.keys(groups).forEach(function (k) {
      var idx = groups[k].sort(function (a, b) { return a - b; });
      if (idx.length < 2) return;
      var f = idx[0], l = idx[idx.length - 1];
      var a = f > 0 ? f - 1 : f, b = l < n - 1 ? l + 1 : l;
      var dx = pts[b].xy.x - pts[a].xy.x, dy = pts[b].xy.y - pts[a].xy.y, L = Math.hypot(dx, dy);
      var u = L > 1 ? { x: dx / L, y: dy / L } : { x: 0, y: -1 };   /* direction of travel (north when unknown) */
      var v = { x: u.y, y: -u.x };                                    /* left of travel */
      var cx = 0, cy = 0;
      idx.forEach(function (m) { cx += pts[m].xy.x; cy += pts[m].xy.y; });
      cx /= idx.length; cy /= idx.length;
      var ex = [], nw = [];
      idx.forEach(function (m) { (pts[m].p.isNew ? nw : ex).push(m); });
      function alongOf(m) { return (pts[m].xy.x - cx) * u.x + (pts[m].xy.y - cy) * u.y; }
      ex.sort(function (p1, p2) { return alongOf(p1) - alongOf(p2); });
      nw.sort(function (p1, p2) { return alongOf(p1) - alongOf(p2); });
      clusters.push({ idx: idx, u: u, v: v, cx: cx, cy: cy, ex: ex, nw: nw, apart: !!(ex.length && nw.length) });
    });

    /* anchor guy geometry (same rule as build): from the pole as drawn to the anchor, at least MIN_GUY_PX long */
    function guySeg(x, poleAt) {
      var axy = sh.toPx(x.a.e, x.a.n);
      var gl = Math.hypot(axy.x - poleAt.x, axy.y - poleAt.y);
      if (gl < 0.5) return null;
      if (gl < MIN_GUY_PX) axy = { x: poleAt.x + (axy.x - poleAt.x) / gl * MIN_GUY_PX, y: poleAt.y + (axy.y - poleAt.y) / gl * MIN_GUY_PX };
      return { a: poleAt, b: axy, pole: String(x.pole.name) };
    }
    function obstacles(excludePoleName) {
      var segs = [], k;
      /* v71: span obstacles are the existing-to-existing spans actually drawn (including continuations off the sheet) */
      existingSpans(sh || { poles: pts.map(function (q) { return q.p; }) }, pts, function (k) { return res[k].d; }).forEach(function (sp) {
        segs.push({ a: sp.a, b: sp.b, spanEnds: sp.ends });
      });
      if (sh && sh.anchors) sh.anchors.forEach(function (x) {
        var pd = null;
        for (var q = 0; q < n; q++) if (String(pts[q].p.name) === String(x.pole.name)) pd = res[q].d;
        if (!pd) pd = sh.toPx(x.pole.e, x.pole.n);
        var g = guySeg(x, pd);
        if (g) segs.push(g);
      });
      return segs;
    }
    /* how badly a drawn pole (symbol + its label) sits on lines that are not its own */
    function penalty(m) {
      var p = pts[m].p, at = res[m].d, pen = 0;
      var lb = labelBoxFor(p, at);
      obstacles().forEach(function (sg) {
        if (sg.spanEnds && sg.spanEnds.indexOf(String(p.name)) >= 0) return;
        if (sg.spanEnds && p.isNew) return;   /* v71: a new pole is not moved off the existing line */
        if (sg.pole && sg.pole === String(p.name)) return;
        var d = segDist(at, sg.a, sg.b);
        if (d < POLE_RADIUS + 4) pen += 10 + (POLE_RADIUS + 4 - d);
        if (segHitsBox(sg.a, sg.b, lb, 3)) pen += 6;
      });
      return pen;
    }
    function apply(c, flip, fEx, fNw, aEx, aNw) {
      function place(list, side, dist, alongShift) {
        var alongs = list.map(function (m) { return (pts[m].xy.x - c.cx) * c.u.x + (pts[m].xy.y - c.cy) * c.u.y; });
        for (var q = 1; q < alongs.length; q++) if (alongs[q] - alongs[q - 1] < CROWD_PX) alongs[q] = alongs[q - 1] + CROWD_PX;
        if (alongs.length > 1) {
          var shift = 0;
          alongs.forEach(function (x) { shift += x; });
          shift /= alongs.length;
          alongs = alongs.map(function (x) { return x - shift; });
        }
        list.forEach(function (m, q) {
          var off = c.apart ? side * dist : 0;
          var al = alongs[q] + (alongShift || 0);
          res[m].d = { x: r1(c.cx + al * c.u.x + off * c.v.x), y: r1(c.cy + al * c.u.y + off * c.v.y) };
        });
      }
      var sEx = flip ? -1 : 1, sNw = flip ? 1 : -1;
      place(c.ex, sEx, fEx, aEx);
      place(c.nw, sNw, fNw, aNw);
    }
    var half = CROWD_PX / 2;
    clusters.forEach(function (c) {
      if (c.apart) return;   /* v71: existing + new handled below (existing stays, new shifts along its true direction) */
      /* candidates: normal sides (existing left, new right), swapped sides, then further out, then shifted along the line */
      var cands = [];
      [false, true].forEach(function (flip) {
        [1, 1.5, 2].forEach(function (k) {
          [0, CROWD_PX * 0.6, -CROWD_PX * 0.6].forEach(function (al) {
            cands.push({ flip: flip, k: k, al: al });
          });
        });
      });
      var best = null;
      cands.forEach(function (cd, ci) {
        apply(c, cd.flip, half * cd.k, half * cd.k, cd.al, cd.al);
        var pen = 0;
        c.idx.forEach(function (m) { pen += penalty(m); });
        /* poles in the cluster must stay apart from each other */
        for (var x = 0; x < c.idx.length; x++) for (var y = x + 1; y < c.idx.length; y++) {
          var dd = Math.hypot(res[c.idx[x]].d.x - res[c.idx[y]].d.x, res[c.idx[x]].d.y - res[c.idx[y]].d.y);
          if (dd < CROWD_PX - 1) pen += 8 + (CROWD_PX - dd);
        }
        var cost = pen * 100 + (cd.flip ? 3 : 0) + (cd.k - 1) * 2 + Math.abs(cd.al) / CROWD_PX + ci * 0.001;
        if (!best || cost < best.cost) best = { cost: cost, cd: cd };
      });
      apply(c, best.cd.flip, half * best.cd.k, half * best.cd.k, best.cd.al, best.cd.al);
    });
    /* v58: a pole that was not moved by the crowd logic can still sit on another pole's guy (or a span). Nudge it
       perpendicular to that line, to whichever side is clear, keeping it apart from the other poles. */
    for (var pass = 0; pass < 3; pass++) {
      var movedAny = false;
      for (var m = 0; m < n; m++) {
        if (penalty(m) <= 0) continue;
        var segs = obstacles().filter(function (sg) {
          if (sg.spanEnds && sg.spanEnds.indexOf(String(pts[m].p.name)) >= 0) return false;
          if (sg.spanEnds && pts[m].p.isNew) return false;
          if (sg.pole && sg.pole === String(pts[m].p.name)) return false;
          return segDist(res[m].d, sg.a, sg.b) < POLE_RADIUS + 4 || segHitsBox(sg.a, sg.b, labelBoxFor(pts[m].p, res[m].d), 3);
        });
        if (!segs.length) continue;
        var sg = segs[0];
        var ldx = sg.b.x - sg.a.x, ldy = sg.b.y - sg.a.y, ll = Math.hypot(ldx, ldy) || 1;
        var nrm = { x: -ldy / ll, y: ldx / ll };
        var orig = { x: res[m].d.x, y: res[m].d.y };
        var bestC = null;
        [1, -1].forEach(function (side) {
          [1, 1.5, 2, 2.5].forEach(function (k) {
            var d = (POLE_RADIUS + 8) * k;
            res[m].d = { x: r1(orig.x + side * d * nrm.x), y: r1(orig.y + side * d * nrm.y) };
            var pen = penalty(m);
            for (var q = 0; q < n; q++) {
              if (q === m) continue;
              var dd = Math.hypot(res[q].d.x - res[m].d.x, res[q].d.y - res[m].d.y);
              if (dd < CROWD_PX - 1) pen += 8 + (CROWD_PX - dd);
            }
            var cost = pen * 100 + k;
            if (!bestC || cost < bestC.cost) bestC = { cost: cost, d: { x: res[m].d.x, y: res[m].d.y } };
          });
        });
        res[m].d = bestC ? bestC.d : orig;
        movedAny = true;
      }
      if (!movedAny) break;
    }
    separateNewFromExisting(pts, res, sh);
    return res;
  }

  /* v71: existing pole + new pole close together. The existing pole stays on its true spot. Each new pole whose true spot is
     closer than CLOSE_EN_PX to an existing pole is shifted, on the sheet only, along the direction from that existing pole to the
     new pole (the direction the new pole actually lies in), until the two drawn symbols are SEP_EN_PX apart centre to centre, so
     both circles are complete with a small gap. If that spot would put the new symbol on another pole's symbol, it slides further
     along the same direction. Stored coordinates never change. Poles of the same kind keep the v57 / v58 behaviour. */
  var CLOSE_EN_PX = CROWD_PX;           /* "close / crowded": same distance as v57, scaled with the symbol (about 1.5 symbol widths) */
  var SEP_EN_PX = 2 * POLE_RADIUS + 4;  /* drawn centres at least this far apart: the circles do not touch */
  function separateNewFromExisting(pts, res, sh) {
    var n = pts.length, i, j;
    var ex = [], nw = [];
    for (i = 0; i < n; i++) (pts[i].p.isNew ? nw : ex).push(i);
    if (!ex.length || !nw.length) return;
    function td(a, b) { return Math.hypot(res[a].t.x - res[b].t.x, res[a].t.y - res[b].t.y); }
    var pinned = {};
    nw.forEach(function (b) { ex.forEach(function (a) { if (td(a, b) < CLOSE_EN_PX) pinned[a] = true; }); });
    var pinnedKeys = Object.keys(pinned);
    if (!pinnedKeys.length) return;
    /* the existing pole stays in place (undo any v57 / v58 schematic move) */
    pinnedKeys.forEach(function (a) { res[a].d = { x: res[a].t.x, y: res[a].t.y }; });
    function clearOfOthers(j, at) {
      for (var k = 0; k < n; k++) {
        if (k === j) continue;
        if (Math.hypot(at.x - res[k].d.x, at.y - res[k].d.y) < SEP_EN_PX - 0.2) return false;
      }
      return true;
    }
    for (var pass = 0; pass < 3; pass++) {
      var changed = false;
      nw.forEach(function (b) {
        var near = -1, nd = Infinity;
        ex.forEach(function (a) { var d = td(a, b); if (d < CLOSE_EN_PX && d < nd) { nd = d; near = a; } });
        if (near < 0) return;
        var E = res[near].t, T = res[b].t;
        var ux, uy;
        if (nd < 0.5) {
          /* same spot: the data gives no direction; push the new pole along the pole line */
          var a0 = b > 0 ? b - 1 : b, b0 = b < n - 1 ? b + 1 : b;
          ux = res[b0].t.x - res[a0].t.x; uy = res[b0].t.y - res[a0].t.y;
          var ll = Math.hypot(ux, uy);
          if (ll < 0.5) { ux = 1; uy = 0; ll = 1; }
          ux /= ll; uy /= ll;
        } else { ux = (T.x - E.x) / nd; uy = (T.y - E.y) / nd; }
        /* keep a shift the earlier logic already gave only if it lies further out along the same direction and is clear */
        var cur = res[b].d;
        var along = (cur.x - E.x) * ux + (cur.y - E.y) * uy;
        var offRay = Math.hypot(cur.x - (E.x + along * ux), cur.y - (E.y + along * uy));
        var start = Math.max(nd, SEP_EN_PX);
        if (offRay < 1 && along >= start && clearOfOthers(b, cur)) {
          var okAll = true;
          ex.forEach(function (a) { if (td(a, b) < CLOSE_EN_PX && Math.hypot(cur.x - res[a].d.x, cur.y - res[a].d.y) < SEP_EN_PX - 0.2) okAll = false; });
          if (okAll) return;
        }
        var at = null;
        for (var step = 0; step < 60; step++) {
          var t = start + step * 2;
          var c = { x: r1(E.x + t * ux), y: r1(E.y + t * uy) };
          var ok = clearOfOthers(b, c);
          ex.forEach(function (a) { if (Math.hypot(c.x - res[a].d.x, c.y - res[a].d.y) < SEP_EN_PX - 0.2) ok = false; });
          if (ok) { at = c; break; }
        }
        if (!at) at = { x: r1(E.x + start * ux), y: r1(E.y + start * uy) };
        if (Math.hypot(at.x - cur.x, at.y - cur.y) > 0.05) changed = true;
        res[b].d = at;
      });
      if (!changed) break;
    }
    void sh;
  }

  /* v71 (Gabriel, Dec 16 2026: "when there are new poles and existing poles lets keep the existing lines connected not to the new
     since these are not yet connected just proposed"): span lines join consecutive EXISTING poles along the line, skipping new poles
     that sit between them. No span touches a new pole. When the previous / next existing pole of an existing pole on the sheet is not
     on that sheet, the dashed existing line continues from the drawn existing pole toward that off-sheet existing pole (its true
     coordinates through the sheet's toPx) and is clipped to the sheet edge. Existing spans stay dashed, width 1.3, stop at the pole
     circle (POLE_INSET). Returns [{ a, b, ends: [name, name|null], cont }] in sheet px; a / b are the drawn line ends. */
  function existingSpans(sh, pts, drawnOf) {
    var out = [];
    var line = sh.line || sh.poles;
    var ex = line.filter(function (p) { return !p.isNew; });
    var onSheet = {};
    pts.forEach(function (q, k) { if (!q.p.isNew) onSheet[String(q.p.name)] = drawnOf(k); });
    function pair(A, B, pa, pb) {
      var L = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      if (L < POLE_INSET * 2 + 4) return;
      var ux = (pb.x - pa.x) / L, uy = (pb.y - pa.y) / L;
      out.push({ a: { x: r1(pa.x + ux * POLE_INSET), y: r1(pa.y + uy * POLE_INSET) }, b: { x: r1(pb.x - ux * POLE_INSET), y: r1(pb.y - uy * POLE_INSET) }, ends: [String(A.name), String(B.name)], cont: false });
    }
    function cont(P, from, Q) {
      var to = sh.toPx(Q.e, Q.n);
      var dx = to.x - from.x, dy = to.y - from.y, L = Math.hypot(dx, dy);
      if (L < 0.5) return;
      var ux = dx / L, uy = dy / L, far = (sh.page.w + sh.page.h) * 3;
      /* v71 fix: stop at the inside of the dashed sheet border (drawn as strokeRect(1, 1, w - 2, h - 2), lineWidth 2, so its inside edge is 2 px in) */
      var c = clipSeg(from, { x: from.x + ux * far, y: from.y + uy * far }, { x0: BORDER_IN, y0: BORDER_IN, x1: sh.page.w - BORDER_IN, y1: sh.page.h - BORDER_IN });
      if (!c) return;
      var end = c[1];
      /* the continuation leaves the sheet: if the ray's exit is not ahead of the pole circle, there is nothing to draw */
      if ((end.x - from.x) * ux + (end.y - from.y) * uy < POLE_INSET + 4) return;
      out.push({ a: { x: r1(from.x + ux * POLE_INSET), y: r1(from.y + uy * POLE_INSET) }, b: { x: r1(end.x), y: r1(end.y) }, ends: [String(P.name), null], cont: true, toward: String(Q.name) });
    }
    for (var i = 1; i < ex.length; i++) {
      var A = ex[i - 1], B = ex[i];
      var pa = onSheet[String(A.name)], pb = onSheet[String(B.name)];
      if (pa && pb) pair(A, B, pa, pb);
      else if (pa) cont(A, pa, B);
      else if (pb) cont(B, pb, A);
    }
    /* v71 fix: break the existing line where it crosses a drawn new-pole circle (proposed poles are not connected) */
    var news = [];
    pts.forEach(function (q, k) { if (q.p.isNew) { var d = drawnOf(k); if (d) news.push({ x: d.x, y: d.y }); } });
    if (!news.length) return out;
    var res2 = [];
    out.forEach(function (sp) { breakAtNewPoles(sp, news).forEach(function (pc) { res2.push(pc); }); });
    return res2;
  }
  var BORDER_IN = 2;                       /* inside edge of the dashed sheet border, in sheet px */
  var NEW_GAP = POLE_RADIUS + POLE_INSET;   /* existing line stops this far from a new pole's drawn centre: circle edge + POLE_INSET clearance */
  function breakAtNewPoles(sp, news) {
    var dx = sp.b.x - sp.a.x, dy = sp.b.y - sp.a.y, L = Math.hypot(dx, dy);
    if (L < 0.5) return [sp];
    var ux = dx / L, uy = dy / L, cuts = [];
    news.forEach(function (c) {
      var vx = c.x - sp.a.x, vy = c.y - sp.a.y;
      var t = vx * ux + vy * uy, perp = Math.abs(vx * uy - vy * ux);
      if (perp >= POLE_RADIUS - 0.05) return;          /* the line does not cross the drawn circle */
      var h = Math.sqrt(Math.max(0, NEW_GAP * NEW_GAP - perp * perp));
      var s0 = Math.max(0, t - h), s1 = Math.min(L, t + h);
      if (s1 > s0) cuts.push([s0, s1]);
    });
    if (!cuts.length) return [sp];
    cuts.sort(function (p, q) { return p[0] - q[0]; });
    var merged = [];
    cuts.forEach(function (c) {
      var last = merged[merged.length - 1];
      if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]); else merged.push([c[0], c[1]]);
    });
    var pieces = [], cur = 0;
    merged.forEach(function (c) { if (c[0] - cur >= 2) pieces.push([cur, c[0]]); cur = Math.max(cur, c[1]); });
    if (L - cur >= 2) pieces.push([cur, L]);
    return pieces.map(function (pc) {
      return { a: { x: r1(sp.a.x + ux * pc[0]), y: r1(sp.a.y + uy * pc[0]) }, b: { x: r1(sp.a.x + ux * pc[1]), y: r1(sp.a.y + uy * pc[1]) },
        ends: sp.ends, cont: sp.cont, toward: sp.toward, broken: true };
    });
  }

  /* ---- turn one planned sheet into ordinary sketch objects ---- */
  function build(sh, all) {
    var obj = [];
    var pts = sh.poles.map(function (p) { return { p: p, xy: sh.toPx(p.e, p.n) }; });
    /* v57: drawn positions (schematic de-overlap). Spans, poles and guy starts use the drawn spot; the true spot gets a thin leader. */
    var drawn = spreadPoles(pts, sh);
    var drawnByName = {};
    pts.forEach(function (q, k) { q.drawn = drawn[k].d; drawnByName[String(q.p.name)] = drawn[k].d; });
    /* v71: existing line only. Spans join consecutive existing poles (new poles are proposed, not connected); see existingSpans. */
    existingSpans(sh, pts, function (k) { return pts[k].drawn; }).forEach(function (sp) {
      obj.push({ type: "line", x1: sp.a.x, y1: sp.a.y, x2: sp.b.x, y2: sp.b.y, dashed: true, width: 1.3 });
    });
    pts.forEach(function (q) {
      obj.push({ type: "symbol", kind: q.p.isNew ? "poleNew" : "poleExist", x: q.drawn.x, y: q.drawn.y, size: POLE_SIZE, labelSize: POLE_SIZE_BASE, label: q.p.name, pointNo: q.p.name, poleNo: q.p.poleNo || "", angle: 0 });
    });
    /* leaders: thin line from a moved symbol back to its true spot.
       v72 (Gabriel, Dec 18 2026): when a new pole and an existing pole are close together, do not draw a line between them. */
    pts.forEach(function (q) {
      if (Math.hypot(q.drawn.x - q.xy.x, q.drawn.y - q.xy.y) < 1) return;
      var closeOpp = pts.some(function (o) {
        return o !== q && o.p.isNew !== q.p.isNew && Math.hypot(o.xy.x - q.xy.x, o.xy.y - q.xy.y) < CLOSE_EN_PX;
      });
      if (closeOpp) return;
      obj.push({ type: "line", x1: q.xy.x, y1: q.xy.y, x2: q.drawn.x, y2: q.drawn.y, dashed: false, width: 0.6, leader: true });
    });
    /* anchors: guy line from the pole to the anchor, open U at the anchor; solid = new, dashed = existing */
    sh.anchors.forEach(function (x) {
      var pxy = drawnByName[String(x.pole.name)] || sh.toPx(x.pole.e, x.pole.n), axy = sh.toPx(x.a.e, x.a.n);
      var gl = Math.hypot(axy.x - pxy.x, axy.y - pxy.y);
      if (gl < 0.5) return;
      if (gl < MIN_GUY_PX) axy = { x: r1(pxy.x + (axy.x - pxy.x) / gl * MIN_GUY_PX), y: r1(pxy.y + (axy.y - pxy.y) / gl * MIN_GUY_PX) };
      var g = { type: "guy", x1: pxy.x, y1: pxy.y, x2: axy.x, y2: axy.y, size: ANCHOR_SIZE, guyStyle: "anchor", dashed: !x.a.isNew, width: 1.8 };
      if (x.pole.isNew) g.startInset = r1(POLE_RADIUS);
      obj.push(g);
    });
    /* north arrow (plain editable lines and a letter) */
    if (global.FNSketchGen && FNSketchGen.northArrow) obj.push(FNSketchGen.northArrow(sh.page));
    /* title and the break notes */
    obj.push({ type: "text", x: 24, y: 40, text: "Pole Sketch " + (sh.index + 1) + " of " + sh.total, fontSize: 26 });
    function beyond(from, prev) {
      /* a spot just past the end of the line, in the direction the line was heading */
      var dx = from.x - prev.x, dy = from.y - prev.y, L = Math.hypot(dx, dy) || 1;
      return { x: Math.max(40, Math.min(sh.page.w - 150, r1(from.x + dx / L * 46 - 40))), y: Math.max(110, Math.min(sh.page.h - 30, r1(from.y + dy / L * 46))) };
    }
    if (sh.index + 1 < sh.total && pts.length > 1) {
      var q1 = beyond(pts[pts.length - 1].xy, pts[pts.length - 2].xy);
      obj.push({ type: "text", x: q1.x, y: q1.y, text: "Continued on sheet " + (sh.index + 2), fontSize: 20 });
    }
    if (sh.index > 0 && pts.length > 1) {
      var q0 = beyond(pts[0].xy, pts[1].xy);
      obj.push({ type: "text", x: q0.x, y: q0.y, text: "From sheet " + sh.index, fontSize: 20 });
    }
    sh.objects = obj;
  }

  /* ---- street names. `ways` = [{ name, pts: [{e, n}] }] in the same grid as the poles. Adds at most STREETS_PER_SHEET labels. ---- */
  function addStreets(sh, ways) {
    sh.streets = [];
    if (!ways || !ways.length) return 0;
    var poleXY = sh.poles.map(function (p) { return sh.toPx(p.e, p.n); });
    var rect = { x0: 24, y0: 100, x1: sh.page.w - 24, y1: sh.page.h - 30 };
    var byName = {};
    ways.forEach(function (w) {
      if (!w || !w.name || !w.pts || w.pts.length < 2) return;
      var px = w.pts.map(function (q) { return sh.toPx(q.e, q.n); });
      (byName[w.name] = byName[w.name] || []).push(px);
    });
    var found = [];
    Object.keys(byName).forEach(function (name) {
      var cross = null, along = null;
      byName[name].forEach(function (px) {
        for (var i = 1; i < px.length; i++) {
          for (var j = 1; j < poleXY.length; j++) {
            var c = segInter(px[i - 1], px[i], poleXY[j - 1], poleXY[j]);
            if (c) { var pos = j + Math.hypot(c.x - poleXY[j - 1].x, c.y - poleXY[j - 1].y) / (Math.hypot(poleXY[j].x - poleXY[j - 1].x, poleXY[j].y - poleXY[j - 1].y) || 1); if (!cross || pos < cross.pos) cross = { x: c.x, y: c.y, pos: pos, a: px[i - 1], b: px[i], ang: Math.abs(Math.sin(Math.atan2(px[i].y - px[i - 1].y, px[i].x - px[i - 1].x) - Math.atan2(poleXY[j].y - poleXY[j - 1].y, poleXY[j].x - poleXY[j - 1].x))) }; }
          }
          poleXY.forEach(function (pp) {
            var q = nearOnSeg(pp, px[i - 1], px[i]);
            if (q.d < 70 && (!along || q.d < along.d)) along = { x: q.x, y: q.y, d: q.d, a: px[i - 1], b: px[i] };
          });
        }
      });
      if (cross) found.push({ name: name, kind: "cross", pos: cross.pos, at: cross, d: 0 });
      else if (along) found.push({ name: name, kind: "along", pos: 99, at: along, d: along.d });
    });
    found.sort(function (a, b) { return a.kind === b.kind ? (a.kind === "cross" ? a.pos - b.pos : a.d - b.d) : (a.kind === "cross" ? -1 : 1); });
    found = found.slice(0, STREETS_PER_SHEET);
    found.forEach(function (f) {
      /* thin dashed centreline, clipped to the page; not drawn for a street that runs along the pole line (it would double the line) */
      if (f.kind === "cross" && f.at.ang < 0.4) { /* label only */ } else byName[f.name].forEach(function (px) {
        for (var i = 1; i < px.length; i++) {
          var c = clipSeg(px[i - 1], px[i], rect);
          if (c && Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) > 3) sh.objects.push({ type: "line", x1: r1(c[0].x), y1: r1(c[0].y), x2: r1(c[1].x), y2: r1(c[1].y), dashed: true, width: 0.7, street: f.name, centerline: true });
        }
      });
      var dx = f.at.b.x - f.at.a.x, dy = f.at.b.y - f.at.a.y, L = Math.hypot(dx, dy) || 1;
      /* label sits beside the street, a little way along it from the crossing, so it does not sit on the pole line */
      var lx = f.at.x + dx / L * 40 + (-dy / L) * 10, ly = f.at.y + dy / L * 40 + (dx / L) * 10;
      lx = Math.max(rect.x0, Math.min(rect.x1 - 40, lx)); ly = Math.max(rect.y0, Math.min(rect.y1, ly));
      sh.objects.push({ type: "text", x: r1(lx), y: r1(ly), text: f.name, fontSize: 18, street: f.name });
      sh.streets.push(f.name);
    });
    return found.length;
  }

  /* Overpass: named roads inside a lat/lon box. Resolves to [{ name, highway, pts:[{lat,lon}] }]; rejects on any failure. */
  var ROAD_TYPES = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$/;
  function fetchRoads(box, timeoutMs, fetchFn) {
    fetchFn = fetchFn || global.fetch;
    var q = "[out:json][timeout:8];way[\"highway\"][\"name\"](" + [box.s, box.w, box.n, box.e].map(function (v) { return v.toFixed(6); }).join(",") + ");out geom;";
    var url = "https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(q);
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, timeoutMs || 8000);
    var race = new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, (timeoutMs || 8000) + 500); });
    var req = fetchFn(url, ctl ? { signal: ctl.signal } : {}).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (j) {
      return (j.elements || []).filter(function (w) { return w.type === "way" && w.tags && w.tags.name && ROAD_TYPES.test(w.tags.highway || "") && w.geometry && w.geometry.length > 1; })
        .map(function (w) { return { name: w.tags.name, highway: w.tags.highway, pts: w.geometry.map(function (g) { return { lat: g.lat, lon: g.lon }; }) }; });
    });
    return Promise.race([req, race]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  global.FNPoleSketch = {
    RULES: RULES, POLES_PER_SHEET: POLES_PER_SHEET, STREETS_PER_SHEET: STREETS_PER_SHEET, PAGES: PAGES,
    classify: classify, setCodes: setCodes, getCodes: getCodes, codesAreDefault: codesAreDefault, DEFAULT_CODES: DEFAULT_CODES, sort: sort, chain: chain, splitSheets: splitSheets, plan: plan, addStreets: addStreets, fetchRoads: fetchRoads
  };
})(typeof window !== "undefined" ? window : globalThis);
