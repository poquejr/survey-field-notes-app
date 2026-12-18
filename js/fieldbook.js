/* Field Notes — Field Book preview and handwriting PDF (display/export style only). */
(function (global) {
  "use strict";

  var STYLE_KEY = "fn-fieldbook-style-v1";
  var FONTS = [
    { id: "patrick", family: "Patrick Hand", file: "./fonts/patrick-hand.woff2", label: "Patrick Hand" },
    { id: "architects", family: "Architects Daughter", file: "./fonts/architects-daughter.woff2", label: "Architects Daughter" },
    { id: "kalam", family: "Kalam", file: "./fonts/kalam.woff2", label: "Kalam" },
    { id: "caveat", family: "Caveat", file: "./fonts/caveat.woff2", label: "Caveat" }
  ];
  var PAPER_RULE = "#4a8ecb";
  var PAPER_GRID = "#6aa0d0";
  var PAPER_VERT = "#e1763a";
  var PAPERS = {
    white: { id: "white", label: "White", paper: "#f7f6f1", rule: PAPER_RULE, grid: PAPER_GRID, margin: PAPER_VERT, ink: "#1a1a1a", header: "#1a1a1a" },
    cream: { id: "cream", label: "Cream", paper: "#f3eee0", rule: PAPER_RULE, grid: PAPER_GRID, margin: PAPER_VERT, ink: "#1a1a1a", header: "#1a1a1a" },
    yellow: { id: "yellow", label: "Light yellow", paper: "#f6e8a4", rule: PAPER_RULE, grid: PAPER_GRID, margin: PAPER_VERT, ink: "#1a1a1a", header: "#1a1a1a" }
  };
  var PAGE_SIZES = [
    { id: "fieldbook", label: "Field book 4.75 \u00d7 7.5", wIn: 4.75, hIn: 7.5, pageW: 342, pageH: 540, w: 475, h: 750, gutter: 0.25, headerH: 72, rowH: 24, pad: 12, footerH: 22, verts: [0.25, 0.38, 0.53, 0.66, 0.80], previewMax: 360, gridStep: 14, rowFont: 16, headFont: 13, projectFont: 20, typedMargin: 28 },
    { id: "wide", label: "7 \u00d7 8.5", wIn: 7, hIn: 8.5, pageW: 504, pageH: 612, w: 700, h: 850, gutter: 0.25, headerH: 80, rowH: 26, pad: 16, footerH: 26, verts: [0.25, 0.38, 0.53, 0.66, 0.80], previewMax: 520, gridStep: 14, rowFont: 17, headFont: 14, projectFont: 22, typedMargin: 36 }
  ];
  function sizeById(id) {
    var i;
    for (i = 0; i < PAGE_SIZES.length; i++) if (PAGE_SIZES[i].id === id) return PAGE_SIZES[i];
    return PAGE_SIZES[0];
  }
  function geoFor(settings) {
    var s = sizeById(settings && settings.pageSize);
    var body = s.h - s.pad * 2 - s.headerH - s.footerH;
    var rows = Math.max(8, Math.floor(body / s.rowH));
    return {
      id: s.id, label: s.label, wIn: s.wIn, hIn: s.hIn,
      pageW: s.pageW, pageH: s.pageH, w: s.w, h: s.h,
      gutter: s.gutter, headerH: s.headerH, rowH: s.rowH, rows: rows,
      pad: s.pad, footerH: s.footerH, verts: s.verts,
      previewMax: s.previewMax, gridStep: s.gridStep,
      rowFont: s.rowFont, headFont: s.headFont, projectFont: s.projectFont,
      typedMargin: s.typedMargin
    };
  }
  function applyPageVars(el, geo) {
    if (!el || !geo) return;
    el.style.setProperty("--fb-page-w", String(geo.w));
    el.style.setProperty("--fb-page-h", String(geo.h));
    el.style.setProperty("--fb-header-h", geo.headerH + "px");
    el.style.setProperty("--fb-row-h", geo.rowH + "px");
    el.style.setProperty("--fb-footer-h", geo.footerH + "px");
    el.style.setProperty("--fb-pad", geo.pad + "px");
    el.style.setProperty("--fb-preview-w", geo.previewMax + "px");
    el.style.setProperty("--fb-row-font", geo.rowFont + "px");
    el.style.setProperty("--fb-head-font", geo.headFont + "px");
    el.style.setProperty("--fb-grid-step", geo.gridStep + "px");
  }

  function fontById(id) {
    var i, f;
    for (i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i];
    return FONTS[0];
  }
  function paperById(id) { return PAPERS[id] || PAPERS.cream; }
  function defaultSettings() { return { font: "patrick", paper: "cream", cover: false, pageSize: "fieldbook" }; }
  function loadSettings() {
    var s = defaultSettings();
    try {
      var raw = global.localStorage && localStorage.getItem(STYLE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === "object") {
        if (fontById(o.font).id === o.font) s.font = o.font;
        if (PAPERS[o.paper]) s.paper = o.paper;
        /* cover is never used as page 1; ignore a saved cover:true from older versions */
        if (sizeById(o.pageSize).id === o.pageSize) s.pageSize = o.pageSize;
      }
    } catch (e) {}
    return s;
  }
  function saveSettings(s) {
    try { if (global.localStorage) localStorage.setItem(STYLE_KEY, JSON.stringify(s)); } catch (e) {}
    return s;
  }
  function caps(s) {
    return String(s == null ? "" : s).replace(/\u00df/g, "SS").toLocaleUpperCase("en-US");
  }
  function isSpread() {
    return !!(global.matchMedia && matchMedia("(orientation: landscape) and (min-width: 700px)").matches);
  }

  var _measureCtx;
  function measureCtx() {
    if (!_measureCtx) _measureCtx = document.createElement("canvas").getContext("2d");
    return _measureCtx;
  }
  function wrapText(text, family, sizePx, maxW) {
    var ctx = measureCtx();
    ctx.font = sizePx + "px \"" + family + "\", cursive";
    var words = String(text || "").split(/\s+/).filter(Boolean);
    var lines = [], line = "", i, next, w;
    if (!words.length) return [""];
    for (i = 0; i < words.length; i++) {
      next = line ? line + " " + words[i] : words[i];
      w = ctx.measureText(next).width;
      if (w > maxW && line) { lines.push(line); line = words[i]; }
      else line = next;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  }

  function headerSlots(geo) {
    var inner = Math.max(40, (geo.w || 475) - (geo.pad || 12) * 2);
    var gap = 8;
    var unit = (inner - 2 * gap) / 3.5;
    return { leftW: unit, midW: unit * 1.5, rightW: unit, gap: gap };
  }
  function measureTextWidth(text, family, sizePx, weight, tracking) {
    var ctx = measureCtx();
    ctx.font = (weight ? weight + " " : "") + sizePx + "px \"" + family + "\", cursive";
    var s = String(text || "");
    var w = ctx.measureText(s).width;
    if (tracking && s.length > 1) w += tracking * sizePx * (s.length - 1);
    return w;
  }
  function breakLongWord(word, family, sizePx, maxW, weight, tracking) {
    var parts = [], rest = String(word || "");
    if (!rest) return [];
    while (rest.length) {
      if (measureTextWidth(rest, family, sizePx, weight, tracking) <= maxW) { parts.push(rest); break; }
      var lo = 1, hi = rest.length, mid;
      while (lo < hi) {
        mid = Math.ceil((lo + hi) / 2);
        if (measureTextWidth(rest.slice(0, mid), family, sizePx, weight, tracking) <= maxW) lo = mid;
        else hi = mid - 1;
      }
      if (lo < 1) lo = 1;
      parts.push(rest.slice(0, lo));
      rest = rest.slice(lo);
    }
    return parts;
  }
  function wrapLines(text, family, sizePx, maxW, weight, tracking) {
    var words = String(text || "").split(/\s+/).filter(Boolean);
    var lines = [], line = "", i, j, chunks, chunk, joiner, next, w;
    if (!words.length) return [];
    for (i = 0; i < words.length; i++) {
      if (measureTextWidth(words[i], family, sizePx, weight, tracking) > maxW) chunks = breakLongWord(words[i], family, sizePx, maxW, weight, tracking);
      else chunks = [words[i]];
      for (j = 0; j < chunks.length; j++) {
        chunk = chunks[j];
        joiner = (line && j === 0) ? " " : "";
        next = line ? line + joiner + chunk : chunk;
        w = measureTextWidth(next, family, sizePx, weight, tracking);
        if (w > maxW && line) {
          lines.push(line);
          line = chunk;
        } else line = next;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [String(text || "")];
  }
  function fitProjectTitle(text, family, maxW, maxFont, tracking) {
    var raw = String(text || "");
    if (!raw) return { font: maxFont || 20, lines: [] };
    var maxF = maxFont || 20;
    var minF = Math.max(13, Math.round(maxF * 0.7));
    var hardMin = 11;
    var sz, lines;
    for (sz = maxF; sz >= minF - 0.01; sz -= 0.5) {
      if (measureTextWidth(raw, family, sz, "600", tracking) <= maxW) return { font: sz, lines: [raw] };
    }
    for (sz = minF; sz >= hardMin - 0.01; sz -= 0.5) {
      lines = wrapLines(raw, family, sz, maxW, "600", tracking);
      if (lines.length <= 2) return { font: sz, lines: lines };
    }
    return { font: hardMin, lines: wrapLines(raw, family, hardMin, maxW, "600", tracking) };
  }

  /* v57: name of a sketch in its timeline reference line */
  function footerText(page) {
    var refs = (page.footerRefs || []).map(function (r) { return (r.left ? r.left + " " : "") + (r.right || ""); });
    return [page.footer || ""].concat(refs).filter(Boolean).join("  \u00b7  ");
  }
  function sketchRefText(name, page) {
    var pg = " (page " + page + ")";
    var nm = String(name || "");
    if (/\bsketch\b/i.test(nm)) return nm + pg;
    return "Sketch" + (nm ? ": " + nm : "") + pg;
  }
  function sketchRefName(notes) {
    var t = String(notes || "").trim().split(/\r?\n/)[0].trim();
    if (t.length > 48) t = t.slice(0, 46).trim() + "\u2026";
    return t;
  }
  function paginate(model) {
    model = model || {};
    var settings = model.settings || loadSettings();
    var geo = geoFor(settings);
    var font = fontById(settings.font);
    var sections = model.sections;
    if (!sections) {
      sections = [{ header: model.header || {}, items: model.items || [], finished: !!model.finished, jobId: model.jobId || "", dayId: model.dayId || "", date: (model.header && model.header.date) || "" }];
    }
    var pages = [];
    var pageNo = 1;
    /* v43: the yellow book cover is no longer page 1 of a Field Book
       (day preview, spread, or PDF). The monthly shelf still uses yellow
       book icons as a separate view, not as a cover sheet. */
    var rightW = geo.w * (1 - geo.gutter) - geo.pad - 16;
    sections.forEach(function (sec) {
      var header = sec.header || {};
      var items = sec.items || [];
      var notes = [];
      var startLen = pages.length;
      function pageHeaderH(no) {
        return planHeader({ header: header, pageNo: no }, settings).headerH;
      }
      function pageRows(no) {
        return rowsForHeader(geo, pageHeaderH(no));
      }
      function tag(p) {
        p.jobId = sec.jobId || "";
        p.dayId = sec.dayId || "";
        p.date = sec.date || header.date || "";
        p.headerH = pageHeaderH(p.pageNo);
        return p;
      }
      function flushNotes(moreAfter, force) {
        if (!notes.length && !force) return;
        pages.push(tag({ kind: "notes", pageNo: pageNo++, header: header, rows: notes, footer: moreAfter ? "CONTINUE NEXT PAGE" : "" }));
        notes = [];
      }
      function pushNote(left, right, evId, net) {
        var lines = wrapText(caps(right), font.family, 17, rightW);
        var i, leftText, cap;
        /* a wrapped entry stays together: if its lines do not all fit on this page, the whole entry moves to the next page */
        if (lines.length > 1 && notes.length && notes.length + lines.length > pageRows(pageNo) && lines.length <= pageRows(pageNo)) flushNotes(true, false);
        for (i = 0; i < lines.length; i++) {
          cap = pageRows(pageNo);
          if (notes.length >= cap) flushNotes(true, false);
          leftText = i === 0 ? caps(left) : "";
          notes.push({ left: leftText, right: lines[i], evId: evId || "", net: i === 0 && !!net });
        }
      }
      function pushGrid(kind, recs) {
        if (!recs || !recs.length) return;
        flushNotes(true, false);
        pages.push(tag({ kind: "grid", pageNo: pageNo++, header: header, mediaKind: kind, items: recs.slice() }));
      }
      /* v56: a long line in a block (for example "ANTENNA / RECEIVER = ...") wraps onto extra rows in the same column
         instead of being clipped; the extra rows count toward the page fit and stay with the block. */
      function wrapBlockRows(rows) {
        var out = [];
        rows.forEach(function (r) {
          r = r || {};
          var text = caps(r.right || "");
          if (!text || Array.isArray(r.cols)) { out.push(r); return; }
          var maxW = rightW;
          if (r.side) maxW -= measureTextWidth(caps(r.side), font.family, 17) + 14;
          maxW = Math.max(60, maxW);
          var lines = wrapLines(text, font.family, 17, maxW);
          if (lines.length <= 1) { out.push(r); return; }
          lines.forEach(function (ln, li) {
            var row = {};
            Object.keys(r).forEach(function (k) { row[k] = r[k]; });
            row.right = ln;
            if (li > 0) { row.left = ""; row.icon = null; row.side = ""; row.wrapped = true; row.net = false; }
            out.push(row);
          });
        });
        return out;
      }
      var loopHead = null, loopHeadSeen = false;
      function pushBlock(rows, evId) {
        rows = wrapBlockRows(rows || []);
        if (!rows.length) return;
        var cap = pageRows(pageNo);
        if (notes.length && notes.length + rows.length > cap && rows.length <= cap) flushNotes(true, false);
        rows.forEach(function (r) {
          if (notes.length >= pageRows(pageNo)) flushNotes(true, false);
          /* v61: a level loop that runs onto another page repeats its BS | H.I. | FS | EL= | DESC column header at the top of that page */
          if (!notes.length && loopHead && loopHeadSeen && !(r && r.isColHead)) {
            var hd = {};
            Object.keys(loopHead).forEach(function (k) { hd[k] = loopHead[k]; });
            hd.left = caps(hd.left || ""); hd.right = "";
            hd.cols = (hd.cols || []).map(function (c) { return { text: caps(c && c.text || ""), small: !!(c && c.small) }; });
            notes.push(hd);
            if (notes.length >= pageRows(pageNo)) flushNotes(true, false);
          }
          if (r && r.isColHead) loopHeadSeen = true;
          var row = {};
          Object.keys(r || {}).forEach(function (k) { row[k] = r[k]; });
          row.evId = evId || "";
          row.left = caps(row.left || "");
          row.right = caps(row.right || "");
          if (row.side) row.side = caps(row.side);
          if (Array.isArray(row.cols)) {
            row.cols = row.cols.map(function (c) { return { text: caps(c && c.text || ""), small: !!(c && c.small) }; });
          }
          notes.push(row);
        });
      }
      function isAutoPhotoLine(right) {
        var s = String(right || "").trim();
        if (!s) return true;
        if (/^PHOTO/i.test(s)) return true;
        if (/^Files:/i.test(s)) return true;
        if (/^Looking /i.test(s)) return true;
        return false;
      }
      var i, it, photoNotes;
      var deferredSketches = [];
      for (i = 0; i < items.length; i++) {
        it = items[i];
        if (it.kind === "line") {
          loopHead = null; loopHeadSeen = false;
          pushNote(it.left || "", it.right || "", it.evId, it.net);
        } else if (it.kind === "block") {
          if (it.loopHead) { if (!loopHead) loopHeadSeen = false; loopHead = it.loopHead; } else { loopHead = null; loopHeadSeen = false; }
          pushBlock(it.rows, it.evId);
        } else if (it.kind === "sketch") {
          /* v57: sketches go to the final pages of the book. v59: no reference line on the notes pages. */
          deferredSketches.push(it);
        } else if (it.kind === "photo") {
          /* v43/v45: never place photo images on Field Book pages. Legacy kind:"photo" items become a notes line only when the crew typed notes. */
          photoNotes = String(it.caption || it.right || "").trim();
          if (photoNotes && !isAutoPhotoLine(photoNotes)) pushNote(it.left || "", photoNotes);
        }
      }
      if (notes.length || (pages.length === startLen && !deferredSketches.length)) flushNotes(deferredSketches.length > 0, true);
      /* v57: the Sketches section, in time order; Pole Sketch sheets keep their 1-of-N order (they are made in that order) */
      deferredSketches.forEach(function (sk) {
        var pg = tag({ kind: "grid", pageNo: pageNo++, header: header, mediaKind: "sketch", items: [{ title: sk.title || "", caption: sk.caption || "", fileId: sk.fileId || "", sketchObjects: sk.sketchObjects || null, media: "sketch", orientation: sk.orientation || "landscape", rotation: sk.rotation || 0, eventId: sk.eventId || "" }] });
        pg.sketchKey = sk.eventId || sk.evId || "";
        pg.sketchSection = true;
        pages.push(pg);
      });
      if (sec.finished && pages.length > startLen) pages[pages.length - 1].footer = "END SURVEY";
    });
    pages = pages.filter(function (p) { return p && p.kind !== "cover"; });
    /* v59: a notes page left with no rows is dropped, so no blank ruled page is left. */
    for (var pi = pages.length - 1; pi >= 0; pi--) {
      var pgx = pages[pi];
      if (pgx.kind === "notes" && !(pgx.rows || []).length && pages.length > 1) pages.splice(pi, 1);
    }
    pages.forEach(function (p, i) { p.pageNo = i + 1; });
    return pages;
  }

  function headerLayout(header) {
    var h = header || {};
    return {
      date: h.date ? caps(h.date) : "",
      crew: h.crew ? caps(h.crew) : "",
      project: h.project ? caps(h.project) : "",
      surveyType: h.surveyType ? caps(h.surveyType) : "",
      jobNo: h.jobNo ? (/^JOB\s*#/i.test(caps(h.jobNo)) ? caps(h.jobNo) : "JOB # " + caps(h.jobNo)) : ""
    };
  }
  function headerBits(header) {
    var L = headerLayout(header), bits = [];
    if (L.date) bits.push(L.date);
    if (L.crew) bits.push("CREW " + L.crew);
    if (L.project) bits.push(L.project);
    if (L.surveyType) bits.push(L.surveyType);
    if (L.jobNo) bits.push(L.jobNo);
    return bits;
  }
  function planHeader(page, settings) {
    var geo = geoFor(settings);
    var family = fontById((settings && settings.font) || "patrick").family;
    var L = headerLayout(page && page.header);
    var slots = headerSlots(geo);
    var title = fitProjectTitle(L.project, family, slots.midW, geo.projectFont || 20);
    var headPx = geo.headFont || 13;
    var y1 = geo.pad + 16;
    var dateLines = L.date ? wrapLines(L.date, family, headPx, slots.leftW) : [];
    var crewLines = L.crew ? wrapLines(L.crew, family, headPx, slots.leftW) : [];
    var typeLines = L.surveyType ? wrapLines(L.surveyType, family, 11, slots.midW) : [];
    var jobLines = L.jobNo ? wrapLines(L.jobNo, family, headPx, slots.rightW) : [];
    var leftY = y1 + (dateLines.length + crewLines.length) * headPx * 1.2;
    var midY = y1;
    if (title.lines.length) midY += title.lines.length * title.font * 1.15;
    if (typeLines.length) midY += 2 + typeLines.length * 11 * 1.15;
    var rightY = y1 + jobLines.length * headPx * 1.2 + ((page && page.pageNo) ? headPx * 1.2 : 0);
    var bottom = Math.max(leftY, midY, rightY) + 4;
    return {
      geo: geo, family: family, L: L, slots: slots, title: title, headPx: headPx, y1: y1,
      dateLines: dateLines, crewLines: crewLines, typeLines: typeLines, jobLines: jobLines,
      headerH: Math.max(geo.headerH, Math.ceil(bottom - geo.pad))
    };
  }
  function rowsForHeader(geo, headerH) {
    var body = geo.h - geo.pad * 2 - headerH - geo.footerH;
    return Math.max(1, Math.floor(body / geo.rowH));
  }

  function headerHtml(page, settings) {
    var geo = geoFor(settings);
    var font = fontById((settings && settings.font) || "patrick");
    var L = headerLayout(page.header);
    var midW = headerSlots(geo).midW;
    var title = fitProjectTitle(L.project, font.family, midW, geo.projectFont || 20, 0.02);
    var html = '<div class="fb-head">';
    html += '<div class="fb-head-left">';
    if (L.date) html += '<div class="fb-h-date">' + escapeHtml(L.date) + "</div>";
    if (L.crew) html += '<div class="fb-h-crew">' + escapeHtml(L.crew) + "</div>";
    html += '</div><div class="fb-head-center">';
    if (title.lines.length) {
      html += '<div class="fb-h-project" style="font-size:' + title.font + 'px">' + title.lines.map(escapeHtml).join("<br>") + "</div>";
    }
    if (L.surveyType) html += '<div class="fb-h-type">' + escapeHtml(L.surveyType) + "</div>";
    html += '</div><div class="fb-head-right">';
    if (L.jobNo) html += '<div class="fb-h-jobno">' + escapeHtml(L.jobNo) + "</div>";
    if (page.pageNo) html += '<span class="fb-pgno">' + escapeHtml(String(page.pageNo)) + "</span>";
    html += "</div></div>";
    return html;
  }
  function applyHeaderFit(el, page, settings) {
    if (!el || !page || page.kind === "cover") return;
    var geo = geoFor(settings);
    var font = fontById((settings && settings.font) || "patrick");
    var L = headerLayout(page.header);
    var center = el.querySelector(".fb-head-center");
    var proj = el.querySelector(".fb-h-project");
    if (proj && L.project && center) {
      var midW = center.clientWidth || headerSlots(geo).midW;
      if (midW > 8) {
        var title = fitProjectTitle(L.project, font.family, midW, geo.projectFont || 20, 0.02);
        proj.style.fontSize = title.font + "px";
        proj.innerHTML = title.lines.map(escapeHtml).join("<br>");
      }
    }
    var typ = el.querySelector(".fb-h-type");
    if (typ && L.surveyType && center && center.clientWidth > 8) {
      typ.innerHTML = wrapLines(L.surveyType, font.family, 11, center.clientWidth, "", 0.02).map(escapeHtml).join("<br>");
    }
    var head = el.querySelector(".fb-head");
    if (head) {
      var h = Math.max(geo.headerH, Math.ceil(head.getBoundingClientRect().height));
      el.style.setProperty("--fb-header-h", h + "px");
    }
  }

  function drawWrapped(ctx, lines, x, y, align, lineH) {
    var i, xi = x;
    ctx.textAlign = align || "left";
    for (i = 0; i < lines.length; i++) ctx.fillText(lines[i], xi, y + i * lineH);
    return y + lines.length * lineH;
  }
  function drawHeader(ctx, page, W, s, inkFont, geo, family, settings) {
    var plan = planHeader(page, settings || { font: "patrick" });
    geo = geo || plan.geo;
    var L = plan.L;
    var leftX = geo.pad * s;
    var rightX = W - geo.pad * s;
    var midX = W / 2;
    var y1 = plan.y1 * s;
    var headLH = plan.headPx * 1.2 * s;
    var title = plan.title;
    inkFont(plan.headPx);
    ctx.textAlign = "left";
    var leftY = y1;
    if (plan.dateLines.length) leftY = drawWrapped(ctx, plan.dateLines, leftX, leftY, "left", headLH);
    if (plan.crewLines.length) leftY = drawWrapped(ctx, plan.crewLines, leftX, leftY, "left", headLH);
    ctx.textAlign = "center";
    var midY = y1;
    if (title.lines.length) {
      inkFont(title.font, "600");
      midY = drawWrapped(ctx, title.lines, midX, midY, "center", title.font * 1.15 * s);
    }
    if (plan.typeLines.length) {
      inkFont(11);
      midY = drawWrapped(ctx, plan.typeLines, midX, midY + 2 * s, "center", 11 * 1.15 * s);
    }
    ctx.textAlign = "right";
    inkFont(plan.headPx);
    var ry = y1;
    if (plan.jobLines.length) ry = drawWrapped(ctx, plan.jobLines, rightX, ry, "right", headLH);
    if (page.pageNo) {
      inkFont(plan.headPx);
      ctx.textAlign = "right";
      ctx.fillText(String(page.pageNo), rightX, ry);
    }
    ctx.textAlign = "left";
    return plan.headerH;
  }

  /* v51: rich Field Book rows (setup blocks, check shots).
     Positions are fractions of the description column (0 = gutter line, 1 = right page edge). */
  var FB_DELTA_COLS = [0.06, 0.36, 0.66];
    function rowHasRich(r) {
    return !!(r && ((r.icon && FB_ICON_KINDS[r.icon]) || r.side || r.cols));
  }
  function hundredthsHtml(text) {
    var t = String(text == null ? "" : text);
    var m = t.match(/^(.*?[+\-\u2212]?\d*\.)(\d)(\d)([\s\S]*)$/);
    if (!m) return escapeHtml(t);
    return escapeHtml(m[1] + m[2]) + '<span class="fb-h100">' + escapeHtml(m[3]) + "</span>" + escapeHtml(m[4]);
  }
  function drawHundredths(ctx, text, x, y, align) {
    var t = String(text == null ? "" : text);
    var m = t.match(/^(.*?[+\-\u2212]?\d*\.)(\d)(\d)([\s\S]*)$/);
    var w = ctx.measureText(t).width;
    var x0 = align === "center" ? x - w / 2 : (align === "right" ? x - w : x);
    var prev = ctx.textAlign;
    ctx.textAlign = "left";
    ctx.fillText(t, x0, y);
    ctx.textAlign = prev;
    if (!m) return;
    var a = ctx.measureText(m[1] + m[2]).width;
    var b = ctx.measureText(m[1] + m[2] + m[3]).width;
    var fs = parseFloat((ctx.font.match(/(\d+(?:\.\d+)?)px/) || [0, 16])[1]) || 16;
    ctx.save();
    ctx.lineWidth = Math.max(1, fs * 0.06);
    ctx.beginPath();
    ctx.moveTo(x0 + a, y + fs * 0.16);
    ctx.lineTo(x0 + b, y + fs * 0.16);
    ctx.stroke();
    ctx.restore();
  }
  /* v53/v72: TS icon stays 1.5 ruled lines; GNSS base icon and Network RTK satellite + text fit strictly on 1 ruled line. */
  var FB_ICON_ROWS = 1.5;
  var FB_ICON_KINDS = { ts: 1, gnss: 1, net: 1 };
  function fbIconSize(rowH, kind) {
    if (kind === "gnss" || kind === "net") return Math.max(14, rowH - 3);
    return Math.max(18, FB_ICON_ROWS * rowH - 3);
  }
  /* Hand-drawn-style instrument (TS), GNSS base antenna on tripod, or Network RTK satellite + label. */
  function drawSetupIcon(ctx, kind, x, y, w, h, ink, family) {
    if (!FB_ICON_KINDS[kind]) return;
    ctx.save();
    ctx.strokeStyle = ink || "#1a1a1a";
    ctx.fillStyle = ink || "#1a1a1a";
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    var cx = x + w / 2;
    var plateY = y + h * 0.5;
    var footY = y + h * 0.97;
    if (kind === "net") {
      /* v72: small satellite icon + small "Network RTK" text, all fitting on one ruled line in the left column */
      var satSz = Math.min(h * 0.92, 18 * (h / 21));
      var sx = x;
      var sy = y + (h - satSz) / 2;
      ctx.lineWidth = Math.max(0.9, satSz * 0.075);
      ctx.save();
      ctx.translate(sx + satSz * 0.5, sy + satSz * 0.5);
      ctx.rotate(-Math.PI / 7);
      var b = satSz * 0.24;
      /* satellite body */
      ctx.strokeRect(-b * 0.85, -b * 0.85, b * 1.7, b * 1.7);
      /* left and right solar panels */
      ctx.strokeRect(-b * 2.55, -b * 0.65, b * 1.35, b * 1.3);
      ctx.strokeRect(b * 1.2, -b * 0.65, b * 1.35, b * 1.3);
      ctx.beginPath();
      ctx.moveTo(-b * 1.2, 0); ctx.lineTo(-b * 0.85, 0);
      ctx.moveTo(b * 0.85, 0); ctx.lineTo(b * 1.2, 0);
      /* small dish/antenna underneath */
      ctx.moveTo(0, b * 0.85); ctx.lineTo(0, b * 1.5);
      ctx.moveTo(-b * 0.55, b * 1.55); ctx.quadraticCurveTo(0, b * 1.95, b * 0.55, b * 1.55);
      ctx.stroke();
      ctx.restore();
      /* small "Network RTK" text beside satellite, fitting in remaining width on one line */
      var tx = sx + satSz + Math.max(2, h * 0.14);
      var maxTW = Math.max(20, (x + w) - tx);
      var fam = family || "Patrick Hand";
      var fs = Math.max(7, h * 0.52);
      ctx.font = fs + 'px "' + fam + '", cursive';
      var tw = ctx.measureText("Network RTK").width;
      if (tw > maxTW && tw > 0) {
        fs = Math.max(6, fs * (maxTW / tw));
        ctx.font = fs + 'px "' + fam + '", cursive';
      }
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("Network RTK", tx, y + h * 0.54);
      ctx.restore();
      return;
    }
    if (kind === "gnss") {
      /* wide flat oval antenna on a short neck, three tripod legs (Gabriel's sketch) */
      ctx.beginPath();
      if (ctx.ellipse) ctx.ellipse(cx, y + h * 0.17, w * 0.44, h * 0.1, 0, 0, Math.PI * 2);
      else { ctx.moveTo(x + w * 0.06, y + h * 0.17); ctx.lineTo(x + w * 0.94, y + h * 0.17); }
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, y + h * 0.27);
      ctx.lineTo(cx, plateY);
      ctx.stroke();
    } else {
      /* total station: telescope on standards (the established drawing, now at the shared size) */
      var headTop = y + h * 0.04;
      var headBot = y + h * 0.40;
      var bx = x + w * 0.22, bw = w * 0.56, by = headTop + h * 0.06, bh = headBot - by;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.beginPath();
      ctx.moveTo(bx - w * 0.08, by + bh * 0.42);
      ctx.lineTo(bx + bw + w * 0.08, by + bh * 0.42);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, by + bh * 0.42, bh * 0.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + w * 0.26, plateY);
      ctx.lineTo(x + w * 0.74, plateY);
      ctx.moveTo(cx, headBot);
      ctx.lineTo(cx, plateY);
      ctx.stroke();
    }
    /* tripod legs */
    [[0.1, 0], [0.9, 0], [0.5, 0]].forEach(function (f, i) {
      ctx.beginPath();
      ctx.moveTo(cx + (i === 0 ? -w * 0.1 : i === 1 ? w * 0.1 : 0), plateY);
      ctx.lineTo(x + w * f[0], footY - (i === 2 ? h * 0.04 : 0));
      ctx.stroke();
    });
    ctx.restore();
  }
  /* v68: the small "network" tag beside the Network RTK setup icon was removed (it duplicated the "NETWORK RTK" text). drawNetLabel is kept unused. */
  function drawNetLabel(ctx, text, rightX, y, s, inkFont, baseFont) {
    ctx.save();
    inkFont(Math.max(8, baseFont * 0.5));
    ctx.globalAlpha = 0.55;
    ctx.textAlign = "right";
    ctx.fillText(text, rightX, y);
    ctx.restore();
  }
  function setupIconSvg(kind) {
    if (!FB_ICON_KINDS[kind]) return "";
    if (kind === "net") {
      return '<span class="fb-net-badge" aria-hidden="true">' +
        '<svg class="fb-net-sat" viewBox="0 0 48 48" preserveAspectRatio="xMidYMid meet">' +
        '<g transform="translate(24 24) rotate(-25)" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="-6" y="-6" width="12" height="12"/>' +
        '<rect x="-20" y="-4.8" width="10.5" height="9.6"/>' +
        '<rect x="9.5" y="-4.8" width="10.5" height="9.6"/>' +
        '<path d="M-9.5 0 H-6 M6 0 H9.5 M0 6 V11.5 M-4.5 12 Q0 15.5 4.5 12"/>' +
        '</g></svg><span class="fb-net-txt">Network RTK</span></span>';
    }
    var body;
    if (kind === "gnss") {
      body = '<ellipse cx="24" cy="8.2" rx="21" ry="4.8"/><path d="M24 13 V24"/>';
    } else {
      body = '<rect x="10.5" y="3.4" width="27" height="15.4"/><path d="M6.7 9.9 H41.3"/><circle cx="24" cy="9.9" r="3.1"/><path d="M12.5 24 H35.5"/><path d="M24 19.2 V24"/>';
    }
    return '<svg viewBox="0 0 48 48" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
      '<g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
      body + '<path d="M19.2 24 L4.8 46.5"/><path d="M28.8 24 L43.2 46.5"/><path d="M24 24 L24 44.6"/>' +
      "</g></svg>";
  }

  function pageEl(page, settings) {
    var paper = paperById(settings.paper);
    var font = fontById(settings.font);
    var el = document.createElement("div");
    el.className = "fb-page fb-" + page.kind + (page.mediaKind === "sketch" ? " fb-grid-sketch" : "");
    el.setAttribute("data-fb-kind", page.kind);
    el.style.setProperty("--fb-paper", paper.paper);
    el.style.setProperty("--fb-rule", paper.rule);
    el.style.setProperty("--fb-grid", paper.grid);
    el.style.setProperty("--fb-margin", paper.margin);
    el.style.setProperty("--fb-vert", paper.margin);
    el.style.setProperty("--fb-ink", paper.ink);
    applyPageVars(el, geoFor(settings));
    el.style.fontFamily = "\"" + font.family + "\", cursive";
    var html = "";
    if (page.jobId) el.setAttribute("data-job", page.jobId);
    if (page.dayId) el.setAttribute("data-day", page.dayId);
    if (page.date) el.setAttribute("data-date", page.date);
    if (page.kind === "cover") {
      var bits = headerBits(page.header);
      html += '<div class="fb-cover-bind" aria-hidden="true"></div>';
      html += '<div class="fb-cover-body">';
      html += '<div class="fb-cover-brand">FIELD NOTES</div>';
      html += '<div class="fb-cover-sub">' + escapeHtml(page.coverSub || "FIELD BOOK") + "</div>";
      if (page.coverTitle) html += '<div class="fb-cover-month">' + escapeHtml(caps(page.coverTitle)) + "</div>";
      if (bits.length) html += '<div class="fb-cover-meta">' + bits.map(function (b) { return "<div>" + escapeHtml(b) + "</div>"; }).join("") + "</div>";
      html += "</div>";
    } else {
      html += headerHtml(page, settings);
      if (page.kind === "notes") {
        html += '<div class="fb-rule-body">';
        (page.rows || []).forEach(function (r) {
          if (rowHasRich(r)) {
            html += richRowHtml(r);
          } else {
            html += '<div class="fb-row"' + evAttr(r.evId) + '><span class="fb-left">' + escapeHtml(r.left || "") + '</span>' + '<span class="fb-right">' + escapeHtml(r.right || "") + "</span></div>";
          }
        });
        html += "</div>";
      } else {
        html += '<div class="fb-grid-body fb-grid-count-' + Math.min(2, (page.items || []).length || 1) + '">';
        (page.items || []).forEach(function (it, i) {
          html += '<figure class="fb-media"' + evAttr(it.eventId) + '><div class="fb-media-frame"><img data-fbimg="' + i + '" alt=""></div>';
          var cap = [it.caption].filter(Boolean).join(" ");
          if (cap) html += '<figcaption>' + escapeHtml(caps(cap)) + "</figcaption>";
          html += "</figure>";
        });
        html += "</div>";
      }
      if (page.footer || (page.footerRefs && page.footerRefs.length)) html += '<div class="fb-foot">' + escapeHtml(caps(footerText(page))) + "</div>";
    }
    el.innerHTML = html;
    return el;
  }

  /* v55: a line that came from an entry carries its id so a tap in the book can open that entry for editing */
  function evAttr(id) {
    return id ? ' data-ev="' + escapeHtml(id) + '"' : "";
  }
  function richRowHtml(r) {
    var cls = "fb-row fb-rich" + (r.indent ? " fb-indent" : "") + (r.small ? " fb-small" : "");
    var html = '<div class="' + cls + '"' + evAttr(r.evId) + '>';
    html += '<span class="fb-left">' + escapeHtml(r.left || "") + "</span>";
    var right = '<span class="fb-right">';
    if (r.icon && FB_ICON_KINDS[r.icon]) {
      right += '<span class="fb-setup-ico fb-ico-' + escapeHtml(r.icon) + '">' + setupIconSvg(r.icon) + "</span>";
    }
    if (Array.isArray(r.cols)) {
      r.cols.forEach(function (c, i) {
        if (!c || !String(c.text || "").trim()) return;
        var cx = r.colX || FB_DELTA_COLS;
        var x = cx[i] != null ? cx[i] : cx[cx.length - 1];
        right += '<span class="fb-col' + (c.small ? " fb-col-small" : "") + '" style="left:calc(' + (x * 100).toFixed(2) + '%)">' +
          (c.small ? escapeHtml(c.text) : hundredthsHtml(c.text)) + "</span>";
      });
    } else {
      right += hundredthsHtml(r.right || "");
    }
    if (r.side) right += '<span class="fb-side">' + hundredthsHtml(r.side) + "</span>";
    right += "</span></div>";
    return html + right;
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function renderVisible(stage, pages, index, settings, loadImage) {
    if (!stage) return;
    var spread = isSpread();
    var i = Math.max(0, Math.min(index, Math.max(0, pages.length - 1)));
    /* v59: side-by-side (landscape) pairs are (1,2), (3,4), (5,6)...: the left page is an odd page number, so the left index is even.
       The old code also moved an even index back by one first (a leftover from the removed cover page), so Next (+2) landed on an
       even index, which was pulled back to the spread just left behind and Next appeared dead after Prev. */
    if (spread && i % 2 === 1) i = i - 1;
    stage.innerHTML = "";
    applyPageVars(stage, geoFor(settings));
    stage.__fbSettings = settings;
    stage.classList.toggle("fb-spread-on", spread);
    var show = spread ? [i, i + 1] : [index];
    var urls = [];
    show.forEach(function (pi) {
      if (pi < 0 || pi >= pages.length) {
        if (spread) {
          var ph = document.createElement("div");
          ph.className = "fb-page fb-placeholder";
          stage.appendChild(ph);
        }
        return;
      }
      var el = pageEl(pages[pi], settings);
      stage.appendChild(el);
      var page = pages[pi];
      applyHeaderFit(el, page, settings);
      if (page.kind === "grid" && typeof loadImage === "function") {
        (page.items || []).forEach(function (it, ii) {
          if (!it.fileId && !(it.sketchObjects && it.sketchObjects.length)) return;
          Promise.resolve(loadImage(it)).then(function (url) {
            if (!url) return;
            urls.push(url);
            var img = el.querySelector('[data-fbimg="' + ii + '"]');
            if (img) img.src = url;
          });
        });
      }
    });
    fitPages(stage, settings);
    return { index: spread ? i : index, shown: show, revoke: urls };
  }
  /* v56: the preview page is drawn at its design size (every row exactly rowH tall, as paginated) and scaled as a whole to
     the space available, so a row is never cut at the bottom and the text never moves relative to the ruled lines. */
  function fitPages(stage, settings) {
    if (!stage || !settings) return;
    var geo = geoFor(settings);
    var spread = stage.classList.contains("fb-spread-on");
    var pages = stage.querySelectorAll(".fb-page");
    if (!pages.length) return;
    var vw = Math.max(200, stage.clientWidth || window.innerWidth || 360);
    var hdr = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 64;
    var maxH = Math.max(240, (window.innerHeight || 800) - hdr - 120);
    var wAvail = spread ? Math.min(vw * 0.46, geo.previewMax || 360) : Math.min(vw, geo.previewMax || 360);
    var k = Math.min(wAvail / geo.w, maxH / geo.h, 1.6);
    Array.prototype.forEach.call(pages, function (el) {
      el.style.width = geo.w + "px";
      el.style.height = geo.h + "px";
      el.style.maxWidth = "none";
      el.style.maxHeight = "none";
      el.style.aspectRatio = "auto";
      el.style.transformOrigin = "top left";
      el.style.transform = "scale(" + k.toFixed(4) + ")";
      el.style.marginRight = (-(geo.w * (1 - k))).toFixed(2) + "px";
      el.style.marginBottom = (-(geo.h * (1 - k))).toFixed(2) + "px";
    });
  }
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("resize", function () {
      var st = document.getElementById("fbStage");
      if (st && st.__fbSettings) fitPages(st, st.__fbSettings);
    });
  }

  function waitFonts(family) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    var chain = document.fonts.ready || Promise.resolve();
    return chain.then(function () {
      return Promise.all([
        document.fonts.load("16px \"" + family + "\""),
        document.fonts.load("22px \"" + family + "\""),
        document.fonts.load("36px \"" + family + "\"")
      ]);
    }).catch(function () {});
  }

  function drawPageCanvas(page, settings, images, scale) {
    scale = scale || 2;
    var geo = geoFor(settings);
    var W = geo.w * scale, H = geo.h * scale;
    var c = document.createElement("canvas");
    c.width = W; c.height = H;
    var ctx = c.getContext("2d");
    var paper = paperById(settings.paper);
    var font = fontById(settings.font);
    var s = scale;
    ctx.fillStyle = paper.paper;
    ctx.fillRect(0, 0, W, H);
    function inkFont(px, weight) {
      ctx.fillStyle = paper.ink;
      ctx.font = (weight ? weight + " " : "") + (px * s) + "px \"" + font.family + "\", cursive";
      ctx.textBaseline = "alphabetic";
    }
    if (page.kind === "cover") {
      ctx.fillStyle = "#e6c63f";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#2a2416";
      ctx.fillRect(0, 0, 28 * s, H);
      ctx.fillStyle = "rgba(0,0,0,0.06)";
      var y;
      for (y = 0; y < H; y += 3 * s) ctx.fillRect(0, y, W, s);
      ctx.fillStyle = "#1a1408";
      ctx.textAlign = "center";
      inkFont(36, "700");
      ctx.fillStyle = "#1a1408";
      ctx.font = "700 " + (42 * s) + "px \"" + font.family + "\", cursive";
      ctx.fillText("FIELD NOTES", W / 2 + 10 * s, H * 0.38);
      ctx.font = "400 " + (20 * s) + "px \"" + font.family + "\", cursive";
      ctx.fillText(page.coverSub || "FIELD BOOK", W / 2 + 10 * s, H * 0.38 + 36 * s);
      var ty = H * 0.38 + 36 * s;
      if (page.coverTitle) {
        ty += 36 * s;
        ctx.font = "700 " + (28 * s) + "px \"" + font.family + "\", cursive";
        ctx.fillText(caps(page.coverTitle), W / 2 + 10 * s, ty);
      }
      ctx.font = "400 " + (16 * s) + "px \"" + font.family + "\", cursive";
      var bits = headerBits(page.header), bi;
      ty = H * 0.62;
      for (bi = 0; bi < bits.length; bi++) { ctx.fillText(bits[bi], W / 2 + 10 * s, ty); ty += 26 * s; }
      ctx.textAlign = "left";
      return c;
    }
    /* paper rules / grid */
    var gutterX = geo.pad * s + (W - geo.pad * 2 * s) * geo.gutter;
    var usedHeaderH = page.headerH || planHeader(page, settings).headerH;
    var headBottom = (geo.pad + usedHeaderH) * s;
    if (page.kind === "notes") {
      ctx.strokeStyle = paper.rule;
      ctx.lineWidth = Math.max(1, 0.8 * s);
      var r, ry;
      for (r = 0; r < geo.rows + 1; r++) {
        ry = headBottom + r * geo.rowH * s;
        ctx.beginPath();
        ctx.moveTo(geo.pad * s, ry);
        ctx.lineTo(W - geo.pad * s, ry);
        ctx.stroke();
      }
      ctx.strokeStyle = paper.margin;
      ctx.lineWidth = Math.max(1, 1.15 * s);
      ctx.beginPath();
      (geo.verts || [geo.gutter]).forEach(function (pct) {
        var vx = W * pct;
        ctx.moveTo(vx, headBottom);
        ctx.lineTo(vx, H - geo.pad * s);
      });
      ctx.stroke();
    } else {
      ctx.strokeStyle = paper.grid;
      ctx.lineWidth = Math.max(1, 0.7 * s);
      var step = (geo.gridStep || 14) * s, gx, gy;
      ctx.beginPath();
      for (gx = geo.pad * s; gx <= W - geo.pad * s + 0.5; gx += step) {
        ctx.moveTo(gx, headBottom);
        ctx.lineTo(gx, H - (geo.pad + 8) * s);
      }
      for (gy = headBottom; gy <= H - (geo.pad + 8) * s + 0.5; gy += step) {
        ctx.moveTo(geo.pad * s, gy);
        ctx.lineTo(W - geo.pad * s, gy);
      }
      ctx.stroke();
    }
    /* header */
    drawHeader(ctx, page, W, s, inkFont, geo, font.family, settings);
    if (page.kind === "notes") {
      inkFont(geo.rowFont || 17);
      ctx.strokeStyle = paper.ink;
      (page.rows || []).forEach(function (row, ri) {
        var y = headBottom + (ri + 1) * geo.rowH * s - 5 * s;
        ctx.textAlign = "left";
        var baseFont = geo.rowFont || 17;
        inkFont(row.small ? baseFont * 0.78 : baseFont);
        var leftX = geo.pad * s + 2 * s;
        if (row.left) ctx.fillText(row.left, leftX, y);
        var descX = gutterX + 8 * s;
        var descRight = W - geo.pad * s - 6 * s;
        var descW = descRight - descX;
        if (row.icon && FB_ICON_KINDS[row.icon]) {
          var icoSz = fbIconSize(geo.rowH, row.icon) * s;
          var rowTop = headBottom + ri * geo.rowH * s;
          if (row.icon === "net") {
            var netX = leftX;
            var netW = Math.max(40 * s, (gutterX - 4 * s) - netX);
            drawSetupIcon(ctx, row.icon, netX, rowTop + 1.5 * s, netW, icoSz, ctx.fillStyle, font.family);
          } else {
            drawSetupIcon(ctx, row.icon, descX - icoSz - 12 * s, rowTop + 1.5 * s, icoSz, icoSz, ctx.fillStyle, font.family);
          }
        }
        if (Array.isArray(row.cols)) {
          row.cols.forEach(function (c, i) {
            if (!c || !String(c.text || "").trim()) return;
            var cx = row.colX || FB_DELTA_COLS;
            var x = descX + (cx[i] != null ? cx[i] : cx[cx.length - 1]) * descW;
            inkFont(c.small ? baseFont * 0.72 : baseFont);
            if (c.small) ctx.fillText(c.text, x, y);
            else drawHundredths(ctx, c.text, x, y, "left");
          });
        } else if (row.right) {
          drawHundredths(ctx, row.right, descX, y, "left");
        }
        if (row.side) {
          inkFont(baseFont);
          drawHundredths(ctx, row.side, descRight, y, "right");
        }
        inkFont(baseFont);
      });
    } else {
      var items = page.items || [];
      var n = Math.max(1, items.length);
      var bodyTop = headBottom + 10 * s;
      var bodyH = H - bodyTop - (geo.footerH + geo.pad) * s;
      items.forEach(function (it, ii) {
        var slotH = n === 1 ? bodyH : bodyH / 2 - 8 * s;
        var sy0 = bodyTop + ii * (slotH + 16 * s);
        var boxW = W - geo.pad * 2 * s;
        var cap = String((it && it.caption) || "").trim();
        var capH = cap ? 22 * s : 0;
        var boxH = slotH - capH;
        if (page.mediaKind !== "sketch") {
          ctx.strokeStyle = "rgba(30,30,30,0.35)";
          ctx.lineWidth = Math.max(1, 1 * s);
          ctx.strokeRect(geo.pad * s, sy0, boxW, boxH);
        }
        var img = images && images[ii];
        if (img && img.width) {
          var fit = Math.min(boxW / img.width, boxH / img.height);
          var dw = img.width * fit, dh = img.height * fit;
          var dx = geo.pad * s + (boxW - dw) / 2, dy = sy0 + (boxH - dh) / 2;
          ctx.drawImage(img, dx, dy, dw, dh);
        }
        if (cap) {
          inkFont(14);
          ctx.fillText(caps(cap), geo.pad * s + 4 * s, sy0 + boxH + 16 * s);
        }
      });
    }
    if (page.footer || (page.footerRefs && page.footerRefs.length)) {
      inkFont(16);
      ctx.textAlign = "center";
      ctx.fillText(caps(footerText(page)), W / 2, H - (geo.pad + 6) * s);
      ctx.textAlign = "left";
    }
    return c;
  }

  function canvasToJpegU8(canvas, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        if (!blob) { resolve(null); return; }
        var r = new FileReader();
        r.onload = function () { resolve(new Uint8Array(r.result)); };
        r.readAsArrayBuffer(blob);
      }, "image/jpeg", quality || 0.86);
    });
  }

  function loadImg(url) {
    return new Promise(function (resolve) {
      if (!url) { resolve(null); return; }
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = url;
    });
  }

  function exportPdf(pages, settings, loadImage) {
    if (!global.FNPdf) return Promise.reject(new Error("PDF writer is not available"));
    var font = fontById(settings.font);
    var scale = 3;
    return waitFonts(font.family).then(function () {
      var geo = geoFor(settings);
      var doc = new FNPdf.Doc("Field Book (handwriting)", { pageW: geo.pageW, pageH: geo.pageH });
      var chain = Promise.resolve();
      (pages || []).forEach(function (page) {
        chain = chain.then(function () {
          var imgs = Promise.resolve([]);
          if (page.kind === "grid" && typeof loadImage === "function") {
            imgs = Promise.all((page.items || []).map(function (it) {
              return Promise.resolve(loadImage(it)).then(loadImg);
            }));
          }
          return imgs.then(function (images) {
            var c = drawPageCanvas(page, settings, images, scale);
            return canvasToJpegU8(c, 0.86).then(function (u8) {
              if (u8) doc.fullPageJpeg(u8);
            });
          });
        });
      });
      return chain.then(function () { return doc.blob(); });
    });
  }

  global.FNFieldBook = {
    FONTS: FONTS,
    PAPERS: PAPERS,
    PAGE_SIZES: PAGE_SIZES,
    sizeById: sizeById,
    geoFor: geoFor,
    GEO: geoFor({ pageSize: "fieldbook" }),
    PAPER_RULE: PAPER_RULE,
    PAPER_VERT: PAPER_VERT,
    fontById: fontById,
    paperById: paperById,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    caps: caps,
    isSpread: isSpread,
    paginate: paginate,
    fitPages: fitPages,
    pageEl: pageEl,
    renderVisible: renderVisible,
    waitFonts: waitFonts,
    drawPageCanvas: drawPageCanvas,
    exportPdf: exportPdf,
    fitProjectTitle: fitProjectTitle,
    wrapLines: wrapLines,
    headerSlots: headerSlots,
    planHeader: planHeader
  };
})(window);
