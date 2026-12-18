/* Street names for generated sketches (v63). Shared by Pole, Control and Topo sketches.
   1) geo(): grid metres <-> lat/long, from the job zone (SPCS / UTM via FNCrs) or, when the zone is missing or disagrees,
      from points that carry their own WGS84 lat/long (JobXML points) with a small best-fit. Nothing is guessed.
   2) lookup(): OpenStreetMap street names and centrelines near a few sample spots. Nominatim reverse (fast, one spot per call,
      at most one call a second) first; Overpass once as a fallback. Every failure is reported, never silent.
   3) place(): light, dashed, reference-only centrelines and labels on a sheet, plus a visible note when names could not be had. */
(function (global) {
  "use strict";

  var NOMINATIM = "https://nominatim.openstreetmap.org/reverse";
  var OVERPASS = ["https://overpass-api.de/api/interpreter"];
  var ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;
  var MAX_CALLS = 24;          /* Nominatim calls per sketch run (about one a second) */
  var cache = {};              /* "lat,lon" (4 decimals) -> { ok, ways } */
  var lastCall = 0;

  function r1(v) { return Math.round(v * 10) / 10; }
  function mPerDeg(lat) {
    var p = lat * Math.PI / 180;
    return { lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p), lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) };
  }
  function plausible(ll) { return ll && isFinite(ll.lat) && isFinite(ll.lon) && Math.abs(ll.lat) <= 85 && Math.abs(ll.lon) <= 180 && !(ll.lat === 0 && ll.lon === 0); }

  /* points: [{ e, n, lat?, lon? }] in metres; zone: FNCrs zone id or "" */
  function geo(opts) {
    var zone = opts.zone || "", pts = (opts.points || []).filter(function (p) { return isFinite(p.e) && isFinite(p.n); });
    var withLL = pts.filter(function (p) { var la = parseFloat(p.lat), lo = parseFloat(p.lon); return isFinite(la) && isFinite(lo) && Math.abs(la) <= 85 && Math.abs(lo) <= 180 && (la !== 0 || lo !== 0); })
      .map(function (p) { return { e: p.e, n: p.n, lat: parseFloat(p.lat), lon: parseFloat(p.lon) }; });
    var fit = null;
    if (withLL.length) {
      /* similarity fit grid = s*R*local + t, local = metres east / north of the mean lat/long */
      var lat0 = 0, lon0 = 0, e0 = 0, n0 = 0;
      withLL.forEach(function (p) { lat0 += p.lat; lon0 += p.lon; e0 += p.e; n0 += p.n; });
      lat0 /= withLL.length; lon0 /= withLL.length; e0 /= withLL.length; n0 /= withLL.length;
      var k = mPerDeg(lat0);
      var a = 1, b = 0, sxx = 0, sab = 0, sbb = 0;
      withLL.forEach(function (p) {
        var x = (p.lon - lon0) * k.lon, y = (p.lat - lat0) * k.lat, X = p.e - e0, Y = p.n - n0;
        sxx += x * x + y * y; sab += x * X + y * Y; sbb += x * Y - y * X;
      });
      if (withLL.length >= 2 && sxx > 25) { a = sab / sxx; b = sbb / sxx; var s = Math.hypot(a, b); if (s < 0.97 || s > 1.03) { a = 1; b = 0; } }
      var A = a, B = b, D = A * A + B * B;
      fit = {
        how: "fit", n: withLL.length,
        toLL: function (e, n) { var X = e - e0, Y = n - n0; var x = (A * X + B * Y) / D, y = (A * Y - B * X) / D; return { lat: lat0 + y / k.lat, lon: lon0 + x / k.lon }; },
        toGrid: function (lat, lon) { var x = (lon - lon0) * k.lon, y = (lat - lat0) * k.lat; return { e: e0 + A * x - B * y, n: n0 + B * x + A * y }; }
      };
    }
    var byZone = null, note = "";
    if (zone && zone !== "GEOGRAPHIC" && global.FNCrs && !opts.unitsUnknown) {
      try {
        var c = pts[0] || withLL[0];
        var t = c ? global.FNCrs.gridToLonLat(c.e, c.n, zone, "m") : null;
        if (t && plausible(t)) byZone = {
          how: "zone",
          toLL: function (e, n) { var q = global.FNCrs.gridToLonLat(e, n, zone, "m"); return { lat: q.lat, lon: q.lon }; },
          toGrid: function (lat, lon) { var q = global.FNCrs.lonLatToGrid(lon, lat, zone, "m"); return { e: q.e, n: q.n }; }
        };
      } catch (e) { byZone = null; }
    }
    if (byZone && fit) {
      /* both: if the zone puts the points far from their own lat/long, the zone or units are wrong; trust the points */
      var worst = 0;
      withLL.forEach(function (p) { var q = byZone.toLL(p.e, p.n), k2 = mPerDeg(p.lat); worst = Math.max(worst, Math.hypot((q.lat - p.lat) * k2.lat, (q.lon - p.lon) * k2.lon)); });
      if (worst > 30) { note = "the job zone does not match the points\u2019 own lat/long, so their lat/long was used"; return { geo: fit, note: note }; }
      return { geo: byZone, note: "" };
    }
    if (byZone) return { geo: byZone, note: "" };
    if (fit) return { geo: fit, note: "" };
    if (opts.unitsUnknown) return { geo: null, note: "set the job grid units" };
    return { geo: null, note: zone ? "the job zone did not convert these coordinates" : "set the job coordinate zone (or import a JobXML with lat/long)" };
  }

  function timeoutFetch(url, opts, ms) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var o = Object.assign({}, opts || {}); if (ctl) o.signal = ctl.signal;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    var race = new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms + 300); });
    return Promise.race([(global.__fnFetch || global.fetch)(url, o), race]).then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
  }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* one spot -> Promise<{ ok, ways:[{ name, pts:[{lat,lon}] }] }> */
  function reverseOne(lat, lon) {
    var key = lat.toFixed(4) + "," + lon.toFixed(4);
    if (cache[key]) return Promise.resolve(cache[key]);
    var gap = Math.max(0, lastCall + 1100 - Date.now());
    return wait(gap).then(function () {
      lastCall = Date.now();
      var url = NOMINATIM + "?format=jsonv2&zoom=17&polygon_geojson=1&lat=" + lat.toFixed(6) + "&lon=" + lon.toFixed(6);
      return timeoutFetch(url, { headers: { Accept: "application/json" } }, 8000);
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (j) {
      var ways = [], name = j && (j.name || (j.address && j.address.road)) || "";
      if (j && j.category === "highway" && j.name && j.geojson && /LineString/.test(j.geojson.type)) {
        var lines = j.geojson.type === "LineString" ? [j.geojson.coordinates] : j.geojson.coordinates;
        lines.forEach(function (cs) { if (cs && cs.length > 1) ways.push({ name: j.name, pts: cs.map(function (c) { return { lat: c[1], lon: c[0] }; }) }); });
      } else if (j && j.address && j.address.road) {
        ways.push({ name: j.address.road, pts: [] });
      }
      var res = { ok: true, ways: ways, name: name };
      cache[key] = res;
      return res;
    }).catch(function (e) { return { ok: false, ways: [], err: String(e && e.message || e) }; });
  }
  function overpassBox(box) {
    var q = "[out:json][timeout:20];way[\"highway\"][\"name\"](" + [box.s, box.w, box.n, box.e].map(function (v) { return v.toFixed(6); }).join(",") + ");out geom;";
    return timeoutFetch(OVERPASS[0], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) }, 20000)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        return (j.elements || []).filter(function (w) { return w.type === "way" && w.tags && w.tags.name && ROAD.test(w.tags.highway || "") && w.geometry && w.geometry.length > 1; })
          .map(function (w) { return { name: w.tags.name, pts: w.geometry.map(function (g) { return { lat: g.lat, lon: g.lon }; }) }; });
      });
  }

  /* spots: [{ lat, lon }] (a handful per sheet). -> Promise<{ ok, ways, note }> */
  function lookup(spots, onProgress) {
    if (global.navigator && global.navigator.onLine === false) return Promise.resolve({ ok: false, ways: [], note: "Street names unavailable: offline" });
    spots = (spots || []).filter(plausible);
    if (!spots.length) return Promise.resolve({ ok: false, ways: [], note: "Street names unavailable: no location" });
    var seen = {}, list = [];
    spots.forEach(function (s) { var k = s.lat.toFixed(4) + "," + s.lon.toFixed(4); if (!seen[k]) { seen[k] = 1; list.push(s); } });
    var capped = list.length > MAX_CALLS;
    list = list.slice(0, MAX_CALLS);
    var ways = [], ok = 0, fails = 0, i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve();
      var s = list[i++];
      if (onProgress) onProgress(i, list.length);
      return reverseOne(s.lat, s.lon).then(function (r) {
        if (r.ok) { ok++; ways = ways.concat(r.ways); } else fails++;
        /* three failures in a row with nothing found: the service is down for us, stop asking */
        if (!ok && fails >= 3) return;
        return next();
      });
    }
    return next().then(function () {
      if (ok) return { ok: true, ways: ways, note: capped ? "Street names: only the first " + MAX_CALLS + " spots were looked up" : "" };
      var b = { s: 90, n: -90, w: 180, e: -180 };
      list.forEach(function (s) { b.s = Math.min(b.s, s.lat); b.n = Math.max(b.n, s.lat); b.w = Math.min(b.w, s.lon); b.e = Math.max(b.e, s.lon); });
      var pad = 0.0015; b.s -= pad; b.n += pad; b.w -= pad; b.e += pad;
      if (b.n - b.s > 0.08 || b.e - b.w > 0.08) return { ok: false, ways: [], note: "Street names unavailable: the map service did not answer" };
      return overpassBox(b).then(function (w) { return { ok: true, ways: w, note: "" }; },
        function () { return { ok: false, ways: [], note: "Street names unavailable: the map service did not answer" }; });
    });
  }

  /* clip segment a-b to rect r -> [p, q] or null */
  function clip(a, b, r) {
    var t0 = 0, t1 = 1, dx = b.x - a.x, dy = b.y - a.y;
    var p = [-dx, dx, -dy, dy], q = [a.x - r.x0, r.x1 - a.x, a.y - r.y0, r.y1 - a.y];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return null; continue; }
      var t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }];
  }

  /* Put streets on a sheet. sheet: { objects, page:{w,h}, toPx(e,n), rect? }, g: geo, res: lookup result, opts: { max, avoid:[{x,y}] }
     Returns the street names drawn or listed. */
  function place(sheet, g, res, opts) {
    opts = opts || {};
    var max = opts.max || 4;
    var rect = sheet.rect || { x0: 24, y0: 96, x1: sheet.page.w - 24, y1: sheet.page.h - 34 };
    var noteY = opts.noteY || (sheet.page.h - 14);
    if (!res || !res.ok) {
      sheet.objects.push({ type: "text", x: 24, y: noteY - 14, text: (res && res.note) || "Street names unavailable", fontSize: 13, streetNote: true, labelPinned: true, labelDx: 0, labelDy: 0 });
      return [];
    }
    var byName = {}, order = [];
    (res.ways || []).forEach(function (w) {
      if (!w.name) return;
      if (!byName[w.name]) { byName[w.name] = []; order.push(w.name); }
      if (w.pts && w.pts.length > 1) byName[w.name].push(w.pts.map(function (q) { var gq = g.toGrid(q.lat, q.lon); return sheet.toPx(gq.e, gq.n); }));
    });
    var avoid = opts.avoid || [];
    var drawn = [], listed = [];
    order.forEach(function (name) {
      var segs = [], best = null;
      byName[name].forEach(function (px) {
        for (var i = 1; i < px.length; i++) {
          var c = clip(px[i - 1], px[i], rect);
          if (!c) continue;
          var L = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
          if (L < 3) continue;
          segs.push(c);
          if (!best || L > best.L) best = { a: c[0], b: c[1], L: L };
        }
      });
      if (best && best.L >= 40 && drawn.length < max) drawn.push({ name: name, segs: segs, best: best });
      else listed.push(name);
    });
    var labels = [];
    drawn.forEach(function (d) {
      /* v67: Control sheets name the streets without drawing centrelines (no faint dashed fragments) */
      if (!opts.noLines) d.segs.forEach(function (c) { sheet.objects.push({ type: "line", x1: r1(c[0].x), y1: r1(c[0].y), x2: r1(c[1].x), y2: r1(c[1].y), dashed: true, width: 0.6, ref: true, street: d.name, centerline: true }); });
      var a = d.best.a, b = d.best.b, L = d.best.L, ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
      /* a label beside the street: try spots along the longest visible piece, away from features and other labels */
      var bestSpot = null;
      [0.5, 0.3, 0.7, 0.15, 0.85].forEach(function (f) {
        [1, -1].forEach(function (side) {
          var x = a.x + (b.x - a.x) * f - uy * 12 * side - (ux < 0 ? 0 : 0), y = a.y + (b.y - a.y) * f + ux * 12 * side;
          x = Math.max(rect.x0, Math.min(rect.x1 - d.name.length * 8, x - d.name.length * 4)); y = Math.max(rect.y0 + 14, Math.min(rect.y1, y));
          var clear = Infinity;
          avoid.concat(labels).forEach(function (p) { clear = Math.min(clear, Math.hypot(p.x - (x + d.name.length * 4), p.y - y)); });
          if (!bestSpot || clear > bestSpot.clear + 1) bestSpot = { x: x, y: y, clear: clear };
        });
      });
      labels.push({ x: bestSpot.x + d.name.length * 4, y: bestSpot.y });
      sheet.objects.push({ type: "text", x: r1(bestSpot.x), y: r1(bestSpot.y), text: d.name, fontSize: 15, street: d.name });
    });
    var names = drawn.map(function (d) { return d.name; });
    listed = listed.filter(function (n) { return names.indexOf(n) < 0; }).slice(0, 3);
    if (listed.length) sheet.objects.push({ type: "text", x: 24, y: noteY - 14, text: "Nearby: " + listed.join(", "), fontSize: 13, streetNote: true, labelPinned: true, labelDx: 0, labelDy: 0 });
    else if (!names.length) sheet.objects.push({ type: "text", x: 24, y: noteY - 14, text: "No named streets found nearby", fontSize: 13, streetNote: true, labelPinned: true, labelDx: 0, labelDy: 0 });
    if (res.note) sheet.objects.push({ type: "text", x: 24, y: noteY - 30, text: res.note, fontSize: 12, streetNote: true, labelPinned: true, labelDx: 0, labelDy: 0 });
    return names.concat(listed);
  }

  /* sample spots for a sheet: each feature, plus spots a little way out (cross streets), deduplicated on about 15 m */
  function spotsFor(g, feats, ringM) {
    var out = [], seen = {};
    function add(e, n) {
      var k = Math.round(e / 15) + ":" + Math.round(n / 15);
      if (seen[k]) return; seen[k] = 1;
      try { var ll = g.toLL(e, n); if (plausible(ll)) out.push(ll); } catch (x) {}
    }
    feats.forEach(function (f) { add(f.e, f.n); });
    if (ringM) feats.forEach(function (f) { [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { add(f.e + d[0] * ringM, f.n + d[1] * ringM); }); });
    return out;
  }

  global.FNStreets = { geo: geo, lookup: lookup, place: place, spotsFor: spotsFor, _cache: cache, MAX_CALLS: MAX_CALLS };
})(typeof window !== "undefined" ? window : globalThis);
