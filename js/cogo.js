/* Traverse closure, horizontal curve, and vertical curve math.
   No default survey values. Callers pass every input. */
(function (global) {
  "use strict";

  var TAU = 2 * Math.PI;
  var PI = Math.PI;

  function close(a, b, tol) {
    return Math.abs(a - b) <= (tol == null ? 1e-8 : tol);
  }
  function hypot(a, b) { return Math.sqrt(a * a + b * b); }
  function normAz(az) { return ((Number(az) % 360) + 360) % 360; }
  function azRad(az) { return normAz(az) * PI / 180; }
  function azFromDelta(dn, de) { return normAz(Math.atan2(de, dn) * 180 / PI); }

  function azToBearing(az) {
    az = normAz(az);
    var ns, ew, ang;
    if (az <= 90) { ns = "N"; ew = "E"; ang = az; }
    else if (az <= 180) { ns = "S"; ew = "E"; ang = 180 - az; }
    else if (az <= 270) { ns = "S"; ew = "W"; ang = az - 180; }
    else { ns = "N"; ew = "W"; ang = 360 - az; }
    var d = Math.floor(ang + 1e-12);
    var mFull = (ang - d) * 60;
    var m = Math.floor(mFull + 1e-12);
    var s = (mFull - m) * 60;
    if (s < 0 && s > -0.005) s = 0;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    function p(n, w) { return String(n).padStart(w, "0"); }
    return ns + " " + d + "° " + p(m, 2) + "' " + s.toFixed(2) + '" ' + ew;
  }
  function angToDms(deg) {
    if (deg == null || !isFinite(deg)) return "—";
    var sign = deg < 0 ? "−" : "";
    var x = Math.abs(Number(deg));
    var d = Math.floor(x + 1e-12);
    var mFull = (x - d) * 60;
    var m = Math.floor(mFull + 1e-12);
    var s = (mFull - m) * 60;
    if (s < 0 && s > -0.005) s = 0;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    function pad(n, w) { return String(n).padStart(w, "0"); }
    return sign + d + "° " + pad(m, 2) + "' " + s.toFixed(2) + '"';
  }

  /* 100-unit stationing: 12+34.56 → 1234.56. A bare number is already a raw station. */
  function parseStation(text) {
    var t = String(text == null ? "" : text).trim().replace(/,/g, "");
    if (!t) return null;
    var plus = t.match(/^([+-]?\d+)\+(\d+(?:\.\d+)?)$/);
    if (plus) return Number(plus[1]) * 100 + Number(plus[2]);
    var x = Number(t);
    return isFinite(x) ? x : null;
  }
  function formatStation(sta, decimals) {
    if (sta == null || !isFinite(sta)) return "—";
    var d = decimals == null ? 2 : decimals;
    var sign = sta < 0 ? "-" : "";
    var a = Math.abs(sta);
    var major = Math.floor(a / 100 + 1e-12);
    var minor = a - major * 100;
    if (minor >= 100 - Math.pow(10, -d) / 2) { minor = 0; major += 1; }
    var m = minor.toFixed(d);
    if (Number(m) >= 100) { m = (0).toFixed(d); major += 1; }
    if (minor < 10) m = "0" + m;
    return sign + major + "+" + m;
  }
  function parseGradePct(text) {
    var t = String(text == null ? "" : text).trim().replace(/%/g, "").replace(/,/g, "");
    if (!t) return null;
    var x = Number(t);
    return isFinite(x) ? x : null;
  }
  function parseRatio(text) {
    var t = String(text == null ? "" : text).trim().replace(/,/g, "");
    if (!t) return null;
    var m = t.match(/^1\s*[:/]\s*([0-9]*\.?[0-9]+)$/i) || t.match(/^([0-9]*\.?[0-9]+)$/);
    if (!m) return null;
    var n = Number(m[1]);
    return (isFinite(n) && n > 0) ? n : null;
  }

  function computeTraverseClosure(opts) {
    opts = opts || {};
    var start = opts.start || {};
    var legsIn = opts.legs || [];
    if (start.n == null || start.e == null || !isFinite(start.n) || !isFinite(start.e)) {
      return { ok: false, error: "Enter a starting point (pick a job point or type northing and easting)." };
    }
    var loop = opts.loop !== false && !opts.link;
    if (opts.link) loop = false;
    var close = opts.close || null;
    if (loop) close = { n: start.n, e: start.e, name: start.name || "Start" };
    if (!close || close.n == null || close.e == null || !isFinite(close.n) || !isFinite(close.e)) {
      return { ok: false, error: "Enter a closing point (pick a job point or type northing and easting), or choose a closed loop to close on the start." };
    }

    var prevN = start.n, prevE = start.e;
    var legs = [];
    var i, L, az, dist, toN, toE, dN, dE;
    for (i = 0; i < legsIn.length; i++) {
      L = legsIn[i] || {};
      az = (L.az != null && isFinite(L.az)) ? normAz(L.az) : null;
      dist = (L.dist != null && isFinite(L.dist)) ? Number(L.dist) : null;
      toN = (L.toN != null && isFinite(L.toN)) ? Number(L.toN) : null;
      toE = (L.toE != null && isFinite(L.toE)) ? Number(L.toE) : null;
      if (az != null && dist != null) {
        if (dist <= 0) return { ok: false, error: "Leg " + (i + 1) + " has zero length. Enter a distance greater than zero." };
      } else if (toN != null && toE != null) {
        dN = toN - prevN;
        dE = toE - prevE;
        dist = hypot(dN, dE);
        if (dist <= 0) return { ok: false, error: "Leg " + (i + 1) + " has zero length (the to-point is the same as the previous station)." };
        az = azFromDelta(dN, dE);
      } else {
        if (!L.present) continue;
        return { ok: false, error: "Leg " + (i + 1) + " needs a bearing or azimuth and a distance, or a to-point (picked or typed N/E)." };
      }
      dN = dist * Math.cos(azRad(az));
      dE = dist * Math.sin(azRad(az));
      prevN = prevN + dN;
      prevE = prevE + dE;
      legs.push({
        name: L.name || "",
        az: az,
        dist: dist,
        dN: dN,
        dE: dE,
        unN: prevN,
        unE: prevE,
        bearing: azToBearing(az)
      });
    }
    if (legs.length < 2) {
      return { ok: false, error: "Enter at least two legs." };
    }
    var total = 0;
    for (i = 0; i < legs.length; i++) total += legs[i].dist;
    if (total <= 0) return { ok: false, error: "The traverse has zero length." };

    var endN = legs[legs.length - 1].unN;
    var endE = legs[legs.length - 1].unE;
    var dNmis = endN - close.n;
    var dEmis = endE - close.e;
    var linear = hypot(dNmis, dEmis);
    var misAz = linear > 1e-12 ? azFromDelta(dNmis, dEmis) : null;
    var ratioN = linear > 1e-12 ? (total / linear) : Infinity;
    var required = (opts.requiredRatio != null && isFinite(opts.requiredRatio) && opts.requiredRatio > 0) ? Number(opts.requiredRatio) : null;
    var pass = null;
    if (required != null) pass = ratioN >= required - 1e-12;

    /* Compass (Bowditch) rule: corrections proportional to leg length, opposite the misclosure. */
    var stations = [{ name: start.name || "Start", unN: start.n, unE: start.e, adjN: start.n, adjE: start.e, isStart: true }];
    var accN = start.n, accE = start.e;
    var corrN, corrE, adjDN, adjDE, adjDist, adjAz;
    for (i = 0; i < legs.length; i++) {
      corrN = -dNmis * (legs[i].dist / total);
      corrE = -dEmis * (legs[i].dist / total);
      adjDN = legs[i].dN + corrN;
      adjDE = legs[i].dE + corrE;
      accN += adjDN;
      accE += adjDE;
      adjDist = hypot(adjDN, adjDE);
      adjAz = adjDist > 1e-15 ? azFromDelta(adjDN, adjDE) : legs[i].az;
      legs[i].corrN = corrN;
      legs[i].corrE = corrE;
      legs[i].adjDN = adjDN;
      legs[i].adjDE = adjDE;
      legs[i].adjDist = adjDist;
      legs[i].adjAz = adjAz;
      legs[i].adjBearing = azToBearing(adjAz);
      legs[i].adjN = accN;
      legs[i].adjE = accE;
      stations.push({
        name: legs[i].name || ("STA " + (i + 1)),
        unN: legs[i].unN,
        unE: legs[i].unE,
        adjN: accN,
        adjE: accE,
        isStart: false,
        isClose: i === legs.length - 1
      });
    }
    /* Last adjusted station should match the known close; pin residual rounding to the known close. */
    var last = stations[stations.length - 1];
    last.adjN = close.n;
    last.adjE = close.e;
    legs[legs.length - 1].adjN = close.n;
    legs[legs.length - 1].adjE = close.e;

    var area = null;
    if (loop) {
      var sum = 0;
      var pts = stations.map(function (s) { return { n: s.adjN, e: s.adjE }; });
      /* last equals start; shoelace over unique ring, closing back to first */
      var npts = pts.length;
      for (i = 0; i < npts - 1; i++) {
        var a = pts[i], b = pts[i + 1];
        sum += a.e * b.n - b.e * a.n;
      }
      area = Math.abs(sum) / 2;
    }

    return {
      ok: true,
      loop: loop,
      start: { n: start.n, e: start.e, name: start.name || "Start" },
      close: { n: close.n, e: close.e, name: close.name || (loop ? "Start" : "Close") },
      legs: legs,
      stations: stations,
      misN: dNmis,
      misE: dEmis,
      linear: linear,
      misAz: misAz,
      misBearing: misAz != null ? azToBearing(misAz) : "",
      total: total,
      ratio: ratioN,
      requiredRatio: required,
      pass: pass,
      area: area
    };
  }

  function traverseSelfTest() {
    var rows = [];
    /* SAMPLE 1000×1000 square, last leg 1002 instead of 1000. Independent check below. */
    var r = computeTraverseClosure({
      start: { n: 1000, e: 1000, name: "SAMPLE-A" },
      loop: true,
      legs: [
        { az: 90, dist: 1000, name: "SAMPLE-B" },
        { az: 0, dist: 1000, name: "SAMPLE-C" },
        { az: 270, dist: 1000, name: "SAMPLE-D" },
        { az: 180, dist: 1002, name: "SAMPLE-A'" }
      ]
    });
    var total = 4002, misN = -2, misE = 0, linear = 2, ratio = total / linear;
    var corr = function (d) { return -misN * (d / total); };
    var ok = !!(r && r.ok && close(r.misN, misN, 1e-9) && close(r.misE, misE, 1e-9) && close(r.linear, linear, 1e-9) &&
      close(r.total, total, 1e-9) && close(r.ratio, ratio, 1e-8) &&
      close(r.legs[0].corrN, corr(1000), 1e-9) && close(r.legs[3].corrN, corr(1002), 1e-9) &&
      close(r.stations[r.stations.length - 1].adjN, 1000, 1e-8) &&
      close(r.stations[r.stations.length - 1].adjE, 1000, 1e-8) &&
      r.area != null && r.area > 0);
    rows.push({ name: "SAMPLE 1000×1000 square with last leg 1002", pass: ok, detail: r.ok ? ("δN " + r.misN + " δE " + r.misE + " L " + r.linear + " 1:" + r.ratio.toFixed(4) + " area " + r.area) : (r.error || "fail") });

    var few = computeTraverseClosure({ start: { n: 0, e: 0 }, loop: true, legs: [{ az: 0, dist: 10 }] });
    rows.push({ name: "fewer than 2 legs is rejected", pass: !!(!few.ok && /two legs/i.test(few.error || "")), detail: few.error || "no error" });

    var z = computeTraverseClosure({ start: { n: 0, e: 0 }, loop: true, legs: [{ az: 0, dist: 10 }, { az: 90, dist: 0 }] });
    rows.push({ name: "zero-length leg is rejected", pass: !!(!z.ok && /zero length/i.test(z.error || "")), detail: z.error || "no error" });

    var link = computeTraverseClosure({ start: { n: 0, e: 0 }, link: true, legs: [{ az: 0, dist: 100 }, { az: 90, dist: 100 }] });
    rows.push({ name: "link traverse without a closing point is rejected", pass: !!(!link.ok && /closing point/i.test(link.error || "")), detail: link.error || "no error" });

    return { ok: rows.every(function (row) { return row.pass; }), rows: rows };
  }

  function radiusFromDegree(D, defn) {
    if (D == null || !isFinite(D) || D <= 0) return null;
    if (defn === "chord") {
      var half = (D * PI / 180) / 2;
      var s = Math.sin(half);
      if (s === 0) return null;
      return 50 / s;
    }
    return 18000 / (PI * D);
  }
  function degreeFromRadius(R, defn) {
    if (R == null || !isFinite(R) || R <= 0) return null;
    if (defn === "chord") {
      if (R < 50) return null;
      return (2 * Math.asin(50 / R)) * 180 / PI;
    }
    return 18000 / (PI * R);
  }
  function elementsFromRD(R, deltaDeg) {
    var dRad = Math.abs(deltaDeg) * PI / 180;
    if (R <= 0 || dRad <= 0) return null;
    if (dRad >= TAU) return null;
    var half = dRad / 2;
    var cosH = Math.cos(half);
    if (Math.abs(cosH) < 1e-15) return null;
    return {
      R: R,
      delta: Math.abs(deltaDeg),
      L: R * dRad,
      T: R * Math.tan(half),
      C: 2 * R * Math.sin(half),
      E: R * (1 / cosH - 1),
      M: R * (1 - cosH)
    };
  }
  function bisectSolve(fn, lo, hi, iters) {
    var a = lo, b = hi, fa = fn(a), fb = fn(b), i, mid, fm;
    if (!isFinite(fa) || !isFinite(fb) || fa * fb > 0) return null;
    for (i = 0; i < (iters || 80); i++) {
      mid = (a + b) / 2;
      fm = fn(mid);
      if (!isFinite(fm)) return null;
      if (Math.abs(fm) < 1e-14 || (b - a) < 1e-12) return mid;
      if (fa * fm <= 0) { b = mid; fb = fm; }
      else { a = mid; fa = fm; }
    }
    return (a + b) / 2;
  }

  function computeHorizontalCurve(opts) {
    opts = opts || {};
    var defn = opts.degreeDef === "chord" ? "chord" : "arc";
    function num(v) { return (v == null || v === "" || !isFinite(Number(v))) ? null : Number(v); }
    var R = num(opts.R), D = num(opts.D), delta = num(opts.delta), L = num(opts.L), T = num(opts.T), C = num(opts.C), E = num(opts.E), M = num(opts.M);
    if (R != null && R <= 0) return { ok: false, error: "Radius must be greater than zero." };
    if (D != null && D <= 0) return { ok: false, error: "Degree of curve must be greater than zero." };
    if (delta != null && delta <= 0) return { ok: false, error: "Delta must be greater than zero." };
    if (delta != null && delta >= 360) return { ok: false, error: "Delta must be less than 360°." };
    if (L != null && L <= 0) return { ok: false, error: "Arc length must be greater than zero." };
    if (T != null && T <= 0) return { ok: false, error: "Tangent must be greater than zero." };
    if (C != null && C <= 0) return { ok: false, error: "Chord must be greater than zero." };
    if (E != null && E <= 0) return { ok: false, error: "External must be greater than zero." };
    if (M != null && M <= 0) return { ok: false, error: "Middle ordinate must be greater than zero." };

    if (R != null && D != null) {
      var DfromR = degreeFromRadius(R, defn);
      if (DfromR == null || !close(DfromR, D, 1e-6 * Math.max(1, D))) {
        return { ok: false, error: "Radius and degree of curve do not agree for the " + defn + " definition. Enter one of them, or make them consistent." };
      }
    }
    if (D != null && R == null) {
      R = radiusFromDegree(D, defn);
      if (R == null) return { ok: false, error: "That degree of curve does not give a valid radius (chord definition needs R ≥ 50 units)." };
    }
    if (R != null && D == null) {
      D = degreeFromRadius(R, defn);
    }

    var known = [];
    if (R != null) known.push("R");
    if (delta != null) known.push("delta");
    if (L != null) known.push("L");
    if (T != null) known.push("T");
    if (C != null) known.push("C");
    if (E != null) known.push("E");
    if (M != null) known.push("M");
    /* R and D count as one size parameter */
    if (known.length < 2) {
      return { ok: false, error: "Enter any two curve elements (radius and degree of curve count as the same element). For example R and Δ, D and L, or T and the long chord." };
    }

    function fromRDelta() {
      return (R != null && delta != null) ? elementsFromRD(R, delta) : null;
    }
    function applyPair() {
      var el, x, fn, solved;
      if (R != null && delta != null) return elementsFromRD(R, delta);
      if (R != null && L != null) { delta = (L / R) * (180 / PI); return elementsFromRD(R, delta); }
      if (R != null && T != null) { delta = 2 * Math.atan(T / R) * 180 / PI; return elementsFromRD(R, delta); }
      if (R != null && C != null) {
        if (C > 2 * R + 1e-9) return { error: "The long chord cannot be longer than the diameter (2R)." };
        delta = 2 * Math.asin(Math.min(1, C / (2 * R))) * 180 / PI;
        return elementsFromRD(R, delta);
      }
      if (R != null && E != null) {
        x = 1 / (1 + E / R);
        if (x <= 0 || x > 1) return { error: "That external and radius do not form a valid curve." };
        delta = 2 * Math.acos(x) * 180 / PI;
        return elementsFromRD(R, delta);
      }
      if (R != null && M != null) {
        if (M > R + 1e-9) return { error: "The middle ordinate cannot be greater than the radius for a curve of 180° or less." };
        x = 1 - M / R;
        if (x < -1 || x > 1) return { error: "That middle ordinate and radius do not form a valid curve." };
        delta = 2 * Math.acos(Math.max(-1, Math.min(1, x))) * 180 / PI;
        return elementsFromRD(R, delta);
      }
      if (delta != null && L != null) { R = L / (delta * PI / 180); return elementsFromRD(R, delta); }
      if (delta != null && T != null) {
        x = Math.tan((delta * PI / 180) / 2);
        if (Math.abs(x) < 1e-15) return { error: "Delta is too small to compute a radius from the tangent." };
        R = T / x; return elementsFromRD(R, delta);
      }
      if (delta != null && C != null) {
        x = 2 * Math.sin((delta * PI / 180) / 2);
        if (Math.abs(x) < 1e-15) return { error: "Delta is too small to compute a radius from the chord." };
        R = C / x; return elementsFromRD(R, delta);
      }
      if (delta != null && E != null) {
        x = 1 / Math.cos((delta * PI / 180) / 2) - 1;
        if (x <= 0) return { error: "That delta and external do not form a valid curve." };
        R = E / x; return elementsFromRD(R, delta);
      }
      if (delta != null && M != null) {
        x = 1 - Math.cos((delta * PI / 180) / 2);
        if (x <= 0) return { error: "That delta and middle ordinate do not form a valid curve." };
        R = M / x; return elementsFromRD(R, delta);
      }
      /* No R or delta: solve for delta in (0, 180°) */
      var lo = 0.0001 * PI / 180, hi = 179.999 * PI / 180;
      if (L != null && T != null) {
        fn = function (th) { return th / Math.tan(th / 2) - L / T; };
        solved = bisectSolve(fn, lo, hi);
      } else if (L != null && C != null) {
        fn = function (th) { return th / (2 * Math.sin(th / 2)) - L / C; };
        solved = bisectSolve(fn, lo, hi);
      } else if (L != null && E != null) {
        fn = function (th) { return th / (1 / Math.cos(th / 2) - 1) - L / E; };
        solved = bisectSolve(fn, lo, hi);
      } else if (L != null && M != null) {
        fn = function (th) { return th / (1 - Math.cos(th / 2)) - L / M; };
        solved = bisectSolve(fn, lo, hi);
      } else if (T != null && C != null) {
        x = C / (2 * T);
        if (x < -1 || x > 1) return { error: "That tangent and long chord do not form a valid curve (C must be ≤ 2T)." };
        delta = 2 * Math.acos(Math.max(-1, Math.min(1, x))) * 180 / PI;
        x = Math.tan((delta * PI / 180) / 2);
        if (Math.abs(x) < 1e-15) return { error: "That tangent and long chord do not form a valid curve." };
        R = T / x;
        return elementsFromRD(R, delta);
      } else if (T != null && E != null) {
        /* tan(Δ/4) = E/T */
        delta = 4 * Math.atan(E / T) * 180 / PI;
        x = Math.tan((delta * PI / 180) / 2);
        if (x <= 0) return { error: "That tangent and external do not form a valid curve." };
        R = T / x;
        return elementsFromRD(R, delta);
      } else if (T != null && M != null) {
        fn = function (th) { return (1 - Math.cos(th / 2)) / Math.tan(th / 2) - M / T; };
        solved = bisectSolve(fn, lo, hi);
      } else if (C != null && E != null) {
        fn = function (th) { return (2 * Math.sin(th / 2)) / (1 / Math.cos(th / 2) - 1) - C / E; };
        solved = bisectSolve(fn, lo, hi);
      } else if (C != null && M != null) {
        fn = function (th) { return (2 * Math.sin(th / 2)) / (1 - Math.cos(th / 2)) - C / M; };
        solved = bisectSolve(fn, lo, hi);
      } else if (E != null && M != null) {
        fn = function (th) { return (1 / Math.cos(th / 2) - 1) / (1 - Math.cos(th / 2)) - E / M; };
        solved = bisectSolve(fn, lo, hi);
      } else {
        return { error: "That combination of inputs does not determine a unique circular curve." };
      }
      if (solved == null) return { error: "Could not solve a circular curve from those two elements (the combination may be impossible)." };
      delta = solved * 180 / PI;
      if (L != null) R = L / solved;
      else if (T != null) R = T / Math.tan(solved / 2);
      else if (C != null) R = C / (2 * Math.sin(solved / 2));
      else if (E != null) R = E / (1 / Math.cos(solved / 2) - 1);
      else if (M != null) R = M / (1 - Math.cos(solved / 2));
      return elementsFromRD(R, delta);
    }

    el = applyPair();
    var el;
    if (!el || el.error) return { ok: false, error: (el && el.error) || "Could not solve the curve from those inputs." };

    /* If more than two elements were entered, check consistency. */
    function mismatch(label, got, want) {
      if (want == null || got == null) return null;
      if (close(got, want, Math.max(1e-6, 1e-6 * Math.abs(want)))) return null;
      return label;
    }
    var bad = mismatch("radius", el.R, num(opts.R)) || mismatch("degree of curve", degreeFromRadius(el.R, defn), num(opts.D)) ||
      mismatch("delta", el.delta, num(opts.delta)) || mismatch("arc length", el.L, num(opts.L)) ||
      mismatch("tangent", el.T, num(opts.T)) || mismatch("long chord", el.C, num(opts.C)) ||
      mismatch("external", el.E, num(opts.E)) || mismatch("middle ordinate", el.M, num(opts.M));
    if (bad) return { ok: false, error: "The entered " + bad + " does not agree with the curve fixed by the other elements. Clear it, or change the values so they are consistent." };

    D = degreeFromRadius(el.R, defn);
    var out = {
      ok: true,
      R: el.R, D: D, degreeDef: defn,
      delta: el.delta, L: el.L, T: el.T, C: el.C, E: el.E, M: el.M
    };

    /* Geometry: optional PC / PI / PT + back-tangent bearing + L/R */
    var dir = opts.direction === "left" ? "left" : (opts.direction === "right" ? "right" : null);
    var backAz = (opts.backAz != null && isFinite(opts.backAz)) ? normAz(opts.backAz) : null;
    var sign = dir === "left" ? -1 : (dir === "right" ? 1 : null);
    out.chordAz = (backAz != null && sign != null) ? normAz(backAz + sign * el.delta / 2) : null;
    out.chordBearing = out.chordAz != null ? azToBearing(out.chordAz) : null;

    var pc = opts.pc && isFinite(opts.pc.n) && isFinite(opts.pc.e) ? { n: opts.pc.n, e: opts.pc.e } : null;
    var pi = opts.pi && isFinite(opts.pi.n) && isFinite(opts.pi.e) ? { n: opts.pi.n, e: opts.pi.e } : null;
    var pt = opts.pt && isFinite(opts.pt.n) && isFinite(opts.pt.e) ? { n: opts.pt.n, e: opts.pt.e } : null;
    var pcSta = num(opts.pcSta), piSta = num(opts.piSta), ptSta = num(opts.ptSta);

    if (backAz != null && sign != null) {
      var radAz = normAz(backAz + sign * 90); /* PC toward radius point */
      var aheadAz = normAz(backAz + sign * el.delta);
      function at(from, az, dist) {
        return { n: from.n + dist * Math.cos(azRad(az)), e: from.e + dist * Math.sin(azRad(az)) };
      }
      if (pc) {
        pi = at(pc, backAz, el.T);
        var rp = at(pc, radAz, el.R);
        pt = at(rp, normAz(radAz + 180 + sign * el.delta), el.R);
        out.pc = pc; out.pi = pi; out.pt = pt; out.rp = rp;
      } else if (pi) {
        pc = at(pi, normAz(backAz + 180), el.T);
        pt = at(pi, aheadAz, el.T);
        rp = at(pc, radAz, el.R);
        out.pc = pc; out.pi = pi; out.pt = pt; out.rp = rp;
      } else if (pt) {
        /* back Az is still the incoming tangent at PC; ahead at PT is back+sign*Δ */
        pi = at(pt, normAz(aheadAz + 180), el.T);
        pc = at(pi, normAz(backAz + 180), el.T);
        rp = at(pc, radAz, el.R);
        out.pc = pc; out.pi = pi; out.pt = pt; out.rp = rp;
      }
      out.backAz = backAz;
      out.aheadAz = aheadAz;
      out.aheadBearing = azToBearing(aheadAz);
      out.radialPcAz = radAz;
      out.radialPcBearing = azToBearing(radAz);
      out.direction = dir;
    }

    if (out.pc) {
      if (pcSta != null) {
        out.pcSta = pcSta;
        out.piSta = pcSta + el.T;
        out.ptSta = pcSta + el.L;
      } else if (piSta != null) {
        out.piSta = piSta;
        out.pcSta = piSta - el.T;
        out.ptSta = piSta + el.T;
      } else if (ptSta != null) {
        out.ptSta = ptSta;
        out.pcSta = ptSta - el.L;
        out.piSta = ptSta - el.T;
      }
    } else {
      if (pcSta != null) { out.pcSta = pcSta; out.piSta = pcSta + el.T; out.ptSta = pcSta + el.L; }
      else if (piSta != null) { out.piSta = piSta; out.pcSta = piSta - el.T; out.ptSta = piSta + el.T; }
      else if (ptSta != null) { out.ptSta = ptSta; out.pcSta = ptSta - el.L; out.piSta = ptSta - el.T; }
    }

    var interval = num(opts.interval);
    if (interval != null && interval <= 0) interval = null;
    if (out.pcSta != null && interval) {
      out.table = stakingTable(out, interval);
    }
    var atSta = num(opts.atSta);
    var offset = num(opts.offset) || 0; /* positive to the right of ahead direction along the curve */
    if (atSta != null && out.pcSta != null && out.pc && backAz != null && sign != null) {
      out.atPoint = pointAtStation(out, atSta, offset);
    }
    return out;
  }

  function pointAtStation(curve, sta, offset) {
    var s = sta - curve.pcSta;
    if (s < -1e-9 || s > curve.L + 1e-9) {
      return { ok: false, error: "That station is not on the curve (it must fall between PC and PT)." };
    }
    s = Math.max(0, Math.min(curve.L, s));
    var sign = curve.direction === "left" ? -1 : 1;
    var defl = (s / curve.L) * (curve.delta / 2); /* degrees */
    var chord = 2 * curve.R * Math.sin(defl * PI / 180);
    var chAz = normAz(curve.backAz + sign * defl);
    var n = curve.pc.n + chord * Math.cos(azRad(chAz));
    var e = curve.pc.e + chord * Math.sin(azRad(chAz));
    if (offset) {
      var tanAz = normAz(curve.backAz + sign * 2 * defl);
      var offAz = normAz(tanAz + 90); /* right of the tangent ahead */
      n += offset * Math.cos(azRad(offAz));
      e += offset * Math.sin(azRad(offAz));
    }
    return { ok: true, sta: sta, offset: offset || 0, n: n, e: e, deflection: defl, chordFromPc: chord, chordAz: chAz };
  }

  function stakingTable(curve, interval) {
    var rows = [], sta;
    function add(sta) {
      var p = pointAtStation(curve, sta, 0);
      if (p && p.ok) rows.push(p);
    }
    add(curve.pcSta);
    var first = Math.ceil((curve.pcSta + 1e-9) / interval) * interval;
    for (sta = first; sta < curve.ptSta - 1e-9; sta += interval) add(sta);
    add(curve.ptSta);
    return rows;
  }

  function hcurveSelfTest() {
    var rows = [];
    var R = 1000, delta = 90;
    var L = 1000 * PI / 2, T = 1000, C = 2 * 1000 * Math.sin(PI / 4), E = 1000 * (Math.SQRT2 - 1), M = 1000 * (1 - Math.SQRT2 / 2);
    var D = 18000 / (PI * 1000);
    var r = computeHorizontalCurve({ R: R, delta: delta });
    var ok = !!(r && r.ok && close(r.L, L, 1e-8) && close(r.T, T, 1e-8) && close(r.C, C, 1e-8) && close(r.E, E, 1e-8) && close(r.M, M, 1e-8) && close(r.D, D, 1e-8));
    rows.push({ name: "SAMPLE R=1000 Δ=90° elements", pass: ok, detail: r.ok ? ("L " + r.L + " T " + r.T + " C " + r.C + " E " + r.E + " M " + r.M + " D " + r.D) : (r.error || "fail") });

    var r2 = computeHorizontalCurve({ L: L, T: T });
    rows.push({ name: "same curve from L and T", pass: !!(r2.ok && close(r2.R, 1000, 1e-6) && close(r2.delta, 90, 1e-6)), detail: r2.ok ? ("R " + r2.R + " Δ " + r2.delta) : (r2.error || "fail") });

    var geo = computeHorizontalCurve({
      R: 1000, delta: 90, backAz: 0, direction: "right",
      pc: { n: 5000, e: 5000 }, pcSta: 1000, interval: 100
    });
    var geoOk = !!(geo.ok && geo.pi && close(geo.pi.n, 6000, 1e-6) && close(geo.pi.e, 5000, 1e-6) &&
      close(geo.rp.n, 5000, 1e-6) && close(geo.rp.e, 6000, 1e-6) &&
      close(geo.pt.n, 6000, 1e-6) && close(geo.pt.e, 6000, 1e-6) &&
      geo.chordBearing && /N/.test(geo.chordBearing) && /E/.test(geo.chordBearing) &&
      close(geo.chordAz, 45, 1e-6) && geo.ptSta && close(geo.ptSta, 1000 + L, 1e-6));
    rows.push({ name: "SAMPLE PC 5000/5000 north, right 90°, T=1000", pass: geoOk, detail: geo.ok && geo.pt ? ("PI " + geo.pi.n + "," + geo.pi.e + " RP " + geo.rp.n + "," + geo.rp.e + " PT " + geo.pt.n + "," + geo.pt.e + " ch " + geo.chordBearing) : (geo.error || "fail") });

    var bad = computeHorizontalCurve({ R: 100, C: 250 });
    rows.push({ name: "chord longer than diameter is rejected", pass: !!(!bad.ok && /diameter/i.test(bad.error || "")), detail: bad.error || "no error" });

    var one = computeHorizontalCurve({ R: 100 });
    rows.push({ name: "a single element is not enough", pass: !!(!one.ok && /two/i.test(one.error || "")), detail: one.error || "no error" });

    return { ok: rows.every(function (row) { return row.pass; }), rows: rows };
  }

  function computeVerticalCurve(opts) {
    opts = opts || {};
    function num(v) { return (v == null || v === "" || !isFinite(Number(v))) ? null : Number(v); }
    var g1 = num(opts.g1), g2 = num(opts.g2);
    var L = num(opts.L), K = num(opts.K);
    var pviSta = num(opts.pviSta), pviElev = num(opts.pviElev);
    if (g1 == null || g2 == null) return { ok: false, error: "Enter both grades g1 and g2 in percent." };
    var A = g2 - g1;
    if (L == null && K != null) {
      if (K <= 0) return { ok: false, error: "K must be greater than zero." };
      if (Math.abs(A) < 1e-12) return { ok: false, error: "K is L / |A|, but A is zero (g1 equals g2), so L cannot be found from K." };
      L = K * Math.abs(A);
    }
    if (L == null || L <= 0) return { ok: false, error: "Enter a curve length L greater than zero, or a K value (L = K × |A|)." };
    if (Math.abs(A) < 1e-12) K = Infinity;
    else K = L / Math.abs(A);
    if (pviSta == null) return { ok: false, error: "Enter the PVI station (for example 12+34.56 or 1234.56)." };
    if (pviElev == null) return { ok: false, error: "Enter the PVI elevation." };

    var half = L / 2;
    var bvcSta = pviSta - half;
    var evcSta = pviSta + half;
    var bvcElev = pviElev - (g1 / 100) * half;
    var evcElev = pviElev + (g2 / 100) * half;
    var r = A / (100 * L); /* d²y/dx², x from BVC */
    function elevAtX(x) { return bvcElev + (g1 / 100) * x + 0.5 * r * x * x; }
    function elevAtSta(sta) { return elevAtX(sta - bvcSta); }

    var turn = null;
    if (Math.abs(A) > 1e-12) {
      var xTurn = -g1 * L / A;
      if (xTurn >= -1e-9 && xTurn <= L + 1e-9) {
        xTurn = Math.max(0, Math.min(L, xTurn));
        turn = { sta: bvcSta + xTurn, elev: elevAtX(xTurn), kind: A < 0 ? "high" : "low" };
      }
    }

    var interval = num(opts.interval);
    if (interval != null && interval <= 0) interval = null;
    var table = [];
    function addSta(sta) {
      table.push({ sta: sta, x: sta - bvcSta, elev: elevAtSta(sta) });
    }
    if (interval) {
      addSta(bvcSta);
      var first = Math.ceil((bvcSta + 1e-9) / interval) * interval;
      var sta;
      for (sta = first; sta < evcSta - 1e-9; sta += interval) addSta(sta);
      addSta(evcSta);
    }
    var atStas = opts.atStas || [];
    var at = [];
    var i, s;
    for (i = 0; i < atStas.length; i++) {
      s = num(atStas[i]);
      if (s == null) continue;
      if (s < bvcSta - 1e-9 || s > evcSta + 1e-9) {
        at.push({ sta: s, ok: false, error: "Station " + formatStation(s) + " is not on the curve (BVC " + formatStation(bvcSta) + " to EVC " + formatStation(evcSta) + ")." });
      } else at.push({ sta: s, ok: true, elev: elevAtSta(s) });
    }

    return {
      ok: true,
      g1: g1, g2: g2, A: A, L: L, K: K,
      pviSta: pviSta, pviElev: pviElev,
      bvcSta: bvcSta, evcSta: evcSta, bvcElev: bvcElev, evcElev: evcElev,
      turn: turn,
      table: table,
      at: at,
      elevAtSta: elevAtSta
    };
  }

  function vcurveSelfTest() {
    var rows = [];
    var r = computeVerticalCurve({ g1: 2, g2: -2, L: 400, pviSta: 2000, pviElev: 100, interval: 50, atStas: [2000, 1800, 2200] });
    var ok = !!(r && r.ok && close(r.A, -4, 1e-12) && close(r.K, 100, 1e-12) &&
      close(r.bvcSta, 1800, 1e-12) && close(r.evcSta, 2200, 1e-12) &&
      close(r.bvcElev, 96, 1e-12) && close(r.evcElev, 96, 1e-12) &&
      r.turn && r.turn.kind === "high" && close(r.turn.sta, 2000, 1e-12) && close(r.turn.elev, 98, 1e-12) &&
      r.at[0] && r.at[0].ok && close(r.at[0].elev, 98, 1e-12));
    rows.push({ name: "SAMPLE crest g1=+2% g2=−2% L=400 PVI 20+00 elev 100", pass: ok, detail: r.ok ? ("A " + r.A + " K " + r.K + " BVC " + r.bvcElev + " high " + (r.turn && r.turn.elev)) : (r.error || "fail") });

    var miss = computeVerticalCurve({ g1: 1, g2: 2 });
    rows.push({ name: "missing L is rejected", pass: !!(!miss.ok && /length/i.test(miss.error || "")), detail: miss.error || "no error" });

    var k = computeVerticalCurve({ g1: 2, g2: -2, K: 100, pviSta: 2000, pviElev: 100 });
    rows.push({ name: "L from K = L/|A|", pass: !!(k.ok && close(k.L, 400, 1e-12)), detail: k.ok ? ("L " + k.L) : (k.error || "fail") });

    return { ok: rows.every(function (row) { return row.pass; }), rows: rows };
  }

  global.FNCogo = {
    azToBearing: azToBearing,
    angToDms: angToDms,
    parseStation: parseStation,
    formatStation: formatStation,
    parseGradePct: parseGradePct,
    parseRatio: parseRatio,
    computeTraverseClosure: computeTraverseClosure,
    traverseSelfTest: traverseSelfTest,
    computeHorizontalCurve: computeHorizontalCurve,
    hcurveSelfTest: hcurveSelfTest,
    pointAtStation: pointAtStation,
    computeVerticalCurve: computeVerticalCurve,
    vcurveSelfTest: vcurveSelfTest
  };
})(window);
