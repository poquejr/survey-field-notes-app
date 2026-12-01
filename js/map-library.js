/* Map Library — per-state KMZ files for Google Earth, plus on-demand sections, SMA, and FEMA.
   No in-app map. Official public-domain sources are listed in maps/index.json. */
(function (global) {
  "use strict";

  var CACHE = "field-notes-maps-v3";
  var homeEl = null;
  var api = {};
  var catalog = null;
  var zonesFc = null;
  var currentState = "";
  var lastLookup = null;
  var pickedZoneId = "";

  var PROJ_LABELS = {
    L: "Lambert conformal conic",
    T: "Transverse Mercator",
    O: "Hotine Oblique Mercator"
  };


  function $(id) { return document.getElementById(id); }
  function esc(s) { return api.esc ? api.esc(s) : String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); }
  function toast(m) { if (api.toast) api.toast(m); }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  function mapsUrl(rel) {
    if (!rel) return "";
    if (/^https?:/i.test(rel)) return rel;
    if (rel.indexOf("./") === 0 || rel.indexOf("maps/") === 0) return rel.charAt(0) === "." ? rel : ("./" + rel);
    return "./" + rel;
  }

  function fileName(rel) {
    var parts = String(rel || "").split("/");
    return parts[parts.length - 1] || "layer.kmz";
  }

  function openCache() {
    if (!global.caches) return Promise.resolve(null);
    return caches.open(CACHE);
  }

  function cachedKeys() {
    return openCache().then(function (cache) {
      if (!cache) return {};
      return cache.keys().then(function (reqs) {
        var out = {};
        reqs.forEach(function (r) { out[r.url] = true; });
        return out;
      });
    });
  }

  function absoluteUrl(rel) {
    try { return new URL(mapsUrl(rel), location.href).href; } catch (e) { return mapsUrl(rel); }
  }

  function fetchAndCache(rel) {
    var url = mapsUrl(rel);
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("Could not download " + fileName(rel));
      var copy = res.clone();
      return openCache().then(function (cache) {
        if (cache) cache.put(absoluteUrl(rel), copy);
        return res.blob();
      });
    });
  }

  function uncache(rel) {
    return openCache().then(function (cache) {
      if (!cache) return;
      return cache.delete(absoluteUrl(rel));
    });
  }

  function downloadLayer(rel, name) {
    return fetchAndCache(rel).then(function (blob) {
      var save = (api.saveBlob || (global.FNPlatform && FNPlatform.saveBlob));
      if (save) return save(blob, name || fileName(rel));
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name || fileName(rel);
      a.click();
    }).then(function () {
      toast("Saved " + (name || fileName(rel)) + " — open it in Google Earth");
      render();
    }).catch(function (err) { toast(err.message || "Download failed"); });
  }

  function downloadAllForState(st) {
    var rec = catalog && catalog.states && catalog.states[st];
    if (!rec) return;
    var layers = (rec.layers || []).filter(function (l) { return !l.optional; });
    var skipped = (rec.layers || []).filter(function (l) { return l.optional; }).length;
    var i = 0;
    function next() {
      if (i >= layers.length) {
        toast("All " + rec.name + " layers are on this device" +
          (skipped ? " (section lines are an optional extra download)" : ""));
        render();
        return;
      }
      var layer = layers[i++];
      fetchAndCache(layer.file).then(next).catch(function (err) { toast(err.message || "Download failed"); });
    }
    next();
  }

  function clearStateCache(st) {
    var rec = catalog && catalog.states && catalog.states[st];
    if (!rec) return;
    Promise.all((rec.layers || []).map(function (l) { return uncache(l.file); })).then(function () {
      toast("Removed " + rec.name + " from the offline cache");
      render();
    });
  }

  /* Point-in-polygon for the compact nationwide zone file (no map library). */
  function ringContains(ring, x, y) {
    var inside = false, i, j, xi, yi, xj, yj;
    for (i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      xi = ring[i][0]; yi = ring[i][1];
      xj = ring[j][0]; yj = ring[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-20) + xi)) inside = !inside;
    }
    return inside;
  }
  function geomContains(geom, x, y) {
    if (!geom) return false;
    var t = geom.type, c = geom.coordinates, i, k;
    if (t === "Polygon") {
      if (!ringContains(c[0], x, y)) return false;
      for (i = 1; i < c.length; i++) if (ringContains(c[i], x, y)) return false;
      return true;
    }
    if (t === "MultiPolygon") {
      for (k = 0; k < c.length; k++) {
        if (!ringContains(c[k][0], x, y)) continue;
        var hole = false;
        for (i = 1; i < c[k].length; i++) if (ringContains(c[k][i], x, y)) hole = true;
        if (!hole) return true;
      }
    }
    return false;
  }
  function lookupZones(lat, lon) {
    if (!zonesFc) return [];
    var hits = [];
    (zonesFc.features || []).forEach(function (f) {
      if (geomContains(f.geometry, lon, lat)) hits.push(f.properties);
    });
    return hits;
  }

  function loadZones() {
    if (zonesFc) return Promise.resolve(zonesFc);
    return fetch("./maps/spcs83-zones.json").then(function (r) {
      if (!r.ok) throw new Error("Zone lookup file is missing");
      return r.json();
    }).then(function (fc) { zonesFc = fc; return fc; });
  }

  function parseLatLon() {
    var lat = FNCrs.parseAngle($("mapLat") && $("mapLat").value);
    var lon = FNCrs.parseAngle($("mapLon") && $("mapLon").value);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat: lat, lon: lon };
  }

  function useJobLocation() {
    if (!api.getJobLatLon) { toast("No job location is available yet"); return; }
    return Promise.resolve(api.getJobLatLon()).then(function (ll) {
      if (!ll || ll.lat == null || ll.lon == null) { toast("Add a control point or set the job coordinates first"); return; }
      if ($("mapLat")) $("mapLat").value = Number(ll.lat).toFixed(8);
      if ($("mapLon")) $("mapLon").value = Number(ll.lon).toFixed(8);
      return ll;
    });
  }

  function runLookup() {
    var ll = parseLatLon();
    if (!ll) { toast("Enter a latitude and longitude, or use the job location"); return; }
    loadZones().then(function () {
      lastLookup = { lat: ll.lat, lon: ll.lon, hits: lookupZones(ll.lat, ll.lon) };
      render();
    }).catch(function (err) { toast(err.message || "Lookup failed"); });
  }

  function xmlEsc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; });
  }

  function ringKml(ring) {
    return ring.map(function (p) { return p[0].toFixed(6) + "," + p[1].toFixed(6) + ",0"; }).join(" ");
  }
  function geomKml(geom) {
    if (!geom) return "";
    function poly(coords) {
      var outer = "<outerBoundaryIs><LinearRing><coordinates>" + ringKml(coords[0]) + "</coordinates></LinearRing></outerBoundaryIs>";
      var inner = coords.slice(1).map(function (r) {
        return "<innerBoundaryIs><LinearRing><coordinates>" + ringKml(r) + "</coordinates></LinearRing></innerBoundaryIs>";
      }).join("");
      return "<Polygon>" + outer + inner + "</Polygon>";
    }
    if (geom.type === "Polygon") return poly(geom.coordinates);
    if (geom.type === "MultiPolygon") return "<MultiGeometry>" + geom.coordinates.map(poly).join("") + "</MultiGeometry>";
    if (geom.type === "Point") return "<Point><coordinates>" + geom.coordinates[0].toFixed(6) + "," + geom.coordinates[1].toFixed(6) + ",0</coordinates></Point>";
    return "";
  }

  function featuresToKmz(docName, features, nameFn, descFn, style) {
    if (typeof style === "string") style = { line: style };
    style = style || {};
    var line = style.line || "ff2a4a7a";
    var fill = style.fill != null ? style.fill : "4a2a4a7a";
    var width = style.width != null ? style.width : 1.2;
    var fillOn = style.fillOn == null ? 1 : (style.fillOn ? 1 : 0);
    var places = features.map(function (f) {
      var g = geomKml(f.geometry);
      if (!g) return "";
      var props = f.properties || {};
      var ext = Object.keys(props).map(function (k) {
        if (props[k] == null || props[k] === "") return "";
        return "<Data name=\"" + xmlEsc(k) + "\"><value>" + xmlEsc(props[k]) + "</value></Data>";
      }).join("");
      return "<Placemark><name>" + xmlEsc(nameFn(props)) + "</name><styleUrl>#ly</styleUrl><description>" +
        xmlEsc(descFn(props)) + "</description><ExtendedData>" + ext + "</ExtendedData>" + g + "</Placemark>";
    }).join("");
    var kml = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' +
      xmlEsc(docName) + '</name><Style id="ly"><IconStyle><scale>0</scale></IconStyle><LabelStyle><color>00ffffff</color><scale>0</scale></LabelStyle><LineStyle><color>' + line + '</color><width>' + width + '</width></LineStyle><PolyStyle><color>' + fill + '</color><fill>' + fillOn + '</fill><outline>1</outline></PolyStyle></Style>' +
      places + "</Document></kml>";
    if (global.JSZip) {
      var z = new JSZip();
      z.file("doc.kml", kml);
      return z.generateAsync({ type: "blob", compression: "DEFLATE" });
    }
    return Promise.resolve(new Blob([kml], { type: "application/vnd.google-earth.kml+xml" }));
  }

  function queryPages(url, params, maxPages) {
    var all = [];
    var page = 0;
    maxPages = maxPages || 8;
    function once(offset) {
      var q = Object.assign({ resultRecordCount: 2000, resultOffset: offset, f: "geojson", outSR: 4326 }, params);
      var qs = Object.keys(q).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(q[k]); }).join("&");
      return fetch(url + (url.indexOf("?") >= 0 ? "&" : "?") + qs).then(function (r) {
        if (!r.ok) throw new Error("The map service returned " + r.status);
        return r.json();
      }).then(function (d) {
        if (d.error) throw new Error(d.error.message || "Map service query failed");
        var feats = d.features || [];
        all = all.concat(feats);
        page += 1;
        if (feats.length === 2000 && page < maxPages) return once(offset + feats.length);
        return { features: all, truncated: feats.length === 2000 && page >= maxPages };
      });
    }
    return once(0);
  }

  function metersBox(lat, lon, miles) {
    var m = (Number(miles) || 3) * 1609.344;
    var dLat = m / 111320;
    var dLon = m / (111320 * Math.max(Math.cos(lat * Math.PI / 180), 0.2));
    return (lon - dLon) + "," + (lat - dLat) + "," + (lon + dLon) + "," + (lat + dLat);
  }

  function webMercator(lat, lon) {
    var x = lon * 20037508.34 / 180;
    var y = Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180);
    y = y * 20037508.34 / 180;
    return { x: x, y: y };
  }

  function fetchSections() {
    var ll = parseLatLon();
    if (!ll) { toast("Enter a latitude and longitude for the township"); return; }
    var mer = webMercator(ll.lat, ll.lon);
    var twpUrl = catalog.services.plssTownships;
    var secUrl = catalog.services.plssSections;
    $("mapOnDemandStatus").textContent = "Looking up the township…";
    queryPages(twpUrl, {
      geometry: mer.x + "," + mer.y,
      geometryType: "esriGeometryPoint",
      inSR: 102100,
      spatialRel: "esriSpatialRelIntersects",
      outFields: "STATEABBR,PRINMER,TWNSHPLAB,PLSSID",
      returnGeometry: true,
      geometryPrecision: 6
    }, 1).then(function (twp) {
      if (!twp.features.length) throw new Error("No PLSS township at that location (it may be outside the public-land states)");
      var props = twp.features[0].properties || {};
      var plssid = props.PLSSID;
      $("mapOnDemandStatus").textContent = "Downloading sections for " + (props.TWNSHPLAB || plssid) + "…";
      return queryPages(secUrl, {
        where: "PLSSID='" + String(plssid).replace(/'/g, "''") + "'",
        outFields: "PLSSID,FRSTDIVNO,FRSTDIVLAB,FRSTDIVID,FRSTDIVTYP",
        returnGeometry: true,
        geometryPrecision: 6
      }, 4).then(function (sec) {
        var title = "Sections " + (props.TWNSHPLAB || "") + (props.PRINMER ? ", " + props.PRINMER : "");
        return featuresToKmz(title, sec.features, function (p) {
          return "Section " + (p.FRSTDIVLAB || p.FRSTDIVNO || "");
        }, function (p) {
          return (title + ". " + (p.FRSTDIVID || "") + ". Source: BLM CadNSDI. Not a legal survey.").trim();
        }, { line: "ffFFE800", fill: "00000000", width: 1.25, fillOn: 0 }).then(function (blob) {
          var fn = "plss-sections-" + String(props.TWNSHPLAB || plssid).replace(/\s+/g, "-") + ".kmz";
          var save = (api.saveBlob || (global.FNPlatform && FNPlatform.saveBlob));
          return save(blob, fn).then(function () {
            $("mapOnDemandStatus").textContent = "Saved " + fn + " (" + sec.features.length + " sections). Open it in Google Earth.";
            toast("Saved " + fn);
          });
        });
      });
    }).catch(function (err) {
      $("mapOnDemandStatus").textContent = "";
      toast(err.message || "Section download failed");
    });
  }

  function fetchAreaLayer(kind) {
    var ll = parseLatLon();
    if (!ll) { toast("Enter a latitude and longitude for the area"); return; }
    var miles = Number($("mapRadius") && $("mapRadius").value) || 3;
    var bbox = metersBox(ll.lat, ll.lon, miles);
    var svc = catalog.services[kind];
    if (!svc) return;
    var fields = kind === "sma"
      ? "ADMIN_ST,ADMIN_AGENCY_CODE,HOLD_AGENCY_CODE,ADMIN_UNIT_NAME,SMA_ID"
      : "FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE,DEPTH,LEN_UNIT,SOURCE_CIT";
    $("mapOnDemandStatus").textContent = "Downloading " + (kind === "sma" ? "surface management" : "flood zones") + "…";
    queryPages(svc, {
      geometry: bbox,
      geometryType: "esriGeometryEnvelope",
      inSR: 4326,
      spatialRel: "esriSpatialRelIntersects",
      outFields: fields,
      returnGeometry: true,
      geometryPrecision: 5,
      maxAllowableOffset: 0.00015
    }, 6).then(function (res) {
      if (!res.features.length) throw new Error("Nothing came back for that area");
      var title = kind === "sma"
        ? "BLM surface management, " + miles + " mi around " + ll.lat.toFixed(5) + ", " + ll.lon.toFixed(5)
        : "FEMA flood zones, " + miles + " mi around " + ll.lat.toFixed(5) + ", " + ll.lon.toFixed(5);
      return featuresToKmz(title, res.features, function (p) {
        if (kind === "sma") return (p.ADMIN_UNIT_NAME || p.ADMIN_AGENCY_CODE || "SMA") + (p.ADMIN_ST ? " (" + p.ADMIN_ST + ")" : "");
        return "Zone " + (p.FLD_ZONE || "") + (p.ZONE_SUBTY ? " — " + p.ZONE_SUBTY : "");
      }, function (p) {
        if (kind === "sma") return "BLM Surface Management Agency. Public domain. Not a legal land-status record.";
        return "FEMA National Flood Hazard Layer. For reference only — not a legal FIRMette or insurance determination.";
      }).then(function (blob) {
        var fn = (kind === "sma" ? "sma" : "fema-flood") + "-" + miles + "mi.kmz";
        var save = (api.saveBlob || (global.FNPlatform && FNPlatform.saveBlob));
        return save(blob, fn).then(function () {
          var extra = res.truncated ? " The area was large, so this is a partial extract — try a smaller radius." : "";
          $("mapOnDemandStatus").textContent = "Saved " + fn + " (" + res.features.length + " polygons)." + extra + " Open it in Google Earth.";
          toast("Saved " + fn);
        });
      });
    }).catch(function (err) {
      $("mapOnDemandStatus").textContent = "";
      toast(err.message || "Download failed");
    });
  }


  function stateName(st) {
    return (catalog && catalog.states && catalog.states[st] && catalog.states[st].name) || st;
  }

  function zoneOutlineRel(fips) {
    if (catalog && catalog.zoneOutlines && catalog.zoneOutlines[fips] && catalog.zoneOutlines[fips].file) {
      return catalog.zoneOutlines[fips].file;
    }
    return "maps/zones/spc-" + fips + ".kmz";
  }

  function zoneHasOutline(fips) {
    if (catalog && catalog.zoneOutlines) return !!(catalog.zoneOutlines[fips] && catalog.zoneOutlines[fips].file);
    return !!fips && fips !== "1703";
  }

  function zoneSelectHtml(selectedId) {
    var list = (global.SPCS83_ZONES || []).slice();
    var groups = {};
    var order = [];
    list.forEach(function (z) {
      var st = (z.states && z.states[0]) || "Other";
      if (!groups[st]) { groups[st] = []; order.push(st); }
      groups[st].push(z);
    });
    order.sort(function (a, b) { return stateName(a).localeCompare(stateName(b)); });
    var html = '<label class="fld span-row"><span>Or pick a zone</span><select id="mapZonePick">' +
      '<option value="">Select a zone…</option>';
    order.forEach(function (st) {
      html += '<optgroup label="' + esc(stateName(st) + " (" + st + ")") + '">';
      groups[st].forEach(function (z) {
        html += '<option value="' + esc(z.id) + '"' + (z.id === selectedId ? " selected" : "") + ">" +
          esc(z.label) + "</option>";
      });
      html += "</optgroup>";
    });
    return html + "</select></label>";
  }

  function zoneActionsHtml(z) {
    if (!z) return "";
    var html = '<div class="actions">';
    if (zoneHasOutline(z.fips)) {
      html += '<button type="button" class="btn btn-primary" data-dl="' + esc(zoneOutlineRel(z.fips)) +
        '">Download this zone outline</button>';
    } else {
      html += '<p class="hint">No outline polygon is published for this zone (Louisiana Offshore has no USACE polygon).</p>';
    }
    html += '<button type="button" class="btn" data-set-zone="' + esc(z.id) +
      '">Set as job / converter zone</button></div>';
    return html;
  }

  function zoneInfoHtml(z) {
    if (!z) return "";
    var proj = PROJ_LABELS[z.proj] || z.proj || "—";
    var sts = (z.states || []).map(stateName).join(", ");
    return '<div class="map-zone-info">' +
      "<p><strong>" + esc(z.label) + "</strong></p>" +
      '<p class="hint">FIPS ' + esc(z.fips) + " · " + esc(proj) + (sts ? " · " + esc(sts) : "") + "</p>" +
      zoneActionsHtml(z) + "</div>";
  }

  function applyPickedZone(id) {
    pickedZoneId = id || "";
    if (id && global.FNCrs && FNCrs.spcZone) {
      var z = FNCrs.spcZone(id);
      if (z && z.states && z.states[0] && catalog && catalog.states && catalog.states[z.states[0]]) {
        currentState = z.states[0];
      }
    }
    render();
  }

  function setJobZone(id) {
    if (api.setJobZone) api.setJobZone(id);
    else toast("Open a job to store this zone on the header");
    if ($("spZone")) {
      $("spZone").value = id;
      try { $("spZone").dispatchEvent(new Event("change")); } catch (e) {}
    }
  }

  function stateSelectHtml() {
    var keys = Object.keys((catalog && catalog.states) || {}).sort(function (a, b) {
      return (catalog.states[a].name || a).localeCompare(catalog.states[b].name || b);
    });
    if (!currentState) {
      currentState = (api.preferredState && keys.indexOf(api.preferredState()) >= 0) ? api.preferredState() : "CA";
      if (keys.indexOf(currentState) < 0) currentState = keys[0] || "";
    }
    return '<label class="fld span-row"><span>State or territory</span><select id="mapState">' +
      keys.map(function (st) {
        return '<option value="' + esc(st) + '"' + (st === currentState ? " selected" : "") + ">" +
          esc(catalog.states[st].name) + " (" + st + ")</option>";
      }).join("") + "</select></label>";
  }

  function layerRow(layer, cached) {
    var status = cached ? '<span class="map-cached">On this device</span>' : '<span class="map-uncached">Not cached</span>';
    var optional = layer.optional ? '<span class="map-optional">Optional — not included in Download all</span>' : "";
    return '<div class="map-layer">' +
      '<div><strong>' + esc(layer.name) + '</strong><span class="sub">' + fmtBytes(layer.bytes) +
      (layer.count ? " · " + layer.count + " areas" : "") + " · " + status + "</span>" + optional + "</div>" +
      '<div class="actions" style="margin-top:6px">' +
      '<button type="button" class="btn btn-primary" data-dl="' + esc(layer.file) + '">Download for Google Earth</button>' +
      (cached ? '<button type="button" class="btn" data-uncache="' + esc(layer.file) + '">Remove</button>' : "") +
      "</div></div>";
  }

  function render() {
    if (!homeEl || !catalog) return;
    cachedKeys().then(function (cached) {
      var st = currentState;
      var rec = catalog.states[st] || { name: st, layers: [], onDemand: [] };
      var lookupHtml = "";
      if (lastLookup) {
        if (!lastLookup.hits.length) {
          lookupHtml = '<p class="hint">No SPCS 83 zone polygon covers ' +
            esc(FNCrs.degToDms(lastLookup.lat, "lat")) + ", " + esc(FNCrs.degToDms(lastLookup.lon, "lon")) +
            ". The location may be offshore, in American Samoa (SPCS 27 only), or just outside a generalized boundary — check the official zone if it matters.</p>";
        } else {
          lookupHtml = "<ul class=\"map-hits\">" + lastLookup.hits.map(function (h) {
            var z = (global.FNCrs && FNCrs.spcZone) ? FNCrs.spcZone(h.fips) : null;
            var proj = z ? (PROJ_LABELS[z.proj] || z.proj || "") : "";
            return "<li><strong>" + esc(h.label) + "</strong> · FIPS " + esc(h.fips) +
              (proj ? " · " + esc(proj) : "") + zoneActionsHtml(z || h) + "</li>";
          }).join("") + "</ul>";
        }
      }
      var picked = (pickedZoneId && global.FNCrs && FNCrs.spcZone) ? FNCrs.spcZone(pickedZoneId) : null;
      var pickedHtml = picked ? zoneInfoHtml(picked) : "";

      var od = rec.onDemand || [];
      var odHtml = '<div class="card flat"><h3>On demand for this area</h3>' +
        '<p class="hint">Uses your lat/lon (or the job location). For a full set of section lines, use Section lines in the list above. This button is a smaller extract around a point. Needs a network the first time.</p>' +
        '<label class="fld"><span>Radius (miles)</span><input id="mapRadius" type="number" inputmode="decimal" min="0.5" max="30" step="0.5" value="3"></label>' +
        '<div class="actions">' +
        (od.indexOf("plss-sections") >= 0 ? '<button type="button" class="btn" id="mapSections">Sections around this point</button>' : "") +
        '<button type="button" class="btn" id="mapSma">Surface management (BLM SMA)</button>' +
        '<button type="button" class="btn" id="mapFema">FEMA flood zones</button>' +
        '</div><p class="hint" id="mapOnDemandStatus"></p>' +
        '<p class="hint">SMA is not a legal land-status record. Flood zones are for reference only — not a legal FIRMette or insurance determination. Sections are not a legal survey.</p></div>';

      var nation = (catalog.nationwide || []).map(function (l) {
        return layerRow(l, !!cached[absoluteUrl(l.file)]);
      }).join("");

      var navHtml = api.openNavigate
        ? '<div class="card"><h3>Navigate to a point</h3><p class="hint">Open Google Maps directions to an imported or control point from the open job day.</p><div class="actions" style="margin-top:0"><button type="button" class="btn btn-primary" id="mapNavigate">Navigate</button></div></div>'
        : "";
      homeEl.innerHTML =
        '<p class="hint">Download a state\'s layers and open the KMZ in Google Earth. Files stay on this device for offline use. There is no map inside the app.</p>' +
        navHtml +
        '<div class="card"><h3>NGS control marks</h3>' +
        '<p class="hint">Official NGS Survey Map — datasheets, marks, CORS, and OPUS Share. This is a link, not a bundled file. (The old NGS Data Explorer was retired in 2023.)</p>' +
        '<div class="actions" style="margin-top:0"><a class="btn btn-primary" href="' + esc(catalog.ngsMapUrl) + '" target="_blank" rel="noopener">Open NGS Survey Map</a></div></div>' +
        '<div class="card"><h3>Which state plane zone?</h3>' +
        '<div class="grid g2">' +
        '<label class="fld"><span>Latitude</span><input id="mapLat" type="text" inputmode="decimal" placeholder="32.7157 or 32 42 56.5 N"></label>' +
        '<label class="fld"><span>Longitude</span><input id="mapLon" type="text" inputmode="decimal" placeholder="-117.1611 or 117 09 40 W"></label>' +
        '</div><div class="actions"><button type="button" class="btn btn-primary" id="mapLookup">Find zone</button>' +
        '<button type="button" class="btn" id="mapUseJob">Use job location</button></div>' +
        lookupHtml +
        zoneSelectHtml(pickedZoneId) +
        pickedHtml + "</div>" +
        '<div class="card"><h3>State layers</h3>' +
        stateSelectHtml() +
        '<div class="actions"><button type="button" class="btn btn-primary" id="mapDlAll">Download all for this state</button>' +
        '<button type="button" class="btn" id="mapClear">Clear this state\'s cache</button></div>' +
        (rec.layers || []).map(function (l) { return layerRow(l, !!cached[absoluteUrl(l.file)]); }).join("") +
        odHtml + "</div>" +
        '<div class="card"><h3>Nationwide index</h3>' +
        '<p class="hint">A lightweight overview of every SPCS 83 zone, plus NetworkLinks that load each state from the live app.</p>' +
        nation + "</div>";

      if (lastLookup && $("mapLat")) {
        $("mapLat").value = String(lastLookup.lat);
        $("mapLon").value = String(lastLookup.lon);
      }
      if ($("mapState")) $("mapState").addEventListener("change", function () { currentState = this.value; render(); });
      if ($("mapZonePick")) $("mapZonePick").addEventListener("change", function () { applyPickedZone(this.value); });
      if ($("mapNavigate")) $("mapNavigate").onclick = function () { api.openNavigate(); };
      if ($("mapLookup")) $("mapLookup").onclick = runLookup;
      if ($("mapUseJob")) $("mapUseJob").onclick = function () { useJobLocation().then(function (ll) { if (ll) runLookup(); }); };
      homeEl.querySelectorAll("[data-set-zone]").forEach(function (btn) {
        btn.addEventListener("click", function () { setJobZone(btn.getAttribute("data-set-zone")); });
      });
      if ($("mapDlAll")) $("mapDlAll").onclick = function () { downloadAllForState(currentState); };
      if ($("mapClear")) $("mapClear").onclick = function () { clearStateCache(currentState); };
      if ($("mapSections")) $("mapSections").onclick = fetchSections;
      if ($("mapSma")) $("mapSma").onclick = function () { fetchAreaLayer("sma"); };
      if ($("mapFema")) $("mapFema").onclick = function () { fetchAreaLayer("fema"); };
      homeEl.querySelectorAll("[data-dl]").forEach(function (btn) {
        btn.addEventListener("click", function () { downloadLayer(btn.getAttribute("data-dl")); });
      });
      homeEl.querySelectorAll("[data-uncache]").forEach(function (btn) {
        btn.addEventListener("click", function () { uncache(btn.getAttribute("data-uncache")).then(render); });
      });
    });
  }

  function mount(home, hooks) {
    homeEl = home;
    api = hooks || {};
    homeEl.innerHTML = "<p class=\"hint\">Loading the map library…</p>";
    fetch("./maps/index.json").then(function (r) {
      if (!r.ok) throw new Error("Missing maps/index.json");
      return r.json();
    }).then(function (c) { catalog = c; render(); })
      .catch(function (err) { homeEl.innerHTML = "<p class=\"hint\">" + esc(err.message || "Could not load the map library") + "</p>"; });
  }

  global.FNMaps = { mount: mount, lookupZones: function (lat, lon) { return loadZones().then(function () { return lookupZones(lat, lon); }); } };
})(window);
