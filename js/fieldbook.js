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
  var GEO = { w: 475, h: 750, gutter: 0.25, headerH: 84, rowH: 26, rows: 24, pad: 14, footerH: 28, verts: [0.25, 0.38, 0.53, 0.66, 0.80] };

  function fontById(id) {
    var i, f;
    for (i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i];
    return FONTS[0];
  }
  function paperById(id) { return PAPERS[id] || PAPERS.cream; }
  function defaultSettings() { return { font: "patrick", paper: "cream", cover: true }; }
  function loadSettings() {
    var s = defaultSettings();
    try {
      var raw = global.localStorage && localStorage.getItem(STYLE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === "object") {
        if (fontById(o.font).id === o.font) s.font = o.font;
        if (PAPERS[o.paper]) s.paper = o.paper;
        if (typeof o.cover === "boolean") s.cover = o.cover;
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

  function paginate(model) {
    model = model || {};
    var settings = model.settings || loadSettings();
    var font = fontById(settings.font);
    var sections = model.sections;
    if (!sections) {
      sections = [{ header: model.header || {}, items: model.items || [], finished: !!model.finished, jobId: model.jobId || "", dayId: model.dayId || "", date: (model.header && model.header.date) || "" }];
    }
    var pages = [];
    var pageNo = 1;
    if (settings.cover) {
      pages.push({ kind: "cover", pageNo: 0, header: model.coverHeader || {}, coverTitle: model.coverTitle || "", coverSub: model.coverSub || "FIELD BOOK" });
    }
    var rightW = GEO.w * (1 - GEO.gutter) - GEO.pad - 16;
    sections.forEach(function (sec) {
      var header = sec.header || {};
      var items = sec.items || [];
      var notes = [];
      var startLen = pages.length;
      var photoBuf = [];
      function tag(p) {
        p.jobId = sec.jobId || "";
        p.dayId = sec.dayId || "";
        p.date = sec.date || header.date || "";
        return p;
      }
      function flushNotes(moreAfter, force) {
        if (!notes.length && !force) return;
        pages.push(tag({ kind: "notes", pageNo: pageNo++, header: header, rows: notes, footer: moreAfter ? "CONTINUE NEXT PAGE" : "" }));
        notes = [];
      }
      function pushNote(left, right) {
        var lines = wrapText(caps(right), font.family, 17, rightW);
        var i, leftText;
        for (i = 0; i < lines.length; i++) {
          if (notes.length >= GEO.rows) flushNotes(true, false);
          leftText = i === 0 ? caps(left) : "";
          notes.push({ left: leftText, right: lines[i] });
        }
      }
      function pushGrid(kind, recs) {
        if (!recs || !recs.length) return;
        flushNotes(true, false);
        pages.push(tag({ kind: "grid", pageNo: pageNo++, header: header, mediaKind: kind, items: recs.slice() }));
      }
      function flushPhotos() { if (photoBuf.length) { pushGrid("photo", photoBuf); photoBuf = []; } }
      var i, it;
      for (i = 0; i < items.length; i++) {
        it = items[i];
        if (it.kind === "line") {
          flushPhotos();
          pushNote(it.left || "", it.right || "");
        } else if (it.kind === "sketch") {
          flushPhotos();
          pushNote(it.left || "", it.right || "SKETCH");
          pushGrid("sketch", [{ title: it.title || "SKETCH", caption: it.caption || "", fileId: it.fileId || "", sketchObjects: it.sketchObjects || null, media: "sketch" }]);
        } else if (it.kind === "photo") {
          pushNote(it.left || "", it.right || "PHOTO");
          if (it.fileId) {
            photoBuf.push({ title: it.title || "PHOTO", caption: it.caption || "", fileId: it.fileId });
            if (photoBuf.length >= 2) flushPhotos();
          }
        }
      }
      flushPhotos();
      if (notes.length || pages.length === startLen) flushNotes(false, true);
      if (sec.finished && pages.length > startLen) pages[pages.length - 1].footer = "END SURVEY";
    });
    return pages;
  }

  function headerLayout(header) {
    var h = header || {};
    return {
      date: h.date ? caps(h.date) : "",
      crew: h.crew ? caps(h.crew) : "",
      project: h.project ? caps(h.project) : "",
      surveyType: h.surveyType ? caps(h.surveyType) : "",
      jobNo: h.jobNo ? caps(h.jobNo) : ""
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
  function fitHeadText(ctx, text, maxW) {
    if (!text) return "";
    if (ctx.measureText(text).width <= maxW) return text;
    var t = String(text);
    while (t.length > 1 && ctx.measureText(t + "...").width > maxW) t = t.slice(0, -1);
    return t + "...";
  }
  function headerHtml(page) {
    var L = headerLayout(page.header);
    var html = '<div class="fb-head">';
    html += '<div class="fb-head-left">';
    if (L.date) html += '<div class="fb-h-date">' + escapeHtml(L.date) + "</div>";
    if (L.crew) html += '<div class="fb-h-crew">' + escapeHtml(L.crew) + "</div>";
    html += '</div><div class="fb-head-center">';
    if (L.project) html += '<div class="fb-h-project">' + escapeHtml(L.project) + "</div>";
    if (L.surveyType) html += '<div class="fb-h-type">' + escapeHtml(L.surveyType) + "</div>";
    html += '</div><div class="fb-head-right">';
    if (L.jobNo) html += '<div class="fb-h-jobno">' + escapeHtml(L.jobNo) + "</div>";
    if (page.pageNo) html += '<span class="fb-pgno">' + escapeHtml(String(page.pageNo)) + "</span>";
    html += "</div></div>";
    return html;
  }
  function drawHeader(ctx, page, W, s, inkFont) {
    var L = headerLayout(page.header);
    var leftX = GEO.pad * s;
    var rightX = W - GEO.pad * s;
    var midX = W / 2;
    var colW = (W - GEO.pad * 2 * s) / 3 - 4 * s;
    var y1 = (GEO.pad + 18) * s;
    var y2 = (GEO.pad + 36) * s;
    inkFont(13);
    ctx.textAlign = "left";
    if (L.date) ctx.fillText(fitHeadText(ctx, L.date, colW), leftX, y1);
    if (L.crew) ctx.fillText(fitHeadText(ctx, L.crew, colW), leftX, y2);
    ctx.textAlign = "center";
    if (L.project) {
      inkFont(20);
      ctx.fillText(fitHeadText(ctx, L.project, colW * 1.35), midX, y1 + 2 * s);
    }
    if (L.surveyType) {
      inkFont(11);
      ctx.fillText(fitHeadText(ctx, L.surveyType, colW * 1.35), midX, y1 + 20 * s);
    }
    ctx.textAlign = "right";
    inkFont(13);
    var ry = y1;
    if (L.jobNo) { ctx.fillText(fitHeadText(ctx, L.jobNo, colW), rightX, ry); ry += 16 * s; }
    if (page.pageNo) ctx.fillText(String(page.pageNo), rightX, ry);
    ctx.textAlign = "left";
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
      html += headerHtml(page);
      if (page.kind === "notes") {
        html += '<div class="fb-rule-body">';
        (page.rows || []).forEach(function (r) {
          html += '<div class="fb-row"><span class="fb-left">' + escapeHtml(r.left || "") + '</span><span class="fb-right">' + escapeHtml(r.right || "") + "</span></div>";
        });
        html += "</div>";
      } else {
        html += '<div class="fb-grid-body fb-grid-count-' + Math.min(2, (page.items || []).length || 1) + '">';
        (page.items || []).forEach(function (it, i) {
          html += '<figure class="fb-media"><div class="fb-media-frame"><img data-fbimg="' + i + '" alt=""></div>';
          var cap = [it.caption].filter(Boolean).join(" ");
          if (cap) html += '<figcaption>' + escapeHtml(caps(cap)) + "</figcaption>";
          html += "</figure>";
        });
        html += "</div>";
      }
      if (page.footer) html += '<div class="fb-foot">' + escapeHtml(caps(page.footer)) + "</div>";
    }
    el.innerHTML = html;
    return el;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function renderVisible(stage, pages, index, settings, loadImage) {
    if (!stage) return;
    var spread = isSpread();
    var i = Math.max(0, Math.min(index, Math.max(0, pages.length - 1)));
    if (spread && i > 0 && i % 2 === 0) i = i - 1; /* keep pairs: cover+1, 2+3... when cover is 0 */
    /* cover is page index 0; after that pair (1,2), (3,4)... For simplicity: show i and i+1 in landscape, align left as even index. */
    if (spread) {
      if (pages[0] && pages[0].kind === "cover") {
        if (i === 0) { /* cover + first */ }
        else if (i % 2 === 0) i = i - 1;
      } else if (i % 2 === 1) i = i - 1;
    }
    stage.innerHTML = "";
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
    return { index: spread ? i : index, shown: show, revoke: urls };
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
    var W = GEO.w * scale, H = GEO.h * scale;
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
    var gutterX = GEO.pad * s + (W - GEO.pad * 2 * s) * GEO.gutter;
    var headBottom = (GEO.pad + GEO.headerH) * s;
    if (page.kind === "notes") {
      ctx.strokeStyle = paper.rule;
      ctx.lineWidth = Math.max(1, 0.8 * s);
      var r, ry;
      for (r = 0; r < GEO.rows + 1; r++) {
        ry = headBottom + r * GEO.rowH * s;
        ctx.beginPath();
        ctx.moveTo(GEO.pad * s, ry);
        ctx.lineTo(W - GEO.pad * s, ry);
        ctx.stroke();
      }
      ctx.strokeStyle = paper.margin;
      ctx.lineWidth = Math.max(1, 1.15 * s);
      ctx.beginPath();
      (GEO.verts || [GEO.gutter]).forEach(function (pct) {
        var vx = W * pct;
        ctx.moveTo(vx, headBottom);
        ctx.lineTo(vx, H - GEO.pad * s);
      });
      ctx.stroke();
    } else {
      ctx.strokeStyle = paper.grid;
      ctx.lineWidth = Math.max(1, 0.7 * s);
      var step = 14 * s, gx, gy;
      ctx.beginPath();
      for (gx = GEO.pad * s; gx <= W - GEO.pad * s + 0.5; gx += step) {
        ctx.moveTo(gx, headBottom);
        ctx.lineTo(gx, H - (GEO.pad + 8) * s);
      }
      for (gy = headBottom; gy <= H - (GEO.pad + 8) * s + 0.5; gy += step) {
        ctx.moveTo(GEO.pad * s, gy);
        ctx.lineTo(W - GEO.pad * s, gy);
      }
      ctx.stroke();
    }
    /* header */
    drawHeader(ctx, page, W, s, inkFont);
    if (page.kind === "notes") {
      inkFont(17);
      (page.rows || []).forEach(function (row, ri) {
        var y = headBottom + (ri + 1) * GEO.rowH * s - 5 * s;
        ctx.textAlign = "left";
        if (row.left) ctx.fillText(row.left, GEO.pad * s + 2 * s, y);
        ctx.fillText(row.right || "", gutterX + 8 * s, y);
      });
    } else {
      var items = page.items || [];
      var n = Math.max(1, items.length);
      var bodyTop = headBottom + 10 * s;
      var bodyH = H - bodyTop - (GEO.footerH + GEO.pad) * s;
      items.forEach(function (it, ii) {
        var slotH = n === 1 ? bodyH : bodyH / 2 - 8 * s;
        var sy0 = bodyTop + ii * (slotH + 16 * s);
        var boxW = W - GEO.pad * 2 * s;
        var cap = String((it && it.caption) || "").trim();
        var capH = cap ? 22 * s : 0;
        var boxH = slotH - capH;
        if (page.mediaKind !== "sketch") {
          ctx.strokeStyle = "rgba(30,30,30,0.35)";
          ctx.lineWidth = Math.max(1, 1 * s);
          ctx.strokeRect(GEO.pad * s, sy0, boxW, boxH);
        }
        var img = images && images[ii];
        if (img && img.width) {
          var fit = Math.min(boxW / img.width, boxH / img.height);
          var dw = img.width * fit, dh = img.height * fit;
          var dx = GEO.pad * s + (boxW - dw) / 2, dy = sy0 + (boxH - dh) / 2;
          ctx.drawImage(img, dx, dy, dw, dh);
        }
        if (cap) {
          inkFont(14);
          ctx.fillText(caps(cap), GEO.pad * s + 4 * s, sy0 + boxH + 16 * s);
        }
      });
    }
    if (page.footer) {
      inkFont(16);
      ctx.textAlign = "center";
      ctx.fillText(caps(page.footer), W / 2, H - (GEO.pad + 6) * s);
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
      var doc = new FNPdf.Doc("Field Book (handwriting)", { pageW: 342, pageH: 540 });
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
    GEO: GEO,
    PAPER_RULE: PAPER_RULE,
    PAPER_VERT: PAPER_VERT,
    fontById: fontById,
    paperById: paperById,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    caps: caps,
    isSpread: isSpread,
    paginate: paginate,
    pageEl: pageEl,
    renderVisible: renderVisible,
    waitFonts: waitFonts,
    drawPageCanvas: drawPageCanvas,
    exportPdf: exportPdf
  };
})(window);
