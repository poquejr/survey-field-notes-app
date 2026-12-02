/* Field Notes Photo Report — 8.5 x 11 in portrait, 4 photos per sheet. Not a Field Book page. */
(function (global) {
  var PAGE_W = 612;
  var PAGE_H = 792;
  var MARGIN = 36;
  var GUTTER = 14;
  var CAPTION_H = 56;

  function isCompositePhoto(ev) {
    var f = (ev && ev.fields) || {};
    var mode = f.photoMode || f.type || "";
    if (mode === "pole") return f.part === "d" || f.shot === "combo";
    if (mode === "monument") return f.part === "c" || f.shot === "combo";
    return false;
  }
  function isGuidedSource(ev) {
    var f = (ev && ev.fields) || {};
    var mode = f.photoMode || f.type || "";
    return (mode === "pole" || mode === "monument") && !isCompositePhoto(ev);
  }
  function isReportPhoto(ev) {
    /* Every captured photo with a file, including pole/monument A/B/C/D sources and the composite. */
    return !!(ev && ev.type === "photo" && ev.fileId);
  }

  function captionBits(ev, helpers) {
    helpers = helpers || {};
    var f = (ev && ev.fields) || {};
    var bits = [];
    function add(v) {
      v = v == null ? "" : String(v).trim();
      if (!v) return;
      for (var i = 0; i < bits.length; i++) if (bits[i] === v) return;
      bits.push(v);
    }
    var pt = (helpers.pointOf && helpers.pointOf(ev)) || ev.pointNo || f.pointNo || "";
    add(pt);
    add(f.description || ev.description || "");
    if (helpers.lookingLine && (f.lookId || ev.lookId)) add(helpers.lookingLine(f.lookId || ev.lookId));
    else if (f.looking) add(f.looking);
    var when = "";
    if (helpers.formatDate && ev) {
      var day = ev.date || (helpers.headerDate || "");
      var tm = ev.time ? String(ev.time).slice(0, 5) : "";
      when = [helpers.formatDate(day), tm].filter(Boolean).join("  ");
    } else {
      when = [ev && ev.date, ev && ev.time ? String(ev.time).slice(0, 5) : ""].filter(Boolean).join("  ");
    }
    add(when);
    add(ev.filename || "");
    return bits;
  }

  function listPhotos(events, helpers) {
    events = (events || []).slice().sort(function (a, b) {
      var ta = String((a && (a.time || a.ts)) || "");
      var tb = String((b && (b.time || b.ts)) || "");
      return ta.localeCompare(tb);
    });
    return events.filter(isReportPhoto).map(function (ev) {
      return {
        fileId: ev.fileId,
        filename: ev.filename || "",
        pointNo: (helpers && helpers.pointOf && helpers.pointOf(ev)) || ev.pointNo || "",
        caption: captionBits(ev, helpers).join("  ·  "),
        composite: isCompositePhoto(ev)
      };
    });
  }

  function paginate(photos, header) {
    photos = photos || [];
    header = header || {};
    var sheets = [], i;
    if (!photos.length) {
      return [{ kind: "sheet", sheetNo: 1, sheetCount: 1, photos: [], header: header, empty: true }];
    }
    for (i = 0; i < photos.length; i += 4) {
      sheets.push({ kind: "sheet", sheetNo: sheets.length + 1, photos: photos.slice(i, i + 4), header: header });
    }
    sheets.forEach(function (s) { s.sheetCount = sheets.length; });
    return sheets;
  }

  function wrapLines(ctx, text, maxW, font) {
    ctx.font = font;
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

  function fitTitle(ctx, text, maxW, maxFont, minFont) {
    var raw = String(text || "");
    var sz, lines;
    if (!raw) return { font: maxFont, lines: [] };
    for (sz = maxFont; sz >= minFont - 0.01; sz -= 0.5) {
      ctx.font = "600 " + sz + "px \"Source Sans 3\", \"Segoe UI\", sans-serif";
      if (ctx.measureText(raw).width <= maxW) return { font: sz, lines: [raw] };
    }
    for (sz = Math.max(11, maxFont * 0.7); sz >= minFont - 0.01; sz -= 0.5) {
      lines = wrapLines(ctx, raw, maxW, "600 " + sz + "px \"Source Sans 3\", \"Segoe UI\", sans-serif");
      if (lines.length <= 2) return { font: sz, lines: lines };
    }
    return { font: minFont, lines: wrapLines(ctx, raw, maxW, "600 " + minFont + "px \"Source Sans 3\", \"Segoe UI\", sans-serif") };
  }

  function drawSheet(sheet, images, scale) {
    scale = scale || 2;
    var c = document.createElement("canvas");
    c.width = Math.round(PAGE_W * scale);
    c.height = Math.round(PAGE_H * scale);
    var ctx = c.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = "#d0d0d0";
    ctx.lineWidth = 0.6;
    ctx.strokeRect(0.5, 0.5, PAGE_W - 1, PAGE_H - 1);

    var innerW = PAGE_W - MARGIN * 2;
    var header = (sheet && sheet.header) || {};
    var titleFit = fitTitle(ctx, header.project || "", innerW, 18, 11);
    var y = MARGIN + 2;
    ctx.fillStyle = "#1a1a1a";
    ctx.textBaseline = "top";
    titleFit.lines.forEach(function (ln) {
      ctx.font = "600 " + titleFit.font + "px \"Source Sans 3\", \"Segoe UI\", sans-serif";
      ctx.fillText(ln, MARGIN, y);
      y += titleFit.font + 4;
    });
    if (!titleFit.lines.length) y += 8;
    ctx.font = "11px \"Source Sans 3\", \"Segoe UI\", sans-serif";
    var metaLeft = [header.jobNo ? ("No. " + header.jobNo) : "", header.date || "", header.crew || ""].filter(Boolean).join("   ·   ");
    var metaRight = "Sheet " + (sheet.sheetNo || 1) + " of " + (sheet.sheetCount || 1);
    ctx.fillText(metaLeft, MARGIN, y);
    var rw = ctx.measureText(metaRight).width;
    ctx.fillText(metaRight, PAGE_W - MARGIN - rw, y);
    y += 16;
    ctx.strokeStyle = "#333";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(MARGIN, y);
    ctx.lineTo(PAGE_W - MARGIN, y);
    ctx.stroke();
    y += 12;

    var gridTop = y;
    var gridH = PAGE_H - MARGIN - gridTop;
    var cellW = (innerW - GUTTER) / 2;
    var cellH = (gridH - GUTTER) / 2;
    var slots = (sheet && sheet.photos) || [];
    if (sheet && sheet.empty) {
      ctx.fillStyle = "#666";
      ctx.font = "12px \"Source Sans 3\", \"Segoe UI\", sans-serif";
      ctx.fillText("No photos were logged this day.", MARGIN, gridTop + 12);
    }
    var r, col, row, x, cy, img, photoBoxH, cap, capLines, ih, iw, fit, dx, dy, dw, dh;
    for (r = 0; r < 4; r++) {
      col = r % 2;
      row = Math.floor(r / 2);
      x = MARGIN + col * (cellW + GUTTER);
      cy = gridTop + row * (cellH + GUTTER);
      photoBoxH = cellH - CAPTION_H;
      ctx.fillStyle = "#f3f3f3";
      ctx.fillRect(x, cy, cellW, photoBoxH);
      ctx.strokeStyle = "#c8c8c8";
      ctx.lineWidth = 0.6;
      ctx.strokeRect(x, cy, cellW, photoBoxH);
      if (slots[r] && images && images[r]) {
        img = images[r];
        iw = img.naturalWidth || img.width;
        ih = img.naturalHeight || img.height;
        if (iw && ih) {
          fit = Math.min(cellW / iw, photoBoxH / ih);
          dw = iw * fit;
          dh = ih * fit;
          dx = x + (cellW - dw) / 2;
          dy = cy + (photoBoxH - dh) / 2;
          ctx.drawImage(img, dx, dy, dw, dh);
        }
      }
      cap = slots[r] ? (slots[r].caption || "") : "";
      if (cap) {
        ctx.fillStyle = "#1a1a1a";
        capLines = wrapLines(ctx, cap, cellW, "10px \"Source Sans 3\", \"Segoe UI\", sans-serif");
        ctx.font = "10px \"Source Sans 3\", \"Segoe UI\", sans-serif";
        capLines.slice(0, 4).forEach(function (ln, li) {
          ctx.fillText(ln, x, cy + photoBoxH + 5 + li * 12);
        });
      }
    }
    return c;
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

  function renderSheetToStage(stage, sheet, loadImage, scale) {
    if (!stage) return Promise.resolve();
    stage.innerHTML = "";
    var page = document.createElement("div");
    page.className = "pr-page";
    stage.appendChild(page);
    var imgs = Promise.resolve([]);
    if (typeof loadImage === "function") {
      imgs = Promise.all((sheet.photos || []).map(function (it) {
        return Promise.resolve(loadImage(it && it.fileId)).then(loadImg);
      }));
    }
    return imgs.then(function (images) {
      var c = drawSheet(sheet, images, scale || 2);
      var url = c.toDataURL("image/jpeg", 0.92);
      var img = document.createElement("img");
      img.alt = "Photo Report sheet " + (sheet.sheetNo || 1);
      img.src = url;
      page.appendChild(img);
    });
  }

  function exportPdf(sheets, loadImage) {
    if (!global.FNPdf) return Promise.reject(new Error("PDF writer is not available"));
    var doc = new FNPdf.Doc("Photo Report", { pageW: PAGE_W, pageH: PAGE_H });
    var chain = Promise.resolve();
    (sheets || []).forEach(function (sheet) {
      chain = chain.then(function () {
        var imgs = Promise.resolve([]);
        if (typeof loadImage === "function") {
          imgs = Promise.all((sheet.photos || []).map(function (it) {
            return Promise.resolve(loadImage(it && it.fileId)).then(loadImg);
          }));
        }
        return imgs.then(function (images) {
          var c = drawSheet(sheet, images, 3);
          return new Promise(function (resolve) {
            c.toBlob(function (blob) {
              if (!blob) { resolve(); return; }
              var reader = new FileReader();
              reader.onload = function () {
                doc.fullPageJpeg(new Uint8Array(reader.result));
                resolve();
              };
              reader.readAsArrayBuffer(blob);
            }, "image/jpeg", 0.92);
          });
        });
      });
    });
    return chain.then(function () { return doc.blob(); });
  }

  global.FNPhotoReport = {
    PAGE_W: PAGE_W,
    PAGE_H: PAGE_H,
    isReportPhoto: isReportPhoto,
    isCompositePhoto: isCompositePhoto,
    isGuidedSource: isGuidedSource,
    captionBits: captionBits,
    listPhotos: listPhotos,
    paginate: paginate,
    drawSheet: drawSheet,
    renderSheetToStage: renderSheetToStage,
    exportPdf: exportPdf
  };
})(window);
