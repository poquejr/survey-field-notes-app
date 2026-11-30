/* Coordinate systems for grid-to-geographic conversion.
   SPCS 83 parameters are the official NGS values in js/spcs83-params.js,
   parsed from tblspc.for (SPCS83 2.1, Stem constants) with Guam 5400 from
   NOAA SP NOS NGS 13 (2018) Appendix A. Longitudes are east-positive.
   Scale rule from NGS drgppc.for: SF = 1 - 1/denom, except HI 5 (exact 1).
   Alaska Zone 1 uses Hotine Oblique Mercator variant A (+no_uoff).
   CA_ZONE_1..6 remain as aliases so existing jobs keep working.

   Verification (not fabricated) includes:
     PID GT1811 WHITNEY, NAD 83(1992) 36°34'42.89133"N 118°17'31.18182"W,
     SPC CA 4 N 638,407.861 m, E 2,063,362.492 m
     https://www.ngs.noaa.gov/cgi-bin/ds_mark.prl?PidBox=GT1811
   and NGS NCAT checks for zones outside California (see REQUIREMENTS).
   KML is a WGS84 context; NAD83 geographic is plotted as-is and the
   job CRS/datum/epoch is written into the description. No silent datum shift.
*/
(function (global) {
  "use strict";

  var USFT = 1200 / 3937; /* metres per US survey foot (exact) */
  var GRS80_GEOG = "+proj=longlat +ellps=GRS80 +no_defs";

  /* Kept so older jobs and tools that still mention CA_ZONE_* keep working. */
  var CA_ZONE_FIPS = {
    CA_ZONE_1: "0401", CA_ZONE_2: "0402", CA_ZONE_3: "0403",
    CA_ZONE_4: "0404", CA_ZONE_5: "0405", CA_ZONE_6: "0406"
  };

  function spcsList() {
    return (global.SPCS83_ZONES || []);
  }

  function resolveZoneId(zoneId) {
    if (!zoneId) return "";
    if (CA_ZONE_FIPS[zoneId]) return "SPC_" + CA_ZONE_FIPS[zoneId];
    if (/^\d{4}$/.test(zoneId)) return "SPC_" + zoneId;
    return zoneId;
  }

  function spcZone(zoneId) {
    var id = resolveZoneId(zoneId);
    var list = spcsList();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === id || list[i].fips === zoneId) return list[i];
    }
    return null;
  }

  /* Legacy object used by older tools code; now a view onto official CA zones. */
  var CA_ZONES = {};
  Object.keys(CA_ZONE_FIPS).forEach(function (id) {
    var z = spcZone(id);
    CA_ZONES[id] = z ? {
      label: z.label + " (NAD83)",
      fips: z.fips,
      lat0: z.lat0, lon0: z.lon0, sp1: z.sp1, sp2: z.sp2, fe: z.fe, fn: z.fn
    } : { label: id };
  });

  function unitOffsets(z, units) {
    var x0 = z.fe, y0 = z.fn, unit = "m";
    if (units === "us-ft") { x0 = z.fe / USFT; y0 = z.fn / USFT; unit = "us-ft"; }
    else if (units === "intl-ft") { x0 = z.fe / 0.3048; y0 = z.fn / 0.3048; unit = "ft"; }
    return { x0: x0, y0: y0, unit: unit };
  }

  function spcDef(z, units) {
    var u = unitOffsets(z, units || "m");
    if (z.proj === "L") {
      return "+proj=lcc +lat_1=" + z.sp1 + " +lat_2=" + z.sp2 +
        " +lat_0=" + z.lat0 + " +lon_0=" + z.lon0 +
        " +x_0=" + u.x0 + " +y_0=" + u.y0 +
        " +ellps=GRS80 +units=" + u.unit + " +no_defs";
    }
    if (z.proj === "T") {
      return "+proj=tmerc +lat_0=" + z.lat0 + " +lon_0=" + z.lon0 +
        " +k=" + z.k0 +
        " +x_0=" + u.x0 + " +y_0=" + u.y0 +
        " +ellps=GRS80 +units=" + u.unit + " +no_defs";
    }
    if (z.proj === "O") {
      /* Hotine Oblique Mercator variant A (EPSG 9812). Required for Alaska Zone 1. */
      return "+proj=omerc +no_uoff +lat_0=" + z.lat0 + " +lonc=" + z.lonc +
        " +alpha=" + z.alpha + " +k=" + z.k0 +
        " +x_0=" + u.x0 + " +y_0=" + u.y0 +
        " +ellps=GRS80 +units=" + u.unit + " +no_defs";
    }
    return null;
  }

  function zoneOptions() {
    var out = [];
    spcsList().forEach(function (z) {
      var group = (z.states && z.states[0]) ? z.states[0] : "Other";
      out.push({ id: z.id, label: z.label + " (NAD83)", group: group, fips: z.fips });
    });
    var z, h;
    for (z = 1; z <= 60; z++) {
      for (h = 0; h < 2; h++) {
        var ns = h ? "S" : "N";
        out.push({ id: "UTM_" + z + ns, label: "UTM Zone " + z + ns + " (NAD83/WGS84 ellipsoid)", group: "UTM" });
      }
    }
    out.push({ id: "GEOGRAPHIC", label: "Geographic (lat/long already — no grid conversion)", group: "Geographic" });
    return out;
  }

  function projDef(zoneId, units) {
    if (!zoneId) return null;
    if (zoneId === "GEOGRAPHIC") return null;
    var z = spcZone(zoneId);
    if (z) return spcDef(z, units || "m");
    var m = /^UTM_(\d+)([NS])$/.exec(zoneId);
    if (m) {
      var def = "+proj=utm +zone=" + m[1] + " +ellps=GRS80 +units=m +no_defs";
      if (m[2] === "S") def += " +south";
      return def;
    }
    return null;
  }

  function toMetersEastNorth(e, n, units) {
    if (units === "us-ft") return { e: e * USFT, n: n * USFT };
    if (units === "intl-ft") return { e: e * 0.3048, n: n * 0.3048 };
    return { e: e, n: n };
  }

  function gridToLonLat(east, north, zoneId, units) {
    if (zoneId === "GEOGRAPHIC") {
      return { lon: east, lat: north, skipped: true };
    }
    if (typeof proj4 !== "function") throw new Error("proj4 is not loaded");
    var def = projDef(zoneId, "m");
    if (!def) throw new Error("No projection for " + zoneId);
    var en = toMetersEastNorth(Number(east), Number(north), units || "m");
    var ll = proj4(def, GRS80_GEOG, [en.e, en.n]);
    return { lon: ll[0], lat: ll[1] };
  }

  function lonLatToGrid(lon, lat, zoneId, units) {
    if (zoneId === "GEOGRAPHIC") {
      return { e: Number(lon), n: Number(lat), skipped: true };
    }
    if (typeof proj4 !== "function") throw new Error("proj4 is not loaded");
    var def = projDef(zoneId, "m");
    if (!def) throw new Error("No projection for " + zoneId);
    var en = proj4(GRS80_GEOG, def, [Number(lon), Number(lat)]);
    var e = en[0], n = en[1];
    if (units === "us-ft") return { e: e / USFT, n: n / USFT };
    if (units === "intl-ft") return { e: e / 0.3048, n: n / 0.3048 };
    return { e: e, n: n };
  }

  function dmsToDeg(d, m, s, hemi) {
    var sign = 1;
    var H = String(hemi || "").toUpperCase();
    if (H === "S" || H === "W" || Number(d) < 0) sign = -1;
    var deg = Math.abs(Number(d) || 0) + (Number(m) || 0) / 60 + (Number(s) || 0) / 3600;
    return sign * deg;
  }

  function degToDms(deg, kind) {
    if (deg == null || isNaN(Number(deg))) return "";
    var x = Number(deg);
    var hemi = kind === "lon" ? (x >= 0 ? "E" : "W") : (x >= 0 ? "N" : "S");
    x = Math.abs(x);
    var d = Math.floor(x + 1e-12);
    var mFull = (x - d) * 60;
    var m = Math.floor(mFull + 1e-12);
    var s = (mFull - m) * 60;
    if (s >= 59.9995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    function pad(n, w) { return String(n).padStart(w, "0"); }
    return d + "° " + pad(m, 2) + "' " + s.toFixed(5) + '" ' + hemi;
  }

  /* Compact survey form, e.g. 34°14'44.91467"N — 5 decimal seconds, no spaces. */
  function degToDmsCompact(deg, kind) {
    var spaced = degToDms(deg, kind);
    if (!spaced) return "";
    return spaced.replace(/\s+/g, "");
  }

  function parseAngle(text) {
    var raw = String(text || "").trim();
    if (!raw) return null;
    var hemi = "";
    var t = raw;
    var lead = t.match(/^([NSEW])\s*(.+)$/i);
    if (lead) { hemi = lead[1]; t = lead[2].trim(); }
    var trail = t.match(/^(.+?)(?:\s+|["″'′°])([NSEW])$/i);
    if (trail) { hemi = trail[2]; t = trail[1].trim(); }
    if (/^[+-]?\d+(?:\.\d+)?$/.test(t)) return dmsToDeg(t, 0, 0, hemi);
    var norm = t.replace(/degrees?|deg\b/ig, "°")
      .replace(/minutes?|mins\b/ig, "'")
      .replace(/seconds?|secs\b/ig, '"');
    norm = norm.replace(/(\d)\s*[dD]\s*/g, "$1°");
    norm = norm.replace(/(\d)\s*[mM]\s*(?=\d|$)/g, "$1'");
    norm = norm.replace(/(\d)\s*[sS]\s*$/g, "$1\"");
    while (/(\d)-(\d)/.test(norm)) norm = norm.replace(/(\d)-(\d)/, "$1 $2");
    var dms = norm.match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*'?\s*(?:(\d+(?:\.\d+)?)\s*"?)?)?$/);
    if (dms) return dmsToDeg(dms[1], dms[2], dms[3], hemi);
    return null;
  }

  function isComplete(crs) {
    if (!crs) return false;
    return !!(crs.crsZone && crs.crsEpoch && crs.crsEpochConfirmed && crs.crsVertical);
  }

  function missingList(crs) {
    crs = crs || {};
    var miss = [];
    if (!crs.crsZone) miss.push("projection / zone");
    if (!crs.crsEpoch) miss.push("epoch");
    if (!crs.crsEpochConfirmed) miss.push("epoch confirmation");
    if (!crs.crsVertical) miss.push("vertical datum");
    return miss;
  }

  function formatLine(crs) {
    if (!crs) return "Coordinate system not set";
    var parts = [];
    if (crs.crsZone) {
      var opt = zoneOptions().filter(function (z) { return z.id === crs.crsZone || z.id === resolveZoneId(crs.crsZone); })[0];
      parts.push(opt ? opt.label : crs.crsZone);
    }
    if (crs.crsEpoch) parts.push("epoch " + crs.crsEpoch + (crs.crsEpochConfirmed ? " (confirmed)" : " (unconfirmed)"));
    var units = crs.crsUnits || "us-ft";
    if (units === "intl-ft") parts.push("international ft");
    else if (units === "m") parts.push("metres");
    else parts.push("US survey ft");
    if (crs.crsVertical) parts.push(crs.crsVertical);
    if (crs.crsGeoid) parts.push(crs.crsGeoid);
    if (crs.crsScaleOne) parts.push("scale factor 1 (grid = ground)");
    else if (crs.crsScaleFactor) parts.push("CSF " + crs.crsScaleFactor);
    return parts.length ? parts.join(", ") : "Coordinate system not set";
  }

  function verifyNgsGt1811() {
    var pubLat = 36 + 34 / 60 + 42.89133 / 3600;
    var pubLon = -(118 + 17 / 60 + 31.18182 / 3600);
    var got = gridToLonLat(2063362.492, 638407.861, "CA_ZONE_4", "m");
    var dLatM = (got.lat - pubLat) * (Math.PI / 180) * 6378137;
    var dLonM = (got.lon - pubLon) * (Math.PI / 180) * 6378137 * Math.cos(pubLat * Math.PI / 180);
    return {
      source: "NGS datasheet PID GT1811 WHITNEY, NAD 83(1992), SPC CA 4 metres",
      url: "https://www.ngs.noaa.gov/cgi-bin/ds_mark.prl?PidBox=GT1811",
      published: { lat: pubLat, lon: pubLon, n: 638407.861, e: 2063362.492 },
      computed: got,
      residualMetersApprox: { dN: dLatM, dE: dLonM, horiz: Math.sqrt(dLatM * dLatM + dLonM * dLonM) }
    };
  }

  global.FNCrs = {
    USFT: USFT,
    GRS80_GEOG: GRS80_GEOG,
    zoneOptions: zoneOptions,
    projDef: projDef,
    gridToLonLat: gridToLonLat,
    lonLatToGrid: lonLatToGrid,
    dmsToDeg: dmsToDeg,
    degToDms: degToDms,
    degToDmsCompact: degToDmsCompact,
    parseAngle: parseAngle,
    isComplete: isComplete,
    missingList: missingList,
    formatLine: formatLine,
    verifyNgsGt1811: verifyNgsGt1811,
    spcZone: spcZone,
    resolveZoneId: resolveZoneId,
    CA_ZONES: CA_ZONES,
    CA_ZONE_FIPS: CA_ZONE_FIPS
  };
})(window);
