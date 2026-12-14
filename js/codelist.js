/* Code list importer (v62): reads a company's own code list from CSV / TXT (comma, tab or semicolon), Excel .xlsx, a Trimble feature library .fxl,
   or app JSON, and merges it into a list of { code, description, type? }. No codes are shipped with the app. No DOM here; app.js shows the preview. */
(function (global) {
  "use strict";

  var HDR_CODE = /^(feature\s*)?(code|codes|id|name|label)$/i;
  var HDR_DESC = /^(feature\s*)?(desc|description|descriptions|definition|meaning|notes?)$/i;
  var HDR_TYPE = /^(type|geometry|geometry\s*type|kind|feature\s*type)$/i;
  var HDR_ANY = /^(feature\s*)?(code|codes|id|name|label|desc|description|descriptions|definition|meaning|notes?|type|geometry|geometry\s*type|kind|layer|category|group|symbol|linetype|color|colour)$/i;

  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function normType(t) {
    var s = clean(t).toLowerCase();
    if (!s) return "";
    if (/gon|area/.test(s) || s === "a") return "polygon";
    if (/line/.test(s) || s === "l") return "line";
    if (/point/.test(s) || s === "p" || s === "pt") return "point";
    return "";
  }

  /* ---- text decoding: UTF-8, else Windows-1252 (Excel "CSV" files); BOM dropped ---- */
  function decodeBuffer(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var txt;
    try { txt = new TextDecoder("utf-8", { fatal: true }).decode(u8); }
    catch (e) { try { txt = new TextDecoder("windows-1252").decode(u8); } catch (e2) { txt = new TextDecoder("utf-8").decode(u8); } }
    return txt.replace(/^\uFEFF/, "");
  }

  /* ---- delimited text -> rows of cells (quotes handled) ---- */
  function detectDelimiter(text) {
    var lines = text.split(/\r\n|\n|\r/).filter(function (l) { return l.trim(); }).slice(0, 10);
    var best = ",", bestN = 0;
    [["\t", "\t"], [",", ","], [";", ";"]].forEach(function (d) {
      var n = 0;
      lines.forEach(function (l) { n += l.split(d[1]).length - 1; });
      if (n > bestN) { bestN = n; best = d[0]; }
    });
    return best;
  }
  function parseDelimited(text, delim) {
    var rows = [], row = [], cur = "", q = false, i = 0, n = text.length;
    for (; i < n; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"' && cur === "") q = true;
      else if (ch === delim) { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text.charAt(i + 1) === "\n") i++;
        row.push(cur); cur = "";
        rows.push(row); row = [];
      } else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return clean(c); }); });
  }

  /* ---- a table (rows of cells) -> { kind:"table", header, rows, map:{code,desc,type} } ---- */
  function describeTable(rows) {
    if (!rows.length) return { kind: "table", header: null, rows: [], cols: 0, map: { code: 0, desc: -1, type: -1 } };
    var first = rows[0].map(clean);
    var hdrHits = first.filter(function (c) { return c && HDR_ANY.test(c); }).length;
    var hasHeader = hdrHits >= 1 && (hdrHits >= 2 || first.length === 1 || first.some(function (c) { return HDR_CODE.test(c) || HDR_DESC.test(c); }));
    var cols = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var map = { code: 0, desc: cols > 1 ? 1 : -1, type: -1 };
    var header = null, data = rows;
    if (hasHeader) {
      header = first; data = rows.slice(1);
      var ci = -1, di = -1, ti = -1;
      first.forEach(function (c, i) {
        if (ci < 0 && /^(feature\s*)?(code|codes)$/i.test(c)) ci = i;
        if (di < 0 && HDR_DESC.test(c)) di = i;
        if (ti < 0 && HDR_TYPE.test(c)) ti = i;
      });
      if (ci < 0) first.forEach(function (c, i) { if (ci < 0 && i !== di && HDR_CODE.test(c)) ci = i; });
      if (ci < 0) ci = 0;
      if (di < 0) { di = -1; for (var k = 0; k < first.length; k++) { if (k !== ci && k !== ti && /name|label/i.test(first[k])) { di = k; break; } } }
      if (di < 0 && cols > 1) { for (var k2 = 0; k2 < cols; k2++) if (k2 !== ci && k2 !== ti) { di = k2; break; } }
      map = { code: ci, desc: di, type: ti };
    }
    return { kind: "table", header: header, rows: data, cols: cols, map: map };
  }

  /* ---- entries from a table + column choice ---- */
  function tableEntries(tbl, map) {
    var out = [];
    tbl.rows.forEach(function (r) {
      var code = clean(r[map.code]);
      if (!code) return;
      var e = { code: code, description: map.desc >= 0 ? clean(r[map.desc]) : "" };
      var t = map.type >= 0 ? normType(r[map.type]) : "";
      if (t) e.type = t;
      out.push(e);
    });
    return out;
  }

  /* ---- Trimble feature library .fxl (XML). Point / Line / Polygon FeatureDefinition elements with Code, Name (and Description) ---- */
  function parseFxl(text) {
    var doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("That .fxl file could not be read as XML");
    var out = [];
    function kid(el, names) {
      for (var i = 0; i < el.children.length; i++) {
        var ln = (el.children[i].localName || "").toLowerCase();
        if (names.indexOf(ln) >= 0) return clean(el.children[i].textContent);
      }
      return "";
    }
    function attr(el, names) {
      for (var i = 0; i < names.length; i++) { var v = el.getAttribute(names[i]) || el.getAttribute(names[i].toLowerCase()); if (v) return clean(v); }
      return "";
    }
    var all = doc.getElementsByTagName("*");
    for (var i = 0; i < all.length; i++) {
      var el = all[i], ln = el.localName || "";
      if (!/FeatureDefinition$/i.test(ln) || /^FeatureDefinitions$/i.test(ln) || /Attribute/i.test(ln)) continue;
      var code = kid(el, ["code"]) || attr(el, ["Code"]);
      var name = kid(el, ["name"]) || attr(el, ["Name"]);
      var desc = kid(el, ["description", "desc"]) || attr(el, ["Description"]);
      if (!code) { code = name; name = ""; }
      if (!code) continue;
      var e = { code: code, description: desc || (name && name.toUpperCase() !== code.toUpperCase() ? name : "") };
      var t = normType(ln.replace(/FeatureDefinition$/i, "")) || normType(attr(el, ["Type"]) || kid(el, ["type", "geometrytype"]));
      if (t) e.type = t;
      out.push(e);
    }
    return out;
  }

  /* ---- app JSON: [{code,description}], ["A","B"], {codes:[...]}, {codebook:{codes:[...]}} (a company profile export) ---- */
  function parseJson(text) {
    var j = JSON.parse(text), list = null;
    if (Array.isArray(j)) list = j;
    else if (j && Array.isArray(j.codes)) list = j.codes;
    else if (j && j.codebook && Array.isArray(j.codebook.codes)) list = j.codebook.codes;
    if (!list) throw new Error("No code list found in that JSON file");
    var out = [];
    list.forEach(function (c) {
      if (typeof c === "string") { if (clean(c)) out.push({ code: clean(c), description: "" }); return; }
      if (!c || typeof c !== "object") return;
      var code = clean(c.code != null ? c.code : (c.id != null ? c.id : c.name));
      if (!code) return;
      var e = { code: code, description: clean(c.description != null ? c.description : (c.desc != null ? c.desc : "")) };
      var t = normType(c.type);
      if (t) e.type = t;
      out.push(e);
    });
    return out;
  }

  /* ---- Excel .xlsx via the JSZip that the app already carries ---- */
  function parseXlsx(buf) {
    if (!global.JSZip) return Promise.reject(new Error("Excel files need the built-in unzip library, which is not loaded"));
    return global.JSZip.loadAsync(buf).then(function (zip) {
      function txt(path) { var f = zip.file(path); return f ? f.async("string") : Promise.resolve(""); }
      return Promise.all([txt("xl/sharedStrings.xml"), txt("xl/workbook.xml"), txt("xl/_rels/workbook.xml.rels")]).then(function (a) {
        var sstDoc = a[0] ? new DOMParser().parseFromString(a[0], "application/xml") : null;
        var sst = [];
        if (sstDoc) {
          var sis = sstDoc.getElementsByTagName("si");
          for (var i = 0; i < sis.length; i++) {
            var ts = sis[i].getElementsByTagName("t"), s = "";
            for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
            sst.push(s);
          }
        }
        var path = "xl/worksheets/sheet1.xml";
        if (a[1] && a[2]) {
          var wb = new DOMParser().parseFromString(a[1], "application/xml");
          var rel = new DOMParser().parseFromString(a[2], "application/xml");
          var sh = wb.getElementsByTagName("sheet")[0];
          if (sh) {
            var rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
            var rs = rel.getElementsByTagName("Relationship");
            for (var k = 0; k < rs.length; k++) if (rs[k].getAttribute("Id") === rid) {
              var tg = rs[k].getAttribute("Target") || "";
              path = tg.charAt(0) === "/" ? tg.slice(1) : "xl/" + tg.replace(/^\.\//, "");
            }
          }
        }
        return txt(path).then(function (x) {
          if (!x) throw new Error("No worksheet found in that Excel file");
          var doc = new DOMParser().parseFromString(x, "application/xml");
          var rowEls = doc.getElementsByTagName("row"), rows = [];
          function colIdx(ref) { var m = /^([A-Z]+)/i.exec(ref || ""), n = 0; if (!m) return -1; m[1].toUpperCase().split("").forEach(function (ch) { n = n * 26 + ch.charCodeAt(0) - 64; }); return n - 1; }
          for (var r = 0; r < rowEls.length; r++) {
            var cells = rowEls[r].getElementsByTagName("c"), row = [], pos = 0;
            for (var c = 0; c < cells.length; c++) {
              var ci = colIdx(cells[c].getAttribute("r")); if (ci < 0) ci = pos;
              pos = ci + 1;
              var t = cells[c].getAttribute("t"), v = "";
              if (t === "inlineStr") { var is = cells[c].getElementsByTagName("t"); for (var q = 0; q < is.length; q++) v += is[q].textContent; }
              else {
                var ve = cells[c].getElementsByTagName("v")[0];
                v = ve ? ve.textContent : "";
                if (t === "s") v = sst[Number(v)] != null ? sst[Number(v)] : "";
              }
              while (row.length < ci) row.push("");
              row[ci] = v;
            }
            rows.push(row);
          }
          return rows.filter(function (r2) { return r2.some(function (c2) { return clean(c2); }); });
        });
      });
    });
  }

  /* ---- read a File: -> Promise<{ kind:"table", name, header, rows, cols, map } | { kind:"list", name, entries }> ---- */
  function readFile(file) {
    var name = file.name || "code list";
    var ext = (/\.([a-z0-9]+)$/i.exec(name) || [, ""])[1].toLowerCase();
    return file.arrayBuffer().then(function (buf) {
      var head = new Uint8Array(buf.slice(0, 4));
      var isZip = head[0] === 0x50 && head[1] === 0x4b;
      if (ext === "xlsx" || (isZip && ext !== "fxl")) {
        if (ext === "xls") throw new Error("Old .xls files are not supported. Save it as .xlsx or CSV.");
        return parseXlsx(buf).then(function (rows) { var t = describeTable(rows); t.name = name; return t; });
      }
      if (ext === "xls") throw new Error("Old .xls files are not supported. Save it as .xlsx or CSV.");
      var text = decodeBuffer(buf);
      var trimmed = text.replace(/^\s+/, "");
      if (ext === "fxl" || /^<\?xml|^<[A-Za-z]/.test(trimmed)) {
        var fx = parseFxl(text);
        return { kind: "list", name: name, format: "Trimble feature library", entries: fx };
      }
      if (ext === "json" || /^[\[{]/.test(trimmed)) {
        return { kind: "list", name: name, format: "app JSON", entries: parseJson(text) };
      }
      var t2 = describeTable(parseDelimited(text, detectDelimiter(text)));
      t2.name = name;
      return t2;
    });
  }

  /* ---- merge ---- */
  function key(c) { return clean(c).toUpperCase(); }
  /* collapse duplicates inside one list: first wins, a blank description or type is filled from a later copy */
  function dedupe(entries) {
    var seen = {}, out = [], dupes = 0;
    entries.forEach(function (e) {
      var k = key(e.code);
      if (!k) return;
      if (seen[k] != null) {
        dupes++;
        var f = out[seen[k]];
        if (!f.description && e.description) f.description = e.description;
        if (!f.type && e.type) f.type = e.type;
        return;
      }
      seen[k] = out.length;
      var n = { code: clean(e.code), description: clean(e.description) };
      if (e.type) n.type = e.type;
      out.push(n);
    });
    return { list: out, dupes: dupes };
  }
  /* mode "replace": the file's codes. mode "merge": current codes plus new ones; a code already there keeps its place, and takes the file's description / type when it has one. */
  function combine(current, incoming, mode) {
    var inc = dedupe(incoming), res = { added: 0, updated: 0, dupes: inc.dupes };
    if (mode !== "merge") { res.list = inc.list; res.added = inc.list.length; return res; }
    var cur = dedupe(current || []).list, idx = {};
    cur.forEach(function (e, i) { idx[key(e.code)] = i; });
    inc.list.forEach(function (e) {
      var i = idx[key(e.code)];
      if (i == null) { idx[key(e.code)] = cur.length; cur.push(e); res.added++; return; }
      var c = cur[i], changed = false;
      if (e.description && e.description !== c.description) { c.description = e.description; changed = true; }
      if (e.type && e.type !== c.type) { c.type = e.type; changed = true; }
      if (changed) res.updated++;
    });
    res.list = cur;
    return res;
  }

  /* ---- CSV out ---- */
  function csvCell(v) { v = String(v == null ? "" : v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function toCsv(list) {
    var rows = ["Code,Description,Type"];
    (list || []).forEach(function (e) { rows.push([csvCell(e.code), csvCell(e.description), csvCell(e.type || "")].join(",")); });
    return rows.join("\r\n") + "\r\n";
  }
  function templateCsv() { return "Code,Description,Type\r\n"; }

  global.FNCodeList = {
    readFile: readFile, tableEntries: tableEntries, combine: combine, dedupe: dedupe, toCsv: toCsv, templateCsv: templateCsv,
    parseDelimited: parseDelimited, detectDelimiter: detectDelimiter, describeTable: describeTable, parseFxl: parseFxl, parseJson: parseJson, parseXlsx: parseXlsx
  };
})(window);
