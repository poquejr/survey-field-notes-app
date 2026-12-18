/* Field Notes — brand-neutral field book app (v0).
   Company content comes from a swappable profile JSON. */
(function () {
  "use strict";

  var APP_VERSION = 72;
  var DAY_KEY = "day-v1";
  var PROFILE_KEY = "profile-v1";
  var ACTIVE_KEY = "activeProfileId";
  var SIMPLE = [
    "projectTitle","jobNo","jobName","surveyType","surveyTypeOther","date","page","partyChief","chainman","crew",
    "startTime","endTime","weather","weatherSky","tempAm","tempPm","wind","pressure",
    "conditionsNotes","instMake","instSN","dcMake","dcSN","target","prismConst",
    "equipNotes","remarks","crsZone","crsDatum","crsEpoch","crsUnits","crsVertical",
    "crsGeoid","crsScaleFactor","pointStart","pointEnd"
  ];
  var EVENT_TYPES = [
    { id: "rover_check", label: "Rover / check shot" },
    { id: "bs_check", label: "Backsight / check" },
    { id: "traverse_leg", label: "Traverse leg" },
    { id: "control", label: "Control found / set" },
    { id: "point_log", label: "Point / code log" },
    { id: "sketch", label: "Sketch" },
    { id: "note", label: "Note / event" }
  ];

  var state, profile, config, bundled = [];
  var currentView = "menu";
  var saveTimer = null;
  var photoDraft = null;
  var JOBS_KEY = "jobs-v1";
  var ACTIVE_JOB_KEY = "active-job-v1";
  var ACTIVE_DAY_KEY = "active-day-v1";
  var EQUIP_KEY = "default-equipment-v1";
  var TEMPLATES_KEY = "templates-v1";
  var templates = [];
  var navOverride = null;
  var navFromHome = false;
  var mapsFromHome = false;
  var jobsList = [];
  var daysByJob = {};
  var activeJobId = "";
  var activeDayId = "";
  var toolsFrom = "menu";
  var fieldFrom = "";
  var ioFrom = "";
  var overlayReturnBackOnly = false;
  var defaultEquipment = emptyEquipment();

  function $(id) { return document.getElementById(id); }

  /* ---- v64: Delete setup (Total station, GNSS base, Network RTK), with Undo ----
     Removes only that setup event. Its backsight / check data live inside the same record, so they go with it.
     Points and shots logged afterwards are separate events and stay. A deleted imported setup is remembered
     (state.suppressedSetups, saved with the day) so importing the same JobXML again does not bring it back. */
  function setupSig(ev) {
    var f = ev.fields || {};
    return [ev.type, ev.sourceFile || "", ev.ts || "", String(ev.pointNo || f.occupied || ""), String(f.bsPt || "")].join("|");
  }
  function addDeleteSetupButton(ev) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.id = "setupDelete"; b.textContent = "Delete setup";
    $("ovFoot").appendChild(b);
    b.onclick = function () { deleteSetup(ev); };
  }
  function deleteSetup(ev) {
    if (!ev || !confirm("Delete this setup? Shots stay in the notes.")) return;
    var idx = state.events.indexOf(ev);
    if (idx < 0) idx = state.events.map(function (e) { return e.id; }).indexOf(ev.id);
    if (idx < 0) { closeOverlay(); return; }
    var removed = state.events[idx];
    state.events.splice(idx, 1);
    var sig = removed.importedFrom ? setupSig(removed) : "";
    if (sig) { state.suppressedSetups = state.suppressedSetups || []; if (state.suppressedSetups.indexOf(sig) < 0) state.suppressedSetups.push(sig); }
    saveNow(); renderTimeline(); closeOverlay();
    undoToast("Setup deleted", function () {
      if (state.events.some(function (e) { return e.id === removed.id; })) return;
      state.events.splice(Math.min(idx, state.events.length), 0, removed);
      if (sig && state.suppressedSetups) state.suppressedSetups = state.suppressedSetups.filter(function (s) { return s !== sig; });
      saveNow(); renderTimeline(); toast("Setup restored");
    });
  }
  /* a toast with an Undo button (the plain toast ignores taps) */
  function undoToast(msg, undo) {
    var el = $("undoToast");
    if (!el) {
      el = document.createElement("div"); el.id = "undoToast"; el.className = "toast undo-toast"; el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.innerHTML = '<span>' + esc(msg) + '</span><button type="button" id="undoToastBtn">Undo</button>';
    el.classList.add("show");
    clearTimeout(undoToast._t);
    undoToast._t = setTimeout(function () { el.classList.remove("show"); }, 8000);
    $("undoToastBtn").onclick = function () { el.classList.remove("show"); undo(); };
  }
  function toast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(16).slice(2); }
  function todayISO() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }
  function nowTime() {
    var d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function num(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    if (s === "" || s === ".") return null;
    var n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function fmt3(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return "";
    return n.toFixed(3);
  }
  function residual(obs, rec) {
    var a = num(obs), b = num(rec);
    return (a === null || b === null) ? null : a - b;
  }
  function fmtRes(r) {
    if (r === null) return "—";
    var t = r.toFixed(3);
    if (r > 0 && t !== "0.000") t = "+" + t;
    return t;
  }
  function checkStatus(ch) {
    var vals = [residual(ch.hdObs, ch.hdRec), residual(ch.elevObs, ch.elevRec), residual(ch.nObs, ch.nRec), residual(ch.eObs, ch.eRec)];
    var filled = vals.filter(function (r) { return r !== null; });
    var tol = num(ch.tol);
    if (!filled.length || tol === null) return "incomplete";
    for (var i = 0; i < filled.length; i++) if (Math.abs(filled[i]) > tol) return "fail";
    return "pass";
  }
  function sanitize(s) { return String(s || "").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, ""); }

  function emptyEquipment() {
    return { instMake: "", instSN: "", dcMake: "", dcSN: "", target: "", prismConst: "", equipNotes: "" };
  }
  function applyEquipmentToHeader(h, equip) {
    if (!h || !equip) return;
    ["instMake","instSN","dcMake","dcSN","target","prismConst","equipNotes"].forEach(function (k) {
      h[k] = equip[k] || "";
    });
  }
  function equipmentFromHeader(h) {
    h = h || {};
    var out = emptyEquipment();
    Object.keys(out).forEach(function (k) { out[k] = String(h[k] || "").trim(); });
    return out;
  }
  function loadDefaultEquipment() {
    return FNIdb.kvGet(EQUIP_KEY).then(function (saved) {
      defaultEquipment = emptyEquipment();
      if (saved && typeof saved === "object") {
        Object.keys(defaultEquipment).forEach(function (k) {
          if (saved[k] != null) defaultEquipment[k] = String(saved[k]);
        });
      }
      return defaultEquipment;
    }).catch(function () { defaultEquipment = emptyEquipment(); return defaultEquipment; });
  }
  function saveDefaultEquipment(equip) {
    defaultEquipment = emptyEquipment();
    Object.keys(defaultEquipment).forEach(function (k) {
      defaultEquipment[k] = String((equip && equip[k]) || "").trim();
    });
    return FNIdb.kvSet(EQUIP_KEY, defaultEquipment).catch(function () {});
  }

  function emptyHeader() {
    return {
      projectTitle: "", jobNo: "", jobName: "", surveyType: "", surveyTypeOther: "", date: todayISO(), page: "",
      partyChief: "", chainman: "", crew: "", startTime: "", endTime: "",
      weather: "", weatherSky: "", tempAm: "", tempPm: "", wind: "", pressure: "",
      conditionsNotes: "", weatherMeta: "", weatherFetchedAt: "", weatherSource: "",
      instMake: "", instSN: "", dcMake: "", dcSN: "", target: "", prismConst: "",
      equipNotes: "", remarks: "",
      crsZone: "", crsDatum: "", crsEpoch: "", crsEpochConfirmed: false,
      crsUnits: "us-ft", crsVertical: "", crsGeoid: "", crsScaleFactor: "",
      crsScaleOne: false,
      crsFromJxl: "",
      pointStart: "", pointEnd: ""
    };
  }
  function emptyLevel() {
    return { loopName: "", instrument: "", rod: "", log: [], rows: [] };
  }
  function emptyLevelRow(kind) {
    return { kind: kind || "TP", sta: "", bs: "", fs: "", knownElev: "", notes: "", bsDist: "", fsDist: "" };
  }
  function emptyJsa() { return { task: "", location: "", comments: "", hospitalId: "", hospitalOther: "", hazards: {}, ppe: {}, ppeCustom: {}, signers: [] }; }
  function emptyState() {
    return { header: emptyHeader(), events: [], jsa: null, controlList: [], importedPoints: [], suppressedSetups: [], condenseNotes: false, rangeLabels: {}, references: [], level: emptyLevel(), dailyReport: emptyDailyReport(), manholes: emptyManholeSheet(), currentPoint: "", opusReports: [], collectionSession: null, jobId: "", dayId: "" };
  }
  function emptyCheck() {
    return { pt: "", hdObs: "", hdRec: "", elevObs: "", elevRec: "", nObs: "", nRec: "", eObs: "", eRec: "", tol: "" };
  }
  function crsObj() {
    var h = state.header;
    return {
      crsZone: h.crsZone, crsDatum: h.crsDatum, crsEpoch: h.crsEpoch,
      crsEpochConfirmed: !!h.crsEpochConfirmed, crsUnits: h.crsUnits || "us-ft",
      crsVertical: h.crsVertical, crsGeoid: h.crsGeoid,
      crsScaleOne: !!h.crsScaleOne,
      crsScaleFactor: h.crsScaleOne ? "1" : h.crsScaleFactor
    };
  }
  function requireCrs(action) {
    var miss = FNCrs.missingList(crsObj());
    if (!miss.length) return true;
    toast("Set and confirm the coordinate system before " + (action || "export") + ": " + miss.join(", "));
    showView("field");
    var box = $("crsBox");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "start" });
    return false;
  }

  /* v54: transient draft fields (leading underscore) and functions never go into storage. */
  function storableEvent(ev) {
    if (!ev || typeof ev !== "object") return ev;
    var dirty = false, k;
    for (k in ev) {
      if (Object.prototype.hasOwnProperty.call(ev, k) && (k.charAt(0) === "_" || typeof ev[k] === "function")) { dirty = true; break; }
    }
    if (!dirty) return ev;
    var out = {};
    for (k in ev) {
      if (!Object.prototype.hasOwnProperty.call(ev, k)) continue;
      if (k.charAt(0) === "_" || typeof ev[k] === "function") continue;
      out[k] = ev[k];
    }
    return out;
  }
  function storableState(st) {
    if (!st || !Array.isArray(st.events)) return st;
    var copy = Object.assign({}, st);
    copy.events = st.events.map(storableEvent);
    return copy;
  }
  function storeErrorMessage(err, fallback) {
    var name = err && err.name;
    if (name === "QuotaExceededError" || (err && /quota/i.test(String(err.message || "")))) {
      return "This phone is out of storage for the app. Free up space (or turn on Settings \u2192 Also save each photo to the phone), then try again.";
    }
    return fallback;
  }
  function scheduleSave() {
    journalSoon();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 250);
  }

  /* ---------- v55: every entry is its own durable record ----------
     The day object is still written (header, imports, everything else), but each entry is also saved the moment it
     changes as its own IndexedDB record ("ev1:<job>:<day>:<entry id>"). One failed write cannot touch another
     entry, and a failed or half-written day object can no longer lose entries: on load the day is rebuilt from
     the day record plus these records. A newer entry record beats an older day record, a delete is a tombstone. */
  var EV_PREFIX = "ev1:";
  var BAK_PREFIX = "job-day-bak-v1:";
  var journalSig = {};       /* record key -> signature of the last write that succeeded ("DEL" after a tombstone) */
  var journalFailed = {};    /* record key -> error, still waiting to be written */
  var journalSeqLast = 0;
  var journalSoonQueued = false;
  var journalBusy = Promise.resolve();
  function nextSeq() { journalSeqLast = Math.max(journalSeqLast + 1, Date.now()); return journalSeqLast; }
  function evKey(jobId, dayId, id) { return EV_PREFIX + jobId + ":" + dayId + ":" + id; }
  function evPrefix(jobId, dayId) { return EV_PREFIX + jobId + ":" + dayId + ":"; }
  function journalSoon() {
    if (journalSoonQueued) return;
    journalSoonQueued = true;
    Promise.resolve().then(function () { journalSoonQueued = false; return journalDiff(); });
  }
  function eventSig(ev) {
    var se = storableEvent(ev);
    try { return { se: se, sig: JSON.stringify(se) }; } catch (e) { /* cannot be written as is */ }
    try { se = JSON.parse(JSON.stringify(se, function (k, v) { return typeof v === "function" ? undefined : v; })); return { se: se, sig: JSON.stringify(se) }; } catch (e2) { return null; }
  }
  /* Write whatever changed since the last successful write, each entry on its own. Never rejects. */
  function journalDiff() {
    var ownJ = loadedDayOwner();
    var jid = ownJ.jobId, did = ownJ.dayId, st = state;
    if (!jid || !did || !st || !Array.isArray(st.events)) return Promise.resolve();
    var pre = evPrefix(jid, did), seen = {}, work = [];
    st.events.forEach(function (ev) {
      if (!ev || !ev.id) return;
      var key = evKey(jid, did, ev.id);
      seen[key] = true;
      var es = eventSig(ev);
      if (!es) { journalFailed[key] = new Error("entry cannot be stored"); return; }
      if (journalSig[key] !== es.sig) work.push({ key: key, sig: es.sig, rec: { ev: es.se, seq: nextSeq() } });
    });
    Object.keys(journalSig).forEach(function (key) {
      if (key.indexOf(pre) === 0 && !seen[key] && journalSig[key] !== "DEL") work.push({ key: key, sig: "DEL", rec: { deleted: true, seq: nextSeq() } });
    });
    if (!work.length && !Object.keys(journalFailed).length) return Promise.resolve();
    var run = journalBusy.then(function () {
      var results = [];
      function one(w) {
        return FNIdb.kvSet(w.key, w.rec).then(function () { journalSig[w.key] = w.sig; delete journalFailed[w.key]; return true; },
          function (err) { journalFailed[w.key] = err || new Error("write failed"); console.error("entry save failed", w.key, err); return false; });
      }
      var chain = Promise.resolve();
      if (work.length > 40) {
        for (var i = 0; i < work.length; i += 100) {
          (function (chunk) {
            chain = chain.then(function () {
              return FNIdb.kvSetMany(chunk.map(function (w) { return [w.key, w.rec]; })).then(function () {
                chunk.forEach(function (w) { journalSig[w.key] = w.sig; delete journalFailed[w.key]; });
                results.push(chunk.length);
              }, function () {
                var sub = Promise.resolve();
                chunk.forEach(function (w) { sub = sub.then(function () { return one(w); }).then(function (ok) { if (ok) results.push(1); }); });
                return sub;
              });
            });
          })(work.slice(i, i + 100));
        }
      } else {
        work.forEach(function (w) { chain = chain.then(function () { return one(w); }).then(function (ok) { if (ok) results.push(1); }); });
      }
      return chain.then(function () {
        var failedKeys = Object.keys(journalFailed).filter(function (k) { return k.indexOf(pre) === 0; });
        if (failedKeys.length) showSaveBanner(failedKeys.length, journalFailed[failedKeys[0]]);
        else { hideSaveBanner(); if (results.length) flashSaved(); }
      });
    }).catch(function (err) { console.error("journal", err); });
    journalBusy = run;
    return run;
  }
  var savedMarkTimer = null;
  function flashSaved() {
    var el = $("saveMark");
    if (!el) return;
    el.classList.add("show");
    clearTimeout(savedMarkTimer);
    savedMarkTimer = setTimeout(function () { el.classList.remove("show"); }, 1600);
  }
  function showSaveBanner(n, err) {
    var el = $("saveBanner");
    if (!el) return;
    var full = err && (err.name === "QuotaExceededError" || /quota/i.test(String(err.message || "")));
    el.innerHTML = "<strong>\u26a0 " + (n === 1 ? "1 entry is not saved" : n + " entries are not saved") + " on this phone.</strong> " +
      (full ? "The phone is out of storage. " : "") + "It is still on screen \u2014 keep the app open. " +
      '<button type="button" class="btn btn-sm" id="saveRetry">Retry</button>';
    el.classList.remove("hidden");
    var b = $("saveRetry");
    if (b) b.onclick = function () { b.disabled = true; journalDiff().then(function () { b.disabled = false; }); saveNow(); };
  }
  function hideSaveBanner() {
    var el = $("saveBanner");
    if (el) { el.classList.add("hidden"); el.innerHTML = ""; }
  }
  /* day record + per-entry records -> one saved-day object */
  function mergeJournal(saved, recs, jid, did) {
    if (!saved) saved = null;
    var base = saved ? saved : null;
    var rSeq = (saved && Number(saved.savedSeq)) || 0;
    var evs = base && Array.isArray(base.events) ? base.events.slice() : [];
    var idx = {};
    evs.forEach(function (e, i) { if (e && e.id) idx[e.id] = i; });
    var drop = {};
    (recs || []).forEach(function (r) {
      if (!r || !r.rec) return;
      var rec = r.rec, id = String(r.key).slice(evPrefix(jid, did).length);
      if (Number(rec.seq) <= rSeq && id in idx) { journalSig[r.key] = rec.deleted ? "DEL" : (eventSig(evs[idx[id]]) || {}).sig; return; }
      if (rec.deleted) { if (id in idx) drop[id] = true; journalSig[r.key] = "DEL"; return; }
      if (!rec.ev) return;
      if (id in idx) evs[idx[id]] = rec.ev; else { idx[id] = evs.length; evs.push(rec.ev); }
      var es = eventSig(rec.ev); if (es) journalSig[r.key] = es.sig;
    });
    if (!base && !evs.length) return saved;
    var out = Object.assign({}, base || {});
    out.events = evs.filter(function (e) { return !(e && drop[e.id]); });
    return out;
  }
  function loadDayRecord(jobId, dayId) {
    return Promise.all([
      FNIdb.kvGet(jobDayRecordKey(jobId, dayId)),
      FNIdb.kvByPrefix(evPrefix(jobId, dayId)).catch(function () { return []; }),
      FNIdb.kvKeysByPrefix(evPrefix(jobId, dayId)).catch(function () { return []; })
    ]).then(function (r) {
      var recs = (r[2] || []).map(function (k, i) { return { key: k, rec: (r[1] || [])[i] }; });
      return mergeJournal(r[0], recs, jobId, dayId);
    });
  }
  /* rolling backup of the last good day object: two copies, rotated every few minutes */
  var lastBackupAt = 0;
  function maybeBackupDay(jid, did, snap, force) {
    var now = Date.now();
    if (!force && now - lastBackupAt < 120000) return;
    lastBackupAt = now;
    var slot = Math.floor(now / 120000) % 2;
    FNIdb.kvSet(BAK_PREFIX + jid + ":" + did + ":" + slot, { savedAt: new Date(now).toISOString(), state: snap }).catch(function () {});
  }
  function openRecoverFromBackup() {
    if (!activeJobId || !activeDayId) { toast("Open a day first"); return; }
    FNIdb.kvByPrefix(BAK_PREFIX + activeJobId + ":" + activeDayId + ":").then(function (list) {
      list = (list || []).filter(function (b) { return b && b.state; }).sort(function (a, b) { return String(b.savedAt).localeCompare(String(a.savedAt)); });
      if (!list.length) { toast("No backup of this day yet"); return; }
      var have = {};
      (state.events || []).forEach(function (e) { have[e.id] = true; });
      var best = null;
      list.forEach(function (b) {
        var missing = ((b.state.events) || []).filter(function (e) { return e && e.id && !have[e.id]; });
        if (!best || missing.length > best.missing.length) best = { b: b, missing: missing };
      });
      if (!best.missing.length) { toast("Nothing missing: today already has every entry in the backup (" + list.length + " backup" + (list.length === 1 ? "" : "s") + ")"); return; }
      if (!confirm("The backup from " + new Date(best.b.savedAt).toLocaleString() + " has " + best.missing.length + " entr" + (best.missing.length === 1 ? "y" : "ies") + " that today does not. Add " + (best.missing.length === 1 ? "it" : "them") + " back? Nothing is removed.")) return;
      best.missing.forEach(function (e) { state.events.push(e); });
      renderTimeline();
      saveNow();
      toast("Added back " + best.missing.length + " from the backup");
    }).catch(function () { toast("Could not read the backup"); });
  }
  var forceBackupNext = false;
  /* leaving the app (switching apps, locking the phone) saves and takes a backup right away */
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && activeDayId && state) { forceBackupNext = true; saveNow(); }
  });
  /* v70: the job and day the loaded state belongs to. Opening another job (openJob) changes
     activeJobId but leaves the previous day loaded, so a save must follow the loaded day, not the open job. */
  function loadedDayOwner() {
    if (state && state.jobId && state.dayId && findJob(state.jobId) && findDayMeta(state.jobId, state.dayId)) {
      return { jobId: state.jobId, dayId: state.dayId };
    }
    return { jobId: activeJobId, dayId: activeDayId };
  }
  function saveNow() {
    if (activeJobId && activeDayId && state) {
      var own = loadedDayOwner();
      /* the header form shows the loaded day only while that day is the open one */
      if ($("projectTitle") && own.jobId === activeJobId && own.dayId === activeDayId) readHeader();
      state.jobId = own.jobId;
      state.dayId = own.dayId;
      syncActiveMeta(own.jobId, own.dayId);
      var jid = own.jobId, did = own.dayId;
      var entries = journalDiff();
      /* v54: never hand IndexedDB the live state directly. A draft property that cannot be cloned
         (a function, a DOM node) used to make every later save fail with "Could not save on this device". */
      var snap = storableState(state);
      snap.savedSeq = nextSeq();
      function writeAll(st) {
        return Promise.all([
          FNIdb.kvSet(jobDayRecordKey(jid, did), st),
          FNIdb.kvSet(DAY_KEY, st),
          persistJobs(),
          persistDays(jid),
          FNIdb.kvSet(ACTIVE_JOB_KEY, jid),
          FNIdb.kvSet(ACTIVE_DAY_KEY, did)
        ]);
      }
      var whole = writeAll(snap).catch(function (err) {
        if (err && err.name === "DataCloneError") {
          /* last resort: plain-JSON copy drops anything that cannot be stored */
          try { return writeAll(JSON.parse(JSON.stringify(snap))); } catch (e2) { err = e2; }
        }
        throw err;
      }).then(function () { var f = forceBackupNext; forceBackupNext = false; maybeBackupDay(jid, did, snap, f); }, function (err) {
        console.error("day save failed", err);
        /* the entries are saved one by one, so this is not loud unless an entry itself failed */
        toast(storeErrorMessage(err, "Day summary not saved \u2014 your entries are saved individually"));
      });
      return Promise.all([entries, whole]);
    }
    return Promise.resolve();
  }
  function jobsDayKey(jobId) { return "job-days-v1:" + jobId; }
  function jobDayRecordKey(jobId, dayId) { return "job-day-v1:" + jobId + ":" + dayId; }
  function isoNow() { return new Date().toISOString(); }
  function jobTitle(job) {
    if (!job) return "Untitled job";
    var parts = [];
    if (job.jobNo) parts.push(job.jobNo);
    if (job.name) parts.push(job.name);
    return parts.join(" · ") || "Untitled job";
  }
  function formatWhen(iso) {
    if (!iso) return "";
    var s = String(iso);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var d = new Date(s);
    if (isNaN(d.getTime())) return s.slice(0, 10);
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }
  function persistJobs() {
    return FNIdb.kvSet(JOBS_KEY, { jobs: jobsList }).catch(function () {});
  }
  function persistDays(jobId) {
    return FNIdb.kvSet(jobsDayKey(jobId), { days: daysByJob[jobId] || [] }).catch(function () {});
  }
  function findJob(id) {
    return jobsList.filter(function (j) { return j.id === id; })[0];
  }
  function findDayMeta(jobId, dayId) {
    return (daysByJob[jobId] || []).filter(function (d) { return d.id === dayId; })[0];
  }
  var SURVEY_TYPES = [
    { id: "job-walk", label: "Job Walk" },
    { id: "boundary", label: "Boundary Survey" },
    { id: "control", label: "Control" },
    { id: "construction-staking", label: "Construction Staking" },
    { id: "topo", label: "Topo" },
    { id: "utility", label: "Utility Survey" },
    { id: "leveling", label: "Leveling" },
    { id: "scanning", label: "Scanning" },
    { id: "other", label: "Other" }
  ];
  function surveyTypeOptionsHtml(selected) {
    var html = '<option value="">Optional</option>';
    SURVEY_TYPES.forEach(function (t) {
      html += '<option value="' + t.id + '"' + (t.id === selected ? " selected" : "") + ">" + t.label + "</option>";
    });
    return html;
  }
  function surveyTypeText(src) {
    src = src || {};
    var id = String(src.surveyType || "").trim();
    if (!id) return "";
    if (id === "other") return String(src.surveyTypeOther || "").trim();
    var i;
    for (i = 0; i < SURVEY_TYPES.length; i++) if (SURVEY_TYPES[i].id === id) return SURVEY_TYPES[i].label;
    return "";
  }
  function surveyTypeFromJobAndHeader(st) {
    var h = ((st || state || {}).header) || {};
    var job = findJob((st || state || {}).jobId || activeJobId);
    if (String(h.surveyType || "").trim()) return surveyTypeText(h);
    return job ? surveyTypeText(job) : "";
  }
  function applyJobFieldsToHeader(h, job) {
    if (!h || !job) return;
    if (!String(h.jobNo || "").trim()) h.jobNo = job.jobNo || "";
    if (!String(h.jobName || "").trim()) h.jobName = job.name || "";
    if (!String(h.projectTitle || "").trim()) h.projectTitle = job.name || "";
    if (!String(h.surveyType || "").trim()) {
      h.surveyType = job.surveyType || "";
      if (!String(h.surveyTypeOther || "").trim()) h.surveyTypeOther = job.surveyTypeOther || "";
    }
  }
  function syncSurveyTypeOtherUi(selId, wrapId) {
    var sel = $(selId || "surveyType"), wrap = $(wrapId || "surveyTypeOtherWrap");
    if (wrap) wrap.classList.toggle("hidden", !sel || sel.value !== "other");
  }
  function readSurveyTypeFields(typeId, otherId) {
    var sel = $(typeId), other = $(otherId);
    return {
      surveyType: sel ? String(sel.value || "").trim() : "",
      surveyTypeOther: other && sel && sel.value === "other" ? String(other.value || "").trim() : ""
    };
  }
  function normalizeDay(saved) {
    var base = emptyState();
    if (saved && typeof saved === "object") {
      Object.keys(base).forEach(function (k) { if (saved[k] !== undefined) base[k] = saved[k]; });
      if (!base.header) base.header = emptyHeader();
      var eh = emptyHeader();
      Object.keys(eh).forEach(function (k) { if (base.header[k] === undefined) base.header[k] = eh[k]; });
      if (!base.header.date) base.header.date = todayISO();
      if (!base.level || !Array.isArray(base.level.rows)) base.level = emptyLevel();
      if (!base.dailyReport) base.dailyReport = emptyDailyReport();
      if (!base.manholes || !Array.isArray(base.manholes.holes)) base.manholes = emptyManholeSheet();
      if (!Array.isArray(base.events)) base.events = [];
      if (!Array.isArray(base.controlList)) base.controlList = [];
      if (base.currentPoint == null) base.currentPoint = "";
      if (!Array.isArray(base.opusReports)) base.opusReports = [];
    }
    return base;
  }
  function dayHasContent(saved) {
    if (!saved || typeof saved !== "object") return false;
    var h = saved.header || {};
    var keys = ["projectTitle","jobNo","jobName","partyChief","chainman","crew","weather","remarks"];
    if (keys.some(function (k) { return String(h[k] || "").trim(); })) return true;
    if ((saved.events || []).length) return true;
    if ((saved.controlList || []).length) return true;
    if ((saved.importedPoints || []).length) return true;
    if ((saved.references || []).length) return true;
    if ((saved.opusReports || []).length) return true;
    if (saved.level && levelHasData(saved.level)) return true;
    if (saved.dailyReport && (saved.dailyReport.work || saved.dailyReport.notes)) return true;
    if (saved.manholes && (saved.manholes.holes || []).length) return true;
    return false;
  }
  function sortJobs() {
    jobsList.sort(function (a, b) {
      return String(b.lastOpenedAt || b.updatedAt || "").localeCompare(String(a.lastOpenedAt || a.updatedAt || ""));
    });
  }
  function sortDays(jobId) {
    (daysByJob[jobId] || []).sort(function (a, b) {
      return String(b.date || b.updatedAt || "").localeCompare(String(a.date || a.updatedAt || ""));
    });
  }
  function touchJob(job) {
    if (!job) return;
    job.updatedAt = isoNow();
    job.lastOpenedAt = job.lastOpenedAt || job.updatedAt;
  }
  function applyDayToUi() {
    writeHeader();
    renderTimeline();
    renderMoreLog();
    updateImportSummary();
    updateCrsStatus();
    updatePointRangeDisplay();
    fillControlDatalist();
    writeCurrentPoint();
    renderCollectionBar();
    updateMenuLine();
  }
  function loadDayIndexes() {
    return jobsList.reduce(function (p, job) {
      return p.then(function () {
        return FNIdb.kvGet(jobsDayKey(job.id)).then(function (idx) {
          daysByJob[job.id] = (idx && idx.days) || [];
        });
      });
    }, Promise.resolve());
  }
  function migrateLegacyDay(saved) {
    var st = normalizeDay(saved);
    var job = {
      id: uid(),
      jobNo: String(st.header.jobNo || "").trim(),
      name: String(st.header.projectTitle || st.header.jobName || "").trim(),
      createdAt: isoNow(),
      updatedAt: isoNow(),
      lastOpenedAt: isoNow()
    };
    var day = {
      id: uid(),
      date: st.header.date || todayISO(),
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      packagedAt: "",
      eventCount: (st.events || []).length
    };
    st.jobId = job.id;
    st.dayId = day.id;
    jobsList = [job];
    daysByJob[job.id] = [day];
    state = emptyState();
    return Promise.all([
      persistJobs(),
      persistDays(job.id),
      FNIdb.kvSet(jobDayRecordKey(job.id, day.id), storableState(st))
    ]);
  }
  function loadStartup() {
    return loadDefaultEquipment().then(loadTemplates).then(function () {
      return FNIdb.kvGet(JOBS_KEY).then(function (idx) {
        jobsList = (idx && Array.isArray(idx.jobs)) ? idx.jobs : [];
        if (jobsList.length) {
          sortJobs();
          return loadDayIndexes().then(function () { state = emptyState(); });
        }
        return FNIdb.kvGet(DAY_KEY).then(function (saved) {
          if (dayHasContent(saved)) return migrateLegacyDay(saved);
          state = emptyState();
        });
      });
    });
  }
  function syncActiveMeta(jid, did) {
    jid = jid || activeJobId;
    did = did || activeDayId;
    if (!jid || !did || !state) return;
    var job = findJob(jid);
    var meta = findDayMeta(jid, did);
    if (job) {
      var no = String((state.header && state.header.jobNo) || "").trim();
      var name = String((state.header && (state.header.projectTitle || state.header.jobName)) || "").trim();
      job.jobNo = no;
      job.name = name;
      job.surveyType = String((state.header && state.header.surveyType) || "").trim();
      job.surveyTypeOther = String((state.header && state.header.surveyTypeOther) || "").trim();
      touchJob(job);
    }
    if (meta) {
      meta.date = (state.header && state.header.date) || meta.date || todayISO();
      meta.updatedAt = isoNow();
      meta.eventCount = (state.events || []).length;
    }
  }
  function createJob(jobNo, name, extra) {
    extra = extra || {};
    var job = {
      id: uid(),
      jobNo: String(jobNo || "").trim(),
      name: String(name || "").trim(),
      surveyType: String(extra.surveyType || "").trim(),
      surveyTypeOther: String(extra.surveyTypeOther || "").trim(),
      client: String(extra.client || "").trim(),
      location: String(extra.location || "").trim(),
      createdAt: isoNow(),
      updatedAt: isoNow(),
      lastOpenedAt: isoNow()
    };
    jobsList.unshift(job);
    daysByJob[job.id] = [];
    persistJobs();
    persistDays(job.id);
    return job;
  }
  function createDayFor(job, date) {
    var day = {
      id: uid(),
      date: date || todayISO(),
      createdAt: isoNow(),
      updatedAt: isoNow(),
      packagedAt: "",
      eventCount: 0
    };
    daysByJob[job.id] = daysByJob[job.id] || [];
    daysByJob[job.id].unshift(day);
    var st = emptyState();
    st.header.date = day.date;
    st.header.jobNo = job.jobNo || "";
    st.header.jobName = job.name || "";
    st.header.projectTitle = job.name || "";
    st.header.surveyType = job.surveyType || "";
    st.header.surveyTypeOther = job.surveyTypeOther || "";
    applyEquipmentToHeader(st.header, defaultEquipment);
    st.jobId = job.id;
    st.dayId = day.id;
    persistDays(job.id);
    FNIdb.kvSet(jobDayRecordKey(job.id, day.id), storableState(st)).catch(function () {});
    return { meta: day, state: st };
  }
  function dayByDate(jobId, date) {
    return (daysByJob[jobId] || []).filter(function (d) { return d.date === date; })[0];
  }
  function openJob(jobId) {
    var job = findJob(jobId);
    if (!job) { toast("That job is not on this device"); return; }
    job.lastOpenedAt = isoNow();
    persistJobs();
    activeJobId = job.id;
    sortDays(job.id);
    showView("job");
  }
  function openDay(jobId, dayId, opts) {
    opts = opts || {};
    var prev = (activeJobId && activeDayId && (activeJobId !== jobId || activeDayId !== dayId))
      ? saveNow() : Promise.resolve();
    return prev.then(function () {
      return loadDayRecord(jobId, dayId);
    }).then(function (saved) {
      if (!saved) { toast("That day is not on this device"); return; }
      var job = findJob(jobId);
      if (job) { job.lastOpenedAt = isoNow(); persistJobs(); }
      state = normalizeDay(saved);
      state.jobId = jobId;
      state.dayId = dayId;
      activeJobId = jobId;
      activeDayId = dayId;
      applyJobFieldsToHeader(state.header, job);
      applyDayToUi();
      if (!opts.stay) {
        fieldFrom = "";
        showView(opts.view || "collect");
      }
      setTimeout(maybeRecoverOrphanPhotos, 1500);
      journalSoon(); /* older days are moved to per-entry records the first time they open */
      return FNIdb.kvSet(ACTIVE_JOB_KEY, jobId).then(function () { return FNIdb.kvSet(ACTIVE_DAY_KEY, dayId); });
    }).catch(function () { toast("Could not open that day"); });
  }
  /* v54: photo files that are in the phone's storage but not listed in any day (what an earlier
     failed save leaves behind). Offered once per session; nothing is added without a yes. */
  var orphanChecked = false;
  function maybeRecoverOrphanPhotos() {
    if (orphanChecked || !activeJobId || !activeDayId) return;
    orphanChecked = true;
    Promise.all([FNIdb.kvByPrefix("job-day-v1:"), FNIdb.fileKeys(), FNIdb.kvGet("orphan-dismissed-v1"), FNIdb.kvByPrefix(EV_PREFIX)]).then(function (r) {
      var referenced = {};
      (r[3] || []).forEach(function (j) { if (j && j.ev && j.ev.fileId) referenced[j.ev.fileId] = true; });
      (r[0] || []).forEach(function (day) {
        ((day && day.events) || []).forEach(function (e) { if (e && e.fileId) referenced[e.fileId] = true; });
      });
      referenced[""] = true;
      var dismissed = (r[2] && r[2].ids) || {};
      var orphans = (r[1] || []).filter(function (k) {
        return String(k).indexOf("photo-") === 0 && !referenced[k] && !dismissed[k];
      });
      if (!orphans.length) return;
      return Promise.all(orphans.map(function (k) { return FNIdb.fileGet(k); })).then(function (recs) {
        recs = recs.filter(function (x) { return x && x.kind === "photo" && x.blob && x.name; });
        if (!recs.length) return;
        var names = recs.map(function (x) { return x.name; });
        var msg = recs.length + " photo file" + (recs.length === 1 ? " is" : "s are") + " saved on this phone but not listed in any day (" + names.slice(0, 6).join(", ") + (names.length > 6 ? ", \u2026" : "") + "). This can happen if a save failed. Add " + (recs.length === 1 ? "it" : "them") + " to today\u2019s notes?";
        if (confirm(msg)) {
          recs.forEach(function (x) {
            var base = String(x.name).replace(/\.jpe?g$/i, "").replace(/_\d+$/, "");
            var m = /^(.*\d)[a-d]$/i.exec(base);
            if (m) base = m[1];
            state.events.push({ id: uid(), type: "photo", time: "", ts: new Date().toISOString(), pointNo: base, notes: "", fields: { recovered: true }, filename: x.name, fileId: x.id });
          });
          renderTimeline();
          saveNow();
          toast("Added " + recs.length + " photo" + (recs.length === 1 ? "" : "s") + " to today");
        } else {
          var ids = {};
          Object.keys(dismissed).forEach(function (k) { ids[k] = true; });
          recs.forEach(function (x) { ids[x.id] = true; });
          FNIdb.kvSet("orphan-dismissed-v1", { ids: ids }).catch(function () {});
        }
      });
    }).catch(function (err) { console.warn("orphan check", err); });
  }
  function markDayPackaged() {
    if (!activeJobId || !activeDayId) return;
    var meta = findDayMeta(activeJobId, activeDayId);
    if (!meta) return;
    meta.packagedAt = isoNow();
    meta.updatedAt = isoNow();
    persistDays(activeJobId);
    saveNow();
  }
  function renderProjectIO() {
    var job = findJob(activeJobId);
    var sel = $("ioDay");
    if (!sel) return;
    var days = (daysByJob[activeJobId] || []).slice();
    sortDays(activeJobId);
    if (!days.length) {
      sel.innerHTML = "";
      if ($("ioDayHint")) $("ioDayHint").textContent = "Start a day in this job before importing.";
      if ($("ioImportSummary")) $("ioImportSummary").textContent = "";
      return;
    }
    var chosen = activeDayId && days.filter(function (d) { return d.id === activeDayId; })[0]
      ? activeDayId
      : ((dayByDate(activeJobId, todayISO()) || days[0]).id);
    sel.innerHTML = days.map(function (d) {
      var lab = d.date || "Day";
      if (d.date === todayISO()) lab += " (today)";
      return '<option value="' + esc(d.id) + '"' + (d.id === chosen ? " selected" : "") + ">" + esc(lab) + "</option>";
    }).join("");
    function refreshHint() {
      var meta = findDayMeta(activeJobId, activeDayId);
      var nCtrl = (state.controlList || []).length;
      var nPts = (state.importedPoints || []).length;
      var bits = [];
      if (meta) bits.push(meta.date || "Day");
      bits.push(nCtrl ? (nCtrl === 1 ? "1 control point" : nCtrl + " control points") : "No control imported");
      bits.push(nPts ? (nPts === 1 ? "1 imported point" : nPts + " imported points") : "No points file imported");
      if ($("ioDayHint")) $("ioDayHint").textContent = "Showing " + bits[0] + " in this job only.";
      if ($("ioImportSummary")) $("ioImportSummary").textContent = bits.slice(1).join(" · ");
    }
    function ensureDay(thenFn) {
      if (sel.value && sel.value !== activeDayId) {
        return openDay(activeJobId, sel.value, { stay: true }).then(function () { refreshHint(); if (thenFn) thenFn(); });
      }
      refreshHint();
      if (thenFn) thenFn();
      return Promise.resolve();
    }
    sel.onchange = function () { ensureDay(); };
    if (chosen !== activeDayId) openDay(activeJobId, chosen, { stay: true }).then(refreshHint);
    else refreshHint();
  }
  function ioEnsureThen(fn) {
    var sel = $("ioDay");
    if (!sel || !sel.value) { toast("Start a day in this job first"); return; }
    if (sel.value !== activeDayId) {
      openDay(activeJobId, sel.value, { stay: true }).then(fn);
    } else fn();
  }

    function mostRecentDayMeta(jobId, exceptDate) {
    var days = (daysByJob[jobId] || []).slice();
    days.sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    var i;
    for (i = 0; i < days.length; i++) {
      if (exceptDate && days[i].date === exceptDate) continue;
      return days[i];
    }
    return days[0] || null;
  }
  function lastCrewForJob(jobId) {
    var meta = mostRecentDayMeta(jobId);
    if (!meta) return Promise.resolve({ partyChief: "", chainman: "", crew: "" });
    return FNIdb.kvGet(jobDayRecordKey(jobId, meta.id)).then(function (saved) {
      var h = (saved && saved.header) || {};
      return { partyChief: h.partyChief || "", chainman: h.chainman || "", crew: h.crew || "" };
    }).catch(function () { return { partyChief: "", chainman: "", crew: "" }; });
  }
  function startOrContinueToday(job) {
    job = job || findJob(activeJobId);
    if (!job) return;
    var today = todayISO();
    var existing = dayByDate(job.id, today);
    if (existing) {
      openDay(job.id, existing.id);
      return;
    }
    if (templates.length) { openUseTemplatePrompt(job); return; }
    openStartDayCrew(job, null);
  }
  function openStartDayCrew(job, tpl) {
    openOverlay("Start today’s field book", "Crew first");
    var tplLine = tpl ? '<p class="hint"><strong>Template: ' + esc(tpl.name || "Untitled template") + '</strong> — fills ' + esc(tplSummary(tpl)) + '. Everything stays editable on the day.</p>' : "";
    $("ovBody").innerHTML = tplLine + '<p class="hint">Crew can change from day to day. Yesterday’s crew is filled in when there is one, and you can edit it. Equipment comes from your defaults; weather can be added on the day.</p><div class="grid g2">' +
      '<label class="fld"><span>Party chief</span><input id="startChief" type="text" autocomplete="off" placeholder="Party chief"></label>' +
      '<label class="fld"><span>Chainman</span><input id="startChain" type="text" autocomplete="off" placeholder="Chainman"></label>' +
      '<label class="fld span-row"><span>Other crew</span><input id="startCrew" type="text" autocomplete="off" placeholder="Other crew"></label>' +
      "</div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="startDayGo">Start day</button>';
    lastCrewForJob(job.id).then(function (crew) {
      var tf = (tpl && tpl.fields) || {};
      if ($("startChief")) $("startChief").value = tf.partyChief || crew.partyChief || "";
      if ($("startChain")) $("startChain").value = tf.chainman || crew.chainman || "";
      if ($("startCrew")) $("startCrew").value = tf.crew || crew.crew || "";
    });
    $("startDayGo").onclick = function () {
      if (activeJobId && activeDayId) saveNow();
      var made = createDayFor(job, todayISO());
      if (tpl) applyTemplateToHeader(made.state.header, tpl);
      made.state.header.partyChief = String(($("startChief") && $("startChief").value) || "").trim();
      made.state.header.chainman = String(($("startChain") && $("startChain").value) || "").trim();
      made.state.header.crew = String(($("startCrew") && $("startCrew").value) || "").trim();
      FNIdb.kvSet(jobDayRecordKey(job.id, made.meta.id), made.state).catch(function () {});
      closeOverlay();
      (tpl ? applyTemplateProfile(tpl) : Promise.resolve()).then(function () { openDay(job.id, made.meta.id); });
    };
  }
  /* ---------- Job templates (v48) ---------- */
  var TPL_GROUPS = [
    { id: "crew", label: "Crew", defaultSave: true, fields: [
      ["partyChief", "Party chief"], ["chainman", "Chainman"], ["crew", "Other crew"]
    ] },
    { id: "equip", label: "Equipment", defaultSave: true, fields: [
      ["instMake", "Instrument"], ["instSN", "Instrument serial"],
      ["dcMake", "Data collector"], ["dcSN", "Data collector serial"],
      ["target", "Target / prism"], ["prismConst", "Prism constant"],
      ["equipNotes", "Equipment notes (rods, receivers, anything else)"]
    ] },
    { id: "network", label: "Network RTK setup", defaultSave: true, fields: [
      ["netProvider", "Network / provider"], ["netEpoch", "Epoch"],
      ["netCoordSys", "Coordinate system"]
    ] },
    { id: "weather", label: "Weather and conditions", defaultSave: false, fields: [
      ["weather", "Weather"], ["weatherSky", "Sky / extra condition notes"],
      ["tempAm", "Temp AM (°F)"], ["tempPm", "Temp PM (°F)"],
      ["wind", "Wind"], ["pressure", "Pressure (inHg)"], ["conditionsNotes", "Condition notes"]
    ] },
    { id: "crs", label: "Coordinate system", defaultSave: true, crs: true, fields: [
      ["crsZone", "Projection / zone"], ["crsUnits", "Grid units"], ["crsDatum", "Datum"],
      ["crsEpoch", "Epoch (still has to be confirmed on the day)"],
      ["crsVertical", "Vertical datum"], ["crsGeoid", "Geoid model"],
      ["crsScaleOne", "Scale factor 1 (grid = ground)"], ["crsScaleFactor", "Combined scale factor"]
    ] },
    { id: "points", label: "Assigned points, times, page", defaultSave: false, fields: [
      ["pointStart", "Assigned points — start"], ["pointEnd", "Assigned points — end"],
      ["startTime", "Start time"], ["endTime", "End time"], ["page", "Page"]
    ] },
    { id: "notes", label: "Notes", defaultSave: false, fields: [
      ["remarks", "Remarks / issues"]
    ] },
    { id: "profile", label: "Company profile / codebook", defaultSave: true, profile: true, fields: [
      ["profileId", "Company profile"]
    ] }
  ];
  var TPL_TIME = { startTime: 1, endTime: 1 };
  var TPL_NUM = { tempAm: 1, tempPm: 1, pressure: 1 };
  function loadTemplates() {
    return FNIdb.kvGet(TEMPLATES_KEY).then(function (saved) {
      templates = (saved && Array.isArray(saved.templates)) ? saved.templates : [];
    }).catch(function () { templates = []; });
  }
  function persistTemplates() {
    return FNIdb.kvSet(TEMPLATES_KEY, { templates: templates }).catch(function () { toast("Could not save templates on this device"); });
  }
  function findTemplate(id) {
    return templates.filter(function (x) { return x.id === id; })[0] || null;
  }
  function tplGroupFilled(tpl, grp) {
    var f = (tpl && tpl.fields) || {};
    return grp.fields.filter(function (fd) {
      var v = f[fd[0]];
      return v === true || (v != null && v !== false && String(v).trim() !== "");
    }).length;
  }
  function tplSummary(tpl) {
    var bits = [];
    TPL_GROUPS.forEach(function (g) {
      var n = tplGroupFilled(tpl, g);
      if (n) bits.push(g.label + (n > 1 ? " (" + n + ")" : ""));
    });
    return bits.length ? bits.join(" · ") : "Name only — nothing pre-filled";
  }
  function sortTemplates() {
    templates.sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || ""), "en", { sensitivity: "base" }); });
  }
  function renderTemplates() {
    var root = $("tplList");
    if (!root) return;
    if (!templates.length) {
      root.innerHTML = '<p class="jobs-empty">No templates yet. Tap New template, or open a day’s info and choose Save today as template.</p>';
      return;
    }
    sortTemplates();
    root.innerHTML = templates.map(function (tpl) {
      return '<div class="job-row tpl-row" data-tpl-row="' + esc(tpl.id) + '"><strong>' + esc(tpl.name || "Untitled template") +
        '</strong><span class="sub">' + esc(tplSummary(tpl)) + "</span>" +
        '<div class="job-actions">' +
        '<button type="button" class="btn btn-sm" data-tpl-edit="' + esc(tpl.id) + '">Edit</button>' +
        '<button type="button" class="btn btn-sm" data-tpl-dup="' + esc(tpl.id) + '">Duplicate</button>' +
        '<button type="button" class="btn btn-sm" data-tpl-del="' + esc(tpl.id) + '">Delete</button>' +
        "</div></div>";
    }).join("");
    root.querySelectorAll("[data-tpl-edit]").forEach(function (b) {
      b.addEventListener("click", function () { openTemplateEditor(findTemplate(b.getAttribute("data-tpl-edit"))); });
    });
    root.querySelectorAll("[data-tpl-dup]").forEach(function (b) {
      b.addEventListener("click", function () { duplicateTemplate(b.getAttribute("data-tpl-dup")); });
    });
    root.querySelectorAll("[data-tpl-del]").forEach(function (b) {
      b.addEventListener("click", function () { deleteTemplate(b.getAttribute("data-tpl-del")); });
    });
  }
  function duplicateTemplate(id) {
    var src = findTemplate(id);
    if (!src) return;
    var copy = {
      id: uid(), name: (src.name || "Template") + " copy",
      createdAt: isoNow(), updatedAt: isoNow(),
      fields: JSON.parse(JSON.stringify(src.fields || {}))
    };
    templates.push(copy);
    persistTemplates();
    renderTemplates();
    toast("Duplicated as “" + copy.name + "”");
  }
  function deleteTemplate(id) {
    var tpl = findTemplate(id);
    if (!tpl) return;
    if (!confirm("Delete the template “" + (tpl.name || "Untitled template") + "”? Days already started from it are not changed.")) return;
    templates = templates.filter(function (x) { return x.id !== id; });
    persistTemplates();
    renderTemplates();
    toast("Template deleted");
  }
  function tplZoneOptionsHtml(selected) {
    var html = '<option value="">Leave blank</option>';
    var groups = {}, order = [];
    var resolved = (FNCrs.resolveZoneId && selected) ? FNCrs.resolveZoneId(selected) : selected;
    (FNCrs.zoneOptions() || []).forEach(function (z) {
      var g = z.group || "Other";
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push('<option value="' + esc(z.id) + '"' + ((z.id === selected || z.id === resolved) ? " selected" : "") + ">" + esc(z.label) + "</option>");
    });
    order.forEach(function (g) {
      html += '<optgroup label="' + esc(g === "UTM" ? "UTM" : (g === "Geographic" ? "Geographic" : "State plane — " + g)) + '">' + groups[g].join("") + "</optgroup>";
    });
    return html;
  }
  function tplFieldHtml(key, label, val) {
    var id = "tpl_" + key;
    if (key === "remarks") return '<label class="fld span-row"><span>' + esc(label) + '</span><textarea id="' + id + '" placeholder="Leave blank">' + esc(val || "") + "</textarea></label>";
    if (key === "crsZone") return '<label class="fld span-row"><span>' + esc(label) + '</span><select id="' + id + '">' + tplZoneOptionsHtml(val || "") + "</select></label>";
    if (key === "netCoordSys") {
      var nm = netCrsMatch(val || "");
      return '<label class="fld span-row"><span>' + esc(label) + '</span><select id="' + id + '"><option value=""' + (nm.sel ? "" : " selected") + '>Leave blank</option>' +
        NET_CRS_OPTIONS.map(function (o) { return '<option value="' + esc(o) + '"' + (o === nm.sel ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + '</select></label>' +
        '<label class="fld span-row" id="tplNetOtherWrap"' + (nm.sel === "Other" ? "" : ' style="display:none"') + '><span>Other coordinate system</span><input id="tpl_netCoordSysOther" type="text" autocomplete="off" placeholder="Type the coordinate system" value="' + esc(nm.other === "Other" ? "" : nm.other) + '"></label>';
    }
    if (key === "crsUnits") {
      return '<label class="fld"><span>' + esc(label) + '</span><select id="' + id + '">' +
        [["", "Leave blank"], ["us-ft", "US survey feet"], ["intl-ft", "International feet"], ["m", "Metres"]].map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === (val || "") ? " selected" : "") + ">" + o[1] + "</option>";
        }).join("") + "</select></label>";
    }
    if (key === "crsScaleOne") return '<label class="fld span-row" style="flex-direction:row;align-items:center;gap:8px"><input id="' + id + '" type="checkbox"' + (val ? " checked" : "") + '><span style="text-transform:none;letter-spacing:0;font-size:13px;font-weight:600;color:var(--ink)">' + esc(label) + "</span></label>";
    if (key === "profileId") {
      return '<label class="fld span-row"><span>' + esc(label) + '</span><select id="' + id + '"><option value="">Do not change</option>' +
        bundled.map(function (b) {
          return '<option value="' + esc(b.id) + '"' + (b.id === val ? " selected" : "") + ">" + esc(b.label || b.id) + "</option>";
        }).join("") + "</select></label>";
    }
    var type = TPL_TIME[key] ? "time" : "text";
    var mode = TPL_NUM[key] ? ' inputmode="decimal"' : "";
    return '<label class="fld"><span>' + esc(label) + '</span><input id="' + id + '" type="' + type + '"' + mode + ' autocomplete="off" placeholder="Leave blank" value="' + esc(val || "") + '"></label>';
  }
  function readTemplateFields() {
    var out = {};
    TPL_GROUPS.forEach(function (g) {
      g.fields.forEach(function (fd) {
        var el = $("tpl_" + fd[0]);
        if (!el) return;
        if (el.type === "checkbox") { if (el.checked) out[fd[0]] = true; return; }
        var v = String(el.value || "").trim();
        if (fd[0] === "netCoordSys" && v === "Other") v = String(($("tpl_netCoordSysOther") && $("tpl_netCoordSysOther").value) || "").trim() || "Other";
        if (v) out[fd[0]] = v;
      });
    });
    return out;
  }
  function openTemplateEditor(tpl) {
    var isNew = !tpl;
    var f = (tpl && tpl.fields) || {};
    openOverlay(isNew ? "New template" : "Edit template", "All fields optional");
    var html = '<p class="hint">Fill in as much or as little as you want. Anything left blank stays blank when the template is used, and everything can still be edited on the day.</p>' +
      '<label class="fld span-row"><span>Template name</span><input id="tplName" type="text" autocomplete="off" placeholder="Required" value="' + esc((tpl && tpl.name) || "") + '"></label>';
    TPL_GROUPS.forEach(function (g) {
      var n = tpl ? tplGroupFilled(tpl, g) : 0;
      html += '<details class="tpl-sec"' + (n ? " open" : "") + "><summary>" + esc(g.label) + (n ? " (" + n + ")" : "") + '</summary><div class="grid g2">' +
        g.fields.map(function (fd) { return tplFieldHtml(fd[0], fd[1], f[fd[0]]); }).join("") + "</div></details>";
    });
    $("ovBody").innerHTML = html;
    if ($("tpl_netCoordSys")) $("tpl_netCoordSys").onchange = function () { $("tplNetOtherWrap").style.display = this.value === "Other" ? "" : "none"; };
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="tplSave">' + (isNew ? "Save template" : "Save changes") + "</button>";
    $("tplSave").onclick = function () {
      var name = String(($("tplName") && $("tplName").value) || "").trim();
      if (!name) { toast("Enter a template name"); return; }
      var fields = readTemplateFields();
      if (isNew) {
        tpl = { id: uid(), name: name, createdAt: isoNow(), updatedAt: isoNow(), fields: fields };
        templates.push(tpl);
      } else {
        tpl.name = name;
        tpl.fields = fields;
        tpl.updatedAt = isoNow();
      }
      persistTemplates();
      closeOverlay();
      if (currentView === "templates") renderTemplates();
      toast("Template saved");
    };
  }
  function openSaveDayTemplate() {
    if (!activeDayId) { toast("Open a day first"); return; }
    if ($("projectTitle")) readHeader();
    var h = state.header || {};
    var cand = {};
    TPL_GROUPS.forEach(function (g) {
      g.fields.forEach(function (fd) {
        var k = fd[0], v = h[k];
        if (k === "profileId") { if (profile && profile.id) cand.profileId = profile.id; return; }
        if (k === "crsScaleOne") { if (h.crsScaleOne) cand.crsScaleOne = true; return; }
        if (k === "crsUnits" && !h.crsZone && (v || "us-ft") === "us-ft") return;
        if (v != null && String(v).trim() !== "") cand[k] = String(v).trim();
      });
    });
    openOverlay("Save today as template", "Pick what to keep");
    var html = '<p class="hint">Saves what is on today’s info as a template for future days. Date, job name and number, and anything computed are never saved. Blank fields stay blank.</p>' +
      '<label class="fld span-row"><span>Template name</span><input id="stName" type="text" autocomplete="off" placeholder="Required"></label>';
    TPL_GROUPS.forEach(function (g) {
      var n = tplGroupFilled({ fields: cand }, g);
      html += '<label class="tpl-pick' + (n ? "" : " off") + '"><input type="checkbox" data-stgrp="' + g.id + '"' + (n && g.defaultSave ? " checked" : "") + (n ? "" : " disabled") + "> <span>" + esc(g.label) +
        '</span><span class="sub">' + (n ? n + (n === 1 ? " field filled today" : " fields filled today") : "nothing filled today") + "</span></label>";
    });
    $("ovBody").innerHTML = html;
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="stSave">Save template</button>';
    $("stSave").onclick = function () {
      var name = String(($("stName") && $("stName").value) || "").trim();
      if (!name) { toast("Enter a template name"); return; }
      var fields = {};
      TPL_GROUPS.forEach(function (g) {
        var cb = $("ovBody").querySelector('[data-stgrp="' + g.id + '"]');
        if (!cb || !cb.checked) return;
        g.fields.forEach(function (fd) { if (cand[fd[0]] != null) fields[fd[0]] = cand[fd[0]]; });
      });
      templates.push({ id: uid(), name: name, createdAt: isoNow(), updatedAt: isoNow(), fields: fields });
      persistTemplates();
      closeOverlay();
      toast("Saved template “" + name + "”");
    };
  }
  function applyTemplateToHeader(h, tpl) {
    var f = (tpl && tpl.fields) || {};
    TPL_GROUPS.forEach(function (g) {
      if (g.profile) return;
      g.fields.forEach(function (fd) {
        var k = fd[0], v = f[k];
        if (k === "crsScaleOne") { if (v === true) h.crsScaleOne = true; return; }
        if (v != null && String(v).trim() !== "") h[k] = String(v);
      });
    });
  }
  function applyTemplateProfile(tpl) {
    var id = tpl && tpl.fields && tpl.fields.profileId;
    if (!id || (profile && profile.id === id)) return Promise.resolve();
    return fetchPreset(id).then(setProfile).then(function () { toast("Company profile set from the template"); })
      .catch(function () { toast("That template’s company profile is not available; kept the current one"); });
  }
  function openUseTemplatePrompt(job) {
    openOverlay("Start today’s field book", "Template?");
    $("ovBody").innerHTML = '<p class="hint" style="font-size:16px;color:var(--ink)">Use a template?</p>' +
      '<div class="tpl-yesno"><button type="button" class="btn btn-primary" id="tplYes">Yes</button>' +
      '<button type="button" class="btn" id="tplNo">No — start from scratch</button></div>' +
      '<p class="hint">A template fills only the fields it has. Everything stays editable.</p>';
    $("ovFoot").innerHTML = "";
    $("tplNo").onclick = function () { openStartDayCrew(job, null); };
    $("tplYes").onclick = function () { openTemplatePicker(job); };
  }
  function openTemplatePicker(job) {
    sortTemplates();
    $("ovStep").textContent = "Pick one";
    $("ovBody").innerHTML = '<div class="jobs-list">' + templates.map(function (tpl) {
      return '<button type="button" class="job-row" data-pick-tpl="' + esc(tpl.id) + '"><strong>' + esc(tpl.name || "Untitled template") +
        '</strong><span class="sub">' + esc(tplSummary(tpl)) + "</span></button>";
    }).join("") + '</div><button type="button" class="btn btn-sm" id="tplPickBack" style="margin-top:10px">Back</button>';
    $("ovFoot").innerHTML = "";
    $("ovBody").querySelectorAll("[data-pick-tpl]").forEach(function (b) {
      b.addEventListener("click", function () { openStartDayCrew(job, findTemplate(b.getAttribute("data-pick-tpl"))); });
    });
    $("tplPickBack").onclick = function () { openUseTemplatePrompt(job); };
  }

  /* ---------- Navigation from the Main Sheet (v48) ---------- */
  function parseCoordNum(s) {
    var v = String(s == null ? "" : s).trim().replace(/[,\s]+$/, "");
    if (!v || !/^[+-]?\d+(\.\d+)?$/.test(v)) return null;
    return Number(v);
  }
  function loadJobNavPoints(jobId) {
    var days = (daysByJob[jobId] || []).slice();
    return Promise.all(days.map(function (d) {
      return loadDayRecord(jobId, d.id).catch(function () { return null; });
    })).then(function (recs) {
      var out = [], seen = {};
      recs.forEach(function (st) {
        if (!st) return;
        var h = st.header || {};
        function add(p, source) {
          if (!p) return;
          var nm = p.name || p.pt || p.point || "";
          var key = [source, nm, p.n, p.e, p.lat, p.lon].join("|");
          if (seen[key]) return;
          seen[key] = 1;
          var raw = Object.assign({}, p);
          if (!raw.crsZone && !raw.zone && h.crsZone) raw.crsZone = h.crsZone;
          if (!raw.crsUnits && !raw.units && h.crsUnits) raw.crsUnits = h.crsUnits;
          out.push({
            name: nm, desc: p.desc || p.code || "", n: p.n, e: p.e, lat: p.lat, lon: p.lon,
            crsZone: raw.crsZone || "", crsUnits: raw.crsUnits || "",
            source: p.calculated ? "calculated" : source, raw: raw, index: out.length
          });
        }
        (st.controlList || []).forEach(function (p) { add(p, "control"); });
        (st.importedPoints || []).forEach(function (p) { add(p, "imported"); });
      });
      out.sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || ""), "en", { numeric: true, sensitivity: "base" }); });
      return out;
    });
  }
  function openNavigateHome() {
    navOverride = null;
    navFromHome = true;
    openOverlay("Navigation", "From the Main Sheet");
    var jobOpts = jobsList.map(function (j) { return '<option value="' + esc(j.id) + '">' + esc(jobTitle(j)) + "</option>"; }).join("");
    $("ovBody").innerHTML =
      '<p class="hint">Google Maps directions start from where you are now. Type coordinates, use your location, or pick a point that is already stored in one of your jobs. Nothing is guessed.</p>' +
      '<div class="card flat"><h2>Type coordinates</h2>' +
      '<label class="fld"><span>Entry</span><select id="navMode"><option value="ll">Latitude / longitude</option><option value="ne">North / east (grid)</option></select></label>' +
      '<div class="grid g2" id="navLl">' +
        '<label class="fld"><span>Latitude</span><input id="navLat" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 32.715700"></label>' +
        '<label class="fld"><span>Longitude</span><input id="navLon" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. -117.161100"></label>' +
      "</div>" +
      '<div class="grid g2 hidden" id="navNe">' +
        '<label class="fld"><span>North</span><input id="navN" type="text" inputmode="decimal" autocomplete="off" placeholder="Northing"></label>' +
        '<label class="fld"><span>East</span><input id="navE" type="text" inputmode="decimal" autocomplete="off" placeholder="Easting"></label>' +
        '<label class="fld span-row"><span>Zone</span><select id="navHomeZone">' + zoneOptionsHtml("") + "</select></label>" +
        '<label class="fld span-row"><span>Grid units</span><select id="navHomeUnits">' + unitsOptionsHtml("us-ft") + "</select></label>" +
      "</div>" +
      '<div class="actions"><button type="button" class="btn btn-primary" id="navGo">Get directions</button>' +
      '<button type="button" class="btn" id="navLoc">Use my location</button></div></div>' +
      '<div class="card flat"><h2>Points in a job</h2>' +
      (jobsList.length
        ? '<label class="fld"><span>Job</span><select id="navJob">' + jobOpts + '</select></label><div class="actions"><button type="button" class="btn" id="navJobGo">Browse its points</button></div>'
        : '<p class="hint">No jobs on this phone yet.</p>') +
      "</div>" +
      '<div id="navResult"></div>';
    $("ovFoot").innerHTML = "";
    $("navMode").onchange = function () {
      var ne = $("navMode").value === "ne";
      $("navLl").classList.toggle("hidden", ne);
      $("navNe").classList.toggle("hidden", !ne);
    };
    function showTyped() {
      if ($("navMode").value === "ne") {
        var n = parseCoordNum($("navN").value), e = parseCoordNum($("navE").value);
        var z = $("navHomeZone").value, u = $("navHomeUnits").value;
        if (n === null || e === null) { toast("Enter a north and an east"); return; }
        if (!z) { toast("Choose the zone — it is never guessed"); return; }
        var rawNe = { n: n, e: e, crsZone: z, crsUnits: u };
        fillNavigateResult({ name: "Typed coordinates", raw: rawNe, n: n, e: e }, resolvePointLonLat(rawNe, { zone: z, units: u }));
        return;
      }
      var latS = String($("navLat").value || "").trim(), lonS = String($("navLon").value || "").trim();
      if (latS && !lonS && /[,\s]/.test(latS)) {
        var pr = latS.split(/[,\s]+/).filter(Boolean);
        if (pr.length === 2) { latS = pr[0]; lonS = pr[1]; $("navLat").value = latS; $("navLon").value = lonS; }
      }
      var lat = parseCoordNum(latS), lon = parseCoordNum(lonS);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { toast("Enter a valid latitude and longitude"); return; }
      fillNavigateResult({ name: "Typed coordinates", raw: { lat: lat, lon: lon } }, { lat: lat, lon: lon, source: "geographic" });
    }
    $("navGo").onclick = showTyped;
    $("navLoc").onclick = function () {
      if (!navigator.geolocation) { toast("Location is not available here. Type coordinates instead."); return; }
      toast("Getting your location…");
      navigator.geolocation.getCurrentPosition(function (pos) {
        $("navMode").value = "ll";
        $("navMode").onchange();
        $("navLat").value = Number(pos.coords.latitude).toFixed(8);
        $("navLon").value = Number(pos.coords.longitude).toFixed(8);
        showTyped();
      }, function () { toast("Could not get your location. Type coordinates instead."); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
    };
    if ($("navJobGo")) $("navJobGo").onclick = function () {
      var id = $("navJob").value;
      loadJobNavPoints(id).then(function (pts) {
        navOverride = pts;
        navFromHome = true;
        renderNavigateList("");
      });
    };
  }


  /* ---------- v50: Network RTK setup, Setup picker, Note/Sketch, Day menu ---------- */
  var NET_FIELDS = [
    ["provider", "netProvider", "Network / provider", "e.g. the network you log in to"],
    ["epoch", "netEpoch", "Epoch", ""],
    ["coordSys", "netCoordSys", "Coordinate system", ""]
  ];
  /* v56: Network RTK "Coordinate system" dropdown (short list). Stored as the label text in fields.coordSys. */
  var NET_CRS_DEFAULT = "CCS83 Zone 6";
  var NET_CRS_OPTIONS = ["CCS83 Zone 6", "CCS83 Zone 1", "CCS83 Zone 2", "CCS83 Zone 3", "CCS83 Zone 4", "CCS83 Zone 5", "UTM Zone 11N", "Local/Site calibration", "Other"];
  function netCrsMatch(v) {
    v = nv(v);
    if (!v) return { sel: "", other: "" };
    var hit = NET_CRS_OPTIONS.filter(function (o) { return o !== "Other" && o.toLowerCase() === v.toLowerCase(); })[0];
    if (hit) return { sel: hit, other: "" };
    // Only plain zone labels map to a list choice (e.g. "CCS83 Zone 5", "CA Zone 5", "SPC_0405"); anything with extra words stays as "Other" text.
    var m = v.match(/^(?:CCS83|CCS|NAD\s?83|SPCS|CA|CALIFORNIA|SPC_040|CA_ZONE_)[\s_]*(?:ZONE[\s_]*)?0?([1-6])$/i) ||
      v.match(/^ZONE\s*([1-6])$/i);
    if (m) return { sel: "CCS83 Zone " + m[1], other: "" };
    if (/^(?:UTM[_ ]?)?(?:ZONE[_ ]?)?11[_ ]?N(?:\s*\(NAD83\/WGS84 ellipsoid\))?$/i.test(v) && /utm/i.test(v)) return { sel: "UTM Zone 11N", other: "" };
    if (/^(local|site)\b/i.test(v) && /calibrat/i.test(v)) return { sel: "Local/Site calibration", other: "" };
    return { sel: "Other", other: v };
  }
  function netCrsSelectHtml(id, sel, allowBlank) {
    var html = '<label class="fld span-row"><span>Coordinate system</span><select id="' + id + '">';
    if (allowBlank) html += '<option value=""' + (sel ? "" : " selected") + ">Leave blank</option>";
    NET_CRS_OPTIONS.forEach(function (o) { html += '<option value="' + esc(o) + '"' + (o === sel ? " selected" : "") + ">" + esc(o) + "</option>"; });
    return html + "</select></label>";
  }
  var NET_BOOK = { provider: "Network", mount: "Mountpoint", datum: "Datum", epoch: "Epoch", geoid: "Geoid", coordSys: "Coord sys", antHt: "Ant ht", antType: "Antenna", receiver: "Receiver" };
  function nv(v) { return String(v == null ? "" : v).trim(); }
  function networkSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    NET_FIELDS.forEach(function (d) { if (nv(f[d[0]])) parts.push(NET_BOOK[d[0]] + " " + nv(f[d[0]])); });
    var c = f.check || {};
    if (nv(c.pt) || nv(c.dN) || nv(c.dE) || nv(c.dZ)) {
      parts.push("Check " + [nv(c.pt), nv(c.dN) ? "dN " + duDelta(nv(c.dN)) : "", nv(c.dE) ? "dE " + duDelta(nv(c.dE)) : "", nv(c.dZ) ? "V " + duVert(verticalCFText(c.dZ, "", "", false)) : ""].filter(Boolean).join(" "));
    }
    return parts.join(" \u00b7 ");
  }
  function networkBookLines(ev) {
    var f = (ev && ev.fields) || {};
    var out = ["NETWORK RTK SETUP"];
    NET_FIELDS.forEach(function (d) { if (nv(f[d[0]])) out.push(NET_BOOK[d[0]] + " = " + nv(f[d[0]])); });
    var c = f.check || {};
    if (nv(c.pt) || nv(c.dN) || nv(c.dE) || nv(c.dZ)) {
      out.push([nv(c.pt) ? "CHK/" + nv(c.pt) : "CHK", nv(c.dN) ? "dN " + duDelta(nv(c.dN)) : "", nv(c.dE) ? "dE " + duDelta(nv(c.dE)) : "", nv(c.dZ) ? "V " + duVert(verticalCFText(c.dZ, "", "", false)) : ""].filter(Boolean).join("  "));
    }
    if (nv(ev.notes)) out.push(nv(ev.notes));
    return out;
  }
  function openNetwork(existing) {
    var isNew = !existing || existing.__quick;
    var ev = existing || { id: uid(), type: "network_rtk", time: nowTime(), ts: new Date().toISOString(), fields: {} };
    var f = ev.fields || {};
    var h = (state && state.header) || {};
    var c = f.check || {};
    openOverlay("Network RTK setup", isNew ? "New" : "Edit");
    var html = '<p class="hint">Network RTK start (for example a SmartNet-type VRS or single-base network). Enter only what you use; nothing is filled in except what this day or its template already has.</p><div class="grid g2">' +
      fieldHtml("nTime", "Time", ev.time, { type: "time" });
    NET_FIELDS.forEach(function (d) {
      var val = isNew && !existing ? (f[d[0]] || h[d[1]] || "") : (f[d[0]] || "");
      if (d[0] === "coordSys") {
        var cm = netCrsMatch(val);
        // New setup: CCS83 Zone 6 is the default unless this day or its template already has a choice.
        if (isNew && !cm.sel) cm = { sel: NET_CRS_DEFAULT, other: "" };
        // Editing an older setup that never had a coordinate system: leave it blank rather than add one.
        var editBlank = !isNew && !nv(val);
        html += netCrsSelectHtml("n_coordSys", editBlank ? "" : cm.sel, editBlank);
        html += '<label class="fld span-row" id="nCrsOtherWrap"' + (cm.sel === "Other" ? "" : ' style="display:none"') + '><span>Other coordinate system</span><input id="n_coordSysOther" type="text" autocomplete="off" placeholder="Type the coordinate system" value="' + esc(cm.other) + '"></label>';
        return;
      }
      html += fieldHtml("n_" + d[0], d[2], val, { ph: d[3] || "Optional", span: d[0] === "provider" });
    });
    html += '</div><h3 style="margin-top:12px">Check shot on a known point</h3><div class="grid g2">' +
      fieldHtml("nChkPt", "Known point", c.pt, { list: "ctrlList", ph: "Point number" }) +
      fieldHtml("nChkDN", "\u0394N (known \u2212 measured)", c.dN, { ph: "e.g. 0.012" }) +
      fieldHtml("nChkDE", "\u0394E (known \u2212 measured)", c.dE, { ph: "e.g. -0.008" }) +
      fieldHtml("nChkDZ", "V. dist (known \u2212 measured)", c.dZ, { ph: "+ = F (fill), \u2212 = C (cut)" }) +
      "</div>" +
      '<div class="grid g2" style="margin-top:8px">' +
      fieldHtml("nConn", "Login / connection notes (stays on this phone; not printed; no passwords)", f.connNotes, { span: true, type: "textarea" }) +
      fieldHtml("nNotes", "Notes (printed)", ev.notes, { span: true, type: "textarea" }) +
      "</div>";
    $("ovBody").innerHTML = html;
    $("n_coordSys").onchange = function () { $("nCrsOtherWrap").style.display = this.value === "Other" ? "" : "none"; };
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="nSave">Save setup</button>';
    if (existing && !existing.__quick) addDeleteSetupButton(ev);
    addRodHeightButton(ev);
    $("nSave").onclick = function () {
      ev.type = "network_rtk";
      ev.time = $("nTime").value;
      ev.fields = ev.fields || {};
      NET_FIELDS.forEach(function (d) {
        var v = nv($("n_" + d[0]).value);
        if (d[0] === "coordSys" && v === "Other") v = nv($("n_coordSysOther").value) || "Other";
        ev.fields[d[0]] = v;
        if (v) state.header[d[1]] = v;
      });
      ev.fields.check = { pt: nv($("nChkPt").value), dN: nv($("nChkDN").value), dE: nv($("nChkDE").value), dZ: nv($("nChkDZ").value) };
      ev.fields.connNotes = nv($("nConn").value);
      ev.notes = nv($("nNotes").value);
      ev.pointNo = ev.fields.check.pt || "";
      delete ev.__quick;
      upsertEvent(ev);
      closeOverlay();
      toast("Network RTK setup saved");
    };
  }
  var SETUP_TYPES = { gnss_base: 1, ts_setup: 1, network_rtk: 1, bs_check: 1, field_collection: 1 };
  function todaysSetups() {
    return ((state && state.events) || []).filter(function (e) { return SETUP_TYPES[e.type]; })
      .sort(function (a, b) { return eventSortKey(a).localeCompare(eventSortKey(b)); });
  }
  function editSetupEvent(ev) {
    if (ev.type === "gnss_base") openGnss(ev);
    else if (ev.type === "ts_setup") openTs(ev);
    else if (ev.type === "network_rtk") openNetwork(ev);
    else if (ev.type === "bs_check") openBsCheck(ev);
    else if (ev.type === "field_collection") openCollection(ev);
  }
  function fromPicker(back, fn) {
    // Back from the form returns to the picker; Save returns to the Day screen.
    overlayReturn = back;
    overlayReturnBackOnly = true;
    fn();
  }
  /* v55: new setups start from the collection menu; this list is for opening one that is already in today's book. */
  var EDITABLE_TODAY = { gnss_base: 1, ts_setup: 1, network_rtk: 1, calibration: 1, bs_check: 1, field_collection: 1 };
  function openSetupPicker() {
    if (!activeDayId) { toast("Open a day first"); return; }
    openOverlay("Today\u2019s setups", "Tap one to edit");
    var list = ((state && state.events) || []).filter(function (e) { return EDITABLE_TODAY[e.type]; })
      .sort(function (a, b) { return eventSortKey(a).localeCompare(eventSortKey(b)); });
    var listHtml = list.length ? list.map(function (ev) {
      var det = eventDetails(ev);
      return '<button type="button" class="job-row setup-row" data-setup-id="' + esc(ev.id) + '"><strong>' + esc(typeLabel(ev.type)) + (eventPoint(ev) ? " \u00b7 " + esc(eventPoint(ev)) : "") + '</strong><span class="sub">' + esc([ev.time || "", det].filter(Boolean).join(" \u00b7 ")) + "</span></button>";
    }).join("") : '<p class="jobs-empty">No setups yet today. Use Base, Total Station, or Network on the collection menu.</p>';
    $("ovBody").innerHTML = '<div class="jobs-list" id="setupList">' + listHtml + "</div>";
    $("ovFoot").innerHTML = "";
    $("ovBody").querySelectorAll("[data-setup-id]").forEach(function (b) {
      b.onclick = function () {
        var ev = state.events.filter(function (e) { return e.id === b.getAttribute("data-setup-id"); })[0];
        if (ev) fromPicker(openSetupPicker, function () { editEvent(ev); });
      };
    });
  }
  /* v55: Photo choices (Photo / Monument / Pole) */
  function openPhotoChoices() {
    if (!activeDayId) { toast("Open a day first"); return; }
    openOverlay("Photo", "Pick one");
    $("ovBody").innerHTML = '<div class="cm-photo-choices">' +
      '<button type="button" class="cm-btn cm-wide" id="pcPhoto">Photo<span class="sub">One photo named from the point number</span></button>' +
      '<button type="button" class="cm-btn cm-wide" id="pcMonument">Monument<span class="sub">Close-up and 10 ft shot, combined</span></button>' +
      '<button type="button" class="cm-btn cm-wide" id="pcPole">Pole<span class="sub">Tag, bottom, whole pole, combined</span></button></div>';
    $("ovFoot").innerHTML = "";
    $("pcPhoto").onclick = function () { fromPicker(openPhotoChoices, function () { openPhoto(); }); };
    $("pcMonument").onclick = function () { fromPicker(openPhotoChoices, function () { openGuidedPhoto("monument"); }); };
    $("pcPole").onclick = function () { fromPicker(openPhotoChoices, function () { openGuidedPhoto("pole"); }); };
  }
  /* v55: Calibration: calibration points and check points with their residuals, as entered (known - measured). */
  function openCalibration(existing) {
    var isNew = !existing;
    var ev = existing || { id: uid(), type: "calibration", time: nowTime(), ts: new Date().toISOString(), pointNo: "", notes: "", fields: { points: [] } };
    var rows = ((ev.fields && ev.fields.points) || []).map(function (p) {
      return { pt: p.pt || "", code: p.code || "", kind: p.kind === "chk" ? "chk" : "cal", h: p.h || "", v: p.v || "" };
    });
    if (!rows.length) rows.push({ pt: "", code: "", kind: "cal", h: "", v: "" });
    openOverlay("Calibration", isNew ? "New" : "Edit");
    function harvest() {
      rows = rows.map(function (r, i) {
        return {
          pt: String(($("calPt" + i) && $("calPt" + i).value) || "").trim(),
          code: String(($("calCode" + i) && $("calCode" + i).value) || "").trim(),
          kind: ($("calKind" + i) && $("calKind" + i).value === "chk") ? "chk" : "cal",
          h: String(($("calH" + i) && $("calH" + i).value) || "").trim(),
          v: String(($("calV" + i) && $("calV" + i).value) || "").trim()
        };
      });
    }
    function draw() {
      var html = '<p class="hint">Calibration (site / localization) points and check points with their residuals, typed as the controller shows them: <strong>known \u2212 measured</strong> (vertical: + = F fill, \u2212 = C cut). Nothing is computed or filled in.</p>';
      rows.forEach(function (r, i) {
        html += '<div class="cal-row"><div class="grid g2">' +
          fieldHtml("calPt" + i, "Point no.", r.pt, { ph: "Required", list: "ctrlList" }) +
          '<label class="fld"><span>Type</span><select id="calKind' + i + '"><option value="cal"' + (r.kind === "cal" ? " selected" : "") + '>Calibration point</option><option value="chk"' + (r.kind === "chk" ? " selected" : "") + ">Check point</option></select></label>" +
          fieldHtml("calCode" + i, "Code (if relevant)", r.code, { ph: "Optional" }) +
          fieldHtml("calH" + i, "H. residual", r.h, { ph: "As entered" }) +
          fieldHtml("calV" + i, "V. residual", r.v, { ph: "As entered" }) +
          (rows.length > 1 ? '<div class="fld"><span>&nbsp;</span><button type="button" class="btn btn-sm" data-cal-del="' + i + '">Remove</button></div>' : "") +
          "</div></div>";
      });
      html += '<button type="button" class="btn btn-block" id="calAdd">Add another point</button>' +
        '<div class="grid g2" style="margin-top:10px">' + fieldHtml("calNotes", "Note (optional)", stripImportMarker(ev.notes), { span: true, type: "textarea" }) + "</div>";
      $("ovBody").innerHTML = html;
      $("calAdd").onclick = function () {
        harvest();
        rows.push({ pt: "", code: "", kind: rows.length ? rows[rows.length - 1].kind : "cal", h: "", v: "" });
        draw();
        var last = $("calPt" + (rows.length - 1)); if (last) last.focus();
      };
      $("ovBody").querySelectorAll("[data-cal-del]").forEach(function (b) {
        b.onclick = function () { harvest(); rows.splice(Number(b.getAttribute("data-cal-del")), 1); draw(); };
      });
    }
    draw();
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="calSave">Save to field book</button>';
    $("calSave").onclick = function () {
      harvest();
      var pts = rows.filter(function (r) { return r.pt || r.h || r.v || r.code; });
      if (!pts.length || pts.some(function (r) { return !r.pt; })) { toast("Enter a point number for each point"); return; }
      ev.type = "calibration";
      ev.fields = Object.assign({}, ev.fields || {}, { points: pts });
      ev.pointNo = pts[0].pt;
      ev.notes = String(($("calNotes") && $("calNotes").value) || "").trim();
      ev.time = ev.time || nowTime();
      upsertEvent(ev);
      closeOverlay();
      toast("Calibration saved");
    };
  }
  function openNoteSketch() {
    if (!activeDayId) { toast("Open a day first"); return; }
    openOverlay("Note or sketch", "");
    $("ovBody").innerHTML = '<div class="menu-grid"><button type="button" class="circle-btn" id="nsNote">Note</button><button type="button" class="circle-btn" id="nsSketch">Sketch</button></div>';
    $("ovFoot").innerHTML = "";
    $("nsNote").onclick = function () { fromPicker(openNoteSketch, function () { openEventEditor({ type: "note" }); }); };
    $("nsSketch").onclick = function () { fromPicker(openNoteSketch, function () { openSketch(); }); };
  }
  /* v63: one Sketches item: hand sketch, or a sketch built from the day's points */
  function openSketchesPicker() {
    if (!activeDayId) { toast("Open a day first"); return; }
    openOverlay("Sketches", "");
    $("ovBody").innerHTML = '<div class="menu-grid" id="skPickGrid"><button type="button" class="circle-btn" id="spHand">Hand</button><button type="button" class="circle-btn" id="spPole">Pole</button>' +
      '<button type="button" class="circle-btn" id="spControl">Control</button><button type="button" class="circle-btn" id="spTopo">Topo</button><button type="button" class="circle-btn" id="spMarkout">Markout</button><button type="button" class="circle-btn" id="spMonument">Monument Ties</button></div>' +
      '<p class="hint">Hand is a blank sheet. Pole, Control, Topo, Markout and Monument Ties are drawn from today’s points; each sheet opens in the sketch editor afterwards so you can move, add, erase or relabel anything. Sketches print at the end of the Field Book.</p>';
    $("ovFoot").innerHTML = "";
    $("spHand").onclick = function () { fromPicker(openSketchesPicker, function () { openSketch(); }); };
    $("spPole").onclick = function () { fromPicker(openSketchesPicker, function () { openPoleSketch(); }); };
    $("spControl").onclick = function () { fromPicker(openSketchesPicker, function () { openControlSketch(); }); };
    $("spTopo").onclick = function () { fromPicker(openSketchesPicker, function () { openTopoSketch(); }); };
    $("spMarkout").onclick = function () { fromPicker(openSketchesPicker, function () { openTopoSketch("markout"); }); };
    $("spMonument").onclick = function () { fromPicker(openSketchesPicker, function () { openMonumentSketch(); }); };
  }
  var DAY_MENU = [
    ["dmInfo", "Day info & log", function () { fieldFrom = "collect"; showView("field"); }],
    ["dmNote", "Note", function () { openEventEditor({ type: "note" }); }],
    ["dmRodH", "Add rod height", function () { openRodHeight(null); }],
    ["dmSketches", "Sketches", function () { openSketchesPicker(); }],
    ["dmPhotoReport", "Photo Report", function () { openPhotoReport("collect"); }],
    ["dmLevel", "Level Notes", function () { fieldFrom = "collect"; showView("level"); }],
    ["dmDaily", "Daily Report", function () { fieldFrom = "collect"; showView("daily"); }],
    ["dmManhole", "Manhole Dips", function () { fieldFrom = "collect"; showView("manhole"); }],
    ["dmNavigate", "Navigate", function () { openNavigate(); }],
    ["dmTools", "Tools", function () { toolsFrom = "collect"; showView("tools"); }],
    ["dmIO", "Imports", function () { ioFrom = "collect"; showView("io"); }],
    ["dmReports", "Reports", function () { fieldFrom = "collect"; toolsFrom = ""; showView("reports"); }],
    ["dmRecover", "Recover from backup", function () { openRecoverFromBackup(); }],
    ["dmFinish", "Finish Day", function () { openFinishDay(); }]
  ];
  function openDayMenu() {
    if (!activeDayId) { toast("Open a day first"); return; }
    openOverlay("Day menu", (state && state.header && state.header.date) || "");
    $("ovBody").innerHTML = '<div class="menu-grid menu-grid-3" id="dayMenuGrid">' + DAY_MENU.map(function (d) {
      return '<button type="button" class="circle-btn sm' + (d[0] === "dmFinish" ? " finish" : "") + '" id="' + d[0] + '">' + esc(d[1]) + "</button>";
    }).join("") + '</div><p class="hint">Field Book preview is the Preview button at the top of every screen.</p>';
    $("ovFoot").innerHTML = "";
    DAY_MENU.forEach(function (d) {
      $(d[0]).onclick = function () {
        var overlayTarget = d[0] === "dmNavigate" || d[0] === "dmFinish" || d[0] === "dmNote" || d[0] === "dmSketches" || d[0] === "dmRodH";
        if (overlayTarget) { fromPicker(openDayMenu, d[2]); return; }
        closeOverlay({ noReturn: true });
        d[2]();
      };
    });
  }
  function renderDaySetupLine() {
    var el = $("daySetupLine");
    if (!el) return;
    var list = todaysSetups().filter(function (e) { return e.type !== "bs_check"; });
    el.disabled = false;
    if (!list.length) { el.textContent = "No setup yet today"; el.disabled = true; return; }
    var last = list[list.length - 1];
    el.textContent = "Current setup: " + typeLabel(last.type) + (eventPoint(last) ? " on " + eventPoint(last) : "") + (last.time ? " (" + last.time + ")" : "") + (list.length > 1 ? " \u00b7 " + list.length + " setups today" : "") + " \u2014 tap to edit";
  }

  /* ---------- v50: Field notes Preview from any screen ---------- */
  var previewReturn = null;
  function latestDayAnywhere() {
    var best = null;
    jobsList.forEach(function (j) {
      (daysByJob[j.id] || []).forEach(function (d) {
        var key = String(d.updatedAt || d.createdAt || d.date || "");
        if (!best || key > best.key) best = { jobId: j.id, dayId: d.id, key: key };
      });
    });
    return best;
  }
  function openPreview() {
    if (currentView === "fieldbook") { onBackButton(); return; }
    var go = function () {
      var parked = overlayIsOpen();
      if (parked) $("overlay").classList.add("parked");
      previewReturn = { view: currentView, parked: parked, toolOpen: toolIsOpen() };
      openFieldBook("preview");
    };
    if (activeJobId && activeDayId && state) { go(); return; }
    var latest = latestDayAnywhere();
    if (!latest) { toast("No field notes yet. Open or start a job, then start today."); return; }
    openDay(latest.jobId, latest.dayId, { stay: true }).then(function () {
      if (activeDayId) { toast("Showing the most recent day"); go(); }
    });
  }

  function startNewDay(job) {
    startOrContinueToday(job);
  }
  function renderCollectHub() {
    var job = findJob(activeJobId);
    if ($("collectTitle")) $("collectTitle").textContent = (state && state.header && state.header.date === todayISO()) ? "Today" : "Day";
    if ($("collectHint")) {
      var bits = [];
      if (job) bits.push(jobTitle(job));
      if (state && state.header && state.header.date) bits.push(state.header.date);
      $("collectHint").textContent = bits.join(" · ");
    }
    renderDaySetupLine();
  }
  function openMeasurePoint(existing) {
    var ev = existing || null;
    var f = (ev && ev.fields) || {};
    var last = ev ? (ev.pointNo || "") : (bumpPoint(lastUsedPointNo()) || lastUsedPointNo() || "");
    openOverlay("Log Point", ev ? "Edit" : "New");
    $("ovBody").innerHTML = '<p class="hint">Log one point as entered. Nothing else is filled in. A photo is optional and uses the same stamp as other photos.</p><div class="grid g2">' +
      fieldHtml("mpTime", "Time", ev ? ev.time : nowTime(), { type: "time" }) +
      fieldHtml("mpPt", "Point number", ev ? ev.pointNo : last, { ph: "Required", list: "ctrlList" }) +
      fieldHtml("mpCode", "Code / description", f.code || ev && ev.code || f.description || "", { ph: "As entered", span: true, list: "mpCodeList" }) +
      '<datalist id="mpCodeList">' + codeOptionsHtml() + "</datalist>" +
      fieldHtml("mpNotes", "Notes", ev ? ev.notes : "", { span: true, type: "textarea" }) +
      "</div>" + (ev ? "" : '<p class="mp-range-link"><button type="button" class="link-btn" id="mpRangeLink">Log a point range instead</button></p>');
    $("ovFoot").innerHTML = '<button type="button" class="btn" id="mpSavePhoto">Log and take picture</button><button type="button" class="btn btn-primary" id="mpSave">Log point</button>';
    function saveMeasure(thenPhoto) {
      var pt = String(($("mpPt") && $("mpPt").value) || "").trim();
      if (!pt) { toast("Enter a point number"); return; }
      var rec = ev || { id: uid(), type: "point_log", ts: isoNow(), fields: {} };
      rec.type = "point_log";
      rec.time = String(($("mpTime") && $("mpTime").value) || nowTime());
      rec.pointNo = pt;
      rec.notes = String(($("mpNotes") && $("mpNotes").value) || "").trim();
      rec.fields = rec.fields || {};
      rec.fields.code = String(($("mpCode") && $("mpCode").value) || "").trim();
      if (!ev) state.events.push(rec);
      state.currentPoint = pt;
      scheduleSave();
      renderTimeline();
      closeOverlay();
      toast("Point " + pt + " logged");
      if (thenPhoto) openPhoto();
    }
    $("mpSave").onclick = function () { saveMeasure(false); };
    $("mpSavePhoto").onclick = function () { saveMeasure(true); };
    if ($("mpRangeLink")) $("mpRangeLink").onclick = function () { openPointRange(); };
  }
  function openPointRange(existing) {
    var ev = existing || null;
    var f = (ev && ev.fields) || {};
    openOverlay("Point Range", ev ? "Edit" : "TOPO POINTS");
    $("ovBody").innerHTML = '<p class="hint">This records a range of numbers you declare as one Field Book line, not individual measured points. Nothing in the range is invented or measured for you.</p><div class="grid g2">' +
      fieldHtml("prTime", "Time", ev ? ev.time : nowTime(), { type: "time" }) +
      fieldHtml("prStart", "Start", f.startPt || "", { ph: "e.g. 70000" }) +
      fieldHtml("prEnd", "End", f.endPt || "", { ph: "e.g. 70054" }) +
      fieldHtml("prRange", "Or type the range", (f.startPt && f.endPt) ? (f.startPt + "-" + f.endPt) : (f.range || ""), { ph: "70000-70054", span: true }) +
      fieldHtml("prLabel", "Label", f.label || "TOPO POINTS", { ph: "TOPO POINTS", span: true }) +
      fieldHtml("prNotes", "Notes", ev ? ev.notes : "", { span: true, type: "textarea" }) +
      "</div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn" id="prSavePhoto">Log and add photo</button><button type="button" class="btn btn-primary" id="prSave">Log range</button>';
    function saveRange(thenPhoto) {
      var parsed = parsePointRange(($("prStart") && $("prStart").value) || "", ($("prEnd") && $("prEnd").value) || "", ($("prRange") && $("prRange").value) || "");
      if (parsed.error) { toast(parsed.error); return; }
      if (parsed.count >= 200) {
        if (!confirm("This range is " + parsed.count + " numbers (" + parsed.range + "). It will be recorded as one line, not " + parsed.count + " measured points. Continue?")) return;
      }
      var label = String(($("prLabel") && $("prLabel").value) || "").trim() || "TOPO POINTS";
      var rec = ev || { id: uid(), type: "point_range", ts: isoNow(), fields: {} };
      rec.type = "point_range";
      rec.time = String(($("prTime") && $("prTime").value) || nowTime());
      rec.notes = String(($("prNotes") && $("prNotes").value) || "").trim();
      rec.pointNo = "";
      rec.fields = rec.fields || {};
      rec.fields.startPt = parsed.start;
      rec.fields.endPt = parsed.end;
      rec.fields.range = parsed.range;
      rec.fields.label = label;
      rec.fields.count = parsed.count;
      if (!ev) state.events.push(rec);
      scheduleSave();
      renderTimeline();
      closeOverlay();
      toast(parsed.range + " " + label + " — one line");
      if (thenPhoto) {
        openPhoto(null, parsed.range);
      }
    }
    $("prSave").onclick = function () { saveRange(false); };
    $("prSavePhoto").onclick = function () { saveRange(true); };
  }
  function openStakeout(existing) {
    var ev = existing || null;
    var f = (ev && ev.fields) || {};
    openOverlay("Stake Point", ev ? "Edit" : "As entered");
    $("ovBody").innerHTML = '<p class="hint">The code and the three values are written on the Field Book exactly as you type them. Nothing is computed or renamed.</p><div class="grid g2">' +
      fieldHtml("soTime", "Time", ev ? ev.time : nowTime(), { type: "time" }) +
      fieldHtml("soPt", "Pt # used", (ev && ev.pointNo) || f.ptUsed || f.measuredPt || "", { ph: "e.g. 70079" }) +
      fieldHtml("soCode", "Code", f.codeLine || "", { ph: "CHK / 70010", span: true }) +
      fieldHtml("soN", "Northing =", f.northing || "", { ph: "As entered", len: true, span: true }) +
      fieldHtml("soE", "Easting =", f.easting || "", { ph: "As entered", len: true, span: true }) +
      fieldHtml("soV", "Vertical distance =", f.verticalDistance || "", { ph: "As entered", len: true, span: true }) +
      "</div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="soSave">Save stakeout</button>';
    $("soSave").onclick = function () {
      var code = String(($("soCode") && $("soCode").value) || "").trim();
      if (!code) { toast("Enter the code line"); return; }
      var rec = ev || { id: uid(), type: "stakeout", ts: isoNow(), fields: {} };
      rec.type = "stakeout";
      rec.time = String(($("soTime") && $("soTime").value) || nowTime());
      var ptUsed = String(($("soPt") && $("soPt").value) || "").trim();
      rec.pointNo = ptUsed;
      rec.fields = rec.fields || {};
      rec.fields.ptUsed = ptUsed;
      rec.fields.codeLine = code;
      rec.fields.northing = String(($("soN") && $("soN").value) || "").trim();
      rec.fields.easting = String(($("soE") && $("soE").value) || "").trim();
      rec.fields.verticalDistance = String(($("soV") && $("soV").value) || "").trim();
      rec.notes = "";
      if (!ev) state.events.push(rec);
      scheduleSave();
      renderTimeline();
      closeOverlay();
      toast("Stakeout logged as entered");
    };
  }

  function equipmentFieldsHtml(equip, prefix) {
    equip = equip || emptyEquipment();
    prefix = prefix || "def";
    return '<p class="hint">These values fill in on new days only. Days already started keep the equipment recorded on them.</p><div class="grid g2">' +
      '<label class="fld"><span>Instrument</span><input id="' + prefix + 'InstMake" type="text" autocomplete="off" placeholder="Make / model" value="' + esc(equip.instMake || "") + '"></label>' +
      '<label class="fld"><span>Instrument serial</span><input id="' + prefix + 'InstSN" type="text" autocomplete="off" placeholder="Serial no." value="' + esc(equip.instSN || "") + '"></label>' +
      '<label class="fld"><span>Data collector</span><input id="' + prefix + 'DcMake" type="text" autocomplete="off" placeholder="Make / model" value="' + esc(equip.dcMake || "") + '"></label>' +
      '<label class="fld"><span>Data collector serial</span><input id="' + prefix + 'DcSN" type="text" autocomplete="off" placeholder="Serial no." value="' + esc(equip.dcSN || "") + '"></label>' +
      '<label class="fld"><span>Target / prism</span><input id="' + prefix + 'Target" type="text" autocomplete="off" placeholder="Target / prism" value="' + esc(equip.target || "") + '"></label>' +
      '<label class="fld"><span>Prism constant</span><input id="' + prefix + 'Prism" type="text" autocomplete="off" placeholder="Constant / serial" value="' + esc(equip.prismConst || "") + '"></label>' +
      '<label class="fld span-row"><span>Equipment notes</span><input id="' + prefix + 'Notes" type="text" autocomplete="off" placeholder="Other equipment" value="' + esc(equip.equipNotes || "") + '"></label>' +
      "</div>";
  }
  function readEquipmentForm(prefix) {
    prefix = prefix || "def";
    return {
      instMake: String(($(prefix + "InstMake") && $(prefix + "InstMake").value) || "").trim(),
      instSN: String(($(prefix + "InstSN") && $(prefix + "InstSN").value) || "").trim(),
      dcMake: String(($(prefix + "DcMake") && $(prefix + "DcMake").value) || "").trim(),
      dcSN: String(($(prefix + "DcSN") && $(prefix + "DcSN").value) || "").trim(),
      target: String(($(prefix + "Target") && $(prefix + "Target").value) || "").trim(),
      prismConst: String(($(prefix + "Prism") && $(prefix + "Prism").value) || "").trim(),
      equipNotes: String(($(prefix + "Notes") && $(prefix + "Notes").value) || "").trim()
    };
  }
  function openDefaultEquip() {
    openOverlay("Default equipment", "New days only");
    $("ovBody").innerHTML = equipmentFieldsHtml(defaultEquipment, "def");
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="defEquipSave">Save defaults</button>';
    $("defEquipSave").onclick = function () {
      saveDefaultEquipment(readEquipmentForm("def"));
      closeOverlay();
      toast("Defaults saved for new days");
    };
  }
  function openMoreMenu() {
    openOverlay("Settings", "Version " + APP_VERSION);
    $("ovBody").innerHTML =
      '<div class="menu-grid more-actions">' +
        '<button type="button" class="circle-btn" id="gearEquip">Default equipment</button>' +
        '<button type="button" class="circle-btn" id="moreBooks">Field Books</button>' +
        '<button type="button" class="circle-btn" id="moreScan">Scanning Notes V2</button>' +
        '<button type="button" class="circle-btn" id="moreSettings">Company profile</button>' +
        '<button type="button" class="circle-btn" id="moreCheckUpdate">Check for update</button>' +
      "</div>" +
      '<p class="hint">Default equipment fills new days. A template can fill equipment too, and any other start-of-day field.</p>' +
      '<label class="fld span-row" style="flex-direction:row;align-items:center;gap:8px;margin-top:10px"><input id="morePhoneCopy" type="checkbox"' + (phoneCopyOn() ? " checked" : "") + '><span style="text-transform:none;letter-spacing:0;font-size:14px;font-weight:700;color:var(--ink)">Also save each photo to the phone</span></label>' +
      '<p class="hint" id="morePhoneHint"></p>' +
      (folderPickerAvailable() ? '<button type="button" class="btn btn-sm' + (phoneCopyOn() ? "" : " hidden") + '" id="morePhoneFolder">Choose folder</button>' : "") +
      '<label class="fld span-row" style="margin-top:10px"><span>Units</span><select id="moreUnits">' +
        [["us-ft", "US survey feet"], ["m", "Meters"], ["intl-ft", "International feet"]].map(function (o) { return '<option value="' + o[0] + '"' + (displayUnits() === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") +
      '</select></label>' +
      '<p class="hint">Lengths, heights, check deltas, coordinates, level and manhole notes and sketch ties are shown, printed and exported in these units. Values imported from a controller in metres are converted (1 m = 3937/1200 US survey feet). Typed lengths are entered in US survey feet.</p>' +
      '<p class="hint" id="moreVersion">Version ' + APP_VERSION + '</p>';
    $("ovFoot").innerHTML = "";
    $("moreUnits").addEventListener("change", function () { setDisplayUnits($("moreUnits").value); toast("Units: " + unitTagLong()); if (activeDayId) { try { renderTimeline(); } catch (e) {} } });
    function refreshPhoneHint() {
      getPhoneDir().then(function (dir) {
        if ($("morePhoneHint")) $("morePhoneHint").textContent = phoneCopyOn() ? photoCopyHintText(dir && dir.name) : "Off. Photos stay in the app only (Photo Report and Finish Day zip still include them).";
        if ($("morePhoneFolder")) { $("morePhoneFolder").classList.toggle("hidden", !phoneCopyOn()); $("morePhoneFolder").textContent = dir ? "Change folder" : "Choose folder"; }
      });
    }
    refreshPhoneHint();
    $("morePhoneCopy").addEventListener("change", function () {
      var on = $("morePhoneCopy").checked;
      setPhoneCopyOn(on);
      refreshPhoneHint();
      if (on) {
        requestPersistentStorage();
        if (folderPickerAvailable()) {
          getPhoneDir().then(function (dir) {
            if (dir) return;
            pickPhoneDir().then(refreshPhoneHint, function () { toast("No folder chosen \u2014 copies will go to Downloads"); refreshPhoneHint(); });
          });
        }
      }
    });
    if ($("morePhoneFolder")) $("morePhoneFolder").onclick = function () {
      pickPhoneDir().then(refreshPhoneHint, function (err) { if (!err || err.name !== "AbortError") toast("Could not use that folder"); });
    };
    $("gearEquip").onclick = function () { overlayReturn = openMoreMenu; openDefaultEquip(); };
    $("moreBooks").onclick = function () { closeOverlay(); openFieldBooksShelf(); };
    $("moreScan").onclick = function () { closeOverlay(); showView("scan"); };
    $("moreSettings").onclick = function () { overlayReturn = openMoreMenu; pushNav(); openSettings(); };
    if ($("moreCheckUpdate")) $("moreCheckUpdate").onclick = function () { closeOverlay(); checkForAppUpdate(true); };
  }

  function projectFieldsHtml(job, prefix) {
    job = job || {};
    prefix = prefix || "new";
    return '<p class="hint">Only the job name is required. A job number, client, location, and type can be added now or later. Only what you type is stored.</p><div class="grid g2">' +
      '<label class="fld span-row"><span>Job name</span><input id="' + prefix + 'JobName" type="text" autocomplete="off" placeholder="Required" value="' + esc(job.name || "") + '"></label>' +
      '<label class="fld"><span>Job number</span><input id="' + prefix + 'JobNo" type="text" autocomplete="off" placeholder="Optional" value="' + esc(job.jobNo || "") + '"></label>' +
      '<label class="fld"><span>Client</span><input id="' + prefix + 'JobClient" type="text" autocomplete="off" placeholder="Optional" value="' + esc(job.client || "") + '"></label>' +
      '<label class="fld span-row"><span>Location</span><input id="' + prefix + 'JobLocation" type="text" autocomplete="off" placeholder="Optional" value="' + esc(job.location || "") + '"></label>' +
      '<label class="fld span-row"><span>Type of survey</span><select id="' + prefix + 'JobType">' + surveyTypeOptionsHtml(job.surveyType || "") + "</select></label>" +
      '<label class="fld span-row' + ((job.surveyType || "") === "other" ? "" : " hidden") + '" id="' + prefix + 'JobTypeOtherWrap"><span>Other type</span><input id="' + prefix + 'JobTypeOther" type="text" maxlength="80" autocomplete="off" placeholder="Type of survey" value="' + esc(job.surveyTypeOther || "") + '"></label>' +
      "</div>";
  }
  function readProjectForm(prefix) {
    var typ = readSurveyTypeFields(prefix + "JobType", prefix + "JobTypeOther");
    return {
      name: String(($(prefix + "JobName") && $(prefix + "JobName").value) || "").trim(),
      jobNo: String(($(prefix + "JobNo") && $(prefix + "JobNo").value) || "").trim(),
      client: String(($(prefix + "JobClient") && $(prefix + "JobClient").value) || "").trim(),
      location: String(($(prefix + "JobLocation") && $(prefix + "JobLocation").value) || "").trim(),
      surveyType: typ.surveyType,
      surveyTypeOther: typ.surveyTypeOther
    };
  }

  function openNewJobForm() {
    openOverlay("New Job", "Stored on this phone");
    $("ovBody").innerHTML = projectFieldsHtml({}, "new");
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="newJobSave">Create job</button>';
    if ($("newJobType")) $("newJobType").addEventListener("change", function () { syncSurveyTypeOtherUi("newJobType", "newJobTypeOtherWrap"); });
    $("newJobSave").onclick = function () {
      var fields = readProjectForm("new");
      if (!fields.name) { toast("Enter a job name"); return; }
      var job = createJob(fields.jobNo, fields.name, fields);
      closeOverlay();
      openJob(job.id);
    };
  }
  /* v55: the other days of this job carry their own header copy; a changed job number or name must show in those books too */
  function propagateJobToDays(job, oldName) {
    (daysByJob[job.id] || []).forEach(function (d) {
      if (d.id === activeDayId && job.id === activeJobId) return;
      FNIdb.kvGet(jobDayRecordKey(job.id, d.id)).then(function (rec) {
        if (!rec || !rec.header) return;
        var h = rec.header;
        h.jobNo = job.jobNo;
        h.jobName = job.name;
        var pt = String(h.projectTitle || "").trim();
        if (!pt || pt === oldName) h.projectTitle = job.name;
        h.surveyType = job.surveyType;
        h.surveyTypeOther = job.surveyTypeOther;
        return FNIdb.kvSet(jobDayRecordKey(job.id, d.id), storableState(rec));
      }).catch(function () {});
    });
  }
  function openEditJobForm() {
    var job = findJob(activeJobId);
    if (!job) return;
    openOverlay("Edit job", "Stored on this phone");
    $("ovBody").innerHTML = projectFieldsHtml(job, "edit");
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="editJobSave">Save</button>';
    if ($("editJobType")) $("editJobType").addEventListener("change", function () { syncSurveyTypeOtherUi("editJobType", "editJobTypeOtherWrap"); });
    $("editJobSave").onclick = function () {
      var fields = readProjectForm("edit");
      if (!fields.name) { toast("Enter a job name"); return; }
      var oldName = job.name;
      job.jobNo = fields.jobNo;
      job.name = fields.name;
      job.client = fields.client;
      job.location = fields.location;
      job.surveyType = fields.surveyType;
      job.surveyTypeOther = fields.surveyTypeOther;
      job.updatedAt = isoNow();
      persistJobs();
      propagateJobToDays(job, oldName);
      if (state && state.jobId === job.id && state.header) {
        state.header.jobNo = job.jobNo;
        state.header.jobName = job.name;
        var pt0 = String(state.header.projectTitle || "").trim();
        if (!pt0 || pt0 === oldName) state.header.projectTitle = job.name;
        state.header.surveyType = job.surveyType;
        state.header.surveyTypeOther = job.surveyTypeOther;
        writeHeader();
        scheduleSave();
      }
      if ($("jobScreenTitle")) $("jobScreenTitle").textContent = jobTitle(job);
      if (currentView === "job") renderProjectHub();
      closeOverlay();
      if (currentView === "collect") renderCollectHub();
      toast("Job saved");
    };
  }
  function renderJobs() {
    var root = $("jobsList");
    if (!root) return;
    if (!jobsList.length) {
      root.innerHTML = '<p class="jobs-empty">No jobs on this phone yet. Create a job to start a field book.</p>';
      return;
    }
    sortJobs();
    root.innerHTML = jobsList.map(function (job) {
      var days = daysByJob[job.id] || [];
      var bits = [];
      if (job.lastOpenedAt) bits.push("Last opened " + formatWhen(job.lastOpenedAt));
      if (days.length) bits.push(days.length === 1 ? "1 day" : days.length + " days");
      return '<button type="button" class="job-row" data-job="' + esc(job.id) + '"><strong>' + esc(jobTitle(job)) +
        "</strong><span class=\"sub\">" + esc(bits.join(" · ")) + "</span></button>";
    }).join("");
    root.querySelectorAll("[data-job]").forEach(function (btn) {
      btn.addEventListener("click", function () { openJob(btn.getAttribute("data-job")); });
    });
  }
  function renderProjectHub() {
    var job = findJob(activeJobId);
    if ($("jobScreenTitle")) $("jobScreenTitle").textContent = jobTitle(job);
    var hint = $("jobScreenHint");
    if (hint && job) {
      var bits = [];
      if (job.jobNo) bits.push("No. " + job.jobNo);
      if (job.client) bits.push(job.client);
      if (job.location) bits.push(job.location);
      var typ = surveyTypeText(job);
      if (typ) bits.push(typ);
      var days = daysByJob[job.id] || [];
      bits.push(days.length === 1 ? "1 day" : (days.length + " days"));
      hint.textContent = (bits.join(" · ") || "Days stay in this job.") + " Finishing a day does not lock it.";
    }
    var today = dayByDate(activeJobId, todayISO());
    if ($("btnStartToday")) {
      var title = today ? "Continue today" : "Start today";
      $("btnStartToday").textContent = title;
      $("btnStartToday").title = today ? "Continue today’s field book" : "Start today’s field book";
    }
  }
  function renderJobDays() {
    var job = findJob(activeJobId);
    if ($("jobScreenTitle")) $("jobScreenTitle").textContent = jobTitle(job);
    var root = $("jobDays");
    if (!root) return;
    var days = daysByJob[activeJobId] || [];
    sortDays(activeJobId);
    if (!days.length) {
      root.innerHTML = '<p class="jobs-empty">No days in this job yet.</p>';
      return;
    }
    var today = todayISO();
    root.innerHTML = days.map(function (d) {
      var bits = [];
      if (d.date === today) bits.push("Today");
      if (d.eventCount) bits.push(d.eventCount === 1 ? "1 entry" : d.eventCount + " entries");
      if (d.packagedAt) bits.push("Package built " + formatWhen(d.packagedAt));
      else bits.push("Not yet packaged");
      return '<div class="job-row" data-day="' + esc(d.id) + '"><strong>' + esc(d.date || "Day") +
        "</strong><span class=\"sub\">" + esc(bits.join(" · ")) + '</span><div class="job-actions">' +
        '<button type="button" class="btn btn-primary" data-open-day>Open</button>' +
        '<button type="button" class="btn" data-fieldbook-day>Field Book</button>' +
        '<button type="button" class="btn" data-export-day>Export zip</button></div></div>';
    }).join("");
    root.querySelectorAll("[data-day]").forEach(function (row) {
      var id = row.getAttribute("data-day");
      var open = row.querySelector("[data-open-day]");
      var exp = row.querySelector("[data-export-day]");
      var fb = row.querySelector("[data-fieldbook-day]");
      if (open) open.addEventListener("click", function () { openDay(activeJobId, id); });
      if (fb) fb.addEventListener("click", function () {
        openDay(activeJobId, id).then(function () { openFieldBook("job"); });
      });
      if (exp) exp.addEventListener("click", function () {
        openDay(activeJobId, id).then(function () { openFinishDay(); });
      });
    });
  }

  function eventDetails(ev) {
    if (!ev) return "";
    if (ev.type === "rod_height") { var rf = ev.fields || {}; return rodHeightLineText(rf.rodKind || "rod", rf.height || "", rf.measuredTo || ""); }
    if (ev.type === "gnss_base") return gnssSummary(ev) || "";
    if (ev.type === "network_rtk") return networkSummary(ev) || "";
    if (ev.type === "ts_setup") return tsSummary(ev) || "";
    if (ev.type === "field_collection") return collectionSummary(ev);
    if (ev.type === "stake_point") return stakeSummary(ev);
    if (ev.type === "stakeout") return stakeoutSummary(ev);
    if (ev.type === "point_range") return pointRangeSummary(ev);
    if (ev.type === "calibration") return calibrationSummary(ev);
    if (ev.type === "photo") return [ev.filename || "", ev.fields && ev.fields.photoMode, ev.fields && ev.fields.part].filter(Boolean).join(" ");
    return "";
  }
  function calibrationSummary(ev) {
    var pts = ((ev && ev.fields && ev.fields.points) || []).filter(function (p) { return p && String(p.pt || "").trim(); });
    var cal = pts.filter(function (p) { return p.kind !== "chk"; }).length;
    var chk = pts.length - cal;
    var parts = [];
    if (cal) parts.push(cal + " calibration point" + (cal === 1 ? "" : "s"));
    if (chk) parts.push(chk + " check point" + (chk === 1 ? "" : "s"));
    return parts.join(" \u00b7 ");
  }
  function collectionSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    if (f.method === "ts") parts.push("Total station");
    else if (f.method === "gnss") parts.push("GNSS");
    else if (f.method) parts.push(f.method);
    if (f.startPt && f.endPt) parts.push("Points " + f.startPt + "-" + f.endPt);
    else if (f.startPt) parts.push("Start point " + f.startPt);
    else if (f.endPt) parts.push("End point " + f.endPt);
    if (f.codes) parts.push("Codes " + f.codes);
    if (f.status === "ended") {
      if (f.endedAtTime) parts.push("Ended " + f.endedAtTime);
      if (f.loggedCount != null && f.loggedCount !== "") parts.push(f.loggedCount + " point(s) logged");
    } else if (f.status === "active") parts.push("In progress");
    return parts.join(" · ");
  }
  function stakeSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    if (String(f.cutFill || "").trim()) parts.push("Cut/fill " + dispLen(f.cutFill));
    if (String(f.dN || "").trim()) parts.push("dN " + dispLen(f.dN));
    if (String(f.dE || "").trim()) parts.push("dE " + dispLen(f.dE));
    if (String(f.dSta || "").trim()) parts.push("dSta " + dispLen(f.dSta));
    if (String(f.dOff || "").trim()) parts.push("dOff " + dispLen(f.dOff));
    return parts.join(" · ");
  }
  function stakeoutSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    if (String(f.codeLine || ev.notes || "").trim()) parts.push(String(f.codeLine || ev.notes || "").trim());
    if (String(f.northing || "").trim()) parts.push("Northing = " + dispCoord(f.northing, "us-ft"));
    if (String(f.easting || "").trim()) parts.push("Easting = " + dispCoord(f.easting, "us-ft"));
    if (String(f.verticalDistance || "").trim()) parts.push("Vertical distance = " + dispLen(f.verticalDistance));
    return parts.join(" · ");
  }
  function pointRangeText(ev) {
    var f = (ev && ev.fields) || {};
    var a = String(f.startPt || "").trim();
    var b = String(f.endPt || "").trim();
    if (a && b) return a + "-" + b;
    return String(f.range || ev.pointNo || "").trim();
  }
  function pointRangeSummary(ev) {
    var f = (ev && ev.fields) || {};
    var label = String(f.label || ev.notes || "TOPO POINTS").trim() || "TOPO POINTS";
    var rng = pointRangeText(ev);
    return rng ? (rng + " " + label) : label;
  }
  function parsePointRange(start, end, combined) {
    var a = String(start || "").trim();
    var b = String(end || "").trim();
    var comb = String(combined || "").trim();
    if (comb && (!a || !b)) {
      var m = comb.match(/^(.+?)\s*[-–—]\s*(.+)$/);
      if (!m) return { error: "Enter a range like 70000-70054" };
      a = m[1].trim();
      b = m[2].trim();
    }
    if (!a || !b) return { error: "Enter a start and end point number" };
    if (!/^-?\d+$/.test(a) || !/^-?\d+$/.test(b)) return { error: "Start and end must be whole numbers as you declare them" };
    var na = Number(a), nb = Number(b);
    if (nb < na) return { error: "End must be the same as or after the start" };
    var count = nb - na + 1;
    if (count > 10000) return { error: "That range is " + count + " numbers. Check the start and end — it will not be logged." };
    return { start: a, end: b, count: count, range: a + "-" + b };
  }

  function bumpPoint(pt) {
    var s = String(pt || "").trim();
    if (/^\d+$/.test(s)) return String(Number(s) + 1);
    return "";
  }
  function sessionIdOf(ses) { return (ses && (ses.id || ses.sessionId)) || ""; }
  function sessionPoints(sessionId) {
    return (state.events || []).filter(function (e) {
      return e.type === "point_log" && e.fields && e.fields.sessionId === sessionId;
    });
  }
  function nextCollectionPoint() {
    var ses = state.collectionSession;
    var sid = sessionIdOf(ses);
    if (!sid) return state.currentPoint || "";
    var pts = sessionPoints(sid);
    if (pts.length) {
      var last = eventPoint(pts[pts.length - 1]);
      return bumpPoint(last) || last || "";
    }
    return ses.startPt || state.currentPoint || "";
  }
  function renderCollectionBar() {
    var bar = $("collectionBar");
    if (!bar) return;
    var ses = state && state.collectionSession;
    if (!ses || ses.status !== "active") { bar.classList.add("hidden"); bar.innerHTML = ""; return; }
    var method = ses.method === "ts" ? "Total station" : (ses.method === "gnss" ? "GNSS" : (ses.method || ""));
    var bits = ["Collecting" + (method ? " — " + method : "")];
    if (ses.startPt) bits.push("start " + ses.startPt);
    var n = sessionPoints(sessionIdOf(ses)).length;
    if (n) bits.push(n === 1 ? "1 point logged" : n + " points logged");
    bar.classList.remove("hidden");
    bar.innerHTML = "<strong>" + esc(bits[0]) + "</strong>" +
      (bits.length > 1 ? '<div class="hint">' + esc(bits.slice(1).join(" · ")) + "</div>" : "") +
      '<div class="actions"><button type="button" class="btn btn-primary" id="colBarLog">Log point</button>' +
      '<button type="button" class="btn" id="colBarPhoto">Photo</button>' +
      '<button type="button" class="btn" id="colBarEnd">End collection</button></div>';
    if ($("colBarLog")) $("colBarLog").onclick = function () { openCollection(); };
    if ($("colBarPhoto")) $("colBarPhoto").onclick = function () { openPhoto(); };
    if ($("colBarEnd")) $("colBarEnd").onclick = endCollection;
  }
  function findCollectionEvent(id) {
    return (state.events || []).filter(function (e) { return e.id === id || (e.type === "field_collection" && e.fields && e.fields.sessionId === id); })[0];
  }
  function openCollection(existing) {
    var ses = (existing && existing.fields) ? existing.fields : (state.collectionSession || null);
    var sid = sessionIdOf(ses);
    var ev = existing || findCollectionEvent(sid) || findCollectionEvent(ses && ses.eventId) || null;
    if (ses && ses.status === "active" && ev) {
      openOverlay("Field collection", "Log a point");
      $("ovBody").innerHTML = '<p class="hint">' + esc(collectionSummary(ev) || "Collection in progress") + "</p><div class=\"grid g2\">" +
        '<label class="fld"><span>Point no.</span><input id="colPt" type="text" value="' + esc(nextCollectionPoint()) + '" autocomplete="off"></label>' +
        '<label class="fld"><span>Code</span><input id="colCode" type="text" value="' + esc((function(){ var pts=sessionPoints(sid||sessionIdOf(ses)); if(pts.length){ var f=pts[pts.length-1].fields||{}; return f.code||""; } return (ses&&ses.codes)||""; })()) + '" placeholder="From your codebook — none are shipped" list="evCodeList" autocomplete="off"></label>' +
        '<datalist id="evCodeList"></datalist>' +
        '<label class="fld span-row"><span>Notes</span><textarea id="colNotes" placeholder="Optional"></textarea></label></div>';
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="colLog">Log point</button>' +
        '<button type="button" class="btn" id="colEnd">End collection</button>';
      if (profile && profile.codebook && profile.codebook.codes && $("evCodeList")) {
        $("evCodeList").innerHTML = profile.codebook.codes.map(function (c) {
          var v = c.code || c.id || "";
          return v ? '<option value="' + esc(v) + '">' + esc(c.description || v) + "</option>" : "";
        }).join("");
      }
      $("colLog").onclick = function () {
        var pt = $("colPt").value.trim();
        var notes = $("colNotes").value;
        var code = $("colCode").value;
        if (!pt && !notes && !code) { toast("Enter a point number, code, or note"); return; }
        var pe = { id: uid(), type: "point_log", time: nowTime(), ts: isoNow(), pointNo: pt, notes: notes, fields: { sessionId: sid || sessionIdOf(ses), code: code, method: ses.method || "" } };
        var warn = warnIfPointIssue(pt, pe.id);
        pe.warnOutside = warn.outside; pe.warnDuplicate = warn.duplicate;
        if (pt) setCurrentPoint(pt);
        upsertEvent(pe);
        closeOverlay();
        toast("Point logged");
      };
      $("colEnd").onclick = function () { endCollection(); closeOverlay(); };
      return;
    }
    var f = (ev && ev.fields) || {};
    openOverlay("Field collection", ev ? "Edit" : "Start");
    $("ovBody").innerHTML = '<p class="hint">Enter the method and any point range or notes you have. Blank fields stay blank.</p><div class="grid g2">' +
      '<label class="fld"><span>Method</span><select id="colMethod">' +
      '<option value="">Select…</option>' +
      '<option value="gnss"' + (f.method === "gnss" ? " selected" : "") + ">GNSS</option>" +
      '<option value="ts"' + (f.method === "ts" ? " selected" : "") + ">Total station</option></select></label>" +
      '<label class="fld"><span>Start point</span><input id="colStart" type="text" value="' + esc(f.startPt || "") + '" autocomplete="off" placeholder="Optional"></label>' +
      '<label class="fld"><span>End point</span><input id="colEndPt" type="text" value="' + esc(f.endPt || "") + '" autocomplete="off" placeholder="Optional range end"></label>' +
      '<label class="fld"><span>Codes</span><input id="colCodes" type="text" value="' + esc(f.codes || "") + '" placeholder="Optional" autocomplete="off"></label>' +
      '<label class="fld span-row"><span>Notes</span><textarea id="colNotes">' + esc((ev && ev.notes) || "") + "</textarea></label></div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="colStartBtn">Start collection</button>';
    $("colStartBtn").onclick = function () {
      var fields = {
        method: $("colMethod").value,
        startPt: $("colStart").value.trim(),
        endPt: $("colEndPt").value.trim(),
        codes: $("colCodes").value.trim(),
        status: "active",
        sessionId: (f.sessionId || uid())
      };
      var rec = ev || { id: uid(), type: "field_collection", time: nowTime(), ts: isoNow(), pointNo: fields.startPt, fields: {}, notes: "" };
      rec.type = "field_collection";
      rec.notes = $("colNotes").value;
      rec.pointNo = fields.startPt;
      rec.fields = Object.assign({}, rec.fields || {}, fields);
      rec.fields.sessionId = fields.sessionId;
      state.collectionSession = { id: fields.sessionId, method: fields.method, startPt: fields.startPt, endPt: fields.endPt, codes: fields.codes, status: "active", eventId: rec.id };
      if (fields.startPt) setCurrentPoint(fields.startPt);
      upsertEvent(rec);
      closeOverlay();
      toast("Collection started");
    };
  }
  function endCollection() {
    var ses = state.collectionSession;
    if (!ses) return;
    var ev = findCollectionEvent(ses.eventId || sessionIdOf(ses));
    var n = sessionPoints(sessionIdOf(ses)).length;
    ses.status = "ended";
    if (ev) {
      ev.fields = ev.fields || {};
      ev.fields.status = "ended";
      ev.fields.endedAtTime = nowTime();
      ev.fields.loggedCount = n;
      upsertEvent(ev);
    }
    state.collectionSession = null;
    saveNow();
    renderCollectionBar();
    toast("Collection ended" + (n ? " — " + n + " point(s) logged" : ""));
  }
  function openStake(existing) {
    var ev = existing || { id: uid(), type: "stake_point", time: nowTime(), ts: isoNow(), pointNo: "", notes: "", fields: { mode: "ne" } };
    var f = ev.fields || {};
    var mode = f.mode === "sta" ? "sta" : "ne";
    openOverlay("Stake points", existing && !existing.__quick ? "Edit" : "New");
    $("ovBody").innerHTML = '<p class="hint">Enter only the offsets you measured. Nothing is computed or filled in.</p><div class="grid g2">' +
      fieldHtml("skTime", "Time", ev.time, { type: "time" }) +
      fieldHtml("skPt", "Point no.", ev.pointNo || f.pointNo, { ph: "Point number" }) +
      fieldHtml("skCf", "Cut / fill (sFt)", f.cutFill, { ph: "As measured" }) +
      '<label class="fld span-row"><span>Offset type</span><select id="skMode">' +
      '<option value="ne"' + (mode === "ne" ? " selected" : "") + ">N/E deltas</option>" +
      '<option value="sta"' + (mode === "sta" ? " selected" : "") + ">Station / offset deltas</option></select></label>" +
      '<div id="skNe" class="grid g2 span-row">' +
      fieldHtml("skDN", "Δ North (sFt)", f.dN) + fieldHtml("skDE", "Δ East (sFt)", f.dE) + "</div>" +
      '<div id="skSta" class="grid g2 span-row' + (mode === "sta" ? "" : " hidden") + '">' +
      fieldHtml("skDSta", "Δ Station (sFt)", f.dSta) + fieldHtml("skDOff", "Δ Offset (sFt)", f.dOff) + "</div>" +
      fieldHtml("skNotes", "Notes", ev.notes, { span: true, type: "textarea" }) +
      "</div>";
    if (mode !== "sta" && $("skSta")) $("skSta").classList.add("hidden");
    if (mode === "sta" && $("skNe")) $("skNe").classList.add("hidden");
    $("skMode").addEventListener("change", function () {
      var sta = $("skMode").value === "sta";
      if ($("skNe")) $("skNe").classList.toggle("hidden", sta);
      if ($("skSta")) $("skSta").classList.toggle("hidden", !sta);
    });
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="skSave">Save to field book</button>';
    $("skSave").onclick = function () {
      ev.time = $("skTime").value;
      ev.pointNo = $("skPt").value.trim();
      ev.notes = $("skNotes").value;
      ev.type = "stake_point";
      ev.fields = ev.fields || {};
      ev.fields.mode = $("skMode").value === "sta" ? "sta" : "ne";
      ev.fields.cutFill = $("skCf").value.trim();
      ev.fields.dN = $("skDN").value.trim();
      ev.fields.dE = $("skDE").value.trim();
      ev.fields.dSta = $("skDSta").value.trim();
      ev.fields.dOff = $("skDOff").value.trim();
      ev.fields.pointNo = ev.pointNo;
      var warn = warnIfPointIssue(ev.pointNo, ev.id);
      ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
      if (ev.pointNo) setCurrentPoint(ev.pointNo);
      upsertEvent(ev);
      closeOverlay();
    };
  }

  /* Length fields: a unit suffix (m, cm, mm, ft/sft, ift, in) converts to US survey feet on blur or Enter.
     The original entry is written to the nearest notes so the office can audit it. */
  var lenConverting = false;
  function lenLabelOf(el) {
    var lab = el.closest && el.closest("label.fld");
    var span = lab && lab.querySelector("span");
    if (span) return span.textContent.replace(/\s+/g, " ").trim();
    var key = el.getAttribute("data-lk") || el.getAttribute("data-pf") || el.getAttribute("data-hf") || "";
    var names = { bs: "BS", fs: "FS", knownElev: "Known elev", bsDist: "BS dist", fsDist: "FS dist", dip: "Dip", ie: "IE", rimElev: "Rim elev" };
    if (names[key]) return names[key];
    if (el.id === "rhorizontalRes") return "Horizontal residual";
    if (el.id === "rverticalRes") return "Vertical residual";
    return "";
  }
  function lenNotesFor(el) {
    var tr = el.closest && el.closest("tr");
    if (tr) {
      var rowNotes = tr.querySelector('[data-lk="notes"], [data-pf="notes"]');
      if (rowNotes) return rowNotes;
    }
    var ov = el.closest && el.closest("#ovBody");
    if (ov) {
      var list = ov.querySelectorAll('textarea[id$="Notes"], textarea[id$="notes"], input[id$="Note"]');
      if (list.length) return list[list.length - 1];
    }
    return null;
  }
  function writeLenAudit(el, audit) {
    var notes = lenNotesFor(el);
    if (!notes || !audit) return;
    var label = lenLabelOf(el);
    var line = (label ? label + ": " : "") + audit;
    var prefix = label ? label + ": " : "";
    var kept = String(notes.value || "").split(/\n|; /).filter(function (s) {
      var x = s.trim();
      if (!x) return false;
      if (prefix && x.indexOf(prefix) === 0 && /\(entered [^)]+\)\s*$/.test(x)) return false;
      if (!prefix && /^\S+ ft \(entered [^)]+\)\s*$/.test(x)) return false;
      return true;
    });
    kept.push(line);
    var sep = notes.tagName === "TEXTAREA" ? "\n" : "; ";
    notes.value = kept.join(sep);
    try { notes.dispatchEvent(new Event("input", { bubbles: true })); } catch (e) {}
  }
  function convertLenField(el) {
    if (!window.FNUnits || !el || !el.matches || !el.matches("[data-len]")) return;
    if (!/[A-Za-z"]/.test(String(el.value || ""))) { FNUnits.showHint(el, ""); return; }
    if (/"\s*$/.test(el.value)) el.value = el.value.replace(/"\s*$/, "in");
    lenConverting = true;
    try {
      FNUnits.applyToInput(el, {
        bareUnit: "sft",
        onConvert: function (input, parsed, hint, audit) {
          if (audit) writeLenAudit(input, audit);
          if (hint && !document.body.contains(input)) toast(hint);
        }
      });
    } finally {
      setTimeout(function () { lenConverting = false; }, 0);
    }
    if (el.dataset && el.dataset.lenHint && !document.body.contains(el)) toast(el.dataset.lenHint);
  }
  function bindLengthFields() {
    document.addEventListener("focusout", function (ev) {
      if (ev.target && ev.target.matches && ev.target.matches("[data-len]")) convertLenField(ev.target);
    }, true);
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" || !ev.target || !ev.target.matches || !ev.target.matches("[data-len]")) return;
      convertLenField(ev.target);
    }, true);
  }

  function openToolsFromJob() {
    toolsFrom = "job";
    showView("tools");
  }
  function openToolsFromMenu() {
    toolsFrom = "menu";
    showView("tools");
  }

  var navDepth = 0;
  var ignorePop = 0;
  var afterPopQueue = [];
  var overlayDirty = false;
  var overlayReturn = null;
  var reopeningOverlay = false;
  var recycleNavSlot = false;

  function overlayIsOpen() {
    var o = $("overlay");
    return !!(o && !o.classList.contains("hidden") && !o.classList.contains("parked"));
  }
  function toolIsOpen() {
    return currentView === "tools" && window.FNTools && typeof FNTools.isOpen === "function" && FNTools.isOpen();
  }
  function overlayHasCommit() {
    var foot = $("ovFoot");
    if (!foot) return false;
    return !!foot.querySelector("button") && foot.innerHTML.trim() !== "";
  }
  function pushNav() {
    if (ignorePop > 0) {
      afterPopQueue.push(function () { pushNav(); });
      return;
    }
    navDepth++;
    try { history.pushState({ fn: navDepth }, ""); } catch (e) {}
  }
  function consumeNav(then) {
    if (typeof then === "function") afterPopQueue.push(then);
    if (navDepth <= 0) { flushAfterPop(); return; }
    navDepth--;
    ignorePop++;
    try { history.back(); } catch (e) { ignorePop--; flushAfterPop(); }
  }
  function consumeNavN(n) {
    n = Math.min(n, navDepth);
    if (n <= 0) { flushAfterPop(); return; }
    navDepth -= n;
    ignorePop++;
    try { history.go(-n); } catch (e) { ignorePop--; flushAfterPop(); }
  }
  function flushAfterPop() {
    var fns = afterPopQueue.splice(0);
    for (var i = 0; i < fns.length; i++) fns[i]();
  }
  function onFnPopState() {
    if (ignorePop > 0) {
      ignorePop--;
      flushAfterPop();
      return;
    }
    if (navDepth > 0) navDepth--;
    performBack(true);
  }
  function closeTopTransient() {
    var ids = ["skSizePop", "fbSettingsPop", "fbMonthPop", "fbDayPop"];
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (el && !el.classList.contains("hidden") && !el.hidden) {
        el.classList.add("hidden");
        el.hidden = true;
        if (ids[i] === "skSizePop" && $("skSizeBtn")) $("skSizeBtn").setAttribute("aria-expanded", "false");
        return true;
      }
    }
    var dayBar = $("fbOpenDay");
    if (dayBar && !dayBar.classList.contains("hidden") && !dayBar.hidden) {
      dayBar.classList.add("hidden");
      dayBar.hidden = true;
      return true;
    }
    return false;
  }
  function syncBackButton() {
    var show = currentView !== "menu" || overlayIsOpen();
    if ($("btnBack")) $("btnBack").classList.toggle("hidden", !show);
    document.body.classList.toggle("has-back", !!show);
    if ($("btnPreview")) $("btnPreview").classList.toggle("on", currentView === "fieldbook" && fieldbookFrom === "preview");
  }
  function callOverlayReturn(fn) {
    if (!fn) return;
    reopeningOverlay = true;
    try { fn(); } finally { reopeningOverlay = false; }
  }
  function requestCloseOverlay(fromPop) {
    if (overlayDirty && overlayHasCommit()) {
      if (!confirm("Leave without saving? Your entries will be lost.")) {
        if (fromPop) pushNav();
        return;
      }
    }
    var ret = overlayReturn;
    overlayReturn = null;
    overlayReturnBackOnly = false;
    overlayDirty = false;
    closeOverlay({ fromBack: true });
    if (ret) callOverlayReturn(ret);
  }
  function performBack(fromPop) {
    if (closeTopTransient()) {
      if (fromPop) pushNav();
      return;
    }
    if (overlayIsOpen()) { requestCloseOverlay(fromPop); syncBackButton(); return; }
    if (toolIsOpen()) {
      if (window.FNTools) FNTools.renderHome();
      syncBackButton();
      return;
    }
    goBack();
    syncBackButton();
  }
  function onBackButton() {
    if (closeTopTransient()) return;
    if (navDepth > 0) {
      try { history.back(); } catch (e) { performBack(false); }
      return;
    }
    performBack(false);
  }

  function goBack() {
    if (currentView === "fieldbook") { closeFieldBook({ fromBack: true }); return; }
    if (currentView === "photoreport") { closePhotoReport({ fromBack: true }); return; }
    if (currentView === "books" || currentView === "scan") { showView("menu", { fromBack: true }); return; }
    if (currentView === "templates") { showView("menu", { fromBack: true }); return; }
    if (currentView === "maps" && mapsFromHome) { showView("menu", { fromBack: true }); return; }
    if (currentView === "maps") { showView(toolsFrom === "io" ? "io" : "tools", { fromBack: true }); return; }
    if (currentView === "tools") {
      if (toolsFrom === "collect" && activeJobId) showView("collect", { fromBack: true });
      else if (toolsFrom === "day" && activeJobId) showView("field", { fromBack: true });
      else if (toolsFrom === "job" && activeJobId) showView("job", { fromBack: true });
      else showView("menu", { fromBack: true });
      return;
    }
    if (currentView === "control" || currentView === "reports") {
      if (activeJobId && toolsFrom === "io") { showView("io", { fromBack: true }); return; }
    }
    if (currentView === "io" && ioFrom === "collect" && activeDayId) { showView("collect", { fromBack: true }); return; }
    if ((currentView === "field" || currentView === "level" || currentView === "daily" || currentView === "manhole" || currentView === "control" || currentView === "reports") && fieldFrom === "collect") {
      showView("collect", { fromBack: true });
      return;
    }
    if (currentView === "collect") { showView("job", { fromBack: true }); return; }
    if (currentView === "io" || currentView === "days") { showView("job", { fromBack: true }); return; }
    if (currentView === "job") { showView("open", { fromBack: true }); return; }
    if (currentView === "open") { showView("menu", { fromBack: true }); return; }
    if (activeJobId) { showView("job", { fromBack: true }); return; }
    showView("menu", { fromBack: true });
  }

  function showView(name, opts) {
    opts = opts || {};
    var prevView = currentView;
    currentView = name;
    ["menu", "open", "job", "days", "io", "collect", "field", "level", "daily", "manhole", "scan", "reports", "control", "tools", "maps", "fieldbook", "photoreport", "books", "templates"].forEach(function (v) {
      var el = $("view-" + v);
      if (el) el.classList.toggle("hidden", v !== name);
    });
    syncBackButton();
    if (name === "menu" || name === "tools") mapsFromHome = false;
    if ($("btnMore")) $("btnMore").classList.toggle("hidden", name !== "menu");
    document.body.classList.toggle("fb-open", name === "fieldbook");
    if (name === "level") renderLevel();
    if (name === "daily") renderDaily();
    if (name === "manhole") renderManholes();
    if (name === "field") { updateCrsStatus(); updatePointRangeDisplay(); fillControlDatalist(); writeCurrentPoint(); renderCollectionBar(); }
    if (name === "control") renderControl();
    if (name === "tools" && !opts.restore) mountTools();
    if (name === "maps" && !opts.restore) mountMaps();
    if (name === "menu") updateMenuLine();
    if (name === "templates") { updateMenuLine(); renderTemplates(); }
    if (name === "open") { updateMenuLine(); renderJobs(); }
    if (name === "job") { updateMenuLine(); renderProjectHub(); }
    if (name === "days") renderJobDays();
    if (name === "io") renderProjectIO();
    if (name === "collect") renderCollectHub();
    if (name === "photoreport" || name === "fieldbook") updateMenuLine();
    if (name === "books") renderBooksShelf();
    updateMenuLine();
    if (opts.fromBack) {
      recycleNavSlot = false;
    } else if (recycleNavSlot) {
      recycleNavSlot = false;
    } else if (prevView !== name && !(name === "menu" && (prevView == null || prevView === "menu"))) {
      pushNav();
    }
    syncBackButton();
  }
  function updateMenuLine() {
    var h = state.header;
    var parts = [];
    if (h.projectTitle || h.jobName) parts.push(h.projectTitle || h.jobName);
    if (h.date) parts.push(h.date);
    if (h.weather) parts.push(h.weather);
    var line;
    if (currentView === "menu") line = "Field Notes";
    else if (currentView === "open") line = "Open Job";
    else if (currentView === "templates") line = "Templates";
    else if (currentView === "books") line = "Field Books";
    else if (currentView === "fieldbook" && fieldbookMode === "month") line = fieldbookMonthTitle || "Field Book";
    else if (currentView === "photoreport") line = "Photo Report";
    else if (currentView === "fieldbook") line = "Field Book preview";
    else if (currentView === "job") line = jobTitle(findJob(activeJobId));
    else if (activeJobId) {
      var jobLine = jobTitle(findJob(activeJobId));
      var date = state && state.header && state.header.date;
      line = date ? jobLine + " · " + date : jobLine;
    } else line = parts.join(" · ") || "Field Notes";
    if ($("menuJobLine")) $("menuJobLine").textContent = jobsList.length ? (jobsList.length === 1 ? "1 job on this device" : jobsList.length + " jobs on this device") : "Jobs on this device";
    if ($("headerSummary")) $("headerSummary").textContent = line;
  }
  function syncScaleOneUi() {
    var on = $("crsScaleOne") && $("crsScaleOne").checked;
    if ($("crsScaleFactorWrap")) $("crsScaleFactorWrap").classList.toggle("hidden", !!on);
    if (on && $("crsScaleFactor")) $("crsScaleFactor").value = "1";
  }
  function updateCrsStatus() {
    var ok = FNCrs.isComplete(crsObj());
    var el = $("crsStatus");
    if (el) { el.textContent = ok ? "Complete" : "Required"; el.className = "badge " + (ok ? "pass" : "incomplete"); }
    if ($("crsFromJxl")) { $("crsFromJxl").textContent = ""; $("crsFromJxl").classList.add("hidden"); }
  }
  function fillCrsOptions() {
    var sel = $("crsZone");
    if (!sel) return;
    var cur = state.header.crsZone || "";
    sel.innerHTML = '<option value="">Select zone or projection…</option>';
    var resolved = FNCrs.resolveZoneId ? FNCrs.resolveZoneId(cur) : cur;
    var groups = {};
    FNCrs.zoneOptions().forEach(function (z) {
      var g = z.group || "Other";
      if (!groups[g]) {
        groups[g] = document.createElement("optgroup");
        groups[g].label = g === "UTM" ? "UTM" : (g === "Geographic" ? "Geographic" : "State plane — " + g);
        sel.appendChild(groups[g]);
      }
      var o = document.createElement("option");
      o.value = z.id; o.textContent = z.label;
      if (z.id === cur || z.id === resolved) o.selected = true;
      groups[g].appendChild(o);
    });
  }
  function writeHeader() {
    var h = state.header;
    SIMPLE.forEach(function (k) {
      var el = $(k);
      if (!el) return;
      if (el.type === "checkbox") el.checked = !!h[k];
      else el.value = h[k] || "";
    });
    if ($("crsEpochConfirmed")) $("crsEpochConfirmed").checked = !!h.crsEpochConfirmed;
    if ($("crsScaleOne")) $("crsScaleOne").checked = !!h.crsScaleOne;
    if ($("weatherMeta")) $("weatherMeta").textContent = h.weatherMeta || "";
    fillCrsOptions();
    syncScaleOneUi();
    updateCrsStatus();
    updateMenuLine();
    updatePointRangeDisplay();
    syncSurveyTypeOtherUi("surveyType", "surveyTypeOtherWrap");
  }
  function readHeader() {
    if (!state || !state.header) return;
    SIMPLE.forEach(function (k) {
      var el = $(k);
      if (!el) return;
      state.header[k] = el.type === "checkbox" ? el.checked : el.value;
    });
    if ($("crsEpochConfirmed")) state.header.crsEpochConfirmed = $("crsEpochConfirmed").checked;
    if ($("crsScaleOne")) {
      state.header.crsScaleOne = $("crsScaleOne").checked;
      if (state.header.crsScaleOne) state.header.crsScaleFactor = "1";
    }
    syncScaleOneUi();
    updateCrsStatus();
    updateMenuLine();
  }
  function bindHeader() {
    SIMPLE.concat(["crsEpochConfirmed", "crsScaleOne"]).forEach(function (k) {
      var el = $(k);
      if (!el) return;
      el.addEventListener("input", function () { readHeader(); scheduleSave(); });
      el.addEventListener("change", function () { readHeader(); scheduleSave(); });
    });
    if ($("headerToggle")) {
      if ($("crsToggle")) $("crsToggle").addEventListener("click", function () {
        var open = $("crsBody").classList.toggle("hidden") === false;
        $("crsToggle").setAttribute("aria-expanded", open ? "true" : "false");
        if ($("crsChev")) $("crsChev").textContent = open ? "Hide" : "Show";
      });
      $("headerToggle").addEventListener("click", function () {
        var body = $("headerBody");
        var open = body.classList.contains("hidden");
        body.classList.toggle("hidden", !open);
        $("headerToggle").setAttribute("aria-expanded", open ? "true" : "false");
        if ($("headerChev")) $("headerChev").textContent = open ? "Hide" : "Show";
      });
    }
    if ($("btnWeather")) $("btnWeather").addEventListener("click", fetchWeather);
  }
  function fetchWeather() {
    var units = (profile && profile.units && profile.units.temperature === "C") ? "C" : "F";
    toast("Getting location…");
    FNPlatform.getLocation().then(function (pos) {
      return FNWeather.fetchCurrent(pos.lat, pos.lon, units);
    }).then(function (w) {
      state.header.weather = w.text;
      if (w.windspeed != null) state.header.wind = String(Math.round(Number(w.windspeed)));
      if (w.temperature != null && !state.header.tempAm) state.header.tempAm = String(Math.round(Number(w.temperature)));
      var when = new Date(w.fetchedAt);
      state.header.weatherFetchedAt = w.fetchedAt;
      state.header.weatherSource = w.source;
      state.header.weatherMeta = w.source + " · fetched " + when.toLocaleString() +
        " · " + Number(w.lat).toFixed(4) + ", " + Number(w.lon).toFixed(4);
      writeHeader();
      saveNow();
      toast("Weather updated — you can edit it");
    }).catch(function () {
      toast("Weather unavailable. Enter it manually — nothing was filled in.");
    });
  }

  function genericFallback() {
    return {
      schemaVersion: 1, id: "generic-default", companyName: "", logoDataUrl: "",
      codebook: { note: "No codes shipped.", codes: [] },
      jsa: {
        title: "JOB SAFETY ANALYSIS", signOffTitle: "CREW SIGN-IN",
        printNameLabel: "PRINT NAME", signLabel: "SIGN",
        hospitalTitle: "NEAREST HOSPITAL / EMERGENCY", commentsLabel: "COMMENTS:",
        infoColumn: "ADDITIONAL INFO", mitigateColumn: "MITIGATING FACTORS",
        ppeTitle: "PPE REQUIRED", otherHospitalLabel: "Other",
        hazardSections: [], ppe: { items: [], customCount: 0 }
      },
      hospitals: [], emergencyContacts: [],
      tolerances: { levelClosureFormula: "k*sqrt(km)", levelClosureK: null },
      photo: { watermarkFields: ["jobNo","dateTime","pointNo","code","gps","heading","crew","note"], filenamePattern: "{pointNo}_{n}.jpg", multiSuffix: "_{n}" },
      exportMapping: { csv: {}, smartsheet: { workspaceHint: "", sheetHint: "", columns: {} } }
    };
  }
  function bundledConfig() {
    return (window.FNBundled && window.FNBundled.config) || { productName: "Field Notes", defaultProfile: "generic-default" };
  }
  function loadConfig() {
    return fetch("./config.json").then(function (r) { if (!r.ok) throw new Error("cfg"); return r.json(); })
      .catch(function () { return bundledConfig(); });
  }
  function loadBundled() {
    return fetch("./presets/index.json").then(function (r) { if (!r.ok) throw new Error("idx"); return r.json(); })
      .then(function (idx) { bundled = (idx && idx.bundled) || []; })
      .catch(function () {
        bundled = (window.FNBundled && window.FNBundled.index && window.FNBundled.index.bundled) ||
          [{ id: "generic-default", label: "Generic default" }];
      });
  }
  function fetchPreset(id) {
    return fetch("./presets/" + encodeURIComponent(id) + ".json").then(function (r) {
      if (!r.ok) throw new Error("missing");
      return r.json();
    }).catch(function () {
      var pack = window.FNBundled && window.FNBundled.presets && window.FNBundled.presets[id];
      if (pack) return pack;
      throw new Error("missing");
    });
  }
  function validateProfile(pr) { return !!(pr && pr.schemaVersion); }
  function setProfile(pr) {
    if (!validateProfile(pr)) throw new Error("Invalid company profile");
    profile = pr;
    return FNIdb.kvSet(PROFILE_KEY, pr).then(function () { return FNIdb.kvSet(ACTIVE_KEY, pr.id || ""); });
  }

  function bindOverlayDirty() {
    var body = $("ovBody");
    if (!body || body.getAttribute("data-fn-dirty") === "1") return;
    body.setAttribute("data-fn-dirty", "1");
    function mark(e) {
      var el = e.target;
      if (!el) return;
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.tagName === "CANVAS") overlayDirty = true;
    }
    body.addEventListener("input", mark);
    body.addEventListener("change", mark);
    body.addEventListener("pointerdown", function (e) {
      var el = e.target;
      if (el && el.tagName === "CANVAS") overlayDirty = true;
    });
  }
  function closeOverlay(opts) {
    opts = opts || {};
    var was = overlayIsOpen();
    var ret = overlayReturn;
    if (opts.fromBack || opts.discardReturn) overlayReturn = null;
    $("overlay").classList.add("hidden");
    $("ovBody").innerHTML = "";
    $("ovFoot").innerHTML = "";
    discardPhotoDraftFile();
    photoDraft = null;
    guidedDraft = null;
    if (!(opts.fromBack || opts.discardReturn)) {
      // Save or programmatic close: if a previous menu should return, reopen it after consuming this layer.
      if (ret && overlayReturnBackOnly && !opts.noReturn) {
        overlayReturn = null;
        overlayReturnBackOnly = false;
        consumeNavN(2);
      } else if (ret && !opts.noReturn) {
        overlayReturn = null;
        consumeNav(function () { callOverlayReturn(ret); });
      } else if (was && !opts.noConsume) {
        overlayReturn = null;
        consumeNav();
      }
    } else {
      overlayDirty = false;
    }
    overlayDirty = false;
    renderCollectionBar();
    if (currentView === "collect") renderDaySetupLine();
    syncBackButton();
  }
  function openOverlay(title, step) {
    var wasOverlay = overlayIsOpen();
    $("ovTitle").textContent = title || "Entry";
    $("ovStep").textContent = step || "";
    $("overlay").classList.remove("hidden");
    if (reopeningOverlay) {
      recycleNavSlot = false;
    } else if (!wasOverlay && recycleNavSlot) {
      recycleNavSlot = false;
    } else if (!wasOverlay) {
      pushNav();
    } else if (overlayReturn) {
      pushNav();
    }
    overlayDirty = false;
    syncBackButton();
  }
  /* ---- v62: code list importer (Settings) ---- */
  function codeOptionsHtml() {
    return currentCodes().map(function (c) { var v = c.code || c.id || ""; return v ? '<option value="' + esc(v) + '">' + esc(c.description || v) + "</option>" : ""; }).join("");
  }
  function currentCodes() { return (profile && profile.codebook && Array.isArray(profile.codebook.codes)) ? profile.codebook.codes : []; }
  function codebookLine() {
    var n = currentCodes().length, src = profile && profile.codebook && profile.codebook.source;
    if (!n) return "Codebook: no codes loaded. Import your company\u2019s code list.";
    return "Codebook: " + n + " code" + (n === 1 ? "" : "s") + (src && src.name ? " (" + (src.merged ? "merged from " : "imported from ") + src.name + (src.date ? ", " + src.date : "") + ")" : "");
  }
  function todayLocal() { var d = new Date(), p = function (x) { return (x < 10 ? "0" : "") + x; }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
  function rolesCardHtml() {
    if (!appRoles) loadRoles();
    var codes = currentCodes();
    var h = '<div class="card" id="roleCard"><p style="margin:0 0 4px;font-weight:700">App roles</p>' +
      '<p class="hint">Tell the app which of your codes mean what. One or more codes or words per box, separated by commas, matched as whole words. A word starting with * matches any code ending in it, with or without a number after it: *PM matches ECPM, GSPM1 and SDPM12 (paint-mark codes).' +
      (codes.length ? " Use the list under a box to add one from your codebook." : "") + '</p><div class="grid g2">';
    ROLE_DEFS.forEach(function (d) {
      h += '<label class="fld span-row"><span>' + esc(d.label) + ' <small style="text-transform:none;letter-spacing:0;color:var(--muted)">(' + esc(d.use) + (d.note ? ", " + esc(d.note) : "") + ')</small></span>' +
        '<input type="text" data-role="' + d.id + '" value="' + esc(appRoles[d.id]) + '" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>';
      if (codes.length) {
        h += '<select class="role-add span-row" data-roleadd="' + d.id + '" aria-label="Add a code to ' + esc(d.label) + '"><option value="">Add from codebook\u2026</option>' +
          codes.slice(0, 1500).map(function (c) { return '<option value="' + esc(c.code) + '">' + esc(c.code + (c.description ? " \u2014 " + c.description : "")) + "</option>"; }).join("") + "</select>";
      }
    });
    h += '</div><button type="button" class="link-btn" id="roleReset"' + (rolesAreDefault(appRoles) ? " disabled" : "") + '>Reset to defaults</button></div>';
    return h;
  }
  function bindCodebookUi() {
    $("setCodesImport").onclick = function () { $("codeListInput").click(); };
    $("setCodesTpl").onclick = function () { FNPlatform.saveBlob(new Blob([FNCodeList.templateCsv()], { type: "text/csv" }), "code-list-template.csv"); };
    $("setCodesCsv").onclick = function () { FNPlatform.saveBlob(new Blob([FNCodeList.toCsv(currentCodes())], { type: "text/csv" }), "code-list.csv"); };
    $("setCodesClear").onclick = function () {
      if (!confirm("Clear all " + currentCodes().length + " codes from this device? Your App roles stay as they are.")) return;
      var np = JSON.parse(JSON.stringify(profile));
      np.codebook = Object.assign({}, np.codebook || {}, { codes: [] }); delete np.codebook.source;
      setProfile(np).then(function () { toast("Codes cleared"); openSettings(); });
    };
    var card = $("roleCard");
    function saveFromBoxes() {
      var next = {};
      card.querySelectorAll("[data-role]").forEach(function (i) { next[i.getAttribute("data-role")] = i.value; });
      saveRoles(next);
      overlayDirty = false;
      var rr = $("roleReset"); if (rr) rr.disabled = rolesAreDefault(appRoles);
    }
    card.querySelectorAll("[data-role]").forEach(function (inp) {
      inp.addEventListener("change", function () { saveFromBoxes(); inp.value = appRoles[inp.getAttribute("data-role")]; });
    });
    card.querySelectorAll("[data-roleadd]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var v = sel.value; if (!v) return;
        var inp = card.querySelector('[data-role="' + sel.getAttribute("data-roleadd") + '"]');
        inp.value = roleWords((inp.value ? inp.value + ", " : "") + v).join(", ");
        sel.value = "";
        saveFromBoxes();
      });
    });
    $("roleReset").onclick = function () { resetRoles(); openSettings(); var rc = $("roleCard"); if (rc && rc.scrollIntoView) rc.scrollIntoView(); };
  }
  function importCodeFile(file) {
    FNCodeList.readFile(file).then(showCodePreview).catch(function (e) { toast((e && e.message) || "Could not read that file"); });
  }
  function showCodePreview(res) {
    $("ovTitle").textContent = "Import code list";
    $("ovStep").textContent = "";
    var isTable = res.kind === "table", map = isTable ? Object.assign({}, res.map) : null, mode = "replace";
    var hadCodes = currentCodes().length > 0;
    function colOpts(sel, none) {
      var o = none ? '<option value="-1"' + (sel < 0 ? " selected" : "") + ">" + none + "</option>" : "";
      for (var i = 0; i < res.cols; i++) {
        var nm = res.header && res.header[i] ? res.header[i] : "Column " + (i + 1);
        var sample = res.rows[0] && res.rows[0][i] ? " (e.g. " + String(res.rows[0][i]).trim().slice(0, 18) + ")" : "";
        o += '<option value="' + i + '"' + (sel === i ? " selected" : "") + ">" + esc(nm + sample) + "</option>";
      }
      return o;
    }
    function render() {
      var ents = isTable ? FNCodeList.tableEntries(res, map) : res.entries;
      var blanks = isTable ? res.rows.length - ents.length : 0;
      var out = FNCodeList.combine(currentCodes(), ents, mode);
      var uniq = FNCodeList.dedupe(ents);
      var first = uniq.list.slice(0, 10);
      var h = '<p class="hint" id="cpFound"><b>' + uniq.list.length + ' code' + (uniq.list.length === 1 ? "" : "s") + ' found</b> in ' + esc(res.name) + (res.format ? " (" + esc(res.format) + ")" : "") +
        (uniq.dupes ? " \u00b7 " + uniq.dupes + " duplicate" + (uniq.dupes === 1 ? "" : "s") + " combined" : "") + (blanks ? " \u00b7 " + blanks + " blank row" + (blanks === 1 ? "" : "s") + " skipped" : "") + ".</p>";
      if (isTable) {
        h += '<div class="grid g2"><label class="fld"><span>Code column</span><select id="cpColCode">' + colOpts(map.code) + '</select></label>' +
          '<label class="fld"><span>Description column</span><select id="cpColDesc">' + colOpts(map.desc, "(none)") + '</select></label>' +
          '<label class="fld"><span>Type column (optional)</span><select id="cpColType">' + colOpts(map.type, "(none)") + '</select></label></div>';
      }
      h += '<table class="cp-table" id="cpTable"><thead><tr><th>Code</th><th>Description</th></tr></thead><tbody>' +
        (first.length ? first.map(function (e) { return "<tr><td>" + esc(e.code) + "</td><td>" + esc(e.description + (e.type ? (e.description ? " \u00b7 " : "") + e.type : "")) + "</td></tr>"; }).join("") :
          '<tr><td colspan="2">No codes found. Check the column choice, or the file.</td></tr>') + "</tbody></table>" +
        (uniq.list.length > 10 ? '<p class="hint">First 10 of ' + uniq.list.length + ".</p>" : "");
      h += '<div class="cp-mode" role="radiogroup"><label class="chk"><input type="radio" name="cpMode" value="replace"' + (mode === "replace" ? " checked" : "") + '> Replace' + (hadCodes ? " the current " + currentCodes().length + " codes" : "") + '</label>' +
        '<label class="chk"><input type="radio" name="cpMode" value="merge"' + (mode === "merge" ? " checked" : "") + '> Merge with the current list</label></div>';
      if (mode === "merge") h += '<p class="hint" id="cpMergeNote">Adds ' + out.added + ", updates " + out.updated + " description" + (out.updated === 1 ? "" : "s") + ". The list becomes " + out.list.length + " codes.</p>";
      $("ovBody").innerHTML = h;
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="cpSave"' + (uniq.list.length ? "" : " disabled") + '>Save ' + (mode === "merge" ? out.list.length : uniq.list.length) + ' codes</button><button type="button" class="btn" id="cpCancel">Cancel</button>';
      ["cpColCode:code", "cpColDesc:desc", "cpColType:type"].forEach(function (p) {
        var el = $(p.split(":")[0]); if (!el) return;
        el.onchange = function () { map[p.split(":")[1]] = Number(el.value); render(); };
      });
      $("ovBody").querySelectorAll('input[name="cpMode"]').forEach(function (r) { r.onchange = function () { mode = r.value; render(); }; });
      $("cpCancel").onclick = function () { openSettings(); };
      $("cpSave").onclick = function () {
        var np = JSON.parse(JSON.stringify(profile));
        np.codebook = Object.assign({}, np.codebook || {}, { codes: out.list, source: { name: res.name, date: todayLocal(), merged: mode === "merge" && hadCodes } });
        setProfile(np).then(function () { toast(out.list.length + " codes saved on this device"); openSettings(); });
      };
      overlayDirty = false;
    }
    render();
  }
  function openSettings() {
    $("ovTitle").textContent = "Company profile";
    $("ovStep").textContent = "";
    var opts = bundled.map(function (b) {
      return '<option value="' + esc(b.id) + '"' + ((profile && profile.id === b.id) ? " selected" : "") + ">" + esc(b.label || b.id) + "</option>";
    }).join("");
    var codesN = currentCodes().length;
    $("ovBody").innerHTML =
      '<p class="hint">The app is generic. Load a company profile for codebook, tolerances, watermark, and export mapping.</p>' +
      '<div class="card"><div class="grid g2">' +
      '<label class="fld span-row"><span>Company name</span><input id="setCompany" type="text" value="' + esc((profile && profile.companyName) || "") + '"></label>' +
      '<label class="fld span-row"><span>Bundled profiles</span><select id="setBundled">' + opts + "</select></label></div>" +
      (profile && profile.logoDataUrl ? '<p style="margin-top:8px"><img alt="Company logo" src="' + esc(profile.logoDataUrl) + '" style="max-height:48px"></p>' : "") +
      '<div class="actions"><button type="button" class="btn" id="setLogo">Upload logo</button><button type="button" class="btn" id="setLogoClear">Clear logo</button></div>' +
      '<p class="hint" style="margin-top:10px" id="setCodeLine">' + esc(codebookLine()) + "</p>" +
      '<div class="actions"><button type="button" class="btn" id="setCodesImport">Import code list</button><button type="button" class="btn" id="setCodesTpl">Download template</button>' +
      '<button type="button" class="btn" id="setCodesCsv"' + (codesN ? "" : " disabled") + '>Export CSV</button><button type="button" class="btn" id="setCodesClear"' + (codesN ? "" : " disabled") + '>Clear codes</button></div>' +
      '<p class="hint">Your company supplies its own codes; the app ships none. Import CSV or TXT (comma, tab or semicolon, with or without a header), Excel .xlsx, a Trimble feature library .fxl, or app JSON.</p></div>' +
      rolesCardHtml() +
      '<div class="actions"><button type="button" class="btn btn-primary" id="setLoad">Load bundled</button>' +
      '<button type="button" class="btn" id="setImport">Import JSON</button><button type="button" class="btn" id="setExport">Export JSON</button></div>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="setSave">Save name / logo</button>';
    $("overlay").classList.remove("hidden");
    $("setLoad").onclick = function () {
      fetchPreset($("setBundled").value).then(function (p) {
        var cb = profile && profile.codebook, keep = cb && cb.codes && cb.codes.length && !(p.codebook && p.codebook.codes && p.codebook.codes.length);
        if (keep) { p = JSON.parse(JSON.stringify(p)); p.codebook = Object.assign({}, p.codebook, { codes: cb.codes, source: cb.source }); }
        return setProfile(p).then(function () { return keep; });
      }).then(function (kept) { toast(kept ? "Loaded profile. Your imported codes were kept." : "Loaded profile"); openSettings(); })
        .catch(function () { toast("Could not load that profile"); });
    };
    $("setImport").onclick = function () { $("profileInput").click(); };
    bindCodebookUi();
    $("setExport").onclick = function () {
      FNPlatform.saveBlob(new Blob([JSON.stringify(profile, null, 2)], { type: "application/json" }), (profile.id || "company-profile") + ".json");
    };
    $("setLogo").onclick = function () { $("logoInput").click(); };
    $("setLogoClear").onclick = function () { profile.logoDataUrl = ""; setProfile(profile).then(openSettings); };
    $("setSave").onclick = function () {
      profile.companyName = $("setCompany").value;
      setProfile(profile).then(function () { toast("Profile saved"); closeOverlay(); });
    };
  }
  function importProfileFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var pr = JSON.parse(String(reader.result || ""));
        if (!validateProfile(pr)) throw new Error("schema");
        setProfile(pr).then(function () { toast("Profile imported"); openSettings(); });
      } catch (e) { toast("That file is not a valid company profile"); }
    };
    reader.readAsText(file);
  }

  function pointKey(v) { return String(v == null ? "" : v).trim(); }
  function pointNumeric(v) {
    var s = pointKey(v);
    if (!s || !/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
    var n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function assignedRange() {
    var a = pointNumeric(state.header && state.header.pointStart);
    var b = pointNumeric(state.header && state.header.pointEnd);
    if (a === null || b === null) return null;
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }
  function collectPointEntries() {
    var out = [];
    function add(point, source, eventId) {
      var k = pointKey(point);
      if (!k) return;
      out.push({ point: k, source: source || "", eventId: eventId || "" });
    }
    (state.events || []).forEach(function (ev) {
      var f = ev.fields || {};
      add(ev.pointNo || f.pointNo || f.pt || f.point || f.station || f.occupied, ev.type || "event", ev.id);
      add(f.bsPt || f.backsight, (ev.type || "event") + " BS", ev.id);
    });
    (state.importedPoints || []).forEach(function (pt) { add(pt.name || pt.pt || pt.point, "imported"); });
    (state.controlList || []).forEach(function (pt) { add(pt.name || pt.pt || pt.point, "control"); });
    if (state.level) {
      levelLogOf(state.level).forEach(function (r) { add(r.sta, "level"); });
    }
    if (state.manholes && Array.isArray(state.manholes.holes)) {
      state.manholes.holes.forEach(function (h) {
        add(h.pointNo, "manhole");
        (h.pipes || []).forEach(function (row) { add(row.pt, "manhole pipe"); });
      });
    }
    return out;
  }
  function usedPointStats() {
    var entries = collectPointEntries();
    var nums = [], seen = {}, dups = [];
    entries.forEach(function (e) {
      var key = e.point.toLowerCase();
      if (seen[key]) dups.push(e);
      else seen[key] = e;
      var n = pointNumeric(e.point);
      if (n !== null) nums.push(n);
    });
    var range = assignedRange();
    var outside = entries.filter(function (e) {
      var n = pointNumeric(e.point);
      return !!(range && n !== null && (n < range.start || n > range.end));
    });
    return {
      count: entries.length,
      usedStart: nums.length ? Math.min.apply(null, nums) : null,
      usedEnd: nums.length ? Math.max.apply(null, nums) : null,
      outside: outside,
      duplicates: dups,
      entries: entries
    };
  }
  function formatPointRangeLine() {
    var h = state.header || {};
    var assigned = (h.pointStart || h.pointEnd)
      ? (pointKey(h.pointStart) || "—") + "–" + (pointKey(h.pointEnd) || "—")
      : "not assigned";
    var st = usedPointStats();
    var used = st.usedStart !== null
      ? st.usedStart + "–" + st.usedEnd + " (" + st.count + " point" + (st.count === 1 ? "" : "s") + ")"
      : (st.count ? st.count + " point" + (st.count === 1 ? "" : "s") + " (non-numeric)" : "none yet");
    return "Assigned " + assigned + " · Used " + used;
  }
  function updatePointRangeDisplay() {
    var usedEl = $("pointRangeUsed");
    var warnEl = $("pointRangeWarn");
    if (!usedEl && !warnEl) return;
    var st = usedPointStats();
    if (usedEl) {
      usedEl.textContent = st.usedStart !== null
        ? (st.usedStart + "–" + st.usedEnd + "  (" + st.count + " logged or imported)")
        : (st.count ? st.count + " logged or imported (no numeric range)" : "None yet — computed from logged and imported points");
    }
    if (!warnEl) return;
    var msgs = [];
    if (st.outside.length) {
      var sample = st.outside.slice(0, 6).map(function (e) { return e.point; }).join(", ");
      msgs.push(st.outside.length + " point" + (st.outside.length === 1 ? "" : "s") + " outside the assigned range: " + sample + (st.outside.length > 6 ? "…" : ""));
    }
    if (st.duplicates.length) {
      var ds = st.duplicates.slice(0, 6).map(function (e) { return e.point; }).join(", ");
      msgs.push("Duplicate point number" + (st.duplicates.length === 1 ? "" : "s") + ": " + ds + (st.duplicates.length > 6 ? "…" : ""));
    }
    if (assignedRange() === null && (state.header.pointStart || state.header.pointEnd)) {
      msgs.push("Assigned start and end are both needed to check the range.");
    }
    warnEl.textContent = msgs.join("  ");
    warnEl.classList.toggle("hidden", !msgs.length);
  }
  function checkPointNumber(pt, skipEventId) {
    var key = pointKey(pt);
    var result = { key: key, outside: false, duplicate: false, messages: [] };
    if (!key) return result;
    var n = pointNumeric(key);
    var range = assignedRange();
    if (range && n !== null && (n < range.start || n > range.end)) {
      result.outside = true;
      result.messages.push("Point " + key + " is outside the assigned range " + range.start + "–" + range.end + ".");
    }
    var skip = skipEventId || "";
    var hits = collectPointEntries().filter(function (e) {
      if (e.point.toLowerCase() !== key.toLowerCase() || e.eventId === skip) return false;
      /* v51: a point also sitting in the day's point list is not a duplicate entry of itself */
      if (e.source === "imported" && skip) {
        var self = (state.events || []).filter(function (ev) { return ev.id === skip; })[0];
        if (self && eventPoint(self).toLowerCase() === key.toLowerCase()) return false;
      }
      return true;
    });
    if (hits.length) {
      result.duplicate = true;
      var srcLab = String(hits[0].source || "");
      if (/^imported/i.test(srcLab)) srcLab = "point list";
      result.messages.push("Point " + key + " already exists" + (srcLab ? " (" + srcLab + ")" : "") + ".");
    }
    return result;
  }
  function warnIfPointIssue(pt, skipEventId) {
    var r = checkPointNumber(pt, skipEventId);
    if (r.messages.length) toast(r.messages.join(" "));
    updatePointRangeDisplay();
    return r;
  }

  function typeLabel(type) {
    var found = EVENT_TYPES.filter(function (t) { return t.id === type; })[0];
    if (found) return found.label;
    if (type === "gnss_base") return "GNSS base setup";
    if (type === "network_rtk") return "Network RTK setup";
    if (type === "ts_setup") return "Total station setup";
    if (type === "photo") return "Photo";
    if (type === "jxl") return "Note";
    if (type === "field_collection") return "Field collection";
    if (type === "stake_point") return "Stake point";
    if (type === "stakeout") return "Stakeout";
    if (type === "point_range") return "Point range";
    if (type === "rod_height") return "Rod / prism height";
    if (type === "calibration") return "Calibration";
    return type || "Event";
  }
  function eventPoint(ev) {
    if (!ev) return "";
    var f = ev.fields || {};
    return pointKey(ev.pointNo || f.pointNo || f.pt || f.point || f.station || f.occupied);
  }
  function eventTime(ev) { return ev.time || ev.ts || ""; }
  /* v51: order by the entry's date, then its time. A controller job can span several days; sorting by clock time
     alone put the next morning's setups before the previous afternoon's shots. Ties keep stored order (stable sort). */
  function eventSortKey(ev) {
    var d = new Date((ev && ev.ts) || "");
    var day = "";
    if (!isNaN(d.getTime())) day = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    return day + " " + String(eventTime(ev));
  }

  function renderMoreLog() {
    var root = $("moreLog");
    if (!root) return;
    root.innerHTML = EVENT_TYPES.map(function (t) {
      return '<button type="button" class="btn" data-newtype="' + esc(t.id) + '">' + esc(t.label) + "</button>";
    }).join("");
    root.querySelectorAll("[data-newtype]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var t = btn.getAttribute("data-newtype");
        if (t === "sketch") openSketch();
        else if (t === "bs_check") openBsCheck();
        else openEventEditor({ type: t });
      });
    });
  }
  function renderTimeline() {
    var root = $("timeline");
    if (!root) return;
    var all = (state.events || []).slice().sort(function (a, b) {
      return eventSortKey(a).localeCompare(eventSortKey(b));
    });
    var sketches = all.filter(function (e) { return e.type === "sketch"; });
    var evs = all.filter(function (e) { return e.type !== "sketch"; });
    if (!evs.length && !sketches.length) {
      root.innerHTML = '<p class="hint">No entries yet. Use Field Action to log a setup, collection, stake, photo, or note.</p>';
      updatePointRangeDisplay();
      updateImportSummary();
      return;
    }
    if (!evs.length) root.innerHTML = '<p class="hint">No entries yet.</p>';
    else root.innerHTML = evs.map(function (ev) {
      var pt = eventPoint(ev);
      var chk = pt ? checkPointNumber(pt, ev.id) : { outside: ev.warnOutside, duplicate: ev.warnDuplicate, messages: [] };
      var warn = (chk.outside || chk.duplicate || ev.warnOutside || ev.warnDuplicate)
        ? '<div class="point-chip-warn">' + esc((chk.messages && chk.messages.join(" ")) || "Point-number warning") + "</div>"
        : "";
      var st = ev.status ? '<span class="badge ' + esc(ev.status) + '">' + esc(ev.status) + "</span>" : "";
      var detail = eventDetails(ev);
      return '<article class="event" data-eid="' + esc(ev.id) + '"><header>' + '<strong>' + esc(eventLabel(ev)) + "</strong>" +
        (pt ? " · pt " + esc(pt) : "") + " " + st +
        '<span class="when">' + esc(ev.time || "") + '</span></header>' +
        (detail ? "<p>" + esc(detail) + "</p>" : "") +
        '<p>' + esc(stripImportMarker(ev.notes || ev.title || "")) + "</p>" + warn +
        '<div class="actions"><button type="button" class="btn btn-sm" data-edit>Edit</button><button type="button" class="btn btn-sm" data-del>Delete</button></div></article>';
    }).join("");
    if (sketches.length) {
      root.innerHTML += '<p class="log-group">Sketches (' + sketches.length + ')</p>' + sketches.map(function (ev) {
        return '<article class="event" data-eid="' + esc(ev.id) + '"><header><strong>' + esc(ev.notes || "Sketch") + '</strong><span class="when">' + esc(ev.time || "") + '</span></header>' +
          '<p class="hint" style="margin:2px 0">Tap to open in the sketch editor. Sketches print at the end of the Field Book.</p>' +
          '<div class="actions"><button type="button" class="btn btn-sm" data-edit>Edit</button>' + (ev.fields && ev.fields.sketchPick ? '<button type="button" class="btn btn-sm" data-chpts>Change points</button>' : "") + '<button type="button" class="btn btn-sm" data-del>Delete</button></div></article>';
      }).join("");
    }
    root.querySelectorAll("[data-eid]").forEach(function (art) {
      /* v64: tap the entry itself to open it (Edit / Delete buttons still work) */
      art.addEventListener("click", function (e) {
        if (e.target.closest && e.target.closest("button")) return;
        var ev0 = state.events.filter(function (x) { return x.id === art.getAttribute("data-eid"); })[0];
        if (ev0) editEvent(ev0);
      });
      var ev = state.events.filter(function (e) { return e.id === art.getAttribute("data-eid"); })[0];
      var edit = art.querySelector("[data-edit]");
      var del = art.querySelector("[data-del]");
      if (edit) edit.addEventListener("click", function () { if (ev) editEvent(ev); });
      var chp = art.querySelector("[data-chpts]");
      if (chp) chp.addEventListener("click", function () { if (ev) changeSketchPoints(ev); });
      if (del) del.addEventListener("click", function () {
        if (!ev) return;
        var isSetup = ev.type === "ts_setup" || ev.type === "gnss_base" || ev.type === "network_rtk";
        if (isSetup) { deleteSetup(ev); return; }
        if (!confirm(ev.type === "sketch" ? "Delete this sketch?" : "Delete this entry?")) return;
        var idx = state.events.indexOf(ev);
        if (idx < 0) return;
        var removed = state.events[idx];
        state.events.splice(idx, 1);
        /* the photo / sketch file is kept so Undo can restore the entry */
        saveNow(); renderTimeline();
        undoToast(removed.type === "sketch" ? "Sketch deleted" : "Entry deleted", function () {
          if (state.events.some(function (e) { return e.id === removed.id; })) return;
          state.events.splice(Math.min(idx, state.events.length), 0, removed);
          saveNow(); renderTimeline(); toast("Restored");
        });
      });
    });
    updatePointRangeDisplay();
    updateImportSummary();
  }
  /* v55: one way to open any saved entry for editing (the Edit button on the log, the Today's setups list, a tap in the book) */
  function editEvent(ev) {
    if (!ev) return;
    if (ev.type === "gnss_base") openGnss(ev);
    else if (ev.type === "network_rtk") openNetwork(ev);
    else if (ev.type === "ts_setup") openTs(ev);
    else if (ev.type === "calibration") openCalibration(ev);
    else if (ev.type === "photo") openPhoto(ev);
    else if (ev.type === "sketch") openSketch(ev);
    else if (ev.type === "bs_check" || ev.type === "rover_check") openBsCheck(ev);
    else if (ev.type === "field_collection") openCollection(ev);
    else if (ev.type === "stake_point") openStake(ev);
    else if (ev.type === "stakeout") openStakeout(ev);
    else if (ev.type === "point_range") openPointRange(ev);
    else if (ev.type === "rod_height") openRodHeight(ev);
    else if (ev.type === "point_log" && !ev.importedFrom && !(ev.fields && ev.fields.sessionId)) openMeasurePoint(ev);
    else openEventEditor(ev);
  }
  function editFromBook(id) {
    var ev = (state && state.events || []).filter(function (e) { return e.id === id; })[0];
    if (!ev) return;
    onBackButton();
    setTimeout(function () { editEvent(ev); }, 180);
  }

  /* local date-time without zone, like the controller timestamps in a JXL (sorting uses the ts date) */
  function localStamp() {
    var d = new Date(), z = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()) + "T" + z(d.getHours()) + ":" + z(d.getMinutes()) + ":" + z(d.getSeconds());
  }
  /* v67: manual rod / prism height entry (Day menu, setup screens). Height is entered in US survey feet like other lengths. */
  function openRodHeight(existing, afterSetup) {
    if (!activeDayId) { toast("Open a day first"); return; }
    var isNew = !existing || !existing.id;
    var ev = existing && existing.id ? existing : { id: uid(), type: "rod_height", time: nowTime(), ts: localStamp(), pointNo: "", notes: "", fields: {} };
    var f = ev.fields || {};
    var kind = f.rodKind || (afterSetup && afterSetup.type === "ts_setup" ? "prism" : "rod");
    if (isNew && !f.rodKind) {
      var setups = (state.events || []).filter(function (e) { return e.type === "ts_setup" || e.type === "gnss_base" || e.type === "network_rtk"; })
        .sort(function (a, b) { return eventSortKey(a).localeCompare(eventSortKey(b)); });
      if (setups.length && setups[setups.length - 1].type === "ts_setup") kind = "prism";
    }
    var hVal = f.height || "";
    openOverlay("Rod / prism height", isNew ? "New entry" : "Edit");
    $("ovBody").innerHTML = '<div class="grid g2">' +
      '<label class="fld"><span>Time</span><input id="rhTime" type="time" value="' + esc(ev.time || nowTime()) + '"></label>' +
      '<label class="fld"><span>For</span><select id="rhKind"><option value="rod"' + (kind === "rod" ? " selected" : "") + '>Rod (GNSS rover)</option><option value="prism"' + (kind === "prism" ? " selected" : "") + '>Prism (total station)</option></select></label>' +
      fieldHtml("rhH", "Height (US ft)", hVal, { ph: "e.g. 6.562", len: true }) +
      '<label class="fld span-row"><span>Measured to</span><input id="rhTo" type="text" value="' + esc(f.measuredTo || "") + '" autocomplete="off" placeholder="e.g. bottom of quick release"></label>' +
      '<div class="span-row" id="rhChips" style="display:flex;flex-wrap:wrap;gap:6px">' + ROD_MEASURED_TO.map(function (m) { return '<button type="button" class="btn btn-sm" data-rh="' + esc(m) + '">' + esc(m) + '</button>'; }).join("") + '</div>' +
      '</div><p class="hint">The height line prints in the Field Book from this entry\'s time until the height changes again.</p>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="rhSave">Save</button>';
    Array.prototype.forEach.call(document.querySelectorAll("#rhChips [data-rh]"), function (b) { b.onclick = function () { $("rhTo").value = b.getAttribute("data-rh"); }; });
    $("rhSave").onclick = function () {
      var hv = String(($("rhH") && $("rhH").value) || "").trim();
      if (!hv || !isFinite(parseFloat(hv))) { toast("Enter the height"); return; }
      var t = $("rhTime").value || ev.time;
      if (t !== ev.time && ev.ts) ev.ts = String(ev.ts).slice(0, 11) + t + String(ev.ts).slice(16);
      ev.time = t;
      ev.type = "rod_height";
      ev.fields = Object.assign({}, ev.fields, { height: hv, measuredTo: String($("rhTo").value || "").trim(), rodKind: $("rhKind").value });
      upsertEvent(ev);
      closeOverlay();
    };
  }
  function openEventEditor(ev) {
    ev = ev || {};
    var isNew = !ev.id;
    var draft = {
      id: ev.id || uid(),
      type: ev.type || "note",
      time: ev.time || nowTime(),
      ts: ev.ts || new Date().toISOString(),
      pointNo: ev.pointNo || (ev.fields && (ev.fields.pointNo || ev.fields.pt)) || "",
      notes: ev.notes || "",
      fields: Object.assign({}, ev.fields || {}),
      importedFrom: ev.importedFrom || ""
    };
    openOverlay(typeLabel(draft.type), isNew ? "New entry" : "Edit");
    var codeVal = draft.fields.code || "";
    $("ovBody").innerHTML =
      '<div class="grid g2">' +
      '<label class="fld"><span>Time</span><input id="evTime" type="time" value="' + esc(draft.time) + '"></label>' +
      '<label class="fld"><span>Point no.</span><input id="evPoint" type="text" value="' + esc(draft.pointNo) + '" autocomplete="off"></label>' +
      (draft.type === "point_log" ? '<label class="fld span-row"><span>Code</span><input id="evCode" type="text" value="' + esc(codeVal) + '" placeholder="From your codebook — none are shipped" list="evCodeList" autocomplete="off"></label>' +
        '<datalist id="evCodeList"></datalist>' : "") +
      '<label class="fld span-row"><span>Notes</span><textarea id="evNotes">' + esc(draft.notes) + "</textarea></label></div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="evSave">Save</button>';
    if ($("evCodeList") && profile && profile.codebook && profile.codebook.codes) {
      $("evCodeList").innerHTML = profile.codebook.codes.map(function (c) {
        var v = c.code || c.id || "";
        return v ? '<option value="' + esc(v) + '">' + esc(c.description || v) + "</option>" : "";
      }).join("");
    }
    $("evSave").onclick = function () {
      draft.time = $("evTime").value;
      draft.pointNo = $("evPoint").value;
      draft.notes = $("evNotes").value;
      if ($("evCode")) draft.fields.code = $("evCode").value;
      var warn = warnIfPointIssue(draft.pointNo, draft.id);
      draft.warnOutside = warn.outside;
      draft.warnDuplicate = warn.duplicate;
      upsertEvent(draft);
      closeOverlay();
    };
  }
  function upsertEvent(ev) {
    if (ev && ev.__quick) delete ev.__quick;
    var i = state.events.findIndex(function (e) { return e.id === ev.id; });
    if (i >= 0) state.events[i] = ev;
    else state.events.push(ev);
    saveNow();
    renderTimeline();
    renderCollectionBar();
  }
  function updateImportSummary() {
    var el = $("importSummary");
    if (!el) return;
    var parts = [];
    if ((state.controlList || []).length) parts.push(state.controlList.length + " control points");
    if ((state.importedPoints || []).length) parts.push(state.importedPoints.length + " imported points");
    if ((state.references || []).length) parts.push(state.references.length + " reference file(s)");
    el.textContent = parts.join(" · ");
  }

  var GNSS_RX = ["R10", "R12", "R12i", "R980"];
  function antennaReceiverFrom(f) {
    f = f || {};
    if (f.antennaReceiver) return String(f.antennaReceiver).trim();
    var a = String(f.antenna || "").trim();
    var r = String(f.receiver || "").trim();
    if (a && r && a !== r) return a + " / " + r;
    return a || r || "";
  }
  function antennaReceiverHtml(current) {
    var cur = String(current || "").trim();
    var known = GNSS_RX.indexOf(cur) >= 0;
    var opts = ['<option value="">Select\u2026</option>'];
    GNSS_RX.forEach(function (opt) {
      opts.push('<option value="' + esc(opt) + '"' + (cur === opt ? " selected" : "") + ">" + esc(opt) + "</option>");
    });
    opts.push('<option value="__other__"' + (cur && !known ? " selected" : "") + ">Other</option>");
    return '<label class="fld span-row"><span>Antenna / Receiver</span><select id="gAntRx">' + opts.join("") + "</select></label>" +
      '<label class="fld span-row' + (cur && !known ? "" : " hidden") + '" id="gAntRxOtherWrap"><span>Other antenna / receiver</span>' +
      '<input id="gAntRxOther" type="text" value="' + esc(known ? "" : cur) + '" placeholder="Type the model" autocomplete="off"></label>';
  }
  function bindAntennaReceiver() {
    if (!$("gAntRx")) return;
    $("gAntRx").addEventListener("change", function () {
      var other = $("gAntRx").value === "__other__";
      if ($("gAntRxOtherWrap")) $("gAntRxOtherWrap").classList.toggle("hidden", !other);
      if (other && $("gAntRxOther")) $("gAntRxOther").focus();
    });
  }
  function readAntennaReceiver() {
    var sel = $("gAntRx") ? $("gAntRx").value : "";
    if (sel === "__other__") return ($("gAntRxOther") && $("gAntRxOther").value.trim()) || "";
    return sel || "";
  }
  var DELTA_FIELD_IDS = { bDN: 1, bDE: 1, bDV: 1, bDH: 1, nChkDN: 1, nChkDE: 1, nChkDZ: 1 };
  var LEN_FIELD_IDS = {
    gHt: 1, tHI: 1, tHT: 1, skCf: 1, skDN: 1, skDE: 1, skDSta: 1, skDOff: 1,
    bTol: 1, bHdO: 1, bHdR: 1, bElO: 1, bElR: 1, bNO: 1, bNR: 1, bEO: 1, bER: 1
  };
  function fieldHtml(id, label, value, opts) {
    opts = opts || {};
    var typ = opts.type || "text";
    var isLen = typ === "text" && (opts.len || LEN_FIELD_IDS[id]);
    /* v66: forms edit lengths in US survey feet; a controller metre value is shown converted */
    if (isLen || DELTA_FIELD_IDS[id]) value = dispLen(value, { bareSrc: "us-ft" });
    var listId = opts.suggestions && opts.suggestions.length ? (id + "List") : (opts.list || "");
    var extra = (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : "") +
      (listId ? ' list="' + listId + '"' : "") +
      ' autocomplete="off"' +
      (isLen ? ' data-len="3" inputmode="text" autocapitalize="off" spellcheck="false" enterkeyhint="next"' : "");
    if (isLen && !opts.ph) extra += ' placeholder="ft, or 2m / 15cm / 6in"';
    var control = typ === "textarea"
      ? '<textarea id="' + id + '"' + (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : "") + ">" + esc(value || "") + "</textarea>"
      : '<input id="' + id + '" type="' + typ + '" value="' + esc(value || "") + '"' + extra + ">";
    var list = "";
    if (opts.suggestions && opts.suggestions.length) {
      list = '<datalist id="' + listId + '">' + opts.suggestions.map(function (opt) {
        return '<option value="' + esc(opt) + '"></option>';
      }).join("") + "</datalist>";
    }
    return '<label class="fld' + (opts.span ? " span-row" : "") + '"><span>' + esc(label) + "</span>" + control + list + "</label>";
  }
  function addRodHeightButton(setup) {
    if (!setup || setup.__quick || !$("ovFoot")) return;
    $("ovFoot").insertAdjacentHTML("afterbegin", '<button type="button" class="btn" id="suRodH">Add rod height</button>');
    $("suRodH").onclick = function () { fromPicker(function () { editEvent(setup); }, function () { openRodHeight(null, setup); }); };
  }
  function openGnss(existing) {
    var ev = existing || { id: uid(), type: "gnss_base", time: nowTime(), ts: new Date().toISOString(), fields: {} };
    var f = ev.fields || {};
    openOverlay("GNSS base setup", existing && !existing.__quick ? "Edit" : "New");
    $("ovBody").innerHTML = '<div class="grid g2">' +
      fieldHtml("gTime", "Time", ev.time, { type: "time" }) +
      fieldHtml("gPt", "Point / control used", ev.pointNo || f.occupied || f.station, { ph: "Point number", list: "ctrlList" }) +
      antennaReceiverHtml(antennaReceiverFrom(f)) +
      fieldHtml("gHt", "Antenna / instrument height (sFt)", f.height, { ph: "Leave blank if not measured" }) +
      fieldHtml("gStart", "Session start", f.sessionStart, { type: "time" }) +
      fieldHtml("gEnd", "Session end", f.sessionEnd, { type: "time" }) +
      fieldHtml("gNotes", "Notes", ev.notes, { span: true, type: "textarea" }) +
      "</div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="gSave">Save setup</button>';
    if (existing && !existing.__quick) addDeleteSetupButton(ev);
    addRodHeightButton(ev);
    bindAntennaReceiver();
    $("gSave").onclick = function () {
      ev.time = $("gTime").value;
      ev.pointNo = $("gPt").value;
      ev.notes = $("gNotes").value;
      var ant = readAntennaReceiver();
      ev.fields = ev.fields || {};
      ev.fields.occupied = ev.pointNo;
      ev.fields.station = ev.pointNo;
      ev.fields.antennaReceiver = ant;
      ev.fields.antenna = ant;
      ev.fields.height = $("gHt").value;
      ev.fields.sessionStart = $("gStart").value;
      ev.fields.sessionEnd = $("gEnd").value;
      ev.type = "gnss_base";
      var warn = warnIfPointIssue(ev.pointNo, ev.id);
      ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
      setCurrentPoint(ev.pointNo);
      markControlUsed(ev.pointNo, ev);
      upsertEvent(ev); closeOverlay();
    };
  }
  function gnssSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    var ant = antennaReceiverFrom(f);
    if (ant) parts.push("Antenna / Receiver " + ant);
    if (f.height) parts.push("Height " + dispLen(f.height, { label: true }) + (f.heightMethod ? " (" + f.heightMethod + ")" : ""));
    else if (f.heightMethod) parts.push("Height method " + f.heightMethod);
    if (f.sessionStart || f.sessionEnd) parts.push("Session " + (f.sessionStart || "\u2014") + "\u2013" + (f.sessionEnd || "\u2014"));
    return parts.join(" \u00b7 ");
  }
  var TS_HI_METHODS = ["True height", "Bottom of notch"];
  function tsHiMethodSelect(current) {
    var cur = String(current || "").trim();
    var opts = ['<option value="">Select\u2026</option>'];
    TS_HI_METHODS.forEach(function (opt) {
      opts.push('<option value="' + esc(opt) + '"' + (cur === opt ? " selected" : "") + ">" + esc(opt) + "</option>");
    });
    if (cur && TS_HI_METHODS.indexOf(cur) < 0) {
      opts.push('<option value="' + esc(cur) + '" selected>' + esc(cur) + "</option>");
    }
    return '<label class="fld"><span>HI method</span><select id="tHIMethod">' + opts.join("") + "</select></label>";
  }
  function emptyResiduals() {
    return {
      horizontal: { obs: "", residual: "" },
      vertical: { obs: "", residual: "" },
      distance: { obs: "", residual: "" }
    };
  }
  function residualsFrom(ev) {
    var src = (ev && ev.fields && ev.fields.residuals) || (ev && ev.residuals) || {};
    var out = emptyResiduals();
    ["horizontal", "vertical", "distance"].forEach(function (k) {
      var r = src[k] || {};
      out[k].obs = r.obs || r.observed || "";
      out[k].residual = r.residual || r.res || "";
    });
    return out;
  }
  function residualsHtml(res) {
    function row(key, label) {
      var r = res[key] || {};
      return "<tr><th>" + label + "</th>" +
        '<td><input id="r' + key + 'Res" type="text" data-len="3" autocapitalize="off" spellcheck="false" value="' + esc(dispLen(r.residual || "")) + '" placeholder="e.g. -0.012" autocomplete="off"></td></tr>';
    }
    return '<h2>Backsight residuals</h2><p class="hint">Known \u2212 measured, signed (for example -0.012). Printed as \u0394H. DIST / \u0394V. DIST beside the backsight. Nothing is calculated or filled in.</p>' +
      '<table class="resid-table"><thead><tr><th></th><th>Residual</th></tr></thead><tbody>' +
      row("horizontal", "Horizontal") + row("vertical", "Vertical") +
      "</tbody></table>";
  }
  function readResiduals(prev) {
    var keep = residualsFrom({ fields: { residuals: prev } });
    function val(id) { return $(id) ? String($(id).value || "").trim() : ""; }
    return {
      horizontal: { obs: keep.horizontal.obs, residual: val("rhorizontalRes") },
      vertical: { obs: keep.vertical.obs, residual: val("rverticalRes") },
      distance: { obs: keep.distance.obs, residual: keep.distance.residual }
    };
  }
  function residualsSummary(res) {
    res = res || {};
    var parts = [];
    [["horizontal", "H"], ["vertical", "V"]].forEach(function (pair) {
      var r = res[pair[0]] || {};
      if (r.residual) parts.push(pair[1] + " " + duDelta(r.residual));
    });
    var d = (res.distance || {}).residual;
    if (d) parts.push("D " + duDelta(d));
    return parts.join(" \u00b7 ");
  }
  function tsSummary(ev) {
    var f = (ev && ev.fields) || {};
    var parts = [];
    if (f.hi) parts.push("HI " + dispLen(f.hi, { label: true }) + (f.hiMethod ? " (" + f.hiMethod + ")" : ""));
    else if (f.hiMethod) parts.push("HI method " + f.hiMethod);
    if (f.bsPt) parts.push("BS " + f.bsPt);
    if (f.ht) parts.push("HR " + dispLen(f.ht, { label: true }) + (f.htMethod ? " (" + f.htMethod + ")" : ""));
    else if (f.htMethod) parts.push("HR method " + f.htMethod);
    var rs = residualsSummary(f.residuals || ev.residuals);
    if (rs) parts.push(rs);
    return parts.join(" \u00b7 ");
  }
  function openTs(existing) {
    var ev = existing || { id: uid(), type: "ts_setup", time: nowTime(), ts: new Date().toISOString(), fields: {} };
    var f = ev.fields || {};
    var res = residualsFrom(ev);
    openOverlay("Total station setup", existing && !existing.__quick ? "Edit" : "New");
    $("ovBody").innerHTML = '<div class="grid g2">' +
      fieldHtml("tOcc", "Occupied point", ev.pointNo || f.occupied, { list: "ctrlList" }) +
      fieldHtml("tBs", "Backsight point", f.bsPt, { list: "ctrlList" }) +
      fieldHtml("tHI", "Instrument height (HI) (sFt)", f.hi, { ph: "Leave blank if not measured" }) +
      tsHiMethodSelect(f.hiMethod) +
      fieldHtml("tHT", "HR / target height (sFt)", f.ht) +
      fieldHtml("tHTMethod", "HR / target method", f.htMethod) +
      "</div>" + residualsHtml(res) +
      fieldHtml("tNotes", "Notes", ev.notes, { span: true, type: "textarea" });
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="tSave">Save setup</button>';
    if (existing && !existing.__quick) addDeleteSetupButton(ev);
    addRodHeightButton(ev);
    $("tSave").onclick = function () {
      ev.pointNo = $("tOcc").value;
      ev.notes = $("tNotes").value;
      ev.fields = ev.fields || {};
      ev.fields.occupied = ev.pointNo;
      ev.fields.hi = $("tHI").value;
      ev.fields.hiMethod = $("tHIMethod").value;
      ev.fields.bsPt = $("tBs").value;
      ev.fields.ht = $("tHT").value;
      ev.fields.htMethod = $("tHTMethod").value;
      ev.fields.residuals = readResiduals(ev.fields.residuals);
      ev.type = "ts_setup";
      var warn = warnIfPointIssue(ev.pointNo, ev.id);
      ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
      if ($("tBs").value) warnIfPointIssue($("tBs").value, ev.id);
      setCurrentPoint(ev.pointNo);
      markControlUsed(ev.pointNo, ev);
      markControlUsed($("tBs").value, ev);
      upsertEvent(ev); closeOverlay();
    };
  }

  function photoPattern() {
    return (profile && profile.photo && profile.photo.filenamePattern) || "{pointNo}_{n}.jpg";
  }
  function photoSuffix() {
    return (profile && profile.photo && profile.photo.multiSuffix) || "_{n}";
  }
  function formatStamp(d) {
    function p(n) { return String(n).padStart(2, "0"); }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }
  function usedPhotoNames(existingNames) {
    var used = {};
    (existingNames || []).forEach(function (n) { used[String(n).toLowerCase()] = true; });
    (state.events || []).forEach(function (e) { if (e.filename) used[String(e.filename).toLowerCase()] = true; });
    return used;
  }
  var PHOTO_MAX_EDGE = 2048;
  var PHOTO_JPEG_QUALITY = 0.8;
  var LOOK_POINTS = [
    { id: "N", short: "N", words: "North" },
    { id: "NE", short: "NE", words: "Northeast" },
    { id: "E", short: "E", words: "East" },
    { id: "SE", short: "SE", words: "Southeast" },
    { id: "S", short: "S", words: "South" },
    { id: "SW", short: "SW", words: "Southwest" },
    { id: "W", short: "W", words: "West" },
    { id: "NW", short: "NW", words: "Northwest" }
  ];
  function lookFromHeading(deg) {
    if (deg == null || !isFinite(Number(deg))) return null;
    var d = ((Number(deg) % 360) + 360) % 360;
    return LOOK_POINTS[Math.round(d / 45) % 8];
  }
  function lookById(id) {
    var found = null;
    LOOK_POINTS.forEach(function (p) { if (p.id === id) found = p; });
    return found;
  }
  function lookingLine(look) {
    var p = typeof look === "string" ? lookById(look) : look;
    return p ? ("Looking " + p.words) : "";
  }
  function lastUsedPointNo() {
    if (state.currentPoint) return String(state.currentPoint);
    var evs = state.events || [];
    for (var i = evs.length - 1; i >= 0; i--) {
      var ev = evs[i];
      if (ev && ev.type === "point_range") continue;
      if (ev && ev.pointNo && !/^\d+\s*-\s*\d+$/.test(String(ev.pointNo))) return String(ev.pointNo);
      if (ev && ev.type === "sketch" && ev.fields && Array.isArray(ev.fields.sketchObjects)) {
        var objs = ev.fields.sketchObjects;
        for (var j = objs.length - 1; j >= 0; j--) {
          if (objs[j] && objs[j].pointNo) return String(objs[j].pointNo);
        }
      }
    }
    return "";
  }
  var compassPermission = "";
  function requestCompassPermission() {
    if (typeof DeviceOrientationEvent === "undefined" || typeof DeviceOrientationEvent.requestPermission !== "function") {
      return Promise.resolve("granted");
    }
    if (compassPermission === "granted" || compassPermission === "denied") return Promise.resolve(compassPermission);
    return DeviceOrientationEvent.requestPermission().then(function (s) {
      compassPermission = s || "denied";
      return compassPermission;
    }).catch(function () { compassPermission = "denied"; return "denied"; });
  }
  function readCompassHeading() {
    return new Promise(function (resolve) {
      var finished = false;
      function done(val) {
        if (finished) return;
        finished = true;
        window.removeEventListener("deviceorientationabsolute", onOri);
        window.removeEventListener("deviceorientation", onOri);
        resolve(val || null);
      }
      function onOri(e) {
        if (!e) return;
        var deg = null;
        if (e.webkitCompassHeading != null && isFinite(e.webkitCompassHeading)) deg = Number(e.webkitCompassHeading);
        else if (e.absolute && e.alpha != null && isFinite(e.alpha)) deg = (360 - Number(e.alpha)) % 360;
        if (deg != null && isFinite(deg)) done({ deg: ((deg % 360) + 360) % 360, source: "compass" });
      }
      requestCompassPermission().then(function (perm) {
        if (perm !== "granted") { done(null); return; }
        window.addEventListener("deviceorientationabsolute", onOri, true);
        window.addEventListener("deviceorientation", onOri, true);
        setTimeout(function () { done(null); }, 1200);
      });
    });
  }
  function lookChipsHtml(selected, opts) {
    opts = opts || {};
    var hint = opts.ask
      ? "Which way is the photo looking? Tap a direction, or skip — nothing is filled in for you."
      : "View direction — from the compass when available, or tap to set or correct. Skip leaves it blank.";
    var html = '<div class="look-row" id="' + (opts.id || "lookRow") + '">';
    html += '<p class="hint look-hint" style="margin:0 0 6px">' + hint + "</p>";
    html += '<div class="look-chips">';
    LOOK_POINTS.forEach(function (p) {
      html += '<button type="button" class="btn look-chip' + (selected === p.id ? " on" : "") + '" data-look="' + p.id + '">' + p.short + "</button>";
    });
    html += '<button type="button" class="btn look-chip look-skip' + (!selected ? " on" : "") + '" data-look="">Skip</button>';
    html += "</div></div>";
    return html;
  }
  function bindLookChips(rootId, onChange) {
    var el = typeof rootId === "string" ? $(rootId) : rootId;
    if (!el) return;
    el.querySelectorAll("[data-look]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-look") || "";
        el.querySelectorAll("[data-look]").forEach(function (x) {
          x.classList.toggle("on", (x.getAttribute("data-look") || "") === id);
        });
        onChange(id ? lookById(id) : null, "user");
      });
    });
  }
  function downscaleImage(img, maxEdge) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    maxEdge = maxEdge || PHOTO_MAX_EDGE;
    var scale = Math.max(iw, ih) > maxEdge ? maxEdge / Math.max(iw, ih) : 1;
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(iw * scale));
    canvas.height = Math.max(1, Math.round(ih * scale));
    var ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  /* v54: take the phone's photo file (a 12 MP JPEG is about 48 MB decoded) straight to a
     2048 px JPEG. No base64 of the original, bitmap released right after. Returns {blob, dataUrl}. */
  function preparePhotoFile(file, opts) {
    var wantUrl = !(opts && opts.dataUrl === false);
    function fromDrawable(src) {
      var canvas = downscaleImage(src);
      if (src.close) { try { src.close(); } catch (e) {} }
      return canvasToJpeg(canvas, null, { dataUrl: wantUrl });
    }
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(file, { imageOrientation: "from-image" }).then(fromDrawable, function () {
        return loadImage(file).then(fromDrawable);
      });
    }
    return loadImage(file).then(fromDrawable);
  }
  function prepareCapturedDataUrl(src) {
    return loadImage(src).then(function (img) { return canvasToJpeg(downscaleImage(img)); });
  }
  /* ---- v54: keep the browser from evicting photos, and the optional copy to the phone ---- */
  var PHONE_COPY_KEY = "fn-photo-to-phone-v1";
  var PHONE_DIR_KEY = "photo-save-dir-v1";
  function requestPersistentStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        return navigator.storage.persisted().then(function (already) {
          return already || navigator.storage.persist();
        }).catch(function () { return false; });
      }
    } catch (e) {}
    return Promise.resolve(false);
  }
  function phoneCopyOn() {
    try { return localStorage.getItem(PHONE_COPY_KEY) === "1"; } catch (e) { return false; }
  }
  function setPhoneCopyOn(on) {
    try { localStorage.setItem(PHONE_COPY_KEY, on ? "1" : "0"); } catch (e) {}
  }
  function folderPickerAvailable() { return typeof window.showDirectoryPicker === "function"; }
  function getPhoneDir() {
    return FNIdb.kvGet(PHONE_DIR_KEY).then(function (h) { return h || null; }).catch(function () { return null; });
  }
  function pickPhoneDir() {
    if (!folderPickerAvailable()) return Promise.reject(new Error("unsupported"));
    function pick(opts) { return window.showDirectoryPicker(opts); }
    return pick({ id: "fn-photos", mode: "readwrite", startIn: "pictures" }).catch(function (err) {
      if (err && err.name === "AbortError") throw err;
      return pick({ mode: "readwrite" });
    }).then(function (h) {
      return FNIdb.kvSet(PHONE_DIR_KEY, h).then(function () { return h; });
    });
  }
  function dirPermission(dir) {
    if (!dir.queryPermission) return Promise.resolve(true);
    return dir.queryPermission({ mode: "readwrite" }).then(function (st) {
      if (st === "granted") return true;
      return dir.requestPermission({ mode: "readwrite" }).then(function (r) { return r === "granted"; });
    });
  }
  function uniqueNameInDir(dir, name) {
    var m = /^(.*?)(\.[^.]+)?$/.exec(name), base = m[1], ext = m[2] || "";
    function tryName(i) {
      var n = i === 1 ? name : base + "-" + i + ext;
      return dir.getFileHandle(n).then(function () { return i < 99 ? tryName(i + 1) : n; }, function () { return n; });
    }
    return tryName(1);
  }
  function writeBlobToDir(dir, blob, name) {
    return dirPermission(dir).then(function (ok) {
      if (!ok) { var e = new Error("permission"); e.name = "NotAllowedError"; throw e; }
      return uniqueNameInDir(dir, name);
    }).then(function (n) {
      return dir.getFileHandle(n, { create: true }).then(function (fh) {
        return fh.createWritable();
      }).then(function (w) {
        return w.write(blob).then(function () { return w.close(); });
      }).then(function () { return n; });
    });
  }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 4000);
  }
  /* Never rejects: a failed copy must not undo or block the in-app save. */
  function savePhotoCopies(list) {
    list = (list || []).filter(function (x) { return x && x.blob && x.name; });
    if (!list.length || !phoneCopyOn()) return Promise.resolve();
    return getPhoneDir().then(function (dir) {
      var wrote = 0, viaDownload = 0, folderFailed = false, chain = Promise.resolve();
      list.forEach(function (item) {
        chain = chain.then(function () {
          if (dir && !folderFailed) {
            return writeBlobToDir(dir, item.blob, item.name).then(function () { wrote++; }, function (err) {
              console.warn("folder write failed", err);
              folderFailed = true;
              downloadBlob(item.blob, item.name); viaDownload++;
              return new Promise(function (r) { setTimeout(r, 350); });
            });
          }
          downloadBlob(item.blob, item.name); viaDownload++;
          return new Promise(function (r) { setTimeout(r, 350); });
        });
      });
      return chain.then(function () {
        var n = wrote + viaDownload;
        var what = n === 1 ? "1 photo" : n + " photos";
        if (folderFailed) toast("Saved in the app. The phone folder was not available, so " + what + " went to Downloads instead.");
        else if (wrote) toast("Also saved " + what + " to " + (dir && dir.name ? "the folder \u201c" + dir.name + "\u201d" : "the phone"));
        else toast("Also saved " + what + " to Downloads");
      });
    }).catch(function (err) {
      console.warn("phone copy failed", err);
      toast("Saved in the app. The extra copy to the phone did not work.");
    });
  }
  function photoCopyHintText(dirName) {
    if (folderPickerAvailable()) {
      return dirName
        ? "Photos are also written to the folder \u201c" + dirName + "\u201d each time you save. Tap Change folder to pick a different one."
        : "Pick a folder once (you can make a new one, for example Pictures \u2192 FieldNotes) and each saved photo is also written there with its normal name. If you skip the folder, copies go to Downloads.";
    }
    return "This browser cannot write to a folder you pick, so each saved photo is also downloaded to the phone's Downloads folder (it shows in Files and usually in the Gallery under Downloads). Chrome may ask once to allow multiple downloads \u2014 tap Allow.";
  }

  /* v69: app-generated recovery text ("Recovered photo file <name>") is not a field event and never prints in the field notes */
  function isRecoveryNoteLine(s) { return /^recovered photo file\b/i.test(String(s || "").trim()); }
  function fieldNotesText(notes) {
    return String(notes || "").split(/\n/).filter(function (ln) { return !isRecoveryNoteLine(ln); }).join("\n").trim();
  }
  function baseUserNotes(notes) {
    return String(notes || "").split(/\n/).filter(function (line) {
      var s = line.trim();
      if (/^Looking /i.test(s)) return false;
      if (/^Files:/i.test(s)) return false;
      if (/\.jpe?g: Looking /i.test(s)) return false;
      if (isRecoveryNoteLine(s)) return false;
      return true;
    }).join("\n").trim();
  }
  function notesWithLooking(notes, looking, filesLine) {
    var parts = [];
    var base = baseUserNotes(notes);
    if (base) parts.push(base);
    if (looking) parts.push(looking);
    if (filesLine) parts.push(filesLine);
    return parts.join("\n");
  }
  function nextPhotoIndex(pointNo, used) {
    var pt = sanitize(pointNo || "pt") || "pt";
    var i = 1, name;
    do {
      name = (pt + "_" + i + ".jpg").toLowerCase();
      i++;
    } while (used[name] && i < 200);
    return i - 1;
  }
  function buildPhotoName(pointNo, when, existingNames) {
    var job = sanitize(state.header.jobNo || "NOJOB") || "NOJOB";
    var pt = sanitize(pointNo || "pt") || "pt";
    var stamp = formatStamp(when || new Date());
    var used = usedPhotoNames(existingNames);
    var pattern = photoPattern();
    var name;
    if (/\{n\}/.test(pattern) && !/yyyyMMdd/i.test(pattern)) {
      var idx = nextPhotoIndex(pt, used);
      name = pattern.replace("{pointNo}", pt).replace("{jobNo}", job).replace("{n}", String(idx));
    } else {
      name = pattern.replace("{pointNo}", pt).replace("{jobNo}", job).replace("{yyyyMMdd-HHmm}", stamp).replace("{n}", "1");
    }
    if (!/\.jpe?g$/i.test(name)) name += ".jpg";
    if (!used[name.toLowerCase()]) return name;
    var suffix = photoSuffix();
    var i = 2, cand;
    do {
      cand = name.replace(/(\.jpe?g)$/i, suffix.replace("{n}", String(i)) + "$1");
      i++;
    } while (used[cand.toLowerCase()] && i < 200);
    return cand;
  }
  function watermarkFields() {
    return (profile && profile.photo && profile.photo.watermarkFields) || ["jobNo","dateTime","pointNo","code","gps","heading","crew","note"];
  }
  function watermarkLines(meta, opts) {
    opts = opts || {};
    var lines = [];
    var fields = watermarkFields();
    function want(k) { return opts.force || !fields.length || fields.indexOf(k) >= 0; }
    if (want("jobNo") && meta.jobNo) lines.push("Job " + meta.jobNo);
    if (want("dateTime") && meta.dateTime) lines.push(meta.dateTime);
    if ((want("pointNo") || opts.annotate) && meta.pointNo) {
      lines.push(meta.looking ? ("Pt " + meta.pointNo + " · " + meta.looking) : ("Pt " + meta.pointNo));
    } else if (meta.looking && (want("heading") || opts.annotate)) {
      lines.push(meta.looking);
    }
    if ((want("code") || opts.annotate) && meta.code) lines.push(meta.code);
    if ((want("description") || opts.annotate) && meta.description && meta.description !== meta.code) lines.push(meta.description);
    if (want("gps") && meta.gps) lines.push(meta.gps);
    if (want("crew") && meta.crew) lines.push(meta.crew);
    if ((want("note") || opts.annotate) && meta.note) lines.push(meta.note);
    return lines;
  }
  function stampWatermark(ctx, w, h, meta, opts) {
    var lines = watermarkLines(meta, opts);
    if (!lines.length) return 0;
    var pad = Math.max(12, Math.round(w * 0.012));
    var fontSize = Math.max(16, Math.round(w * 0.028));
    ctx.font = "bold " + fontSize + "px sans-serif";
    ctx.textBaseline = "bottom";
    var lineH = fontSize + 6;
    var boxH = lineH * lines.length + pad;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(0, h - boxH, w, boxH);
    ctx.fillStyle = "#fff";
    lines.forEach(function (line, i) {
      ctx.fillText(line, pad, h - boxH + pad / 2 + lineH * (i + 1) - 4, w - pad * 2);
    });
    return boxH;
  }
  function watermarkBarHeight(w, meta, opts) {
    var lines = watermarkLines(meta, opts);
    if (!lines.length) return 0;
    var pad = Math.max(12, Math.round(w * 0.012));
    var fontSize = Math.max(16, Math.round(w * 0.028));
    return (fontSize + 6) * lines.length + pad;
  }
  /* v54: encode once (toBlob) and only build a base64 string when a caller needs one; always
     release the canvas backing store afterwards (Android Chrome keeps big canvases until GC). */
  function freeCanvas(canvas) {
    try { canvas.width = 1; canvas.height = 1; } catch (e) {}
  }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error || new Error("read")); };
      r.readAsDataURL(blob);
    });
  }
  function canvasToJpeg(canvas, quality, opts) {
    var q = quality == null ? PHOTO_JPEG_QUALITY : quality;
    var wantUrl = !(opts && opts.dataUrl === false);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) {
        if (!b) { freeCanvas(canvas); reject(new Error("encode")); return; }
        freeCanvas(canvas);
        if (!wantUrl) { resolve({ blob: b, dataUrl: "" }); return; }
        blobToDataUrl(b).then(function (u) { resolve({ blob: b, dataUrl: u }); }, reject);
      }, "image/jpeg", q);
    });
  }
  function drawWatermark(img, meta, opts) {
    var canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    var ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    stampWatermark(ctx, canvas.width, canvas.height, meta, opts);
    return canvasToJpeg(canvas, null, { dataUrl: false });
  }
  function wrapTextLines(ctx, text, maxW) {
    var words = String(text || "").split(/\s+/).filter(Boolean);
    var lines = [], cur = "";
    words.forEach(function (word) {
      var trial = cur ? cur + " " + word : word;
      if (ctx.measureText(trial).width > maxW && cur) { lines.push(cur); cur = word; }
      else cur = trial;
    });
    if (cur) lines.push(cur);
    return lines.slice(0, 8);
  }
  function drawCoverImage(ctx, img, dx, dy, dw, dh) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var scale = Math.max(dw / iw, dh / ih);
    var sw = dw / scale, sh = dh / scale;
    var sx = (iw - sw) / 2, sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  function cropSource(img, crop) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!crop) return { sx: 0, sy: 0, sw: iw, sh: ih };
    var sx = Math.max(0, Number(crop.x) || 0) * iw;
    var sy = Math.max(0, Number(crop.y) || 0) * ih;
    var sw = Math.max(1, (Number(crop.w) || 1) * iw);
    var sh = Math.max(1, (Number(crop.h) || 1) * ih);
    if (sx + sw > iw) sw = iw - sx;
    if (sy + sh > ih) sh = ih - sy;
    return { sx: sx, sy: sy, sw: Math.max(1, sw), sh: Math.max(1, sh) };
  }
  function insetDestination(w, h, barH, spec, img, crop) {
    var margin = Math.max(12, Math.round(w * 0.018));
    var border = Math.max(3, Math.round(w * 0.0035));
    var src = cropSource(img, crop);
    var aspect = src.sw / src.sh;
    var cw, ch;
    if (spec && spec.widthFrac) {
      cw = Math.round(w * spec.widthFrac);
      ch = Math.round(cw / aspect);
    } else if (spec && spec.area) {
      var area = w * h * spec.area;
      cw = Math.round(Math.sqrt(area * aspect));
      ch = Math.round(cw / aspect);
    } else {
      cw = Math.round(Math.min(w * 0.22, h * 0.28 * aspect));
      ch = Math.round(cw / aspect);
    }
    var maxH = Math.round(h * 0.42);
    if (ch > maxH) { ch = maxH; cw = Math.round(ch * aspect); }
    var x, y;
    if (spec && spec.anchor === "br") {
      x = w - margin - border * 2 - cw;
      y = h - (barH || 0) - margin - border * 2 - ch;
      if (y < margin) y = margin;
    } else {
      x = margin;
      y = margin;
    }
    return { x: x, y: y, w: cw, h: ch, border: border };
  }
  function drawInsetImage(ctx, img, dest, crop) {
    if (!img || !dest) return;
    var b = dest.border || 3;
    var src = cropSource(img, crop);
    ctx.fillStyle = "#fff";
    ctx.fillRect(dest.x, dest.y, dest.w + b * 2, dest.h + b * 2);
    ctx.drawImage(img, src.sx, src.sy, src.sw, src.sh, dest.x + b, dest.y + b, dest.w, dest.h);
  }
  function drawInsetRect(ctx, img, w, h, shape) {
    if (!img) return;
    var spec = { anchor: "tl", widthFrac: shape === "portrait" ? 0.22 : 0.25 };
    var dest = insetDestination(w, h, 0, spec, img, null);
    drawInsetImage(ctx, img, dest, null);
  }
  function drawCommentBox(ctx, w, h, comment, barH) {
    var text = String(comment || "").trim();
    if (!text) return;
    var fontSize = Math.max(16, Math.round(w * 0.026));
    var pad = Math.max(10, Math.round(w * 0.012));
    var margin = Math.max(12, Math.round(w * 0.02));
    var maxW = Math.round(w * 0.38);
    ctx.font = "bold " + fontSize + "px sans-serif";
    var lines = wrapTextLines(ctx, text, maxW - pad * 2);
    var lineH = fontSize + 6;
    var boxW = maxW;
    var boxH = lineH * lines.length + pad * 2;
    var x = w - margin - boxW;
    var y = h - barH - margin - boxH;
    if (y < margin) y = margin;
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    ctx.fillRect(x, y, boxW, boxH);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(2, Math.round(w * 0.003));
    ctx.strokeRect(x + 1, y + 1, boxW - 2, boxH - 2);
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "top";
    ctx.font = "bold " + fontSize + "px sans-serif";
    lines.forEach(function (line, i) {
      ctx.fillText(line, x + pad, y + pad + lineH * i, boxW - pad * 2);
    });
  }
  function composeSetPhoto(baseImg, insets, meta, comment, opts) {
    var canvas = document.createElement("canvas");
    canvas.width = baseImg.naturalWidth || baseImg.width;
    canvas.height = baseImg.naturalHeight || baseImg.height;
    var ctx = canvas.getContext("2d");
    ctx.drawImage(baseImg, 0, 0);
    var barH = watermarkBarHeight(canvas.width, meta, opts);
    (insets || []).forEach(function (item) {
      if (!item || !item.img) return;
      var dest = insetDestination(canvas.width, canvas.height, barH, item, item.img, item.crop);
      drawInsetImage(ctx, item.img, dest, item.crop);
    });
    drawCommentBox(ctx, canvas.width, canvas.height, comment, barH);
    stampWatermark(ctx, canvas.width, canvas.height, meta, opts);
    return canvasToJpeg(canvas, null, { dataUrl: !(opts && opts.blobOnly) });
  }
  function composeGuidedPhoto(baseImg, insetImg, meta, comment, insetShape, opts) {
    var insets = insetImg ? [{ img: insetImg, anchor: "tl", widthFrac: insetShape === "portrait" ? 0.22 : 0.25 }] : [];
    return composeSetPhoto(baseImg, insets, meta, comment, opts);
  }
  function photoStampMeta(src, when, lookId) {
    var gps = "";
    if (src.lat && src.lon) {
      gps = src.lat + ", " + src.lon;
      if (src.gpsAccuracy) gps += " ±" + dispLen(src.gpsAccuracy + " m", { label: true });
    }
    return {
      jobNo: state.header.jobNo || "",
      pointNo: src.pointNo || "",
      dateTime: (when || new Date()).toLocaleString(),
      crew: [state.header.partyChief, state.header.crew].filter(Boolean).join(" · "),
      gps: gps,
      heading: src.heading ? String(src.heading) + (String(src.heading).indexOf("°") >= 0 ? "" : "°") : "",
      looking: lookingLine(lookId || src.lookId),
      code: src.description || src.code || "",
      description: src.description || src.code || "",
      note: baseUserNotes(src.notes || src.note || "")
    };
  }
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = null;
      if (typeof Blob !== "undefined" && src instanceof Blob) { url = URL.createObjectURL(src); }
      function done() { if (url) { try { URL.revokeObjectURL(url); } catch (e) {} url = null; } }
      img.onload = function () {
        /* decode now so the object URL can be revoked without losing the pixels */
        var fin = function () { done(); resolve(img); };
        if (img.decode) img.decode().then(fin, fin); else fin();
      };
      img.onerror = function () { done(); reject(new Error("image")); };
      img.src = url || src;
    });
  }
  function photoMetaFromGuided(draft, when) {
    var gps = "";
    if (draft.lat && draft.lon) {
      gps = draft.lat + ", " + draft.lon;
      if (draft.gpsAccuracy) gps += " \u00b1" + dispLen(draft.gpsAccuracy + " m", { label: true });
    }
    return {
      jobNo: state.header.jobNo || "",
      pointNo: draft.pointNo || "",
      dateTime: (when || new Date()).toLocaleString(),
      crew: [state.header.partyChief, state.header.crew].filter(Boolean).join(" \u00b7 "),
      gps: gps,
      heading: draft.heading ? draft.heading + "\u00b0" : "",
      code: draft.description || "",
      description: draft.description || "",
      note: draft.notes || ""
    };
  }
  var GUIDED_PHOTO = {
    pole: {
      title: "Pole photo",
      type: "pole",
      letters: ["a", "b", "c", "d"],
      steps: [
        { id: "tag", letter: "a", title: "Pole TAG close-up", hint: "Fill the frame with the tag so the number is readable. You can drag a box to clip the tag for the combined photo; the full close-up is still saved.", required: true, crop: true },
        { id: "bottom", letter: "b", title: "Pole BOTTOM", hint: "Photograph the bottom of the pole.", required: true },
        { id: "overall", letter: "c", title: "Complete pole", hint: "Photograph the whole pole.", required: true }
      ],
      composite: {
        id: "combo",
        letter: "d",
        title: "Combined photo",
        base: "overall",
        insets: [
          { from: "tag", anchor: "tl", size: "small", useCrop: true },
          { from: "bottom", anchor: "br", area: 1 / 8 }
        ]
      }
    },
    monument: {
      title: "Monument photo",
      type: "monument",
      letters: ["a", "b", "c"],
      steps: [
        { id: "close", letter: "a", title: "CLOSE-UP", hint: "Fill the frame with the monument so marks are readable.", required: true },
        { id: "overall", letter: "b", title: "Overall, about 10 ft away", hint: "Photograph the monument from about 10 ft away.", required: true }
      ],
      composite: {
        id: "combo",
        letter: "c",
        title: "Combined photo",
        base: "overall",
        insets: [
          { from: "close", anchor: "tl", widthFrac: 0.25 }
        ]
      }
    }
  };
  var guidedDraft = null;
  function eventLabel(ev) {
    var f = (ev && ev.fields) || {};
    if (ev && ev.type === "photo" && (f.photoMode === "pole" || f.photoMode === "monument")) {
      var mode = f.photoMode === "pole" ? "Pole photo" : "Monument photo";
      var part = ev.filename ? " \u2014 " + ev.filename : (f.part ? " \u2014 " + f.part : "");
      return mode + part;
    }
    return typeLabel(ev && ev.type);
  }
  function guidedLetterNames(pointNo, letters, used) {
    used = used || usedPhotoNames();
    var pt = sanitize(pointNo || "pt") || "pt";
    var n = 1, names, clash;
    do {
      var suffix = n === 1 ? "" : "_" + n;
      names = {};
      clash = false;
      (letters || []).forEach(function (letter) {
        names[letter] = pt + letter + suffix + ".jpg";
        if (used[names[letter].toLowerCase()]) clash = true;
      });
      n++;
    } while (clash && n < 200);
    return names;
  }
  function guidedNames(pointNo, mode, used) {
    var cfg = GUIDED_PHOTO[mode];
    return guidedLetterNames(pointNo, cfg && cfg.letters, used);
  }
  function collectGuidedSet(setId) {
    return (state.events || []).filter(function (e) {
      return e.type === "photo" && e.fields && e.fields.setId === setId;
    });
  }
  function normalizeGuidedPart(cfg, ev) {
    var f = (ev && ev.fields) || {};
    var shot = f.shot;
    var part = f.part;
    if (part === "distance") return "overall";
    if (shot) return shot;
    if (cfg.composite && (part === cfg.composite.letter || part === cfg.composite.id)) return cfg.composite.id;
    var found = "";
    (cfg.steps || []).forEach(function (s) {
      if (s.id === part || s.letter === part) found = s.id;
    });
    return found || part || "";
  }
  function openGuidedPhoto(mode, existingSetId) {
    var cfg = GUIDED_PHOTO[mode];
    if (!cfg) return;
    discardPhotoDraftFile(); photoDraft = null;
    var draft = {
      mode: mode,
      setId: existingSetId || uid(),
      pointNo: "",
      description: "",
      notes: "",
      comment: "",
      time: nowTime(),
      ts: new Date().toISOString(),
      stepIndex: -1,
      shots: {},
      events: {},
      retaken: {},
      legacyComposite: false,
      captureFromCam: false
    };
    if (existingSetId) {
      var evs = collectGuidedSet(existingSetId);
      evs.forEach(function (ev) {
        var part = normalizeGuidedPart(cfg, ev);
        if (!part) return;
        draft.events[part] = ev;
        draft.pointNo = draft.pointNo || ev.pointNo || "";
        draft.description = draft.description || ev.code || (ev.fields && ev.fields.description) || "";
        draft.notes = draft.notes || ev.notes || "";
        if (ev.fields && ev.fields.comment) draft.comment = ev.fields.comment;
        draft.lat = draft.lat || ev.lat;
        draft.lon = draft.lon || ev.lon;
        draft.gpsAccuracy = draft.gpsAccuracy || ev.gpsAccuracy;
        draft.time = ev.time || draft.time;
        if (ev.fields && ev.fields.layout !== "v2" && (part === "overall" || part === "combo")) draft.legacyComposite = true;
      });
      var loads = evs.map(function (ev) {
        var part = normalizeGuidedPart(cfg, ev);
        if (!ev.fileId) return Promise.resolve();
        return FNIdb.fileGet(ev.fileId).then(function (rec) {
          if (!rec || !rec.blob) return;
          return new Promise(function (resolve) {
            var r = new FileReader();
            r.onload = function () {
              draft.shots[part] = {
                dataUrl: r.result,
                filename: ev.filename,
                lookId: (ev.fields && ev.fields.lookId) || "",
                lookSource: (ev.fields && ev.fields.lookSource) || "",
                headingDeg: ev.heading || (ev.fields && ev.fields.headingDeg) || "",
                stamped: ev.fields && ev.fields.layout === "v2" ? false : true
              };
              resolve();
            };
            r.readAsDataURL(rec.blob);
          });
        });
      });
      Promise.all(loads).then(function () {
        guidedDraft = draft;
        draft.stepIndex = -1;
        renderGuidedPhoto();
      });
      return;
    }
    draft.pointNo = lastUsedPointNo();
    guidedDraft = draft;
    renderGuidedPhoto();
  }
  function guidedStep() {
    var cfg = GUIDED_PHOTO[guidedDraft.mode];
    return cfg.steps[guidedDraft.stepIndex] || null;
  }
  function guidedNamePreview(draft) {
    var cfg = GUIDED_PHOTO[draft.mode];
    var used = usedPhotoNames();
    Object.keys(draft.events).forEach(function (part) {
      var ev = draft.events[part];
      if (ev && ev.filename) delete used[String(ev.filename).toLowerCase()];
    });
    return guidedLetterNames(draft.pointNo, cfg.letters, used);
  }
  function bindTagCrop(shot) {
    var wrap = $("gCropWrap");
    var box = $("gCropBox");
    var img = $("gCropImg");
    if (!wrap || !box || !img || !shot) return;
    if (!shot.crop) shot.crop = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
    function apply() {
      var c = shot.crop;
      box.style.left = (c.x * 100) + "%";
      box.style.top = (c.y * 100) + "%";
      box.style.width = (c.w * 100) + "%";
      box.style.height = (c.h * 100) + "%";
    }
    apply();
    var drag = null;
    function evPos(e) {
      var r = wrap.getBoundingClientRect();
      var t = (e.touches && e.touches[0]) || e;
      return { x: (t.clientX - r.left) / r.width, y: (t.clientY - r.top) / r.height };
    }
    function onMove(e) {
      if (!drag) return;
      e.preventDefault();
      var p = evPos(e);
      var dx = p.x - drag.x, dy = p.y - drag.y;
      var c = { x: drag.crop.x, y: drag.crop.y, w: drag.crop.w, h: drag.crop.h };
      if (drag.handle === "move") { c.x += dx; c.y += dy; }
      else {
        if (drag.handle.indexOf("w") >= 0) { c.x += dx; c.w -= dx; }
        if (drag.handle.indexOf("e") >= 0) { c.w += dx; }
        if (drag.handle.indexOf("n") >= 0) { c.y += dy; c.h -= dy; }
        if (drag.handle.indexOf("s") >= 0) { c.h += dy; }
      }
      c.w = Math.max(0.12, Math.min(1, c.w));
      c.h = Math.max(0.12, Math.min(1, c.h));
      c.x = Math.max(0, Math.min(1 - c.w, c.x));
      c.y = Math.max(0, Math.min(1 - c.h, c.y));
      shot.crop = c;
      apply();
    }
    function onUp() {
      drag = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    box.addEventListener("pointerdown", function (e) {
      var handle = e.target && e.target.getAttribute && e.target.getAttribute("data-h");
      drag = { handle: handle || "move", x: evPos(e).x, y: evPos(e).y, crop: { x: shot.crop.x, y: shot.crop.y, w: shot.crop.w, h: shot.crop.h } };
      e.preventDefault();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    if ($("gCropReset")) $("gCropReset").onclick = function () {
      shot.crop = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
      apply();
    };
  }
  function renderGuidedPhoto() {
    if (!guidedDraft) return;
    var cfg = GUIDED_PHOTO[guidedDraft.mode];
    var draft = guidedDraft;
    if (draft.stepIndex < 0) {
      openOverlay(cfg.title, "Start");
      var nameHint = cfg.letters.map(function (l) { return "70000" + l + ".jpg"; }).join(", ");
      $("ovBody").innerHTML = '<p class="guided-lead">Enter the point number first. Description and notes are optional and are stamped on every photo \u2014 nothing is invented. Files are named from the point number (for example ' + esc(nameHint) + ").</p>" +
        '<div class="grid g2">' +
        fieldHtml("gPt", "Point number", draft.pointNo, { ph: "Required for the file name", list: "ctrlList", span: true }) +
        fieldHtml("gDesc", "Description", draft.description, { ph: "Optional", span: true }) +
        fieldHtml("gNotes", "Notes", baseUserNotes(draft.notes), { ph: "Optional", span: true, type: "textarea" }) +
        "</div>";
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="gStart">Continue</button>';
      if ($("gPt")) { $("gPt").focus(); $("gPt").select && $("gPt").select(); }
      $("gStart").onclick = function () {
        var pt = ($("gPt") && $("gPt").value.trim()) || "";
        if (!pt) { toast("Enter a point number for the file name"); return; }
        draft.pointNo = pt;
        draft.description = ($("gDesc") && $("gDesc").value.trim()) || "";
        draft.notes = ($("gNotes") && $("gNotes").value.trim()) || "";
        setCurrentPoint(pt);
        draft.stepIndex = 0;
        renderGuidedPhoto();
      };
      return;
    }
    if (draft.stepIndex >= cfg.steps.length) {
      renderGuidedReview();
      return;
    }
    var step = cfg.steps[draft.stepIndex];
    var total = cfg.steps.length;
    var n = draft.stepIndex + 1;
    var shot = draft.shots[step.id];
    openOverlay(cfg.title, "Step " + n + " of " + total);
    var html = '<p class="guided-step">Step ' + n + " of " + total + " \u2014 " + esc(step.letter) + "</p>";
    html += '<h2 class="guided-title">' + esc(step.title) + "</h2>";
    html += '<p class="guided-hint">' + esc(step.hint) + "</p>";
    html += '<div class="guided-preview" id="gPrev"></div>';
    if (shot && step.crop) {
      html += '<p class="hint">Optional: drag or resize the box to clip the tag for the combined photo. The full close-up is still saved.</p>';
      html += '<button type="button" class="btn btn-sm" id="gCropReset">Reset clip</button>';
    }
    html += '<div class="actions guided-actions">';
    html += '<button type="button" class="btn btn-primary" id="gCam">' + (shot ? "Retake" : "Take photo") + "</button>";
    html += '<button type="button" class="btn" id="gLib">Choose from library</button>';
    html += "</div>";
    if (shot) {
      html += lookChipsHtml(shot.lookId, { id: "lookRow", ask: !shot.lookId });
    }
    $("ovBody").innerHTML = html;
    var foot = "";
    if (draft.stepIndex > 0) foot += '<button type="button" class="btn" id="gBack">Back</button>';
    var canNext = !!shot;
    if (canNext && draft.stepIndex < cfg.steps.length - 1) foot += '<button type="button" class="btn btn-primary" id="gNext">Next</button>';
    if (canNext && draft.stepIndex === cfg.steps.length - 1) foot += '<button type="button" class="btn btn-primary" id="gNext">Review</button>';
    $("ovFoot").innerHTML = foot || "";
    function showPreview(url) {
      if (!$("gPrev")) return;
      if (shot && step.crop && url) {
        $("gPrev").innerHTML = '<div class="g-crop-wrap" id="gCropWrap"><img id="gCropImg" alt="Preview" src="' + url + '">' +
          '<div class="g-crop-box" id="gCropBox">' +
          '<span class="g-crop-handle" data-h="nw"></span><span class="g-crop-handle" data-h="ne"></span>' +
          '<span class="g-crop-handle" data-h="sw"></span><span class="g-crop-handle" data-h="se"></span></div></div>';
        bindTagCrop(shot);
      } else {
        $("gPrev").innerHTML = url ? '<img alt="Preview" src="' + url + '">' : "";
      }
    }
    function applyGps(pos) {
      if (!pos || pos.lat == null || pos.lon == null) return;
      draft.lat = Number(pos.lat).toFixed(6);
      draft.lon = Number(pos.lon).toFixed(6);
      draft.gpsAccuracy = (pos.accuracy != null && isFinite(pos.accuracy)) ? String(Math.round(pos.accuracy * 10) / 10) : "";
    }
    function capture(kind) {
      draft.captureFromCam = kind === "cam";
      FNPlatform.getLocation().then(applyGps).catch(function () {});
      if (kind === "cam") requestCompassPermission();
      if (kind === "lib") $("libraryInput").click();
      else $("cameraInput").click();
    }
    if ($("gCam")) $("gCam").onclick = function () { capture("cam"); };
    if ($("gLib")) $("gLib").onclick = function () { capture("lib"); };
    if ($("gBack")) $("gBack").onclick = function () {
      draft.stepIndex -= 1;
      renderGuidedPhoto();
    };
    if ($("gNext")) $("gNext").onclick = function () {
      if (!draft.shots[step.id]) { toast("Take this photo first, or go back"); return; }
      draft.stepIndex += 1;
      renderGuidedPhoto();
    };
    bindLookChips("lookRow", function (look) {
      if (!shot) return;
      shot.lookId = look ? look.id : "";
      shot.lookSource = look ? "user" : "";
      if (!look) shot.headingDeg = "";
      shot.dirty = true;
    });
    if (shot && shot.dataUrl) showPreview(shot.dataUrl);
  }
  function renderGuidedReview() {
    var draft = guidedDraft;
    var cfg = GUIDED_PHOTO[draft.mode];
    var names = guidedNamePreview(draft);
    var fileList = cfg.letters.map(function (l) { return names[l]; }).join(", ");
    openOverlay(cfg.title, "Review");
    var html = '<p class="guided-step">Review</p>';
    html += '<h2 class="guided-title">' + esc(cfg.composite.title) + "</h2>";
    html += '<p class="guided-hint">The combined photo is created automatically. Retake any shot before you save. The stamp, including the point number and view direction, is applied to each source photo and once on the combined photo.</p>';
    html += '<div class="guided-preview" id="gPrev"></div>';
    html += '<p class="hint" id="gFiles">Files: ' + esc(fileList) + "</p>";
    html += '<div class="guided-thumbs">';
    cfg.steps.forEach(function (s, i) {
      var sh = draft.shots[s.id];
      html += '<button type="button" class="guided-thumb" data-retake="' + s.id + '">';
      if (sh && sh.dataUrl) html += '<img alt="" src="' + sh.dataUrl + '">';
      html += '<span>' + esc(s.letter + " \u2014 " + s.title) + (sh && sh.lookId ? " \u00b7 " + esc(lookingLine(sh.lookId)) : "") + "</span></button>";
    });
    html += "</div>";
    html += fieldHtml("gComment", "Comment (optional)", draft.comment, { ph: "Stamped on the combined photo only if you enter one", span: true, type: "textarea" });
    $("ovBody").innerHTML = html;
    $("ovFoot").innerHTML = '<button type="button" class="btn" id="gBack">Back</button><button type="button" class="btn btn-primary" id="gSave">Save photos</button>';
    if ($("gBack")) $("gBack").onclick = function () {
      if ($("gComment")) draft.comment = $("gComment").value;
      draft.stepIndex = cfg.steps.length - 1;
      renderGuidedPhoto();
    };
    if ($("gSave")) $("gSave").onclick = function () { saveGuidedPhotos(); };
    document.querySelectorAll("[data-retake]").forEach(function (b) {
      b.addEventListener("click", function () {
        if ($("gComment")) draft.comment = $("gComment").value;
        var id = b.getAttribute("data-retake");
        cfg.steps.forEach(function (s, i) { if (s.id === id) draft.stepIndex = i; });
        renderGuidedPhoto();
      });
    });
    previewGuidedComposite();
  }
  function previewGuidedComposite() {
    var draft = guidedDraft;
    if (!draft) return;
    var cfg = GUIDED_PHOTO[draft.mode];
    var baseShot = draft.shots[cfg.composite.base];
    if (!baseShot || !baseShot.dataUrl) {
      if ($("gPrev")) $("gPrev").innerHTML = "";
      return;
    }
    var comment = ($("gComment") && $("gComment").value) || draft.comment || "";
    loadGuidedInsets(draft, cfg).then(function (pack) {
      var lookId = (baseShot && baseShot.lookId) || "";
      var meta = photoStampMeta({
        pointNo: draft.pointNo,
        lat: draft.lat,
        lon: draft.lon,
        gpsAccuracy: draft.gpsAccuracy,
        description: draft.description,
        notes: draft.notes,
        lookId: lookId
      }, new Date(), lookId);
      return composeSetPhoto(pack.baseImg, pack.insets, meta, comment, { annotate: true });
    }).then(function (out) {
      if ($("gPrev") && out && out.dataUrl) $("gPrev").innerHTML = '<img alt="Combined preview" src="' + out.dataUrl + '">';
    }).catch(function () {
      if ($("gPrev") && baseShot) $("gPrev").innerHTML = '<img alt="Preview" src="' + baseShot.dataUrl + '">';
    });
    if ($("gComment") && !$("gComment")._bound) {
      $("gComment")._bound = true;
      $("gComment").addEventListener("blur", function () {
        draft.comment = $("gComment").value;
        previewGuidedComposite();
      });
    }
  }
  function loadGuidedInsets(draft, cfg) {
    var baseShot = draft.shots[cfg.composite.base];
    return loadImage(baseShot.dataUrl).then(function (baseImg) {
      var chain = Promise.resolve();
      var insets = [];
      (cfg.composite.insets || []).forEach(function (spec, i) {
        chain = chain.then(function () {
          var src = draft.shots[spec.from];
          if (!src || !src.dataUrl) return;
          return loadImage(src.dataUrl).then(function (img) {
            insets[i] = {
              img: img,
              crop: spec.useCrop ? src.crop : null,
              anchor: spec.anchor || "tl",
              widthFrac: spec.widthFrac,
              area: spec.area,
              size: spec.size
            };
          });
        });
      });
      return chain.then(function () { return { baseImg: baseImg, insets: insets.filter(Boolean) }; });
    });
  }
  function handleGuidedPhotoFile(file) {
    if (!file || !guidedDraft) return;
    var draft = guidedDraft;
    var step = guidedStep();
    if (!step) return;
    var fromCam = !!draft.captureFromCam;
    draft.captureFromCam = false;
    (function () {
      preparePhotoFile(file).then(function (raw) {
        var prev = draft.shots[step.id] || {};
        var shot = { dataUrl: raw.dataUrl, crop: step.crop ? (prev.crop || { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }) : null, lookId: "", lookSource: "", headingDeg: "" };
        draft.shots[step.id] = shot;
        draft.retaken[step.id] = true;
        var wait = fromCam ? readCompassHeading() : Promise.resolve(null);
        return wait.then(function (compass) {
          if (fromCam && compass && compass.deg != null) {
            var look = lookFromHeading(compass.deg);
            if (look) {
              shot.lookId = look.id;
              shot.lookSource = "compass";
              shot.headingDeg = String(Math.round(compass.deg));
            }
          }
          renderGuidedPhoto();
        });
      }).catch(function (err) { console.error("guided photo", err); toast(storeErrorMessage(err, "Could not read that photo \u2014 try again")); });
    })();
  }
  function saveGuidedPhotos() {
    if (!guidedDraft) return;
    var draft = guidedDraft;
    var cfg = GUIDED_PHOTO[draft.mode];
    if ($("gComment")) draft.comment = $("gComment").value;
    var missing = cfg.steps.filter(function (s) { return s.required && !draft.shots[s.id]; });
    if (missing.length) { toast("Take the required photos first"); return; }
    var pt = String(draft.pointNo || "").trim();
    if (!pt) { toast("Enter a point number for the file name"); return; }
    draft.pointNo = pt;
    var when = new Date();
    var used = usedPhotoNames();
    Object.keys(draft.events).forEach(function (part) {
      var ev = draft.events[part];
      if (ev && ev.filename) delete used[String(ev.filename).toLowerCase()];
    });
    var names = guidedLetterNames(pt, cfg.letters, used);
    var fileList = "Files: " + cfg.letters.map(function (l) { return names[l]; }).join(", ");
    var warn = warnIfPointIssue(pt);
    var skipNewComposite = draft.legacyComposite && !draft.retaken[cfg.composite.base];
    if (draft._saving) return;
    draft._saving = true;
    if ($("gSave")) $("gSave").disabled = true;
    var chain = Promise.resolve();
    var saved = 0;
    var phoneCopies = [];
    function putShot(partId, letter, dataUrl, lookId, headingDeg, isComposite, preBlob) {
      return (isComposite ? Promise.resolve(null) : loadImage(dataUrl)).then(function (img) {
        var meta = photoStampMeta({
          pointNo: pt,
          lat: draft.lat,
          lon: draft.lon,
          gpsAccuracy: draft.gpsAccuracy,
          description: draft.description,
          notes: draft.notes,
          lookId: lookId,
          heading: headingDeg
        }, when, lookId);
        var looking = lookingLine(lookId);
        var work = isComposite ? Promise.resolve({ blob: preBlob || null }) : drawWatermark(img, meta, { annotate: true });
        return work.then(function (out) {
          if (!out || !out.blob) throw new Error("encode");
          var ev = draft.events[partId] || { id: uid(), type: "photo", ts: when.toISOString() };
          ev.time = draft.time || nowTime();
          ev.ts = ev.ts || when.toISOString();
          ev.pointNo = pt;
          ev.code = draft.description || "";
          ev.notes = notesWithLooking(draft.notes, looking, fileList);
          ev.lat = draft.lat || ev.lat || "";
          ev.lon = draft.lon || ev.lon || "";
          ev.gpsAccuracy = draft.gpsAccuracy || ev.gpsAccuracy || "";
          ev.heading = headingDeg || ev.heading || "";
          ev.fields = ev.fields || {};
          ev.fields.photoMode = draft.mode;
          ev.fields.part = letter;
          ev.fields.shot = partId;
          ev.fields.setId = draft.setId;
          ev.fields.description = draft.description || "";
          ev.fields.type = cfg.type;
          ev.fields.layout = "v2";
          ev.fields.lookId = lookId || "";
          ev.fields.lookSource = (draft.shots[partId] && draft.shots[partId].lookSource) || (isComposite && draft.shots[cfg.composite.base] && draft.shots[cfg.composite.base].lookSource) || "";
          ev.fields.headingDeg = headingDeg || "";
          ev.fields.looking = looking;
          if (isComposite) ev.fields.comment = (draft.comment || "").trim();
          ev.filename = names[letter];
          ev.fileId = ev.fileId || ("photo-" + ev.id);
          ev.type = "photo";
          ev.warnOutside = warn.outside;
          ev.warnDuplicate = warn.duplicate;
          return FNIdb.filePut({ id: ev.fileId, kind: "photo", name: ev.filename, type: "image/jpeg", blob: out.blob }).then(function () {
            upsertEvent(ev);
            saved++;
            phoneCopies.push({ blob: out.blob, name: ev.filename });
          });
        });
      });
    }
    cfg.steps.forEach(function (s) {
      if (!draft.shots[s.id] || !draft.shots[s.id].dataUrl) return;
      var ev0 = draft.events[s.id];
      var rewrite = draft.retaken[s.id] || !ev0;
      if (!rewrite) {
        ev0.notes = notesWithLooking(draft.notes, lookingLine(draft.shots[s.id].lookId), fileList);
        ev0.pointNo = pt;
        ev0.filename = ev0.filename || names[s.letter];
        upsertEvent(ev0);
        saved++;
        return;
      }
      chain = chain.then(function () {
        return putShot(s.id, s.letter, draft.shots[s.id].dataUrl, draft.shots[s.id].lookId, draft.shots[s.id].headingDeg, false);
      });
    });
    var anyRetake = cfg.steps.some(function (s) { return draft.retaken[s.id]; });
    var hasCombo = !!draft.events[cfg.composite.id];
    if (!skipNewComposite && (anyRetake || !hasCombo)) {
      chain = chain.then(function () {
        return loadGuidedInsets(draft, cfg).then(function (pack) {
          var baseShot = draft.shots[cfg.composite.base] || {};
          var lookId = baseShot.lookId || "";
          var meta = photoStampMeta({
            pointNo: pt,
            lat: draft.lat,
            lon: draft.lon,
            gpsAccuracy: draft.gpsAccuracy,
            description: draft.description,
            notes: draft.notes,
            lookId: lookId,
            heading: baseShot.headingDeg
          }, when, lookId);
          return composeSetPhoto(pack.baseImg, pack.insets, meta, draft.comment || "", { annotate: true, blobOnly: true }).then(function (out) {
            if (!out || !out.blob) throw new Error("encode");
            return putShot(cfg.composite.id, cfg.composite.letter, "", lookId, baseShot.headingDeg, true, out.blob);
          });
        });
      });
    }
    chain.then(function () {
      setCurrentPoint(pt);
      guidedDraft = null;
      closeOverlay();
      toast("Saved " + saved + " " + cfg.title.toLowerCase() + (saved === 1 ? "" : "s"));
      return savePhotoCopies(phoneCopies);
    }).catch(function (err) {
      console.error(err);
      draft._saving = false;
      if ($("gSave")) $("gSave").disabled = false;
      toast(storeErrorMessage(err, "Could not save those photos \u2014 nothing was lost, tap Save photos to try again"));
    });
  }

  function openPhoto(existing, presetPt) {
    if (existing && existing.fields && (existing.fields.photoMode === "pole" || existing.fields.photoMode === "monument")) {
      openGuidedPhoto(existing.fields.photoMode, existing.fields.setId);
      return;
    }
    if (!existing) {
      openOverlay("Photo", "Point number");
      var last = presetPt || lastUsedPointNo();
      $("ovBody").innerHTML = '<p class="hint">Enter the point number first. The photo is named from it (1045_1.jpg, 1045_2.jpg, …). The last point used is filled in when there is one — nothing is invented.</p>' +
        fieldHtml("pPromptPt", "Point number", last, { ph: "e.g. 1045", list: "ctrlList", span: true });
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="pPromptGo">Continue</button>';
      if ($("pPromptPt")) { $("pPromptPt").focus(); $("pPromptPt").select && $("pPromptPt").select(); }
      $("pPromptGo").onclick = function () {
        var pt = ($("pPromptPt") && $("pPromptPt").value.trim()) || "";
        if (!pt) { toast("Enter a point number for the photo name"); return; }
        setCurrentPoint(pt);
        var ev = { id: uid(), type: "photo", time: nowTime(), ts: new Date().toISOString(), fields: {}, pointNo: pt };
        openPhotoForm(ev, false);
      };
      return;
    }
    openPhotoForm(existing, true);
  }
  function openPhotoForm(ev, isEdit) {
    /* v54: a new standalone form starts clean: no leftover guided draft, no stale temp file */
    if (photoDraft && photoDraft !== ev) discardPhotoDraftFile();
    guidedDraft = null;
    photoDraft = ev;
    ev._isEdit = !!isEdit;
    openOverlay("Photo", isEdit ? "Edit" : "New");
    ev.fields = ev.fields || {};
    var gpsLine = ev.lat && ev.lon ? (ev.lat + ", " + ev.lon + (ev.gpsAccuracy ? " ±" + dispLen(ev.gpsAccuracy + " m", { label: true }) : "")) : "";
    var lookId = ev.fields.lookId || "";
    $("ovBody").innerHTML = '<div class="grid g2">' +
      fieldHtml("pTime", "Time", ev.time, { type: "time" }) +
      fieldHtml("pPt", "Point no.", ev.pointNo, { ph: "File name uses this, e.g. 1045_1.jpg", list: "ctrlList" }) +
      fieldHtml("pCode", "Code / description", ev.code || (ev.fields && ev.fields.code) || "", { ph: "Feature code or short description" }) +
      fieldHtml("pNote", "Short note", baseUserNotes(ev.notes), { span: true }) +
      '</div><div class="photo-preview" id="pPrev"></div>' +
      lookChipsHtml(lookId, { id: "lookRow", ask: !lookId }) +
      '<div class="actions"><button type="button" class="btn btn-primary" id="pCam">Take photo</button>' +
      '<button type="button" class="btn" id="pLib">Choose from library</button>' +
      '<button type="button" class="btn" id="pGps">Add GPS</button></div>' +
      '<p class="hint" id="pGpsLine">' + esc(gpsLine) + "</p>" +
      '<p class="hint">The file is named from the point (1045_1.jpg, 1045_2.jpg, …). The stamp includes job, date/time, point number, view direction (for example Looking North), code, GPS, crew, and note when those are known — never invented.</p>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="pSave">Save photo</button>';
    var prevUrl = null;
    function showPrev(url) {
      if (prevUrl) { try { URL.revokeObjectURL(prevUrl); } catch (e) {} prevUrl = null; }
      if (!$("pPrev")) { if (url) try { URL.revokeObjectURL(url); } catch (e2) {} return; }
      prevUrl = url || null;
      $("pPrev").innerHTML = url ? '<img alt="Photo preview" src="' + url + '">' : "";
    }
    if (ev.fileId) {
      FNIdb.fileGet(ev.fileId).then(function (rec) {
        if (rec && rec.blob) showPrev(URL.createObjectURL(rec.blob));
      }).catch(function () {});
    }
    function applyFix(pos) {
      if (!pos || pos.lat == null || pos.lon == null) return;
      ev.lat = Number(pos.lat).toFixed(6);
      ev.lon = Number(pos.lon).toFixed(6);
      ev.gpsAccuracy = (pos.accuracy != null && isFinite(pos.accuracy)) ? String(Math.round(pos.accuracy * 10) / 10) : "";
      var line = ev.lat + ", " + ev.lon;
      if (ev.gpsAccuracy) line += " ±" + dispLen(ev.gpsAccuracy + " m", { label: true });
      if ($("pGpsLine")) $("pGpsLine").textContent = line;
    }
    function restampPhotoDraft() {
      if (!ev._rawBlob) return Promise.resolve();
      ev.pointNo = $("pPt") ? $("pPt").value : ev.pointNo;
      ev.code = $("pCode") ? $("pCode").value : ev.code;
      ev.notes = $("pNote") ? $("pNote").value : ev.notes;
      ev.fields = ev.fields || {};
      var looking = lookingLine(ev.fields.lookId);
      var meta = photoStampMeta({
        pointNo: ev.pointNo,
        lat: ev.lat,
        lon: ev.lon,
        gpsAccuracy: ev.gpsAccuracy,
        code: ev.code,
        description: ev.code,
        notes: ev.notes,
        lookId: ev.fields.lookId,
        heading: ev.fields.headingDeg
      }, ev._when || new Date(), ev.fields.lookId);
      return loadImage(ev._rawBlob).then(function (img) {
        return drawWatermark(img, meta, { annotate: true });
      }).then(function (out) {
        if (!out || !out.blob) throw new Error("encode");
        ev._when = ev._when || new Date();
        var name = ev.filename || buildPhotoName(ev.pointNo, ev._when);
        ev.filename = name;
        var firstWrite = !ev.fileId;
        ev.fileId = ev.fileId || ("photo-" + ev.id);
        if (firstWrite && !ev._isEdit) ev._tempFile = true;
        ev.ts = ev.ts || ev._when.toISOString();
        ev.fields.looking = looking;
        return FNIdb.filePut({ id: ev.fileId, kind: "photo", name: name, type: "image/jpeg", blob: out.blob }).then(function () {
          ev._phoneBlob = out.blob;
          showPrev(URL.createObjectURL(out.blob));
          return true;
        });
      }).catch(function (err) {
        console.error("restamp", err);
        toast(storeErrorMessage(err, "Could not watermark that photo \u2014 tap Take photo to try again"));
        return false;
      });
    }
    ev._fromCam = false;
    $("pCam").onclick = function () {
      ev.pointNo = $("pPt") ? $("pPt").value : ev.pointNo;
      if (!String(ev.pointNo || "").trim()) { toast("Enter a point number first"); return; }
      ev._fromCam = true;
      requestCompassPermission();
      FNPlatform.getLocation().then(applyFix).catch(function () {});
      $("cameraInput").click();
    };
    $("pLib").onclick = function () {
      ev.pointNo = $("pPt") ? $("pPt").value : ev.pointNo;
      if (!String(ev.pointNo || "").trim()) { toast("Enter a point number first"); return; }
      ev._fromCam = false;
      $("libraryInput").click();
    };
    bindLookChips("lookRow", function (look) {
      ev.fields = ev.fields || {};
      ev.fields.lookId = look ? look.id : "";
      ev.fields.lookSource = look ? "user" : "";
      if (!look) ev.fields.headingDeg = "";
      ev.heading = ev.fields.headingDeg || ev.heading || "";
      restampPhotoDraft();
    });
    ev._restamp = restampPhotoDraft;
    $("pGps").onclick = function () {
      FNPlatform.getLocation().then(applyFix).catch(function () { toast("Location unavailable"); });
    };
    $("pSave").onclick = function () {
      ev.time = $("pTime").value;
      ev.pointNo = $("pPt").value;
      ev.code = $("pCode") ? $("pCode").value : ev.code;
      ev.fields = ev.fields || {};
      ev.notes = notesWithLooking($("pNote") ? $("pNote").value : ev.notes, lookingLine(ev.fields.lookId));
      ev.fields.code = ev.code || "";
      ev.heading = ev.fields.headingDeg || ev.heading || "";
      ev.type = "photo";
      if (!String(ev.pointNo || "").trim()) { toast("Enter a point number for the photo name"); return; }
      if (!ev.fileId) { toast("Take or choose a photo first"); return; }
      var warn = warnIfPointIssue(ev.pointNo, ev.id);
      ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
      setCurrentPoint(ev.pointNo);
      /* v54: drafts never ride along into storage */
      var phoneCopy = ev._phoneBlob ? [{ blob: ev._phoneBlob, name: ev.filename }] : [];
      clearPhotoDraftProps(ev);
      if (prevUrl) { try { URL.revokeObjectURL(prevUrl); } catch (e) {} prevUrl = null; }
      upsertEvent(ev); photoDraft = null; closeOverlay();
      savePhotoCopies(phoneCopy);
    };
  }
  /* A new photo form that is closed without Save leaves a stamped file behind; remove it. */
  function discardPhotoDraftFile() {
    var ev = photoDraft;
    if (!ev) return;
    if (ev._tempFile && ev.fileId) {
      FNIdb.fileDelete(ev.fileId).catch(function () {});
    }
    clearPhotoDraftProps(ev);
  }
  function clearPhotoDraftProps(ev) {
    if (!ev) return;
    delete ev._restamp; delete ev._rawBlob; delete ev._rawDataUrl; delete ev._when;
    delete ev._fromCam; delete ev._tempFile; delete ev._phoneBlob; delete ev._isEdit;
  }

  function handlePhotoFile(file) {
    /* v54: route by the form that is actually open, not by leftover state */
    if (photoDraft && !$("overlay").classList.contains("hidden") && $("pCam")) {
      /* standalone Photo form is on screen */
    } else if (guidedDraft) { handleGuidedPhotoFile(file); return; }
    if (!file || !photoDraft) return;
    var ev = photoDraft;
    var fromCam = !!ev._fromCam;
    ev._fromCam = false;
    ev.time = $("pTime") ? $("pTime").value || nowTime() : nowTime();
    ev.pointNo = $("pPt") ? $("pPt").value : ev.pointNo;
    if (!String(ev.pointNo || "").trim()) { toast("Enter a point number for the photo name"); return; }
    ev.code = $("pCode") ? $("pCode").value : ev.code;
    ev.notes = $("pNote") ? $("pNote").value : ev.notes;
    ev.fields = ev.fields || {};
    ev.fields.code = ev.code || "";
    ev._when = new Date();
    preparePhotoFile(file, { dataUrl: false }).then(function (raw) {
      ev._rawBlob = raw.blob;
      var wait = fromCam ? readCompassHeading() : Promise.resolve(null);
      return wait.then(function (compass) {
        if (fromCam && compass && compass.deg != null) {
          var look = lookFromHeading(compass.deg);
          if (look && ev.fields.lookSource !== "user") {
            ev.fields.lookId = look.id;
            ev.fields.lookSource = "compass";
            ev.fields.headingDeg = String(Math.round(compass.deg));
            ev.heading = ev.fields.headingDeg;
          }
        }
        if ($("lookRow")) {
          var selected = ev.fields.lookId || "";
          $("lookRow").querySelectorAll("[data-look]").forEach(function (x) {
            x.classList.toggle("on", (x.getAttribute("data-look") || "") === selected);
          });
          var hint = $("lookRow").querySelector(".look-hint");
          if (hint && !selected) hint.textContent = "Which way is the photo looking? Tap a direction, or skip \u2014 nothing is filled in for you.";
        }
        if (typeof ev._restamp === "function") return ev._restamp();
      });
    }).then(function (ok) {
      if (ok === false) return;
      if (ev.filename) toast("Watermarked as " + ev.filename);
      requestPersistentStorage();
    }).catch(function (err) {
      console.error("photo", err);
      toast(storeErrorMessage(err, "Could not read that photo \u2014 tap Take photo to try again"));
    });
  }

  function parseDelimited(text) {
    var lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
    return lines.map(function (line) {
      if (line.indexOf("\t") >= 0) return line.split("\t");
      var rows = [], cur = "", q = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (q) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') q = false;
          else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === ",") { rows.push(cur); cur = ""; }
        else cur += ch;
      }
      rows.push(cur);
      return rows.map(function (c) { return c.trim(); });
    });
  }
  function looksHeader(row) {
    var s = row.map(function (c) { return c.toLowerCase(); }).join(" ");
    return /point|pt\b|north|east|elev|lat|lon|long|n\b|e\b|z\b|desc|code/.test(s) && !/^\d/.test(row[0] || "");
  }
  function applyOrder(row, order) {
    var m = { p: "", n: "", e: "", z: "", d: "" };
    var map = { P: "p", N: "n", E: "e", Z: "z", D: "d" };
    order.split("").forEach(function (ch, i) {
      var k = map[ch.toUpperCase()];
      if (k) m[k] = row[i] || "";
    });
    return { name: m.p, n: m.n, e: m.e, z: m.z, desc: m.d };
  }
  function openCsvImport(kind, text, fileName) {
    var rows = parseDelimited(text);
    if (!rows.length) { toast("That file has no rows"); return; }
    var hasHeader = looksHeader(rows[0]);
    var startRow = hasHeader ? 1 : 0;
    var headers = hasHeader ? rows[0] : rows[0].map(function (_, i) { return "Column " + (i + 1); });
    var sig = headerSignature(headers);
    var remembered = loadColMap(sig);
    var map = remembered && remembered.length === headers.length ? remembered.slice() : headers.map(function (h, i) {
      var g = guessField(h);
      if (g) return g;
      if (!hasHeader) {
        var sample = rows[startRow] || [];
        if (headers.length >= 5 && i < 5) return ["p", "n", "e", "z", "d"][i];
        if (headers.length >= 3 && i === 0) return "p";
        if (headers.length >= 3 && i === 1 && looksLat(sample[1])) return "lat";
        if (headers.length >= 3 && i === 2 && looksLon(sample[2])) return "lon";
      }
      return "";
    });
    var fieldOpts = [["", "(skip)"], ["p", "Point"], ["n", "North"], ["e", "East"], ["z", "Elev"], ["d", "Desc / code"], ["lat", "Latitude"], ["lon", "Longitude"]];
    var preview = rows.slice(startRow, startRow + 4);
    var html = '<p class="hint">Match each column. This mapping is remembered for files with the same headers. If a file has a Code column and a Description column, set both to Desc / code; they are kept together (code first).</p><div class="col-map">';
    headers.forEach(function (h, i) {
      var opts = fieldOpts.map(function (o) {
        return '<option value="' + o[0] + '"' + (map[i] === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
      }).join("");
      var sample = preview.map(function (r) { return r[i] || ""; }).filter(Boolean).slice(0, 2).join("  ·  ");
      if (sample.length > 48) sample = sample.slice(0, 47) + "\u2026";
      html += '<div class="col-map-row"><div><strong>' + esc(h) + '</strong><div class="sample">' + esc(sample) + "</div></div>" +
        '<select data-cmap="' + i + '">' + opts + "</select></div>";
    });
    html += "</div>";
    if (hasHeader) html += '<p class="hint">The first row is treated as a header and will not be imported as a point.</p>';
    openOverlay(kind === "control" ? "Import control" : "Import points", fileName || "");
    $("ovBody").innerHTML = html;
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="csvGo">Import</button>';
    $("csvGo").onclick = function () {
      var cmap = [];
      headers.forEach(function (_, i) {
        var sel = document.querySelector('[data-cmap="' + i + '"]');
        cmap[i] = sel ? sel.value : "";
      });
      saveColMap(sig, cmap);
      var list = [];
      for (var r = startRow; r < rows.length; r++) {
        var row = rows[r];
        if (!row || !row.length) continue;
        var rec = { name: "", n: "", e: "", z: "", desc: "", lat: "", lon: "", sourceFile: fileName || "" };
        cmap.forEach(function (f, i) {
          var v = row[i] || "";
          if (f === "p") rec.name = v;
          else if (f === "n") rec.n = v;
          else if (f === "e") rec.e = v;
          else if (f === "z") rec.z = v;
          else if (f === "d") rec.desc = (rec.desc ? rec.desc + " " : "") + v;
          else if (f === "lat") rec.lat = v;
          else if (f === "lon") rec.lon = v;
        });
        if (!rec.name && !rec.n && !rec.e && !rec.lat) continue;
        list.push(rec);
      }
      if (kind === "control") state.controlList = (state.controlList || []).concat(list);
      else state.importedPoints = (state.importedPoints || []).concat(list);
      saveNow();
      updatePointRangeDisplay();
      updateImportSummary();
      fillControlDatalist();
      closeOverlay();
      if (kind === "control") renderControl();
      toast("Imported " + list.length + " " + (kind === "control" ? "control" : "point") + " rows");
    };
  }
  function importTextFile(kind, file) {
    var reader = new FileReader();
    reader.onload = function () { openCsvImport(kind, String(reader.result || ""), file.name); };
    reader.readAsText(file);
  }
  function importReference(file) {
    var id = "ref-" + uid();
    FNIdb.filePut({ id: id, kind: "reference", name: file.name, type: file.type || "application/octet-stream", blob: file }).then(function () {
      state.references = state.references || [];
      state.references.push({ id: id, name: file.name, type: file.type || "" });
      saveNow(); updateImportSummary();
      toast("Attached " + file.name);
    }).catch(function () { toast("Could not store that file"); });
  }
  /* zone id and units a JobXML coordinate-system block names; empty strings when it does not say */
  function jxlZoneUnits(cs) {
    var out = { zone: "", units: "" };
    if (!cs) return out;
    var bits = ((cs.systemName || "") + " " + (cs.zoneName || "") + " " + (cs.datumName || "")).toLowerCase();
    var zone = "";
    var units = "";
    var fipsHit = bits.match(/\b(0[1-9]\d{2}|[1-5]\d{3})\b/);
    if (fipsHit && FNCrs.spcZone && FNCrs.spcZone(fipsHit[1])) zone = "SPC_" + fipsHit[1];
    if (!zone && /california|ca\b/.test(bits)) {
      var m = bits.match(/zone\s*([1-6])/);
      if (m) zone = "SPC_040" + m[1];
    }
    if (/utm/.test(bits)) {
      var um = bits.match(/utm[^0-9]*([1-9][0-9]?)/);
      var hemi = /south/.test(bits) ? "S" : "N";
      if (um) zone = "UTM_" + um[1] + hemi;
    }
    if (/us\s*survey|us-ft|usft/.test(bits) || /survey\s*foot/.test(bits)) units = "us-ft";
    else if (/international\s*foot|intl-ft/.test(bits)) units = "intl-ft";
    else if (/meter|metre/.test(bits)) units = "m";
    out.zone = zone; out.units = units;
    return out;
  }
  function mapJxlCrs(cs) {
    if (!cs) return;
    var zu = jxlZoneUnits(cs), zone = zu.zone, units = zu.units;
    var h = state.header;
    if (zone && !h.crsZone) h.crsZone = zone;
    if (units && !h.crsUnits) h.crsUnits = units;

    h.crsEpochConfirmed = false;
    writeHeader();
  }
  function timeFromTs(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (!isNaN(d.getTime())) {
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    }
    var m = String(ts).match(/(\d{1,2}):(\d{2})/);
    return m ? String(m[1]).padStart(2, "0") + ":" + m[2] : "";
  }
  /* Controller heights are stored in metres. Shown as recorded (rounded to the mm) with an "m" so a
     metre value is never read as feet. Method words are spaced ("TrueHeight" -> "True height"). */
  function jxlMetres(v) {
    var x = num(v);
    if (x === null) return fbTxt(v);
    return x.toFixed(3) + " m";
  }
  function jxlSignedMetres(v) {
    var x = num(v);
    if (x === null) return "";
    var t = x.toFixed(3);
    if (x > 0 && t !== "0.000") t = "+" + t;
    if (t === "-0.000") t = "0.000";
    return t + " m";
  }
  function jxlWords(v) {
    var t = fbTxt(v);
    if (!t) return "";
    t = t.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function mapJxlEvent(raw, fileName, jobTs) {
    var f = raw.fields || {};
    var ev = {
      id: uid(),
      type: raw.type || "note",
      time: timeFromTs(raw.ts || jobTs),
      ts: raw.ts || jobTs || new Date().toISOString(),
      pointNo: "",
      notes: "",
      fields: {},
      importedFrom: "JXL",
      sourceFile: fileName || ""
    };
    if (ev.type === "gnss_base") {
      ev.pointNo = f.basePt || f.pointName || f.Name || "";
      ev.fields = {
        occupied: ev.pointNo, station: ev.pointNo,
        antenna: f.antennaType || "",
        receiver: f.receiver || "",
        antennaReceiver: antennaReceiverFrom({ antenna: f.antennaType || "", receiver: f.receiver || "" }),
        height: jxlMetres(f.measuredHeight), heightMethod: jxlWords(f.heightMethod)
      };
      ev.notes = [f.notes].filter(Boolean).join(" ");
    } else if (ev.type === "ts_setup") {
      ev.pointNo = f.occ || f.stationName || "";
      ev.fields = {
        occupied: ev.pointNo, hi: jxlMetres(f.hi1), hiMethod: jxlWords(f.hiMethod),
        bsPt: f.bs || f.bsPt || "", instMake: f.instMake || "", instSN: f.instSN || "",
        ht: jxlMetres(f.bsHR), bsDH: jxlSignedMetres(f.bsPolarHD), bsDV: jxlSignedMetres(f.bsPolarVD)
      };
      ev.notes = [f.notes].filter(Boolean).join(" ");
    } else if (ev.type === "bs_check") {
      ev.pointNo = f.bs || f.pt || f.backsight || "";
      ev.fields = {
        occupied: f.occ || "", bsPt: f.bs || f.pt || ev.pointNo,
        face1HA: f.face1HA || "", face2HA: f.face2HA || "",
        orientationCorrection: f.orientationCorrection || "",
        n: f.n || "", e: f.e || "", z: f.z || ""
      };
      ev.check = emptyCheck();
      ev.check.pt = ev.pointNo;
      ev.check.nRec = f.n || ""; ev.check.eRec = f.e || ""; ev.check.elevRec = f.z || "";
      ev.fields.classification = f.classification || "";
      ev.fields.code = f.code || "";
      ev.fields.desc = f.desc || "";
      if (f.targetHeight != null && String(f.targetHeight) !== "") { ev.fields.rodH = jxlMetres(f.targetHeight); ev.fields.rodMethod = jxlWords(f.targetMethod); ev.fields.rodKind = "prism"; }
      else if (f.antennaHeight != null && String(f.antennaHeight) !== "") { ev.fields.rodH = jxlMetres(f.antennaHeight); ev.fields.rodMethod = jxlWords(f.antennaMethod); ev.fields.rodKind = "rod"; }
      ev.notes = f.notes || "";
    } else if (ev.type === "point_log") {
      ev.pointNo = f.pt || f.name || f.Name || "";
      ev.fields = { code: f.code || "", desc: f.desc || "", classification: f.classification || "", n: f.n || "", e: f.e || "", z: f.z || "", method: f.method || f.surveyMethod || "" };
      /* v67: rod / prism height recorded for this shot (JXL TargetRecord via TargetID, or rover AntennaRecord via AntennaID) */
      if (f.targetHeight != null && String(f.targetHeight) !== "") { ev.fields.rodH = jxlMetres(f.targetHeight); ev.fields.rodMethod = jxlWords(f.targetMethod); ev.fields.rodKind = "prism"; }
      else if (f.antennaHeight != null && String(f.antennaHeight) !== "") { ev.fields.rodH = jxlMetres(f.antennaHeight); ev.fields.rodMethod = jxlWords(f.antennaMethod); ev.fields.rodKind = "rod"; }
      ev.lat = f.lat || ""; ev.lon = f.lon || "";
      /* v51: code / description as recorded only (no controller method words) */
      ev.notes = "";
      /* v51: stakeout GridDeltas stored by the controller (design − measured), printed as recorded in metres */
      if (f.stkDN || f.stkDE || f.stkDZ) {
        ev.check = emptyCheck();
        ev.check.pt = f.designPt || "";
        ev.check.dN = jxlSignedMetres(f.stkDN);
        ev.check.dE = jxlSignedMetres(f.stkDE);
        ev.check.dV = jxlSignedMetres(f.stkDZ);
      }
    } else {
      ev.pointNo = f.pt || f.pointName || f.basePt || f.occ || "";
      ev.notes = f.text || f.notes || "";
      ev.fields = f;
    }
    var warn = checkPointNumber(ev.pointNo, ev.id);
    ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
    return ev;
  }
  /* v51: keep only field steps from a controller job, in time order.
     - system notes ("Exported file: ...", "Used last station setup") are dropped
     - keyed-in / copied points (not observed in the field) are dropped from the log (still available to point pickers)
     - a setup re-recorded with the same occupied point + HI before any other setup is the same setup
     - face 1 / face 2 / mean-turned-angle records of one point are one measured point
     - the backsight observation right after its setup is part of the setup (BS PT) */
  function jxlIsSystemNote(t) {
    t = String(t || "").trim();
    if (!t) return true;
    return /^(exported|imported)\s+file\s*:/i.test(t) || /^used last station setup\.?$/i.test(t) ||
      /* v56: controller housekeeping notes */
      /^converted\s+from\s+v?\d/i.test(t) ||
      /^(modified|deleted)\s+\d{1,2}:\d{2}(:\d{2})?\s*(am|pm)?\b/i.test(t) ||
      /^old values\b/i.test(t);
  }
  /* v56: label for the coordinate system a JXL records (e.g. "California Zone 6 0406" -> "CCS83 Zone 6"). */
  function jxlCrsLabel(cs) {
    if (!cs) return "";
    var zone = nv(cs.zoneName).replace(/\s+\d{4}$/, "");
    var sys = nv(cs.systemName);
    var raw = zone || sys;
    if (!raw) return "";
    var m = netCrsMatch(zone);
    if (m.sel && m.sel !== "Other") return m.sel;
    m = netCrsMatch(sys + " " + zone);
    if (m.sel && m.sel !== "Other") return m.sel;
    return raw;
  }
  /* coordinate system in effect at time ts: last non-empty CoordinateSystemRecord at or before ts, else the Environment one */
  function jxlCrsAt(records, envCs, ts) {
    var best = null;
    (records || []).forEach(function (r) {
      if (!ts || !r.ts || String(r.ts) <= String(ts)) best = r;
    });
    return jxlCrsLabel(best) || jxlCrsLabel(envCs);
  }
  /* v56: a ReferenceRecord that is only the network's virtual base (RTCM#### point, null antenna, 0 height) */
  function jxlIsVirtualBase(ev) {
    if (!ev || ev.type !== "gnss_base" || ev.importedFrom !== "JXL") return false;
    var f = ev.fields || {};
    var pt = nv(ev.pointNo || f.occupied || f.station);
    var ant = nv(f.antenna || f.antennaReceiver);
    var h = parseFloat(nv(f.height));
    var zeroH = !nv(f.height) || (!isNaN(h) && Math.abs(h) < 0.0005);
    return /^RTCM\s*\d*/i.test(pt) || (/null\s*ant/i.test(ant) && zeroH);
  }
  function filterJxlFieldActions(raws) {
    var out = [];
    var curSetup = null;
    var lastPoint = null;
    function sameSetup(a, b) {
      var fa = a.fields || {}, fb = b.fields || {};
      return String(fa.occ || fa.stationName || "") === String(fb.occ || fb.stationName || "") &&
        String(fa.hi1 || "") === String(fb.hi1 || "");
    }
    (raws || []).forEach(function (raw) {
      var f = raw.fields || {};
      if (raw.type === "note") {
        if (f.kind === "NTRIP") {
          var mp = String(f.mountPoint || "").trim();
          if (!mp) return;
          out.push({ type: "network_rtk", ts: raw.ts, fields: { mount: mp }, importedFrom: raw.importedFrom });
          curSetup = null; lastPoint = null;
          return;
        }
        if (jxlIsSystemNote(f.text || f.notes)) return;
        out.push(raw); lastPoint = null;
        return;
      }
      var method = String(f.method || "").toLowerCase();
      var cls = String(f.classification || "").toLowerCase();
      if (raw.type === "ts_setup") {
        if (curSetup && sameSetup(curSetup, raw)) { lastPoint = null; return; }
        curSetup = raw;
        out.push(raw); lastPoint = null;
        return;
      }
      if (raw.type === "bs_check" && !f.classification && (f.face1HA || f.face2HA || f.bs)) {
        /* BackBearingRecord: backsight of the current setup */
        if (curSetup) {
          curSetup.fields = curSetup.fields || {};
          if (!curSetup.fields.bsPt && f.bs) curSetup.fields.bsPt = f.bs;
          lastPoint = null;
          return;
        }
        out.push(raw); lastPoint = null;
        return;
      }
      if (raw.type === "point_log" || raw.type === "bs_check") {
        if (method === "copiedpoint") return;
        var name = String(f.pt || f.name || f.Name || "");
        /* one measured point: face 1 / face 2 / MTA records share the point name */
        var key = name;
        if (lastPoint && lastPoint.key === key) return;
        if (cls === "backsight" && curSetup) {
          curSetup.fields = curSetup.fields || {};
          if (!curSetup.fields.bsPt && name) curSetup.fields.bsPt = name;
          /* v51: the backsight observation's rod height and stored polar deltas belong to the setup block (HR, ΔH. DIST, ΔV. DIST) */
          if (!curSetup.fields.bsHR && f.targetHeight) curSetup.fields.bsHR = f.targetHeight;
          if (!curSetup.fields.bsPolarHD && f.polarHD) curSetup.fields.bsPolarHD = f.polarHD;
          if (!curSetup.fields.bsPolarVD && f.polarVD) curSetup.fields.bsPolarVD = f.polarVD;
          lastPoint = { key: key };
          return;
        }
        out.push(raw);
        lastPoint = { key: key };
        return;
      }
      out.push(raw);
      lastPoint = null;
    });
    return out;
  }
  /* v56: after the field-action filter, tidy imported setups.
     - the network's virtual base (ReferenceRecord RTCM####, null antenna, 0 height) is folded into the Network RTK block
       before it (or becomes a Network RTK block if there is none)
     - an imported Network RTK / GNSS base block identical to the previous imported setup block is dropped */
  function jxlRawIsVirtualBase(raw) {
    if (!raw || raw.type !== "gnss_base") return false;
    var f = raw.fields || {};
    var h = parseFloat(f.measuredHeight);
    var zeroH = !nv(f.measuredHeight) || (!isNaN(h) && Math.abs(h) < 0.0005);
    return /^RTCM\s*\d*/i.test(nv(f.basePt)) || (/null\s*ant/i.test(nv(f.antennaType)) && zeroH);
  }
  function jxlTidyImportedSetups(raws, crsRecords, envCs) {
    var out = [];
    (raws || []).forEach(function (raw) {
      if (raw.type === "network_rtk") {
        raw.fields = raw.fields || {};
        var cs = jxlCrsAt(crsRecords, envCs, raw.ts);
        if (cs && !raw.fields.coordSys) raw.fields.coordSys = cs;
      }
      if (jxlRawIsVirtualBase(raw)) {
        var prev = out[out.length - 1];
        if (prev && prev.type === "network_rtk") return;          // fold into the Network RTK block just before
        var cs2 = jxlCrsAt(crsRecords, envCs, raw.ts);
        out.push({ type: "network_rtk", ts: raw.ts, fields: cs2 ? { coordSys: cs2 } : {}, importedFrom: raw.importedFrom });
        return;
      }
      out.push(raw);
    });
    // collapse imported setup blocks identical to the previous imported setup block
    var res = [], lastSetupSig = null;
    out.forEach(function (raw) {
      if (raw.type === "network_rtk" || raw.type === "gnss_base") {
        var sig = jxlSetupSig(raw);
        if (sig === lastSetupSig) return;
        lastSetupSig = sig;
      } else if (raw.type === "ts_setup") {
        lastSetupSig = null;
      }
      res.push(raw);
    });
    return res;
  }
  function jxlSetupSig(raw) {
    var f = raw.fields || {};
    if (raw.type === "network_rtk") return "net|" + nv(f.coordSys).toLowerCase();
    return ["gnss", nv(f.basePt), nv(f.measuredHeight), nv(f.antennaType), nv(f.receiver)].join("|").toLowerCase();
  }
  function importJxlFile(file) {
    if (FNJxl.isBinaryJobName(file.name)) { toast(FNJxl.JOB_MESSAGE); return; }
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = FNJxl.parse(String(reader.result || ""), file.name);
        mapJxlCrs(parsed.coordinateSystem);
        if (parsed.header && parsed.header.jobName && !state.header.jobName && !state.header.projectTitle) {
          state.header.jobName = parsed.header.jobName;
        }
        var nSetup = 0, nBs = 0, nPts = 0, nOther = 0, nSkippedSetup = 0;
        jxlTidyImportedSetups(filterJxlFieldActions(parsed.events || []), parsed.crsRecords, parsed.coordinateSystem).forEach(function (raw) {
          var ev = mapJxlEvent(raw, file.name, parsed.header && parsed.header.timeStamp);
          if ((state.suppressedSetups || []).indexOf(setupSig(ev)) >= 0 && (ev.type === "gnss_base" || ev.type === "ts_setup" || ev.type === "network_rtk")) { nSkippedSetup++; return; }
          if (ev.type === "gnss_base" || ev.type === "ts_setup") nSetup++;
          else if (ev.type === "bs_check") nBs++;
          else if (ev.type === "point_log") nPts++;
          else nOther++;
          state.events.push(ev);
        });
        var seen = {};
        function addImportedPoint(pt) {
          var name = pt.name || pt.pt || pt.Name || "";
          if (!name || seen[name.toLowerCase()]) return;
          seen[name.toLowerCase()] = true;
          state.importedPoints.push({
            name: name, n: pt.n || "", e: pt.e || "", z: pt.z || "",
            lat: pt.lat || "", lon: pt.lon || "",
            desc: pt.code || pt.desc || "",
            sourceFile: file.name, importedFrom: "JXL"
          });
        }
        (parsed.points || []).forEach(addImportedPoint);
        (parsed.reductions || []).forEach(function (r) {
          var name = r.pt || r.name || "";
          if (!name || seen[name.toLowerCase()]) { addImportedPoint(r); return; }
          /* v51: reductions are computed coordinates, not a field step — point pickers only */
          addImportedPoint(r);
        });
        saveNow();
        writeHeader();
        renderTimeline();
        closeOverlay();
        var bits = [];
        if (nSetup) bits.push(nSetup + " setup" + (nSetup === 1 ? "" : "s"));
        if (nBs) bits.push(nBs + " backsight" + (nBs === 1 ? "" : "s"));
        if (nPts || (state.importedPoints || []).length) bits.push((nPts || parsed.points.length) + " point" + ((nPts || parsed.points.length) === 1 ? "" : "s"));
        if (nOther) bits.push(nOther + " other");
        var total = nSetup + nBs + nPts + nOther;
        toast((total ? ("Added " + total + " field " + (total === 1 ? "entry" : "entries")) : "No field entries found in that file") + (nSkippedSetup ? " \u00b7 " + nSkippedSetup + " deleted setup" + (nSkippedSetup === 1 ? "" : "s") + " left out" : ""));
      } catch (err) {
        toast(err && err.message ? err.message : "Could not parse that JobXML file");
      }
    };
    reader.readAsText(file);
  }

  /* v60: Level Notes are an enter-as-you-go log of readings: BM (name + known elevation), then for each setup a backsight (BS),
     any intermediate shots (IS) and a foresight (FS) that becomes the next turning point (or closes on a known BM).
     HI and elevations are computed from the readings; nothing is filled in. Saved days from before v60 (table rows) are converted once. */
  function levelLogOf(L) {
    if (!L) return [];
    if (!Array.isArray(L.log)) {
      L.log = [];
      (L.rows || []).forEach(function (r, i) {
        if (!r || !(r.sta || r.bs || r.fs || r.knownElev || r.notes)) return;
        if (r.kind === "BM" && i === 0) {
          L.log.push({ k: "BM", sta: r.sta || "", rod: "", known: r.knownElev || "", notes: r.notes || "" });
        } else if (r.kind === "IFS") {
          if (r.fs) L.log.push({ k: "IS", sta: r.sta || "", rod: r.fs, known: "", notes: r.notes || "" });
        } else if (r.fs || r.kind === "BM") {
          L.log.push({ k: "FS", sta: r.sta || "", rod: r.fs || "", known: r.kind === "BM" ? (r.knownElev || "") : "", notes: r.notes || "" });
        }
        if (r.bs) L.log.push({ k: "BS", sta: r.sta || "", rod: r.bs, known: "", notes: "" });
      });
      L.rows = [];
    }
    return L.log;
  }
  function levelHasData(L) {
    return levelLogOf(L).some(function (e) { return e && (e.sta || e.rod || e.known || e.notes); });
  }
  function levelCompute(L) {
    L = L || state.level;
    var log = levelLogOf(L);
    var cur = null, curName = "", hi = null, start = null, endComp = null, endKnown = null;
    var sumBS = 0, sumFS = 0, setups = 0, lines = [], tp = 0, is = 0;
    log.forEach(function (e, i) {
      var rod = num(e.rod);
      var ln = { i: i, k: e.k, sta: e.sta || "", rod: e.rod || "", notes: e.notes || "", hi: null, elev: null, known: "", closed: false };
      if (e.k === "BM") {
        var ke = num(e.known);
        if (ke !== null) { cur = ke; ln.elev = ke; if (start === null) start = ke; }
        curName = ln.sta; hi = null;
      } else if (e.k === "BS") {
        ln.sta = ln.sta || curName;
        if (cur !== null && rod !== null) { hi = cur + rod; ln.hi = hi; sumBS += rod; setups += 1; }
      } else if (e.k === "IS") {
        is += 1;
        if (hi !== null && rod !== null) ln.elev = hi - rod;
      } else if (e.k === "FS") {
        if (hi !== null && rod !== null) {
          ln.elev = hi - rod; sumFS += rod; cur = ln.elev; curName = ln.sta; endComp = ln.elev; hi = null;
          var kk = num(e.known);
          if (kk !== null) { ln.known = e.known; ln.closed = true; endKnown = kk; }
          else tp += 1;
        }
      }
      lines.push(ln);
    });
    var last = lines[lines.length - 1];
    var phase = !last ? "start" : (last.k === "BM" || (last.k === "FS" && !last.closed)) ? "bs" : (last.k === "FS" && last.closed) ? "closed" : "sight";
    var delta = (start !== null && endComp !== null) ? (endComp - start) : null;
    var mis = (endKnown !== null && endComp !== null) ? (endComp - endKnown) : null;
    var formula = (profile && profile.tolerances && profile.tolerances.levelClosureFormula) || "k*sqrt(km)";
    var k = profile && profile.tolerances ? num(profile.tolerances.levelClosureK) : null;
    return {
      lines: lines, phase: phase, curName: curName, curElev: cur, hi: hi, tpCount: tp, isCount: is,
      sumBS: sumBS, sumFSTurn: sumFS, sumFSAll: sumFS, setups: setups, dist: 0, distN: 0, km: null,
      startElev: start, endComp: endComp, endKnown: endKnown, delta: delta, arith: (sumBS - sumFS),
      arithCheck: (delta !== null ? (sumBS - sumFS - delta) : null),
      misclosure: mis, allowable: null, status: mis === null ? "incomplete" : "recorded", formula: formula, k: k
    };
  }
  /* v61: the Level Notes page as the crew writes it: BENCHMARK name, EL= elevation, then BS | H.I. | FS | EL= | DESC.
     Each setup is one BS + H.I. row, then every intermediate shot and the foresight under it (FS, EL=, DESC). Used by the screen log,
     the Field Book, and the CSV / HTML / PDF exports so they all match. */
  var LEVEL_COLS = ["BS", "H.I.", "FS", "EL=", "DESC"];
  function levelSigned(v) { return v === null || v === undefined ? "" : (v >= 0 ? "+" : "\u2212") + fmt3(Math.abs(v)); }
  function levelSheet(L) {
    var calc = levelCompute(L), rows = [], bm = null, closure = null;
    calc.lines.forEach(function (c) {
      if (c.k === "BM") {
        if (!bm) bm = { name: c.sta, elev: fmt3(c.elev), i: c.i, notes: c.notes };
      } else if (c.k === "BS") {
        rows.push({ t: "bs", i: c.i, bs: c.rod, hi: fmt3(c.hi), fs: "", el: "", desc: "", note: c.notes });
      } else {
        rows.push({ t: c.k === "IS" ? "is" : (c.closed ? "close" : "tp"), i: c.i, bs: "", hi: "", fs: c.rod, el: fmt3(c.elev), desc: c.sta, note: c.notes });
        if (c.closed) closure = { name: c.sta, known: fmt3(num(c.known)), misc: levelSigned(calc.misclosure) };
      }
    });
    /* v66: level notes are stored in US survey feet; show them in the display unit */
    function dl(v) { return (v === "" || v == null) ? v : dispLen(v, { bareSrc: "us-ft" }); }
    if (bm) bm.elev = dl(bm.elev);
    rows.forEach(function (r) { r.bs = dl(r.bs); r.hi = dl(r.hi); r.fs = dl(r.fs); r.el = dl(r.el); });
    if (closure) { closure.known = dl(closure.known); closure.misc = dl(closure.misc); }
    return { calc: calc, bm: bm, rows: rows, closure: closure };
  }
  function levelUnitLine() { return "UNITS: " + unitTagLong().toUpperCase(); }
  function levelClosureText(cl) {
    return "CLOSED ON " + (cl.name || "BM") + "   KNOWN " + cl.known + (cl.misc ? "   MISC " + cl.misc : "");
  }
  function levelTableRows(calc, L) {
    var sh = levelSheet(L || state.level), out = [];
    sh.rows.forEach(function (r) { out.push([r.bs, r.hi, r.fs, r.el, r.desc + (r.note ? (r.desc ? " \u2014 " : "") + r.note : "")]); });
    return out;
  }
  function levelSummaryText(calc, L) {
    var sh = levelSheet(L || state.level);
    return (sh.rows.length || sh.bm) ? ((sh.closure ? levelClosureText(sh.closure) + "   " : "") + levelUnitLine()) : "";
  }
  function levelHeadLines(L) {
    var sh = levelSheet(L || state.level);
    return sh.bm ? ["BENCHMARK " + (sh.bm.name || ""), "EL= " + sh.bm.elev + "  " + unitTag()] : (sh.rows.length ? [levelUnitLine()] : []);
  }
  var lvMode = "FS", lvClosing = false;
  function renderLevel() {
    var root = $("levelForm");
    if (!root) return;
    if (!state.level) state.level = emptyLevel();
    var L = state.level, log = levelLogOf(L);
    var calc = levelCompute(L), ph = calc.phase;
    var ctrlOpts = (state.controlList || []).map(function (p) {
      return '<option value="' + esc(p.name) + '">' + esc(p.name + (p.z ? "  elev " + p.z : "")) + "</option>";
    }).join("");
    var h = "";
    function rodInput(id, label) {
      return '<label class="fld lv-big"><span>' + label + '</span><input id="' + id + '" class="num" type="text" inputmode="decimal" data-len="3" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label>';
    }
    if (ph === "start") {
      h += '<div class="lv-prompt"><div class="lv-title">Start at a benchmark</div>' +
        '<div class="lv-row"><label class="fld"><span>Benchmark name</span><input id="lvBmName" type="text" list="lvCtrl" autocomplete="off" enterkeyhint="next"></label>' +
        '<label class="fld"><span>Elevation</span><input id="lvBmElev" class="num" type="text" inputmode="decimal" data-len="3" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label></div>' +
        '<button type="button" class="btn btn-primary lv-go" id="lvStart">Start</button></div>';
    } else if (ph === "bs") {
      h += '<div class="lv-prompt"><div class="lv-title">Backsight</div><div class="lv-sub">On ' + esc(calc.curName || "the last point") + " &middot; elev " + esc(fmt3(calc.curElev)) + "</div>" +
        rodInput("lvRod", "Backsight reading (+BS)") +
        '<div class="lv-live" id="lvLive">HI = elev + BS</div>' +
        '<button type="button" class="btn btn-primary lv-go" id="lvAdd">Add backsight</button></div>';
    } else if (ph === "sight") {
      var isIS = lvMode === "IS";
      var defName = isIS ? "MP " + (calc.isCount + 1) : (lvClosing ? "" : "TP " + (calc.tpCount + 1));
      h += '<div class="lv-prompt"><div class="lv-hi">HI ' + esc(fmt3(calc.hi)) + '<small>setup ' + calc.setups + "</small></div>" +
        '<div class="lv-seg"><button type="button" class="btn' + (isIS ? "" : " on") + '" id="lvModeFS">Foresight (&minus;FS)</button><button type="button" class="btn' + (isIS ? " on" : "") + '" id="lvModeIS">Intermediate (IS)</button></div>' +
        '<div class="lv-row"><label class="fld"><span>' + (isIS ? "Point" : (lvClosing ? "Closing benchmark" : "Turning point")) + '</span><input id="lvSta" type="text" list="lvCtrl" value="' + esc(defName) + '" autocomplete="off" enterkeyhint="next"></label>' +
        '<label class="fld lv-big"><span>' + (isIS ? "Reading (IS)" : "Reading (&minus;FS)") + '</span><input id="lvRod" class="num" type="text" inputmode="decimal" data-len="3" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="' + (lvClosing && !isIS ? "next" : "done") + '"></label></div>' +
        ((!isIS && lvClosing) ? '<label class="fld"><span>Known elevation of this benchmark</span><input id="lvKnown" class="num" type="text" inputmode="decimal" data-len="3" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label>' : "") +
        '<div class="lv-live" id="lvLive">Elev = HI &minus; reading</div>' +
        '<div class="lv-btns"><button type="button" class="btn btn-primary lv-go" id="lvAdd">' + (isIS ? "Add intermediate" : (lvClosing ? "Add &amp; close loop" : "Add foresight")) + "</button>" +
        (isIS ? "" : '<button type="button" class="btn" id="lvCloseToggle">' + (lvClosing ? "Not closing" : "Close on a BM") + "</button>") + "</div></div>";
    } else {
      h += '<div class="lv-prompt"><div class="lv-title">Loop closed on ' + esc(calc.lines[calc.lines.length - 1].sta || "BM") + '</div>' +
        '<div class="lv-live">Computed ' + esc(fmt3(calc.endComp)) + " &middot; known " + esc(fmt3(calc.endKnown)) + " &middot; misclosure <b>" + esc(fmt3(calc.misclosure)) + "</b></div>" +
        '<div class="lv-btns"><button type="button" class="btn" id="lvNewLoop">Start another loop</button></div></div>';
    }
    if (ctrlOpts) h += '<datalist id="lvCtrl">' + ctrlOpts + "</datalist>";
    if (log.length) {
      var sh = levelSheet(L);
      h += '<div class="lv-logbar"><b>Level notes</b><span>tap a line to fix it</span><button type="button" class="btn btn-sm" id="lvUndo">Undo last</button></div>';
      h += '<div class="lv-page">';
      if (sh.bm) h += '<div class="lv-bm" data-li="' + sh.bm.i + '"><div>BENCHMARK ' + esc(sh.bm.name) + "</div><div>EL= " + esc(sh.bm.elev) + "</div></div>";
      h += '<table class="level-table lv-log"><colgroup><col style="width:17%"><col style="width:20%"><col style="width:15%"><col style="width:20%"><col style="width:28%"></colgroup><thead><tr><th>BS</th><th>H.I.</th><th>FS</th><th>EL=</th><th>DESC</th></tr></thead><tbody>';
      sh.rows.forEach(function (r) {
        h += '<tr class="lv-' + r.t + '" data-li="' + r.i + '"><td>' + esc(r.bs) + "</td><td>" + esc(r.hi) + "</td><td>" + esc(r.fs) + "</td><td>" + esc(r.el) + "</td><td>" + esc(r.desc) + "</td></tr>";
        if (r.note) h += '<tr class="lv-note" data-li="' + r.i + '"><td colspan="4"></td><td>' + esc(r.note) + "</td></tr>";
      });
      h += "</tbody></table>";
      if (sh.closure) h += '<div class="lv-closure">' + esc(levelClosureText(sh.closure)) + "</div>";
      h += "</div>";
      if (calc.setups && calc.endComp !== null) {
        h += '<div class="level-summary"><div class="row"><span>Setups</span><span>' + calc.setups + "</span></div>" +
          '<div class="row"><span>&Sigma; BS &minus; &Sigma; FS</span><span>' + esc(fmt3(calc.arith)) + "</span></div>" +
          '<div class="row"><span>Arithmetic check (end &minus; start elev; should be 0.000)</span><span>' + esc(fmt3(calc.arithCheck)) + "</span></div></div>";
      }
    }
    h += '<details class="lv-details"><summary>Loop details (optional)</summary><div class="level-meta">' +
      '<label class="fld"><span>Loop / run name</span><input id="lvName" type="text" value="' + esc(L.loopName || "") + '"></label>' +
      '<label class="fld"><span>Instrument</span><input id="lvInst" type="text" value="' + esc(L.instrument || "") + '"></label>' +
      '<label class="fld"><span>Rod</span><input id="lvRod2" type="text" value="' + esc(L.rod || "") + '"></label></div></details>';
    root.innerHTML = h;

    ["lvName", "lvInst", "lvRod2"].forEach(function (id) {
      $(id).addEventListener("input", function () { L.loopName = $("lvName").value; L.instrument = $("lvInst").value; L.rod = $("lvRod2").value; scheduleSave(); });
    });
    function focusFirst() { var el = $("lvBmName") || $("lvRod"); if (el) { try { el.focus(); if (el.select && el.id === "lvSta") el.select(); } catch (e) {} } }
    function readLen(id) {
      var el = $(id); if (!el) return "";
      convertLenField(el);
      return String(el.value || "").trim();
    }
    function onEnter(id, fn) {
      var el = $(id);
      if (el) el.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); fn(); } });
    }
    function push(e) { log.push(e); scheduleSave(); renderLevel(); focusFirst(); }
    if (ph === "start") {
      var go = function () {
        var name = $("lvBmName").value.trim(), el = readLen("lvBmElev");
        if (num(el) === null) { toast("Type the benchmark elevation"); $("lvBmElev").focus(); return; }
        push({ k: "BM", sta: name, rod: "", known: el, notes: "" });
      };
      $("lvStart").onclick = go;
      onEnter("lvBmName", function () { $("lvBmElev").focus(); });
      onEnter("lvBmElev", go);
      $("lvBmName").addEventListener("change", function () {
        var m = (state.controlList || []).filter(function (p) { return p.name === $("lvBmName").value; })[0];
        if (m && m.z && !$("lvBmElev").value) $("lvBmElev").value = m.z;
      });
    } else if (ph === "bs") {
      var live = function () {
        var r = num($("lvRod").value);
        $("lvLive").textContent = r === null ? "HI = elev + BS" : "HI = " + fmt3(calc.curElev + r);
      };
      $("lvRod").addEventListener("input", live);
      var addBS = function () {
        var r = readLen("lvRod");
        if (num(r) === null) { toast("Type the backsight reading"); $("lvRod").focus(); return; }
        lvMode = "FS"; lvClosing = false;
        push({ k: "BS", sta: calc.curName, rod: r, known: "", notes: "" });
      };
      $("lvAdd").onclick = addBS;
      onEnter("lvRod", addBS);
    } else if (ph === "sight") {
      var isIS2 = lvMode === "IS";
      var live2 = function () {
        var r = num($("lvRod").value);
        $("lvLive").textContent = r === null ? "Elev = HI \u2212 reading" : "Elev = " + fmt3(calc.hi - r);
      };
      $("lvRod").addEventListener("input", live2);
      $("lvModeFS").onclick = function () { lvMode = "FS"; renderLevel(); focusFirst(); };
      $("lvModeIS").onclick = function () { lvMode = "IS"; lvClosing = false; renderLevel(); focusFirst(); };
      if ($("lvCloseToggle")) $("lvCloseToggle").onclick = function () { lvClosing = !lvClosing; renderLevel(); focusFirst(); };
      var addSight = function () {
        var r = readLen("lvRod"), name = $("lvSta").value.trim();
        if (num(r) === null) { toast("Type the reading"); $("lvRod").focus(); return; }
        if (isIS2) { push({ k: "IS", sta: name, rod: r, known: "", notes: "" }); return; }
        var known = "";
        if (lvClosing) {
          known = readLen("lvKnown");
          if (num(known) === null) { toast("Type the known benchmark elevation to close"); $("lvKnown").focus(); return; }
        }
        lvClosing = false;
        push({ k: "FS", sta: name, rod: r, known: known, notes: "" });
      };
      $("lvAdd").onclick = addSight;
      onEnter("lvSta", function () { $("lvRod").focus(); });
      onEnter("lvRod", function () { if ($("lvKnown")) $("lvKnown").focus(); else addSight(); });
      onEnter("lvKnown", addSight);
      if (lvClosing && !isIS2) {
        $("lvSta").addEventListener("change", function () {
          var m = (state.controlList || []).filter(function (p) { return p.name === $("lvSta").value; })[0];
          if (m && m.z && $("lvKnown") && !$("lvKnown").value) $("lvKnown").value = m.z;
        });
      }
    } else if ($("lvNewLoop")) {
      $("lvNewLoop").onclick = function () {
        if (!confirm("Clear this loop and start another?")) return;
        L.log = []; L.rows = []; lvMode = "FS"; lvClosing = false; scheduleSave(); renderLevel(); focusFirst();
      };
    }
    if ($("lvUndo")) $("lvUndo").onclick = function () { log.pop(); lvClosing = false; scheduleSave(); renderLevel(); };
    root.querySelectorAll("[data-li]").forEach(function (tr) {
      tr.addEventListener("click", function () { openLevelEdit(Number(tr.getAttribute("data-li"))); });
    });
    updatePointRangeDisplay();
  }
  function openLevelEdit(i) {
    var L = state.level, e = levelLogOf(L)[i];
    if (!e) return;
    var names = { BM: "Benchmark", BS: "Backsight", IS: "Intermediate", FS: "Foresight" };
    openOverlay(names[e.k] || "Reading", "Edit");
    var closing = e.k === "FS" && String(e.known || "").trim() !== "";
    $("ovBody").innerHTML = '<div class="grid g2">' +
      ((e.k === "BS") ? "" : '<label class="fld"><span>' + (e.k === "BM" ? "Benchmark name" : "Point") + '</span><input id="leSta" type="text" value="' + esc(e.sta || "") + '"></label>') +
      ((e.k === "BM") ? '<label class="fld"><span>Elevation</span><input id="leKnown" class="num" type="text" data-len="3" value="' + esc(e.known || "") + '"></label>'
        : '<label class="fld"><span>Reading</span><input id="leRod" class="num" type="text" data-len="3" value="' + esc(e.rod || "") + '"></label>') +
      ((e.k === "FS") ? '<label class="fld"><span>Known elevation (only if this closes on a BM)</span><input id="leKnown" class="num" type="text" data-len="3" value="' + esc(e.known || "") + '"></label>' : "") +
      '<label class="fld span-row"><span>Note</span><input id="leNotes" type="text" value="' + esc(e.notes || "") + '"></label></div>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="leSave">Save</button> <button type="button" class="btn" id="leDel">Delete this reading</button>';
    $("leSave").onclick = function () {
      if ($("leSta")) e.sta = $("leSta").value.trim();
      if ($("leRod")) { convertLenField($("leRod")); e.rod = $("leRod").value.trim(); }
      if ($("leKnown")) { convertLenField($("leKnown")); e.known = $("leKnown").value.trim(); }
      e.notes = $("leNotes").value.trim();
      scheduleSave(); closeOverlay(); renderLevel();
    };
    $("leDel").onclick = function () {
      levelLogOf(L).splice(i, 1);
      scheduleSave(); closeOverlay(); renderLevel();
    };
  }

  function defaultCrewRows() {
    return ["1 Person Crew", "2 Person Crew", "3 Person Crew"].map(function (lab) {
      return { personnel: lab, regHours: "", otHours: "", phase: "", task: "", crew: "" };
    });
  }
  function emptySigner() { return { name: "", sigDataUrl: "", date: "" }; }
  /* v60: draw-to-sign pad for the Daily Report (the helper went missing, which stopped the Daily Report from finishing its screen) */
  function bindPad(cv, signer) {
    var ctx = cv.getContext("2d"), drawing = false;
    ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.strokeStyle = "#111";
    function pos(e) {
      var r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (cv.width / (r.width || cv.width)), y: (e.clientY - r.top) * (cv.height / (r.height || cv.height)) };
    }
    cv.style.touchAction = "none";
    cv.addEventListener("pointerdown", function (e) {
      drawing = true; var q = pos(e); ctx.beginPath(); ctx.moveTo(q.x, q.y);
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      e.preventDefault();
    });
    cv.addEventListener("pointermove", function (e) {
      if (!drawing) return;
      var q = pos(e); ctx.lineTo(q.x, q.y); ctx.stroke(); e.preventDefault();
    });
    function end() {
      if (!drawing) return;
      drawing = false;
      signer.sigDataUrl = cv.toDataURL("image/png");
      if (!signer.date) {
        signer.date = todayISO();
        var di = $(cv.id.replace(/Pad$/, "Date"));
        if (di) di.value = signer.date;
      }
      scheduleSave();
    }
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointercancel", end);
  }
  function emptyDailyReport() {
    return {
      projectName: "", client: "", dateReceived: "", jobNumber: "",
      workOrderedBy: "", datePerformed: "", receivedBy: "",
      times: { onSite: defaultCrewRows(), offSite: defaultCrewRows(), travel: defaultCrewRows() },
      detailedWork: "",
      lodging: "", overnight: "", meals: "", otherExpenses: "", repOnSite: "",
      mileage: "", fromOffice: "",
      crewSigner: emptySigner(), clientSigner: emptySigner()
    };
  }
  function dailyLabels() {
    var d = (profile && profile.dailyReport) || {};
    return {
      title: d.title || "DAILY FIELD REPORT",
      projectNameLabel: d.projectNameLabel || "Job Name:",
      clientLabel: d.clientLabel || "Client:",
      dateReceivedLabel: d.dateReceivedLabel || "Date Received:",
      jobNumberLabel: d.jobNumberLabel || "Job Number:",
      workOrderedByLabel: d.workOrderedByLabel || "Work Ordered By:",
      datePerformedLabel: d.datePerformedLabel || "Date Work Performed:",
      receivedByLabel: d.receivedByLabel || "Received By:",
      onSiteTitle: d.onSiteTitle || "On-Site Time",
      offSiteTitle: d.offSiteTitle || "Off-Site Time",
      travelTitle: d.travelTitle || "Travel Time",
      personnelLabel: d.personnelLabel || "Personnel",
      regHoursLabel: d.regHoursLabel || "Reg. Hours",
      otHoursLabel: d.otHoursLabel || "OT Hours",
      phaseLabel: d.phaseLabel || "Phase",
      taskLabel: d.taskLabel || "Task",
      crewLabel: d.crewLabel || "Crew",
      detailedTitle: d.detailedTitle || "Detailed Work Report",
      lodgingLabel: d.lodgingLabel || "Lodging?",
      overnightLabel: d.overnightLabel || "Overnight",
      mealsLabel: d.mealsLabel || "Meals?",
      otherExpensesLabel: d.otherExpensesLabel || "Other Expenses?",
      repOnSiteLabel: d.repOnSiteLabel || "Rep. on site?",
      mileageLabel: d.mileageLabel || "Mileage:",
      fromOfficeLabel: d.fromOfficeLabel || "From what Office:",
      ynHint: d.ynHint || "Y / N",
      authorizationNote: d.authorizationNote || "Signatures authorize on-site work and hours as stated above.",
      crewSignerLabel: d.crewSignerLabel || "Party Chief / Crew",
      clientSignerLabel: d.clientSignerLabel || "Authorized Client / Site Representative",
      nameLabel: d.nameLabel || "Name:",
      signedLabel: d.signedLabel || "Signed:",
      dateLabel: d.dateLabel || "Date:"
    };
  }
  function ensureDaily() {
    if (!state.dailyReport) state.dailyReport = emptyDailyReport();
    var d = state.dailyReport;
    var h = state.header || {};
    if (!d.projectName) d.projectName = h.projectTitle || h.jobName || "";
    if (!d.jobNumber) d.jobNumber = h.jobNo || "";
    if (!d.datePerformed) d.datePerformed = h.date || "";
    ["onSite", "offSite", "travel"].forEach(function (k) {
      if (!d.times[k] || !d.times[k].length) d.times[k] = defaultCrewRows();
    });
    if (!d.crewSigner) d.crewSigner = emptySigner();
    if (!d.clientSigner) d.clientSigner = emptySigner();
    return d;
  }
  function timelineAsWorkReport() {
    return (state.events || []).slice().sort(function (a, b) {
      return eventSortKey(a).localeCompare(eventSortKey(b));
    }).map(function (ev) {
      var pt = eventPoint(ev);
      var line = (ev.time ? ev.time + "  " : "") + eventLabel(ev);
      if (pt) line += "  pt " + pt;
      if (fieldNotesText(ev.notes)) line += "  — " + fieldNotesText(ev.notes); /* v69 */
      if (ev.status) line += "  [" + ev.status + "]";
      return line;
    }).join("\n");
  }
  function ynSelect(id, val) {
    return '<select id="' + id + '"><option value=""></option>' +
      '<option value="Y"' + (val === "Y" ? " selected" : "") + ">Y</option>" +
      '<option value="N"' + (val === "N" ? " selected" : "") + ">N</option></select>";
  }
  function renderDaily() {
    var root = $("dailyForm");
    if (!root) return;
    var d = ensureDaily();
    var L = dailyLabels();
    function inp(id, val, typ) {
      typ = typ || "text";
      return '<input id="' + id + '" type="' + typ + '" value="' + esc(val || "") + '">';
    }
    function timeTable(key, title) {
      var html = '<div class="dfr-sec-hd">' + esc(title) + "</div>";
      html += '<div style="overflow-x:auto"><table class="dfr-table"><thead><tr>' +
        "<th>" + esc(L.personnelLabel) + "</th><th>" + esc(L.regHoursLabel) + "</th><th>" + esc(L.otHoursLabel) + "</th>" +
        "<th>" + esc(L.phaseLabel) + "</th><th>" + esc(L.taskLabel) + "</th><th>" + esc(L.crewLabel) + "</th></tr></thead><tbody>";
      d.times[key].forEach(function (row, i) {
        html += "<tr><td class=\"row-lab\">" + esc(row.personnel || "") + "</td>";
        ["regHours","otHours","phase","task","crew"].forEach(function (f) {
          html += '<td><input data-tk="' + key + '" data-ti="' + i + '" data-tf="' + f + '" type="text" value="' + esc(row[f] || "") + '"></td>';
        });
        html += "</tr>";
      });
      return html + "</tbody></table></div>";
    }
    var html = '<div class="dfr" id="dfrBox"><h1 class="dfr-title">' + esc(L.title) + "</h1>";
    html += '<div class="dfr-head">';
    html += '<label class="fld"><span>' + esc(L.projectNameLabel) + "</span>" + inp("drProject", d.projectName) + "</label>";
    html += '<label class="fld"><span>' + esc(L.clientLabel) + "</span>" + inp("drClient", d.client) + "</label>";
    html += '<label class="fld"><span>' + esc(L.dateReceivedLabel) + "</span>" + inp("drRecvDate", d.dateReceived, "date") + "</label>";
    html += '<label class="fld"><span>' + esc(L.jobNumberLabel) + "</span>" + inp("drJob", d.jobNumber) + "</label>";
    html += '<label class="fld"><span>' + esc(L.workOrderedByLabel) + ' <span class="hint">(optional)</span></span>' + inp("drOrdered", d.workOrderedBy) + "</label>";
    html += '<label class="fld"><span>' + esc(L.datePerformedLabel) + "</span>" + inp("drPerformed", d.datePerformed, "date") + "</label>";
    html += '<label class="fld span-row"><span>' + esc(L.receivedByLabel) + ' <span class="hint">(optional)</span></span>' + inp("drReceivedBy", d.receivedBy) + "</label>";
    html += '<div class="fld span-row"><span>Point range</span><div class="hint" id="drPointRange">' + esc(formatPointRangeLine()) + "</div></div>";
    html += "</div>";
    html += timeTable("onSite", L.onSiteTitle) + timeTable("offSite", L.offSiteTitle) + timeTable("travel", L.travelTitle);
    html += '<div class="dfr-sec-hd">' + esc(L.detailedTitle) + "</div><div class=\"dfr-detail\"><textarea id=\"drDetail\">" + esc(d.detailedWork || "") + "</textarea></div>";
    html += '<div class="dfr-exp">';
    html += '<div class="cell"><label>' + esc(L.lodgingLabel) + " " + ynSelect("drLodging", d.lodging) + "</label>" +
      "<label style=\"margin-top:6px\">" + esc(L.overnightLabel) + " " + ynSelect("drOvernight", d.overnight) + "</label>" +
      "<label style=\"margin-top:6px\">" + esc(L.mealsLabel) + " " + ynSelect("drMeals", d.meals) + "</label></div>";
    html += '<div class="cell"><label>' + esc(L.otherExpensesLabel) + " " + ynSelect("drOther", d.otherExpenses) + "</label>" +
      "<label style=\"margin-top:6px\">" + esc(L.repOnSiteLabel) + " " + ynSelect("drRep", d.repOnSite) + "</label></div>";
    html += '<div class="cell"><label>' + esc(L.mileageLabel) + " " + inp("drMiles", d.mileage) + "</label>" +
      "<label style=\"margin-top:6px\">" + esc(L.fromOfficeLabel) + " " + inp("drOffice", d.fromOffice) + "</label></div></div>";
    html += '<div class="dfr-note">' + esc(L.authorizationNote) + "</div>";
    function signerBlock(prefix, signer, label, optional) {
      return '<div class="dfr-sign"><div class="dfr-sign-grid">' +
        '<label class="fld"><span>' + esc(L.nameLabel) + '</span><input id="' + prefix + 'Name" type="text" value="' + esc(signer.name || "") + '"></label>' +
        '<div><span style="font-size:11px;font-weight:700">' + esc(L.signedLabel) + '</span><canvas id="' + prefix + 'Pad" width="400" height="120"></canvas><button type="button" class="btn btn-sm" data-clear="' + prefix + '">Clear</button></div>' +
        '<label class="fld"><span>' + esc(L.dateLabel) + '</span><input id="' + prefix + 'Date" type="date" value="' + esc(signer.date || "") + '"></label></div>' +
        '<div class="who">' + esc(label) + (optional ? ' <span class="opt">(optional)</span>' : "") + "</div></div>";
    }
    html += signerBlock("drCrew", d.crewSigner, L.crewSignerLabel, false);
    html += signerBlock("drClient", d.clientSigner, L.clientSignerLabel, true);
    html += "</div>";
    root.innerHTML = html;
    function readDaily() {
      d.projectName = $("drProject").value; d.client = $("drClient").value;
      d.dateReceived = $("drRecvDate").value; d.jobNumber = $("drJob").value;
      d.workOrderedBy = $("drOrdered").value; d.datePerformed = $("drPerformed").value;
      d.receivedBy = $("drReceivedBy").value; d.detailedWork = $("drDetail").value;
      d.lodging = $("drLodging").value; d.overnight = $("drOvernight").value; d.meals = $("drMeals").value;
      d.otherExpenses = $("drOther").value; d.repOnSite = $("drRep").value;
      d.mileage = $("drMiles").value; d.fromOffice = $("drOffice").value;
      d.crewSigner.name = $("drCrewName").value; d.crewSigner.date = $("drCrewDate").value;
      d.clientSigner.name = $("drClientName").value; d.clientSigner.date = $("drClientDate").value;
      root.querySelectorAll("[data-tk]").forEach(function (inp) {
        d.times[inp.getAttribute("data-tk")][Number(inp.getAttribute("data-ti"))][inp.getAttribute("data-tf")] = inp.value;
      });
      scheduleSave();
    }
    root.querySelectorAll("input, textarea, select").forEach(function (el) {
      el.addEventListener("input", readDaily);
      el.addEventListener("change", readDaily);
    });
    [["drCrew","crewSigner"],["drClient","clientSigner"]].forEach(function (pair) {
      var cv = $(pair[0] + "Pad");
      if (cv) {
        bindPad(cv, d[pair[1]]);
        if (d[pair[1]].sigDataUrl) {
          var img = new Image();
          img.onload = function () { cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); };
          img.src = d[pair[1]].sigDataUrl;
        }
      }
    });
    root.querySelectorAll("[data-clear]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var prefix = btn.getAttribute("data-clear");
        var which = prefix === "drCrew" ? d.crewSigner : d.clientSigner;
        var cv = $(prefix + "Pad");
        if (cv) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
        which.sigDataUrl = ""; which.date = "";
        if ($(prefix + "Date")) $(prefix + "Date").value = "";
        scheduleSave();
      });
    });
  }
  function fillDailyFromLog() {
    var d = ensureDaily();
    var text = timelineAsWorkReport();
    if (!text) { toast("No timeline entries to fill from yet"); return; }
    if (d.detailedWork && d.detailedWork.trim() && d.detailedWork.trim() !== text.trim()) {
      if (!confirm("Replace the detailed work report with today's log?")) return;
    }
    d.detailedWork = text;
    if ($("drDetail")) $("drDetail").value = text;
    scheduleSave();
    toast("Detailed work report filled from today's log — you can edit it");
  }

  var SK_W = 420, SK_H = 300;
  var SK_CIRC = { cx: 168, cy: 138, r: 76 };
  var mhUi = { holeId: "", tool: "draw", flowPts: [], snap: true, link: true, selectedFlow: "", stroke: null };

  function emptyPipeRow() { return { pt: "", dip: "", inout: "", sizeType: "", ie: "", ieComputed: false, notes: "" }; }
  function emptyManhole() {
    return {
      id: uid(), pointNo: "", desc1: "", desc2: "", rimElev: "", rimSource: "",
      pipes: [emptyPipeRow(), emptyPipeRow(), emptyPipeRow(), emptyPipeRow(), emptyPipeRow()],
      sketch: { strokes: [], rays: [], flows: [], history: [] }
    };
  }
  function emptyManholeSheet() {
    return {
      jobName: "", jobNo: "", page: "", pageOf: "", notes: "",
      noteTaker: "", noteTakerDate: "", checkedBy: "", checkedByDate: "",
      holes: [emptyManhole()]
    };
  }
  function ensureManholes() {
    if (!state.manholes || !Array.isArray(state.manholes.holes)) state.manholes = emptyManholeSheet();
    var s = state.manholes;
    var h = state.header || {};
    if (!s.jobName) s.jobName = h.projectTitle || h.jobName || "";
    if (!s.jobNo) s.jobNo = h.jobNo || "";
    if (!s.noteTaker) s.noteTaker = h.partyChief || "";
    if (!s.noteTakerDate) s.noteTakerDate = h.date || "";
    if (!s.pageOf && s.holes.length) s.pageOf = String(Math.ceil(s.holes.length / 4));
    s.holes.forEach(function (hole) {
      if (!hole.sketch) hole.sketch = { strokes: [], rays: [], flows: [], history: [] };
      if (!hole.pipes || !hole.pipes.length) hole.pipes = [emptyPipeRow(), emptyPipeRow(), emptyPipeRow(), emptyPipeRow(), emptyPipeRow()];
    });
    return s;
  }
  /* ---- v66: display units. Stored data is not changed; lengths are converted only when shown, printed or exported.
     Sources: a value ending in "m" (JXL imports store controller heights and deltas that way), or a unit suffix, tells its unit.
     A bare number on a length field is US survey feet (length inputs convert what is typed to US survey feet).
     A bare coordinate is metres when it came from a JXL; otherwise it is in the job's grid units (default US survey feet).
     1 m = 3937/1200 US survey feet (exact). */
  var DISP_UNITS_KEY = "fn.displayUnits";
  var USFT_PER_M = 3937 / 1200;
  function displayUnits() {
    var u = "";
    try { u = localStorage.getItem(DISP_UNITS_KEY) || ""; } catch (e) { u = ""; }
    return (u === "m" || u === "intl-ft") ? u : "us-ft";
  }
  function setDisplayUnits(u) {
    try { localStorage.setItem(DISP_UNITS_KEY, (u === "m" || u === "intl-ft") ? u : "us-ft"); } catch (e) {}
  }
  function unitTag(u) { u = u || displayUnits(); return u === "m" ? "m" : (u === "intl-ft" ? "iFt" : "sFt"); }
  function unitTagLong(u) { u = u || displayUnits(); return u === "m" ? "m" : (u === "intl-ft" ? "Intl ft" : "US ft"); }
  function fromMetresU(m, u) { u = u || displayUnits(); return u === "m" ? m : (u === "intl-ft" ? m / 0.3048 : m * USFT_PER_M); }
  function toMetresU(v, src) {
    if (src === "m") return v;
    if (src === "intl-ft") return v * 0.3048;
    if (src === "cm") return v / 100;
    if (src === "mm") return v / 1000;
    if (src === "in") return v * 0.0254;
    return v * 1200 / 3937;
  }
  function suffixUnit(s) {
    s = String(s || "").toLowerCase().replace(/\./g, "");
    if (!s) return "";
    if (/^(m|meter|meters|metre|metres)$/.test(s)) return "m";
    if (s === "cm") return "cm";
    if (s === "mm") return "mm";
    if (/^(in|inch|inches|")$/.test(s)) return "in";
    if (/^(ift|intlft|if)$/.test(s)) return "intl-ft";
    if (/^(ft|feet|foot|sft|usft|usft|'|\u2032)$/.test(s)) return "us-ft";
    return null;
  }
  var ULEN_RE = /^\s*([+\-\u2212]?)\s*(\d+(?:\.\d+)?|\.\d+)\s*([A-Za-z'"\u2032]*)\s*$/;
  /* parse a stored length -> { n, src, dec, sign } or null if not a plain length */
  function parseStoredLen(v, bareSrc) {
    var m = ULEN_RE.exec(String(v == null ? "" : v));
    if (!m) return null;
    var su = suffixUnit(m[3]);
    if (m[3] && !su) return null;
    var i = m[2].indexOf(".");
    return { n: Number(m[1] === "\u2212" ? "-" + m[2] : m[1] + m[2]), src: su || bareSrc || "us-ft", dec: i < 0 ? 0 : m[2].length - i - 1, hadUnit: !!su };
  }
  function fmtU(x, dec) {
    var t = x.toFixed(dec);
    if (/^-0(\.0+)?$/.test(t)) t = t.slice(1);
    return t;
  }
  /* a stored length shown in the display unit, keeping its decimals and sign; label adds the unit tag */
  function dispLen(v, o) {
    o = o || {};
    var t = String(v == null ? "" : v).trim();
    if (!t) return t;
    var p = parseStoredLen(t, o.bareSrc || "us-ft");
    if (!p) return t;
    var du = displayUnits();
    var x = (p.src === du) ? p.n : fromMetresU(toMetresU(p.n, p.src), du);
    var dec = p.dec;
    if (p.src !== du && dec < 3) dec = 3;
    var out = fmtU(x, dec);
    if (p.n > 0 && /^\+/.test(t)) out = "+" + out;
    if (o.label) out += " " + unitTag(du);
    return out;
  }
  /* a bare coordinate / elevation number from a known source unit */
  function dispCoord(v, src, o) {
    o = o || {};
    var t = String(v == null ? "" : v).trim();
    if (!t) return t;
    return dispLen(t, { bareSrc: src || "us-ft", label: o.label });
  }
  function jobGridUnit() {
    var u = String((state.header && state.header.crsUnits) || "us-ft").toLowerCase();
    return u === "m" ? "m" : (u === "intl-ft" ? "intl-ft" : "us-ft");
  }
  function pointSrcUnit(p) {
    if (!p) return jobGridUnit();
    if (p.importedFrom === "JXL" || String(p.sourceFile || "").toUpperCase() === "JXL" || /\.jxl$/i.test(String(p.sourceFile || ""))) return "m";
    var pu = String(p.crsUnits || p.units || "").toLowerCase();
    if (pu === "m" || pu === "intl-ft" || pu === "us-ft") return pu;
    return jobGridUnit();
  }
  /* looked-up elevation as US survey feet (the level / manhole forms store US survey feet) */
  function elevToSft(v, src) {
    var x = Number(v);
    if (!isFinite(x) || !src || src === "us-ft") return v;
    return fmtU(fromMetresU(toMetresU(x, src), "us-ft"), 3);
  }
  function unitsShort() {
    return unitTag();
  }
  function lookupElev(pointNo) {
    var key = pointKey(pointNo).toLowerCase();
    if (!key) return null;
    /* v66: elevations are looked up in US survey feet (JXL values are metres) */
    function from(obj, src) {
      if (!obj) return null;
      var v = obj.z != null && obj.z !== "" ? obj.z : (obj.elev != null && obj.elev !== "" ? obj.elev : (obj.Z != null ? obj.Z : ""));
      if (v === "" && obj.fields) v = obj.fields.z || obj.fields.elev || obj.fields.elevation || "";
      var n = num(v);
      return n === null ? null : Number(elevToSft(n, src));
    }
    var lists = [].concat(state.controlList || [], state.importedPoints || []);
    for (var i = 0; i < lists.length; i++) {
      var p = lists[i];
      var name = pointKey(p.name || p.pt || p.point).toLowerCase();
      if (name === key) { var e = from(p, pointSrcUnit(p)); if (e !== null) return e; }
    }
    for (var j = 0; j < (state.events || []).length; j++) {
      var ev = state.events[j];
      if (eventPoint(ev).toLowerCase() === key) {
        var evE = from(ev, ev.importedFrom === "JXL" ? "m" : jobGridUnit()) ;
        if (evE === null) evE = from(ev.fields, ev.importedFrom === "JXL" ? "m" : jobGridUnit());
        if (evE !== null) return evE;
      }
    }
    return null;
  }
  function computePipeIE(hole, row) {
    var rim = num(hole.rimElev), dip = num(row.dip);
    if (rim === null || dip === null) return;
    if (row.ieComputed || pointKey(row.ie) === "") {
      var v = rim - dip;
      row.ie = (Math.round(v * 1000) / 1000).toFixed(3);
      row.ieComputed = true;
    }
  }
  function recomputeHoleIEs(hole) {
    (hole.pipes || []).forEach(function (row) { computePipeIE(hole, row); });
  }
  function bearingFromNorth(x, y, c) {
    c = c || SK_CIRC;
    var deg = Math.atan2(x - c.cx, -(y - c.cy)) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  }
  function fmtBrg(deg) {
    if (deg == null || !Number.isFinite(deg)) return "";
    var n = Math.round(deg) % 360;
    if (n < 0) n += 360;
    return String(n).padStart(3, "0") + "\u00b0";
  }
  function snapToRim(pt, enabled) {
    var c = SK_CIRC;
    var brg = bearingFromNorth(pt.x, pt.y, c);
    if (!enabled) return { x: pt.x, y: pt.y, snapped: false, bearing: brg };
    var dx = pt.x - c.cx, dy = pt.y - c.cy;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { x: c.cx + dx / len * c.r, y: c.cy + dy / len * c.r, snapped: true, bearing: brg };
  }
  function flowControl(p1, p2, p3) {
    return { x: 2 * p2.x - 0.5 * p1.x - 0.5 * p3.x, y: 2 * p2.y - 0.5 * p1.y - 0.5 * p3.y };
  }
  function arrowPoly(ctrl, tip, len) {
    var dx = tip.x - ctrl.x, dy = tip.y - ctrl.y;
    var L = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / L, uy = dy / L;
    return [
      tip,
      { x: tip.x - ux * len - uy * len * 0.55, y: tip.y - uy * len + ux * len * 0.55 },
      { x: tip.x - ux * len + uy * len * 0.55, y: tip.y - uy * len - ux * len * 0.55 }
    ];
  }
  function drawNorthArrow(ctx) {
    var x = 36, y1 = 214, y2 = 36;
    ctx.save();
    ctx.strokeStyle = "#111"; ctx.fillStyle = "#111"; ctx.lineWidth = 3; ctx.lineCap = "butt";
    ctx.beginPath(); ctx.moveTo(x, y1); ctx.lineTo(x, y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y2); ctx.lineTo(x - 9, y2 + 22); ctx.lineTo(x + 9, y2 + 22); ctx.closePath(); ctx.fill();
    ctx.font = "bold 26px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("N", x - 20, 118);
    ctx.restore();
  }
  function drawMhSketch(ctx, hole, w, h, preview) {
    var sx = w / SK_W, sy = h / SK_H;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.scale(sx, sy);
    drawNorthArrow(ctx);
    var c = SK_CIRC;
    ctx.strokeStyle = "#111"; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); ctx.stroke();
    var sk = hole.sketch || {};
    (sk.strokes || []).forEach(function (st) {
      var pts = st.points || [];
      if (pts.length < 2) return;
      ctx.strokeStyle = "#111"; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    });
    (sk.rays || []).forEach(function (ray) {
      ctx.strokeStyle = "#111"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(ray.x1, ray.y1); ctx.lineTo(ray.x2, ray.y2); ctx.stroke();
      if (ray.bearing != null) {
        ctx.fillStyle = "#111"; ctx.font = "11px sans-serif"; ctx.textAlign = "center";
        ctx.fillText(fmtBrg(ray.bearing), ray.lx, ray.ly);
      }
    });
    (sk.flows || []).forEach(function (fl) {
      var p1 = fl.p1, p2 = fl.p2, p3 = fl.p3;
      if (!p1 || !p2 || !p3) return;
      var ctrl = flowControl(p1, p2, p3);
      var sel = mhUi.selectedFlow === fl.id;
      ctx.strokeStyle = sel ? "#0b5cab" : "#111";
      ctx.lineWidth = sel ? 3 : 2.2;
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.quadraticCurveTo(ctrl.x, ctrl.y, p3.x, p3.y); ctx.stroke();
      var arr = arrowPoly(ctrl, p3, 14);
      ctx.fillStyle = sel ? "#0b5cab" : "#111";
      ctx.beginPath(); ctx.moveTo(arr[0].x, arr[0].y); ctx.lineTo(arr[1].x, arr[1].y); ctx.lineTo(arr[2].x, arr[2].y); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(p1.x, p1.y, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.font = "11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
      if (fl.bearingIn != null) ctx.fillText(fmtBrg(fl.bearingIn), p1.x, p1.y - 6);
      ctx.textBaseline = "top";
      if (fl.bearingOut != null) ctx.fillText(fmtBrg(fl.bearingOut), p3.x, p3.y + 6);
    });
    if (preview && preview.length) {
      ctx.fillStyle = "#0b5cab";
      preview.forEach(function (pt) { ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2); ctx.fill(); });
      if (preview.length >= 2) {
        ctx.strokeStyle = "rgba(11,92,171,0.5)"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(preview[0].x, preview[0].y);
        for (var k = 1; k < preview.length; k++) ctx.lineTo(preview[k].x, preview[k].y);
        ctx.stroke(); ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }
  function sketchSvg(hole, w, h) {
    function pth(pts) {
      if (!pts || !pts.length) return "";
      return "M" + pts.map(function (pt, i) { return (i ? "L" : "") + pt.x + " " + pt.y; }).join(" ");
    }
    var parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + SK_W + " " + SK_H + '" width="' + (w || SK_W) + '" height="' + (h || SK_H) + '" style="background:#fff">'];
    parts.push('<line x1="36" y1="214" x2="36" y2="36" stroke="#111" stroke-width="3"/>');
    parts.push('<polygon points="36,36 27,58 45,58" fill="#111"/>');
    parts.push('<text x="16" y="126" font-size="26" font-weight="700" font-family="serif" text-anchor="middle">N</text>');
    parts.push('<circle cx="' + SK_CIRC.cx + '" cy="' + SK_CIRC.cy + '" r="' + SK_CIRC.r + '" fill="none" stroke="#111" stroke-width="2.4"/>');
    var sk = hole.sketch || {};
    (sk.strokes || []).forEach(function (st) {
      if (st.points && st.points.length > 1) parts.push('<path d="' + pth(st.points) + '" fill="none" stroke="#111" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
    });
    (sk.rays || []).forEach(function (ray) {
      parts.push('<line x1="' + ray.x1 + '" y1="' + ray.y1 + '" x2="' + ray.x2 + '" y2="' + ray.y2 + '" stroke="#111" stroke-width="2"/>');
      if (ray.bearing != null) parts.push('<text x="' + ray.lx + '" y="' + ray.ly + '" font-size="11" text-anchor="middle" font-family="sans-serif">' + esc(fmtBrg(ray.bearing)) + "</text>");
    });
    (sk.flows || []).forEach(function (fl) {
      if (!fl.p1 || !fl.p3) return;
      var ctrl = flowControl(fl.p1, fl.p2, fl.p3);
      parts.push('<path d="M' + fl.p1.x + " " + fl.p1.y + " Q" + ctrl.x + " " + ctrl.y + " " + fl.p3.x + " " + fl.p3.y + '" fill="none" stroke="#111" stroke-width="2.2"/>');
      var arr = arrowPoly(ctrl, fl.p3, 14);
      parts.push('<polygon points="' + arr.map(function (a) { return a.x + "," + a.y; }).join(" ") + '" fill="#111"/>');
      parts.push('<circle cx="' + fl.p1.x + '" cy="' + fl.p1.y + '" r="3.2" fill="#111"/>');
      if (fl.bearingIn != null) parts.push('<text x="' + fl.p1.x + '" y="' + (fl.p1.y - 7) + '" font-size="11" text-anchor="middle" font-family="sans-serif">' + esc(fmtBrg(fl.bearingIn)) + "</text>");
      if (fl.bearingOut != null) parts.push('<text x="' + fl.p3.x + '" y="' + (fl.p3.y + 14) + '" font-size="11" text-anchor="middle" font-family="sans-serif">' + esc(fmtBrg(fl.bearingOut)) + "</text>");
    });
    parts.push("</svg>");
    return parts.join("");
  }
  function sketchPngBlob(hole, scale) {
    scale = scale || 3;
    var canvas = document.createElement("canvas");
    canvas.width = SK_W * scale; canvas.height = SK_H * scale;
    drawMhSketch(canvas.getContext("2d"), hole, canvas.width, canvas.height);
    return new Promise(function (resolve) { canvas.toBlob(function (b) { resolve(b); }, "image/png"); });
  }
  function mhSketchPush(hole, kind, id) {
    hole.sketch.history = hole.sketch.history || [];
    hole.sketch.history.push({ kind: kind, id: id });
  }
  function findHole(id) {
    return ((state.manholes && state.manholes.holes) || []).filter(function (h) { return h.id === id; })[0];
  }
  function linkFlowToPipes(hole, flow) {
    if (!mhUi.link) return;
    function take(dir, brg) {
      var row = null;
      for (var i = 0; i < hole.pipes.length; i++) {
        if (!pointKey(hole.pipes[i].inout) && !pointKey(hole.pipes[i].pt) && !pointKey(hole.pipes[i].dip)) { row = hole.pipes[i]; break; }
      }
      if (!row) { row = emptyPipeRow(); hole.pipes.push(row); }
      row.inout = dir;
      var tag = "brg " + fmtBrg(brg);
      if (!row.notes) row.notes = tag;
      else if (row.notes.indexOf("brg ") < 0) row.notes = row.notes + "; " + tag;
      return row;
    }
    flow.inletRow = true;
    take("IN", flow.bearingIn);
    take("OUT", flow.bearingOut);
  }
  function completeFlow(hole, pts) {
    var start = snapToRim(pts[0], mhUi.snap);
    var mid = pts[1];
    var end = snapToRim(pts[2], mhUi.snap);
    var fl = {
      id: uid(),
      p1: { x: start.x, y: start.y },
      p2: { x: mid.x, y: mid.y },
      p3: { x: end.x, y: end.y },
      snappedStart: start.snapped,
      snappedEnd: end.snapped,
      bearingIn: start.bearing,
      bearingOut: end.bearing
    };
    hole.sketch.flows.push(fl);
    mhSketchPush(hole, "flow", fl.id);
    mhUi.selectedFlow = fl.id;
    linkFlowToPipes(hole, fl);
    mhUi.flowPts = [];
    scheduleSave();
    renderManholes();
  }
  function undoMhSketch(hole) {
    if (mhUi.flowPts.length) { mhUi.flowPts = []; redrawHoleCanvas(hole); return; }
    var hist = hole.sketch.history || [];
    var last = hist.pop();
    if (!last) { toast("Nothing to undo"); return; }
    if (last.kind === "flow") hole.sketch.flows = (hole.sketch.flows || []).filter(function (f) { return f.id !== last.id; });
    if (last.kind === "stroke") hole.sketch.strokes = (hole.sketch.strokes || []).filter(function (f) { return f.id !== last.id; });
    if (last.kind === "ray") hole.sketch.rays = (hole.sketch.rays || []).filter(function (f) { return f.id !== last.id; });
    if (mhUi.selectedFlow === last.id) mhUi.selectedFlow = "";
    scheduleSave();
    renderManholes();
  }
  function deleteFlow(hole, id) {
    hole.sketch.flows = (hole.sketch.flows || []).filter(function (f) { return f.id !== id; });
    hole.sketch.history = (hole.sketch.history || []).filter(function (h) { return !(h.kind === "flow" && h.id === id); });
    if (mhUi.selectedFlow === id) mhUi.selectedFlow = "";
    scheduleSave();
    renderManholes();
  }
  function addPipeRay(hole, pt) {
    var c = SK_CIRC;
    var brg = bearingFromNorth(pt.x, pt.y, c);
    var rad = brg * Math.PI / 180;
    // 0° is north = -Y
    var ux = Math.sin(rad), uy = -Math.cos(rad);
    var inner = { x: c.cx + ux * (c.r * 0.2), y: c.cy + uy * (c.r * 0.2) };
    var outer = { x: c.cx + ux * (c.r + 36), y: c.cy + uy * (c.r + 36) };
    var lab = { x: c.cx + ux * (c.r + 50), y: c.cy + uy * (c.r + 50) };
    var ray = { id: uid(), x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y, lx: lab.x, ly: lab.y, bearing: brg };
    hole.sketch.rays.push(ray);
    mhSketchPush(hole, "ray", ray.id);
    scheduleSave();
    redrawHoleCanvas(hole);
  }
  function canvasOf(hole) { return document.querySelector('canvas[data-mhcv="' + hole.id + '"]'); }
  function redrawHoleCanvas(hole) {
    var cv = canvasOf(hole);
    if (!cv) return;
    drawMhSketch(cv.getContext("2d"), hole, cv.width, cv.height, mhUi.holeId === hole.id ? mhUi.flowPts : null);
  }

  function bindMhCanvas(canvas, hole) {
    function toSketch(e) {
      var r = canvas.getBoundingClientRect();
      var t = e.touches ? e.touches[0] : e;
      return {
        x: (t.clientX - r.left) * (SK_W / r.width),
        y: (t.clientY - r.top) * (SK_H / r.height)
      };
    }
    canvas.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      mhUi.holeId = hole.id;
      var pt = toSketch(e);
      if (mhUi.tool === "flow") {
        mhUi.flowPts.push(pt);
        if (mhUi.flowPts.length >= 3) completeFlow(hole, mhUi.flowPts.slice(0, 3));
        else redrawHoleCanvas(hole);
        var hint = $("mhHint-" + hole.id);
        if (hint) {
          hint.textContent = mhUi.flowPts.length === 1
            ? "Tap a middle point inside the manhole."
            : (mhUi.flowPts.length === 2 ? "Tap where flow exits." : "Tap where flow enters (on or outside the rim).");
        }
        return;
      }
      if (mhUi.tool === "pipe") { addPipeRay(hole, pt); return; }
      canvas.setPointerCapture(e.pointerId);
      mhUi.stroke = { id: uid(), points: [pt] };
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!mhUi.stroke || mhUi.tool !== "draw" || mhUi.holeId !== hole.id) return;
      e.preventDefault();
      mhUi.stroke.points.push(toSketch(e));
      var tmp = { sketch: { strokes: (hole.sketch.strokes || []).concat([mhUi.stroke]), rays: hole.sketch.rays, flows: hole.sketch.flows } };
      var ctx = canvas.getContext("2d");
      drawMhSketch(ctx, tmp, canvas.width, canvas.height);
    });
    function endStroke(e) {
      if (!mhUi.stroke || mhUi.tool !== "draw" || mhUi.holeId !== hole.id) return;
      if (e) e.preventDefault();
      if (mhUi.stroke.points.length > 1) {
        hole.sketch.strokes.push(mhUi.stroke);
        mhSketchPush(hole, "stroke", mhUi.stroke.id);
        scheduleSave();
      }
      mhUi.stroke = null;
      redrawHoleCanvas(hole);
    }
    canvas.addEventListener("pointerup", endStroke);
    canvas.addEventListener("pointercancel", endStroke);
  }
  function renderManholes() {
    var root = $("mhForm");
    if (!root) return;
    var sheet = ensureManholes();
    var unit = "sFt";
    var unitLbl = " (" + unit + ")";
    var html = '<div class="mh-head">';
    html += '<label class="fld"><span>Job name</span><input id="mhJobName" type="text" value="' + esc(sheet.jobName || "") + '"></label>';
    html += '<label class="fld"><span>Job no.</span><input id="mhJobNo" type="text" value="' + esc(sheet.jobNo || "") + '"></label>';
    html += '<label class="fld"><span>Page</span><div style="display:flex;gap:6px;align-items:center"><input id="mhPage" type="text" value="' + esc(sheet.page || "") + '" style="flex:1"> <span>of</span> <input id="mhPageOf" type="text" value="' + esc(sheet.pageOf || "") + '" style="flex:1"></div></label>';
    html += '<label class="fld"><span>Notes</span><input id="mhNotes" type="text" value="' + esc(sheet.notes || "") + '"></label>';
    html += '<label class="fld"><span>Note taker</span><input id="mhTaker" type="text" value="' + esc(sheet.noteTaker || "") + '"></label>';
    html += '<label class="fld"><span>Note taker date</span><input id="mhTakerDate" type="date" value="' + esc(sheet.noteTakerDate || "") + '"></label>';
    html += '<label class="fld"><span>Checked by</span><input id="mhChecked" type="text" value="' + esc(sheet.checkedBy || "") + '"></label>';
    html += '<label class="fld"><span>Checked date</span><input id="mhCheckedDate" type="date" value="' + esc(sheet.checkedByDate || "") + '"></label></div>';
    html += '<p class="hint">Each card is one manhole (4 print per page). The sketch starts with a plan-view circle and north arrow. Use Draw for pipe ticks, Pipe to drop a bearing line, or Flow to tap enter → inside → exit and store a smooth arrow as vectors.</p>';
    sheet.holes.forEach(function (hole, hi) {
      html += '<article class="mh-card" data-hid="' + esc(hole.id) + '"><div class="mh-card-grid">';
      html += '<div class="mh-sketch-col"><div class="mh-canvas-wrap"><canvas data-mhcv="' + esc(hole.id) + '" width="' + (SK_W * 2) + '" height="' + (SK_H * 2) + '"></canvas></div>';
      html += '<div class="mh-tools">' +
        '<button type="button" class="btn btn-sm' + (mhUi.tool === "draw" ? " on" : "") + '" data-tool="draw">Draw</button>' +
        '<button type="button" class="btn btn-sm' + (mhUi.tool === "flow" ? " on" : "") + '" data-tool="flow">Flow</button>' +
        '<button type="button" class="btn btn-sm' + (mhUi.tool === "pipe" ? " on" : "") + '" data-tool="pipe">Pipe</button>' +
        '<button type="button" class="btn btn-sm" data-mhundo>Undo</button>' +
        '<label class="hint" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-mhsnap' + (mhUi.snap ? " checked" : "") + "> Snap to rim</label>" +
        '<label class="hint" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-mhlink' + (mhUi.link ? " checked" : "") + "> Link to pipe table</label></div>";
      html += '<p class="hint" id="mhHint-' + esc(hole.id) + '">' +
        (mhUi.tool === "flow" ? "Tap where flow enters (on or outside the rim)." : "Draw pipe directions from the circle, or switch to Flow.") + "</p>";
      if ((hole.sketch.flows || []).length) {
        html += '<div class="mh-flow-list">';
        hole.sketch.flows.forEach(function (fl, fi) {
          html += "<div" + (mhUi.selectedFlow === fl.id ? " style=\"font-weight:700\"" : "") + "><span>Flow " + (fi + 1) + "  " + esc(fmtBrg(fl.bearingIn)) + " in \u2192 " + esc(fmtBrg(fl.bearingOut)) + " out</span>" +
            '<button type="button" class="btn btn-sm" data-delflow="' + esc(fl.id) + '">Delete</button></div>';
        });
        html += "</div>";
      }
      html += '<label class="fld"><span>Point # <span class="hint">(rim / lid shot)</span></span><input data-hf="pointNo" type="text" value="' + esc(hole.pointNo || "") + '" autocomplete="off"></label>';
      html += '<label class="fld"><span>Rim elevation' + esc(unitLbl) + '</span><div style="display:flex;gap:6px"><input data-hf="rimElev" data-len="3" type="text" autocapitalize="off" spellcheck="false" value="' + esc(hole.rimElev || "") + '" style="flex:1"><button type="button" class="btn btn-sm" data-rlookup>Look up</button></div>' +
        (hole.rimSource ? '<span class="hint">' + esc(hole.rimSource) + "</span>" : "") + "</label></div>";
      html += '<div><label class="fld mh-desc"><span>Description</span><input data-hf="desc1" type="text" value="' + esc(hole.desc1 || "") + '" placeholder="Line 1"><input data-hf="desc2" type="text" value="' + esc(hole.desc2 || "") + '" placeholder="Line 2" style="margin-top:4px"></label>';
      html += '<div style="overflow-x:auto"><table class="mh-pipes"><thead><tr><th>PT#</th><th>DIP' + esc(unitLbl) + "</th><th>IN/OUT</th><th>SIZE/TYPE</th><th>I.E." + esc(unitLbl) + "</th><th>NOTES</th></tr></thead><tbody>";
      hole.pipes.forEach(function (row, ri) {
        html += '<tr data-ri="' + ri + '">';
        html += '<td><input data-pf="pt" type="text" value="' + esc(row.pt || "") + '"></td>';
        html += '<td><input data-pf="dip" data-len="3" type="text" autocapitalize="off" spellcheck="false" value="' + esc(row.dip || "") + '"></td>';
        html += '<td><select data-pf="inout"><option value=""></option><option value="IN"' + (row.inout === "IN" ? " selected" : "") + '>IN</option><option value="OUT"' + (row.inout === "OUT" ? " selected" : "") + ">OUT</option></select></td>";
        html += '<td><input data-pf="sizeType" type="text" value="' + esc(row.sizeType || "") + '"></td>';
        html += '<td><input data-pf="ie" data-len="3" type="text" autocapitalize="off" spellcheck="false" value="' + esc(row.ie || "") + '">' + (row.ieComputed ? '<div class="mh-ie-computed">computed (Rim \u2212 Dip)</div>' : "") + "</td>";
        html += '<td><input data-pf="notes" type="text" value="' + esc(row.notes || "") + '"></td></tr>';
      });
      html += '</tbody></table></div><div class="actions"><button type="button" class="btn btn-sm" data-addpipe>Add pipe row</button>' +
        (sheet.holes.length > 1 ? '<button type="button" class="btn btn-sm" data-delhole>Remove manhole</button>' : "") + "</div></div></div></article>";
    });
    root.innerHTML = html;
    function readSheetHead() {
      sheet.jobName = $("mhJobName").value; sheet.jobNo = $("mhJobNo").value;
      sheet.page = $("mhPage").value; sheet.pageOf = $("mhPageOf").value;
      sheet.notes = $("mhNotes").value; sheet.noteTaker = $("mhTaker").value;
      sheet.noteTakerDate = $("mhTakerDate").value; sheet.checkedBy = $("mhChecked").value;
      sheet.checkedByDate = $("mhCheckedDate").value;
      scheduleSave();
    }
    root.querySelectorAll(".mh-head input").forEach(function (el) {
      el.addEventListener("input", readSheetHead);
      el.addEventListener("change", readSheetHead);
    });
    root.querySelectorAll(".mh-card").forEach(function (card) {
      var hole = findHole(card.getAttribute("data-hid"));
      if (!hole) return;
      var cv = card.querySelector("canvas");
      if (cv) { drawMhSketch(cv.getContext("2d"), hole, cv.width, cv.height, mhUi.holeId === hole.id ? mhUi.flowPts : null); bindMhCanvas(cv, hole); }
      card.querySelectorAll("[data-tool]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          mhUi.tool = btn.getAttribute("data-tool");
          mhUi.flowPts = [];
          mhUi.holeId = hole.id;
          renderManholes();
        });
      });
      var un = card.querySelector("[data-mhundo]");
      if (un) un.addEventListener("click", function () { mhUi.holeId = hole.id; undoMhSketch(hole); });
      var sn = card.querySelector("[data-mhsnap]");
      if (sn) sn.addEventListener("change", function () { mhUi.snap = sn.checked; });
      var lk = card.querySelector("[data-mhlink]");
      if (lk) lk.addEventListener("change", function () { mhUi.link = lk.checked; });
      card.querySelectorAll("[data-delflow]").forEach(function (btn) {
        btn.addEventListener("click", function () { deleteFlow(hole, btn.getAttribute("data-delflow")); });
      });
      card.querySelectorAll("[data-hf]").forEach(function (inp) {
        inp.addEventListener("input", function () {
          hole[inp.getAttribute("data-hf")] = inp.value;
          if (inp.getAttribute("data-hf") === "pointNo") warnIfPointIssue(inp.value);
          if (inp.getAttribute("data-hf") === "rimElev") { hole.rimSource = "manual"; recomputeHoleIEs(hole); refreshPipeIEs(card, hole); }
          scheduleSave();
        });
      });
      var lu = card.querySelector("[data-rlookup]");
      if (lu) lu.addEventListener("click", function () {
        if (!hole.pointNo) { toast("Enter the rim Point # first"); return; }
        var ev = lookupElev(hole.pointNo);
        if (ev === null) { toast("No elevation found for point " + hole.pointNo + " in logged or imported points"); return; }
        hole.rimElev = String(ev);
        hole.rimSource = "looked up from point " + hole.pointNo;
        recomputeHoleIEs(hole);
        scheduleSave();
        renderManholes();
      });
      card.querySelectorAll("tr[data-ri]").forEach(function (tr) {
        var ri = Number(tr.getAttribute("data-ri"));
        tr.querySelectorAll("[data-pf]").forEach(function (inp) {
          inp.addEventListener("input", function () {
            var f = inp.getAttribute("data-pf");
            hole.pipes[ri][f] = inp.value;
            if (f === "ie") hole.pipes[ri].ieComputed = false;
            if (f === "dip") { if (hole.pipes[ri].ieComputed || pointKey(hole.pipes[ri].ie) === "") { hole.pipes[ri].ieComputed = true; computePipeIE(hole, hole.pipes[ri]); } refreshPipeIEs(card, hole); }
            if (f === "pt") warnIfPointIssue(inp.value);
            scheduleSave();
          });
          inp.addEventListener("change", function () {
            var f = inp.getAttribute("data-pf");
            hole.pipes[ri][f] = inp.value;
            scheduleSave();
          });
        });
      });
      var ap = card.querySelector("[data-addpipe]");
      if (ap) ap.addEventListener("click", function () { hole.pipes.push(emptyPipeRow()); scheduleSave(); renderManholes(); });
      var dh = card.querySelector("[data-delhole]");
      if (dh) dh.addEventListener("click", function () {
        if (!confirm("Remove this manhole?")) return;
        sheet.holes = sheet.holes.filter(function (h) { return h.id !== hole.id; });
        if (!sheet.holes.length) sheet.holes = [emptyManhole()];
        scheduleSave(); renderManholes();
      });
    });
    updatePointRangeDisplay();
  }
  function refreshPipeIEs(card, hole) {
    card.querySelectorAll("tr[data-ri]").forEach(function (tr) {
      var ri = Number(tr.getAttribute("data-ri"));
      var row = hole.pipes[ri];
      if (!row) return;
      var ie = tr.querySelector('[data-pf="ie"]');
      if (ie && row.ieComputed) ie.value = row.ie || "";
      var mark = tr.querySelector(".mh-ie-computed");
      if (row.ieComputed && row.ie && !mark) {
        var td = ie && ie.parentNode;
        if (td) { var d = document.createElement("div"); d.className = "mh-ie-computed"; d.textContent = "computed (Rim \u2212 Dip)"; td.appendChild(d); }
      }
      if (!row.ieComputed && mark) mark.remove();
    });
  }

  function printCss() {
    return "body{font-family:Calibri,Arial,sans-serif;color:#111;margin:0;padding:12px;background:#fff}" +
      "h1,h2{margin:0 0 6px} table{border-collapse:collapse;width:100%;font-size:11px}" +
      "th,td{border:1px solid #111;padding:3px 5px;vertical-align:top}" +
      ".hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:10px}" +
      ".hdr img{max-height:48px;max-width:160px}" +
      ".meta{font-size:12px;margin:0 0 10px;line-height:1.45}" +
      ".muted{color:#444} .badge{font-weight:700}" +
      "@page{size:letter;margin:0.45in}" +
      "@media print{body{padding:0}}";
  }
  function printLogoHtml() {
    if (profile && profile.logoDataUrl) return '<img alt="" src="' + profile.logoDataUrl + '">';
    var name = (profile && profile.companyName) || (config && config.productName) || "Field Notes";
    return "<div style=\"font-weight:800;font-size:18px\">" + esc(name) + "</div>";
  }
  function openPrint(title, body, extraCss) {
    var html = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>" + esc(title) + "</title><style>" +
      printCss() + (extraCss || "") + "</style></head><body>" + body +
      "<script>window.onload=function(){try{window.focus();window.print();}catch(e){}<\/script></body></html>";
    FNPlatform.printHtml(html).catch(function () { toast("Allow pop-ups to print"); });
  }
  function headerMetaHtml() {
    var h = state.header || {};
    var crs = FNCrs.formatLine(crsObj());
    var bits = [];
    bits.push("<strong>" + esc(h.projectTitle || h.jobName || "Field notes") + "</strong>");
    if (h.jobNo) bits.push("Job " + esc(h.jobNo));
    var typ = surveyTypeText(h) || surveyTypeFromJobAndHeader(state);
    if (typ) bits.push(esc(typ));
    if (h.date) bits.push(esc(h.date));
    if (h.weather) bits.push(esc(h.weather));
    if (h.crew || h.partyChief) bits.push("Crew: " + esc([h.partyChief, h.chainman, h.crew].filter(Boolean).join(", ")));
    bits.push(esc(formatPointRangeLine()));
    if (crs) bits.push("CRS: " + esc(crs) + (h.crsEpochConfirmed ? " (epoch confirmed)" : " (epoch not confirmed)"));
    return '<div class="meta">' + bits.join("<br>") + "</div>";
  }
  function printFieldNotes() {
    var evs = (state.events || []).slice().sort(function (a, b) { return eventSortKey(a).localeCompare(eventSortKey(b)); });
    var body = '<div class="hdr">' + printLogoHtml() + "<div><h1>Field Notes</h1></div></div>" + headerMetaHtml();
    if (!evs.length) body += '<p class="muted">No entries were logged this day.</p>';
    evs.forEach(function (ev) {
      body += '<div style="margin:0 0 8px;border-bottom:1px solid #ddd;padding-bottom:6px">';
      body += "<strong>" + esc(eventLabel(ev)) + "</strong> " + esc(ev.time || "");
      var pt = eventPoint(ev);
      if (pt) body += " &middot; Point " + esc(pt);
      if (ev.status) body += " &middot; " + esc(ev.status);
      if (ev.type === "gnss_base" || ev.type === "network_rtk" || ev.type === "field_collection" || ev.type === "stake_point") {
        var det = eventDetails(ev);
        if (det) body += "<div>" + esc(det) + "</div>";
      }
      if (fieldNotesText(ev.notes)) body += "<div>" + esc(fieldNotesText(ev.notes)) + "</div>";
      if (ev.type === "ts_setup") {
        var tsum = tsSummary(ev);
        if (tsum) body += "<div>" + esc(tsum) + "</div>";
        else if (ev.check) {
          var c = ev.check;
          var bits = [];
          if (c.hdObs || c.hdRec) bits.push("HD " + fmtRes(knownMinusMeasured(c.hdObs, c.hdRec)));
          if (c.elevObs || c.elevRec) bits.push("V " + (verticalCFText("", c.elevObs, c.elevRec, false) || "\u2014"));
          if (c.nObs || c.nRec) bits.push("dN " + fmtRes(knownMinusMeasured(c.nObs, c.nRec)));
          if (c.eObs || c.eRec) bits.push("dE " + fmtRes(knownMinusMeasured(c.eObs, c.eRec)));
          if (bits.length) body += "<div>Previously saved check: " + esc(bits.join(", ")) + "</div>";
        }
      }
      if (ev.warnOutside || ev.warnDuplicate) body += '<div class="muted">Point-number warning on this entry.</div>';
      body += "</div>";
    });
    if (state.level && levelHasData(state.level)) {
      var calc = levelCompute();
      body += "<h2>Level notes</h2>" + levelHeadLines().map(function (t) { return "<p><b>" + esc(t) + "</b></p>"; }).join("") + "<table><thead><tr>" + LEVEL_COLS.map(function (c) { return "<th>" + esc(c) + "</th>"; }).join("") + "</tr></thead><tbody>";
      levelTableRows(calc).forEach(function (r) {
        body += "<tr>" + r.map(function (v) { return "<td>" + esc(v) + "</td>"; }).join("") + "</tr>";
      });
      body += "</tbody></table><p>" + esc(levelSummaryText(calc)) + "</p>";
    }
    openPrint("Field Notes", body);
  }
  function printControl() {
    var rows = [];
    (state.events || []).forEach(function (ev) {
      if (ev.type === "ts_setup" && ev.check && ev.check.pt) rows.push({ ev: ev, ch: ev.check, kind: "TS backsight check" });
      if (ev.type === "ts_setup" && ev.fields && ev.fields.residuals) rows.push({ ev: ev, ch: ev.fields.residuals, kind: "TS residuals", residuals: ev.fields.residuals });
      if (ev.type === "bs_check" || ev.type === "rover_check") {
        var ch = ev.check || ev.fields || {};
        rows.push({ ev: ev, ch: ch, kind: eventLabel(ev) });
      }
    });
    var body = '<div class="hdr">' + printLogoHtml() + "<div><h1>Control Check Report</h1></div></div>" + headerMetaHtml();
    body += "<table><thead><tr><th>Kind</th><th>Point</th><th>\u0394N (known \u2212 meas.)</th><th>\u0394E</th><th>V (C=/F=)</th><th>\u0394HD</th><th>Tol</th><th>Status</th></tr></thead><tbody>";
    if (!rows.length) body += '<tr><td colspan="8">No measured checks have been logged against control.</td></tr>';
    rows.forEach(function (r) {
      var c = r.ch;
      if (r.residuals) {
        body += "<tr><td>" + esc(r.kind) + "</td><td>" + esc(eventPoint(r.ev)) + "</td><td colspan=\"6\">" +
          esc(residualsSummary(r.residuals) || "No residuals entered") + "</td></tr>";
        return;
      }
      var rd = checkShotDeltas(c);
      body += "<tr><td>" + esc(r.kind) + "</td><td>" + esc(c.pt || eventPoint(r.ev)) + "</td><td>" +
        esc(rd.dN || "\u2014") + "</td><td>" + esc(rd.dE || "\u2014") + "</td><td>" +
        esc(rd.dV || "\u2014") + "</td><td>" + esc(rd.dH || "\u2014") + "</td><td>" +
        esc(c.tol || "") + "</td><td>" + esc(checkStatus(c)) + "</td></tr>";
    });
    body += "</tbody></table>";
    if ((state.controlList || []).length) {
      body += "<h2>Published control (" + esc(unitTag()) + ")</h2><table><thead><tr><th>Point</th><th>N</th><th>E</th><th>Z</th><th>Desc</th></tr></thead><tbody>";
      state.controlList.forEach(function (p) {
        var su1 = pointSrcUnit(p); body += "<tr><td>" + esc(p.name) + "</td><td>" + esc(dispCoord(p.n, su1)) + "</td><td>" + esc(dispCoord(p.e, su1)) + "</td><td>" + esc(dispCoord(p.z, su1)) + "</td><td>" + esc(p.desc) + "</td></tr>";
      });
      body += "</tbody></table>";
    }
    openPrint("Control Check Report", body);
  }
  function printDaily() {
    var d = ensureDaily();
    var L = dailyLabels();
    var css = ".dfr{border:2px solid #111}.dfr-title{background:#111;color:#fff;text-align:center;padding:8px;margin:0;letter-spacing:.08em;font-size:16px}" +
      ".dfr-head{display:grid;grid-template-columns:1fr 1fr}.cell{border:1px solid #111;padding:4px 8px;font-size:12px}" +
      ".sec{background:#111;color:#fff;text-align:center;padding:4px;font-weight:800;letter-spacing:.06em}" +
      "table{border-collapse:collapse;width:100%} th,td{border:1px solid #111;padding:4px 6px;font-size:11px}" +
      ".sign{display:grid;grid-template-columns:1.1fr 1.2fr .7fr;gap:8px;padding:8px;border-top:1px solid #111}" +
      ".sign img{max-height:54px;border-bottom:1px solid #111}" +
      ".who{font-size:11px;font-weight:700}";
    function rowPair(a, av, b, bv) {
      return '<div class="cell"><strong>' + esc(a) + "</strong> " + esc(av || "") + "</div>" +
        '<div class="cell"><strong>' + esc(b) + "</strong> " + esc(bv || "") + "</div>";
    }
    function ttab(key, title) {
      var html = '<div class="sec">' + esc(title) + "</div><table><thead><tr><th>" + esc(L.personnelLabel) + "</th><th>" + esc(L.regHoursLabel) + "</th><th>" + esc(L.otHoursLabel) + "</th><th>" + esc(L.phaseLabel) + "</th><th>" + esc(L.taskLabel) + "</th><th>" + esc(L.crewLabel) + "</th></tr></thead><tbody>";
      (d.times[key] || []).forEach(function (r) {
        html += "<tr><td>" + esc(r.personnel) + "</td><td>" + esc(r.regHours) + "</td><td>" + esc(r.otHours) + "</td><td>" + esc(r.phase) + "</td><td>" + esc(r.task) + "</td><td>" + esc(r.crew) + "</td></tr>";
      });
      return html + "</tbody></table>";
    }
    var body = '<div class="dfr"><h1 class="dfr-title">' + esc(L.title) + "</h1><div class=\"dfr-head\">";
    body += rowPair(L.projectNameLabel, d.projectName, L.clientLabel, d.client);
    body += rowPair(L.dateReceivedLabel, d.dateReceived, L.jobNumberLabel, d.jobNumber);
    body += rowPair(L.workOrderedByLabel, d.workOrderedBy, L.datePerformedLabel, d.datePerformed);
    body += '<div class="cell" style="grid-column:1/-1"><strong>' + esc(L.receivedByLabel) + "</strong> " + esc(d.receivedBy || "") + "</div>";
    body += '<div class="cell" style="grid-column:1/-1"><strong>Point range</strong> ' + esc(formatPointRangeLine()) + "</div></div>";
    body += ttab("onSite", L.onSiteTitle) + ttab("offSite", L.offSiteTitle) + ttab("travel", L.travelTitle);
    body += '<div class="sec">' + esc(L.detailedTitle) + "</div><div class=\"cell\" style=\"min-height:80px;white-space:pre-wrap\">" + esc(d.detailedWork || "") + "</div>";
    body += '<div class="dfr-head">';
    body += '<div class="cell">' + esc(L.lodgingLabel) + " " + esc(d.lodging || "Y / N") + "<br>" + esc(L.overnightLabel) + " " + esc(d.overnight || "") + "<br>" + esc(L.mealsLabel) + " " + esc(d.meals || "Y / N") + "</div>";
    body += '<div class="cell">' + esc(L.otherExpensesLabel) + " " + esc(d.otherExpenses || "Y / N") + "<br>" + esc(L.repOnSiteLabel) + " " + esc(d.repOnSite || "Y / N") + "</div>";
    body += '<div class="cell">' + esc(L.mileageLabel) + " " + esc(d.mileage || "") + "<br>" + esc(L.fromOfficeLabel) + " " + esc(d.fromOffice || "") + "</div></div>";
    body += '<div class="cell"><em>' + esc(L.authorizationNote) + "</em></div>";
    function sig(s, lab, optional) {
      return '<div class="sign"><div><strong>' + esc(L.nameLabel) + "</strong> " + esc(s.name || "") + '</div><div><strong>' + esc(L.signedLabel) + "</strong> " +
        (s.sigDataUrl ? '<img alt="signature" src="' + s.sigDataUrl + '">' : "") + "</div><div><strong>" + esc(L.dateLabel) + "</strong> " + esc(s.date || "") +
        '</div><div class="who" style="grid-column:1/-1">' + esc(lab) + (optional ? " (optional)" : "") + "</div></div>";
    }
    body += sig(d.crewSigner, L.crewSignerLabel, false) + sig(d.clientSigner, L.clientSignerLabel, true) + "</div>";
    openPrint(L.title, body, css);
  }

  function printManholes() {
    var sheet = ensureManholes();
    var unit = unitTag();
    var css = ".page{page-break-after:always;border:2px solid #111;padding:0 0 4px;margin:0 0 16px}" +
      ".page:last-child{page-break-after:auto}" +
      ".mhph{display:grid;grid-template-columns:160px 1fr 1fr;gap:2px 12px;padding:8px 10px 6px;font-size:11px;align-items:end}" +
      ".mhph .logo{grid-row:1/3}.mhph img{max-height:40px;max-width:140px}" +
      ".line{border-bottom:1px solid #111;min-height:16px;font-size:12px}" +
      ".lab{font-size:10px;font-weight:700;letter-spacing:.04em}" +
      ".hole{display:grid;grid-template-columns:1.05fr 1.35fr;border-top:2px solid #111;min-height:2.15in}" +
      ".sk{padding:6px 8px 4px;display:flex;flex-direction:column}" +
      ".sk svg{width:100%;height:auto;max-height:1.55in}" +
      ".ptn{margin-top:auto;font-size:12px;font-weight:700;border-bottom:1px solid #111;padding-top:4px}" +
      ".rt{padding:6px 8px 6px 0} .rt .dlab{font-size:10px;font-weight:700;letter-spacing:.06em}" +
      ".dln{border-bottom:1px solid #111;min-height:16px;font-size:11px;margin-bottom:2px}" +
      "table{width:100%;border-collapse:collapse;margin-top:4px} th,td{border:1px solid #111;padding:2px 3px;font-size:9px;height:16px}" +
      "th{font-weight:700} .iecomp{font-size:7px;color:#333}";
    var pages = [];
    for (var i = 0; i < sheet.holes.length; i += 4) pages.push(sheet.holes.slice(i, i + 4));
    if (!pages.length) pages = [[]];
    var total = pages.length;
    var body = "";
    pages.forEach(function (group, pi) {
      body += '<div class="page"><div class="mhph"><div class="logo">' + printLogoHtml() + "</div>";
      body += '<div><div class="lab">JOB NAME</div><div class="line">' + esc(sheet.jobName || "") + "</div></div>";
      body += '<div><div class="lab">PAGE &nbsp;&nbsp; ' + esc(sheet.page || String(pi + 1)) + " &nbsp; OF &nbsp; " + esc(sheet.pageOf || String(total)) + '</div><div class="lab" style="margin-top:6px">JOB NO.</div><div class="line">' + esc(sheet.jobNo || "") + "</div></div>";
      body += '<div><div class="lab">NOTES:</div><div class="line">' + esc(sheet.notes || "") + "</div></div>";
      body += '<div><div class="lab">NOTE TAKER</div><div class="line">' + esc(sheet.noteTaker || "") + ' &nbsp; DATE ' + esc(sheet.noteTakerDate || "") + "</div>" +
        '<div class="lab" style="margin-top:4px">CHECKED BY</div><div class="line">' + esc(sheet.checkedBy || "") + " &nbsp; DATE " + esc(sheet.checkedByDate || "") + "</div></div></div>";
      for (var k = 0; k < 4; k++) {
        var hole = group[k] || emptyManhole();
        var pipes = (hole.pipes || []).slice();
        while (pipes.length < 5) pipes.push(emptyPipeRow());
        body += '<div class="hole"><div class="sk">' + sketchSvg(hole, 280, 200) +
          '<div class="ptn">POINT # ' + esc(hole.pointNo || "") + (hole.rimElev ? " &nbsp; Rim " + esc(dispLen(hole.rimElev)) + (unit ? " " + unit : "") : "") + "</div></div>";
        body += '<div class="rt"><div class="dlab">DESCRIPTION</div><div class="dln">' + esc(hole.desc1 || "") + '</div><div class="dln">' + esc(hole.desc2 || "") + "</div>";
        body += "<table><thead><tr><th>PT#</th><th>DIP</th><th>IN/<br>OUT</th><th>SIZE/<br>TYPE</th><th>I.E.</th><th>NOTES</th></tr></thead><tbody>";
        pipes.forEach(function (r) {
          body += "<tr><td>" + esc(r.pt || "") + "</td><td>" + esc(dispLen(r.dip || "")) + "</td><td>" + esc(r.inout || "") + "</td><td>" + esc(r.sizeType || "") + "</td><td>" + esc(dispLen(r.ie || "")) +
            (r.ieComputed && r.ie ? '<div class="iecomp">computed</div>' : "") + "</td><td>" + esc(r.notes || "") + "</td></tr>";
        });
        body += "</tbody></table></div></div>";
      }
      body += "</div>";
    });
    openPrint("Manhole Dips", body, css);
  }

  function csvEscape(v) { return /[",\n]/.test(String(v == null ? "" : v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v == null ? "" : v); }
  function toCsv(rows) { return rows.map(function (r) { return r.map(csvEscape).join(","); }).join("\n"); }
  function entriesCsv() {
    var typ = surveyTypeText(state.header) || surveyTypeFromJobAndHeader(state);
    var rows = [["time","type","point","notes","status","details","importedFrom","warnOutside","warnDuplicate","surveyType"]];
    (state.events || []).forEach(function (ev) {
      var details = "";
      details = eventDetails(ev);
      /* v67: imported rod / prism height recorded for this shot */
      var rh = rodShotHeight(ev);
      if (rh) details = [details, (rh.kind === "prism" ? "Prism height = " : "Rod height = ") + dispLen(rh.h, { label: true }) + (rodMeasuredTo(rh.m) ? " (" + rodMeasuredTo(rh.m) + ")" : "")].filter(Boolean).join("; ");
      rows.push([ev.time || "", ev.type || "", eventPoint(ev), fieldNotesText(ev.notes), ev.status || "", details, ev.importedFrom || "", ev.warnOutside ? "Y" : "", ev.warnDuplicate ? "Y" : "", typ]);
    });
    return toCsv(rows);
  }
  function pointsCsv(list) {
    var tag = unitTag(), rows = [["point","n (" + tag + ")","e (" + tag + ")","z (" + tag + ")","desc","lat","lon","used","source","refFrame","epoch"]];
    (list || []).forEach(function (p) { var su = pointSrcUnit(p); rows.push([p.name || p.pt || "", dispCoord(p.n || "", su), dispCoord(p.e || "", su), dispCoord(p.z || "", su), p.desc || "", p.lat || "", p.lon || "", p.used ? "Y" : "", p.sourceFile || p.importedFrom || "", p.refFrame || "", p.epoch || ""]); });
    return toCsv(rows);
  }
  function levelCsv() {
    var calc = levelCompute();
    var rows = [];
    var hl = levelHeadLines();
    if (hl.length) { rows.push([hl[0]]); rows.push([hl[1]]); }
    rows.push(LEVEL_COLS.slice());
    levelTableRows(calc).forEach(function (r) { rows.push(r); });
    if (levelSummaryText(calc)) rows.push([levelSummaryText(calc)]);
    return toCsv(rows);
  }
  function downloadCsv() {
    FNPlatform.saveBlob(new Blob([entriesCsv()], { type: "text/csv" }), "field-notes-entries.csv");
  }

  function eventLonLat(ev) {
    var f = ev.fields || {};
    var lat = num(ev.lat || f.lat), lon = num(ev.lon || f.lon);
    if (lat !== null && lon !== null) return { lon: lon, lat: lat, source: "geographic" };
    var e = num(f.e || ev.e), n = num(f.n || ev.n);
    if (e === null || n === null) return null;
    if (!state.header.crsZone) return null;
    try {
      var ll = FNCrs.gridToLonLat(e, n, state.header.crsZone, state.header.crsUnits || "us-ft");
      if (ll && ll.lon != null) return { lon: ll.lon, lat: ll.lat, source: "grid" };
    } catch (err) {}
    return null;
  }
  function pointLonLat(p) {
    var got = resolvePointLonLat(p);
    if (got && got.lat != null && got.lon != null) return { lon: got.lon, lat: got.lat, source: got.source };
    return null;
  }
  function pointZoneId(p, override) {
    if (override) return override;
    if (p && (p.crsZone || p.zone)) return p.crsZone || p.zone;
    if (navOverride) return "";
    return (state.header && state.header.crsZone) || "";
  }
  function pointUnitsId(p, override) {
    if (override) return override;
    if (p && (p.crsUnits || p.units)) return p.crsUnits || p.units;
    if (navOverride) return "us-ft";
    return (state.header && state.header.crsUnits) || "us-ft";
  }
  function fmtLatLonNum(x) {
    if (x == null || isNaN(Number(x))) return "";
    return Number(x).toFixed(8);
  }
  function mapsDirUrl(lat, lon) {
    var dest = fmtLatLonNum(lat) + "," + fmtLatLonNum(lon);
    return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(dest) + "&travelmode=driving";
  }
  function mapsViewUrl(lat, lon) {
    var q = fmtLatLonNum(lat) + "," + fmtLatLonNum(lon);
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
  }
  function resolvePointLonLat(p, opts) {
    opts = opts || {};
    if (!p) return { missing: "coords" };
    var lat = num(p.lat), lon = num(p.lon);
    if (lat !== null && lon !== null) {
      return { lon: lon, lat: lat, source: "geographic", needZone: false };
    }
    var e = num(p.e), n = num(p.n);
    if (e === null || n === null) return { missing: "coords", needZone: false };
    var zone = pointZoneId(p, opts.zone);
    var units = pointUnitsId(p, opts.units);
    if (!zone || zone === "GEOGRAPHIC") {
      return { missing: "zone", needZone: true, e: e, n: n, units: units };
    }
    try {
      var ll = FNCrs.gridToLonLat(e, n, zone, units);
      if (ll && ll.lon != null && ll.lat != null && !ll.skipped) {
        return { lon: ll.lon, lat: ll.lat, source: "grid", zone: zone, units: units, needZone: false };
      }
    } catch (err) {
      return { missing: "convert", needZone: false, error: String((err && err.message) || err), zone: zone, units: units };
    }
    return { missing: "convert", needZone: false, zone: zone, units: units };
  }
  function listNavigatePoints() {
    if (navOverride) return navOverride.slice();
    var out = [];
    function add(p, source, index) {
      if (!p) return;
      out.push({
        name: p.name || p.pt || p.point || "",
        desc: p.desc || p.code || "",
        n: p.n, e: p.e, lat: p.lat, lon: p.lon,
        crsZone: p.crsZone || p.zone || "",
        crsUnits: p.crsUnits || p.units || "",
        source: source,
        raw: p,
        index: index
      });
    }
    (state.controlList || []).forEach(function (p, i) {
      add(p, p.calculated ? "calculated" : "control", i);
    });
    (state.importedPoints || []).forEach(function (p, i) {
      add(p, p.calculated ? "calculated" : "imported", i);
    });
    out.sort(function (a, b) {
      return String(a.name || "").localeCompare(String(b.name || ""), "en", { numeric: true, sensitivity: "base" });
    });
    return out;
  }
  function zoneOptionsHtml(selected) {
    var cur = selected || "";
    var resolved = (FNCrs.resolveZoneId && cur) ? FNCrs.resolveZoneId(cur) : cur;
    var html = '<option value="">Select zone\u2026</option>';
    var open = "";
    (FNCrs.zoneOptions() || []).forEach(function (z) {
      if (!z || z.id === "GEOGRAPHIC") return;
      var g = z.group || "Other";
      if (g !== open) {
        if (open) html += "</optgroup>";
        html += '<optgroup label="' + esc(g === "UTM" ? "UTM" : "State plane \u2014 " + g) + '">';
        open = g;
      }
      var sel = (z.id === cur || z.id === resolved) ? " selected" : "";
      html += '<option value="' + esc(z.id) + '"' + sel + ">" + esc(z.label) + "</option>";
    });
    if (open) html += "</optgroup>";
    return html;
  }
  function unitsOptionsHtml(selected) {
    var cur = selected || "us-ft";
    var opts = [
      ["us-ft", "US survey feet"],
      ["intl-ft", "International feet"],
      ["m", "Metres"]
    ];
    return opts.map(function (o) {
      return '<option value="' + o[0] + '"' + (o[0] === cur ? " selected" : "") + ">" + o[1] + "</option>";
    }).join("");
  }
  function mapsOnline() {
    return typeof navigator === "undefined" || navigator.onLine !== false;
  }
  var lastNavigate = null;
  var navigatePick = null;
  function copyTextValue(text, okMsg) {
    function ok() { toast(okMsg || "Copied"); }
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        ok();
      } catch (err) { toast("Could not copy"); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, fallback);
    } else fallback();
  }
  function openMapsUrl(url) {
    if (!url) return;
    try {
      var w = window.open(url, "_blank", "noopener");
      if (!w) location.href = url;
    } catch (err) {
      location.href = url;
    }
  }
  function openNavigate() {
    navOverride = null;
    navFromHome = false;
    openOverlay("Navigate", "");
    renderNavigateList("");
  }
  function renderNavigateList(query) {
    navigatePick = null;
    lastNavigate = lastNavigate || null;
    var q = String(query || "").trim().toLowerCase();
    var all = listNavigatePoints();
    var rows = all.filter(function (p) {
      if (!q) return true;
      var hay = [p.name, p.desc, p.source, p.lat, p.lon, p.n, p.e].join(" ").toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var hint = mapsOnline()
      ? "Pick an imported or control point. Directions open in the Google Maps app on a phone, or in the browser on a computer."
      : "Google Maps needs a connection. The link is still built, and you can copy the coordinates. Map Library can still show layers already on this device.";
    var html = navFromHome ? '<button type="button" class="btn btn-sm" id="navHomeBack">Navigation</button>' : "";
    html += '<p class="hint">' + esc(hint) + "</p>";
    html += '<label class="fld"><span>Search by point number, name, or description</span>';
    html += '<input id="navSearch" type="search" class="nav-search" placeholder="e.g. 1000 or DC2084" autocomplete="off"></label>';
    if (!all.length) {
      html += '<p class="hint">' + (navFromHome ? "This job has no imported or control points yet. Coordinates are never invented." : "No imported or control points on this day. Import a CSV, add control, or open a job day first. Coordinates are never invented.") + "</p>";
    } else if (!rows.length) {
      html += '<p class="hint">No points match that search.</p>';
    } else {
      html += '<div class="nav-list">';
      rows.forEach(function (p, i) {
        var got = resolvePointLonLat(p.raw);
        var bits = [];
        if (p.desc) bits.push(p.desc);
        bits.push(p.source);
        if (got && got.lat != null) bits.push(fmtLatLonNum(got.lat) + ", " + fmtLatLonNum(got.lon));
        else if (p.n || p.e) bits.push("N " + (p.n || "\u2014") + "  E " + (p.e || "\u2014") + (got && got.needZone ? " \u2014 choose a zone" : ""));
        else bits.push("No coordinates");
        var can = !!(got && got.lat != null) || !!(got && got.needZone);
        html += '<button type="button" class="nav-item" data-nav="' + i + '"' + (can ? "" : " disabled") + ">";
        html += '<div class="name">' + esc(p.name || "(unnamed)") + "</div>";
        html += '<div class="meta">' + esc(bits.join(" \u00b7 ")) + "</div></button>";
      });
      html += "</div>";
    }
    $("ovBody").innerHTML = html;
    $("ovFoot").innerHTML = "";
    $("ovStep").textContent = all.length ? (rows.length + " of " + all.length) : "";
    if ($("navSearch")) {
      $("navSearch").value = query || "";
      $("navSearch").addEventListener("input", function () { renderNavigateList(this.value); });
      try {
        $("navSearch").focus();
        var pos = String(query || "").length;
        $("navSearch").setSelectionRange(pos, pos);
      } catch (err) {}
    }
    if ($("navHomeBack")) $("navHomeBack").onclick = function () { openNavigateHome(); };
    $("ovBody").querySelectorAll("[data-nav]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var item = rows[Number(btn.getAttribute("data-nav"))];
        if (item) renderNavigateDetail(item);
      });
    });
  }
  function renderNavigateDetail(item) {
    navigatePick = item;
    var zoneGuess = pointZoneId(item.raw);
    var unitsGuess = pointUnitsId(item.raw);
    var got = resolvePointLonLat(item.raw, { zone: zoneGuess, units: unitsGuess });
    var html = '<button type="button" class="btn btn-sm" id="navBack">Back to list</button>';
    html += "<h2 style=\"margin:12px 0 4px\">" + esc(item.name || "(unnamed)") + "</h2>";
    var headBits = [item.desc, item.source].filter(Boolean);
    if (headBits.length) html += '<p class="hint">' + esc(headBits.join(" \u00b7 ")) + "</p>";
    if (!mapsOnline()) {
      html += '<p class="hint">Google Maps needs a connection. The URL is still ready to copy or open later. Map Library can still show layers already on this device.</p>';
    }
    if (got && got.needZone) {
      html += '<p class="hint" id="navZoneHint">No zone is set for this point or the job. Choose the state plane zone to convert north/east \u2014 the app will not guess.</p>';
      html += '<div class="grid g2">';
      html += '<label class="fld"><span>Zone</span><select id="navZone">' + zoneOptionsHtml("") + "</select></label>";
      html += '<label class="fld"><span>Grid units</span><select id="navUnits">' + unitsOptionsHtml(unitsGuess) + "</select></label>";
      html += "</div>";
      html += '<div id="navResult"></div>';
      $("ovBody").innerHTML = html;
      $("ovFoot").innerHTML = "";
      $("navBack").onclick = function () { renderNavigateList(($("navSearch") && $("navSearch").value) || ""); };
      function tryConvert() {
        var z = $("navZone") && $("navZone").value;
        var u = $("navUnits") && $("navUnits").value;
        fillNavigateResult(item, resolvePointLonLat(item.raw, { zone: z, units: u }));
      }
      if ($("navZone")) $("navZone").addEventListener("change", tryConvert);
      if ($("navUnits")) $("navUnits").addEventListener("change", tryConvert);
      fillNavigateResult(item, got);
      return;
    }
    html += '<div id="navResult"></div>';
    $("ovBody").innerHTML = html;
    $("ovFoot").innerHTML = "";
    $("navBack").onclick = function () { renderNavigateList(""); };
    fillNavigateResult(item, got);
  }
  function fillNavigateResult(item, got) {
    var box = $("navResult");
    if (!box) return;
    if (!got || got.needZone || got.missing === "zone") {
      box.innerHTML = '<p class="hint">Choose a zone above. Nothing is converted until you do.</p>';
      lastNavigate = { point: item && item.name, missing: "zone" };
      $("ovFoot").innerHTML = "";
      return;
    }
    if (got.missing === "coords") {
      box.innerHTML = '<p class="hint">This point has no latitude/longitude and no north/east. Coordinates are never invented.</p>';
      lastNavigate = { point: item && item.name, missing: "coords" };
      $("ovFoot").innerHTML = "";
      return;
    }
    if (got.missing || got.lat == null || got.lon == null) {
      box.innerHTML = '<p class="hint">Could not convert this point' + (got.error ? (": " + esc(got.error)) : ". Check the zone and units.") + "</p>";
      lastNavigate = { point: item && item.name, missing: got.missing || "convert", error: got.error || "" };
      $("ovFoot").innerHTML = "";
      return;
    }
    var dir = mapsDirUrl(got.lat, got.lon);
    var view = mapsViewUrl(got.lat, got.lon);
    var pair = fmtLatLonNum(got.lat) + ", " + fmtLatLonNum(got.lon);
    lastNavigate = {
      point: item && item.name,
      lat: got.lat,
      lon: got.lon,
      source: got.source,
      zone: got.zone || "",
      units: got.units || "",
      dirUrl: dir,
      viewUrl: view,
      copyText: pair
    };
    var how = got.source === "geographic"
      ? "Using the stored latitude and longitude. No conversion."
      : ("Converted from N " + (item.n || item.raw.n) + ", E " + (item.e || item.raw.e) +
        " with " + zoneLabel(got.zone) + ", " + unitsLabel(got.units) + ".");
    var html = '<p class="hint">' + esc(how) + " Positions are NAD 83 on the GRS80 ellipsoid, plotted as-is with no silent datum shift to WGS 84. Google Maps is a WGS 84 map, so a small offset (typically about a metre) is possible.</p>";
    html += '<p class="nav-ll"><strong>' + esc(pair) + "</strong></p>";
    html += '<p class="hint">Directions URL</p><div class="nav-url" id="navDirUrl">' + esc(dir) + "</div>";
    html += '<p class="hint">Map view URL</p><div class="nav-url" id="navViewUrl">' + esc(view) + "</div>";
    html += '<div class="nav-actions">';
    html += '<button type="button" class="btn btn-primary" id="navDir">Directions in Google Maps</button>';
    html += '<button type="button" class="btn" id="navView">Open in map view</button>';
    html += '<button type="button" class="btn" id="navCopy">Copy lat, lon</button>';
    html += "</div>";
    box.innerHTML = html;
    $("ovFoot").innerHTML = "";
    if ($("navDir")) $("navDir").onclick = function () { openMapsUrl(dir); };
    if ($("navView")) $("navView").onclick = function () { openMapsUrl(view); };
    if ($("navCopy")) $("navCopy").onclick = function () { copyTextValue(pair, "Copied " + pair); };
  }
  function zoneLabel(id) {
    if (!id) return "no zone";
    var z = FNCrs.spcZone && FNCrs.spcZone(id);
    return z && z.label ? z.label : id;
  }
  function unitsLabel(u) {
    if (u === "m") return "metres";
    if (u === "intl-ft") return "international feet";
    return "US survey feet";
  }

  function kmlFolder(name, placemarks) {
    return "<Folder><name>" + esc(name) + "</name>" + placemarks.join("") + "</Folder>";
  }
  function kmlPlacemark(name, desc, ll, style) {
    if (!ll) return "";
    return "<Placemark><name>" + esc(name) + "</name>" + (style ? "<styleUrl>#" + style + "</styleUrl>" : "") +
      "<description><![CDATA[" + desc + "]]></description>" +
      "<Point><coordinates>" + ll.lon + "," + ll.lat + ",0</coordinates></Point></Placemark>";
  }
  function buildKml(photoHrefs) {
    var crs = FNCrs.formatLine(crsObj());
    var hdr = "CRS: " + esc(crs || "not set") + (state.header.crsEpochConfirmed ? " (epoch confirmed)" : "") +
      "<br/>KML is WGS 84. NAD83 geographic positions are plotted as-is with no silent datum shift.<br/>" +
      esc(formatPointRangeLine());
    var styles = '<Style id="st-control"><IconStyle><color>ff00a0ff</color></IconStyle></Style>' +
      '<Style id="st-setup"><IconStyle><color>ff00c000</color></IconStyle></Style>' +
      '<Style id="st-point"><IconStyle><color>ff3a30c0</color></IconStyle></Style>' +
      '<Style id="st-photo"><IconStyle><color>ffd0a000</color></IconStyle></Style>';
    var control = (state.controlList || []).map(function (p) {
      var ll = pointLonLat(p); var desc = [p.desc, p.z ? "elev " + dispCoord(p.z, pointSrcUnit(p)) + " " + unitTag() : "", crs].filter(Boolean).join("<br>");
      return kmlPlacemark(p.name || p.pt, desc, ll, "st-control");
    }).filter(Boolean);
    var setups = [], points = [], photos = [];
    (state.events || []).forEach(function (ev) {
      var ll = eventLonLat(ev);
      var desc = [eventLabel(ev), fieldNotesText(ev.notes), ev.time || "", eventPoint(ev) ? "pt " + eventPoint(ev) : "", crs].filter(Boolean).join("<br>");
      if (ev.type === "photo") {
        var href = photoHrefs && ev.filename ? photoHrefs[ev.filename] : "";
        if (href) desc += "<br/><img src=\"" + href + "\" width=\"240\">";
        photos.push(kmlPlacemark(eventPoint(ev) || ev.filename || "Photo", desc, ll, "st-photo"));
      } else if (ev.type === "gnss_base" || ev.type === "ts_setup" || ev.type === "network_rtk") {
        setups.push(kmlPlacemark(eventPoint(ev) || eventLabel(ev), desc, ll, "st-setup"));
      } else {
        points.push(kmlPlacemark(eventPoint(ev) || eventLabel(ev), desc, ll, "st-point"));
      }
    });
    (state.importedPoints || []).forEach(function (p) {
      var ll = pointLonLat(p);
      points.push(kmlPlacemark(p.name || p.pt, [p.desc, p.z ? "elev " + dispCoord(p.z, pointSrcUnit(p)) + " " + unitTag() : "", crs].filter(Boolean).join("<br>"), ll, "st-point"));
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Field Notes</name><description><![CDATA[' +
      hdr + "]]></description>" + styles +
      kmlFolder("Control", control) + kmlFolder("Setups", setups) + kmlFolder("Points", points) + kmlFolder("Photos", photos) +
      "</Document></kml>";
  }
  function exportEarth() {
    if (!requireCrs("Google Earth export")) return;
    var hrefs = {};
    var chain = Promise.resolve();
    var zip;
    try { zip = new JSZip(); } catch (e) { toast("JSZip is not available"); return; }
    (state.events || []).forEach(function (ev) {
      if (ev.type !== "photo" || !ev.fileId) return;
      chain = chain.then(function () {
        return FNIdb.fileGet(ev.fileId).then(function (rec) {
          if (!rec || !rec.blob) return;
          var name = ev.filename || (eventPoint(ev) || ev.id) + ".jpg";
          ev.filename = name;
          hrefs[name] = "files/" + name;
          zip.file("files/" + name, rec.blob);
        });
      });
    });
    chain.then(function () {
      zip.file("doc.kml", buildKml(hrefs));
      return zip.generateAsync({ type: "blob" });
    }).then(function (blob) {
      return FNPlatform.saveBlob(blob, "field-notes.kmz");
    }).catch(function () { toast("Could not build the KMZ"); });
  }

  function standalone(title, body, extraCss) {
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>" + esc(title) + "</title><style>" + printCss() + (extraCss || "") + "</style></head><body>" + body + "</body></html>";
  }

  function openBsCheck(existing) {
    var ev = existing || { id: uid(), type: "bs_check", time: nowTime(), ts: new Date().toISOString(), fields: {}, check: emptyCheck() };
    var f = ev.fields || {};
    var ch = ev.check || emptyCheck();
    if (!ch.pt) ch.pt = ev.pointNo || f.bsPt || f.pt || "";
    if (!ch.tol && profile && profile.tolerances && profile.tolerances.backsightCheckFt != null) {
      ch.tol = String(profile.tolerances.backsightCheckFt);
    }
    openOverlay("Backsight / check", existing && !existing.__quick ? "Edit" : "New");
    var extra = (f.face1HA || f.orientationCorrection)
      ? '<p class="hint">Circle data (as recorded): ' +
        [f.face1HA ? "F1 HA " + f.face1HA : "", f.face2HA ? "F2 HA " + f.face2HA : "", f.orientationCorrection ? "orient. " + f.orientationCorrection : ""].filter(Boolean).join(" · ") + "</p>"
      : "";
    var measuredPt = fbTxt(f.measuredPt || ch.measuredPt);
    var hasDetail = !!(fbTxt(f.occupied || f.occ) || fbTxt(ch.tol) || fbTxt(ch.hdObs) || fbTxt(ch.hdRec) || fbTxt(ch.elevObs) || fbTxt(ch.elevRec) || fbTxt(ch.nObs) || fbTxt(ch.nRec) || fbTxt(ch.eObs) || fbTxt(ch.eRec));
    $("ovBody").innerHTML = '<div class="grid g2">' +
      fieldHtml("bMeasured", "Measured point (left column)", measuredPt, { ph: "Point number as measured" }) +
      fieldHtml("bPt", "Checked point (CHK / …)", ch.pt, { list: "ctrlList", ph: "Known point checked into" }) +
      fieldHtml("bDN", "\u0394North (known \u2212 measured)", ch.dN, { ph: "e.g. 0.012" }) +
      fieldHtml("bDE", "\u0394East (known \u2212 measured)", ch.dE, { ph: "e.g. -0.008" }) +
      fieldHtml("bDV", "V. dist (known \u2212 measured)", ch.dV, { ph: "+ = F (fill), \u2212 = C (cut)" }) +
      fieldHtml("bDH", "\u0394H. dist (optional)", ch.dH, { ph: "Known \u2212 measured" }) +
      "</div>" +
      '<details class="chk-more"' + (hasDetail ? " open" : "") + '><summary>More: time, occupied point, observed / record values</summary><div class="grid g2">' +
      fieldHtml("bTime", "Time", ev.time, { type: "time" }) +
      fieldHtml("bOcc", "Occupied point", f.occupied || f.occ || "") +
      fieldHtml("bTol", "Tolerance", ch.tol, { ph: "Same units as the observations" }) +
      fieldHtml("bHdO", "HD observed", ch.hdObs) + fieldHtml("bHdR", "HD record", ch.hdRec) +
      fieldHtml("bElO", "Elev observed", ch.elevObs) + fieldHtml("bElR", "Elev record", ch.elevRec) +
      fieldHtml("bNO", "N observed", ch.nObs) + fieldHtml("bNR", "N record", ch.nRec) +
      fieldHtml("bEO", "E observed", ch.eObs) + fieldHtml("bER", "E record", ch.eRec) +
      "</div>" + extra + '<p class="hint">Observed = measured, record = known. The residual shown is known \u2212 measured.</p><p class="hint" id="bRes"></p></details>' +
      '<p class="hint chk-sign-hint">\u0394 = known \u2212 measured. Vertical prints as C= (cut, measured high) or F= (fill, measured low); typing C= or F= prints as typed.</p>' +
      fieldHtml("bNotes", "Notes", ev.notes, { span: true, type: "textarea" });
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="bSave">Save check</button>';
    function readCheck() {
      var prev = ev.check || {};
      return {
        pt: $("bPt").value, tol: $("bTol").value,
        dN: $("bDN").value, dE: $("bDE").value, dV: $("bDV").value, dH: $("bDH").value,
        measuredPt: $("bMeasured").value,
        hdObs: $("bHdO").value, hdRec: $("bHdR").value,
        elevObs: $("bElO").value, elevRec: $("bElR").value,
        nObs: $("bNO").value, nRec: $("bNR").value,
        eObs: $("bEO").value, eRec: $("bER").value
      };
    }
    function showRes() {
      var c = readCheck();
      $("bRes").textContent = "Known \u2212 measured: \u0394N " + fmtRes(knownMinusMeasured(c.nObs, c.nRec)) +
        " · \u0394E " + fmtRes(knownMinusMeasured(c.eObs, c.eRec)) +
        " · V " + (verticalCFText("", c.elevObs, c.elevRec, false) || "\u2014") +
        " · \u0394HD " + fmtRes(knownMinusMeasured(c.hdObs, c.hdRec)) + " · " + checkStatus(c);
    }
    ["bHdO","bHdR","bElO","bElR","bNO","bNR","bEO","bER","bTol"].forEach(function (id) {
      $(id).addEventListener("input", showRes);
    });
    showRes();
    $("bSave").onclick = function () {
      ev.time = $("bTime").value;
      ev.pointNo = $("bPt").value;
      ev.notes = $("bNotes").value;
      ev.check = readCheck();
      ev.status = checkStatus(ev.check);
      ev.fields = ev.fields || {};
      ev.fields.occupied = $("bOcc").value;
      ev.fields.bsPt = ev.pointNo;
      ev.fields.measuredPt = String($("bMeasured").value || "").trim();
      ev.type = "bs_check";
      var warn = warnIfPointIssue(ev.pointNo, ev.id);
      ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
      upsertEvent(ev); closeOverlay();
    };
  }
  var SKETCH_POLE_KINDS = { poleExist: 1, poleNew: 1, poleForeign: 1, poleStub: 1, poleTrans: 1, poleLight: 1 };
  var SKETCH_GUY_STYLES = [
    { id: "anchor", label: "Anchor guy" },
    { id: "head", label: "Head guy" },
    { id: "arm", label: "Arm / pole-top guy" },
    { id: "brace", label: "Push brace" }
  ];
  var SKETCH_SYMBOL_CATS = [
    { id: "poles", label: "Poles", items: [
      { id: "poleNew", label: "New pole" },
      { id: "poleExist", label: "Existing pole" },
      { id: "poleForeign", label: "Foreign pole" },
      { id: "poleStub", label: "Stub pole" },
      { id: "poleTrans", label: "Transmission pole" },
      { id: "poleLight", label: "Streetlight" }
    ]},
    { id: "guys", label: "Guys", items: [
      { id: "guy:anchor", label: "Anchor guy", tool: "guy", style: "anchor" },
      { id: "guy:head", label: "Head guy", tool: "guy", style: "head" },
      { id: "guy:arm", label: "Arm / pole-top guy", tool: "guy", style: "arm" },
      { id: "guy:brace", label: "Push brace", tool: "guy", style: "brace" }
    ]},
    { id: "electric", label: "Electric", items: [
      { id: "xfmrOh1", label: "OH transformer, 1-phase" },
      { id: "xfmrOh3", label: "OH transformer, 3-phase" },
      { id: "xfmrPad1", label: "Pad transformer, 1-phase" },
      { id: "xfmrPad3", label: "Pad transformer, 3-phase" },
      { id: "handhole", label: "Handhole" },
      { id: "manhole", label: "Manhole" },
      { id: "ugVault", label: "Vault / cabinet" },
      { id: "pedestal", label: "Meter pedestal" },
      { id: "servicePt", label: "Service point" }
    ]},
    { id: "gas", label: "Gas", items: [
      { id: "gasMeter", label: "Gas meter" },
      { id: "gasValve", label: "Gas valve" },
      { id: "gasRiser", label: "Gas riser" }
    ]},
    { id: "survey", label: "Survey", items: [
      { id: "control", label: "Control point" },
      { id: "monFound", label: "Monument found" },
      { id: "monSet", label: "Monument set" },
      { id: "shot", label: "Shot point" }
    ]},
    { id: "other", label: "Other", items: [
      { id: "tree", label: "Tree" },
      { id: "vault", label: "Utility box / vault" },
      { id: "mhSD", label: "SD manhole" },
      { id: "mhSS", label: "SS manhole" },
      { id: "mhWT", label: "WT manhole" },
      { id: "misc", label: "Miscellaneous" }
    ]}
  ];
  var SKETCH_SYMBOLS = [];
  SKETCH_SYMBOL_CATS.forEach(function (cat) {
    cat.items.forEach(function (it) {
      if (!it.tool) SKETCH_SYMBOLS.push({ id: it.id, label: it.label, cat: cat.id });
    });
  });
  var SKETCH_RECENT_KEY = "fn-sketch-recent-v1";
  function sketchRecentIds() {
    try {
      var raw = JSON.parse(localStorage.getItem(SKETCH_RECENT_KEY) || "[]");
      return Array.isArray(raw) ? raw.filter(function (id) { return typeof id === "string"; }).slice(0, 8) : [];
    } catch (e) { return []; }
  }
  function sketchRemember(id) {
    if (!id) return;
    var next = [id].concat(sketchRecentIds().filter(function (x) { return x !== id; })).slice(0, 8);
    try { localStorage.setItem(SKETCH_RECENT_KEY, JSON.stringify(next)); } catch (e) {}
  }
  function sketchItemById(id) {
    var found = null;
    SKETCH_SYMBOL_CATS.forEach(function (cat) {
      cat.items.forEach(function (it) { if (it.id === id) found = it; });
    });
    return found;
  }
  var SKETCH_STYLE = { ink: "#2a2a2a", halo: "#fff", paper: "", weight: 1.08 };
  var SKETCH_PAGE_W = 800, SKETCH_PAGE_H = 560;
  var SKETCH_PAGE_SIZES = {
    landscape: { w: 800, h: 560 },
    portrait: { w: 560, h: 800 }
  };
  /* v51: fixed square drawing workspace; the sheet border is centered in it at 1:1 scale. */
  var SKETCH_WORKSPACE = 800;
  function sketchSheetRect(orient) {
    var sz = SKETCH_PAGE_SIZES[orient === "portrait" ? "portrait" : "landscape"];
    return { x: (SKETCH_WORKSPACE - sz.w) / 2, y: (SKETCH_WORKSPACE - sz.h) / 2, w: sz.w, h: sz.h };
  }
  function sketchOrientationOf(src) {
    var f = src && src.fields ? src.fields : src;
    if (f && f.sketchOrientation === "portrait") return "portrait";
    if (f && f.sketchOrientation === "landscape") return "landscape";
    var w = f && Number(f.sketchPageW), h = f && Number(f.sketchPageH);
    if (w > 0 && h > 0 && h > w) return "portrait";
    return "landscape";
  }
  function sketchPageSizeOf(orient, src) {
    var f = src && src.fields ? src.fields : src;
    if (f && Number(f.sketchPageW) > 0 && Number(f.sketchPageH) > 0) {
      if (!orient || sketchOrientationOf(f) === orient) {
        return { w: Number(f.sketchPageW), h: Number(f.sketchPageH) };
      }
    }
    return SKETCH_PAGE_SIZES[orient === "portrait" ? "portrait" : "landscape"];
  }
  function transformSketchObject(obj, scale, ox, oy) {
    var o = stripSketchMeta(obj || {}), k;
    function mapX(v) { return v * scale + ox; }
    function mapY(v) { return v * scale + oy; }
    if (o.x != null && isFinite(Number(o.x))) o.x = mapX(Number(o.x));
    if (o.y != null && isFinite(Number(o.y))) o.y = mapY(Number(o.y));
    if (o.x1 != null && isFinite(Number(o.x1))) o.x1 = mapX(Number(o.x1));
    if (o.y1 != null && isFinite(Number(o.y1))) o.y1 = mapY(Number(o.y1));
    if (o.x2 != null && isFinite(Number(o.x2))) o.x2 = mapX(Number(o.x2));
    if (o.y2 != null && isFinite(Number(o.y2))) o.y2 = mapY(Number(o.y2));
    if (o.r != null && isFinite(Number(o.r))) o.r = Number(o.r) * scale;
    if (o.size != null && isFinite(Number(o.size))) o.size = Number(o.size) * scale;
    if (o.width != null && isFinite(Number(o.width))) o.width = Number(o.width) * scale;
    if (o.fontSize != null && isFinite(Number(o.fontSize))) o.fontSize = Number(o.fontSize) * scale;
    if (o.type === "image") { o.w = Number(o.w || 0) * scale; o.h = Number(o.h || 0) * scale; }
    if (o.labelDx != null && isFinite(Number(o.labelDx))) o.labelDx = Number(o.labelDx) * scale;
    if (o.labelDy != null && isFinite(Number(o.labelDy))) o.labelDy = Number(o.labelDy) * scale;
    if (Array.isArray(o.points)) {
      o.points = o.points.map(function (pt) {
        var q = {};
        for (k in pt) if (Object.prototype.hasOwnProperty.call(pt, k)) q[k] = pt[k];
        if (q.x != null && isFinite(Number(q.x))) q.x = mapX(Number(q.x));
        if (q.y != null && isFinite(Number(q.y))) q.y = mapY(Number(q.y));
        return q;
      });
    }
    return o;
  }
  function transformSketchObjects(list, fromW, fromH, toW, toH) {
    fromW = Number(fromW) || 0;
    fromH = Number(fromH) || 0;
    toW = Number(toW) || fromW;
    toH = Number(toH) || fromH;
    if (!fromW || !fromH || (fromW === toW && fromH === toH)) {
      return (list || []).map(function (o) { return stripSketchMeta(o); });
    }
    var scale = Math.min(toW / fromW, toH / fromH);
    var ox = (toW - fromW * scale) / 2;
    var oy = (toH - fromH * scale) / 2;
    return (list || []).map(function (o) { return transformSketchObject(o, scale, ox, oy); });
  }
  function sketchRotationOf(src) {
    var f = src && src.fields ? src.fields : src;
    var raw = f && f.sketchRotation;
    var n = raw === "" || raw == null ? NaN : Number(raw);
    if ((n === 0 || n === 90 || n === 180 || n === 270) && f && f.sketchRotationSet) return n;
    /* v58: sketches print upright as drawn (the old default turned every landscape sketch 90° in the Field Book).
       A rotation is used only when it was chosen with the Rotate button. */
    return 0;
  }
  function nextSketchRotation(deg) {
    return (Number(deg) + 90) % 360;
  }
  function rotateSketchCanvas(src, deg) {
    if (!src) return src;
    deg = ((Number(deg) % 360) + 360) % 360;
    if (!deg) return src;
    var w = src.width, h = src.height;
    var c = document.createElement("canvas");
    if (deg === 90 || deg === 270) { c.width = h; c.height = w; }
    else { c.width = w; c.height = h; }
    var ctx = c.getContext("2d");
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(deg * Math.PI / 180);
    ctx.drawImage(src, -w / 2, -h / 2);
    return c;
  }
  var SKETCH_PAPER = "#f3eee0";
  var SKETCH_GRID = "#6aa0d0";
  function sketchInk() { return (SKETCH_STYLE && SKETCH_STYLE.ink) || "#2a2a2a"; }
  function sketchHalo() { return SKETCH_STYLE ? SKETCH_STYLE.halo : "#fff"; }
  function sketchPaper() { return (SKETCH_STYLE && SKETCH_STYLE.paper) || ""; }
  function withSketchStyle(style, fn) {
    var prev = SKETCH_STYLE;
    style = style || {};
    SKETCH_STYLE = {
      ink: style.ink != null ? style.ink : prev.ink,
      halo: style.halo !== undefined ? style.halo : prev.halo,
      paper: style.paper !== undefined ? style.paper : prev.paper,
      weight: style.weight != null ? style.weight : prev.weight
    };
    try { return fn(); } finally { SKETCH_STYLE = prev; }
  }
  function sketchSetStroke(ctx, dashed, width) {
    ctx.strokeStyle = sketchInk();
    ctx.fillStyle = sketchInk();
    ctx.lineWidth = (width || 1.2) * ((SKETCH_STYLE && SKETCH_STYLE.weight) || 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash(dashed ? [6, 5] : []);
  }
  function symbolAngleDeg(obj) {
    var d = obj && obj.angle;
    if (d == null || d === "" || !isFinite(Number(d))) return 0;
    return Number(d);
  }
  function symbolAngleRad(obj) { return symbolAngleDeg(obj) * Math.PI / 180; }
  function normalizeDeg(deg) {
    var d = ((Number(deg) + 180) % 360 + 360) % 360 - 180;
    return d === -180 ? 180 : d;
  }
  function snapDeg45(deg) { return normalizeDeg(Math.round(normalizeDeg(deg) / 45) * 45); }
  function symbolLocalBounds(kind, s) {
    s = s || 18;
    var minX = -s * 1.05, minY = -s * 1.05, maxX = s * 1.05, maxY = s * 1.05;
    function box(x0, y0, x1, y1) { minX = x0; minY = y0; maxX = x1; maxY = y1; }
    if (kind === "poleLight") box(-s * 0.7, -s * 1.05, s * 1.75, s * 0.75);
    else if (kind === "poleTrans") box(-s * 1.1, -s * 0.75, s * 1.1, s * 0.75);
    else if (kind === "xfmrOh1") box(-s * 0.8, -s * 1.2, s * 0.8, s * 0.45);
    else if (kind === "xfmrOh3") box(-s * 0.75, -s * 1.2, s * 0.75, s * 0.4);
    else if (kind === "pedestal") box(-s * 0.6, -s * 0.95, s * 0.6, s * 1.0);
    else if (kind === "ugVault") box(-s * 1.2, -s * 0.8, s * 1.2, s * 0.8);
    else if (kind === "gasRiser") box(-s * 0.6, -s * 0.8, s * 0.6, s * 0.95);
    else if (kind === "gasValve") box(-s * 1.0, -s * 0.6, s * 1.0, s * 0.6);
    else if (kind === "servicePt") box(-s * 0.9, -s * 0.95, s * 0.9, s * 0.95);
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, hw: (maxX - minX) / 2, hh: (maxY - minY) / 2 };
  }
  function rboxHitsBox(ob, b, pad) {
    pad = pad || 0;
    var c = Math.cos(ob.angle || 0), s = Math.sin(ob.angle || 0);
    var ox = ob.ox || 0, oy = ob.oy || 0;
    var cx = ob.x + c * ox - s * oy;
    var cy = ob.y + s * ox + c * oy;
    var hw = ob.hw || 0, hh = ob.hh || 0;
    var corners = [
      [cx + c * (-hw) - s * (-hh), cy + s * (-hw) + c * (-hh)],
      [cx + c * (hw) - s * (-hh), cy + s * (hw) + c * (-hh)],
      [cx + c * (hw) - s * (hh), cy + s * (hw) + c * (hh)],
      [cx + c * (-hw) - s * (hh), cy + s * (-hw) + c * (hh)]
    ];
    var bx0 = b.x - pad, by0 = b.y - pad, bx1 = b.x + b.w + pad, by1 = b.y + b.h + pad;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    corners.forEach(function (pt) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    });
    if (maxX < bx0 || minX > bx1 || maxY < by0 || minY > by1) return false;
    var axes = [[c, s], [-s, c]];
    var boxCorners = [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]];
    for (var i = 0; i < axes.length; i++) {
      var ax = axes[i][0], ay = axes[i][1];
      var rmin = Infinity, rmax = -Infinity, bmin = Infinity, bmax = -Infinity;
      corners.forEach(function (pt) {
        var pr = pt[0] * ax + pt[1] * ay;
        if (pr < rmin) rmin = pr;
        if (pr > rmax) rmax = pr;
      });
      boxCorners.forEach(function (pt) {
        var pr = pt[0] * ax + pt[1] * ay;
        if (pr < bmin) bmin = pr;
        if (pr > bmax) bmax = pr;
      });
      if (rmax < bmin || bmax < rmin) return false;
    }
    return true;
  }
  function distPointToSeg(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function guyEndInset(obj) {
    var style = (obj && obj.guyStyle) || "anchor";
    var asize = (obj && obj.size) || 18;
    if (style === "head" || style === "brace") return asize * 0.45;
    if (style === "arm") return asize * 0.55;
    return 0;
  }
  function drawSketchSymbol(ctx, kind, x, y, s, label, angle, color) {
    s = s || 16;
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.strokeStyle = color || sketchInk();
    ctx.fillStyle = color || sketchInk();
    ctx.lineWidth = Math.max(0.9, s * 0.08) * ((SKETCH_STYLE && SKETCH_STYLE.weight) || 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([]);
    function tri(fill) {
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.9, s * 0.7);
      ctx.lineTo(-s * 0.9, s * 0.7);
      ctx.closePath();
      if (fill) ctx.fill();
      else ctx.stroke();
    }
    function circ(fill, r) {
      ctx.beginPath();
      ctx.arc(0, 0, r || s, 0, Math.PI * 2);
      if (fill) ctx.fill();
      else ctx.stroke();
    }
    function dot(r) {
      ctx.beginPath();
      ctx.arc(0, 0, r || s * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    if (kind === "control") { tri(false); dot(s * 0.2); }
    else if (kind === "shot") { dot(s * 0.32); }
    else if (kind === "monFound") { circ(false, s); dot(s * 0.22); }
    else if (kind === "monSet") {
      circ(true, s * 0.85);
      var cross = sketchHalo();
      ctx.lineWidth = Math.max(1.1, s * 0.14);
      if (!cross) { ctx.globalCompositeOperation = "destination-out"; ctx.strokeStyle = "#000"; }
      else ctx.strokeStyle = cross;
      var arm = s * 0.48;
      ctx.beginPath();
      ctx.moveTo(-arm, 0); ctx.lineTo(arm, 0);
      ctx.moveTo(0, -arm); ctx.lineTo(0, arm);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = sketchInk();
    }
    else if (kind === "benchmark") {
      tri(false);
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.55); ctx.lineTo(0, s * 0.45);
      ctx.moveTo(-s * 0.5, 0.1 * s); ctx.lineTo(s * 0.5, 0.1 * s);
      ctx.stroke();
    } else if (kind === "ip") {
      var q = s * 0.75;
      ctx.strokeRect(-q, -q, q * 2, q * 2);
      ctx.beginPath();
      ctx.moveTo(-q, 0); ctx.lineTo(q, 0);
      ctx.moveTo(0, -q); ctx.lineTo(0, q);
      ctx.stroke();
    } else if (kind === "nail") {
      ctx.beginPath();
      ctx.moveTo(-s, 0); ctx.lineTo(s, 0);
      ctx.moveTo(0, -s); ctx.lineTo(0, s);
      ctx.moveTo(-s * 0.7, -s * 0.7); ctx.lineTo(s * 0.7, s * 0.7);
      ctx.moveTo(s * 0.7, -s * 0.7); ctx.lineTo(-s * 0.7, s * 0.7);
      ctx.stroke();
    } else if (kind === "poleExist") { circ(true, s * 0.85); }
    else if (kind === "poleNew") { circ(false, s * 0.85); }
    else if (kind === "mhSD" || kind === "mhSS" || kind === "mhWT") {
      circ(false, s);
      var letters = kind === "mhSD" ? "SD" : (kind === "mhSS" ? "SS" : "WT");
      ctx.font = "bold " + Math.max(7, Math.round(s * 0.72)) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = sketchInk();
      ctx.fillText(letters, 0, s * 0.04);
    }
    else if (kind === "tree") {
      circ(false, s * 0.85);
      for (var i = 0; i < 7; i++) {
        var a = (i / 7) * Math.PI * 2 - Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.4, Math.sin(a) * s * 0.4);
        ctx.lineTo(Math.cos(a) * s * 1.05, Math.sin(a) * s * 1.05);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(0, s * 0.85); ctx.lineTo(0, s * 1.45);
      ctx.stroke();
    } else if (kind === "vault") {
      ctx.strokeRect(-s * 0.95, -s * 0.7, s * 1.9, s * 1.4);
      ctx.strokeRect(-s * 0.65, -s * 0.4, s * 1.3, s * 0.8);
    } else if (kind === "poleForeign") {
      circ(false, s * 0.85);
      ctx.beginPath();
      ctx.moveTo(-s * 0.62, -s * 0.62);
      ctx.lineTo(s * 0.62, s * 0.62);
      ctx.stroke();
    } else if (kind === "poleStub") {
      var stub = s * 0.75;
      ctx.strokeRect(-stub, -stub, stub * 2, stub * 2);
    } else if (kind === "poleTrans") {
      circ(false, s * 0.7);
      ctx.beginPath();
      ctx.moveTo(-s * 1.05, -s * 0.28);
      ctx.lineTo(s * 1.05, -s * 0.28);
      ctx.moveTo(-s * 1.05, s * 0.28);
      ctx.lineTo(s * 1.05, s * 0.28);
      ctx.stroke();
    } else if (kind === "poleLight") {
      circ(false, s * 0.7);
      ctx.beginPath();
      ctx.moveTo(s * 0.7, -s * 0.15);
      ctx.lineTo(s * 1.25, -s * 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 1.42, -s * 0.68, s * 0.28, 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === "xfmrOh1") {
      circ(false, s * 0.38);
      ctx.beginPath();
      ctx.moveTo(0, -s * 1.15);
      ctx.lineTo(s * 0.72, -s * 0.05);
      ctx.lineTo(-s * 0.72, -s * 0.05);
      ctx.closePath();
      ctx.stroke();
    } else if (kind === "xfmrOh3") {
      circ(false, s * 0.32);
      var bx = s * 0.7;
      ctx.strokeRect(-bx, -s * 1.15, bx * 2, s * 0.95);
      ctx.beginPath();
      ctx.moveTo(-bx, -s * 1.15);
      ctx.lineTo(bx, -s * 0.2);
      ctx.moveTo(bx, -s * 1.15);
      ctx.lineTo(-bx, -s * 0.2);
      ctx.stroke();
    } else if (kind === "xfmrPad1" || kind === "xfmrPad3") {
      var p = s * 0.85;
      ctx.strokeRect(-p, -p, p * 2, p * 2);
      ctx.beginPath();
      ctx.moveTo(-p, -p);
      ctx.lineTo(p, p);
      if (kind === "xfmrPad3") { ctx.moveTo(p, -p); ctx.lineTo(-p, p); }
      ctx.stroke();
    } else if (kind === "handhole") {
      var hh = s * 0.75;
      ctx.setLineDash([Math.max(2, s * 0.28), Math.max(1.5, s * 0.18)]);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-hh, -hh, hh * 2, hh * 2, s * 0.2);
      else ctx.rect(-hh, -hh, hh * 2, hh * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (kind === "manhole") {
      ctx.setLineDash([Math.max(2, s * 0.3), Math.max(1.5, s * 0.2)]);
      circ(false, s);
      ctx.setLineDash([]);
      circ(false, s * 0.45);
    } else if (kind === "ugVault") {
      ctx.setLineDash([Math.max(2, s * 0.3), Math.max(1.5, s * 0.2)]);
      var vw = s * 1.15, vh = s * 0.75;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-vw, -vh, vw * 2, vh * 2, s * 0.18);
      else ctx.rect(-vw, -vh, vw * 2, vh * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (kind === "pedestal") {
      ctx.strokeRect(-s * 0.45, -s * 0.15, s * 0.9, s * 1.05);
      ctx.strokeRect(-s * 0.55, -s * 0.85, s * 1.1, s * 0.7);
    } else if (kind === "servicePt") {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.9);
      ctx.lineTo(s * 0.85, 0);
      ctx.lineTo(0, s * 0.9);
      ctx.lineTo(-s * 0.85, 0);
      ctx.closePath();
      ctx.stroke();
    } else if (kind === "gasMeter") {
      var gm = s * 0.8;
      ctx.strokeRect(-gm, -gm, gm * 2, gm * 2);
      ctx.font = "bold " + Math.max(8, Math.round(s * 0.95)) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("M", 0, s * 0.05);
    } else if (kind === "gasValve") {
      ctx.beginPath();
      ctx.moveTo(-s * 0.95, -s * 0.55);
      ctx.lineTo(0, 0);
      ctx.lineTo(-s * 0.95, s * 0.55);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.95, -s * 0.55);
      ctx.lineTo(0, 0);
      ctx.lineTo(s * 0.95, s * 0.55);
      ctx.closePath();
      ctx.stroke();
    } else if (kind === "gasRiser") {
      ctx.beginPath();
      ctx.moveTo(-s * 0.55, s * 0.85);
      ctx.lineTo(s * 0.55, s * 0.85);
      ctx.moveTo(0, s * 0.85);
      ctx.lineTo(0, -s * 0.25);
      ctx.stroke();
      circ(false, s * 0.38);
    } else if (kind === "guyAnchor") {
      var r = s * 0.55;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.2);
      ctx.lineTo(0, r * 1.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 1.35, 0);
      ctx.lineTo(r * 0.1, -r * 0.85);
      ctx.lineTo(r * 0.1, r * 0.85);
      ctx.closePath();
      ctx.fill();
    } else {
      /* misc: 5-point star */
      ctx.beginPath();
      for (var k = 0; k < 5; k++) {
        var a1 = -Math.PI / 2 + k * Math.PI * 2 / 5;
        var a2 = a1 + Math.PI / 5;
        var cmd = k === 0 ? "moveTo" : "lineTo";
        ctx[cmd](Math.cos(a1) * s, Math.sin(a1) * s);
        ctx.lineTo(Math.cos(a2) * s * 0.4, Math.sin(a2) * s * 0.4);
      }
      ctx.closePath();
      ctx.stroke();
    }
    if (label) {
      ctx.setLineDash([]);
      ctx.font = "bold " + Math.max(11, Math.round(s * 0.9)) + "px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = sketchInk();
      ctx.fillText(label, s + 6, 0);
    }
    ctx.restore();
  }
  function poleNoteLines(obj) {
    if (!obj) return [];
    var pt = String(obj.pointNo || "").trim();
    var pole = isPoleSymbol(obj) ? String(obj.poleNo || "").trim() : "";
    var loc = isPoleSymbol(obj) ? String(obj.locNo || "").trim() : "";
    if (!pt && !pole && !loc && obj.label) pt = String(obj.label).trim();
    var lines = [];
    /* v64: generated sketch points are labelled "number code" (first code word), no "Pt" */
    if (pt && obj.gen && obj.ctrlCallout && Array.isArray(obj.callNums)) {
      lines.push(obj.callNums.join(" / "));
      if (!obj._numOnly) (obj.callDescs || []).forEach(function (d, i) { if (d) lines.push(obj.callNums.length > 1 ? obj.callNums[i] + "  " + d : d); });
      return lines;
    }
    if (isPoleSymbol(obj)) {
      if (pt) lines.push("# " + pt);
      if (pole) {
        var hasPfx = /^(EX|NEW)\s+/i.test(pole);
        var pfx = hasPfx ? "" : (obj.kind === "poleExist" ? "EX " : (obj.kind === "poleNew" ? "NEW " : "Pole "));
        lines.push(pfx + pole);
      }
      if (loc) lines.push("Loc " + loc);
      return lines;
    }
    if (pt && obj.gen) lines.push(pt + (obj.code && !obj._numOnly ? " " + obj.code : ""));
    else if (pt) lines.push("Pt " + pt + (!isPoleSymbol(obj) && obj.code ? " " + obj.code : ""));
    if (pole) lines.push("Pole " + pole);
    if (loc) lines.push("Loc " + loc);
    return lines;
  }
  function isPoleSymbol(obj) {
    return obj && obj.type === "symbol" && !!SKETCH_POLE_KINDS[obj.kind];
  }
  function isPointSymbol(obj) {
    return obj && obj.type === "symbol" && obj.kind;
  }
  function annotationKind(obj) {
    if (!obj) return "";
    if (isPointSymbol(obj) && poleNoteLines(obj).length) return "pole";
    if (obj.type === "symbol" && String(obj.label || "").trim()) return "symbol";
    if (obj.type === "text" && String(obj.text || "").trim()) return "text";
    return "";
  }
  function annotationAnchor(obj) {
    if (obj.type === "text") return { x: obj.x, y: obj.y, r: 5 };
    return { x: obj.x, y: obj.y, r: (obj.size || 18) + 2 };
  }
  function measureAnnotation(ctx, obj, scale) {
    scale = scale == null ? 1 : scale;
    var kind = annotationKind(obj);
    var lines = kind === "pole" ? poleNoteLines(obj) : (kind === "text" ? [String(obj.text || "")] : [String((obj && obj.label) || "").trim()]);
    lines = lines.filter(Boolean);
    var base = kind === "text"
      ? (obj.fontSize || 22)
      : (kind === "pole" ? Math.max(10, Math.round((obj.labelSize || obj.size || 18) * 0.72)) : Math.max(11, Math.round((obj.size || 18) * 0.9)));
    var fs = Math.max(8, Math.round(base * scale));
    ctx.save();
    ctx.font = "bold " + fs + "px sans-serif";
    var w = 0;
    lines.forEach(function (t) { w = Math.max(w, ctx.measureText(t).width); });
    ctx.restore();
    var lineH = fs + (isPoleSymbol(obj) ? 6 : (kind === "pole" ? 3 : 2));
    return { lines: lines, fs: fs, lineH: lineH, w: Math.ceil(w), h: Math.ceil(Math.max(1, lines.length) * lineH), scale: scale, base: base };
  }
  function clampNum(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function boxesOverlap(a, b, pad) {
    pad = pad || 0;
    return !(a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y);
  }
  function pointInPadBox(x, y, b, pad) {
    return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
  }
  function segHitsBox(x1, y1, x2, y2, b, pad) {
    if (pointInPadBox(x1, y1, b, pad) || pointInPadBox(x2, y2, b, pad)) return true;
    var minx = b.x - pad, miny = b.y - pad, maxx = b.x + b.w + pad, maxy = b.y + b.h + pad;
    function hit(ax, ay, bx, by, cx, cy, dx, dy) {
      var den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      if (Math.abs(den) < 1e-8) return false;
      var t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den;
      var u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    }
    return hit(x1, y1, x2, y2, minx, miny, maxx, miny) ||
      hit(x1, y1, x2, y2, minx, maxy, maxx, maxy) ||
      hit(x1, y1, x2, y2, minx, miny, minx, maxy) ||
      hit(x1, y1, x2, y2, maxx, miny, maxx, maxy);
  }
  function circleHitsBox(cx, cy, r, b, pad) {
    var nx = clampNum(cx, b.x - pad, b.x + b.w + pad);
    var ny = clampNum(cy, b.y - pad, b.y + b.h + pad);
    var dx = cx - nx, dy = cy - ny;
    return dx * dx + dy * dy <= r * r;
  }
  function ringHitsBox(cx, cy, r, width, b, pad) {
    var half = (width || 1.3) / 2 + pad;
    var nx = clampNum(cx, b.x - pad, b.x + b.w + pad);
    var ny = clampNum(cy, b.y - pad, b.y + b.h + pad);
    var d = Math.sqrt((cx - nx) * (cx - nx) + (cy - ny) * (cy - ny));
    if (d === 0) {
      var far = Math.max(
        Math.hypot(cx - (b.x - pad), cy - (b.y - pad)),
        Math.hypot(cx - (b.x + b.w + pad), cy - (b.y - pad)),
        Math.hypot(cx - (b.x - pad), cy - (b.y + b.h + pad)),
        Math.hypot(cx - (b.x + b.w + pad), cy - (b.y + b.h + pad))
      );
      return far >= r - half;
    }
    return d <= r + half && d >= Math.max(0, r - half);
  }
  function obstacleHitsBox(ob, b, pad) {
    if (!ob || !b) return false;
    var extra = pad + (ob.w ? ob.w / 2 : 0);
    if (ob.kind === "seg") return segHitsBox(ob.x1, ob.y1, ob.x2, ob.y2, b, extra);
    if (ob.kind === "circle") return circleHitsBox(ob.x, ob.y, (ob.r || 0) + extra, b, 0);
    if (ob.kind === "ring") return ringHitsBox(ob.x, ob.y, ob.r || 0, ob.w, b, pad);
    if (ob.kind === "box") return boxesOverlap(ob, b, pad);
    if (ob.kind === "rbox") return rboxHitsBox(ob, b, pad);
    /* v71: a rotated street name, as its turned rectangle */
    if (ob.kind === "rpoly") {
      var pb = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
      var pc = [{ x: pb.x, y: pb.y }, { x: pb.x + pb.w, y: pb.y }, { x: pb.x + pb.w, y: pb.y + pb.h }, { x: pb.x, y: pb.y + pb.h }];
      for (var qi = 0; qi < 4; qi++) if (segPolyDist(pc[qi], pc[(qi + 1) % 4], ob.pts) === 0) return true;
      return false;
    }
    return false;
  }
  function overlapScore(b, obstacles, pad) {
    var s = 0;
    (obstacles || []).forEach(function (ob) {
      if (obstacleHitsBox(ob, b, pad)) {
        s += 80;
        if (ob.kind === "box") {
          var ox = Math.max(0, Math.min(b.x + b.w, ob.x + ob.w) - Math.max(b.x, ob.x) + pad);
          var oy = Math.max(0, Math.min(b.y + b.h, ob.y + ob.h) - Math.max(b.y, ob.y) + pad);
          s += ox * oy * 0.05;
        } else s += 20;
      }
    });
    return s;
  }
  function sketchObstacles(objects) {
    var out = [];
    (objects || []).forEach(function (o) {
      if (!o || o._hideClosePairLeader || o.type === "erase" || o.type === "text") return;
      if (o.type === "line" || o.type === "guy") {
        var x2 = o.x2, y2 = o.y2;
        if (o.type === "guy") {
          var ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
          var asize = o.size || 18;
          var inset = guyEndInset(o);
          x2 = o.x2 - Math.cos(ang) * inset;
          y2 = o.y2 - Math.sin(ang) * inset;
          out.push({ kind: "circle", x: o.x2, y: o.y2, r: asize * 0.7, w: o.width || 1.4 });
        }
        out.push({ kind: "seg", x1: o.x1, y1: o.y1, x2: x2, y2: y2, w: o.width || 1.3 });
      } else if (o.type === "stroke") {
        var pts = o.points || [];
        var w = o.width || 1.2;
        for (var i = 1; i < pts.length; i++) {
          out.push({ kind: "seg", x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y, w: w });
        }
      } else if (o.type === "circle") {
        out.push({ kind: "ring", x: o.x, y: o.y, r: o.r || 0, w: o.width || 1.3 });
      } else if (o.type === "northArrow") {
        var ns = o.size || 60;
        out.push({ kind: "box", x: o.x - ns * 0.25, y: o.y - ns * 0.36, w: ns * 0.5, h: ns * (o.nts ? 1.4 : 1.08) });
      } else if (o.type === "image") {
        out.push({ kind: "box", x: o.x, y: o.y, w: o.w, h: o.h + 18 });
      } else if (o.type === "symbol") {
        var sb = symbolLocalBounds(o.kind, o.size || 18);
        out.push({ kind: "rbox", x: o.x, y: o.y, ox: sb.cx, oy: sb.cy, hw: sb.hw + 3, hh: sb.hh + 3, angle: symbolAngleRad(o) });
      }
    });
    return out;
  }
  function closestOnBox(px, py, b) {
    return { x: clampNum(px, b.x, b.x + b.w), y: clampNum(py, b.y, b.y + b.h) };
  }
  function annotationNeedsLeader(anchor, box) {
    if (!anchor || !box) return false;
    var p = closestOnBox(anchor.x, anchor.y, box);
    return Math.hypot(p.x - anchor.x, p.y - anchor.y) > anchor.r + 12;
  }
  function clampAnnBox(b, bounds, m) {
    m = m == null ? 4 : m;
    if (!bounds) return b;
    b.x = clampNum(b.x, m, Math.max(m, bounds.w - b.w - m));
    b.y = clampNum(b.y, m, Math.max(m, bounds.h - b.h - m));
    return b;
  }
  function annotationHomeBox(ctx, obj) {
    var meas = measureAnnotation(ctx, obj, 1);
    var anc = annotationAnchor(obj);
    var box;
    if (obj.type === "text") box = { x: anc.x, y: anc.y - meas.fs, w: meas.w, h: meas.h };
    else {
      var gap = Math.max(8, anc.r * 0.35);
      box = { x: anc.x + anc.r + gap - 2, y: anc.y - meas.h / 2, w: meas.w, h: meas.h };
    }
    box.lines = meas.lines; box.fs = meas.fs; box.lineH = meas.lineH; box.scale = 1; box.leader = false;
    return box;
  }
  function annotationCandidates(anchor, meas, bounds) {
    var dirs = [[1, 0], [1, -1], [1, 1], [0, -1], [0, 1], [-1, 0], [-1, -1], [-1, 1]];
    var rings = [1, 1.35, 1.75, 2.25, 2.85, 3.5, 4.2, 5];
    var gap0 = Math.max(8, anchor.r * 0.4);
    var out = [];
    rings.forEach(function (k) {
      var gap = gap0 * k;
      dirs.forEach(function (d) {
        var cx = anchor.x + d[0] * (anchor.r + gap + meas.w / 2);
        var cy = anchor.y + d[1] * (anchor.r + gap + meas.h / 2);
        if (d[0] === 0) cx = anchor.x;
        if (d[1] === 0) cy = anchor.y;
        var box = { x: cx - meas.w / 2, y: cy - meas.h / 2, w: meas.w, h: meas.h };
        clampAnnBox(box, bounds, 4);
        box.ring = k;
        out.push(box);
      });
    });
    return out;
  }
  /* best placement for a generated label; -> { box, clear } */
  function placeGen(ctx, obj, obstacles, bounds, mode, scales) {
    var anc = annotationAnchor(obj), pad = 6, best = null, bestScore = Infinity, clearBox = null;
    scales.forEach(function (sc) {
      if (clearBox) return;
      var meas = measureAnnotation(ctx, obj, sc);
      annotationCandidates(anc, meas, bounds).forEach(function (box) {
        if (clearBox) return;
        var s = overlapScore(box, obstacles, pad);
        box.lines = meas.lines; box.fs = meas.fs; box.lineH = meas.lineH; box.scale = meas.scale;
        if (s === 0) { box.leader = annotationNeedsLeader(anc, box); clearBox = box; return; }
        s += (sc < 1 ? (1 - sc) * 8 : 0);
        if (s < bestScore) { bestScore = s; best = box; box.leader = true; }
      });
    });
    return clearBox ? { box: clearBox, clear: true } : { box: best, clear: false };
  }
  function placeAnnotation(ctx, obj, obstacles, bounds, mode) {
    var anc = annotationAnchor(obj);
    var pad = 6;
    if (mode === "home") {
      var home = annotationHomeBox(ctx, obj);
      clampAnnBox(home, bounds, 4);
      return home;
    }
    if (obj.labelPinned) {
      var measP = measureAnnotation(ctx, obj, 1);
      var pinned = {
        x: anc.x + (obj.labelDx || 0),
        y: anc.y + (obj.labelDy || 0),
        w: measP.w,
        h: measP.h,
        lines: measP.lines,
        fs: measP.fs,
        lineH: measP.lineH,
        scale: 1,
        pinned: true
      };
      pinned.leader = obj.sbLabel ? false : annotationNeedsLeader(anc, pinned);
      if (obj.sbLabel === "c") pinned.x = anc.x - measP.w / 2;
      return pinned;
    }
    var scales = [1, 0.9, 0.8, 0.7, 0.6];
    var best = null, bestScore = Infinity;
    if (obj.gen && obj.code && !obj._numOnly) {
      var full = placeGen(ctx, obj, obstacles, bounds, mode, scales);
      if (full && full.clear) return full.box;
      obj._numOnly = true;
      var num = placeGen(ctx, obj, obstacles, bounds, mode, scales);
      obj._numOnly = false;
      if (num && num.clear) return num.box;
      return (full && full.box) || (num && num.box) || null;
    }
    var si, i, meas, cands, box, score, clear;
    for (si = 0; si < scales.length; si++) {
      meas = measureAnnotation(ctx, obj, scales[si]);
      if (!meas.lines.length) return null;
      cands = annotationCandidates(anc, meas, bounds);
      for (i = 0; i < cands.length; i++) {
        box = cands[i];
        clear = overlapScore(box, obstacles, pad) === 0;
        if (clear) {
          box.lines = meas.lines; box.fs = meas.fs; box.lineH = meas.lineH; box.scale = meas.scale;
          box.leader = annotationNeedsLeader(anc, box);
          return box;
        }
        score = overlapScore(box, obstacles, pad) + (scales[si] < 1 ? (1 - scales[si]) * 8 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = { x: box.x, y: box.y, w: box.w, h: box.h, lines: meas.lines, fs: meas.fs, lineH: meas.lineH, scale: meas.scale, leader: true };
        }
      }
    }
    return best;
  }
  /* v72: hide short connector/leader lines between a close new pole and existing pole (works for saved v70/v71 sketches too) */
  function markClosePairPoleConnectors(objects) {
    var polesEx = [], polesNew = [];
    (objects || []).forEach(function (o) {
      if (!o) return;
      if (o._hideClosePairLeader) delete o._hideClosePairLeader;
      if (o.type === "symbol" && o.kind === "poleExist") polesEx.push(o);
      else if (o.type === "symbol" && o.kind === "poleNew") polesNew.push(o);
    });
    if (!polesEx.length || !polesNew.length) return;
    function nearAny(x, y, arr, lim) {
      for (var i = 0; i < arr.length; i++) {
        if (Math.hypot(x - arr[i].x, y - arr[i].y) <= lim) return arr[i];
      }
      return null;
    }
    (objects || []).forEach(function (o) {
      if (!o || o.type !== "line" || o.street || o.centerline) return;
      var len = Math.hypot((o.x2 || 0) - (o.x1 || 0), (o.y2 || 0) - (o.y1 || 0));
      if (len > 62) return;
      var p1N = nearAny(o.x1, o.y1, polesNew, 14), p2N = nearAny(o.x2, o.y2, polesNew, 14);
      var p1E = nearAny(o.x1, o.y1, polesEx, 18), p2E = nearAny(o.x2, o.y2, polesEx, 18);
      if (o.leader && ((p1N && nearAny(o.x2, o.y2, polesEx, 46)) || (p2N && nearAny(o.x1, o.y1, polesEx, 46)) || (p1E && nearAny(o.x2, o.y2, polesNew, 46)) || (p2E && nearAny(o.x1, o.y1, polesNew, 46)))) {
        o._hideClosePairLeader = true;
      } else if ((p1N && p2E) || (p2N && p1E)) {
        o._hideClosePairLeader = true;
      }
    });
  }
  function layoutSketchAnnotations(ctx, objects, opts) {
    opts = opts || {};
    var bounds = { w: (opts.w || (ctx.canvas && ctx.canvas.width) || 800), h: (opts.h || (ctx.canvas && ctx.canvas.height) || 560) };
    var mode = opts.mode || "auto";
    markClosePairPoleConnectors(objects);
    var list = (objects || []).filter(function (o) { return annotationKind(o); });
    var obstacles = sketchObstacles((objects || []).concat(opts.extras || []));
    list.forEach(function (o) { o._ann = null; });
    prepStreetCenterlines(objects);
    var pinned = list.filter(function (o) { return o.labelPinned; });
    var autos = list.filter(function (o) { return !o.labelPinned; });
    function take(o) {
      var box = isStreetLabel(o) && mode !== "home" ? placeStreetLabel(ctx, o, objects, obstacles, bounds) : null;
      if (!box) box = placeAnnotation(ctx, o, obstacles, bounds, mode);
      o._ann = box;
      if (box && box.rot != null) obstacles.push({ kind: "rpoly", pts: box.corners, from: o });
      else if (box) obstacles.push({ kind: "box", x: box.x, y: box.y, w: box.w, h: box.h, from: o });
    }
    pinned.forEach(take);
    autos.forEach(take);
  }
  function drawSketchAnnotation(ctx, obj) {
    var a = obj && obj._ann;
    if (!a || !a.lines || !a.lines.length) return;
    if (isPoleSymbol(obj)) {
      /* v72 (Gabriel, Dec 18 2026): leader from the pole splitting the label (# pt above the line, EX/NEW pole # below) */
      var ancP = annotationAnchor(obj);
      var midY = a.lines.length >= 2 ? (a.y + a.fs + (a.lineH - a.fs) * 0.45) : (a.y + a.fs + 2);
      var toRight = (a.x + a.w / 2) >= ancP.x;
      var elbowX = toRight ? (a.x - 3) : (a.x + a.w + 3);
      var endX = toRight ? (a.x + a.w + 2) : (a.x - 2);
      var angP = Math.atan2(midY - ancP.y, elbowX - ancP.x);
      var rP = (obj.size || 18) * 0.85 + 1;
      var sxP = ancP.x + Math.cos(angP) * rP;
      var syP = ancP.y + Math.sin(angP) * rP;
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      var haloP = sketchHalo();
      if (haloP) {
        ctx.strokeStyle = haloP;
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(sxP, syP); ctx.lineTo(elbowX, midY); ctx.lineTo(endX, midY);
        ctx.stroke();
      }
      ctx.strokeStyle = sketchInk();
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(sxP, syP); ctx.lineTo(elbowX, midY); ctx.lineTo(endX, midY);
      ctx.stroke();
      ctx.restore();
    } else if (a.leader) {
      var anc = annotationAnchor(obj);
      var pt = closestOnBox(anc.x, anc.y, a);
      var ang = Math.atan2(pt.y - anc.y, pt.x - anc.x);
      var sx = anc.x + Math.cos(ang) * anc.r;
      var sy = anc.y + Math.sin(ang) * anc.r;
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineCap = "round";
      var halo = sketchHalo();
      if (halo) {
        ctx.strokeStyle = halo;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      }
      ctx.strokeStyle = sketchInk();
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = "bold " + a.fs + "px sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, a.fs * 0.22);
    var halo = sketchHalo();
    ctx.fillStyle = sketchInk();
    if (a.rot != null && a.lines.length === 1) {
      /* v71: street name drawn parallel to its centreline, centred on the placed spot */
      ctx.translate(a.cx, a.cy);
      ctx.rotate(a.rot);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (halo) { ctx.strokeStyle = halo; ctx.strokeText(a.lines[0], 0, 0); }
      ctx.fillStyle = sketchInk();
      ctx.fillText(a.lines[0], 0, 0);
      ctx.restore();
      return;
    }
    a.lines.forEach(function (t, i) {
      var ty = a.y + i * a.lineH;
      if (halo) { ctx.strokeStyle = halo; ctx.strokeText(t, a.x, ty); }
      ctx.fillStyle = sketchInk();
      ctx.fillText(t, a.x, ty);
    });
    ctx.restore();
  }
  function annotationAtPoint(p, objects, pad) {
    pad = pad == null ? 4 : pad;
    var i, o, a;
    for (i = (objects || []).length - 1; i >= 0; i--) {
      o = objects[i];
      a = o && o._ann;
      if (!a) continue;
      if (p.x >= a.x - pad && p.x <= a.x + a.w + pad && p.y >= a.y - pad && p.y <= a.y + a.h + pad) return o;
    }
    return null;
  }
  function stripSketchMeta(obj) {
    var c = {}, k;
    for (k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && k.charAt(0) !== "_") c[k] = obj[k];
    return c;
  }
  /* v53: anchor guy end = open U (semicircle) opening toward the pole; the guy line runs into the opening and meets
     the bottom of the U at (x, y). Stroke only. `dashed` = existing guy (dashed line and dashed U). */
  function drawGuyEnd(ctx, x, y, size, angle, style, dashed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle || 0);
    var s = size || 14;
    ctx.strokeStyle = "#111";
    ctx.fillStyle = "#111";
    ctx.lineWidth = Math.max(1.1, s * 0.1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([]);
    if (style === "head") {
      ctx.beginPath();
      ctx.moveTo(s * 0.95, 0);
      ctx.lineTo(-s * 0.4, -s * 0.72);
      ctx.lineTo(-s * 0.4, s * 0.72);
      ctx.closePath();
      ctx.fill();
    } else if (style === "arm") {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.9);
      ctx.lineTo(0, s * 0.9);
      ctx.moveTo(-s * 0.1, -s * 0.9);
      ctx.lineTo(s * 0.65, -s * 0.9);
      ctx.moveTo(-s * 0.1, s * 0.9);
      ctx.lineTo(s * 0.65, s * 0.9);
      ctx.stroke();
    } else if (style === "brace") {
      ctx.beginPath();
      ctx.moveTo(-s * 0.15, -s * 0.9);
      ctx.lineTo(s * 0.95, 0);
      ctx.lineTo(-s * 0.15, s * 0.9);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.15, -s * 0.9);
      ctx.lineTo(-s * 0.15, s * 0.9);
      ctx.stroke();
    } else {
      /* Open U: local +x points away from the pole; tip of the U (closed side) is at the origin. */
      var ur = s * 0.85;
      if (dashed) ctx.setLineDash([Math.max(2, s * 0.22), Math.max(2, s * 0.17)]);
      ctx.beginPath();
      ctx.arc(-ur, 0, ur, -Math.PI / 2, Math.PI / 2, false);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function drawRemovedMark(ctx, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = Math.max(1.3, (s || 18) * 0.14);
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    var a = (s || 18) * 1.15;
    ctx.beginPath();
    ctx.moveTo(-a, -a); ctx.lineTo(a, a);
    ctx.moveTo(a, -a); ctx.lineTo(-a, a);
    ctx.stroke();
    ctx.restore();
  }
  var SKETCH_SIZE_SCALE = { s: 0.7, m: 1, l: 1.45 };
  function sketchScaleOf(key) { return SKETCH_SIZE_SCALE[key] || 1; }
  function applySketchScale(obj, scale) {
    if (!obj) return;
    scale = scale || 1;
    if (obj.type === "symbol" || obj.type === "guy") obj.size = Math.max(8, Math.round(18 * scale));
    if (obj.type === "line" || obj.type === "circle" || obj.type === "guy" || obj.type === "stroke") obj.width = Math.max(0.8, 1.3 * scale);
    if (obj.type === "text") obj.fontSize = Math.max(12, Math.round(22 * scale));
    if (obj.type === "erase") obj.width = Math.max(10, Math.round(18 * scale));
  }
  /* v63: photos placed on a generated sketch (a small JPEG data URL kept with the sketch) */
  var SKETCH_IMG_CACHE = {};
  var sketchImageRedraw = null;
  function sketchImage(src) {
    var im = SKETCH_IMG_CACHE[src];
    if (!im) {
      im = new Image();
      im.onload = function () { if (sketchImageRedraw) sketchImageRedraw(); };
      im.src = src;
      SKETCH_IMG_CACHE[src] = im;
    }
    return im;
  }
  function preloadSketchImages(objs) {
    var list = (objs || []).filter(function (o) { return o && o.type === "image" && o.src; });
    return Promise.all(list.map(function (o) {
      var im = sketchImage(o.src);
      if (im.complete && im.naturalWidth) return null;
      return new Promise(function (res) { var done = function () { res(); }; im.addEventListener("load", done); im.addEventListener("error", done); setTimeout(done, 3000); });
    }));
  }
  /* v67: classic split north arrow (vector). obj: tip at (x, y), size = total height incl. the N. */
  function drawNorthArrowObj(ctx, obj) {
    var S = obj.size || 60, x = obj.x, tip = obj.y;
    var nH = S * 0.30, aTop = tip, aBot = tip + S * 0.56, hw = S * 0.13, tail = tip + S * 0.70;
    var ink = sketchInk();
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineJoin = "miter";
    ctx.strokeStyle = ink; ctx.fillStyle = ink;
    ctx.lineWidth = Math.max(1, S * 0.022);
    /* left half filled */
    ctx.beginPath(); ctx.moveTo(x, aTop); ctx.lineTo(x - hw, aBot); ctx.lineTo(x, aBot); ctx.closePath(); ctx.fill();
    /* right half outlined */
    ctx.beginPath(); ctx.moveTo(x, aTop); ctx.lineTo(x + hw, aBot); ctx.lineTo(x, aBot); ctx.closePath();
    ctx.fillStyle = sketchPaper() || "#fff"; ctx.fill();
    ctx.stroke();
    /* outline of the left half and a short shaft */
    ctx.beginPath(); ctx.moveTo(x, aTop); ctx.lineTo(x - hw, aBot); ctx.lineTo(x, aBot); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, aBot); ctx.lineTo(x, tail); ctx.lineWidth = Math.max(1, S * 0.03); ctx.stroke();
    /* crisp bold N centred above the tip */
    ctx.fillStyle = ink;
    ctx.font = "bold " + Math.round(nH) + "px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.fillText("N", x, aTop - S * 0.04);
    if (obj.nts) {
      ctx.font = "bold " + Math.round(S * 0.24) + "px sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText("NTS", x, tail + S * 0.06);
    }
    ctx.restore();
  }
  /* v71: street centrelines use the standard centreline linetype, long dash - short dash - long dash ([18, 4, 4, 4] page px).
     A street centreline is a line with centerline: true, or (older saves) a line carrying a street name. The dash phase runs on along
     the street's pieces (OpenStreetMap splits a street into short pieces), so the pattern is not restarted on every piece.
     Line width and colour are unchanged. Other dashed lines (existing pole spans, guys, match lines, key-sheet boxes) are not affected. */
  var STREET_CL_DASH = [18, 4, 4, 4];
  var streetClPhase = (typeof WeakMap === "function") ? new WeakMap() : null;
  function isStreetCenterline(o) {
    return !!(o && o.type === "line" && (o.centerline === true || o.dash === "center" || (o.street && !o.streetNote)));
  }
  function prepStreetCenterlines(list) {
    if (!streetClPhase) return;
    var lines = (list || []).filter(isStreetCenterline);
    if (!lines.length) return;
    var TOL = 1.5;
    function near(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by) <= TOL; }
    function sameSeg(p, q) {
      return p.street === q.street && ((near(p.x1, p.y1, q.x1, q.y1) && near(p.x2, p.y2, q.x2, q.y2)) || (near(p.x1, p.y1, q.x2, q.y2) && near(p.x2, p.y2, q.x1, q.y1)));
    }
    /* drop repeated pieces (older saves can hold the same street piece more than once); they get their twin's phase at the end */
    var uniq = [], copies = [];
    lines.forEach(function (o) {
      streetClPhase.delete(o);
      var twin = null;
      uniq.forEach(function (u) { if (!twin && sameSeg(u, o)) twin = u; });
      if (twin) copies.push({ o: o, twin: twin }); else uniq.push(o);
    });
    var used = uniq.map(function () { return false; });
    function joinable(o, px, py) {
      var hits = [];
      uniq.forEach(function (q, k) { if (!used[k] && q.street === o.street && (near(q.x1, q.y1, px, py) || near(q.x2, q.y2, px, py))) hits.push(k); });
      return hits.length === 1 ? hits[0] : -1;   /* stop at junctions, so the phase does not jump onto a side branch */
    }
    for (var i = 0; i < uniq.length; i++) {
      if (used[i]) continue;
      var chain = [{ o: uniq[i], rev: false }];
      used[i] = true;
      var grew = true;
      while (grew) {
        grew = false;
        var head = chain[0], tail = chain[chain.length - 1];
        var hp = head.rev ? { x: head.o.x2, y: head.o.y2 } : { x: head.o.x1, y: head.o.y1 };
        var tp = tail.rev ? { x: tail.o.x1, y: tail.o.y1 } : { x: tail.o.x2, y: tail.o.y2 };
        var kt = joinable(lines[i], tp.x, tp.y);
        if (kt >= 0) { var ot = uniq[kt]; chain.push({ o: ot, rev: !near(ot.x1, ot.y1, tp.x, tp.y) }); used[kt] = true; grew = true; }
        var kh = joinable(lines[i], hp.x, hp.y);
        if (kh >= 0) { var oh = uniq[kh]; chain.unshift({ o: oh, rev: near(oh.x1, oh.y1, hp.x, hp.y) }); used[kh] = true; grew = true; }
      }
      var d = 0;
      chain.forEach(function (c) {
        var L = Math.hypot(c.o.x2 - c.o.x1, c.o.y2 - c.o.y1);
        streetClPhase.set(c.o, { off: d, rev: c.rev, len: L });
        d += L;
      });
    }
    copies.forEach(function (cp) {
      var ph = streetClPhase.get(cp.twin);
      if (!ph) return;
      var flipped = !(near(cp.o.x1, cp.o.y1, cp.twin.x1, cp.twin.y1) && near(cp.o.x2, cp.o.y2, cp.twin.x2, cp.twin.y2));
      streetClPhase.set(cp.o, { off: ph.off, rev: flipped ? !ph.rev : ph.rev, len: ph.len });
    });
  }
  /* ---- v71: street names parallel to their centreline ---- */
  function isStreetLabel(o) { return !!(o && o.type === "text" && o.street && !o.streetNote); }
  function readableAngle(a) {
    while (a > Math.PI / 2) a -= Math.PI;
    while (a <= -Math.PI / 2) a += Math.PI;
    if (a > Math.PI / 2 - 1e-9) a = -Math.PI / 2;
    return a;
  }
  function streetSegsFor(label, list) {
    return (list || []).filter(function (o) { return isStreetCenterline(o) && o.street === label.street; });
  }
  function rotBoxCorners(cx, cy, w, h, a) {
    var c = Math.cos(a), s = Math.sin(a);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(function (p) {
      return { x: cx + p[0] * c - p[1] * s, y: cy + p[0] * s + p[1] * c };
    });
  }
  function polyAabb(pts) {
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
    return { x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 };
  }
  function ptInPoly(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function segsCross(a, b, c, d) {
    function o(p, q, r) { return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); }
    var d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function segPolyDist(a, b, poly) {
    if (ptInPoly(a.x, a.y, poly) || ptInPoly(b.x, b.y, poly)) return 0;
    var best = Infinity;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      if (segsCross(a, b, p, q)) return 0;
      best = Math.min(best, distPointToSeg(p.x, p.y, a.x, a.y, b.x, b.y), distPointToSeg(q.x, q.y, a.x, a.y, b.x, b.y), distPointToSeg(a.x, a.y, p.x, p.y, q.x, q.y), distPointToSeg(b.x, b.y, p.x, p.y, q.x, q.y));
    }
    return best;
  }
  function obstacleHitsPoly(ob, poly, pad) {
    if (!ob) return false;
    var extra = pad + (ob.w ? ob.w / 2 : 0), i;
    if (ob.kind === "seg") return segPolyDist({ x: ob.x1, y: ob.y1 }, { x: ob.x2, y: ob.y2 }, poly) <= extra;
    if (ob.kind === "circle" || ob.kind === "ring") {
      var r = ob.kind === "ring" ? (ob.r || 0) + (ob.w || 0) / 2 + pad : (ob.r || 0) + extra;
      var closed = poly.concat([poly[0]]);
      if (ptInPoly(ob.x, ob.y, poly)) return true;
      for (i = 1; i < closed.length; i++) if (distPointToSeg(ob.x, ob.y, closed[i - 1].x, closed[i - 1].y, closed[i].x, closed[i].y) <= r) return true;
      return false;
    }
    var corners;
    if (ob.kind === "box") {
      corners = [{ x: ob.x - pad, y: ob.y - pad }, { x: ob.x + ob.w + pad, y: ob.y - pad }, { x: ob.x + ob.w + pad, y: ob.y + ob.h + pad }, { x: ob.x - pad, y: ob.y + ob.h + pad }];
    } else if (ob.kind === "rbox") {
      var ca = Math.cos(ob.angle || 0), sa = Math.sin(ob.angle || 0), hw = ob.hw + pad, hh = ob.hh + pad;
      var ocx = ob.x + (ob.ox || 0) * ca - (ob.oy || 0) * sa, ocy = ob.y + (ob.ox || 0) * sa + (ob.oy || 0) * ca;
      corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(function (p) { return { x: ocx + p[0] * ca - p[1] * sa, y: ocy + p[0] * sa + p[1] * ca }; });
    } else return false;
    for (i = 0; i < corners.length; i++) {
      if (segPolyDist(corners[i], corners[(i + 1) % corners.length], poly) === 0) return true;
    }
    return false;
  }
  function streetLabelHits(poly, obstacles, pad) {
    var n = 0;
    (obstacles || []).forEach(function (ob) { if (obstacleHitsPoly(ob, poly, pad)) n++; });
    return n;
  }
  /* Place a street name parallel to its centreline. Returns an annotation box, or null to fall back to the normal placement
     (street not drawn on this sheet, e.g. Control sheets, which name streets without centrelines). */
  /* v71 fix: linework / symbols a street name must not cross (everything drawn except labels) */
  function streetLabelHardHits(poly, obstacles, pad) {
    var n = 0;
    (obstacles || []).forEach(function (ob) {
      if (!ob) return;
      if ((ob.kind === "box" || ob.kind === "rpoly") && ob.from) return;   /* labels are soft obstacles */
      if (obstacleHitsPoly(ob, poly, pad)) n++;
    });
    return n;
  }
  function streetLabelSoftHits(poly, obstacles, pad) {
    var n = 0;
    (obstacles || []).forEach(function (ob) { if (ob && (ob.kind === "box" || ob.kind === "rpoly") && ob.from && obstacleHitsPoly(ob, poly, pad)) n++; });
    return n;
  }
  function placeStreetLabel(ctx, obj, list, obstacles, bounds) {
    var segs = streetSegsFor(obj, list);
    if (!segs.length) return null;
    var meas = measureAnnotation(ctx, obj, 1);
    if (!meas.lines.length) return null;
    var w = meas.w, h = meas.h, gap = 4, m = 4;
    function mk(cx, cy, a) {
      var corners = rotBoxCorners(cx, cy, w, h, a), bb = polyAabb(corners);
      return { x: bb.x, y: bb.y, w: bb.w, h: bb.h, lines: meas.lines, fs: meas.fs, lineH: meas.lineH, scale: 1, leader: false, rot: a, cx: cx, cy: cy, corners: corners };
    }
    function inside(b) { return b.x >= m && b.y >= m && b.x + b.w <= bounds.w - m && b.y + b.h <= bounds.h - m; }
    if (obj.labelPinned) {
      /* moved by hand: keep where it was put, only turn it parallel to the nearest piece of its street */
      var anc = annotationAnchor(obj);
      var hx = anc.x + (obj.labelDx || 0), hy = anc.y + (obj.labelDy || 0) - meas.fs;
      var pcx = hx + w / 2, pcy = hy + h / 2;
      return mk(pcx, pcy, streetAngleNear(segs, pcx, pcy));
    }
    var home = { x: obj.x + w / 2, y: obj.y - meas.fs + h / 2 };
    /* poles and pole lines: used to prefer the side of the street away from the pole line */
    var polePts = (list || []).filter(function (o) { return o && o.type === "symbol" && o.kind; }).map(function (o) { return { x: o.x, y: o.y }; });
    function poleSideOf(px, py, nx, ny) {
      /* +1 / -1: which side of the street (normal n) the nearest pole lies on; 0 if none */
      var best = null, bd = Infinity;
      polePts.forEach(function (q) { var d = Math.hypot(q.x - px, q.y - py); if (d < bd) { bd = d; best = q; } });
      if (!best) return 0;
      var v = (best.x - px) * nx + (best.y - py) * ny;
      return Math.abs(v) < 2 ? 0 : (v > 0 ? 1 : -1);
    }
    var cands = [];
    segs.forEach(function (sg) {
      var L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1);
      if (L < 6) return;
      var a = readableAngle(Math.atan2(sg.y2 - sg.y1, sg.x2 - sg.x1));
      var ux = Math.cos(a), uy = Math.sin(a);
      if ((sg.x2 - sg.x1) * ux + (sg.y2 - sg.y1) * uy < 0) { ux = -ux; uy = -uy; }
      var nx = -Math.sin(a), ny = Math.cos(a);
      /* spots along the piece and further along the street past both ends (up to the name's length) */
      var ts = [], t;
      for (t = 0.1; t <= 0.901; t += 0.1) ts.push(t * L);
      for (t = 12; t <= w; t += 12) { ts.push(-t); ts.push(L + t); }
      ts.forEach(function (tt, ti) {
        var px = sg.x1 + (sg.x2 - sg.x1) * (tt / L), py = sg.y1 + (sg.y2 - sg.y1) * (tt / L);
        var poleSide = poleSideOf(px, py, nx, ny);
        [1, -1].forEach(function (side) {
          [0, 8, 16, 26].forEach(function (extra) {
            var cx = px + nx * side * (gap + extra + h / 2), cy = py + ny * side * (gap + extra + h / 2);
            var b = mk(cx, cy, a);
            var hard = streetLabelHardHits(b.corners, obstacles, 3);
            var soft = streetLabelSoftHits(b.corners, obstacles, 2);
            var away = poleSide === 0 ? 0 : (side === poleSide ? 1 : 0);   /* 1 = same side as the poles */
            var along = Math.abs(tt - L / 2) / Math.max(L, 1);
            var score = hard * 100000 + (inside(b) ? 0 : 20000) + soft * 1000 + away * 6 + extra * 0.3 + along * 4 +
              Math.hypot(cx - home.x, cy - home.y) * 0.02;
            cands.push({ b: b, score: score, hard: hard });
          });
        });
      });
    });
    if (!cands.length) return null;
    cands.sort(function (p, q) { return p.score - q.score; });
    return cands[0].b;
  }
  function streetAngleNear(segs, x, y) {
    var best = null, bd = Infinity;
    segs.forEach(function (sg) {
      var d = distPointToSeg(x, y, sg.x1, sg.y1, sg.x2, sg.y2);
      if (d < bd) { bd = d; best = sg; }
    });
    return best ? readableAngle(Math.atan2(best.y2 - best.y1, best.x2 - best.x1)) : 0;
  }

  function drawSketchObject(ctx, obj) {
    if (!obj || obj._hideClosePairLeader) return;
    if (obj.type === "image") {
      var im = obj.src ? sketchImage(obj.src) : null;
      ctx.save();
      ctx.setLineDash([]);
      if (im && im.complete && im.naturalWidth) ctx.drawImage(im, obj.x, obj.y, obj.w, obj.h);
      ctx.strokeStyle = sketchInk(); ctx.lineWidth = 1;
      ctx.strokeRect(obj.x, obj.y, obj.w, obj.h);
      if (obj.caption) { ctx.fillStyle = sketchInk(); ctx.font = "13px sans-serif"; ctx.textAlign = "left"; ctx.fillText("Photo " + obj.caption, obj.x, obj.y + obj.h + 15); }
      ctx.restore();
      return;
    }
    if (obj.type === "stroke" || obj.type === "erase") {
      var pts = obj.points || [];
      if (pts.length < 1) return;
      ctx.save();
      if (obj.type === "erase") {
        if (sketchPaper()) {
          ctx.strokeStyle = sketchPaper();
          ctx.lineWidth = obj.width || 16;
        } else {
          ctx.globalCompositeOperation = "destination-out";
          ctx.strokeStyle = "rgba(0,0,0,1)";
          ctx.lineWidth = obj.width || 16;
        }
      } else {
        sketchSetStroke(ctx, false, obj.width || 1.2);
        if (obj.color) ctx.strokeStyle = obj.color;
      }
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (pts.length === 1) ctx.lineTo(pts[0].x + 0.01, pts[0].y);
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (obj.type === "line" || obj.type === "guy") {
      var lw = obj.width || 1.3;
      var ang = Math.atan2(obj.y2 - obj.y1, obj.x2 - obj.x1);
      var asize = obj.size || 18;
      var ex = obj.x2, ey = obj.y2;
      if (obj.type === "guy") {
        lw = obj.width || Math.max(1.4, asize * 0.1);
        var rad = guyEndInset(obj);
        ex = obj.x2 - Math.cos(ang) * rad;
        ey = obj.y2 - Math.sin(ang) * rad;
      }
      sketchSetStroke(ctx, !!obj.dashed, lw);
      /* v64: linework colour per utility code */
      if (obj.color) ctx.strokeStyle = obj.color;
      /* v63: reference-only street centrelines are light grey */
      if (obj.ref) { ctx.save(); ctx.strokeStyle = "#9a9a9a"; ctx.setLineDash([4, 6]); }
      /* v71: street centreline linetype (long - short - long), phase continued along the street */
      var clOn = isStreetCenterline(obj);
      var clX1 = obj.x1, clY1 = obj.y1, clX2 = ex, clY2 = ey;
      if (clOn) {
        var clp = streetClPhase ? streetClPhase.get(obj) : null;
        ctx.setLineDash(STREET_CL_DASH);
        if (clp && clp.rev) { clX1 = ex; clY1 = ey; clX2 = obj.x1; clY2 = obj.y1; }
        ctx.lineDashOffset = clp ? -clp.off : 0;
      }
      ctx.beginPath();
      /* v53: a guy from a new (open) pole starts at the bottom edge of the circle, not through it */
      var sIn = obj.type === "guy" ? (Number(obj.startInset) || 0) : 0;
      if (clOn) { ctx.moveTo(clX1, clY1); ctx.lineTo(clX2, clY2); }
      else {
        ctx.moveTo(obj.x1 + Math.cos(ang) * sIn, obj.y1 + Math.sin(ang) * sIn);
        ctx.lineTo(ex, ey);
      }
      ctx.stroke();
      if (obj.ref) ctx.restore();
      if (clOn) ctx.lineDashOffset = 0;
      ctx.setLineDash([]);
      if (obj.type === "guy") {
        var gst = obj.guyStyle || "anchor";
        if (gst !== "head" && gst !== "arm" && gst !== "brace") gst = "anchor";
        /* the end shape takes the sketch ink like the line; anchor U follows the line's dashed state */
        drawGuyEnd(ctx, obj.x2, obj.y2, asize, ang, gst, !!obj.dashed && gst === "anchor");
      }
      return;
    }
    if (obj.type === "northArrow") { drawNorthArrowObj(ctx, obj); return; }
    if (obj.type === "poly") {
      var pp = obj.points || [];
      if (pp.length < 2) return;
      ctx.save();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(pp[0].x, pp[0].y);
      for (var pi = 1; pi < pp.length; pi++) ctx.lineTo(pp[pi].x, pp[pi].y);
      ctx.closePath();
      if (obj.fill) { ctx.fillStyle = obj.fill === "paper" ? (sketchPaper() || "#fff") : sketchInk(); ctx.fill(); }
      if (obj.stroke !== false) { ctx.strokeStyle = sketchInk(); ctx.lineWidth = obj.width || 1.2; ctx.lineJoin = "miter"; ctx.stroke(); }
      ctx.restore();
      return;
    }
    if (obj.type === "circle") {
      var r = Math.max(0, obj.r || 0);
      sketchSetStroke(ctx, !!obj.dashed, obj.width || 1.3);
      ctx.beginPath();
      ctx.arc(obj.x, obj.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    if (obj.type === "text") {
      return;
    }
    if (obj.type === "symbol") {
      var ang = symbolAngleRad(obj);
      drawSketchSymbol(ctx, obj.kind, obj.x, obj.y, obj.size || 18, "", ang, obj.color);
      if (obj.removed) {
        ctx.save();
        ctx.translate(obj.x, obj.y);
        ctx.rotate(ang);
        drawRemovedMark(ctx, 0, 0, obj.size || 18);
        ctx.restore();
      }
    }
  }
  function sketchLegendItems() {
    var items = SKETCH_SYMBOLS.map(function (s) { return { kind: s.id, label: s.label, type: "symbol" }; });
    SKETCH_GUY_STYLES.forEach(function (g) {
      items.push({ kind: "guy:" + g.id, label: g.id === "anchor" ? "Anchor guy (new)" : g.label, type: "guy", style: g.id });
      if (g.id === "anchor") items.push({ kind: "guy:anchor:existing", label: "Anchor guy (existing)", type: "guy", style: "anchor", dashed: true });
    });
    items.push({ kind: "removed", label: "To be removed", type: "removed" });
    items.push({ kind: "lineSolid", label: "Line (solid)", type: "line", dashed: false });
    items.push({ kind: "lineDash", label: "Line (dashed)", type: "line", dashed: true });
    items.push({ kind: "circSolid", label: "Circle (solid)", type: "circ", dashed: false });
    items.push({ kind: "circDash", label: "Circle (dashed)", type: "circ", dashed: true });
    return items;
  }
  function sketchLegendHeight(w) {
    var n = sketchLegendItems().length;
    var cols = w >= 760 ? 6 : (w >= 560 ? 5 : 4);
    return 30 + Math.ceil(n / cols) * 26 + 20;
  }
  function drawSketchLegend(ctx, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = "#fff";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
    ctx.fillStyle = "#111";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("Legend", x + 8, y + 6);
    var all = sketchLegendItems();
    var cols = w >= 760 ? 6 : (w >= 560 ? 5 : 4);
    var cellW = (w - 16) / cols;
    var top = y + 24;
    var rowH = 26;
    all.forEach(function (it, i) {
      var c = i % cols, r = Math.floor(i / cols);
      var cx = x + 8 + c * cellW + 12;
      var cy = top + r * rowH + 10;
      if (it.type === "guy") {
        sketchSetStroke(ctx, !!it.dashed, 1.2);
        ctx.beginPath();
        ctx.moveTo(cx - 14, cy);
        ctx.lineTo(cx + 5, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        drawGuyEnd(ctx, cx + (it.style === "anchor" ? 5 : 7), cy, 8, 0, it.style, !!it.dashed && it.style === "anchor");
      } else if (it.type === "removed") {
        drawSketchSymbol(ctx, "poleExist", cx, cy, 8, "");
        drawRemovedMark(ctx, cx, cy, 8);
      } else if (it.type === "line") {
        sketchSetStroke(ctx, !!it.dashed, 1.2);
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy);
        ctx.lineTo(cx + 10, cy);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (it.type === "circ") {
        sketchSetStroke(ctx, !!it.dashed, 1.2);
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        drawSketchSymbol(ctx, it.kind, cx, cy, 8, "");
      }
      ctx.fillStyle = "#111";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      var lab = it.label;
      var maxW = cellW - 30;
      if (ctx.measureText(lab).width > maxW) {
        while (lab.length > 4 && ctx.measureText(lab + "…").width > maxW) lab = lab.slice(0, -1);
        lab += "…";
      }
      ctx.fillText(lab, cx + 16, cy);
    });
    ctx.font = "9px sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#333";
    ctx.fillText("Open outline = new. Filled = existing. Dashed = underground. An X over a symbol means it is to be removed.", x + 8, y + h - 8);
    ctx.restore();
  }

  function drawSketchPaperGrid(ctx, w, h) {
    var step = 14, gx, gy;
    ctx.save();
    ctx.strokeStyle = SKETCH_GRID;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (gx = 0; gx <= w + 0.5; gx += step) { ctx.moveTo(gx + 0.5, 0); ctx.lineTo(gx + 0.5, h); }
    for (gy = 0; gy <= h + 0.5; gy += step) { ctx.moveTo(0, gy + 0.5); ctx.lineTo(w, gy + 0.5); }
    ctx.stroke();
    ctx.restore();
  }
  function expandSketchBox(b, x, y, r) {
    r = r || 0;
    if (!isFinite(x) || !isFinite(y)) return;
    if (b.minX == null) { b.minX = x - r; b.minY = y - r; b.maxX = x + r; b.maxY = y + r; return; }
    if (x - r < b.minX) b.minX = x - r;
    if (y - r < b.minY) b.minY = y - r;
    if (x + r > b.maxX) b.maxX = x + r;
    if (y + r > b.maxY) b.maxY = y + r;
  }
  function sketchContentBounds(objects, w, h, pad) {
    var b = {};
    (objects || []).forEach(function (o) {
      if (!o) return;
      if (o.type === "symbol" || o.type === "text" || o.type === "circle") {
        expandSketchBox(b, o.x, o.y, (o.r || o.size || 18) + 16);
      } else if (o.type === "line" || o.type === "guy") {
        expandSketchBox(b, o.x1, o.y1, 12);
        expandSketchBox(b, o.x2, o.y2, 16);
      } else if (o.type === "stroke") {
        (o.points || []).forEach(function (pt) { expandSketchBox(b, pt.x, pt.y, (o.width || 2) + 4); });
      } else if (o.type === "image") {
        expandSketchBox(b, o.x, o.y, 2);
        expandSketchBox(b, o.x + o.w, o.y + o.h + 18, 2);
      }
      if (o._ann) {
        expandSketchBox(b, o._ann.x, o._ann.y, 2);
        expandSketchBox(b, o._ann.x + (o._ann.w || 0), o._ann.y + (o._ann.h || 0), 2);
      }
    });
    if (b.minX == null) return { x: 0, y: 0, w: w, h: h };
    pad = pad == null ? 44 : pad;
    var x = Math.max(0, Math.floor(b.minX - pad));
    var y = Math.max(0, Math.floor(b.minY - pad));
    var x1 = Math.min(w, Math.ceil(b.maxX + pad));
    var y1 = Math.min(h, Math.ceil(b.maxY + pad));
    return { x: x, y: y, w: Math.max(1, x1 - x), h: Math.max(1, y1 - y) };
  }
  /* v67: per-sheet scale setting. fields.sketchNts true = NTS (scale bar hidden, "NTS" under the north arrow).
     Hand sketches start as NTS; computed sketches (Control, Topo, Markout, Pole, Monument Preservation) start with a scale bar. */
  function sketchNtsOf(f) {
    if (!f) return false;
    if (f.sketchNts === true || f.sketchNts === false) return f.sketchNts;
    return !f.generated;
  }
  function sketchDisplayObjects(objects, f, size) {
    var list = Array.isArray(objects) ? objects : [];
    var pg = size && size.w ? { w: size.w, h: size.h } : { w: (f && f.sketchPageW) || 560, h: (f && f.sketchPageH) || 800 };
    if (window.FNSketchGen && FNSketchGen.upgradeNorth) list = FNSketchGen.upgradeNorth(list, pg);
    var nts = sketchNtsOf(f);
    var out = [];
    list.forEach(function (o) {
      if (!o) return;
      if (nts && o.scaleBar) return;
      if (o.type === "northArrow") { out.push(Object.assign({}, o, { nts: nts })); return; }
      out.push(o);
    });
    if (nts && !out.some(function (o) { return o && o.type === "northArrow"; }) && !f.generated) {
      /* hand sketch without a north arrow: plain NTS label in the top-right corner */
      out.push({ type: "text", x: pg.w - 62, y: 40, text: "NTS", fontSize: 18, labelPinned: true, labelDx: 0, labelDy: 0, ntsLabel: true });
    }
    return out;
  }
  function renderSketchCanvas(objects, opts) {
    opts = opts || {};
    var w = opts.width || SKETCH_PAGE_W;
    var h = opts.height || SKETCH_PAGE_H;
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    var ctx = c.getContext("2d");
    var transparent = !!opts.transparent;
    var style = {
      ink: opts.ink || "#2a2a2a",
      halo: opts.halo !== undefined ? opts.halo : (transparent ? "" : (opts.paper || "#fff")),
      paper: transparent ? "" : (opts.paper || (opts.grid ? SKETCH_PAPER : "#fff")),
      weight: opts.weight || 1.1
    };
    withSketchStyle(style, function () {
      if (transparent) ctx.clearRect(0, 0, w, h);
      else {
        ctx.fillStyle = style.paper || "#fff";
        ctx.fillRect(0, 0, w, h);
        if (opts.grid) drawSketchPaperGrid(ctx, w, h);
      }
      layoutSketchAnnotations(ctx, objects || [], { w: w, h: h, mode: "auto" });
      (objects || []).forEach(function (o) { drawSketchObject(ctx, o); });
      (objects || []).forEach(function (o) { drawSketchAnnotation(ctx, o); });
    });
    return c;
  }
  function renderSketchForFieldBook(objects, opts) {
    opts = opts || {};
    var orient = opts.orientation === "portrait" ? "portrait" : "landscape";
    var sz = opts.width && opts.height ? { w: opts.width, h: opts.height } : sketchPageSizeOf(orient, opts.fields);
    var src = renderSketchCanvas(sketchDisplayObjects(objects, opts.fields, sz), { width: sz.w, height: sz.h, transparent: true, halo: "", ink: "#2a2a2a", weight: 1.1 });
    /* v51: the whole sheet prints (matches the drawing-screen border 1:1); no crop to content. */
    return rotateSketchCanvas(src, opts.rotation != null ? opts.rotation : sketchRotationOf(opts));
  }
  function detectLegendCropHeight(img) {
    var w = img.width, h = img.height;
    if (w < 40 || h < 80) return h;
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    var ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    var expected = sketchLegendHeight(w);
    function bandIsLegend(y0, bandH) {
      if (y0 < 20 || bandH < 70 || y0 + bandH > h + 1) return false;
      var imgd = ctx.getImageData(0, Math.max(0, y0 - 1), w, Math.min(h - y0 + 1, bandH + 2));
      var d = imgd.data, bw = w, bh = imgd.height, x, y, i, light = 0, total = 0, darkLine = 0;
      for (y = 0; y < Math.min(8, bh); y++) {
        var dark = 0;
        for (x = 0; x < bw; x += 2) {
          i = (y * bw + x) * 4;
          if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 80) dark++;
        }
        if (dark > (bw / 2) * 0.35) darkLine++;
      }
      for (y = 4; y < bh; y += 2) {
        for (x = 0; x < bw; x += 3) {
          i = (y * bw + x) * 4;
          total++;
          if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) light++;
        }
      }
      return darkLine >= 1 && total && light / total >= 0.8;
    }
    if (h > expected + 80 && bandIsLegend(h - expected, expected)) return h - expected;
    var cand;
    for (cand = h - expected - 16; cand <= h - 70; cand++) {
      if (cand >= 40 && bandIsLegend(cand, h - cand)) return cand;
    }
    return h;
  }
  function cropLegendAndKnockoutWhite(img) {
    var cropH = detectLegendCropHeight(img);
    var c = document.createElement("canvas");
    c.width = img.width;
    c.height = cropH;
    var ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    var imgd = ctx.getImageData(0, 0, c.width, c.height);
    var d = imgd.data, i, t;
    for (i = 0; i < d.length; i += 4) {
      if (d[i] > 246 && d[i + 1] > 246 && d[i + 2] > 246) d[i + 3] = 0;
      else if (d[i] > 228 && d[i + 1] > 228 && d[i + 2] > 228) {
        t = (d[i] + d[i + 1] + d[i + 2]) / 3;
        d[i + 3] = Math.round(d[i + 3] * Math.max(0, (246 - t) / 18));
      }
    }
    ctx.putImageData(imgd, 0, 0);
    return { canvas: c, cropped: cropH < img.height, cropH: cropH, srcH: img.height };
  }
  function blobToImage(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  function renderSketchIcon(kind, size) {
    var c = document.createElement("canvas");
    c.width = size; c.height = size;
    var g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, size, size);
    if (kind && kind.indexOf("guy:") === 0) {
      g.strokeStyle = "#111";
      g.lineWidth = Math.max(1.2, size * 0.04);
      g.lineCap = "round";
      var thStyle = kind.slice(4);
      var thEnd = thStyle === "anchor" ? 0.8 : 0.62;
      g.beginPath();
      g.moveTo(size * 0.1, size * 0.5);
      g.lineTo(size * (thStyle === "anchor" ? thEnd : 0.52), size * 0.5);
      g.stroke();
      drawGuyEnd(g, size * thEnd, size * 0.5, size * (thStyle === "anchor" ? 0.3 : 0.26), 0, thStyle);
    } else {
      var scale = size * 0.32;
      var ox = 0, oy = 0;
      if (kind === "poleLight") { scale = size * 0.24; ox = -size * 0.1; }
      else if (kind === "xfmrOh1" || kind === "xfmrOh3" || kind === "pedestal") { scale = size * 0.26; oy = size * 0.04; }
      drawSketchSymbol(g, kind, size / 2 + ox, size / 2 + oy, scale, "");
    }
    return c;
  }
  function openSketch(existing, opts) {
    opts = opts || {};
    var ev = existing || { id: uid(), type: "sketch", time: nowTime(), ts: new Date().toISOString(), fields: {} };
    ev.fields = ev.fields || {};
    sketchImageRedraw = function () { try { invalidateScene(); redraw(); } catch (e) { /* editor closed */ } };
    openOverlay("Sketch", existing && !existing.__quick ? "Edit" : "New");
    var toolBtns = [
      ["select", "Select"],
      ["freehand", "Freehand"],
      ["line", "Line"],
      ["circle", "Circle"],
      ["guy", "Guy"],
      ["text", "Text"],
      ["eraser", "Eraser"]
    ];
    var toolsHtml = '<div class="sk-tools" id="skTools">' +
      toolBtns.map(function (t) {
        return '<button type="button" class="btn sk-tool" data-sktool="' + t[0] + '">' + t[1] + "</button>";
      }).join("") +
      '<button type="button" class="btn sk-tool" id="skUndo">Undo</button>' +
      '<button type="button" class="btn sk-tool" id="skRedo">Redo</button>' +
      '<button type="button" class="btn sk-tool" id="skClear">Clear</button>' +
      '<div class="sk-size-wrap">' +
        '<button type="button" class="btn sk-tool" id="skSizeBtn" aria-haspopup="true" aria-expanded="false" title="Symbol, line, and label size">Size</button>' +
        '<div id="skSizePop" class="sk-size-pop hidden" hidden>' +
          '<p class="hint" style="margin:0 0 8px">Size of symbols, lines, and labels</p>' +
          '<div class="sk-size-opts">' +
            '<button type="button" class="btn sk-tool" data-sksize="s">Small</button>' +
            '<button type="button" class="btn sk-tool" data-sksize="m">Medium</button>' +
            '<button type="button" class="btn sk-tool" data-sksize="l">Large</button>' +
          "</div>" +
          '<button type="button" class="btn btn-sm" id="skSizeAll" style="margin-top:8px;width:100%">Apply to all items</button>' +
        "</div></div>" +
      "</div>";
    toolsHtml += '<div class="sk-mode-row" id="skModeRow">' +
      '<span class="sk-mode-lab" id="skModeLab">Select</span>' +
      '<button type="button" class="btn btn-sm sk-tool hidden" id="skSelectAll">Select all</button>' +
      '<button type="button" class="btn btn-sm sk-tool hidden" id="skWindow" title="Drag a box on empty space to select items">Window</button>' +
      '<button type="button" class="btn btn-sm sk-tool hidden" id="skDone">Done</button>' +
      '<label class="sk-keep hidden" id="skKeepPlacingWrap"><input type="checkbox" id="skKeepPlacing"> Keep placing</label>' +
      "</div>";
    toolsHtml += '<div class="sk-style" id="skStyle">' +
      '<button type="button" class="btn sk-tool" data-skstyle="solid">Solid</button>' +
      '<button type="button" class="btn sk-tool" data-skstyle="dashed">Dashed</button>' +
      '<span class="hint" style="margin:0">Applies to Line, Circle and Guy. A guy from an existing pole draws dashed unless you pick Solid.</span>' +
      '<button type="button" class="btn sk-tool" id="skRemoved" title="Mark the next point symbol to be removed">To be removed</button></div>';
    toolsHtml += '<div class="sk-style sk-guy-styles hidden" id="skGuyBar">' +
      SKETCH_GUY_STYLES.map(function (g) {
        return '<button type="button" class="btn sk-tool" data-guystyle="' + g.id + '">' + esc(g.label) + "</button>";
      }).join("") +
      '<span class="hint" style="margin:0">Drag from a pole</span></div>';
    var pickerHtml = '<div class="sk-picker" id="skPicker">' +
      '<div class="sk-recent-wrap hidden" id="skRecentWrap"><span class="sk-cat-lab">Recent</span><div class="sk-recent" id="skRecent"></div></div>' +
      '<div class="sk-cats" id="skCats">' +
      SKETCH_SYMBOL_CATS.map(function (cat) {
        return '<button type="button" class="btn sk-cat" data-skcat="' + cat.id + '">' + esc(cat.label) + "</button>";
      }).join("") +
      "</div>" +
      '<div class="sk-syms" id="skSyms"></div></div>';
    toolsHtml += '<div class="sk-select-bar hidden" id="skSelectBar">' +
      '<span class="sk-rotate-lab" id="skSelectLab">Selected</span>' +
      '<button type="button" class="btn sk-tool" id="skSelMove">Move</button>' +
      '<button type="button" class="btn sk-tool" id="skSelEdit">Edit</button>' +
      '<button type="button" class="btn sk-tool" id="skSelDelete">Delete</button>' +
      '<button type="button" class="btn sk-tool" id="skSelClear">Clear</button>' +
      '<span class="sk-rotate-lab hidden" id="skRotateLab">Rotate</span>' +
      '<button type="button" class="btn sk-tool hidden" id="skRot90" title="Rotate the selection 90 degrees">90°</button>' +
      '<button type="button" class="btn sk-tool hidden" id="skRot15" title="Snap rotation to 15 degrees">15°</button>' +
      '<button type="button" class="btn sk-tool hidden" id="skRotSnap" title="Hold this on, or long-press the handle, to snap to 45 degrees">45°</button>' +
      '<button type="button" class="btn sk-tool hidden" id="skRotReset" title="Reset rotation">Reset</button>' +
      '<button type="button" class="btn sk-tool hidden" id="skRotAlign" title="Align the symbol to a nearby line">Align to line</button>' +
      '<button type="button" class="btn sk-tool hidden" id="skRotNotes">Notes</button></div>';
    $("ovBody").innerHTML = '<div class="grid g2">' +
      fieldHtml("skTime", "Time", ev.time, { type: "time" }) +
      fieldHtml("skPt", "Point no.", ev.pointNo || "", { ph: "Optional — used in the file name" }) +
      fieldHtml("skNotes", "Notes", ev.notes, { span: true, type: "textarea" }) +
      "</div>" + toolsHtml +
      '<div id="skPrompt" class="sk-prompt hidden">' +
      '<div id="skPromptSimple" class="sk-prompt-row">' +
      '<label class="fld" style="flex:1;margin:0"><span id="skPromptLab">Point # (optional)</span>' +
      '<input id="skPromptIn" type="text" placeholder="Optional label" autocomplete="off"></label></div>' +
      '<div id="skPromptPole" class="sk-prompt-pole hidden">' +
      '<p class="hint" style="margin:0 0 6px" id="skPoleNotesHint">Optional notes for this pole. Only the fields you fill are drawn next to it. Tap the pole later to edit them.</p>' +
      '<div class="grid g2">' +
      '<label class="fld" id="skPolePtWrap"><span>Point #</span><input id="skPolePt" type="text" placeholder="Optional" autocomplete="off"></label>' +
      '<label class="fld" id="skPoleNoWrap"><span>Pole #</span><input id="skPoleNo" type="text" placeholder="Optional" autocomplete="off"></label>' +
      '<label class="fld span-row" id="skPoleLocWrap"><span>Location #</span><input id="skPoleLoc" type="text" placeholder="Optional" autocomplete="off"></label></div>' +
      '<label class="sk-removed-check"><input type="checkbox" id="skPoleRemoved"> To be removed (X overlay)</label></div>' +
      '<div class="sk-prompt-actions">' +
      '<button type="button" class="btn btn-primary" id="skPromptOk">Add</button>' +
      '<button type="button" class="btn" id="skPromptSkip">Skip</button></div></div>' +
      '<div class="sk-orient" id="skOrient">' +
      '<span class="sk-orient-lab">Page</span>' +
      '<button type="button" class="btn sk-tool" data-skorient="portrait">Portrait</button>' +
      '<button type="button" class="btn sk-tool" data-skorient="landscape">Landscape</button>' +
      "</div>" +
      '<div class="sk-orient" id="skRotateRow">' +
      '<span class="sk-orient-lab">On Field Book</span>' +
      '<button type="button" class="btn sk-tool" id="skRotatePage">Rotate 0°</button>' +
      '<span class="hint" style="margin:0">Turns the drawing on the book sheet only</span>' +
      "</div>" +
      '<canvas id="sketchPad" width="560" height="800"></canvas>' +
      pickerHtml +
      '<p class="hint">Select is the default. Tap an item to select it, tap more items to add them, tap a selected item again to unselect it. Clear or Done clears the selection; tapping empty space does not. Drag a selected item to move everything selected. Turn on Window to drag a selection box. After placing one symbol you return to Select; turn on Keep placing, or double-tap a symbol in the picker, to place more of the same. Done exits a drawing tool. Poles can have optional Point #, Pole #, and Location #. Other point symbols can have an optional Point # only.</p>';
    $("ovFoot").innerHTML = '<label class="sk-keep"><input type="checkbox" id="skIncludeKey"> Include symbol key</label><label class="sk-keep" style="margin-right:auto"><input type="checkbox" id="skTransparent"> Transparent background</label><label class="sk-keep" title="Scale bar, or NTS (not to scale)"><input type="checkbox" id="skNts"> NTS</label><button type="button" class="btn btn-primary" id="skSave">Save sketch</button>';
    if ($("skNts")) {
      $("skNts").checked = sketchNtsOf(ev.fields);
      $("skNts").onchange = function () { ev.fields.sketchNts = !!$("skNts").checked; ev.fields.sketchNtsManual = true; invalidateScene(); redraw(); };
    }
    if (ev.fields.sketchPick && existing && (state.events || []).indexOf(existing) >= 0) $("ovFoot").insertAdjacentHTML("afterbegin", '<button type="button" class="btn" id="skChangePts">Change points</button>');
    var canvas = $("sketchPad");
    canvas.style.touchAction = "none";
    var ctx = canvas.getContext("2d");
    if (Array.isArray(ev.fields.sketchObjects) && window.FNSketchGen && FNSketchGen.upgradeNorth) {
      ev.fields.sketchObjects = FNSketchGen.upgradeNorth(ev.fields.sketchObjects, { w: ev.fields.sketchPageW || (sketchOrientationOf(ev) === "portrait" ? 560 : 800), h: ev.fields.sketchPageH || (sketchOrientationOf(ev) === "portrait" ? 800 : 560) });
    }
    if (!existing && ev.fields.sketchNts == null) ev.fields.sketchNts = true;   /* v67: hand sketches start as NTS */
    var objects = Array.isArray(ev.fields.sketchObjects) ? ev.fields.sketchObjects.slice() : [];
    function editorDisplayList(list) {
      var nts = sketchNtsOf(ev.fields), out = [];
      (list || []).forEach(function (o) {
        if (!o) return;
        if (nts && o.scaleBar) return;
        if (o.type === "northArrow") { out.push(Object.assign({}, o, { nts: nts })); return; }
        out.push(o);
      });
      return out;
    }
    var orientation = existing && (ev.fields.sketchOrientation || ev.fields.sketchPageW) ? sketchOrientationOf(ev) : "portrait";
    ev.fields.sketchOrientation = orientation;
    var rotateTouched = ev.fields.sketchRotation === 0 || ev.fields.sketchRotation === 90 || ev.fields.sketchRotation === 180 || ev.fields.sketchRotation === 270 || ev.fields.sketchRotation === "0" || ev.fields.sketchRotation === "90" || ev.fields.sketchRotation === "180" || ev.fields.sketchRotation === "270";
    var pageRotation = sketchRotationOf(ev);
    var baseImage = null;
    var tool = "select";
    var dashed = false;
    var dashedTouched = false; /* v53: crew tapped Solid/Dashed; overrides the automatic dashed guy from an existing pole */
    var guyStyle = "anchor";
    var markRemoved = false;
    var selected = null;
    var selection = [];
    var marquee = null;
    var windowSelect = false;
    var sceneCache = null;
    var sceneCacheValid = false;
    var dragBaseCache = null;
    var dragBaseValid = false;
    var pendingFrame = 0;
    var pendingOverlay = false;
    var snap15 = false;
    var undoStack = [];
    var redoStack = [];
    var rotDrag = null;
    var moveDrag = null;
    var selectCandidate = null;
    var keepPlacing = false;
    var lastPickId = "";
    var lastPickAt = 0;
    var snap45 = false;
    var symbolCat = "poles";
    var symbolKind = "";
    var drawing = false;
    var placing = false;
    var current = null;
    var hover = null;
    var pending = null;
    var sizeKey = ev.fields.sketchSize === "s" || ev.fields.sketchSize === "l" ? ev.fields.sketchSize : "m";
    /* v51 steady drawing canvas: one fixed square workspace (800x800). The sheet border
       (portrait 560x800 or landscape 800x560) is centered in it; Portrait/Landscape only
       turns the border. Objects live in workspace coordinates while editing and are saved
       back in sheet coordinates, so stored sketches keep their old format. */
    var WS = SKETCH_WORKSPACE;
    function sheetRect(orient) { return sketchSheetRect(orient); }
    function toWorkspace(list, orient) {
      var r = sheetRect(orient);
      return (list || []).map(function (o) { return transformSketchObject(o, 1, r.x, r.y); });
    }
    function toSheet(list, orient) {
      var r = sheetRect(orient);
      return (list || []).map(function (o) { return transformSketchObject(o, 1, -r.x, -r.y); });
    }
    objects = toWorkspace(objects, orientation);
    function drawSheetBorder() {
      var r = sheetRect(orientation);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "rgba(60, 52, 36, 0.16)";
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width, canvas.height);
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.fill("evenodd");
      ctx.strokeStyle = "rgba(70, 60, 40, 0.55)";
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 7]);
      ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.restore();
    }
    function syncOrientButtons() {
      document.querySelectorAll("[data-skorient]").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-skorient") === orientation);
      });
      canvas.classList.toggle("sk-pad-portrait", orientation === "portrait");
      canvas.classList.toggle("sk-pad-landscape", orientation !== "portrait");
      if ($("skRotatePage")) $("skRotatePage").textContent = "Rotate " + pageRotation + "°";
    }
    function applySketchOrientation(next, remap) {
      next = next === "landscape" ? "landscape" : "portrait";
      var sz = SKETCH_PAGE_SIZES[next];
      orientation = next;
      ev.fields.sketchOrientation = orientation;
      if (!rotateTouched) {
        pageRotation = 0;   /* v58: upright by default */
        if ($("skRotatePage")) $("skRotatePage").textContent = "Rotate " + pageRotation + "°";
      }
      ev.fields.sketchPageW = sz.w;
      ev.fields.sketchPageH = sz.h;
      if (canvas.width !== WS || canvas.height !== WS) {
        canvas.width = WS;
        canvas.height = WS;
        if (typeof invalidateScene === "function") invalidateScene();
      }
      syncOrientButtons();
      if (remap && typeof invalidateScene === "function") invalidateScene();
      if (remap && typeof redraw === "function") redraw();
    }
    applySketchOrientation(orientation, false);
    var pressStart = null;
    var editTarget = null;
    function sketchButtonHtml(it) {
      return '<button type="button" class="btn sk-sym" data-sksym="' + it.id + '" title="' + esc(it.label) + '">' +
        '<span class="sk-ico" data-skico="' + it.id + '"></span><span class="sk-lab">' + esc(it.label) + "</span></button>";
    }
    function fillSketchIcons(root) {
      if (!root) return;
      root.querySelectorAll("[data-skico]").forEach(function (el) {
        el.innerHTML = "";
        el.appendChild(renderSketchIcon(el.getAttribute("data-skico"), 64));
      });
    }
    function syncSketchHighlights() {
      document.querySelectorAll("[data-sktool]").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-sktool") === tool);
      });
      document.querySelectorAll("[data-sksym]").forEach(function (b) {
        var id = b.getAttribute("data-sksym");
        var on = (tool === "symbol" && id === symbolKind) || (tool === "guy" && id === "guy:" + guyStyle);
        b.classList.toggle("on", on);
      });
      document.querySelectorAll("[data-guystyle]").forEach(function (b) {
        b.classList.toggle("on", tool === "guy" && b.getAttribute("data-guystyle") === guyStyle);
      });
      document.querySelectorAll("[data-skcat]").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-skcat") === symbolCat);
      });
      if ($("skGuyBar")) $("skGuyBar").classList.toggle("hidden", tool !== "guy");
      if ($("skRemoved")) $("skRemoved").classList.toggle("on", markRemoved);
    }
    function renderSketchPicker() {
      var recent = sketchRecentIds().map(sketchItemById).filter(Boolean);
      var recentEl = $("skRecent");
      var wrap = $("skRecentWrap");
      if (recentEl) {
        recentEl.innerHTML = recent.map(sketchButtonHtml).join("");
        fillSketchIcons(recentEl);
      }
      if (wrap) wrap.classList.toggle("hidden", !recent.length);
      var cat = null;
      SKETCH_SYMBOL_CATS.forEach(function (c) { if (c.id === symbolCat) cat = c; });
      cat = cat || SKETCH_SYMBOL_CATS[0];
      var syms = $("skSyms");
      if (syms) {
        syms.innerHTML = cat.items.map(sketchButtonHtml).join("");
        fillSketchIcons(syms);
      }
      syncSketchHighlights();
    }
    function pickSketchItem(id) {
      var it = sketchItemById(id);
      if (!it) return;
      var now = Date.now();
      if (lastPickId === id && now - lastPickAt < 500) keepPlacing = true;
      lastPickId = id;
      lastPickAt = now;
      if ($("skKeepPlacing")) $("skKeepPlacing").checked = keepPlacing;
      sketchRemember(id);
      if (it.tool === "guy") {
        guyStyle = it.style || "anchor";
        dashedTouched = false; setDashed(false, true);
        setTool("guy");
      } else {
        setTool("symbol", it.id);
      }
      renderSketchPicker();
    }
    function sketchToolLabel() {
      if (tool === "select") return "Select";
      if (tool === "symbol") {
        var it = sketchItemById(symbolKind);
        return "Placing: " + ((it && it.label) || symbolKind || "symbol");
      }
      if (tool === "guy") return "Placing: Guy";
      if (tool === "line") return "Line";
      if (tool === "circle") return "Circle";
      if (tool === "freehand") return "Freehand";
      if (tool === "eraser") return "Eraser";
      if (tool === "text") return "Text";
      return tool || "Select";
    }
    function syncModeUi() {
      var lab = $("skModeLab");
      if (lab) {
        lab.textContent = sketchToolLabel();
        lab.setAttribute("data-mode", tool);
      }
      if ($("skDone")) $("skDone").classList.toggle("hidden", tool === "select" && !selection.length);
      if ($("skSelectAll")) $("skSelectAll").classList.toggle("hidden", tool !== "select");
      if ($("skWindow")) {
        $("skWindow").classList.toggle("hidden", tool !== "select");
        $("skWindow").classList.toggle("on", windowSelect);
      }
      if ($("skSelClear")) $("skSelClear").classList.toggle("hidden", tool !== "select" || !selection.length);
      if ($("skKeepPlacingWrap")) $("skKeepPlacingWrap").classList.toggle("hidden", tool !== "symbol");
      syncSketchHighlights();
    }
    function setTool(next, sym) {
      tool = next;
      symbolKind = next === "symbol" ? (sym || symbolKind) : "";
      if (tool !== "symbol") {
        keepPlacing = false;
        if ($("skKeepPlacing")) $("skKeepPlacing").checked = false;
      }
      hover = null;
      placing = false;
      drawing = false;
      current = null;
      if (tool === "select") canvas.style.cursor = "default";
      else if (tool === "symbol") canvas.style.cursor = "none";
      else if (tool === "text") canvas.style.cursor = "cell";
      else canvas.style.cursor = "crosshair";
      syncModeUi();
      if (typeof redraw === "function") redraw();
    }
    function setDashed(on, auto) {
      dashed = !!on;
      if (!auto) dashedTouched = true;
      document.querySelectorAll("[data-skstyle]").forEach(function (b) {
        b.classList.toggle("on", (b.getAttribute("data-skstyle") === "dashed") === dashed);
      });
    }
    var layoutMode = "auto";
    var annDrag = null;
    function invalidateScene() {
      sceneCacheValid = false;
      dragBaseValid = false;
    }
    function ensureOffscreen(buf, w, h) {
      if (!buf || buf.width !== w || buf.height !== h) {
        buf = document.createElement("canvas");
        buf.width = w;
        buf.height = h;
      }
      return buf;
    }
    function screenSketchStyle() {
      var paper = SKETCH_PAPER;
      return { ink: "#2a2a2a", halo: paper, paper: paper, weight: 1.08 };
    }
    function unselectedObjects() {
      var out = [], i, o;
      for (i = 0; i < objects.length; i++) {
        o = objects[i];
        if (o && !isSelected(o)) out.push(o);
      }
      return out;
    }
    function paintBase(target, list, doLayout) {
      list = editorDisplayList(list);
      var w = canvas.width, h = canvas.height, paper = SKETCH_PAPER;
      withSketchStyle(screenSketchStyle(), function () {
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.globalCompositeOperation = "source-over";
        target.globalAlpha = 1;
        target.setLineDash([]);
        target.fillStyle = paper;
        target.fillRect(0, 0, w, h);
        drawSketchPaperGrid(target, w, h);
        if (baseImage) { var br = sheetRect(orientation); target.drawImage(baseImage, br.x, br.y, br.w, br.h); }
        if (doLayout) layoutSketchAnnotations(target, list, { w: w, h: h, mode: layoutMode, extras: [] });
        list.forEach(function (o) { drawSketchObject(target, o); });
        list.forEach(function (o) { drawSketchAnnotation(target, o); });
        target.restore();
      });
    }
    function bakeScene() {
      sceneCache = ensureOffscreen(sceneCache, canvas.width, canvas.height);
      paintBase(sceneCache.getContext("2d"), objects, true);
      sceneCacheValid = true;
    }
    function bakeDragBase() {
      dragBaseCache = ensureOffscreen(dragBaseCache, canvas.width, canvas.height);
      paintBase(dragBaseCache.getContext("2d"), unselectedObjects(), true);
      dragBaseValid = true;
    }
    function flushRedraw() {
      if (!pendingFrame) return;
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
      var o = pendingOverlay;
      pendingOverlay = false;
      redraw({ overlay: o });
    }
    function requestRedraw(overlay) {
      if (overlay) pendingOverlay = true;
      if (pendingFrame) return;
      pendingFrame = requestAnimationFrame(function () {
        pendingFrame = 0;
        var o = pendingOverlay;
        pendingOverlay = false;
        redraw({ overlay: o });
      });
    }
    function redraw(opts) {
      opts = opts || {};
      var exportMode = !!opts.export;
      var transparent = !!opts.transparent;
      var paper = SKETCH_PAPER;
      var style = exportMode
        ? { ink: "#2a2a2a", halo: transparent ? "" : "#fff", paper: transparent ? "" : "#fff", weight: 1.08 }
        : { ink: "#2a2a2a", halo: paper, paper: paper, weight: 1.08 };
      function ghost(obj) {
        if (!obj) return;
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.globalCompositeOperation = "source-over";
        drawSketchObject(ctx, obj);
        ctx.restore();
      }
      function paintChromeAndGhosts() {
        if (current && (current.type === "line" || current.type === "circle" || current.type === "symbol" || current.type === "guy")) ghost(current);
        else if (current) drawSketchObject(ctx, current);
        if (hover) ghost(hover);
        if (selection.length) drawGroupChrome(ctx);
        else if (selected) drawSelectChrome(ctx, selected);
        if (marquee) drawMarquee(ctx, marquee);
      }
      var dragging = !!(moveDrag || rotDrag || marquee);
      var overlay = !exportMode && (opts.overlay || dragging);
      if (overlay) {
        if (!dragBaseValid) bakeDragBase();
        withSketchStyle(style, function () {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = 1;
          ctx.setLineDash([]);
          ctx.drawImage(dragBaseCache, 0, 0);
          layoutSketchAnnotations(ctx, selection, {
            w: canvas.width,
            h: canvas.height,
            mode: layoutMode,
            extras: current && current.type !== "text" ? [current] : []
          });
          selection.forEach(function (o) { drawSketchObject(ctx, o); });
          selection.forEach(function (o) { drawSketchAnnotation(ctx, o); });
          paintChromeAndGhosts();
          ctx.restore();
        });
        drawSheetBorder();
        return;
      }
      if (!exportMode) {
        if (!sceneCacheValid) bakeScene();
        withSketchStyle(style, function () {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = 1;
          ctx.setLineDash([]);
          ctx.drawImage(sceneCache, 0, 0);
          paintChromeAndGhosts();
          ctx.restore();
        });
        drawSheetBorder();
        return;
      }
      withSketchStyle(style, function () {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = "source-over";
        ctx.setLineDash([]);
        if (transparent) ctx.clearRect(0, 0, canvas.width, canvas.height);
        else {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        if (baseImage) { var br2 = sheetRect(orientation); ctx.drawImage(baseImage, br2.x, br2.y, br2.w, br2.h); }
        var exList = editorDisplayList(objects);
        layoutSketchAnnotations(ctx, exList, {
          w: canvas.width,
          h: canvas.height,
          mode: layoutMode,
          extras: current && current.type !== "text" ? [current] : []
        });
        exList.forEach(function (o) { drawSketchObject(ctx, o); });
        exList.forEach(function (o) { drawSketchAnnotation(ctx, o); });
        ctx.restore();
      });
    }
    function pos(e) {
      var r = canvas.getBoundingClientRect();
      var x = e.clientX, y = e.clientY;
      if ((x == null || y == null) && e.touches && e.touches[0]) {
        x = e.touches[0].clientX;
        y = e.touches[0].clientY;
      }
      return { x: (x - r.left) * (canvas.width / r.width), y: (y - r.top) * (canvas.height / r.height) };
    }
    function hidePrompt() {
      pending = null;
      if ($("skPrompt")) $("skPrompt").classList.add("hidden");
    }
    function currentScale() { return sketchScaleOf(sizeKey); }
    function sized(obj) { applySketchScale(obj, currentScale()); return obj; }
    function rotateHandlePos(obj) {
      var dist = (obj.size || 18) * 2.4 + 12;
      var a = symbolAngleRad(obj) - Math.PI / 2;
      return { x: obj.x + Math.cos(a) * dist, y: obj.y + Math.sin(a) * dist, dist: dist };
    }
    function handleAtPoint(p, reach) {
      if (!selected || !isPointSymbol(selected)) return null;
      var h = rotateHandlePos(selected);
      if (Math.hypot((p.x || 0) - h.x, (p.y || 0) - h.y) <= (reach || 18)) return h;
      return null;
    }
    function drawRotateChrome(ctx, obj) {
      var h = rotateHandlePos(obj);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = "#1d3b70";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(obj.x, obj.y);
      ctx.lineTo(h.x, h.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(h.x, h.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "#1d3b70";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(h.x, h.y, 5, -0.9, Math.PI + 0.4);
      ctx.stroke();
      ctx.restore();
    }
    function nearbyLine(obj, reach) {
      if (!obj) return null;
      var best = null, bestD = reach || ((obj.size || 18) + 28);
      objects.forEach(function (o) {
        if (!o || (o.type !== "line" && o.type !== "guy")) return;
        var d = distPointToSeg(obj.x, obj.y, o.x1, o.y1, o.x2, o.y2);
        if (d <= bestD) { bestD = d; best = o; }
      });
      return best;
    }
    function alignAngleToLine(current, lineDeg) {
      var a = lineDeg;
      var d1 = Math.abs(normalizeDeg(a - current));
      var d2 = Math.abs(normalizeDeg(a + 180 - current));
      return normalizeDeg(d2 < d1 ? a + 180 : a);
    }
    function distToObject(o, p) {
      if (!o) return 1e9;
      if (o.type === "symbol" || o.type === "text") return Math.hypot((o.x || 0) - p.x, (o.y || 0) - p.y);
      if (o.type === "image") return Math.hypot(Math.max(o.x - p.x, 0, p.x - (o.x + o.w)), Math.max(o.y - p.y, 0, p.y - (o.y + o.h)));
      if (o.type === "circle") return Math.abs(Math.hypot(p.x - (o.x || 0), p.y - (o.y || 0)) - (o.r || 0));
      if (o.type === "line" || o.type === "guy") return distPointToSeg(p.x, p.y, o.x1, o.y1, o.x2, o.y2);
      if (o.type === "stroke" || o.type === "erase") {
        var best = 1e9, i, pts = o.points || [];
        if (!pts.length) return best;
        if (pts.length === 1) return Math.hypot((pts[0].x || 0) - p.x, (pts[0].y || 0) - p.y);
        for (i = 1; i < pts.length; i++) {
          var d = distPointToSeg(p.x, p.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
          if (d < best) best = d;
        }
        return best;
      }
      return 1e9;
    }
    function hitReach(o) {
      var min = 24;
      if (o.type === "symbol") return Math.max((o.size || 18) + 16, min);
      if (o.type === "text") return min;
      if (o.type === "circle") return min;
      if (o.type === "line" || o.type === "guy" || o.type === "stroke") return min;
      return min;
    }
    function annDist(o, p) {
      var a = o && o._ann;
      if (!a) return 1e9;
      var dx = 0, dy = 0;
      if (p.x < a.x) dx = a.x - p.x;
      else if (p.x > a.x + a.w) dx = p.x - (a.x + a.w);
      if (p.y < a.y) dy = a.y - p.y;
      else if (p.y > a.y + a.h) dy = p.y - (a.y + a.h);
      return Math.hypot(dx, dy);
    }
    function objectAtPoint(p) {
      var best = null, bestD = 1e9, i, o, d, reach;
      for (i = objects.length - 1; i >= 0; i--) {
        o = objects[i];
        if (!o || o.type === "erase") continue;
        d = distToObject(o, p);
        reach = hitReach(o);
        if (d <= reach && d < bestD) { best = o; bestD = d; }
        d = annDist(o, p);
        if (d <= 16 && d < bestD) { best = o; bestD = d; }
      }
      return best;
    }
    function translateObject(o, dx, dy) {
      if (!o) return;
      if (o.type === "symbol" || o.type === "text" || o.type === "circle" || o.type === "image") { o.x = (o.x || 0) + dx; o.y = (o.y || 0) + dy; }
      else if (o.type === "line" || o.type === "guy") { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; }
      else if (o.type === "stroke" || o.type === "erase") {
        (o.points || []).forEach(function (pt) { pt.x += dx; pt.y += dy; });
      }
    }
    function cloneSketchObject(o) {
      var c = stripSketchMeta(o);
      if (c.points) c.points = c.points.map(function (pt) { return { x: pt.x, y: pt.y }; });
      return c;
    }
    function cloneSketchObjects(list) {
      return (list || []).map(cloneSketchObject);
    }
    function snapshotSelectionGeom() {
      return selection.map(function (o) { return { obj: o, data: cloneSketchObject(o) }; });
    }
    function restoreSelectionGeom(snap) {
      var i, s, k;
      if (!snap) return;
      for (i = 0; i < snap.length; i++) {
        s = snap[i];
        if (!s || !s.obj || !s.data) continue;
        for (k in s.data) if (Object.prototype.hasOwnProperty.call(s.data, k)) {
          if (k === "points") s.obj.points = s.data.points.map(function (pt) { return { x: pt.x, y: pt.y }; });
          else s.obj[k] = s.data[k];
        }
      }
    }
    function pushUndo() {
      undoStack.push(cloneSketchObjects(objects));
      if (undoStack.length > 50) undoStack.shift();
      redoStack = [];
    }
    function restoreSketchObjects(list) {
      objects = cloneSketchObjects(list);
      selection = [];
      selected = null;
      marquee = null;
      invalidateScene();
      syncRotateBar();
      redraw();
    }
    function undoSketchEdit() {
      if (!undoStack.length) { toast("Nothing to undo"); return; }
      redoStack.push(cloneSketchObjects(objects));
      restoreSketchObjects(undoStack.pop());
    }
    function redoSketchEdit() {
      if (!redoStack.length) { toast("Nothing to redo"); return; }
      undoStack.push(cloneSketchObjects(objects));
      restoreSketchObjects(redoStack.pop());
    }
    function isSelected(obj) {
      var i;
      for (i = 0; i < selection.length; i++) if (selection[i] === obj) return true;
      return false;
    }
    function normRect(r) {
      return {
        x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1),
        x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1)
      };
    }
    function pointInRect(x, y, r) {
      var b = normRect(r);
      return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    }
    function segsHit(ax, ay, bx, by, cx, cy, dx, dy) {
      var den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      if (Math.abs(den) < 1e-8) return false;
      var t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den;
      var u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    }
    function segHitsRect(x1, y1, x2, y2, r) {
      var b = normRect(r);
      if (pointInRect(x1, y1, b) || pointInRect(x2, y2, b)) return true;
      return segsHit(x1, y1, x2, y2, b.x0, b.y0, b.x1, b.y0) ||
        segsHit(x1, y1, x2, y2, b.x1, b.y0, b.x1, b.y1) ||
        segsHit(x1, y1, x2, y2, b.x1, b.y1, b.x0, b.y1) ||
        segsHit(x1, y1, x2, y2, b.x0, b.y1, b.x0, b.y0);
    }
    function objectBounds(o) {
      if (!o) return { x: 0, y: 0, w: 0, h: 0 };
      if (o.type === "image") return { x: o.x, y: o.y, w: o.w, h: o.h };
      var pad, minx, miny, maxx, maxy;
      if (o.type === "symbol") {
        pad = (o.size || 18) + 10;
        return { x: (o.x || 0) - pad, y: (o.y || 0) - pad, w: pad * 2, h: pad * 2 };
      }
      if (o.type === "circle") {
        pad = (o.r || 0) + 6;
        return { x: (o.x || 0) - pad, y: (o.y || 0) - pad, w: pad * 2, h: pad * 2 };
      }
      if (o.type === "text") {
        var tw = Math.max(40, String(o.text || o.label || "").length * 10);
        return { x: (o.x || 0) - 8, y: (o.y || 0) - 18, w: tw + 16, h: 26 };
      }
      if (o.type === "line" || o.type === "guy") {
        minx = Math.min(o.x1, o.x2); maxx = Math.max(o.x1, o.x2);
        miny = Math.min(o.y1, o.y2); maxy = Math.max(o.y1, o.y2);
        return { x: minx - 4, y: miny - 4, w: Math.max(8, maxx - minx + 8), h: Math.max(8, maxy - miny + 8) };
      }
      if (o.type === "stroke" || o.type === "erase") {
        var pts = o.points || [];
        if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
        minx = maxx = pts[0].x; miny = maxy = pts[0].y;
        pts.forEach(function (pt) {
          if (pt.x < minx) minx = pt.x; if (pt.x > maxx) maxx = pt.x;
          if (pt.y < miny) miny = pt.y; if (pt.y > maxy) maxy = pt.y;
        });
        return { x: minx - 4, y: miny - 4, w: Math.max(8, maxx - minx + 8), h: Math.max(8, maxy - miny + 8) };
      }
      return { x: (o.x || 0) - 8, y: (o.y || 0) - 8, w: 16, h: 16 };
    }
    function objectTouchesRect(o, r) {
      if (!o || o.type === "erase") return false;
      if (o.type === "line" || o.type === "guy") return segHitsRect(o.x1, o.y1, o.x2, o.y2, r);
      if (o.type === "stroke") {
        var pts = o.points || [], i;
        if (pts.some(function (pt) { return pointInRect(pt.x, pt.y, r); })) return true;
        for (i = 1; i < pts.length; i++) {
          if (segHitsRect(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, r)) return true;
        }
        return false;
      }
      if (o.type === "symbol" || o.type === "text" || o.type === "circle") {
        if (pointInRect(o.x || 0, o.y || 0, r)) return true;
      }
      var b = objectBounds(o);
      var box = { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
      var q = normRect(r);
      return !(box.x1 < q.x0 || box.x0 > q.x1 || box.y1 < q.y0 || box.y0 > q.y1);
    }
    function objectsInRect(r) {
      return objects.filter(function (o) { return objectTouchesRect(o, r); });
    }
    function selectionBounds() {
      var i, b, minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (i = 0; i < selection.length; i++) {
        b = objectBounds(selection[i]);
        if (b.x < minx) minx = b.x;
        if (b.y < miny) miny = b.y;
        if (b.x + b.w > maxx) maxx = b.x + b.w;
        if (b.y + b.h > maxy) maxy = b.y + b.h;
      }
      if (!isFinite(minx)) return { x: 0, y: 0, w: 0, h: 0 };
      return { x: minx, y: miny, w: maxx - minx, h: maxy - miny };
    }
    function selectionCenter() {
      var b = selectionBounds();
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    function translateSelection(dx, dy) {
      selection.forEach(function (o) { translateObject(o, dx, dy); });
    }
    function rotateObjectAround(o, cx, cy, deg) {
      if (!o || !deg) return;
      var rad = deg * Math.PI / 180;
      function rp(x, y) {
        var dx = x - cx, dy = y - cy;
        return { x: cx + dx * Math.cos(rad) - dy * Math.sin(rad), y: cy + dx * Math.sin(rad) + dy * Math.cos(rad) };
      }
      var p, q, pts, i;
      if (o.type === "symbol" || o.type === "text" || o.type === "circle") {
        p = rp(o.x || 0, o.y || 0);
        o.x = p.x; o.y = p.y;
        if (o.type === "symbol") o.angle = normalizeDeg((o.angle || 0) + deg);
        if (o.labelDx != null || o.labelDy != null) {
          q = { x: o.labelDx || 0, y: o.labelDy || 0 };
          o.labelDx = q.x * Math.cos(rad) - q.y * Math.sin(rad);
          o.labelDy = q.x * Math.sin(rad) + q.y * Math.cos(rad);
        }
      } else if (o.type === "line" || o.type === "guy") {
        p = rp(o.x1, o.y1); q = rp(o.x2, o.y2);
        o.x1 = p.x; o.y1 = p.y; o.x2 = q.x; o.y2 = q.y;
      } else if (o.type === "stroke" || o.type === "erase") {
        pts = o.points || [];
        for (i = 0; i < pts.length; i++) {
          p = rp(pts[i].x, pts[i].y);
          pts[i].x = p.x; pts[i].y = p.y;
        }
      }
    }
    function rotateSelection(deg) {
      if (!selection.length || !deg) return;
      var c = selectionCenter();
      selection.forEach(function (o) { rotateObjectAround(o, c.x, c.y, deg); });
    }
    function clampSelectionToCanvas() {
      if (!selection.length) return false;
      var b = selectionBounds(), dx = 0, dy = 0, pad = 4;
      var W = canvas.width, H = canvas.height;
      if (b.x < pad) dx = pad - b.x;
      if (b.y < pad) dy = pad - b.y;
      if (b.x + b.w > W - pad) dx = Math.min(dx, (W - pad) - (b.x + b.w));
      if (b.y + b.h > H - pad) dy = Math.min(dy, (H - pad) - (b.y + b.h));
      /* If both sides overflow (group larger than canvas), prefer keeping the origin inside. */
      if (b.w > W - pad * 2) dx = pad - b.x;
      if (b.h > H - pad * 2) dy = pad - b.y;
      if (dx || dy) {
        translateSelection(dx, dy);
        return true;
      }
      return false;
    }
    function groupHandlePos() {
      if (!selection.length) return null;
      var c = selectionCenter();
      var b = selectionBounds();
      return { x: c.x, y: b.y - 24, cx: c.x, cy: c.y };
    }
    function groupHandleAtPoint(p, reach) {
      var h = groupHandlePos();
      if (!h || !p) return null;
      if (Math.hypot((p.x || 0) - h.x, (p.y || 0) - h.y) <= (reach || 20)) return h;
      return null;
    }
    function selectObjects(list) {
      selection = (list || []).filter(function (o) { return o && o.type !== "erase"; });
      selected = selection.length ? selection[selection.length - 1] : null;
      syncRotateBar();
      redraw();
    }
    function selectAllSketch() {
      selectObjects(objects.slice());
    }
    function drawMarquee(ctx, r) {
      if (!r) return;
      var b = normRect(r);
      ctx.save();
      ctx.strokeStyle = "#1d3b70";
      ctx.fillStyle = "rgba(29,59,112,0.12)";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.restore();
    }
    function drawGroupChrome(ctx) {
      if (!selection.length) return;
      var b = selectionBounds();
      var h = groupHandlePos();
      var c = selectionCenter();
      ctx.save();
      ctx.strokeStyle = "#1d3b70";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      ctx.setLineDash([]);
      if (h) {
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(h.x, h.y);
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(h.x, h.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.strokeStyle = "#1d3b70";
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(h.x, h.y, 5, -0.9, Math.PI + 0.4);
        ctx.stroke();
      }
      ctx.restore();
      selection.forEach(function (o) { drawSelectChrome(ctx, o, true); });
    }
    function drawSelectChrome(ctx, obj, asGroupItem) {
      if (!obj) return;
      ctx.save();
      ctx.strokeStyle = "#1d3b70";
      ctx.fillStyle = "rgba(29,59,112,0.16)";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      if (isPointSymbol(obj)) {
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, (obj.size || 18) + 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        if (!asGroupItem && selection.length <= 1) drawRotateChrome(ctx, obj);
        return;
      }
      if (obj.type === "line" || obj.type === "guy") {
        ctx.beginPath();
        ctx.moveTo(obj.x1, obj.y1);
        ctx.lineTo(obj.x2, obj.y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#1d3b70";
        [[obj.x1, obj.y1], [obj.x2, obj.y2]].forEach(function (pt) {
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 5, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (obj.type === "circle") {
        ctx.beginPath();
        ctx.arc(obj.x, obj.y, (obj.r || 0) + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (obj.type === "text") {
        var tw = Math.max(48, String(obj.text || "").length * 8 + 16);
        ctx.fillRect((obj.x || 0) - 8, (obj.y || 0) - 18, tw, 24);
        ctx.strokeRect((obj.x || 0) - 8, (obj.y || 0) - 18, tw, 24);
      } else if (obj.type === "stroke") {
        var pts = obj.points || [], i;
        if (pts.length) {
          ctx.lineWidth = (obj.width || 2) + 8;
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    function selectSymbol(obj, add) {
      if (!obj) { clearSelection(); return; }
      if (add) {
        if (!isSelected(obj)) selection.push(obj);
        selected = obj;
      } else {
        selection = [obj];
        selected = obj;
      }
      syncRotateBar();
      redraw();
    }
    function clearSelection() {
      selected = null;
      selection = [];
      rotDrag = null;
      moveDrag = null;
      selectCandidate = null;
      marquee = null;
      syncRotateBar();
    }
    function syncRotateBar() {
      var bar = $("skSelectBar") || $("skRotateBar");
      if (!bar) return;
      var n = selection.length;
      var on = n > 0;
      bar.classList.toggle("hidden", !on);
      var isSym = n === 1 && !!(selected && isPointSymbol(selected));
      var canEdit = n === 1 && (isSym || (selected && selected.type === "text"));
      if ($("skSelEdit")) $("skSelEdit").classList.toggle("hidden", !canEdit);
      if ($("skSelMove")) $("skSelMove").classList.toggle("hidden", !on);
      ["skRot90", "skRot15"].forEach(function (id) {
        if ($(id)) $(id).classList.toggle("hidden", !on);
      });
      if ($("skRot15")) $("skRot15").classList.toggle("on", snap15);
      ["skRotSnap", "skRotReset", "skRotateLab", "skRotNotes"].forEach(function (id) {
        if ($(id)) $(id).classList.toggle("hidden", !isSym);
      });
      if ($("skRotSnap")) $("skRotSnap").classList.toggle("on", snap45);
      var align = $("skRotAlign");
      if (align) align.classList.toggle("hidden", !(isSym && nearbyLine(selected)));
      if ($("skSelectLab")) $("skSelectLab").textContent = n ? (n + " selected") : "Selected";
      if ($("skDone")) $("skDone").classList.toggle("hidden", !(tool !== "select" || n > 0));
      if ($("skSelectAll")) $("skSelectAll").classList.toggle("hidden", tool !== "select");
      if ($("skWindow")) {
        $("skWindow").classList.toggle("hidden", tool !== "select");
        $("skWindow").classList.toggle("on", windowSelect);
      }
      if ($("skSelClear")) $("skSelClear").classList.toggle("hidden", tool !== "select" || !n);
    }
    function deleteSelected() {
      if (!selection.length) return;
      pushUndo();
      objects = objects.filter(function (o) { return !isSelected(o); });
      invalidateScene();
      clearSelection();
      redraw();
    }
    function editSelected() {
      if (!selected) return;
      if (isPointSymbol(selected)) askPoleNotes(selected, true);
      else if (selected.type === "text") askLabel(selected, "Text label", true);
    }
    function setSymbolAngle(obj, deg, doSnap) {
      if (!obj) return;
      obj.angle = doSnap ? snapDeg45(deg) : normalizeDeg(deg);
      redraw();
    }
    function updateSizeButtons() {
      document.querySelectorAll("[data-sksize]").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-sksize") === sizeKey);
      });
    }
    function setSizePop(on) {
      var pop = $("skSizePop");
      var btn = $("skSizeBtn");
      if (!pop) return;
      pop.classList.toggle("hidden", !on);
      pop.hidden = !on;
      if (btn) btn.setAttribute("aria-expanded", on ? "true" : "false");
    }
    function askLabel(obj, title, required) {
      pending = { obj: obj, required: !!required, mode: "simple" };
      if ($("skPromptPole")) $("skPromptPole").classList.add("hidden");
      if ($("skPromptSimple")) $("skPromptSimple").classList.remove("hidden");
      $("skPromptLab").textContent = title;
      $("skPromptIn").value = obj.label || obj.text || "";
      $("skPromptOk").textContent = required ? "Add" : "Add";
      $("skPromptSkip").textContent = required ? "Cancel" : "Skip";
      $("skPrompt").classList.remove("hidden");
      $("skPromptIn").focus();
    }
    function askPoleNotes(obj, editing) {
      pending = { obj: obj, required: false, mode: "pole", editing: !!editing };
      var isPole = isPoleSymbol(obj);
      if ($("skPromptSimple")) $("skPromptSimple").classList.add("hidden");
      if ($("skPromptPole")) {
        $("skPromptPole").classList.remove("hidden");
        $("skPromptPole").classList.toggle("point-only", !isPole);
      }
      if ($("skPoleNotesHint")) {
        $("skPoleNotesHint").textContent = isPole
          ? "Optional notes for this pole. Only the fields you fill are drawn next to it. Tap the pole later to edit them."
          : "Optional Point # for this symbol. Only a filled Point # is drawn next to it. Tap the symbol later to edit it.";
      }
      if (isPole) {
        $("skPolePt").value = obj.pointNo || (!obj.poleNo && !obj.locNo ? (obj.label || "") : "") || "";
        $("skPoleNo").value = obj.poleNo || "";
        $("skPoleLoc").value = obj.locNo || "";
      } else {
        $("skPolePt").value = obj.pointNo || obj.label || "";
      }
      if ($("skPoleRemoved")) $("skPoleRemoved").checked = !!obj.removed;
      $("skPromptOk").textContent = editing ? "Save" : "Add";
      $("skPromptSkip").textContent = editing ? "Cancel" : "Skip";
      $("skPrompt").classList.remove("hidden");
      $("skPolePt").focus();
    }
    $("skPromptOk").onclick = function () {
      if (!pending) return;
      if (pending.mode === "pole") {
        pending.obj.pointNo = ($("skPolePt").value || "").trim();
        if (isPoleSymbol(pending.obj)) {
          pending.obj.poleNo = ($("skPoleNo").value || "").trim();
          pending.obj.locNo = ($("skPoleLoc").value || "").trim();
        }
        pending.obj.label = pending.obj.pointNo || pending.obj.label || "";
        if ($("skPoleRemoved")) pending.obj.removed = !!$("skPoleRemoved").checked;
        hidePrompt();
        redraw();
        return;
      }
      var v = ($("skPromptIn").value || "").trim();
      if (pending.required && !v) { toast("Type a label, or skip to cancel"); return; }
      if (pending.obj.type === "text") {
        if (!v) { objects = objects.filter(function (o) { return o !== pending.obj; }); }
        else pending.obj.text = v;
      } else {
        pending.obj.label = v;
      }
      hidePrompt();
      redraw();
    };
    $("skPromptSkip").onclick = function () {
      if (!pending) return;
      if (pending.required) objects = objects.filter(function (o) { return o !== pending.obj; });
      hidePrompt();
      redraw();
    };
    function symbolGhostAt(p) {
      return sized({ type: "symbol", kind: symbolKind, x: p.x, y: p.y, size: 18, label: "", removed: markRemoved });
    }
    function nearestOf(p, reach, pred) {
      var best = null, bestD = reach || 28;
      objects.forEach(function (o) {
        if (!pred(o)) return;
        var d = Math.hypot((o.x || 0) - p.x, (o.y || 0) - p.y);
        var max = Math.max(bestD, (o.size || 18) + 14);
        if (d <= max && (!best || d < Math.hypot(best.x - p.x, best.y - p.y))) best = o;
      });
      return best;
    }
    function nearestPole(p, reach) { return nearestOf(p, reach, isPoleSymbol); }
    function nearestPointSymbol(p, reach) { return nearestOf(p, reach, isPointSymbol); }
    function placeSymbolAt(p) {
      placing = false;
      drawing = false;
      hover = null;
      current = null;
      if (!p || !symbolKind) { redraw(); return; }
      if (isPointSymbol({ type: "symbol", kind: symbolKind }) && editTarget) {
        var moved = pressStart ? Math.hypot(p.x - pressStart.x, p.y - pressStart.y) : 0;
        if (moved < 8) {
          var hit = nearestPointSymbol(p, 36) || objects[objects.length - 1];
          editTarget = null;
          pressStart = null;
          if (isPointSymbol(hit)) {
            if (selected === hit) askPoleNotes(hit, true);
            else selectSymbol(hit);
          } else redraw();
          return;
        }
      }
      editTarget = null;
      pressStart = null;
      var s = sized({ type: "symbol", kind: symbolKind, x: p.x, y: p.y, size: 18, label: "", removed: markRemoved, angle: 0 });
      pushUndo();
      objects.push(s);
      invalidateScene();
      sketchRemember(symbolKind);
      if (!keepPlacing) {
        setTool("select");
        selectSymbol(s);
      } else {
        redraw();
      }
      askPoleNotes(s, false);
    }
    canvas.addEventListener("pointerdown", function (e) {
      if (e.button != null && e.button !== 0) return;
      if (pending) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      var p = pos(e);
      pressStart = p;
      editTarget = null;
      selectCandidate = null;
      if (selection.length && groupHandleAtPoint(p, 22)) {
        var g = groupHandlePos();
        var handleAng = Math.atan2(p.y - g.cy, p.x - g.cx) * 180 / Math.PI;
        bakeDragBase();
        rotDrag = {
          group: true, start: p, origin: 0, handle0: handleAng, lastDeg: 0,
          cx: g.cx, cy: g.cy, snap: snap15, moved: false, timer: null,
          before: cloneSketchObjects(objects),
          geom: snapshotSelectionGeom(),
          selIdx: selection.map(function (o) { return objects.indexOf(o); })
        };
        drawing = false;
        placing = false;
        current = null;
        hover = null;
        canvas.style.cursor = "grabbing";
        requestRedraw(true);
        return;
      }
      if (handleAtPoint(p, 22)) {
        var startAng = symbolAngleDeg(selected);
        var handleAng = Math.atan2(p.y - selected.y, p.x - selected.x) * 180 / Math.PI;
        bakeDragBase();
        rotDrag = { obj: selected, start: p, origin: startAng, handle0: handleAng, snap: snap45, moved: false, timer: null, before: cloneSketchObjects(objects), geom: snapshotSelectionGeom() };
        rotDrag.timer = setTimeout(function () {
          if (!rotDrag || rotDrag.moved) return;
          rotDrag.snap = true;
          snap45 = true;
          if ($("skRotSnap")) $("skRotSnap").classList.add("on");
          toast("Snapping to 45°");
        }, 450);
        drawing = false;
        placing = false;
        current = null;
        hover = null;
        canvas.style.cursor = "grabbing";
        redraw();
        return;
      }
      if (tool === "select") {
        var hit = objectAtPoint(p);
        if (hit) {
          var already = isSelected(hit);
          if (!already) selectSymbol(hit, true);
          else { selected = hit; syncRotateBar(); }
          bakeDragBase();
          moveDrag = {
            group: true, start: p, last: p, moved: false, already: already, hit: hit,
            before: cloneSketchObjects(objects),
            selIdx: selection.map(function (o) { return objects.indexOf(o); })
          };
          drawing = false;
          placing = false;
          current = null;
          hover = null;
          requestRedraw(true);
          return;
        }
        if (windowSelect) {
          marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
          bakeDragBase();
          requestRedraw(true);
        }
        drawing = false;
        placing = false;
        current = null;
        hover = null;
        return;
      }
      var annHit = annotationAtPoint(p, objects, 6);
      if (annHit && tool !== "eraser") {
        setTool("select");
        selectSymbol(annHit);
        var anc = annotationAnchor(annHit);
        if (annHit._ann && annHit.labelDx == null) {
          annHit.labelDx = annHit._ann.x - anc.x;
          annHit.labelDy = annHit._ann.y - anc.y;
        }
        annDrag = { obj: annHit, start: p, last: p, moved: false };
        drawing = false;
        placing = false;
        current = null;
        hover = null;
        redraw();
        return;
      }
      if (tool === "symbol" && symbolKind) {
        var exist = nearestPointSymbol(p, 28);
        if (exist) {
          setTool("select");
          selectSymbol(exist);
          moveDrag = { obj: exist, start: p, last: p, moved: false, already: false };
          drawing = false;
          placing = false;
          current = null;
          hover = null;
          redraw();
          return;
        }
        placing = true;
        drawing = true;
        current = null;
        hover = symbolGhostAt(p);
        redraw();
        return;
      }
      var tapSym = nearestPointSymbol(p, 22);
      if (tapSym && tool !== "guy" && tool !== "eraser") {
        selectCandidate = tapSym;
        drawing = false;
        placing = false;
        current = null;
        hover = null;
        return;
      }
      drawing = true;
      if (tool === "freehand") current = sized({ type: "stroke", points: [p] });
      else if (tool === "eraser") current = sized({ type: "erase", width: 18, points: [p] });
      else if (tool === "line") current = sized({ type: "line", x1: p.x, y1: p.y, x2: p.x, y2: p.y, dashed: dashed });
      else if (tool === "guy") {
        var snap = nearestPole(p, 36);
        var start = snap ? { x: snap.x, y: snap.y } : p;
        /* v53: dashed = existing guy. From an existing (filled) pole it draws dashed; from a new pole or anywhere else, solid.
           The Solid/Dashed toggle overrides once the crew has tapped it. */
        var guyDash = dashedTouched ? dashed : !!(guyStyle === "anchor" && snap && snap.kind === "poleExist");
        current = sized({ type: "guy", x1: start.x, y1: start.y, x2: p.x, y2: p.y, size: 18, guyStyle: guyStyle, dashed: guyDash });
        if (snap && snap.kind === "poleNew") current.startInset = Math.round((snap.size || 18) * 0.85 * 10) / 10;
      }
      else if (tool === "circle") current = sized({ type: "circle", x: p.x, y: p.y, r: 0, dashed: dashed });
      else if (tool === "text") {
        drawing = false;
        current = null;
        var pointHit = nearestPointSymbol(p, 24);
        if (pointHit) { askPoleNotes(pointHit, true); return; }
        var txt = sized({ type: "text", x: p.x, y: p.y, text: "" });
        pushUndo();
        objects.push(txt);
        invalidateScene();
        askLabel(txt, "Text label", true);
        return;
      }
      redraw();
    });
    canvas.addEventListener("pointermove", function (e) {
      var p = pos(e);
      if (rotDrag) {
        e.preventDefault();
        if (Math.hypot(p.x - rotDrag.start.x, p.y - rotDrag.start.y) > 4) rotDrag.moved = true;
        if (rotDrag.group) {
          var nowG = Math.atan2(p.y - rotDrag.cy, p.x - rotDrag.cx) * 180 / Math.PI;
          var nextG = rotDrag.origin + (nowG - rotDrag.handle0);
          if (rotDrag.snap) nextG = Math.round(nextG / 15) * 15;
          restoreSelectionGeom(rotDrag.geom);
          rotateSelection(nextG);
          rotDrag.lastDeg = nextG;
        } else if (rotDrag.obj) {
          var now = Math.atan2(p.y - rotDrag.obj.y, p.x - rotDrag.obj.x) * 180 / Math.PI;
          var next = rotDrag.origin + (now - rotDrag.handle0);
          rotDrag.obj.angle = rotDrag.snap ? snapDeg45(next) : normalizeDeg(next);
        }
        canvas.style.cursor = "grabbing";
        requestRedraw(true);
        return;
      }
      if (moveDrag) {
        e.preventDefault();
        if (Math.hypot(p.x - moveDrag.start.x, p.y - moveDrag.start.y) > 4) {
          if (!moveDrag.moved) {
            moveDrag.moved = true;
            moveDrag.last = moveDrag.start;
          }
          var dx = p.x - moveDrag.last.x, dy = p.y - moveDrag.last.y;
          if (moveDrag.group) translateSelection(dx, dy);
          else translateObject(moveDrag.obj, dx, dy);
          moveDrag.last = p;
          canvas.style.cursor = "move";
          requestRedraw(true);
        }
        return;
      }
      if (marquee) {
        e.preventDefault();
        marquee.x1 = p.x;
        marquee.y1 = p.y;
        canvas.style.cursor = "crosshair";
        requestRedraw(true);
        return;
      }
      if (selectCandidate && pressStart) {
        if (Math.hypot(p.x - pressStart.x, p.y - pressStart.y) > 8) {
          var start = pressStart;
          selectCandidate = null;
          drawing = true;
          if (tool === "freehand") current = sized({ type: "stroke", points: [start] });
          else if (tool === "eraser") current = sized({ type: "erase", width: 18, points: [start] });
          else if (tool === "line") current = sized({ type: "line", x1: start.x, y1: start.y, x2: p.x, y2: p.y, dashed: dashed });
          else if (tool === "circle") current = sized({ type: "circle", x: start.x, y: start.y, r: Math.hypot(p.x - start.x, p.y - start.y), dashed: dashed });
          else if (tool === "symbol" && symbolKind) { placing = true; drawing = true; hover = symbolGhostAt(p); }
          else drawing = false;
          if (current && (current.type === "stroke" || current.type === "erase")) current.points.push(p);
          redraw();
        }
        return;
      }
      if (annDrag) {
        e.preventDefault();
        var o = annDrag.obj;
        o.labelDx = (o.labelDx || 0) + (p.x - annDrag.last.x);
        o.labelDy = (o.labelDy || 0) + (p.y - annDrag.last.y);
        annDrag.last = p;
        if (Math.hypot(p.x - annDrag.start.x, p.y - annDrag.start.y) > 4) {
          annDrag.moved = true;
          o.labelPinned = true;
        }
        canvas.style.cursor = "move";
        redraw();
        return;
      }
      if (!drawing && !pending && !placing) {
        if (groupHandleAtPoint(p, 22) || handleAtPoint(p, 22)) {
          canvas.style.cursor = "grab";
          if (hover) { hover = null; requestRedraw(); }
          return;
        }
        canvas.style.cursor = tool === "select" ? "default" : (tool === "symbol" ? "none" : (tool === "text" ? "cell" : "crosshair"));
        if (tool === "select") return;
      }
      if (tool === "symbol" && symbolKind && !pending) {
        e.preventDefault();
        hover = symbolGhostAt(p);
        redraw();
        return;
      }
      if (!drawing || !current) {
        if (hover) { hover = null; redraw(); }
        return;
      }
      e.preventDefault();
      if (current.type === "stroke" || current.type === "erase") current.points.push(p);
      else if (current.type === "line" || current.type === "guy") { current.x2 = p.x; current.y2 = p.y; }
      else if (current.type === "circle") {
        var dx = p.x - current.x, dy = p.y - current.y;
        current.r = Math.sqrt(dx * dx + dy * dy);
      }
      redraw();
    });
    function endDraw(e) {
      if (e) e.preventDefault();
      if (rotDrag) {
        if (rotDrag.timer) clearTimeout(rotDrag.timer);
        var rot = rotDrag;
        rotDrag = null;
        flushRedraw();
        if (rot.moved && rot.before) {
          undoStack.push(rot.before);
          if (undoStack.length > 50) undoStack.shift();
          redoStack = [];
          if (clampSelectionToCanvas()) toast("Kept the selection on the page");
          invalidateScene();
        }
        canvas.style.cursor = tool === "select" ? "default" : "crosshair";
        syncRotateBar();
        redraw();
        return;
      }
      if (moveDrag) {
        var drag = moveDrag;
        moveDrag = null;
        drawing = false;
        canvas.style.cursor = "default";
        flushRedraw();
        if (drag.moved && drag.before) {
          if (clampSelectionToCanvas()) toast("Kept the selection on the page");
          undoStack.push(drag.before);
          if (undoStack.length > 50) undoStack.shift();
          redoStack = [];
          invalidateScene();
        } else if (drag.already && drag.hit) {
          selection = selection.filter(function (o) { return o !== drag.hit; });
          selected = selection.length ? selection[selection.length - 1] : null;
        }
        syncRotateBar();
        redraw();
        return;
      }
      if (marquee) {
        var box = marquee;
        marquee = null;
        flushRedraw();
        var w = Math.abs(box.x1 - box.x0), h = Math.abs(box.y1 - box.y0);
        if (w >= 8 || h >= 8) selectObjects(objectsInRect(box));
        else redraw();
        return;
      }
      if (selectCandidate) {
        var hit = selectCandidate;
        selectCandidate = null;
        drawing = false;
        placing = false;
        setTool("select");
        if (selected === hit && isPointSymbol(hit)) askPoleNotes(hit, true);
        else selectSymbol(hit);
        return;
      }
      if (annDrag) {
        var drag = annDrag;
        var p = e ? pos(e) : drag.last;
        annDrag = null;
        drawing = false;
        placing = false;
        if (!drag.moved) {
          if (isPointSymbol(drag.obj)) askPoleNotes(drag.obj, true);
          else if (drag.obj.type === "text") askLabel(drag.obj, "Text label", true);
        }
        redraw();
        return;
      }
      if (placing) {
        var p = e ? pos(e) : (hover ? { x: hover.x, y: hover.y } : null);
        placeSymbolAt(p);
        return;
      }
      if (!drawing) return;
      drawing = false;
      if (!current) return;
      var keep = true;
      if (current.type === "line" || current.type === "guy") {
        var dl = Math.hypot(current.x2 - current.x1, current.y2 - current.y1);
        if (dl < 4) keep = false;
      } else if (current.type === "circle") {
        if (!current.r || current.r < 3) keep = false;
      } else if ((current.type === "stroke" || current.type === "erase") && (!current.points || current.points.length < 1)) {
        keep = false;
      }
      if (keep) {
        pushUndo();
        objects.push(current);
        invalidateScene();
        if (current.type === "guy") sketchRemember("guy:" + (current.guyStyle || "anchor"));
      }
      current = null;
      hover = null;
      redraw();
    }
    canvas.addEventListener("pointerup", endDraw);
    canvas.addEventListener("pointercancel", function (e) {
      if (e) e.preventDefault();
      if (rotDrag) { if (rotDrag.timer) clearTimeout(rotDrag.timer); rotDrag = null; redraw(); return; }
      if (moveDrag) { moveDrag = null; drawing = false; redraw(); return; }
      if (marquee) { marquee = null; redraw(); return; }
      if (selectCandidate) { selectCandidate = null; redraw(); return; }
      if (annDrag) { annDrag = null; drawing = false; redraw(); return; }
      if (placing) {
        placing = false;
        drawing = false;
        hover = null;
        current = null;
        redraw();
        return;
      }
      endDraw(e);
    });
    canvas.addEventListener("pointerleave", function (e) {
      if (placing) return;
      if (drawing && (e.buttons === 0 || e.buttons == null)) endDraw(e);
      else if (!drawing && hover) { hover = null; redraw(); }
    });
    document.querySelectorAll("[data-sktool]").forEach(function (b) {
      b.addEventListener("click", function () { hidePrompt(); setTool(b.getAttribute("data-sktool")); });
    });
    document.querySelectorAll("[data-skstyle]").forEach(function (b) {
      b.addEventListener("click", function () { setDashed(b.getAttribute("data-skstyle") === "dashed"); });
    });
    document.querySelectorAll("[data-skorient]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applySketchOrientation(btn.getAttribute("data-skorient"), true);
      });
    });
    if ($("skRotatePage")) $("skRotatePage").addEventListener("click", function () {
      pageRotation = nextSketchRotation(pageRotation);
      rotateTouched = true;
      ev.fields.sketchRotationSet = true;
      ev.fields.sketchRotation = pageRotation;
      if ($("skRotatePage")) $("skRotatePage").textContent = "Rotate " + pageRotation + "°";
    });
    if ($("skSizeBtn")) $("skSizeBtn").addEventListener("click", function (e) {
      e.stopPropagation();
      var pop = $("skSizePop");
      setSizePop(pop && (pop.classList.contains("hidden") || pop.hidden));
    });
    document.querySelectorAll("[data-sksize]").forEach(function (b) {
      b.addEventListener("click", function () {
        sizeKey = b.getAttribute("data-sksize") || "m";
        ev.fields.sketchSize = sizeKey;
        updateSizeButtons();
        toast(sizeKey === "s" ? "New items will be small" : (sizeKey === "l" ? "New items will be large" : "New items will be medium"));
      });
    });
    if ($("skSizeAll")) $("skSizeAll").addEventListener("click", function () {
      pushUndo();
      objects.forEach(function (o) { applySketchScale(o, currentScale()); });
      invalidateScene();
      ev.fields.sketchSize = sizeKey;
      redraw();
      toast("Applied " + (sizeKey === "s" ? "small" : (sizeKey === "l" ? "large" : "medium")) + " size to all items");
    });
    if ($("ovBody")) $("ovBody").addEventListener("click", function (e) {
      if (!$("skSizePop") || $("skSizePop").hidden) return;
      if (e.target && (e.target.id === "skSizeBtn" || (e.target.closest && e.target.closest("#skSizePop, #skSizeBtn")))) return;
      setSizePop(false);
    });
    if ($("skPicker")) $("skPicker").addEventListener("click", function (e) {
      var catBtn = e.target.closest("[data-skcat]");
      if (catBtn) { symbolCat = catBtn.getAttribute("data-skcat") || "poles"; renderSketchPicker(); return; }
      var symBtn = e.target.closest("[data-sksym]");
      if (symBtn) { hidePrompt(); pickSketchItem(symBtn.getAttribute("data-sksym")); }
    });
    if ($("skGuyBar")) $("skGuyBar").addEventListener("click", function (e) {
      var b = e.target.closest("[data-guystyle]");
      if (!b) return;
      guyStyle = b.getAttribute("data-guystyle") || "anchor";
      dashedTouched = false; setDashed(false, true);
      sketchRemember("guy:" + guyStyle);
      setTool("guy");
      renderSketchPicker();
    });
    if ($("skRemoved")) $("skRemoved").addEventListener("click", function () {
      markRemoved = !markRemoved;
      if ($("skRemoved")) $("skRemoved").classList.toggle("on", markRemoved);
    });
    if ($("skRotSnap")) $("skRotSnap").addEventListener("click", function () {
      snap45 = !snap45;
      if (snap45 && selected) setSymbolAngle(selected, symbolAngleDeg(selected), true);
      syncRotateBar();
    });
    if ($("skRotReset")) $("skRotReset").addEventListener("click", function () {
      if (selected) { pushUndo(); setSymbolAngle(selected, 0, false); }
    });
    if ($("skRotAlign")) $("skRotAlign").addEventListener("click", function () {
      if (!selected) return;
      var line = nearbyLine(selected);
      if (!line) { toast("No nearby line to align to"); return; }
      var lineDeg = Math.atan2(line.y2 - line.y1, line.x2 - line.x1) * 180 / Math.PI;
      pushUndo();
      setSymbolAngle(selected, alignAngleToLine(symbolAngleDeg(selected), lineDeg), snap45);
    });
    if ($("skRotNotes")) $("skRotNotes").addEventListener("click", function () {
      if (selected) askPoleNotes(selected, true);
    });
    if ($("skDone")) $("skDone").addEventListener("click", function () {
      hidePrompt();
      if (tool === "select" && selection.length) { clearSelection(); redraw(); return; }
      setTool("select");
    });
    if ($("skSelectAll")) $("skSelectAll").addEventListener("click", function () { hidePrompt(); setTool("select"); selectAllSketch(); });
    if ($("skSelClear")) $("skSelClear").addEventListener("click", function () { hidePrompt(); clearSelection(); redraw(); });
    if ($("skWindow")) $("skWindow").addEventListener("click", function () {
      windowSelect = !windowSelect;
      $("skWindow").classList.toggle("on", windowSelect);
      toast(windowSelect ? "Drag a box on empty space to select" : "Tap items to select them");
    });
    if ($("skRot90")) $("skRot90").addEventListener("click", function () {
      if (!selection.length) return;
      pushUndo();
      rotateSelection(90);
      if (clampSelectionToCanvas()) toast("Kept the selection on the page");
      syncRotateBar();
      redraw();
    });
    if ($("skRot15")) $("skRot15").addEventListener("click", function () {
      snap15 = !snap15;
      if ($("skRot15")) $("skRot15").classList.toggle("on", snap15);
      toast(snap15 ? "Snapping rotation to 15°" : "Free rotation");
    });
    if ($("skKeepPlacing")) $("skKeepPlacing").addEventListener("change", function () {
      keepPlacing = !!$("skKeepPlacing").checked;
    });
    if ($("skSelMove")) $("skSelMove").addEventListener("click", function () {
      if (!selection.length) return;
      toast("Drag the selection to move it, or use the handle or 90° to rotate");
    });
    if ($("skSelEdit")) $("skSelEdit").addEventListener("click", function () { editSelected(); });
    if ($("skSelDelete")) $("skSelDelete").addEventListener("click", function () { hidePrompt(); deleteSelected(); });
    $("skUndo").onclick = function () {
      hidePrompt();
      hover = null;
      current = null;
      placing = false;
      undoSketchEdit();
    };
    if ($("skRedo")) $("skRedo").onclick = function () {
      hidePrompt();
      hover = null;
      current = null;
      placing = false;
      redoSketchEdit();
    };
    $("skClear").onclick = function () {
      if (!objects.length && !baseImage) return;
      hidePrompt();
      hover = null;
      current = null;
      placing = false;
      pushUndo();
      objects = [];
      baseImage = null;
      invalidateScene();
      clearSelection();
      redraw();
    };
    function loadBase(blob) {
      var img = new Image();
      img.onload = function () { baseImage = img; invalidateScene(); redraw(); };
      img.src = URL.createObjectURL(blob);
    }
    if (Array.isArray(ev.fields.sketchObjects)) {
      objects = toWorkspace(ev.fields.sketchObjects, orientation);
      redraw();
    } else if (ev.fileId) {
      FNIdb.fileGet(ev.fileId).then(function (rec) {
        if (!rec || !rec.blob) { redraw(); return; }
        blobToImage(rec.blob).then(function (img) {
          if (!img) { redraw(); return; }
          var out = cropLegendAndKnockoutWhite(img);
          out.canvas.toBlob(function (b) { if (b) loadBase(b); else redraw(); }, "image/png");
        });
      });
    } else {
      redraw();
    }
    renderSketchPicker();
    setTool("select");
    setDashed(false, true);
    updateSizeButtons();
    if (opts.autoSave) setTimeout(function () { if ($("skSave")) $("skSave").click(); }, 80);
    if (window.__fnTest) {
      window.__fnTest.setSketchLayout = function (mode) { layoutMode = mode || "auto"; redraw(); };
      window.__fnTest.sketchObjects = function () { return objects; };
      window.__fnTest.sketchOrientation = function () { return orientation; };
      window.__fnTest.sketchCanvasSize = function () { return { w: canvas.width, h: canvas.height }; };
      window.__fnTest.setSketchOrientation = function (next) { applySketchOrientation(next, true); };
      window.__fnTest.sketchRotation = function () { return pageRotation; };
      window.__fnTest.setSketchRotation = function (deg) {
        pageRotation = (deg === 0 || deg === 90 || deg === 180 || deg === 270) ? deg : nextSketchRotation(pageRotation);
        rotateTouched = true;
        ev.fields.sketchRotation = pageRotation;
        ev.fields.sketchRotationSet = true;   /* v58 */
        if ($("skRotatePage")) $("skRotatePage").textContent = "Rotate " + pageRotation + "°";
      };
      window.__fnTest.redrawSketch = redraw;
      window.__fnTest.selectSketchObject = function (i) { selectSymbol(objects[i]); };
      window.__fnTest.selectedSketch = function () { return selected; };
      window.__fnTest.sketchSelection = function () { return selection.slice(); };
      window.__fnTest.sketchSelectAll = function () { selectAllSketch(); };
      window.__fnTest.sketchSelectRect = function (x0, y0, x1, y1) { selectObjects(objectsInRect({ x0: x0, y0: y0, x1: x1, y1: y1 })); };
      window.__fnTest.sketchMoveSelection = function (dx, dy) {
        if (!selection.length) return;
        pushUndo();
        translateSelection(dx, dy);
        if (clampSelectionToCanvas()) toast("Kept the selection on the page");
        invalidateScene();
        redraw();
      };
      window.__fnTest.sketchRotateSelection = function (deg) {
        if (!selection.length) return;
        pushUndo();
        rotateSelection(deg);
        if (clampSelectionToCanvas()) toast("Kept the selection on the page");
        invalidateScene();
        redraw();
      };
      window.__fnTest.sketchUndo = function () { undoSketchEdit(); };
      window.__fnTest.sketchRedo = function () { redoSketchEdit(); };
      window.__fnTest.selectionBounds = function () { return selectionBounds(); };
      window.__fnTest.setSketchTool = function (id, sym) { setTool(id, sym); };
      window.__fnTest.setSnap45 = function (on) { snap45 = !!on; syncRotateBar(); };
      window.__fnTest.setSnap15 = function (on) { snap15 = !!on; syncRotateBar(); };
      window.__fnTest.toggleSketchObject = function (i) {
        var o = objects[i];
        if (!o) return;
        if (isSelected(o)) {
          selection = selection.filter(function (x) { return x !== o; });
          selected = selection.length ? selection[selection.length - 1] : null;
        } else {
          selection.push(o);
          selected = o;
        }
        syncRotateBar();
        redraw();
      };
      window.__fnTest.clearSketchSelection = function () { clearSelection(); redraw(); };
      window.__fnTest.setWindowSelect = function (on) {
        windowSelect = !!on;
        if ($("skWindow")) $("skWindow").classList.toggle("on", windowSelect);
      };
      window.__fnTest.hitSketchAt = function (x, y) { return objectAtPoint({ x: x, y: y }); };
      window.__fnTest.profileRedraw = function (n, kind) {
        var i, t0, ms;
        n = n || 20;
        if (kind === "idle") {
          t0 = performance.now();
          for (i = 0; i < n; i++) { sceneCacheValid = false; redraw(); }
          return (performance.now() - t0) / n;
        }
        if (kind === "tap") {
          if (!sceneCacheValid) bakeScene();
          t0 = performance.now();
          for (i = 0; i < n; i++) redraw();
          return (performance.now() - t0) / n;
        }
        if (kind === "drag") {
          bakeDragBase();
          t0 = performance.now();
          for (i = 0; i < n; i++) {
            translateSelection(1, 0);
            redraw({ overlay: true });
          }
          return (performance.now() - t0) / n;
        }
        t0 = performance.now();
        for (i = 0; i < n; i++) redraw({ force: true });
        return (performance.now() - t0) / n;
      };
    }
    function exportSketchPng() {
      return new Promise(function (resolve) {
        current = null;
        hover = null;
        placing = false;
        var includeKey = $("skIncludeKey") && $("skIncludeKey").checked;
        var transparent = !includeKey && $("skTransparent") && $("skTransparent").checked;
        redraw({ export: true, transparent: transparent });
        /* v51: the saved image is exactly the sheet inside the border (1:1) */
        var r = sheetRect(orientation);
        var sheet = document.createElement("canvas");
        sheet.width = r.w;
        sheet.height = r.h;
        var sctx = sheet.getContext("2d");
        if (!transparent || includeKey) {
          sctx.fillStyle = "#fff";
          sctx.fillRect(0, 0, r.w, r.h);
        }
        sctx.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        if (!includeKey) {
          sheet.toBlob(function (b) { redraw(); resolve(b); }, "image/png");
          return;
        }
        var legendH = sketchLegendHeight(sheet.width);
        var out = document.createElement("canvas");
        out.width = sheet.width;
        out.height = sheet.height + legendH;
        var octx = out.getContext("2d");
        octx.fillStyle = "#fff";
        octx.fillRect(0, 0, out.width, out.height);
        octx.drawImage(sheet, 0, 0);
        drawSketchLegend(octx, 0, sheet.height, out.width, legendH);
        out.toBlob(function (b) { redraw(); resolve(b); }, "image/png");
      });
    }
    if ($("skChangePts")) $("skChangePts").onclick = function () { $("skSave").click(); setTimeout(function () { changeSketchPoints(ev); }, 400); };
    $("skSave").onclick = function () {
      hidePrompt();
      ev.time = $("skTime").value;
      ev.pointNo = $("skPt").value;
      ev.notes = $("skNotes").value;
      ev.type = "sketch";
      ev.fields = ev.fields || {};
      ev.fields.sketchSize = sizeKey;
      ev.fields.sketchOrientation = orientation;
      ev.fields.sketchRotation = pageRotation;
      var sheetSz = SKETCH_PAGE_SIZES[orientation === "portrait" ? "portrait" : "landscape"];
      ev.fields.sketchPageW = sheetSz.w;
      ev.fields.sketchPageH = sheetSz.h;
      ev.fields.sketchObjects = toSheet(objects, orientation).map(stripSketchMeta);
      /* v67: a computed sheet whose point symbols were dragged off their computed spots is no longer true to scale -> NTS
         (unless the user set the switch by hand). Moving a label alone does not count. */
      if (ev.fields.generated && !ev.fields.sketchNtsManual) {
        var moved = ev.fields.sketchObjects.some(function (o) { return o && o.type === "symbol" && o.gx != null && (Math.abs(o.x - o.gx) > 1.5 || Math.abs(o.y - o.gy) > 1.5); });
        if (moved) ev.fields.sketchNts = true;
      }
      if (ev.fields.sketchNts == null) ev.fields.sketchNts = sketchNtsOf(ev.fields);
      ev.fileId = ev.fileId || ("sketch-" + ev.id);
      ev.filename = ev.filename || ("sketch_" + (sanitize(ev.pointNo) || "page") + "_" + sanitize(state.header.jobNo || "job") + "_" + formatStamp(new Date()) + ".png");
      exportSketchPng().then(function (blob) {
        if (!blob) { toast("Could not save that sketch"); return; }
        return FNIdb.filePut({ id: ev.fileId, kind: "sketch", name: ev.filename, type: "image/png", blob: blob }).then(function () {
          var warn = warnIfPointIssue(ev.pointNo, ev.id);
          ev.warnOutside = warn.outside; ev.warnDuplicate = warn.duplicate;
          upsertEvent(ev); closeOverlay();
          if (opts.onSaved) { opts.onSaved(ev); return; }
          toast("Sketch saved as " + ev.filename);
        });
      }).catch(function () { toast("Could not store the sketch"); if (opts.onFailed) opts.onFailed(); });
    };
  }

  /* ---------- Pole Sketch (v56): pole line sketch sheets built from the points already in the day ---------- */
  var poleSketchState = null;
  function unitFactorToMetres(u) { return u === "us-ft" ? 1200 / 3937 : (u === "intl-ft" ? 0.3048 : (u === "m" ? 1 : 0)); }
  /* Every point the day knows, by name: logged / imported point entries (code, description, N/E from a JXL import) and
     imported point rows (a CSV, or a JXL's point list). Coordinates are brought to metres: JXL values are metres already;
     CSV values are in the job's grid units. A logged point with no coordinates of its own takes them from an imported
     or control row with the same point number. */
  function poleSketchDayPoints() {
    var hdrUnits = (state.header && state.header.crsUnits) || "";
    var f2m = unitFactorToMetres(hdrUnits);
    var byName = {}, order = [], unitsUnknown = false;
    function key(n) { return String(n == null ? "" : n).trim().toLowerCase(); }
    function slot(name) {
      var k = key(name);
      if (!k) return null;
      if (!byName[k]) { byName[k] = { pt: String(name).trim(), code: "", desc: "", n: "", e: "", lat: "", lon: "" }; order.push(k); }
      return byName[k];
    }
    function setCoords(r, n, e, fromJxl) {
      if (r.n !== "" && r.e !== "") return;
      var nn = parseFloat(n), ee = parseFloat(e);
      if (!isFinite(nn) || !isFinite(ee) || String(n) === "" || String(e) === "") return;
      var f = fromJxl ? 1 : f2m;
      if (!fromJxl && !f) { f = 1; unitsUnknown = true; }
      r.n = nn * f; r.e = ee * f;
    }
    (state.events || []).forEach(function (ev) {
      if (ev.type !== "point_log" && ev.type !== "bs_check" && ev.type !== "topo") return;
      var f = ev.fields || {};
      var r = slot(ev.pointNo || f.pt || f.name);
      if (!r) return;
      var code = String(f.code || ev.code || "").trim(), desc = String(f.desc || f.description || "").trim();
      if (code && !r.code) r.code = code;
      if (desc && !r.desc) r.desc = desc;
      setCoords(r, f.n != null ? f.n : ev.n, f.e != null ? f.e : ev.e, ev.importedFrom === "JXL");
      if (!r.lat && (ev.lat || f.lat)) { r.lat = ev.lat || f.lat; r.lon = ev.lon || f.lon; }
    });
    (state.importedPoints || []).concat(state.controlList || []).forEach(function (ip) {
      var r = slot(ip.name || ip.pt);
      if (!r) return;
      if (ip.desc && !r.code && !r.desc) r.desc = String(ip.desc).trim();
      setCoords(r, ip.n, ip.e, ip.importedFrom === "JXL");
      if (!r.lat && ip.lat) { r.lat = ip.lat; r.lon = ip.lon; }
    });
    /* v64: points hidden from every sketch (App role "Hide from sketches", default RTCM virtual reference stations).
       They stay in the Field Book notes and exports. */
    if (!appRoles) loadRoles();
    var hw = roleWords(appRoles.hide).map(function (w) { return w.toUpperCase(); });
    var all = order.map(function (k) { return byName[k]; });
    var kept = all.filter(function (p) {
      var nm = String(p.pt || "").trim().toUpperCase();
      return !hw.some(function (w) { return nm.indexOf(w) === 0 || roleMatches("hide", p.code, ""); });
    });
    return { points: kept, hidden: all.length - kept.length, unitsUnknown: unitsUnknown, unitsKnown: !!f2m };
  }
  /* v62: App roles. One saved set of codes / keywords that tell the app what a code means (existing pole, new pole, ...). Saved on this device (fn.appRoles).
     Pole Sketch and the Field Book read it. Add a role later by adding one row to ROLE_DEFS (for example for the Control Sketch). */
  var ROLES_KEY = "fn.appRoles";
  var OLD_POLE_CODES_KEY = "fn.poleSketchCodes";
  var ROLE_DEFS = [
    { id: "exPole", label: "Existing pole", use: "Pole Sketch" },
    { id: "newPole", label: "New pole", use: "Pole Sketch" },
    { id: "exAnchor", label: "Existing anchor", use: "Pole Sketch" },
    { id: "newAnchor", label: "New anchor", use: "Pole Sketch" },
    { id: "chkShot", label: "Check shot", use: "Field Book", note: "the code starts with one of these", def: "CHK" },
    { id: "ctrl", label: "Control", use: "Control Sketch", def: "CP, CTRL, CONTROL, MON" },
    { id: "markout", label: "Markout", use: "Markout Sketch", def: "*PM" },
    { id: "hide", label: "Hide from sketches", use: "all sketches", note: "point names starting with the entry", def: "RTCM" },
    { id: "lnBegin", label: "Line begin", use: "Topo / Markout linework", note: "word after the code", def: "B, BEG, BEGIN" },
    { id: "lnEnd", label: "Line end", use: "Topo / Markout linework", def: "E, END" },
    { id: "lnCurveBegin", label: "Curve begin", use: "Topo / Markout linework", def: "BC" },
    { id: "lnCurveEnd", label: "Curve end", use: "Topo / Markout linework", def: "EC" },
    { id: "lnClose", label: "Line close", use: "Topo / Markout linework", def: "CLO, CLOSE" }
  ];
  var appRoles = null;
  function roleDefault(id) {
    var d = ROLE_DEFS.filter(function (r) { return r.id === id; })[0];
    if (d && d.def != null) return d.def;
    return (window.FNPoleSketch && FNPoleSketch.DEFAULT_CODES && FNPoleSketch.DEFAULT_CODES[id]) || "";
  }
  function roleWords(str) {
    var seen = {}, out = [];
    String(str == null ? "" : str).split(/[,;\n]/).forEach(function (w) {
      w = w.replace(/\s+/g, " ").trim();
      if (!w || seen[w.toUpperCase()]) return;
      seen[w.toUpperCase()] = 1; out.push(w);
    });
    return out;
  }
  function rolesAreDefault(r) {
    return ROLE_DEFS.every(function (d) { return roleWords(r[d.id]).join(", ").toUpperCase() === roleWords(roleDefault(d.id)).join(", ").toUpperCase(); });
  }
  function applyRoles() { if (window.FNPoleSketch) FNPoleSketch.setCodes(appRoles); }
  function loadRoles() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(ROLES_KEY) || "null"); } catch (e) { saved = null; }
    if (!saved || typeof saved !== "object") {
      saved = null;
      try {
        /* one-time move of the v56-v61 Pole Sketch codes into App roles */
        var old = JSON.parse(localStorage.getItem(OLD_POLE_CODES_KEY) || "null");
        if (old && typeof old === "object") {
          saved = {};
          ["exPole", "newPole", "exAnchor", "newAnchor"].forEach(function (k) { if (typeof old[k] === "string") saved[k] = old[k]; });
          localStorage.setItem(ROLES_KEY, JSON.stringify(saved));
        }
      } catch (e) { /* storage unavailable: defaults apply */ }
    }
    try { localStorage.removeItem(OLD_POLE_CODES_KEY); } catch (e) {}
    /* v64: the v63 Markout default (ECPM) becomes any paint-mark code (*PM) */
    if (saved && typeof saved.markout === "string" && saved.markout.replace(/\s+/g, "").toUpperCase() === "ECPM") { saved.markout = "*PM"; try { localStorage.setItem(ROLES_KEY, JSON.stringify(saved)); } catch (e) {} }
    appRoles = {};
    ROLE_DEFS.forEach(function (d) {
      appRoles[d.id] = (saved && typeof saved[d.id] === "string") ? roleWords(saved[d.id]).join(", ") : roleDefault(d.id);
    });
    applyRoles();
    return appRoles;
  }
  function saveRoles(next) {
    if (!appRoles) loadRoles();
    ROLE_DEFS.forEach(function (d) { if (next && typeof next[d.id] === "string") appRoles[d.id] = roleWords(next[d.id]).join(", "); });
    try {
      if (rolesAreDefault(appRoles)) localStorage.removeItem(ROLES_KEY);
      else localStorage.setItem(ROLES_KEY, JSON.stringify(appRoles));
    } catch (e) { /* storage unavailable: the roles still apply until the app closes */ }
    applyRoles();
  }
  function resetRoles(ids) {
    var next = {};
    ROLE_DEFS.forEach(function (d) { if (!ids || ids.indexOf(d.id) >= 0) next[d.id] = roleDefault(d.id); });
    saveRoles(next);
  }
  /* whole-word match of a role's words in a point's code or description */
  function roleMatches(id, code, desc) {
    if (!appRoles) loadRoles();
    var w = roleWords(appRoles[id]);
    if (!w.length) return false;
    var t = String(code || "") + " " + String(desc || "");
    return w.some(function (x) {
      /* v64: "*PM" = any word ending in PM, optionally followed by a number (ECPM, GSPM1, SDPM12) */
      if (x.charAt(0) === "*" && x.length > 1) return new RegExp("(^|[^A-Za-z0-9])[A-Za-z0-9]*" + reEsc(x.slice(1)) + "\\d*(?![A-Za-z0-9])", "i").test(t);
      return new RegExp("(^|[^A-Za-z0-9])" + reEsc(x) + "(?![A-Za-z0-9])", "i").test(t);
    });
  }
  function reEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/ /g, "\\s+"); }
  /* a point log whose code starts with a Check shot role word (CHK by default): -> { rest } or null */
  function chkMatch(code) {
    code = fbTxt(code);
    if (!code) return null;
    if (!appRoles) loadRoles();
    var w = roleWords(appRoles.chkShot);
    if (!w.length) return null;
    var m = new RegExp("^(?:" + w.map(reEsc).join("|") + ")(?![A-Za-z0-9_])[\\s\\/:\\-]*", "i").exec(code);
    return m ? { rest: code.slice(m[0].length) } : null;
  }
  /* ---- v66: Control Sketch (one plain sheet) and Monument Preservation (one monument + 3 or more ties), both from a point picker.
     The picked points are saved with the sketch (fields.sketchPick) so "Change points" can reopen the picker and redraw the sheet. ---- */
  function sketchDayPoints() {
    loadRoles();
    var day = poleSketchDayPoints();
    day.points.forEach(function (p) { p.e = p.e === "" ? "" : Number(p.e); p.n = p.n === "" ? "" : Number(p.n); p.hasXY = p.e !== "" && p.n !== "" && isFinite(p.e) && isFinite(p.n); });
    return day;
  }
  function ctrlPreselect(day) {
    var setups = {};
    (state.events || []).forEach(function (ev) {
      if (ev.type !== "gnss_base" && ev.type !== "ts_setup" && ev.type !== "network_rtk" && ev.type !== "bs_check") return;
      var f = ev.fields || {}, occ = eventPoint(ev), bs = f.bsPt || f.backsight || "";
      if (occ && ev.type !== "bs_check") setups[String(occ).trim().toLowerCase()] = 1;
      if (bs) setups[String(bs).trim().toLowerCase()] = 1;
    });
    var pre = {};
    day.points.forEach(function (p) {
      if (p.hasXY && (roleMatches("ctrl", p.code, p.desc) || setups[String(p.pt).trim().toLowerCase()])) pre[p.pt] = 1;
    });
    return pre;
  }
  /* checklist of the day's points with a search box. mode "multi" (checkboxes) or "one" (radio) */
  function pointPickerHtml(pts, o) {
    var h = '<input type="search" class="pp-search" id="ppSearch" placeholder="Search point, code or description" autocomplete="off" aria-label="Search points">';
    h += '<div class="pp-list" id="ppList">' + pts.map(function (p, i) {
      var d = [p.code, p.desc && p.desc !== p.code ? p.desc : ""].filter(Boolean).join("  ");
      var on = o.mode === "one" ? o.one === p.pt : !!o.checked[p.pt];
      return '<label class="pp-item' + (p.hasXY ? "" : " pp-off") + '" data-pptext="' + esc((p.pt + " " + (p.code || "") + " " + (p.desc || "")).toLowerCase()) + '">' +
        '<input type="' + (o.mode === "one" ? "radio" : "checkbox") + '" name="ppPick" data-pp="' + i + '"' + (on ? " checked" : "") + (p.hasXY ? "" : " disabled") + '>' +
        '<b>' + esc(p.pt) + '</b><span>' + esc(d) + (p.hasXY ? "" : ' <small class="hint">(no coordinates)</small>') + "</span></label>";
    }).join("") + "</div>";
    return h;
  }
  function bindPickerSearch() {
    var s = $("ppSearch");
    if (!s) return;
    s.addEventListener("input", function () {
      var q = s.value.trim().toLowerCase();
      document.querySelectorAll("#ppList .pp-item").forEach(function (el) { el.hidden = !!q && el.getAttribute("data-pptext").indexOf(q) < 0; });
    });
  }
  function pickerChecked(pts) {
    var out = [];
    document.querySelectorAll("#ppList input[data-pp]").forEach(function (b) { if (b.checked) out.push(pts[Number(b.getAttribute("data-pp"))]); });
    return out;
  }
  function sketchScaleUnits() {
    var u = displayUnits();
    if (u === "us-ft") return { perM: 3937 / 1200, tag: "sFt" };
    if (u === "intl-ft") return { perM: 1 / 0.3048, tag: "iFt" };
    return { perM: 1, tag: "m" };
  }
  function sketchDistFmt() {
    var u = displayUnits();
    if (u === "us-ft") return function (m) { return (m * 3937 / 1200).toFixed(2) + " sFt"; };
    if (u === "intl-ft") return function (m) { return (m / 0.3048).toFixed(2) + " iFt"; };
    return function (m) { return m.toFixed(2) + " m"; };
  }
  function monumentPhotoFor(pt) {
    var key = String(pt || "").trim().toLowerCase();
    var ph = (state.events || []).filter(function (e) { return e.type === "photo" && e.fileId && eventPoint(e).toLowerCase() === key; });
    ph.sort(function (a, b) { return ((b.fields && b.fields.photoMode) === "monument") - ((a.fields && a.fields.photoMode) === "monument"); });
    if (!ph.length || !window.FNIdb) return Promise.resolve(null);
    return FNIdb.fileGet(ph[0].fileId).then(function (rec) {
      if (!rec || !rec.blob) return null;
      return blobToImage(rec.blob).then(function (img) {
        if (!img) return null;
        var k = Math.min(1, 360 / Math.max(img.width, img.height));
        var c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        return { src: c.toDataURL("image/jpeg", 0.72), w: c.width, h: c.height };
      });
    }).catch(function () { return null; });
  }
  function findSketchEvent(id) { return (state.events || []).filter(function (e) { return e.id === id; })[0] || null; }
  /* put a rebuilt sheet into an existing sketch entry (Change points) */
  function replaceGeneratedSheet(ev, sh, pick, notes) {
    ev.fields = ev.fields || {};
    ev.fields.sketchObjects = sh.objects;
    ev.fields.sketchNts = !!sh.ntsAuto; delete ev.fields.sketchNtsManual;
    ev.fields.sketchOrientation = sh.orientation;
    ev.fields.sketchPageW = sh.page.w; ev.fields.sketchPageH = sh.page.h;
    ev.fields.sketchPick = pick;
    if (sh.pointNo !== undefined) ev.pointNo = sh.pointNo || "";
    if (notes) ev.notes = notes;
    closeOverlay();
    preloadSketchImages(sh.objects).then(function () { openSketch(ev, { autoSave: true }); });
  }
  /* Control picker. existing: a Control sketch entry being changed. */
  function openControlSketch(existing) {
    if (!activeDayId) { toast("Open a day first"); return; }
    var day = sketchDayPoints();
    var pts = day.points;
    var prev = existing && existing.fields && existing.fields.sketchPick;
    var checked = {};
    if (prev && Array.isArray(prev.points)) prev.points.forEach(function (p) { checked[p] = 1; });
    else checked = ctrlPreselect(day);
    openOverlay("Control Sketch", existing ? "Change points" : "Pick the control points");
    var roleTxt = esc(appRoles.ctrl || "\u2014");
    if (!pts.length) {
      $("ovBody").innerHTML = '<p class="hint" id="csStatus">No points in this day yet. Nothing was drawn.</p>';
      $("ovFoot").innerHTML = "";
      return;
    }
    $("ovBody").innerHTML = '<p class="hint">Tick the control points for the sheet. Points matching the Control role (' + roleTxt + ') and today\u2019s setup and backsight points start ticked. <button type="button" class="link-btn" id="csRoles" style="min-height:0;padding:0">Edit roles</button></p>' +
      pointPickerHtml(pts, { mode: "multi", checked: checked }) +
      '<label class="chk"><input type="checkbox" id="csStreets"' + (prev && prev.streets === false ? "" : " checked") + '> Add street names (needs internet)</label>' +
      '<p class="hint" id="csStatus"></p>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="csCreate">' + (existing ? "Redraw Control Sketch" : "Create Control Sketch") + '</button>';
    bindPickerSearch();
    $("csRoles").onclick = function () { openSettings(); var rc = $("roleCard"); if (rc && rc.scrollIntoView) rc.scrollIntoView(); };
    $("csCreate").onclick = function () {
      var chosen = pickerChecked(pts).filter(function (p) { return p.hasXY; }).map(function (p) {
        return { pt: p.pt, code: p.code, desc: p.desc, e: p.e, n: p.n, lat: p.lat, lon: p.lon };
      });
      if (!chosen.length) { toast("Tick at least one point"); return; }
      var st = $("csStatus"); st.textContent = "Building\u2026";
      $("csCreate").disabled = true;
      var streets = !!$("csStreets").checked;
      var pick = { kind: "control", points: chosen.map(function (c) { return c.pt; }), streets: streets };
      var sh = FNSketchGen.controlOverview(chosen, { fmtDist: sketchDistFmt(), units: sketchScaleUnits() });
      (streets ? streetsForSheets([sh], day, st) : Promise.resolve({ note: "" })).then(function (res) {
        if (existing) { replaceGeneratedSheet(existing, sh, pick); return; }
        sh.pick = pick;
        saveGeneratedSketches([sh], "Control Sketch", "control-sketch", res.note);
      }).catch(function () { toast("Control Sketch could not be built"); if ($("csCreate")) $("csCreate").disabled = false; });
    };
  }
  /* Monument Ties picker (v72): step 1 monument, step 2 ties (3 or more), step 3 street names & Angles/Bearings. existing: sheet being changed. */
  function openMonumentSketch(existing, presetMon) {
    if (!activeDayId) { toast("Open a day first"); return; }
    var day = sketchDayPoints();
    var pts = day.points.filter(function (p) { return p.hasXY; });
    var prev = existing && existing.fields && existing.fields.sketchPick;
    var mon = (prev && prev.monument) || presetMon || "";
    var ties = {};
    if (prev && Array.isArray(prev.ties)) prev.ties.forEach(function (t) { ties[t] = 1; });
    var withPhoto = !!(prev && prev.photo === true);
    var ewStreetVal = (prev && prev.ewStreet) || "";
    var nsStreetVal = (prev && prev.nsStreet) || "";
    var tableMode = (prev && prev.tableMode === "bearings") ? "bearings" : "angles";
    var sheetTitle = (prev && prev.title) || "Monument Ties";
    function step1() {
      openOverlay("Monument Ties", "Step 1 of 3: pick the monument");
      if (!pts.length) { $("ovBody").innerHTML = '<p class="hint">No points with coordinates in this day yet.</p>'; $("ovFoot").innerHTML = ""; return; }
      $("ovBody").innerHTML = pointPickerHtml(pts, { mode: "one", one: mon });
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="mpNext">Next: pick ties</button>';
      bindPickerSearch();
      $("mpNext").onclick = function () {
        var sel = pickerChecked(pts)[0];
        if (!sel) { toast("Pick the monument point"); return; }
        if (sel.pt !== mon) ties = {};
        mon = sel.pt;
        if (!existing) {
          var dup = (state.events || []).filter(function (e) { return e.type === "sketch" && e.fields && e.fields.sketchPick && e.fields.sketchPick.kind === "monument" && String(e.fields.sketchPick.monument) === String(mon); })[0];
          if (dup) { dupPrompt(dup); return; }
        }
        step2();
      };
    }
    function dupPrompt(dup) {
      openOverlay("Monument Ties", "Monument " + mon);
      $("ovBody").innerHTML = '<p>Monument ' + esc(mon) + ' already has a Monument Ties sheet on this day.</p>';
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="mpOpenDup">Open existing sheet</button>' +
        '<button type="button" class="btn" id="mpChangeDup">Change its points</button>' +
        '<button type="button" class="btn" id="mpAnother">Make another sheet</button>';
      $("mpOpenDup").onclick = function () { closeOverlay(); editEvent(dup); };
      $("mpChangeDup").onclick = function () { openMonumentSketch(dup); };
      $("mpAnother").onclick = function () { step2(); };
    }
    function step2() {
      var c = pts.filter(function (p) { return p.pt === mon; })[0];
      if (!c) { step1(); return; }
      var others = pts.filter(function (p) { return p !== c; });
      openOverlay("Monument Ties", "Step 2 of 3: ties to " + mon);
      $("ovBody").innerHTML = '<p class="hint">Monument <b>' + esc(mon) + '</b> ' + esc(c.desc || c.code || "") + '. Tick 3 or more tie points (the shots you tied the monument from).</p>' +
        pointPickerHtml(others, { mode: "multi", checked: ties }) +
        '<label class="chk"><input type="checkbox" id="mpPhoto"' + (withPhoto ? " checked" : "") + '> Add the monument photo if one is logged</label>' +
        '<p class="hint" id="mpStatus"></p>';
      $("ovFoot").innerHTML = '<button type="button" class="btn" id="mpBack">Back</button><button type="button" class="btn btn-primary" id="mpNext3" disabled>Next: streets &amp; table</button>';
      bindPickerSearch();
      function count() {
        var n = pickerChecked(others).length;
        $("mpNext3").disabled = n < 3;
        $("mpStatus").textContent = n + " tie point" + (n === 1 ? "" : "s") + " ticked" + (n < 3 ? " (3 or more needed)" : "");
      }
      $("ppList").addEventListener("change", count);
      count();
      $("mpBack").onclick = function () { ties = {}; pickerChecked(others).forEach(function (p) { ties[p.pt] = 1; }); step1(); };
      $("mpNext3").onclick = function () {
        var chosen = pickerChecked(others);
        if (chosen.length < 3) return;
        withPhoto = !!$("mpPhoto").checked;
        ties = {}; chosen.forEach(function (p) { ties[p.pt] = 1; });
        step3(c, chosen);
      };
    }
    function classifyStreetWays(ways, toGrid) {
      var ew = "", ns = "";
      (ways || []).forEach(function (w) {
        if (!w || !w.name || !w.pts || w.pts.length < 2) return;
        var a = toGrid(w.pts[0].lat, w.pts[0].lon), b = toGrid(w.pts[w.pts.length - 1].lat, w.pts[w.pts.length - 1].lon);
        var dE = Math.abs(b.e - a.e), dN = Math.abs(b.n - a.n);
        if (dE >= dN) { if (!ew) ew = w.name; }
        else { if (!ns) ns = w.name; }
      });
      return { ew: ew, ns: ns };
    }
    function step3(c, chosen) {
      var sortedPreview = chosen.slice().sort(function (a, b) {
        var azA = ((Math.atan2(a.e - c.e, a.n - c.n) * 180 / Math.PI) % 360 + 360) % 360;
        var azB = ((Math.atan2(b.e - c.e, b.n - c.n) * 180 / Math.PI) % 360 + 360) % 360;
        return azA - azB;
      }).map(function (t, i) {
        return String.fromCharCode(65 + (i % 26)) + " " + t.pt + (t.desc || t.code ? " " + (t.desc || t.code) : "");
      });
      openOverlay("Monument Ties", "Step 3 of 3: streets & table");
      $("ovBody").innerHTML =
        '<p class="hint"><b>Monument ' + esc(c.pt) + '</b> ' + esc(c.desc || c.code || "") + '<br>Ties: ' + esc(sortedPreview.join(", ")) + '</p>' +
        '<div class="grid g2">' +
        fieldHtml("mpTitle", "Sheet title", sheetTitle, { ph: "Monument Ties", span: true }) +
        fieldHtml("mpEw", "East-west street", ewStreetVal, { ph: "Leave blank if none", span: true }) +
        fieldHtml("mpNs", "North-south street", nsStreetVal, { ph: "Leave blank if none", span: true }) +
        '</div>' +
        '<p class="hint" id="mpStreetHint">Looked up from the map when possible. Type over either name to change it. Leave blank to omit.</p>' +
        '<div style="margin-top:10px"><div class="hint" style="font-weight:700;margin-bottom:6px">Data table shows</div>' +
        '<label class="chk"><input type="radio" name="mpMode" value="angles"' + (tableMode !== "bearings" ? " checked" : "") + '> Angles (clockwise at monument from first tie)</label>' +
        '<label class="chk"><input type="radio" name="mpMode" value="bearings"' + (tableMode === "bearings" ? " checked" : "") + '> Bearings (grid bearings from job coordinates)</label></div>';
      $("ovFoot").innerHTML = '<button type="button" class="btn" id="mpBack2">Back</button><button type="button" class="btn btn-primary" id="mpBuild">' + (existing ? "Redraw sheet" : "Build sheet") + '</button>';

      /* Auto-lookup streets via FNStreets when map location & online available; never invent names */
      var lookedUp = { ways: [], geo: null };
      var ewTouched = false, nsTouched = false;
      if ($("mpEw")) $("mpEw").addEventListener("input", function () { ewTouched = true; });
      if ($("mpNs")) $("mpNs").addEventListener("input", function () { nsTouched = true; });
      var streetLookupDone = Promise.resolve();
      if (window.FNStreets) {
        var g = FNStreets.geo({ zone: day.zone, points: day.points, unitsUnknown: day.unitsUnknown });
        if (g.ok) {
          lookedUp.geo = g;
          if ($("mpStreetHint")) $("mpStreetHint").textContent = "Looking up nearby street names…";
          streetLookupDone = FNStreets.lookup({ points: [c].concat(chosen), geo: g, timeoutMs: 8000 }).then(function (r) {
            if (r && r.ways && r.ways.length) {
              lookedUp.ways = r.ways;
              var cls = classifyStreetWays(r.ways, g.toGrid);
              if (!ewTouched && !ewStreetVal && cls.ew && $("mpEw")) $("mpEw").value = cls.ew;
              if (!nsTouched && !nsStreetVal && cls.ns && $("mpNs")) $("mpNs").value = cls.ns;
              if ($("mpStreetHint")) $("mpStreetHint").textContent = "Looked up from the map. Type over either name to change it, or leave blank to omit.";
            } else if ($("mpStreetHint")) {
              $("mpStreetHint").textContent = "No nearby street names found (" + ((r && r.note) || "offline or unmapped") + "). You can type them or leave blank.";
            }
          }).catch(function () {
            if ($("mpStreetHint")) $("mpStreetHint").textContent = "Street lookup unavailable right now. You can type street names or leave blank.";
          });
        } else if ($("mpStreetHint")) {
          $("mpStreetHint").textContent = "This job has no map location (" + (g.note || "local coordinates") + "), so street fields start blank. Type names or leave blank.";
        }
      }

      $("mpBack2").onclick = function () {
        sheetTitle = String(($("mpTitle") && $("mpTitle").value) || "Monument Ties").trim() || "Monument Ties";
        ewStreetVal = String(($("mpEw") && $("mpEw").value) || "").trim();
        nsStreetVal = String(($("mpNs") && $("mpNs").value) || "").trim();
        var selMode = document.querySelector('input[name="mpMode"]:checked');
        tableMode = selMode && selMode.value === "bearings" ? "bearings" : "angles";
        step2();
      };
      $("mpBuild").onclick = function () {
        sheetTitle = String(($("mpTitle") && $("mpTitle").value) || "Monument Ties").trim() || "Monument Ties";
        ewStreetVal = String(($("mpEw") && $("mpEw").value) || "").trim();
        nsStreetVal = String(($("mpNs") && $("mpNs").value) || "").trim();
        var selMode = document.querySelector('input[name="mpMode"]:checked');
        tableMode = selMode && selMode.value === "bearings" ? "bearings" : "angles";
        $("mpBuild").disabled = true;
        var monTxt = FNSketchGen.monFromText(c.code, c.desc);
        var hdr = (state && state.header) || {};
        var dayMeta = {
          job: hdr.projectTitle || hdr.jobName || "",
          jobNo: hdr.jobNo || "",
          date: hdr.date || ""
        };
        var pick = {
          kind: "monument",
          monument: c.pt,
          ties: chosen.map(function (t) { return t.pt; }),
          photo: withPhoto,
          ewStreet: ewStreetVal,
          nsStreet: nsStreetVal,
          tableMode: tableMode,
          title: sheetTitle
        };
        Promise.all([
          withPhoto ? monumentPhotoFor(c.pt) : Promise.resolve(null),
          streetLookupDone
        ]).then(function (res) {
          var photo = res[0];
          var sh = FNSketchGen.monumentSheet(
            { pt: c.pt, code: c.code, desc: c.desc || c.code, e: c.e, n: c.n, mon: monTxt, photo: photo },
            chosen.map(function (t) { return { pt: t.pt, code: t.code, desc: t.desc || t.code, e: t.e, n: t.n }; }),
            {
              fmtDist: sketchDistFmt(),
              tableMode: tableMode,
              day: dayMeta,
              ewStreet: ewStreetVal,
              nsStreet: nsStreetVal,
              title: sheetTitle
            }
          );
          /* If real OSM street geometry was returned, draw those streets in centerline linetype with names along them; never invent lines. */
          if (window.FNStreets && lookedUp.geo && lookedUp.ways && lookedUp.ways.length) {
            FNStreets.place(sh, lookedUp.ways, lookedUp.geo, { note: "" });
          }
          sh.pointNo = c.pt;
          if (existing) { replaceGeneratedSheet(existing, sh, pick, sheetTitle + " " + c.pt); return; }
          sh.pick = pick;
          saveGeneratedSketches([sh], sheetTitle, "monument-ties", "");
        }).catch(function () {
          toast("Monument Ties sheet could not be built");
          if ($("mpBuild")) $("mpBuild").disabled = false;
        });
      };
    }
    if (existing && mon) step2(); else step1();
  }
  function changeSketchPoints(ev) {
    var pick = ev && ev.fields && ev.fields.sketchPick;
    if (!pick) return;
    if (pick.kind === "control") openControlSketch(ev);
    else if (pick.kind === "monument") openMonumentSketch(ev);
  }
  /* ---- v63: Topo Sketch: the day's shots with number and code; line-code points joined ---- */
  function lineCodeSet() {
    var set = {};
    currentCodes().forEach(function (c) { if (c && c.type === "line" && c.code) set[String(c.code).trim().toUpperCase()] = 1; });
    return set;
  }
  /* the linework control words, from App roles (one place) */
  function lineCtrl() {
    if (!appRoles) loadRoles();
    var up = function (id) { return roleWords(appRoles[id]).map(function (w) { return w.toUpperCase(); }); };
    return { begin: up("lnBegin"), end: up("lnEnd"), curveBegin: up("lnCurveBegin"), curveEnd: up("lnCurveEnd"), close: up("lnClose") };
  }
  /* ---- v64: linework colours. Grouped by the utility prefix: the code without its trailing number (SDPM1 and SDPM2 share one).
     APWA uniform colours only when the imported codebook's description says the utility; otherwise a fixed fallback palette by prefix. */
  var APWA_COLORS = [
    [/\b(electric|electrical|power)\b/i, "#d32f2f"], [/\b(gas|oil|steam|petroleum)\b/i, "#c9a000"],
    [/\b(communication|communications|telecom|telephone|phone|cable|fiber|fibre|catv)\b/i, "#ef6c00"],
    [/\b(sewer|drain|storm)\b/i, "#2e7d32"], [/\b(reclaimed|irrigation)\b/i, "#7b1fa2"], [/\bwater\b/i, "#1565c0"],
    [/\b(survey|proposed excavation)\b/i, "#c2185b"]
  ];
  var LINE_FALLBACK = ["#00838f", "#5d4037", "#3949ab", "#6d4c41", "#455a64", "#00695c", "#ad1457", "#283593"];
  function codebookDesc(code) {
    var c = currentCodes().filter(function (x) { return x && String(x.code || "").trim().toUpperCase() === code; })[0];
    return c && c.description ? String(c.description).trim() : "";
  }
  function lineColor(base) {
    var d = codebookDesc(base);
    for (var i = 0; d && i < APWA_COLORS.length; i++) if (APWA_COLORS[i][0].test(d)) return APWA_COLORS[i][1];
    var h = 0; for (var k = 0; k < base.length; k++) h = (h * 31 + base.charCodeAt(k)) >>> 0;
    return LINE_FALLBACK[h % LINE_FALLBACK.length];
  }
  function markoutGroups(pts) { var s = {}; pts.forEach(function (p) { s[String(p.code || "").trim().split(/\s+/)[0].toUpperCase().replace(/\d+$/, "")] = 1; }); return Object.keys(s).length; }
  /* colour each string and its points, and add a small legend of the codes present */
  function colorLinework(sh, mk) {
    var base = function (id) { return String(id || "").replace(/\d+$/, ""); };
    var ids = [], seen = {};
    sh.objects.forEach(function (o) { if (o.line || (mk && o.kind === "shot" && o.code)) { var b = base(String(o.line || String(o.code).trim().split(/\s+/)[0]).toUpperCase()); if (b && !seen[b]) { seen[b] = 1; ids.push(b); } } });
    if (!ids.length) return;
    sh.objects.forEach(function (o) {
      if (o.line) { o.color = lineColor(base(o.line)); if (mk) o.width = 1.6; }
      else if (o.kind === "shot" && o.code) { var b = base(String(o.code).trim().split(/\s+/)[0].toUpperCase()); if (seen[b]) o.color = lineColor(b); }
    });
    if (!mk) return;
    var x = Math.round(sh.page.w * 0.6), y = sh.page.h - 62 - 20 * ids.length;
    var pin = { labelPinned: true, labelDx: 0, labelDy: 0 };
    sh.objects.push(Object.assign({ type: "text", x: x, y: y, text: "Legend", fontSize: 14 }, pin));
    ids.sort().forEach(function (b) {
      y += 20;
      var d = codebookDesc(b);
      sh.objects.push({ type: "line", x1: x, y1: y - 5, x2: x + 28, y2: y - 5, width: 2.6, color: lineColor(b), legend: true });
      sh.objects.push(Object.assign({ type: "text", x: x + 34, y: y, text: b + (d ? " \u2014 " + d : ""), fontSize: 13 }, pin));
    });
  }
  /* Topo: all of today's shots. Markout: only points matching the Markout App role. Same linework engine for both. */
  function openTopoSketch(mode) {
    if (!activeDayId) { toast("Open a day first"); return; }
    var mk = mode === "markout";
    var name = mk ? "Markout Sketch" : "Topo Sketch";
    var day = poleSketchDayPoints();
    var pts = day.points.filter(function (p) { return p.e !== "" && p.n !== ""; }).map(function (p) { return Object.assign({}, p, { e: Number(p.e), n: Number(p.n) }); });
    if (!appRoles) loadRoles();
    if (mk) pts = pts.filter(function (p) { return roleMatches("markout", String(p.code || "").trim().split(/\s+/)[0], ""); });
    var C = lineCtrl(), lines = lineCodeSet(), lineList = Object.keys(lines);
    var cw = function (k) { return C[k].join(" / ") || "\u2014"; };
    openOverlay(name, "From today\u2019s points");
    if (!pts.length) {
      $("ovBody").innerHTML = '<p class="hint" id="tsStatus">' + (mk ? "No markout points with coordinates today. Markout points are coded " + esc(appRoles.markout || "\u2014") + " (App roles in Settings)."
        : "No points with coordinates today (" + day.points.length + " checked). Import a JobXML or a points file first.") + ' Nothing was drawn.</p>';
      $("ovFoot").innerHTML = ""; return;
    }
    $("ovBody").innerHTML = '<p class="hint">Plots ' + pts.length + ' point' + (pts.length === 1 ? "" : "s") + ' with number and code. No contours.</p>' +
      '<p class="hint" id="tsLines">Linework: any code joins in shot order when a control word follows it, for example <b>BG1 ' + esc(C.begin[0] || "B") + '</b>. The first word is the string, so BG1, BG2 and ECPM run as separate strings at the same time. ' +
        'Begin ' + esc(cw("begin")) + ' \u00b7 end ' + esc(cw("end")) + ' \u00b7 curve ' + esc(cw("curveBegin")) + ' to ' + esc(cw("curveEnd")) + ' \u00b7 close ' + esc(cw("close")) + '.' +
        (!mk && lineList.length ? " Line codes from your codebook join even without control words: " + esc(lineList.slice(0, 20).join(", ")) + (lineList.length > 20 ? "\u2026" : "") + "." : "") +
        ' <button type="button" class="link-btn" id="tsRoles" style="min-height:0;padding:0">Change in Settings</button></p>' +
      '<label class="chk"><input type="checkbox" id="tsStreets" checked> Add street names (needs internet)</label><p class="hint" id="tsStatus"></p>';
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="tsCreate">Create ' + name + '</button>';
    $("tsRoles").onclick = function () { openSettings(); var rc = $("roleCard"); if (rc && rc.scrollIntoView) rc.scrollIntoView(); };
    $("tsCreate").onclick = function () {
      $("tsCreate").disabled = true;
      var sheets = FNSketchGen.topo(pts, { ctrl: C, title: name, kind: mk ? "markout" : "topo", margin: mk ? { l: 70, r: 70, t: 110, b: 80 + 20 * markoutGroups(pts) } : null,
        isLine: function (c) { return mk || !!lines[c] || !!lines[c.replace(/\d+$/, "")]; } });
      ($("tsStreets").checked ? streetsForSheets(sheets, day, $("tsStatus")) : Promise.resolve({ note: "" })).then(function (res) {
        sheets.forEach(function (sh) { colorLinework(sh, mk); });
        saveGeneratedSketches(sheets, name, mk ? "markout-sketch" : "topo-sketch", res.note);
      });
    };
  }
  function openPoleSketch() {
    if (!activeDayId) { toast("Open a day first"); return; }
    if (!window.FNPoleSketch) { toast("Pole Sketch is not available"); return; }
    loadRoles();
    var day = poleSketchDayPoints();
    var zoneRaw = (state.header && state.header.crsZone) || "";
    var zone = zoneRaw && zoneRaw !== "GEOGRAPHIC" ? ((FNCrs.resolveZoneId && FNCrs.resolveZoneId(zoneRaw)) || zoneRaw) : "";
    openOverlay("Create Pole Sketch", "From today\u2019s points");
    var codesOpen = false;
    function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
    function codesHtml() {
      var cd = FNPoleSketch.getCodes();
      var summary = FNPoleSketch.codesAreDefault()
        ? "Codes: defaults (ECPP / POLE, ECGY, NEW / PROPOSED)"
        : "Codes: pole " + (cd.exPole || "\u2014") + " / " + (cd.newPole || "\u2014") + " \u00b7 anchor " + (cd.exAnchor || "\u2014") + " / " + (cd.newAnchor || "\u2014");
      var h = '<details id="psCodes" class="ps-codes"' + (codesOpen ? " open" : "") + '><summary>' + esc(summary) + '</summary>' +
        '<p class="hint" style="margin:6px 0">These are your App roles, the same ones as in Settings, so there is one place for them. One or more codes or words per box, separated by commas. Whole words only. In the New boxes, NEW / PROPOSED / PROP mark a pole or anchor as new; any other word there is a code that is itself new. <button type="button" class="link-btn" id="psRolesLink" style="min-height:0;padding:0">Edit in Settings</button></p>';
      ROLE_DEFS.filter(function (d) { return d.use === "Pole Sketch"; }).map(function (d) { return [d.id, d.label]; }).forEach(function (f) {
        h += '<label class="fld span-row"><span>' + f[1] + '</span><input type="text" data-pscode="' + f[0] + '" value="' + esc(cd[f[0]]) + '" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>';
      });
      h += '<button type="button" class="link-btn" id="psCodesReset"' + (FNPoleSketch.codesAreDefault() ? " disabled" : "") + '>Reset to defaults</button></details>';
      return h;
    }
    function render() {
      var plan = FNPoleSketch.plan(day.points);
      poleSketchState = { plan: plan, zone: zone, unitsUnknown: day.unitsUnknown, day: day };
      var c = plan.counts, per = FNPoleSketch.POLES_PER_SHEET, cd = FNPoleSketch.getCodes();
      var n = plan.sheets.length;
      var html;
      if (!c.poles) {
        html = '<p class="hint" id="psStatus">No poles found in today\u2019s points (' + day.points.length + ' checked). Poles are points coded ' + esc(cd.exPole || "\u2014") + ', or NEW / PROPOSED with a pole number. Nothing was drawn. Import or log the pole points first, or change the codes below.</p>' + codesHtml();
        $("ovFoot").innerHTML = "";
      } else {
        var bits = [plural(c.poles, "pole") + " (" + c.newPoles + " new, " + (c.poles - c.newPoles) + " existing)",
          plural(c.anchors, "anchor") + " (" + c.newAnchors + " new, " + (c.anchors - c.newAnchors) + " existing)",
          plural(c.other, "other point") + " not drawn"];
        if (c.newOther) bits.push(plural(c.newOther, "NEW / PROPOSED point") + " without a pole number not drawn");
        if (c.noCoord) bits.push(plural(c.noCoord, "pole/anchor point") + " without coordinates skipped");
        if (c.anchorsUnattached) bits.push(plural(c.anchorsUnattached, "anchor") + " too far from its pole, not drawn");
        html = '<p class="hint">Built from the points already in this day, about ' + per + ' poles per sheet. Anchors attach to the pole named by CPN<i>point</i> when the code has one, otherwise to the nearest pole. A new code draws it as new; everything else is existing.</p>' +
          '<label class="fld span-row" style="flex-direction:row;align-items:center;gap:8px"><input id="psStreets" type="checkbox" checked><span style="text-transform:none;letter-spacing:0;font-size:15px">Add street names (needs internet)</span></label>' +
          codesHtml() +
          '<div id="psStatus" class="hint" style="margin-top:12px">' + esc(bits.join(" \u00b7 ")) + '<br>' + plural(n, "sketch sheet") + '.</div>';
        $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="psCreate">Create ' + plural(n, "sketch sheet") + '</button>';
        $("psCreate").onclick = function () { createPoleSketches(!!($("psStreets") && $("psStreets").checked)); };
      }
      $("ovBody").innerHTML = html;
      if ($("psCreate")) $("psCreate").onclick = function () { createPoleSketches(!!($("psStreets") && $("psStreets").checked)); };
      var det = $("psCodes");
      if (det) det.addEventListener("toggle", function () { codesOpen = det.open; });
      $("ovBody").querySelectorAll("[data-pscode]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var next = {};
          $("ovBody").querySelectorAll("[data-pscode]").forEach(function (i2) { next[i2.getAttribute("data-pscode")] = i2.value; });
          saveRoles(next);
          codesOpen = true;
          render();
        });
      });
      var rl = $("psRolesLink");
      if (rl) rl.addEventListener("click", function () { openSettings(); var rc = $("roleCard"); if (rc && rc.scrollIntoView) rc.scrollIntoView(); });
      var rs = $("psCodesReset");
      if (rs) rs.addEventListener("click", function () {
        resetRoles(["exPole", "newPole", "exAnchor", "newAnchor"]);
        codesOpen = true;
        render();
      });
    }
    render();
  }
  /* v63: street names for every generated sketch (Pole, Control, Topo). One shared lookup (js/streets.js); a note is drawn on the
     sheet whenever names cannot be had, so they never just disappear. */
  function sketchZone() {
    var z = (state.header && state.header.crsZone) || "";
    return z && z !== "GEOGRAPHIC" ? ((FNCrs.resolveZoneId && FNCrs.resolveZoneId(z)) || z) : "";
  }
  function streetsForSheets(sheets, day, statusEl) {
    var gg = FNStreets.geo({ zone: sketchZone(), points: day.points.filter(function (p) { return p.n !== "" && p.e !== ""; }), unitsUnknown: day.unitsUnknown });
    if (!gg.geo) {
      sheets.forEach(function (sh) { FNStreets.place(sh, null, { ok: false, note: "Street names skipped: " + gg.note }, { noteY: sh.noteY }); });
      return Promise.resolve({ note: "Street names skipped: " + gg.note });
    }
    var named = 0, failed = 0, chain = Promise.resolve();
    sheets.forEach(function (sh, k) {
      chain = chain.then(function () {
        var spots = FNStreets.spotsFor(gg.geo, sh.feats || [], sh.ring || 0);
        return FNStreets.lookup(spots, function (i, n) {
          if (statusEl) statusEl.textContent = "Looking up street names\u2026 sheet " + (k + 1) + " of " + sheets.length + " (" + i + "/" + n + ")";
        }).then(function (res) {
          if (res.ok && gg.note) res.note = "Street names: " + gg.note;
          if (!res.ok) failed++;
          named += FNStreets.place(sh, gg.geo, res, { noteY: sh.noteY, avoid: sh.avoid, noLines: !!sh.noStreetLines }).length;
        });
      });
    });
    return chain.then(function () {
      return { note: failed ? "Street names unavailable on " + failed + " sheet" + (failed === 1 ? "" : "s") + " (noted on the sketch)" : (named ? "" : "No named streets found nearby") };
    });
  }
  /* Pole sheets: sample each pole, each span midpoint, and a little past both ends (cross streets) */
  function poleSheetForStreets(sh) {
    var feats = [], P = sh.poles;
    P.forEach(function (p, i) {
      feats.push({ e: p.e, n: p.n });
      if (i) feats.push({ e: (p.e + P[i - 1].e) / 2, n: (p.n + P[i - 1].n) / 2 });
    });
    if (P.length > 1) {
      [[P[0], P[1]], [P[P.length - 1], P[P.length - 2]]].forEach(function (pr) {
        var dx = pr[0].e - pr[1].e, dy = pr[0].n - pr[1].n, L = Math.hypot(dx, dy) || 1;
        feats.push({ e: pr[0].e + dx / L * 30, n: pr[0].n + dy / L * 30 });
      });
    } else if (P.length === 1) {
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { feats.push({ e: P[0].e + d[0] * 35, n: P[0].n + d[1] * 35 }); });
    }
    sh.feats = feats;
    sh.avoid = P.map(function (p) { return sh.toPx(p.e, p.n); });
    sh.rect = { x0: 24, y0: 100, x1: sh.page.w - 24, y1: sh.page.h - 36 };
    return sh;
  }
  /* save generated sheets one by one through the sketch editor (so each is a normal, editable sketch) */
  function saveGeneratedSketches(sheets, name, prefix, note) {
    closeOverlay();
    var total = sheets.length, made = 0;
    function next(i) {
      if (i >= total) { toast("Added " + made + " " + name + " sheet" + (made === 1 ? "" : "s") + (note ? ". " + note : "")); return; }
      var sh = sheets[i];
      var ev = { id: uid(), type: "sketch", time: nowTime(), ts: new Date().toISOString(), pointNo: sh.pointNo || "", notes: (sh.title || name) + (total > 1 ? " (" + (i + 1) + " of " + total + ")" : ""),
        filename: prefix + "-" + (i + 1) + "-of-" + total + "_" + sanitize(state.header.jobNo || "job") + "_" + formatStamp(new Date()) + "_" + String(uid()).slice(-4) + ".png",
        fields: { sketchObjects: sh.objects, sketchOrientation: sh.orientation, sketchPageW: sh.page.w, sketchPageH: sh.page.h, generated: prefix, sketchNts: !!sh.ntsAuto } };
      if (sh.pick) ev.fields.sketchPick = sh.pick;
      preloadSketchImages(sh.objects).then(function () {
        setTimeout(function () {
          openSketch(ev, { autoSave: true, onSaved: function () { made++; next(i + 1); }, onFailed: function () { toast(name + " stopped at sheet " + (i + 1) + " of " + total); } });
        }, 120);
      });
    }
    next(0);
  }
  function createPoleSketches(wantStreets) {
    var ps = poleSketchState;
    if (!ps || !ps.plan || !ps.plan.sheets.length) return;
    var plan = ps.plan;
    var st = $("psStatus");
    if (st) st.textContent = wantStreets ? "Looking up street names\u2026" : "Building the sketches\u2026";
    var sheets = plan.sheets.map(poleSheetForStreets);
    (wantStreets ? streetsForSheets(sheets, ps.day, st) : Promise.resolve({ note: "" })).then(function (res) {
      sheets.forEach(function (sh, i) { sh.title = "Pole Sketch " + (i + 1) + " of " + sheets.length; });
      saveGeneratedSketches(sheets, "Pole Sketch", "pole-sketch", res.note);
    });
  }

  var PKG_PREF = "package-toggles-v1:";
  var PKG_ITEMS = [
    { id: "fieldNotes", label: "Field Notes", folder: "01_Field_Notes", hint: "Print-ready HTML (Print → Save as PDF)" },
    { id: "level", label: "Level Notes", folder: "03_Level_Notes", hint: "Print-ready HTML and CSV" },
    { id: "manholes", label: "Manhole Dips", folder: "04_Manhole_Dips", hint: "Sheet layout and sketches" },
    { id: "daily", label: "Daily Field Report", folder: "05_Daily_Report", hint: "Hours, work report, sign-off" },
    { id: "photos", label: "Photos", folder: "06_Photos", hint: "Watermarked field photos" },
    { id: "sketches", label: "Sketches", folder: "07_Sketches", hint: "Field sketches and manhole drawings" },
    { id: "csv", label: "Raw CSVs", folder: "08_Data", hint: "Entries, points, control, level notes" }
  ];
  function pkgHasData(id) {
    if (id === "fieldNotes") return (state.events || []).length > 0 || !!(state.header.jobNo || state.header.projectTitle || state.header.weather || state.header.crew || state.header.remarks);
    if (id === "level") return !!(state.level && levelHasData(state.level));
    if (id === "manholes") return !!(state.manholes && (state.manholes.holes || []).some(function (h) {
      var sk = h.sketch || {};
      return h.pointNo || h.desc1 || (h.pipes || []).some(function (r) { return r.pt || r.dip; }) || (sk.flows || []).length || (sk.strokes || []).length;
    }));
    if (id === "daily") {
      var d = state.dailyReport;
      if (!d) return false;
      var hours = ["onSite","offSite","travel"].some(function (k) {
        return (d.times && d.times[k] || []).some(function (r) { return r.regHours || r.otHours || r.phase || r.task || r.crew; });
      });
      return !!(d.client || d.detailedWork || d.mileage || hours || (d.crewSigner && (d.crewSigner.name || d.crewSigner.sigDataUrl)));
    }
    if (id === "photos") return (state.events || []).some(function (e) { return e.type === "photo" && e.fileId; });
    if (id === "sketches") return (state.events || []).some(function (e) { return e.type === "sketch" && e.fileId; }) || pkgHasData("manholes");
    if (id === "csv") return (state.events || []).length > 0 || pkgHasData("level") || (state.controlList || []).length > 0 || (state.importedPoints || []).length > 0;
    return false;
  }
  function pkgRootName() {
    var job = sanitize(state.header.jobNo || "Job") || "Job";
    var title = sanitize(state.header.projectTitle || state.header.jobName || "Job") || "Job";
    var day = (state.header.date || todayISO()).replace(/-/g, "");
    return job + "_" + title + "_" + day;
  }
  function openPackageWizard() { openFinishDay(); }
  function openPackageWizardLegacy() {
    var key = PKG_PREF + (state.header.jobNo || "_");
    FNIdb.kvGet(key).then(function (saved) {
      var remembered = (saved && saved.items) || {};
      openOverlay("Export package", "Choose what to include");
      var html = '<p class="hint">Only items with data for this day can be included. Empty items are dimmed. The ZIP is a single folder named <span class="mono">' + esc(pkgRootName()) + "</span>.</p>";
      html += '<div class="pkg-list">';
      PKG_ITEMS.forEach(function (it) {
        var has = pkgHasData(it.id);
        var checked = has && (remembered[it.id] !== false);
        html += '<label class="pkg-item' + (has ? "" : " unavailable") + '">' +
          '<input type="checkbox" data-pkg="' + it.id + '"' + (checked ? " checked" : "") + (has ? "" : " disabled") + ">" +
          '<span><span class="lab">' + esc(it.label) + "</span>" +
          '<span class="sub">' + esc(it.folder) + " — " + (has ? esc(it.hint) : "No data for this day") + "</span></span></label>";
      });
      html += "</div>";
      $("ovBody").innerHTML = html;
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="pkgGo">Build ZIP</button>';
      $("pkgGo").onclick = function () {
        var selected = {};
        PKG_ITEMS.forEach(function (it) {
          var box = document.querySelector('[data-pkg="' + it.id + '"]');
          selected[it.id] = !!(box && box.checked && !box.disabled);
        });
        if (!Object.keys(selected).some(function (k) { return selected[k]; })) { toast("Select at least one item that has data"); return; }
        FNIdb.kvSet(key, { items: selected, savedAt: new Date().toISOString() });
        closeOverlay();
        buildV1Package(selected);
      };
    });
  }
  function buildV1Package(selected) {
    if (typeof JSZip === "undefined") { toast("JSZip is not available"); return; }
    var zip = new JSZip();
    var root = pkgRootName() + "/";
    var files = [];
    function addText(path, text, type) {
      zip.file(root + path, text);
      files.push(path);
    }
    function folder(id) {
      var it = PKG_ITEMS.filter(function (x) { return x.id === id; })[0];
      return it ? it.folder + "/" : "";
    }
    if (selected.fieldNotes) {
      var evs = state.events || [];
      addText(folder("fieldNotes") + "field-notes.html", standalone("Field Notes", '<div class="hdr">' + printLogoHtml() + "<div><h1>Field Notes</h1></div></div>" + headerMetaHtml() + (evs.length ? evs.map(function (ev) {
        var det = (ev.type === "photo" || ev.type === "sketch") ? "" : eventDetails(ev);
        return "<div><strong>" + esc(eventLabel(ev)) + "</strong> " + esc(ev.time || "") + (eventPoint(ev) ? " · pt " + esc(eventPoint(ev)) : "") + (det ? "<div>" + esc(det) + "</div>" : "") + (fieldNotesText(ev.notes) ? "<div>" + esc(fieldNotesText(ev.notes)) + "</div>" : "") + "</div>";
      }).join("") : "<p>No entries were logged this day.</p>")), "html");
    }
    if (selected.level) {
      var calc = levelCompute();
      var lbody = "<h1>Level Notes</h1>" + headerMetaHtml() + levelHeadLines().map(function (t) { return "<p><b>" + esc(t) + "</b></p>"; }).join("") + "<table><thead><tr>" + LEVEL_COLS.map(function (c) { return "<th>" + esc(c) + "</th>"; }).join("") + "</tr></thead><tbody>";
      levelTableRows(calc).forEach(function (r) {
        lbody += "<tr>" + r.map(function (v) { return "<td>" + esc(v) + "</td>"; }).join("") + "</tr>";
      });
      lbody += "</tbody></table><p>" + esc(levelSummaryText(calc)) + "</p>";
      addText(folder("level") + "level-notes.html", standalone("Level Notes", lbody), "html");
      addText(folder("level") + "level-notes.csv", levelCsv(), "csv");
    }
    if (selected.daily) {
      var d = ensureDaily();
      addText(folder("daily") + "daily-field-report.html", standalone(dailyLabels().title, "<h1>" + esc(dailyLabels().title) + "</h1>" + headerMetaHtml() + "<p>Job: " + esc(d.projectName) + " · Job No.: " + esc(d.jobNumber) + " · Date work performed: " + esc(d.datePerformed) + "</p><p>" + esc(formatPointRangeLine()) + "</p><h2>Detailed work report</h2><pre style=\"white-space:pre-wrap;font:inherit\">" + esc(d.detailedWork || "") + "</pre>"), "html");
    }
    if (selected.csv) {
      addText(folder("csv") + "entries.csv", entriesCsv(), "csv");
      addText(folder("csv") + "points.csv", pointsCsv(state.importedPoints), "csv");
      addText(folder("csv") + "control.csv", pointsCsv(state.controlList), "csv");
    }
    if (selected.manholes) {
      var sheet = ensureManholes();
      var mhBody = "<h1>Manhole Dips</h1><p>Job " + esc(sheet.jobName || "") + " / " + esc(sheet.jobNo || "") + "</p>";
      sheet.holes.forEach(function (hole, i) {
        mhBody += "<h2>Manhole " + (i + 1) + " · Point # " + esc(hole.pointNo || "") + "</h2>" + sketchSvg(hole, 360, 260);
        mhBody += "<p>" + esc([hole.desc1, hole.desc2].filter(Boolean).join(" / ")) + (hole.rimElev ? " · Rim " + esc(hole.rimElev) : "") + "</p>";
      });
      addText(folder("manholes") + "manhole-dips.html", standalone("Manhole Dips", mhBody, "svg{border:1px solid #111}"), "html");
    }
    var chain = Promise.resolve();
    if (selected.photos) {
      (state.events || []).forEach(function (ev) {
        if (ev.type !== "photo" || !ev.fileId) return;
        chain = chain.then(function () {
          return FNIdb.fileGet(ev.fileId).then(function (rec) {
            if (!rec || !rec.blob) return;
            var name = ev.filename || (eventPoint(ev) || ev.id) + ".jpg";
            zip.file(root + folder("photos") + name, rec.blob);
            files.push(folder("photos") + name);
          });
        });
      });
    }
    if (selected.sketches) {
      (state.events || []).forEach(function (ev) {
        if (ev.type !== "sketch" || !ev.fileId) return;
        chain = chain.then(function () {
          return FNIdb.fileGet(ev.fileId).then(function (rec) {
            if (!rec || !rec.blob) return;
            var name = ev.filename || ("sketch-" + ev.id + ".png");
            zip.file(root + folder("sketches") + name, rec.blob);
            files.push(folder("sketches") + name);
          });
        });
      });
      if (state.manholes && state.manholes.holes) {
        state.manholes.holes.forEach(function (hole, i) {
          var sk = hole.sketch || {};
          var hasVec = (sk.flows || []).length || (sk.strokes || []).length || (sk.rays || []).length;
          if (!hasVec && !hole.pointNo) return;
          chain = chain.then(function () {
            return sketchPngBlob(hole, 3).then(function (blob) {
              if (!blob) return;
              var name = "manhole-" + (pointKey(hole.pointNo) || String(i + 1)) + ".png";
              zip.file(root + folder("sketches") + name, blob);
              files.push(folder("sketches") + name);
              zip.file(root + folder("sketches") + name.replace(/\.png$/, ".svg"), sketchSvg(hole));
              files.push(folder("sketches") + name.replace(/\.png$/, ".svg"));
            });
          });
        });
      }
    }
    chain.then(function () {
      var lines = [
        "Field Notes package",
        "Job No.: " + (state.header.jobNo || ""),
        "Job: " + (state.header.projectTitle || state.header.jobName || ""),
        "Type of survey: " + (surveyTypeText(state.header) || surveyTypeFromJobAndHeader(state) || ""),
        "Date: " + (state.header.date || ""),
        formatPointRangeLine(),
        "CRS: " + FNCrs.formatLine(crsObj()),
        "Created: " + new Date().toISOString(),
        "",
        "Included files:"
      ].concat(files.map(function (f) { return "  " + f; }));
      addText("manifest.txt", lines.join("\n"), "txt");
      return zip.generateAsync({ type: "blob" });
    }).then(function (blob) {
      return FNPlatform.saveBlob(blob, pkgRootName() + ".zip");
    }).then(function () { toast("Package downloaded"); })
      .catch(function () { toast("Could not build the package"); });
  }
  function downloadPackage() { openPackageWizard(); }

  function newDay() {
    var job = findJob(activeJobId);
    if (!job) { showView("menu"); return; }
    startNewDay(job);
  }

  function bindFiles() {
    $("cameraInput").addEventListener("change", function () { if (this.files[0]) handlePhotoFile(this.files[0]); this.value = ""; });
    $("libraryInput").addEventListener("change", function () { if (this.files[0]) handlePhotoFile(this.files[0]); this.value = ""; });
    $("controlInput").addEventListener("change", function () { if (this.files[0]) importTextFile("control", this.files[0]); this.value = ""; });
    $("pointsInput").addEventListener("change", function () { if (this.files[0]) importTextFile("points", this.files[0]); this.value = ""; });
    $("refInput").addEventListener("change", function () { if (this.files[0]) importReference(this.files[0]); this.value = ""; });
    $("jxlInput").addEventListener("change", function () { if (this.files[0]) importJxlFile(this.files[0]); this.value = ""; });
    $("codeListInput").addEventListener("change", function () { if (this.files[0]) importCodeFile(this.files[0]); this.value = ""; });
    $("profileInput").addEventListener("change", function () { if (this.files[0]) importProfileFile(this.files[0]); this.value = ""; });
    $("logoInput").addEventListener("change", function () {
      var file = this.files[0]; this.value = "";
      if (!file || !profile) return;
      var reader = new FileReader();
      reader.onload = function () { profile.logoDataUrl = String(reader.result || ""); setProfile(profile).then(openSettings); };
      reader.readAsDataURL(file);
    });
  }
  function stripImportMarker(s) {
    /* v51: entries imported from a controller job print exactly like hand-entered notes. */
    return String(s == null ? "" : s)
      .replace(/\s*[·\-–]?\s*Imported from (JXL|JobXML)(\s*\([^)]*\))?/gi, "")
      .replace(/^Imported from (JXL|JobXML)\s*/i, "")
      .replace(/\s*[\u00b7\-\u2013]?\s*JobXML (stores|antenna\/target\/instrument heights)[^.]*\.?/gi, "")
      .trim();
  }
  function fillControlDatalist() {
    var el = $("ctrlList");
    if (!el) return;
    var seen = {};
    var names = [];
    (state.controlList || []).concat(state.importedPoints || []).forEach(function (p) {
      var name = String(p.name || p.pt || "").trim();
      if (!name || seen[name.toLowerCase()]) return;
      seen[name.toLowerCase()] = true;
      names.push(name);
    });
    el.innerHTML = names.map(function (name) {
      return '<option value="' + esc(name) + '"></option>';
    }).join("");
  }
  function writeCurrentPoint() {
    if ($("currentPoint") && $("currentPoint") !== document.activeElement) {
      $("currentPoint").value = state.currentPoint || "";
    }
  }
  function setCurrentPoint(pt) {
    var v = String(pt || "").trim();
    if (v) state.currentPoint = v;
    writeCurrentPoint();
    scheduleSave();
  }
  function markControlUsed(pointNo, ev) {
    var key = pointKey(pointNo);
    if (!key) return;
    (state.controlList || []).forEach(function (p) {
      if (pointKey(p.name || p.pt) !== key) return;
      p.used = true;
      p.usedIn = p.usedIn || [];
      if (ev && ev.id && p.usedIn.indexOf(ev.id) < 0) p.usedIn.push(ev.id);
      p.lastUsed = ev && (ev.ts || ev.time) || "";
      p.lastUsedType = ev && ev.type || "";
    });
  }
  function controlPickerHint() {
    return (state.controlList || []).length
      ? '<p class="hint">Pick from today\u2019s control list or type a point.</p>'
      : "";
  }

  var COLMAP_KEY = "fn-colmap-v1";
  function headerSignature(headers) {
    return (headers || []).map(function (h) { return String(h || "").trim().toLowerCase(); }).join("|");
  }
  function guessField(header) {
    var h = String(header || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!h) return "";
    if (/^(lat|latitude)$/.test(h) || /(^| )lat(itude)?$/.test(h)) return "lat";
    if (/^(lon|long|lng|longitude)$/.test(h) || /longitu|\blon\b|\blng\b/.test(h)) return "lon";
    if (/northing|^n$|^y$|^north$/.test(h)) return "n";
    if (/easting|^e$|^x$|^east$/.test(h)) return "e";
    if (/^(z|elev|elevation|ortho|ht|hgt|height)$/.test(h) || /elev/.test(h)) return "z";
    if (/^(p|pt|pnt|point|name|station|pid|pointno|point number)$/.test(h) || /point/.test(h)) return "p";
    if (/^(d|desc|description)$/.test(h) || /desc|code|comment|feature/.test(h)) return "d";
    return "";
  }
  function loadColMap(sig) {
    try {
      var all = JSON.parse(localStorage.getItem(COLMAP_KEY) || "{}");
      return all[sig] || null;
    } catch (e) { return null; }
  }
  function saveColMap(sig, map) {
    try {
      var all = JSON.parse(localStorage.getItem(COLMAP_KEY) || "{}");
      all[sig] = map;
      localStorage.setItem(COLMAP_KEY, JSON.stringify(all));
    } catch (e) {}
  }
  function looksLat(v) {
    var n = num(v);
    return n != null && Math.abs(n) > 0 && Math.abs(n) <= 90;
  }
  function looksLon(v) {
    var n = num(v);
    return n != null && Math.abs(n) > 0 && Math.abs(n) <= 360;
  }

  function jobLatLon() {
    var pts = (state.controlList || []).filter(function (p) { return p && p.lat != null && p.lon != null && !isNaN(Number(p.lat)) && !isNaN(Number(p.lon)); });
    if (pts.length) return { lat: Number(pts[0].lat), lon: Number(pts[0].lon) };
    var h = state.header || {};
    if (h.jobLat != null && h.jobLon != null) return { lat: Number(h.jobLat), lon: Number(h.jobLon) };
    return null;
  }
  function mountMaps() {
    if (!window.FNMaps || !$("mapsHome")) return;
    FNMaps.mount($("mapsHome"), {
      toast: toast,
      esc: esc,
      saveBlob: function (blob, name) { return FNPlatform.saveBlob(blob, name); },
      getJobLatLon: jobLatLon,
      preferredState: function () {
        var z = state.header && state.header.crsZone && FNCrs.spcZone && FNCrs.spcZone(state.header.crsZone);
        return z && z.states && z.states[0];
      },
      setJobZone: function (zoneId) {
        var z = FNCrs.spcZone && FNCrs.spcZone(zoneId);
        if (!z) { toast("That zone is not in the SPCS 83 list"); return; }
        if (!activeDayId || !state || !state.header) { toast("Open a day to set the job coordinate system"); return; }
        state.header.crsZone = z.id;
        saveNow();
        fillCrsOptions();
        updateCrsStatus();
        toast("Job coordinate system set to " + z.label);
      }
    });
  }

  function listJobCoordPoints() {
    var out = [], seen = {};
    function add(name, nVal, eVal, source) {
      var nm = pointKey(name);
      if (!nm) return;
      var nn = num(nVal), ee = num(eVal);
      if (nn === null || ee === null) return;
      var key = nm.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({ name: nm, n: nn, e: ee, source: source || "" });
    }
    function fromObj(p, source) {
      if (!p) return;
      add(p.name || p.pt || p.point, p.n, p.e, source);
    }
    (state.controlList || []).forEach(function (p) { fromObj(p, p.calculated ? "calculated" : "control"); });
    (state.importedPoints || []).forEach(function (p) { fromObj(p, p.calculated ? "calculated" : "imported"); });
    (state.events || []).forEach(function (ev) {
      var f = ev.fields || {};
      add(eventPoint(ev), f.n || ev.n, f.e || ev.e, ev.type || "event");
    });
    out.sort(function (a, b) { return a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }); });
    return out;
  }
  /* v51 point selection dialog: the open day, or (from the Main Sheet) a chosen job/day. */
  function pointsFromDayState(st) {
    var out = [], seen = {};
    function add(p, source) {
      if (!p) return;
      var nm = pointKey(p.name || p.pt || p.point);
      if (!nm) return;
      var nn = num(p.n), ee = num(p.e);
      if (nn === null || ee === null) return;
      var key = nm.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({ name: nm, n: nn, e: ee, z: p.z || "", desc: String(p.desc || p.code || "").trim(), source: source || "" });
    }
    (st.controlList || []).forEach(function (p) { add(p, "control"); });
    (st.importedPoints || []).forEach(function (p) { add(p, "imported"); });
    (st.events || []).forEach(function (ev) {
      var f = ev.fields || {};
      add({ name: ev.pointNo || f.pointNo || f.pt || f.point || f.station || f.occupied, n: f.n || ev.n, e: f.e || ev.e, z: f.z || ev.z, desc: f.code || f.desc || f.description || "" }, "logged");
    });
    out.sort(function (a, b) { return a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }); });
    return out;
  }
  function listPointSources() {
    var out = [];
    (jobsList || []).forEach(function (job) {
      (daysByJob[job.id] || []).forEach(function (d) {
        out.push({ jobId: job.id, dayId: d.id, job: jobTitle(job) || "Job", day: d.date || "Day", active: job.id === activeJobId && d.id === activeDayId });
      });
    });
    return { activeDay: !!(activeJobId && activeDayId), sources: out };
  }
  function loadPointsForDay(jobId, dayId) {
    if (jobId === activeJobId && dayId === activeDayId && state) return Promise.resolve(pointsFromDayState(state));
    return loadDayRecord(jobId, dayId).then(function (saved) {
      return saved ? pointsFromDayState(normalizeDay(saved)) : [];
    }).catch(function () { return []; });
  }
  function codebookHasCode(code) {
    var want = String(code || "").trim().toLowerCase();
    if (!want) return false;
    var codes = (profile && profile.codebook && profile.codebook.codes) || [];
    return codes.some(function (c) {
      var v = typeof c === "string" ? c : (c && (c.code || c.id || c.name) || "");
      return String(v).trim().toLowerCase() === want;
    });
  }
  function mountTools() {
    if (!window.FNTools || !$("toolsHome")) return;
    FNTools.mount($("toolsHome"), $("toolsScreen"), {
      toast: toast,
      esc: esc,
      getCrs: crsObj,
      listPoints: function () { return pointsFromDayState(state || {}); },
      listPointSources: listPointSources,
      loadPointsForDay: loadPointsForDay,
      codeAllowed: function (code) { return !codebookHasCode(code); },
      addCalculatedPoint: function (pt) {
        if (!activeJobId || !activeDayId || !state) return { error: "Open a job day first to save a point" };
        if (!pt || !pointKey(pt.name)) return { error: "Enter a point name first" };
        var key = pointKey(pt.name).toLowerCase();
        var taken = listJobCoordPoints().some(function (p) { return pointKey(p.name).toLowerCase() === key; });
        if (taken) return { error: "A point named " + pointKey(pt.name) + " is already on this job. Calculated points are not allowed to overwrite imported, control, or logged points. Use a different name." };
        state.importedPoints = state.importedPoints || [];
        state.importedPoints.push(pt);
        fillControlDatalist();
        updateImportSummary();
        saveNow();
        if (pt.name) setCurrentPoint(pt.name);
        return { ok: true };
      },
      addControl: function (pt) {
        state.controlList = state.controlList || [];
        state.controlList.push(pt);
        fillControlDatalist();
        updateImportSummary();
        saveNow();
        if (pt && pt.name) setCurrentPoint(pt.name);
      },
      saveOpus: saveOpusReport,
      saveBlob: function (blob, name) { return FNPlatform.saveBlob(blob, name); },
      levelCalc: function () { try { return levelCompute(); } catch (e) { return null; } },
      onToolOpen: function () { pushNav(); syncBackButton(); },
      onToolBack: function () { onBackButton(); }
    });
  }
  function saveOpusReport(sol) {
    if (!sol || !sol.ok || !window.FNOpus) return;
    var safe = FNOpus.safeSummary(sol);
    delete safe.contributor;
    state.opusReports = state.opusReports || [];
    var id = (sol.rinex || "") + "|" + (sol.start || "") + "|" + (sol.date || "");
    state.opusReports = state.opusReports.filter(function (r) { return r._id !== id; });
    safe._id = id;
    safe._savedAt = new Date().toISOString();
    state.opusReports.push(safe);
    saveNow();
  }

  function renderControl() {
    var root = $("controlForm");
    if (!root) return;
    fillControlDatalist();
    var list = state.controlList || [];
    var usedN = list.filter(function (p) { return p.used; }).length;
    var html = '<div class="ctrl-toolbar">' +
      '<button type="button" class="btn btn-primary" id="btnImportControl">Import CSV</button>' +
      '<button type="button" class="btn" id="btnAddCtrlPoint">Add point</button>' +
      '<button type="button" class="btn" id="btnNavControl">Navigate</button>' +
      '<button type="button" class="btn" id="btnExportCtrlKmz">Export KMZ</button>' +
      '<button type="button" class="btn" id="btnExportCtrlKml">Export KML</button>' +
      '<button type="button" class="btn" id="btnExportCtrlCsv">Export CSV</button>' +
      "</div>";
    html += '<p class="hint">' + (list.length ? (list.length + " points \u00b7 " + usedN + " used in a setup") : "No control loaded yet. Import a P,N,E,Z,D or P,Lat,Lon CSV. Column order is mapped once and remembered.") + "</p>";
    if (!list.length) {
      html += '<p class="hint">For grid files, set the job coordinate system (CA State Plane zone and units) so Google Earth can plot them. Geographic files already have lat/lon.</p>';
    }
    list.forEach(function (p, i) {
      var used = p.used ? '<span class="badge used">Used' + (p.usedIn && p.usedIn.length ? " \u00d7" + p.usedIn.length : "") + "</span>" : '<span class="badge incomplete">Not used</span>';
      var bits = [];
      if (p.n || p.e) { var su0 = pointSrcUnit(p); bits.push("N " + (p.n ? dispCoord(p.n, su0) : "\u2014") + "  E " + (p.e ? dispCoord(p.e, su0) : "\u2014") + " " + unitTag()); }
      if (p.z) bits.push("Z " + dispCoord(p.z, pointSrcUnit(p)));
      if (p.lat || p.lon) bits.push((p.lat || "") + ", " + (p.lon || ""));
      if (p.desc) bits.push(p.desc);
      html += '<div class="ctrl-item" data-ci="' + i + '"><div class="name">' + esc(p.name || p.pt || "(unnamed)") + "</div>" + used +
        '<div class="meta">' + esc(bits.join(" \u00b7 ")) + '</div></div>';
    });
    root.innerHTML = html;
    $("btnImportControl").onclick = function () { $("controlInput").click(); };
    if ($("btnAddCtrlPoint")) $("btnAddCtrlPoint").onclick = openAddControlPoint;
    if ($("btnNavControl")) $("btnNavControl").onclick = openNavigate;
    $("btnExportCtrlKmz").onclick = function () { exportControlEarth("kmz"); };
    $("btnExportCtrlKml").onclick = function () { exportControlEarth("kml"); };
    $("btnExportCtrlCsv").onclick = function () {
      FNPlatform.saveBlob(new Blob([pointsCsv(state.controlList)], { type: "text/csv" }), "Control.csv");
    };
  }

  function openAddControlPoint() {
    openOverlay("Add point", "Control list");
    $("ovBody").innerHTML = '<p class="hint">Add one point to this day\'s control list, as you know it. Nothing is calculated.</p><div class="grid g2">' +
      fieldHtml("acPt", "Point", "", { ph: "Point number" }) +
      fieldHtml("acDesc", "Description", "") +
      fieldHtml("acN", "Northing", "") +
      fieldHtml("acE", "Easting", "") +
      fieldHtml("acZ", "Elevation", "") +
      fieldHtml("acLat", "Latitude (optional)", "") +
      fieldHtml("acLon", "Longitude (optional)", "") +
      "</div>";
    $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="acSave">Add point</button>';
    $("acSave").onclick = function () {
      var name = String($("acPt").value || "").trim();
      if (!name) { toast("Enter a point number"); return; }
      var p = {
        name: name, desc: String($("acDesc").value || "").trim(),
        n: String($("acN").value || "").trim(), e: String($("acE").value || "").trim(), z: String($("acZ").value || "").trim(),
        lat: String($("acLat").value || "").trim(), lon: String($("acLon").value || "").trim()
      };
      state.controlList = state.controlList || [];
      state.controlList.push(p);
      saveNow();
      fillControlDatalist();
      closeOverlay();
      renderControl();
      toast("Point " + name + " added");
    };
  }
  function exportControlEarth(kind) {
    var list = state.controlList || [];
    if (!list.length) { toast("Import control first"); return; }
    var placed = 0, skipped = 0;
    var marks = list.map(function (p) {
      var ll = pointLonLat(p);
      if (!ll) { skipped++; return ""; }
      placed++;
      var desc = [
        p.desc || "",
        p.n || p.e ? ("N " + (p.n ? dispCoord(p.n, pointSrcUnit(p)) : "") + "  E " + (p.e ? dispCoord(p.e, pointSrcUnit(p)) : "") + " " + unitTag()) : "",
        p.z ? ("Z " + dispCoord(p.z, pointSrcUnit(p)) + " " + unitTag()) : "",
        p.used ? "Used in a setup" : "",
        "CRS: " + FNCrs.formatLine(crsObj()),
        "KML is WGS 84. NAD83 geographic positions are plotted as-is with no silent datum shift."
      ].filter(Boolean).join("<br>");
      return kmlPlacemark(p.name || p.pt, desc, ll, "st-control");
    }).filter(Boolean);
    if (!placed) {
      toast("Set the job state-plane zone and units so north/east can be converted, or import lat/lon.");
      return;
    }
    var crs = FNCrs.formatLine(crsObj());
    var kml = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Job control</name><description><![CDATA[' +
      esc("CRS: " + crs) + "<br/>KML is WGS 84. NAD83 geographic positions are plotted as-is with no silent datum shift." +
      "]]></description>" +
      '<Style id="st-control"><IconStyle><color>ff00a0ff</color><scale>1.1</scale></IconStyle></Style>' +
      "<Folder><name>Control</name>" + marks.join("") + "</Folder></Document></kml>";
    var base = (sanitize(state.header.jobNo || "Job") || "Job") + "_control";
    if (kind === "kml") {
      FNPlatform.saveBlob(new Blob([kml], { type: "application/vnd.google-earth.kml+xml" }), base + ".kml");
      if (skipped) toast("Exported " + placed + " points. " + skipped + " skipped (no lat/lon and no job zone).");
      return;
    }
    try {
      var zip = new JSZip();
      zip.file("doc.kml", kml);
      zip.generateAsync({ type: "blob" }).then(function (blob) {
        FNPlatform.saveBlob(blob, base + ".kmz");
        if (skipped) toast("Exported " + placed + " points. " + skipped + " skipped (no lat/lon and no job zone).");
      });
    } catch (e) { toast("Could not build the KMZ"); }
  }

  function photoLogCsv() {
    var rows = [["filename", "type", "part", "pointNo", "code", "note", "jobNo", "dateTime", "crew", "lat", "lon", "accuracy", "heading", "timestamp"]];
    (state.events || []).forEach(function (ev) {
      if (ev.type !== "photo") return;
      var f = ev.fields || {};
      var typ = f.photoMode || f.type || "photo";
      rows.push([
        ev.filename || "", typ, f.part || "", ev.pointNo || "", f.code || ev.code || f.description || "", ev.notes || "",
        state.header.jobNo || "", ev.ts || ev.time || "",
        [state.header.partyChief, state.header.crew].filter(Boolean).join(" / "),
        ev.lat || "", ev.lon || "", ev.gpsAccuracy || f.accuracy || "", ev.heading || f.heading || ""
        , ev.ts || ""
      ]);
    });
    return toCsv(rows);
  }


  var fieldbookFrom = "field";
  var fieldbookScrollY = 0;
  var fieldbookPages = [];
  var fieldbookIndex = 0;
  var fieldbookObjectUrls = [];
  var fieldbookSettings = null;
  var fieldbookMode = "day";
  var fieldbookMonth = "";
  var fieldbookMonthTitle = "";
  var fieldbookMonthSections = [];
  var fieldbookOpenRef = null;

  function dayIsFinished() {
    var days = daysByJob[activeJobId] || [];
    var i, d = null;
    for (i = 0; i < days.length; i++) if (days[i].id === activeDayId) d = days[i];
    return !!(d && d.packagedAt);
  }
  function formatBookDate(s) {
    var m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return s || "";
    var months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    return parseInt(m[3], 10) + " " + months[parseInt(m[2], 10) - 1] + " " + m[1];
  }
  function fieldBookHeader(st) {
    var h = ((st || state).header) || {};
    return {
      date: formatBookDate(h.date || ""),
      crew: [h.partyChief, h.chainman, h.crew].filter(Boolean).join(" / "),
      project: h.projectTitle || h.jobName || "",
      jobNo: h.jobNo || "",
      surveyType: surveyTypeFromJobAndHeader(st)
    };
  }
  function fieldBookLeft(ev) {
    if (ev && ev.type === "point_range") {
      var tm = ev.time ? String(ev.time) : "";
      return /^\d{2}:\d{2}/.test(tm) ? tm.slice(0, 5) : "";
    }
    if (ev && ev.type === "stakeout") return "";
    var pt = eventPoint(ev);
    if (pt) return pt;
    if (ev && ev.type === "note" && chkMatch(stripImportMarker(ev.notes || (ev.fields && ev.fields.text) || ""))) return "";
    var tm = ev && ev.time ? String(ev.time) : "";
    if (/^\d{2}:\d{2}/.test(tm)) return tm.slice(0, 5);
    return "";
  }
  function isPointLogEntry(ev) {
    return !!(ev && (ev.type === "point_log" || ev.type === "topo"));
  }
  function enteredPointDescription(ev) {
    if (!ev) return "";
    var f = ev.fields || {};
    var parts = [];
    function add(v) {
      if (v == null) return;
      var s = String(v);
      if (!s.trim()) return;
      var key = s.trim();
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].trim() === key) return;
      }
      parts.push(key);
    }
    add(f.description);
    add(ev.description);
    add(f.code);
    add(f.desc);
    add(ev.code);
    add(ev.notes);
    return parts.join("  ");
  }
  function fieldBookRight(ev) {
    if (!ev) return "";
    var parts = [];
    var lab = eventLabel(ev);
    var det = eventDetails(ev);
    if (isPointLogEntry(ev)) {
      var desc = enteredPointDescription(ev);
      if (desc) parts.push(desc);
    } else if (ev.type === "point_range") {
      parts.push(pointRangeSummary(ev));
    } else if (ev.type === "stakeout") {
      var sf = ev.fields || {};
      if (String(sf.codeLine || "").trim()) parts.push(String(sf.codeLine).trim());
      if (String(sf.northing || "").trim()) parts.push("Northing = " + dispCoord(sf.northing, "us-ft"));
      if (String(sf.easting || "").trim()) parts.push("Easting = " + dispCoord(sf.easting, "us-ft"));
      if (String(sf.verticalDistance || "").trim()) parts.push("Vertical distance = " + dispLen(sf.verticalDistance));
    } else if (ev.type === "bs_check" || ev.type === "rover_check") {
      var pt = eventPoint(ev);
      parts.push(pt ? ("CHK/" + pt) : "CHK");
      if (stripImportMarker(ev.notes)) parts.push(stripImportMarker(ev.notes));
      else if (det) parts.push(det);
    } else if (ev.type === "photo") {
      var pnotes = typeof baseUserNotes === "function" ? baseUserNotes(stripImportMarker(ev.notes)) : stripImportMarker(ev.notes);
      if (pnotes) parts.push(pnotes);
    } else if (ev.type === "sketch") {
      if (stripImportMarker(ev.notes)) parts.push(stripImportMarker(ev.notes));
    } else if (stripImportMarker(ev.notes)) {
      parts.push(stripImportMarker(ev.notes));
    } else {
      if (lab) parts.push(lab);
      if (det) parts.push(det);
    }
    if (ev.status && ev.status !== "ok") parts.push(ev.status);
    return parts.filter(Boolean).join("  ");
  }
  /* v51 Field Book layouts in Gabriel's handwritten book style. Only entered / derived-from-entered values. */
  function fbTxt(v) { return String(v == null ? "" : v).trim(); }
  /* v52: check-shot deltas print as known (design) − measured.
     - Observed / record pairs: the app's residual is observed − record = measured − known, so it is flipped here
       at display time (stored values are not changed).
     - Typed Δ fields: entered as known − measured (the forms say so).
     - Controller (JXL) stakeout GridDeltas and backsight polar deltas: stored design − measured, printed as-is. */
  function knownMinusMeasured(obs, rec) {
    var r = residual(obs, rec);
    return r === null ? null : -r;
  }
  var DELTA_NUM_RE = /^\s*([+\-\u2212]?)\s*(\d*\.?\d+)\s*([A-Za-z'"]*)\s*$/;
  function deltaDecimals(numText) {
    var i = numText.indexOf(".");
    return i < 0 ? 0 : numText.length - i - 1;
  }
  function deltaUnitSuffix(u) {
    return u ? " " + u : "";
  }
  /* Signed horizontal delta as known − measured; keeps the decimals and unit suffix as entered. */
  function signedDeltaText(direct, obs, rec, flip) {
    var d = fbTxt(direct);
    if (d) {
      if (!flip) return d;
      var m = d.match(DELTA_NUM_RE);
      if (!m) return d;
      var neg = m[1] === "-" || m[1] === "\u2212";
      var zero = /^0*\.?0*$/.test(m[2]);
      var sign = zero ? (m[1] === "+" ? "+" : "") : (neg ? "+" : "-");
      return sign + m[2] + deltaUnitSuffix(m[3]);
    }
    var r = residual(obs, rec);
    if (r === null) return "";
    return fmtRes(-r);
  }
  /* Vertical delta in C= / F= form: known − measured > 0 → F= (measured is low, fill), < 0 → C= (cut). */
  function verticalCFText(direct, obs, rec, flip) {
    var d = fbTxt(direct);
    if (/^[cf]\s*=/i.test(d)) return d;   /* typed C= / F= prints exactly as typed */
    var neg, mag, unit = "";
    if (d) {
      var m = d.match(DELTA_NUM_RE);
      if (!m) return d;
      neg = m[1] === "-" || m[1] === "\u2212";
      mag = m[2]; unit = m[3];
      if (flip) neg = !neg && !/^0*\.?0*$/.test(mag);
    } else {
      var r = knownMinusMeasured(obs, rec);
      if (r === null) return "";
      neg = r < 0;
      mag = Math.abs(r).toFixed(3);
    }
    if (/^0*\.?0*$/.test(mag)) return mag + deltaUnitSuffix(unit);
    return (neg ? "C=" : "F=") + mag + deltaUnitSuffix(unit);
  }
  function checkDeltaText(direct, obs, rec) {
    return signedDeltaText(direct, obs, rec, false);
  }
  /* v66: a delta / residual in the display unit (a "m" suffix marks a controller metre value) */
  function duDelta(t) { return dispLen(t, { bareSrc: "us-ft" }); }
  function duVert(t) {
    var m = /^([cf]\s*=\s*)(.+)$/i.exec(String(t || ""));
    return m ? m[1] + duDelta(m[2]) : duDelta(t);
  }
  function checkShotDeltas(ch) {
    ch = ch || {};
    return {
      dN: duDelta(signedDeltaText(ch.dN, ch.nObs, ch.nRec, false)),
      dE: duDelta(signedDeltaText(ch.dE, ch.eObs, ch.eRec, false)),
      dV: duVert(verticalCFText(ch.dV != null && fbTxt(ch.dV) ? ch.dV : ch.dZ, ch.elevObs, ch.elevRec, false)),
      dH: duDelta(signedDeltaText(ch.dH, ch.hdObs, ch.hdRec, false))
    };
  }
  function checkShotRows(measuredPt, checkedPt, deltas, extraNotes) {
    var rows = [];
    var desc = fbTxt(checkedPt) ? "CHK / " + fbTxt(checkedPt) : "CHK";
    rows.push({ left: fbTxt(measuredPt), right: desc });
    var hasCols = !!(deltas.dN || deltas.dE || deltas.dV);
    if (hasCols) {
      rows.push({ left: "", right: "", indent: true, cols: [
        { text: deltas.dN ? "\u0394NORTH" : "", small: true },
        { text: deltas.dE ? "\u0394EAST" : "", small: true },
        { text: deltas.dV ? "V. DIST" : "", small: true }
      ] });
      rows.push({ left: "", right: "", indent: true, cols: [
        { text: deltas.dN }, { text: deltas.dE }, { text: deltas.dV }
      ] });
    }
    if (deltas.dH) rows.push({ left: "", right: "\u0394H. DIST = " + deltas.dH });
    String(extraNotes || "").split(/\r?\n/).forEach(function (ln) {
      if (fbTxt(ln)) rows.push({ left: "", right: fbTxt(ln) });
    });
    return rows;
  }
  /* v55: calibration block. Residuals print as typed (known - measured); vertical in C= / F= form like check shots. */
  function calibrationPoints(ev) {
    var pts = (ev && ev.fields && ev.fields.points) || [];
    return pts.filter(function (p) { return p && (fbTxt(p.pt) || fbTxt(p.h) || fbTxt(p.v)); });
  }
  function calibrationBlockRows(ev) {
    var pts = calibrationPoints(ev);
    if (!pts.length) return [];
    var rows = [{ left: "", right: "CALIBRATION" }];
    rows.push({ left: "", right: "", indent: true, cols: [
      { text: "TYPE / CODE", small: true }, { text: "\u0394H. DIST", small: true }, { text: "V. DIST", small: true }
    ] });
    pts.forEach(function (p) {
      var kind = p.kind === "chk" ? "CHK" : "CAL";
      var code = fbTxt(p.code);
      rows.push({ left: fbTxt(p.pt), right: "", indent: true, cols: [
        { text: kind + (code ? " " + code : "") },
        { text: duDelta(signedDeltaText(p.h, "", "", false)) },
        { text: duVert(verticalCFText(p.v, "", "", false)) }
      ] });
    });
    String(stripImportMarker(ev.notes) || "").split(/\r?\n/).forEach(function (ln) {
      if (fbTxt(ln)) rows.push({ left: "", right: fbTxt(ln) });
    });
    return rows;
  }
  function setupBlockRows(icon, lines) {
    /* lines: [{ text, side }] — blank lines already removed by caller */
    var rows = lines.filter(function (l) { return fbTxt(l.text) || fbTxt(l.side); }).map(function (l) {
      return { left: "", right: fbTxt(l.text), side: fbTxt(l.side) };
    });
    if (!rows.length) return [];
    /* v53/v72: TS icon is 1.5 ruled lines tall; gnss and net icons fit on 1 ruled line */
    if (icon === "ts" && rows.length < 2) rows.push({ left: "", right: "", side: "" });
    rows[0].icon = icon;
    return rows;
  }
  function withFt(v) {
    var t = fbTxt(v);
    if (!t) return "";
    var d = dispLen(t);
    return /\b(ft|feet|sft|ift|m|meter|metre|meters|metres|')\b|'$/i.test(d) ? d : d + " " + unitTagLong().toUpperCase();
  }
  function tsSetupBlockRows(ev) {
    var f = (ev && ev.fields) || {};
    var occ = fbTxt(ev.pointNo || f.occupied);
    var res = residualsFrom(ev);
    var dH = duDelta(fbTxt(f.bsDH) || fbTxt((res.distance || {}).residual) || fbTxt((res.horizontal || {}).residual));
    var dV = duDelta(fbTxt(f.bsDV) || fbTxt((res.vertical || {}).residual));
    var lines = [];
    if (occ) lines.push({ text: "INST PT. " + occ });
    if (fbTxt(f.hi)) lines.push({ text: "HI = " + withFt(f.hi) + (fbTxt(f.hiMethod) && isNaN(Number(f.hiMethod)) ? "  " + fbTxt(f.hiMethod) : "") });
    else if (fbTxt(f.hiMethod) && isNaN(Number(f.hiMethod))) lines.push({ text: fbTxt(f.hiMethod) });
    if (fbTxt(f.bsPt)) lines.push({ text: "BS PT = " + fbTxt(f.bsPt), side: dH ? "\u0394H. DIST = " + dH : "" });
    else if (dH) lines.push({ text: "", side: "\u0394H. DIST = " + dH });
    if (fbTxt(f.ht)) lines.push({ text: "HR = " + withFt(f.ht), side: dV ? "\u0394V. DIST = " + dV : "" });
    else if (dV) lines.push({ text: "", side: "\u0394V. DIST = " + dV });
    var rows = setupBlockRows("ts", lines);
    String(stripImportMarker(stripImportMarker(ev.notes) || "")).split(/\r?\n/).forEach(function (ln) {
      if (fbTxt(ln)) rows.push({ left: "", right: fbTxt(ln) });
    });
    return rows;
  }
  function gnssSetupBlockRows(ev) {
    var f = (ev && ev.fields) || {};
    var pt = fbTxt(ev.pointNo || f.occupied || f.station);
    var lines = [];
    if (pt) lines.push({ text: "GNSS BASE PT. " + pt });
    var hStr = fbTxt(f.height);
    var hNum = parseFloat(hStr);
    if (hStr && (isNaN(hNum) || Math.abs(hNum) >= 0.0005)) {
      lines.push({ text: "ANT HT = " + withFt(hStr) + (fbTxt(f.heightMethod) ? "  " + fbTxt(f.heightMethod) : "") });
    }
    var ant = antennaReceiverFrom(f);
    if (ant) lines.push({ text: "ANTENNA / RECEIVER = " + ant });
    if (fbTxt(f.sessionStart) || fbTxt(f.sessionEnd)) lines.push({ text: "SESSION " + fbTxt(f.sessionStart) + (fbTxt(f.sessionEnd) ? " \u2013 " + fbTxt(f.sessionEnd) : "") });
    var rows = lines.length ? setupBlockRows("gnss", lines) : [{ left: "", right: "", side: "", icon: "gnss" }];
    String(stripImportMarker(stripImportMarker(ev.notes) || "")).split(/\r?\n/).forEach(function (ln) {
      if (fbTxt(ln)) rows.push({ left: "", right: fbTxt(ln) });
    });
    return rows;
  }
  function networkSetupBlockRows(ev) {
    var f = (ev && ev.fields) || {};
    var lines = [{ text: "NETWORK RTK" + (fbTxt(f.provider) ? " \u2014 " + fbTxt(f.provider) : "") }];
    NET_FIELDS.forEach(function (d) {
      if (d[0] === "provider") return;
      if (nv(f[d[0]])) lines.push({ text: NET_BOOK[d[0]] + " = " + nv(f[d[0]]) });
    });
    var rows = setupBlockRows("net", lines);
    if (rows.length) rows[0].net = true;
    var c = f.check || {};
    if (nv(c.pt) || nv(c.dN) || nv(c.dE) || nv(c.dZ)) {
      rows = rows.concat(checkShotRows(c.measuredPt || c.ptUsed || "", c.pt, checkShotDeltas({ dN: c.dN, dE: c.dE, dV: c.dZ }), ""));
    }
    String(stripImportMarker(stripImportMarker(ev.notes) || "")).split(/\r?\n/).forEach(function (ln) {
      if (fbTxt(ln)) rows.push({ left: "", right: fbTxt(ln) });
    });
    return rows;
  }
  function pointRangeLeft(ev) {
    var f = (ev && ev.fields) || {};
    var a = fbTxt(f.startPt), b = fbTxt(f.endPt);
    if (a && b) return a + " \u2014 " + b;
    var r = fbTxt(f.range || ev.pointNo);
    var m = r.match(/^(.+?)\s*[-\u2013\u2014]\s*(.+)$/);
    return m ? (m[1].trim() + " \u2014 " + m[2].trim()) : r;
  }
  function pointRangeDesc(ev) {
    var f = (ev && ev.fields) || {};
    return fbTxt(f.label || stripImportMarker(ev.notes) || "TOPO POINTS") || "TOPO POINTS";
  }
  /* v56: Field Book view of imported controller records (stored events are not changed):
     - imported housekeeping notes (converted-from version records, Modified/Deleted stamps, Old values) are not shown
     - an imported GNSS base that is only the network's virtual base (RTCM####, null antenna, 0 height) is folded into the Network RTK block
     - an imported setup block identical to the previous imported setup block is not repeated */
  function tidyImportedBookEvents(evs) {
    var out = [], lastSetupSig = null;
    (evs || []).forEach(function (ev) {
      var imported = ev.importedFrom === "JXL";
      if (isPointLogEntry(ev) && /^RTCM\s*\d*/i.test(nv(eventPoint(ev)))) return;
      if (imported && ev.type === "note" && jxlIsSystemNote(stripImportMarker(ev.notes || (ev.fields && ev.fields.text) || ""))) return;
      if (imported && (ev.type === "network_rtk" || ev.type === "gnss_base")) {
        var isNet = ev.type === "network_rtk";
        if (!isNet && jxlIsVirtualBase(ev)) {
          var prev = out[out.length - 1];
          if (prev && prev.type === "network_rtk" && prev.importedFrom === "JXL") return;
          ev = Object.assign({}, ev, { type: "network_rtk", pointNo: "", fields: Object.assign({}, ev.fields, { occupied: "", station: "" }) });
          isNet = true;
        }
        var f = ev.fields || {};
        var sig = isNet ? "net|" + nv(f.provider).toLowerCase() + "|" + nv(f.epoch).toLowerCase() + "|" + nv(f.coordSys).toLowerCase()
          : ["gnss", nv(ev.pointNo || f.occupied), nv(f.height), nv(f.antennaReceiver || f.antenna), nv(f.receiver)].join("|").toLowerCase();
        if (sig === lastSetupSig) return;
        lastSetupSig = sig;
      } else if (ev.type === "ts_setup" || ev.type === "gnss_base" || ev.type === "network_rtk") {
        lastSetupSig = null;   // a hand-entered setup, or a TS setup, starts a new run
      }
      out.push(ev);
    });
    return out;
  }
  function sketchHasDrawing(objs) {
    return Array.isArray(objs) && objs.some(function (o) {
      if (!o) return false;
      if (o.type === "text") return !!String(o.text || "").trim();
      return true;
    });
  }
  /* v60: the point a check shot checks (the known point), as the Field Book prints it after "CHK /" */
  function checkShotTargetOf(ev) {
    if (!ev) return "";
    var f = ev.fields || {};
    if (ev.type === "bs_check" || ev.type === "rover_check") {
      var bch = ev.check || {};
      return fbTxt(bch.pt || f.bsPt || f.pt || ev.pointNo);
    }
    var chm = isPointLogEntry(ev) ? chkMatch(f.code || ev.code) : null;
    if (chm) return fbTxt(chm.rest) || fbTxt(f.description);
    return "";
  }
  /* v60: the calibration (site / localization points and their check points) and the check shots on a calibration point
     go to the very beginning of the day's notes: each calibration in time order, followed by the check shots on its points
     (in time order). Everything else keeps its time order. A day with no calibration is unchanged. */
  function calibrationFirst(evs) {
    var cals = (evs || []).filter(function (e) { return e && e.type === "calibration" && calibrationPoints(e).length; });
    if (!cals.length) return evs;
    var names = {};
    cals.forEach(function (c) {
      calibrationPoints(c).forEach(function (p) { var k = fbTxt(p.pt).toUpperCase(); if (k) names[k] = c.id; });
    });
    var used = {}, head = [];
    cals.forEach(function (c) {
      head.push(c); used[c.id] = true;
      (evs || []).forEach(function (e) {
        if (!e || used[e.id] || e.type === "calibration") return;
        var tg = checkShotTargetOf(e).toUpperCase();
        if (tg && names[tg] === c.id) { head.push(e); used[e.id] = true; }
      });
    });
    return head.concat((evs || []).filter(function (e) { return !(e && used[e.id]); }));
  }
  /* v61: the Level Notes loop in the crew's own layout: BENCHMARK name / EL= elevation, then BS | H.I. | FS | EL= | DESC.
     Each setup is a BS + H.I. row with its intermediate shots and foresight under it (FS, EL=, DESC); no +BS / -FS / IS / TP prefixes.
     One block per setup; the column header row repeats at the top of a continuation page. */
  var LEVEL_COLX = [0.02, 0.25, 0.47, 0.68];
  function levelBookBlocks(L) {
    if (!L || !levelHasData(L)) return [];
    var sh = levelSheet(L);
    if (!sh.bm && !sh.rows.length) return [];
    var blocks = [], cur = [];
    function cells(a) { return a.map(function (t) { return { text: t || "" }; }); }
    var head = { left: "BS", right: "", isColHead: true, colX: LEVEL_COLX, cols: cells(["H.I.", "FS", "EL=", "DESC"]) };
    if (sh.bm) {
      cur.push({ left: "", right: "BENCHMARK " + (sh.bm.name || "") });
      cur.push({ left: "", right: "EL= " + sh.bm.elev });
    }
    var tools = [fbTxt(L.instrument) ? "LEVEL " + fbTxt(L.instrument) : "", fbTxt(L.rod) ? "ROD " + fbTxt(L.rod) : ""].filter(Boolean).join("   ");
    if (tools) cur.push({ left: "", right: tools });
    cur.push(head);
    var hasBS = false;
    sh.rows.forEach(function (r) {
      if (r.t === "bs") {
        if (hasBS) { blocks.push(cur); cur = []; }
        hasBS = true;
        cur.push({ left: r.bs, right: "", colX: LEVEL_COLX, cols: cells([r.hi, "", "", ""]) });
      } else {
        cur.push({ left: "", right: "", colX: LEVEL_COLX, cols: cells(["", r.fs, r.el, r.desc]) });
      }
      if (r.note) cur.push({ left: "", right: "", colX: LEVEL_COLX, cols: [{ text: "" }, { text: "" }, { text: "" }, { text: r.note, small: true }] });
      if (r.t === "close" && sh.closure) cur.push({ left: "CLOSED ON", right: "", colX: [0.02, 0.38, 0.68], cols: cells([sh.closure.name || "BM", "KNOWN " + sh.closure.known, sh.closure.misc ? "MISC " + sh.closure.misc : ""]) });
    });
    if (cur.length) blocks.push(cur);
    return blocks.map(function (rows) { return { kind: "block", rows: rows, loopHead: head }; });
  }
  /* ---- v66: condensed field notes. Shots between setups and check shots collapse into one line per run.
     Counts and ranges come only from the real shots. Tap a range line to expand it inline. ---- */
  var FB_CONDENSE_KEY = "fn.fbCondense";
  var fbExpandedRuns = {};
  /* v67: a tap on the pencil at the right end of a range line opens the label editor */
  /* v67: small edit button on each condensed range line (screen only; not printed) */
  function decorateRangeRows() {
    if (!$("fbStage") || fieldbookMode !== "day" || !fbCondenseOn()) return;
    var keys = fbRunKeys();
    $("fbStage").querySelectorAll(".fb-row[data-ev]").forEach(function (row) {
      var id = row.getAttribute("data-ev");
      if (!keys[id] || row.querySelector(".fb-rl-edit")) return;
      var b = document.createElement("button");
      b.type = "button"; b.className = "fb-rl-edit"; b.textContent = "\u270e"; b.title = "Edit range label"; b.setAttribute("aria-label", "Edit range label");
      b.addEventListener("click", function (e) { e.stopPropagation(); openRangeLabelEditor(id); });
      b.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
      row.appendChild(b);
    });
  }
  function fbPencilHit(row, e) {
    return false;
  }
  function fbRunKeys() {
    var keys = {};
    (fieldbookPages || []).forEach(function (pg) { (pg.notes || pg.rows || []).forEach(function (r) { if (r && /[▸▾]/.test((r.right || "") + (r.left || "")) && r.evId) keys[r.evId] = 1; }); });
    return keys;
  }
  /* v66: opt-in, saved per day (default off: every point is listed) */
  function fbCondenseOn(st) { return !!((st || state) && (st || state).condenseNotes); }
  function setFbCondense(on) { state.condenseNotes = !!on; scheduleSave(); }
  var FB_LABEL_CHIPS = ["Topo points", "Utility points", "Control points", "Check shots", "Markout points"];
  function openRangeLabelEditor(key) {
    var info = fbRunInfo[key];
    if (!info || fieldbookMode !== "day") return;
    var cur = fbRunLabelFor(state, info.lo);
    openOverlay("Range label", (info.lo === info.hi ? "Pt " + info.lo : "Pts " + info.lo + "-" + info.hi));
    $("ovBody").innerHTML = '<p class="hint">The point range and count stay automatic. Your label replaces the description.</p>' +
      '<div class="rl-chips" id="rlChips">' + FB_LABEL_CHIPS.map(function (c) { return '<button type="button" class="btn rl-chip' + (c === cur ? " btn-primary" : "") + '" data-rl="' + esc(c) + '">' + esc(c) + "</button>"; }).join("") + "</div>" +
      '<label class="fld span-row" style="margin-top:10px"><span>Or type a label</span><input id="rlText" type="text" value="' + esc(cur) + '" placeholder="e.g. utility points" autocomplete="off"></label>';
    $("ovFoot").innerHTML = '<button type="button" class="btn" id="rlReset">Reset to automatic</button><button type="button" class="btn btn-primary" id="rlSave">Save label</button>';
    function refresh() { rebuildFieldBookPages(); paintFieldBook(); }
    $("rlChips").querySelectorAll("[data-rl]").forEach(function (b) {
      b.onclick = function () { $("rlText").value = b.getAttribute("data-rl"); $("rlChips").querySelectorAll("[data-rl]").forEach(function (x) { x.classList.toggle("btn-primary", x === b); }); };
    });
    $("rlSave").onclick = function () {
      var v = String($("rlText").value || "").trim();
      state.rangeLabels = state.rangeLabels || {};
      if (v) state.rangeLabels[String(info.lo)] = { label: v, end: String(info.hi) };
      else delete state.rangeLabels[String(info.lo)];
      scheduleSave(); closeOverlay(); refresh();
    };
    $("rlReset").onclick = function () {
      if (state.rangeLabels) delete state.rangeLabels[String(info.lo)];
      scheduleSave(); closeOverlay(); refresh();
    };
  }
  function fbShotEvent(ev) {
    if (!isPointLogEntry(ev)) return false;
    if (chkMatch((ev.fields && ev.fields.code) || ev.code)) return false;
    return /^\d+$/.test(String(eventPoint(ev) || "").trim());
  }
  /* v67: custom description for a condensed range, saved per day and keyed by the range's first point */
  var fbRunInfo = {};
  function fbRunLabelFor(st, lo) {
    var m = (st || state) && (st || state).rangeLabels;
    var v = m && m[String(lo)];
    return v && String(v.label || "").trim() ? String(v.label).trim() : "";
  }
  function fbRunText(evs, st) {
    var nums = evs.map(function (ev) { return parseInt(String(eventPoint(ev)).trim(), 10); });
    var uniq = {}; nums.forEach(function (n) { uniq[n] = 1; });
    var u = Object.keys(uniq).map(Number).sort(function (a, b) { return a - b; });
    var lo = u[0], hi = u[u.length - 1], n = evs.length;
    var contiguous = (hi - lo + 1) === u.length && u.length === n;
    var counts = {}, order = [];
    evs.forEach(function (ev) {
      var c = String(((ev.fields && ev.fields.code) || ev.code || "")).trim().split(/\s+/)[0].toUpperCase();
      if (!c) return;
      if (!counts[c]) { counts[c] = 0; order.push(c); }
      counts[c]++;
    });
    var top = order.slice().sort(function (a, b) { return counts[b] - counts[a]; });
    var pts = lo === hi ? "Pt " + lo : "Pts " + lo + "-" + hi;
    var custom = fbRunLabelFor(st, lo);
    if (custom) return pts + " \u00b7 " + n + " pt" + (n === 1 ? "" : "s") + " \u00b7 " + custom + (contiguous ? "" : " \u00b7 gaps");
    var word;
    if (top.length === 1 && counts[top[0]] === n) word = n + " " + top[0].toLowerCase() + " point" + (n === 1 ? "" : "s");
    else {
      word = n + " pt" + (n === 1 ? "" : "s");
      var shown = top.slice(0, 2).map(function (c) { return c + " " + counts[c]; }).join(", ");
      if (shown && shown.length <= 16) word += " (" + shown + (top.length > 2 ? " \u2026" : "") + ")";
    }
    return pts + ", " + word + (contiguous ? "" : ", gaps");
  }
  function condenseFieldBookItems(items, evById) {
    if (!condenseFieldBookItems.st || !fbCondenseOn(condenseFieldBookItems.st)) return items;
    var out = [], run = [], runEvs = [];
    fbRunInfo = {};
    function flush() {
      if (run.length >= 2) {
        var key = runEvs[0].id || "";
        var open = !!fbExpandedRuns[key];
        var nums0 = runEvs.map(function (ev) { return parseInt(String(eventPoint(ev)).trim(), 10); });
        fbRunInfo[key] = { lo: Math.min.apply(null, nums0), hi: Math.max.apply(null, nums0) };
        out.push({ kind: "line", left: "", right: (open ? "\u25be " : "\u25b8 ") + fbRunText(runEvs, condenseFieldBookItems.st) + (open ? "  (tap to hide)" : ""), evId: key, condenseKey: key });
        if (open) run.forEach(function (it) { out.push(it); });
      } else run.forEach(function (it) { out.push(it); });
      run = []; runEvs = [];
    }
    items.forEach(function (it) {
      var ev = it.evId && evById[it.evId];
      if (it.kind === "line" && ev && fbShotEvent(ev)) { run.push(it); runEvs.push(ev); return; }
      flush();
      out.push(it);
    });
    flush();
    return out;
  }

  /* ---- v67: rod / prism height lines in the Field Book ----
     Heights come only from the imported JXL (per-shot TargetRecord / AntennaRecord) or from a manual "Add rod height" entry. */
  var ROD_MEASURED_TO = ["bottom of quick release", "bottom of mount", "center of prism", "ARP"];
  function rodMeasuredTo(m) {
    var t = String(m || "").trim();
    if (!t) return "";
    var k = t.toLowerCase().replace(/[^a-z]/g, "");
    if (k === "bottomquickrelease" || k === "bottomofquickrelease") return "bottom of quick release";
    if (k === "bottomantennamount" || k === "bottomofantennamount") return "bottom of mount";
    if (k === "bottomnotch" || k === "bottomofnotch") return "bottom of notch";
    if (k === "trueheight") return "true height";
    if (k === "arp" || k === "antennareferencepoint" || k === "bottomofantenna") return k === "bottomofantenna" ? "bottom of antenna" : "ARP";
    if (k === "phasecenter" || k === "antennaphasecenter") return "phase center";
    if (k === "topofnotch") return "top of notch";
    if (k === "leverofR10".toLowerCase() || k === "leverofr10") return "lever of R10 extension";
    if (k === "corrected") return "";
    return t.charAt(0).toLowerCase() + t.slice(1);
  }
  function rodHeightLineText(kind, h, measuredTo) {
    var mt = rodMeasuredTo(measuredTo);
    return (kind === "prism" ? "Prism height" : "Rod height") + " = " + dispLen(h, { bareSrc: "us-ft", label: true }) + (mt ? " (" + mt + ")" : "");
  }
  function rodShotHeight(ev) {
    var f = (ev && ev.fields) || {};
    if (!f.rodH || ev.importedFrom !== "JXL") return null;
    if (!(ev.type === "point_log" || ev.type === "bs_check" || ev.type === "rover_check" || ev.type === "topo" || ev.type === "stakeout")) return null;
    return { h: f.rodH, m: f.rodMethod || "", kind: f.rodKind || "rod" };
  }
  /* -> { before: {evId: [lines]}, manual: {evId: text} } */
  function rodHeightPlan(evs) {
    var before = {}, manual = {}, kind = "rod", cur = null, pending = null, setupSeen = false;
    function emit(id, text) { (before[id] = before[id] || []).push(text); }
    (evs || []).forEach(function (ev) {
      if (!ev) return;
      if (ev.type === "ts_setup" || ev.type === "gnss_base" || ev.type === "network_rtk") {
        kind = ev.type === "ts_setup" ? "prism" : "rod";
        cur = null; pending = { id: ev.id, kind: kind, after: true }; setupSeen = true;
        return;
      }
      if (ev.type === "rod_height") {
        var f = ev.fields || {};
        var k = f.rodKind || kind;
        manual[ev.id] = rodHeightLineText(k, f.height || "", f.measuredTo || "");
        if (pending) pending = null;
        cur = "manual:" + String(f.height || "") + "|" + String(f.measuredTo || "");
        return;
      }
      var sh = rodShotHeight(ev);
      if (!sh) return;
      var key = sh.h + "|" + sh.m;
      if (pending) {
        /* starting height goes right after the setup block */
        emit(pending.id + "#after", rodHeightLineText(kind === "prism" ? "prism" : sh.kind, sh.h, sh.m));
        pending = null; cur = key;
        return;
      }
      if (cur === null) { cur = key; if (!setupSeen) return; }
      if (key !== cur && !(String(cur).indexOf("manual:") === 0 && String(cur).slice(7).split("|")[0] === String(sh.h))) {
        emit(ev.id, rodHeightLineText(kind === "prism" ? "prism" : sh.kind, sh.h, sh.m));
      }
      cur = key;
    });
    return { before: before, manual: manual };
  }
  function rodHeightItems(items, evs) {
    var plan = rodHeightPlan(evs);
    var out = [], i = 0;
    while (i < items.length) {
      var it = items[i], id = it.evId || "";
      var j = i;
      while (j < items.length && (items[j].evId || "") === id && id) j++;
      if (j === i) j = i + 1;
      var group = items.slice(i, j);
      if (id && plan.manual[id]) {
        group = [{ kind: "line", left: "", right: plan.manual[id], evId: id, rodLine: true }];
      }
      (plan.before[id] || []).forEach(function (t) { out.push({ kind: "line", left: "", right: t, rodLine: true }); });
      group.forEach(function (g) { out.push(g); });
      (plan.before[id + "#after"] || []).forEach(function (t) { out.push({ kind: "line", left: "", right: t, rodLine: true }); });
      i = j;
    }
    return out;
  }
  function fieldBookItems(st) {
    var evs = (((st || state).events) || []).slice().sort(function (a, b) {
      return eventSortKey(a).localeCompare(eventSortKey(b));
    });
    evs = tidyImportedBookEvents(evs);
    evs = calibrationFirst(evs);
    var items = [];
    function addItemsFor(ev) {
      var left = fieldBookLeft(ev);
      var right = fieldBookRight(ev);
      if (ev.type === "calibration") {
        var calr = calibrationBlockRows(ev);
        if (calr.length) items.push({ kind: "block", rows: calr });
        return;
      }
      if (ev.type === "ts_setup") {
        var tsr = tsSetupBlockRows(ev);
        if (tsr.length) items.push({ kind: "block", rows: tsr });
        return;
      }
      if (ev.type === "gnss_base") {
        var gnr = gnssSetupBlockRows(ev);
        if (gnr.length) items.push({ kind: "block", rows: gnr });
        return;
      }
      if (ev.type === "bs_check" || ev.type === "rover_check") {
        var bch = ev.check || {};
        if (!bch.pt) bch = Object.assign({}, bch, { pt: (ev.fields && (ev.fields.bsPt || ev.fields.pt)) || ev.pointNo || "" });
        var measured = fbTxt((ev.fields && (ev.fields.measuredPt || ev.fields.ptUsed)) || bch.measuredPt || (ev.pointNo && String(ev.pointNo) !== String(bch.pt) ? ev.pointNo : ""));
        var cnotes = stripImportMarker(ev.notes || "");
        items.push({ kind: "block", rows: checkShotRows(measured, bch.pt, checkShotDeltas(bch), cnotes) });
        return;
      }
      if (ev.type === "point_range") {
        items.push({ kind: "line", left: pointRangeLeft(ev), right: pointRangeDesc(ev) });
        return;
      }
      if (ev.type === "stakeout") {
        var sf = ev.fields || {};
        var code = String(sf.codeLine || "").trim();
        var stPt = fbTxt(ev.pointNo || sf.ptUsed || sf.measuredPt || sf.pt);
        if (code) items.push({ kind: "line", left: stPt, right: code });
        if (String(sf.northing || "").trim()) items.push({ kind: "line", left: "", right: "Northing = " + dispCoord(sf.northing, "us-ft") });
        if (String(sf.easting || "").trim()) items.push({ kind: "line", left: "", right: "Easting = " + dispCoord(sf.easting, "us-ft") });
        if (String(sf.verticalDistance || "").trim()) items.push({ kind: "line", left: "", right: "Vertical distance = " + dispLen(sf.verticalDistance) });
        return;
      }
      if (ev.type === "sketch") {
        var objs = ev.fields && Array.isArray(ev.fields.sketchObjects) ? ev.fields.sketchObjects : null;
        /* v57: an empty hand sketch (no strokes or objects, or only blank text) is left out of the book */
        var hasMedia = !!(ev.fileId || sketchHasDrawing(objs));
        var notes = String(ev.notes || "").trim();
        if (hasMedia) {
          items.push({
            kind: "sketch",
            left: notes ? left : "",
            right: notes,
            title: "",
            caption: notes,
            fileId: ev.fileId || "",
            sketchObjects: objs,
            media: "sketch",
            orientation: sketchOrientationOf(ev),
            rotation: sketchRotationOf(ev),
            eventId: ev.id || "",
            sketchPageW: ev.fields && ev.fields.sketchPageW,
            sketchPageH: ev.fields && ev.fields.sketchPageH
          });
        } else if (notes) {
          items.push({ kind: "line", left: left, right: notes });
        }
        return;
      }
      if (ev.type === "network_rtk") {
        var ntr = networkSetupBlockRows(ev);
        if (ntr.length) items.push({ kind: "block", rows: ntr });
        return;
      }
      var chkHit = isPointLogEntry(ev) ? chkMatch((ev.fields && ev.fields.code) || ev.code) : null;
      if (chkHit) {
        var chkTarget = fbTxt(chkHit.rest) || fbTxt(ev.fields && ev.fields.description);
        var chkNotes = stripImportMarker(ev.notes || "");
        if (ev.importedFrom) {
          /* imported points: description is code + Description1 as recorded; drop controller method words */
          var d1 = fbTxt(ev.fields && ev.fields.desc);
          chkNotes = d1 && chkTarget.indexOf(d1) < 0 ? d1 : "";
        }
        items.push({ kind: "block", rows: checkShotRows(eventPoint(ev), chkTarget, checkShotDeltas(ev.check || (ev.fields && ev.fields.check) || {}), chkNotes) });
        return;
      }
      if (ev.type === "photo") {
        var photoNotes = typeof baseUserNotes === "function" ? baseUserNotes(ev.notes) : String(ev.notes || "").trim();
        if (photoNotes) items.push({ kind: "line", left: left, right: photoNotes });
        return;
      }
      items.push({ kind: "line", left: left, right: right});
    }
    evs.forEach(function (ev) {
      var n0 = items.length, k;
      addItemsFor(ev);
      /* v55: every Field Book line remembers its entry so a tap in the book can open it for editing */
      for (k = n0; k < items.length; k++) items[k].evId = ev.id || "";
    });
    levelBookBlocks((st || state).level).forEach(function (b) { items.push(b); });
    var byId = {};
    evs.forEach(function (ev) { if (ev && ev.id) byId[ev.id] = ev; });
    condenseFieldBookItems.st = st || state;
    return condenseFieldBookItems(rodHeightItems(items, evs), byId);
  }
  function revokeFieldBookUrls() {
    fieldbookObjectUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} });
    fieldbookObjectUrls = [];
    fieldBookLegacyFlags = [];
  }
  var fieldBookLegacyFlags = [];
  function canvasPngUrl(canvas) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        if (!blob) { resolve(""); return; }
        var url = URL.createObjectURL(blob);
        fieldbookObjectUrls.push(url);
        resolve(url);
      }, "image/png");
    });
  }
  function fieldBookLoadImage(it) {
    var fileId = typeof it === "string" ? it : ((it && it.fileId) || "");
    var objs = (typeof it === "object" && it && it.sketchObjects && it.sketchObjects.length) ? it.sketchObjects : null;
    var isSketch = !!(objs || (it && it.media === "sketch"));
    if (objs) return preloadSketchImages(objs).then(function () { return canvasPngUrl(renderSketchForFieldBook(objs, { orientation: (it && it.orientation) || sketchOrientationOf(it), rotation: it && it.rotation, fields: it })); });
    if (!fileId || !window.FNIdb) return Promise.resolve("");
    return FNIdb.fileGet(fileId).then(function (rec) {
      if (!rec || !rec.blob) return "";
      if (isSketch || (rec.kind === "sketch")) {
        return blobToImage(rec.blob).then(function (img) {
          if (!img) return "";
          var out = cropLegendAndKnockoutWhite(img);
          if (!out.cropped && out.srcH > 620) {
            fieldBookLegacyFlags.push({ fileId: fileId, reason: "legend-band-not-detected", height: out.srcH });
          }
          var rot = it && typeof it === "object" ? (it.rotation != null ? it.rotation : sketchRotationOf(it)) : 0;
          return canvasPngUrl(rotateSketchCanvas(out.canvas, rot));
        });
      }
      var url = URL.createObjectURL(rec.blob);
      fieldbookObjectUrls.push(url);
      return url;
    });
  }
  function rebuildFieldBookPages() {
    if (!window.FNFieldBook) { fieldbookPages = []; return fieldbookPages; }
    fieldbookSettings = FNFieldBook.loadSettings();
    if ($("fbCondenseWrap")) $("fbCondenseWrap").classList.toggle("hidden", fieldbookMode === "month");
    if ($("fbCondense")) $("fbCondense").checked = fbCondenseOn();
    if (fieldbookMode === "month") {
      fieldbookPages = FNFieldBook.paginate({
        settings: fieldbookSettings,
        coverTitle: fieldbookMonthTitle || "",
        coverSub: "MONTHLY FIELD BOOK",
        coverHeader: {},
        sections: fieldbookMonthSections || []
      });
    } else {
      fieldbookPages = FNFieldBook.paginate({
        settings: fieldbookSettings,
        header: fieldBookHeader(),
        items: fieldBookItems(),
        finished: dayIsFinished(),
        jobId: activeJobId || "",
        dayId: activeDayId || ""
      });
    }
    return fieldbookPages;
  }
  function paintFieldBook() {
    setTimeout(decorateRangeRows, 0);
    if (!window.FNFieldBook) return;
    revokeFieldBookUrls();
    var res = FNFieldBook.renderVisible($("fbStage"), fieldbookPages, fieldbookIndex, fieldbookSettings, fieldBookLoadImage);
    if (res && typeof res.index === "number") {
      if (FNFieldBook.isSpread()) fieldbookIndex = res.index;
    }
    if ($("fbStage") && fieldbookMode === "month") {
      $("fbStage").querySelectorAll(".fb-page[data-day]").forEach(function (el) {
        el.classList.add("fb-tappable");
        el.addEventListener("click", function () {
          offerOpenDay(el.getAttribute("data-job"), el.getAttribute("data-day"), el.getAttribute("data-date"));
        });
      });
    }
    var lab = $("fbPageLabel");
    var n = fieldbookPages.length;
    if (lab) {
      if (!n) lab.textContent = "";
      else if (FNFieldBook.isSpread() && fieldbookIndex + 1 < n) lab.textContent = "Pages " + (fieldbookIndex + 1) + "–" + (fieldbookIndex + 2) + " of " + n;
      else lab.textContent = "Page " + (fieldbookIndex + 1) + " of " + n;
    }
    syncFieldBookRotate();
    syncFieldBookNav();
  }
  /* v59: Prev is disabled only on the first page (or first spread), Next only on the last page (or last spread) */
  function syncFieldBookNav() {
    var n = fieldbookPages.length;
    var spread = !!(window.FNFieldBook && FNFieldBook.isSpread());
    var atFirst = fieldbookIndex <= 0;
    var atLast = spread ? (fieldbookIndex + 2 >= n) : (fieldbookIndex >= n - 1);
    if ($("fbPrev")) { $("fbPrev").disabled = !n || atFirst; $("fbPrev").setAttribute("aria-disabled", (!n || atFirst) ? "true" : "false"); }
    if ($("fbNext")) { $("fbNext").disabled = !n || atLast; $("fbNext").setAttribute("aria-disabled", (!n || atLast) ? "true" : "false"); }
  }
  function currentSketchPage() {
    var page = fieldbookPages[fieldbookIndex];
    if (page && page.kind === "grid" && page.mediaKind === "sketch") return page;
    return null;
  }
  function syncFieldBookRotate() {
    var btn = $("fbRotate");
    if (!btn) return;
    var page = currentSketchPage();
    var show = fieldbookMode !== "month" && !!page;
    btn.classList.toggle("hidden", !show);
    btn.hidden = !show;
    if (show) {
      var deg = (page.items && page.items[0] && page.items[0].rotation) || 0;
      btn.textContent = "Rotate " + deg + "°";
    }
  }
  function rotateCurrentFieldBookSketch() {
    var page = currentSketchPage();
    if (!page || fieldbookMode === "month") return;
    var it = (page.items && page.items[0]) || {};
    var evs = state.events || [];
    var ev = null, i;
    for (i = 0; i < evs.length; i++) {
      if (evs[i] && evs[i].type === "sketch" && it.eventId && evs[i].id === it.eventId) { ev = evs[i]; break; }
    }
    if (!ev && it.fileId) {
      for (i = 0; i < evs.length; i++) {
        if (evs[i] && evs[i].type === "sketch" && evs[i].fileId === it.fileId) { ev = evs[i]; break; }
      }
    }
    if (!ev) { toast("Could not update that sketch"); return; }
    ev.fields = ev.fields || {};
    ev.fields.sketchRotation = nextSketchRotation(sketchRotationOf(ev));
    ev.fields.sketchRotationSet = true;
    upsertEvent(ev);
    var stay = fieldbookIndex;
    rebuildFieldBookPages();
    fieldbookIndex = Math.max(0, Math.min(stay, fieldbookPages.length - 1));
    paintFieldBook();
  }
  function fillFbSettings() {
    fieldbookSettings = fieldbookSettings || FNFieldBook.loadSettings();
    function fill(rootId, items, key) {
      var root = $(rootId);
      if (!root) return;
      root.innerHTML = items.map(function (it) {
        var on = fieldbookSettings[key] === it.id ? " btn-primary" : "";
        return '<button type="button" class="btn btn-sm' + on + '" data-fb-' + key + '="' + it.id + '">' + esc(it.label) + "</button>";
      }).join("");
      root.querySelectorAll("[data-fb-" + key + "]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          applyFieldBookStyle(key, btn.getAttribute("data-fb-" + key));
        });
      });
    }
    fill("fbFontOpts", FNFieldBook.FONTS, "font");
    fill("fbPaperOpts", [FNFieldBook.PAPERS.white, FNFieldBook.PAPERS.cream, FNFieldBook.PAPERS.yellow], "paper");
    if ($("fbCoverOn")) $("fbCoverOn").checked = !!fieldbookSettings.cover;
    var sizeSel = $("fbPageSize");
    if (sizeSel) {
      sizeSel.value = fieldbookSettings.pageSize || "fieldbook";
      sizeSel.onchange = function () { applyFieldBookStyle("pageSize", sizeSel.value || "fieldbook"); };
    }
  }
  function applyFieldBookStyle(key, value) {
    fieldbookSettings = fieldbookSettings || FNFieldBook.loadSettings();
    fieldbookSettings[key] = value;
    FNFieldBook.saveSettings(fieldbookSettings);
    var wasLast = fieldbookIndex >= Math.max(0, fieldbookPages.length - 1);
    rebuildFieldBookPages();
    if (wasLast) fieldbookIndex = Math.max(0, fieldbookPages.length - 1);
    else fieldbookIndex = Math.max(0, Math.min(fieldbookIndex, fieldbookPages.length - 1));
    var family = FNFieldBook.fontById(fieldbookSettings.font).family;
    fillFbSettings();
    FNFieldBook.waitFonts(family).then(function () { paintFieldBook(); });
    paintFieldBook();
  }
  function toggleFbSettings() {
    var pop = $("fbSettingsPop");
    if (!pop) return;
    var on = pop.classList.contains("hidden");
    pop.classList.toggle("hidden", !on);
    pop.hidden = !on;
    if (on) fillFbSettings();
  }
  function hideFbPops() {
    ["fbSettingsPop", "fbMonthPop", "fbDayPop", "fbOpenDay"].forEach(function (id) {
      var el = $(id);
      if (el) { el.classList.add("hidden"); el.hidden = true; }
    });
  }
  function syncMonthChrome() {
    var on = fieldbookMode === "month";
    document.querySelectorAll(".fb-month-only").forEach(function (el) {
      el.classList.toggle("hidden", !on);
    });
  }
  function monthKeyOf(date) {
    var s = String(date || "");
    return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : "";
  }
  function formatMonthTitle(ym) {
    var months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    var parts = String(ym || "").split("-");
    var mi = parseInt(parts[1], 10);
    if (!parts[0] || !mi) return ym || "";
    return months[mi - 1] + " " + parts[0];
  }
  function listFieldBookMonths() {
    var map = {};
    jobsList.forEach(function (job) {
      (daysByJob[job.id] || []).forEach(function (d) {
        var ym = monthKeyOf(d.date);
        if (!ym) return;
        if (!map[ym]) map[ym] = { ym: ym, title: formatMonthTitle(ym), days: 0 };
        map[ym].days += 1;
      });
    });
    return Object.keys(map).sort().reverse().map(function (k) { return map[k]; });
  }
  function renderBooksShelf() {
    var root = $("booksShelf");
    if (!root) return;
    var months = listFieldBookMonths();
    if (!months.length) {
      root.innerHTML = '<p class="jobs-empty">No monthly books yet. Log a day, then it will appear here under its month.</p>';
      return;
    }
    root.innerHTML = months.map(function (m) {
      var sub = m.days === 1 ? "1 day" : m.days + " days";
      return '<button type="button" class="fb-shelf-book" data-ym="' + esc(m.ym) + '"><span class="fb-shelf-bind" aria-hidden="true"></span><span class="fb-shelf-body"><span class="fb-shelf-label">' + esc(m.title) + '</span><span class="fb-shelf-sub">' + esc(sub) + "</span></span></button>";
    }).join("");
    root.querySelectorAll("[data-ym]").forEach(function (btn) {
      btn.addEventListener("click", function () { openMonthBook(btn.getAttribute("data-ym")); });
    });
  }
  var photoreportFrom = "field";
  var photoreportIndex = 0;
  var photoreportSheets = [];
  function photoReportHeader() {
    var h = fieldBookHeader();
    return { project: h.project || "", jobNo: h.jobNo || "", date: h.date || "", crew: h.crew || "" };
  }
  function photoReportSheetsFor(st) {
    st = st || state;
    if (!window.FNPhotoReport) return [];
    var photos = FNPhotoReport.listPhotos((st && st.events) || [], {
      pointOf: eventPoint,
      lookingLine: lookingLine,
      formatDate: formatBookDate,
      headerDate: (st && st.header && st.header.date) || ""
    });
    return FNPhotoReport.paginate(photos, photoReportHeader());
  }
  function photoReportLoadImage(fileId) {
    return fieldBookLoadImage(fileId);
  }
  function paintPhotoReport() {
    var stage = $("prStage");
    var lab = $("prPageLabel");
    var hint = $("prHint");
    if (!window.FNPhotoReport || !stage) return;
    if (!photoreportSheets.length) photoreportSheets = photoReportSheetsFor();
    if (photoreportIndex < 0) photoreportIndex = 0;
    if (photoreportIndex >= photoreportSheets.length) photoreportIndex = Math.max(0, photoreportSheets.length - 1);
    var sheet = photoreportSheets[photoreportIndex];
    var n = photoreportSheets.length;
    if (lab) lab.textContent = n ? ("Sheet " + (photoreportIndex + 1) + " of " + n) : "";
    if (hint) {
      var count = ((sheet && photoreportSheets.reduce(function (s, sh) { return s + ((sh.photos && sh.photos.length) || 0); }, 0)) || 0);
      hint.textContent = count ? (count + (count === 1 ? " photo" : " photos") + " on 8.5 × 11 sheets, four per page. Raw files stay in the Photos folder.") : "No photos were logged this day. Raw files stay in the Photos folder when you take them.";
    }
    revokeFieldBookUrls();
    FNPhotoReport.renderSheetToStage(stage, sheet || { sheetNo: 1, sheetCount: 1, photos: [], header: photoReportHeader(), empty: true }, photoReportLoadImage, 2);
  }
  function openPhotoReport(from) {
    hideFbPops();
    photoreportFrom = from || (currentView === "collect" ? "collect" : currentView === "reports" ? "reports" : currentView === "io" ? "io" : "field");
    photoreportSheets = photoReportSheetsFor();
    photoreportIndex = 0;
    showView("photoreport");
    paintPhotoReport();
  }
  function closePhotoReport(opts) {
    revokeFieldBookUrls();
    var dest = "field";
    if (photoreportFrom === "collect") dest = "collect";
    else if (photoreportFrom === "reports") dest = "reports";
    else if (photoreportFrom === "io") dest = "io";
    else if (photoreportFrom === "job") dest = "job";
    showView(dest, opts);
  }
  function photoReportGo(dir) {
    photoreportIndex = Math.max(0, Math.min(photoreportSheets.length - 1, photoreportIndex + dir));
    paintPhotoReport();
  }
  function exportPhotoReportBlob() {
    if (!window.FNPhotoReport) return Promise.resolve(null);
    var sheets = photoReportSheetsFor();
    return FNPhotoReport.exportPdf(sheets, photoReportLoadImage);
  }
  function savePhotoReportPdf() {
    toast("Building Photo Report PDF\u2026");
    exportPhotoReportBlob().then(function (blob) {
      if (!blob) { toast("Could not build the Photo Report PDF"); return; }
      var name = sanitize((state.header && (state.header.jobNo || state.header.projectTitle)) || "PhotoReport") || "PhotoReport";
      return FNPlatform.saveBlob(blob, name + "-PhotoReport.pdf");
    }).then(function () { toast("Photo Report PDF saved"); }).catch(function () { toast("Could not save the Photo Report PDF"); });
  }

  function openFieldBooksShelf() {
    hideFbPops();
    showView("books");
    renderBooksShelf();
  }
  function loadMonthSections(ym) {
    var refs = [];
    jobsList.forEach(function (job) {
      (daysByJob[job.id] || []).forEach(function (d) {
        if (monthKeyOf(d.date) === ym) refs.push({ job: job, day: d });
      });
    });
    refs.sort(function (a, b) {
      var c = String(a.day.date || "").localeCompare(String(b.day.date || ""));
      if (c) return c;
      return jobTitle(a.job).localeCompare(jobTitle(b.job));
    });
    return Promise.all(refs.map(function (r) {
      return loadDayRecord(r.job.id, r.day.id).then(function (saved) {
        var st = normalizeDay(saved);
        return {
          header: fieldBookHeader(st),
          items: fieldBookItems(st),
          finished: !!r.day.packagedAt,
          jobId: r.job.id,
          dayId: r.day.id,
          date: r.day.date || (st.header && st.header.date) || "",
          jobLabel: jobTitle(r.job)
        };
      });
    }));
  }
  function openMonthBook(ym, start) {
    hideFbPops();
    var prev = (activeJobId && activeDayId) ? saveNow() : Promise.resolve();
    fieldbookFrom = "books";
    fieldbookMode = "month";
    fieldbookMonth = ym;
    fieldbookMonthTitle = formatMonthTitle(ym);
    toast("Opening " + fieldbookMonthTitle + "\u2026");
    return prev.then(function () { return loadMonthSections(ym); }).then(function (secs) {
      fieldbookMonthSections = secs || [];
      rebuildFieldBookPages();
      fieldbookIndex = (start === "last") ? Math.max(0, fieldbookPages.length - 1) : 0;
      showView("fieldbook");
      syncMonthChrome();
      fillFbSettings();
      var family = FNFieldBook.fontById((fieldbookSettings || FNFieldBook.loadSettings()).font).family;
      paintFieldBook();
      return FNFieldBook.waitFonts(family).then(function () { paintFieldBook(); });
    }).catch(function () { toast("Could not open that monthly Field Book"); });
  }
  function fillJumpMonth() {
    var pop = $("fbMonthPop");
    if (!pop) return;
    pop.innerHTML = "<h3>Month</h3>" + listFieldBookMonths().map(function (m) {
      var on = m.ym === fieldbookMonth ? " btn-primary" : "";
      return '<button type="button" class="btn btn-sm' + on + '" data-ym="' + esc(m.ym) + '">' + esc(m.title) + "</button>";
    }).join("");
    pop.querySelectorAll("[data-ym]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        hideFbPops();
        openMonthBook(btn.getAttribute("data-ym"));
      });
    });
  }
  function fillJumpDay() {
    var pop = $("fbDayPop");
    if (!pop) return;
    var seen = {}, rows = [], i;
    (fieldbookMonthSections || []).forEach(function (sec) {
      var key = (sec.date || "") + ":" + (sec.dayId || "");
      if (seen[key]) return;
      seen[key] = true;
      rows.push(sec);
    });
    pop.innerHTML = "<h3>Jump to day</h3>" + (rows.map(function (sec) {
      var lab = [sec.header && sec.header.date, sec.jobLabel || (sec.header && sec.header.jobNo)].filter(Boolean).join("  \u00b7  ");
      return '<button type="button" class="btn btn-sm" data-day-jump="' + esc(sec.dayId) + '">' + esc(lab || "Day") + "</button>";
    }).join("") || "<p class='hint'>No days in this book.</p>");
    pop.querySelectorAll("[data-day-jump]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-day-jump");
        var found = -1;
        for (i = 0; i < fieldbookPages.length; i++) {
          if (fieldbookPages[i].dayId === id) { found = i; break; }
        }
        hideFbPops();
        if (found >= 0) { fieldbookIndex = found; paintFieldBook(); }
      });
    });
  }
  function offerOpenDay(jobId, dayId, date) {
    if (fieldbookMode !== "month" || !jobId || !dayId) return;
    fieldbookOpenRef = { jobId: jobId, dayId: dayId, date: date || "" };
    var job = findJob(jobId);
    var lab = [date ? formatBookDate(date) : "", jobTitle(job)].filter(Boolean).join("  \u00b7  ");
    if ($("fbOpenDayLab")) $("fbOpenDayLab").textContent = lab || "Open this day?";
    var bar = $("fbOpenDay");
    if (bar) { bar.classList.remove("hidden"); bar.hidden = false; }
  }
  function confirmOpenDay() {
    var ref = fieldbookOpenRef;
    hideFbPops();
    if (!ref) return;
    openDay(ref.jobId, ref.dayId);
  }

  function openFieldBook(from, start) {
    hideFbPops();
    fieldbookMode = "day";
    fieldbookMonth = "";
    fieldbookMonthTitle = "";
    fieldbookMonthSections = [];
    syncMonthChrome();
    fieldbookFrom = from || "field";
    fieldbookScrollY = window.scrollY || (document.scrollingElement && document.scrollingElement.scrollTop) || 0;
    rebuildFieldBookPages();
    fieldbookIndex = (start === "first") ? 0 : Math.max(0, fieldbookPages.length - 1);
    showView("fieldbook");
    fillFbSettings();
    var family = FNFieldBook.fontById((fieldbookSettings || FNFieldBook.loadSettings()).font).family;
    paintFieldBook();
    FNFieldBook.waitFonts(family).then(function () { paintFieldBook(); });
  }
  function closeFieldBook(opts) {
    revokeFieldBookUrls();
    hideFbPops();
    var dest;
    if (fieldbookFrom === "preview" && previewReturn) {
      var pr = previewReturn;
      previewReturn = null;
      fieldbookMode = "day";
      showView(pr.view || "menu", Object.assign({}, opts || {}, { restore: true }));
      if (pr.parked) { $("overlay").classList.remove("parked"); syncBackButton(); }
      requestAnimationFrame(function () { window.scrollTo(0, fieldbookScrollY || 0); });
      return;
    }
    if (fieldbookFrom === "books" || fieldbookMode === "month") dest = "books";
    else if (fieldbookFrom === "reports") dest = "reports";
    else if (fieldbookFrom === "job") dest = "job";
    else if (fieldbookFrom === "io") dest = "io";
    else if (fieldbookFrom === "collect") dest = "collect";
    else dest = "field";
    fieldbookMode = "day";
    showView(dest, opts);
    requestAnimationFrame(function () { window.scrollTo(0, fieldbookScrollY || 0); });
  }
  function fieldBookGo(dir) {
    var step = (window.FNFieldBook && FNFieldBook.isSpread()) ? 2 : 1;
    fieldbookIndex = Math.max(0, Math.min(fieldbookPages.length - 1, fieldbookIndex + dir * step));
    paintFieldBook();
  }
  function fieldBookLast() {
    fieldbookIndex = Math.max(0, fieldbookPages.length - 1);
    paintFieldBook();
  }
  function saveFieldBookHandPdf() {
    if (!window.FNFieldBook) { toast("Field Book view is not available"); return; }
    rebuildFieldBookPages();
    toast("Building Field Book PDF\u2026");
    FNFieldBook.exportPdf(fieldbookPages, fieldbookSettings, fieldBookLoadImage).then(function (blob) {
      if (!blob) { toast("Could not build the Field Book PDF"); return; }
      var name = fieldbookMode === "month" && fieldbookMonth
        ? ("FieldBook-" + fieldbookMonth + ".pdf")
        : ((finishDayName() || "FieldNotes") + "-FieldBook.pdf");
      return FNPlatform.saveBlob(blob, name);
    }).then(function () { toast("Saved Field Book PDF"); })
      .catch(function () { toast("Could not build the Field Book PDF"); });
  }
  function saveTypedFieldBookPdf() {
    toast("Building typed Field Book PDF\u2026");
    Promise.resolve(pdfFieldBook()).then(function (blob) {
      if (!blob) { toast("Could not build the typed PDF"); return; }
      return FNPlatform.saveBlob(blob, (finishDayName() || "FieldNotes") + "-FieldBook-Typed.pdf");
    }).then(function () { toast("Saved typed Field Book PDF"); })
      .catch(function () { toast("Could not build the typed PDF"); });
  }
  function exportFieldBookHandBlob() {
    if (!window.FNFieldBook) return Promise.resolve(null);
    rebuildFieldBookPages();
    return FNFieldBook.exportPdf(fieldbookPages, fieldbookSettings, fieldBookLoadImage);
  }
  function bindFieldBook() {
    if ($("btnFieldBookTyped")) $("btnFieldBookTyped").addEventListener("click", saveTypedFieldBookPdf);
    if ($("fbSettings")) $("fbSettings").addEventListener("click", toggleFbSettings);
    if ($("fbPrev")) $("fbPrev").addEventListener("click", function () { fieldBookGo(-1); });
    if ($("fbNext")) $("fbNext").addEventListener("click", function () { fieldBookGo(1); });
    if ($("fbLast")) $("fbLast").addEventListener("click", fieldBookLast);
    if ($("fbPdf")) $("fbPdf").addEventListener("click", saveFieldBookHandPdf);
    if ($("fbRotate")) $("fbRotate").addEventListener("click", rotateCurrentFieldBookSketch);
    if ($("btnFieldBooks")) $("btnFieldBooks").addEventListener("click", openFieldBooksShelf);
    if ($("fbJumpMonth")) $("fbJumpMonth").addEventListener("click", function () {
      var pop = $("fbMonthPop");
      if (!pop) return;
      var on = pop.classList.contains("hidden");
      hideFbPops();
      if (on) { fillJumpMonth(); pop.classList.remove("hidden"); pop.hidden = false; }
    });
    if ($("fbJumpDay")) $("fbJumpDay").addEventListener("click", function () {
      var pop = $("fbDayPop");
      if (!pop) return;
      var on = pop.classList.contains("hidden");
      hideFbPops();
      if (on) { fillJumpDay(); pop.classList.remove("hidden"); pop.hidden = false; }
    });
    if ($("fbOpenDayGo")) $("fbOpenDayGo").addEventListener("click", confirmOpenDay);
    if ($("fbOpenDayDismiss")) $("fbOpenDayDismiss").addEventListener("click", hideFbPops);
    if ($("fbCoverOn")) $("fbCoverOn").addEventListener("change", function () {
      applyFieldBookStyle("cover", !!$("fbCoverOn").checked);
    });
    window.addEventListener("resize", function () {
      if (currentView === "fieldbook") paintFieldBook();
    });
  }

  function finishDayName() {
    var job = sanitize(state.header.jobNo || "JOB") || "JOB";
    var day = (state.header.date || todayISO()).replace(/-/g, "");
    var crew = sanitize(state.header.partyChief || state.header.crew || "Crew") || "Crew";
    return job + "_" + day + "_" + crew;
  }
  var FINISH_ITEMS = [
    { id: "fieldBook", label: "Field book", path: "FieldBook.pdf" },
    { id: "photoReport", label: "Photo report", path: "PhotoReport.pdf" },
    { id: "fieldBookTyped", label: "Typed version", path: "FieldBook-Typed.pdf" },
    { id: "daily", label: "Daily field report", path: "DailyFieldReport.pdf" },
    { id: "points", label: "Points CSV", path: "Points.csv" },
    { id: "control", label: "Control CSV", path: "Control.csv" },
    { id: "kmz", label: "Google Earth KMZ", path: "Job.kmz" },
    { id: "photos", label: "Photos + photo log", path: "Photos/" },
    { id: "sketches", label: "Sketches", path: "Sketches/" },
    { id: "level", label: "Level notes", path: "LevelNotes/" },
    { id: "manholes", label: "Manhole dips", path: "ManholeDips/" },
    { id: "opus", label: "OPUS summaries", path: "OPUS/" }
  ];
  function finishHas(id) {
    if (id === "fieldBook") return (state.events || []).length > 0 || !!(state.header.jobNo || state.header.projectTitle || state.header.weather);
    if (id === "photoReport") return (state.events || []).some(function (e) { return window.FNPhotoReport ? FNPhotoReport.isReportPhoto(e) : (e.type === "photo" && e.fileId); });
    if (id === "fieldBookTyped") return finishHas("fieldBook");
    if (id === "daily") return pkgHasData("daily");
    if (id === "points") return (state.importedPoints || []).length > 0 || (state.events || []).some(function (e) { return e.type === "point_log" || eventPoint(e); });
    if (id === "control") return (state.controlList || []).length > 0;
    if (id === "kmz") return (state.controlList || []).some(function (p) { return pointLonLat(p); }) || (state.events || []).some(function (e) { return eventLonLat(e); }) || (state.importedPoints || []).some(function (p) { return pointLonLat(p); });
    if (id === "photos") return (state.events || []).some(function (e) { return e.type === "photo" && e.fileId; });
    if (id === "sketches") return (state.events || []).some(function (e) { return e.type === "sketch" && e.fileId; });
    if (id === "level") return pkgHasData("level");
    if (id === "manholes") return pkgHasData("manholes");
    if (id === "opus") return (state.opusReports || []).length > 0;
    return false;
  }
  function openFinishDay() {
    var key = "finish-toggles-v1:" + (state.header.jobNo || "_");
    FNIdb.kvGet(key).then(function (saved) {
      var remembered = (saved && saved.items) || {};
      openOverlay("Finish Day", finishDayName() + ".zip");
      var html = '<p class="hint">One folder for the office. The Field Book sheets are included first. Items with data are already checked; Typed version stays off unless you turn it on.</p><div class="pkg-list">';
      FINISH_ITEMS.forEach(function (it) {
        var has = finishHas(it.id);
        var checked = has && (it.id === "fieldBookTyped" ? remembered[it.id] === true : remembered[it.id] !== false);
        html += '<label class="pkg-item' + (has ? "" : " unavailable") + '">' +
          '<input type="checkbox" data-fin="' + it.id + '"' + (checked ? " checked" : "") + (has ? "" : " disabled") + ">" +
          '<span><span class="lab">' + esc(it.label) + "</span>" +
          '<span class="sub">' + esc(it.path) + (has ? "" : " \u2014 nothing logged today") + "</span></span></label>";
      });
      html += "</div>";
      $("ovBody").innerHTML = html;
      $("ovFoot").innerHTML = '<button type="button" class="btn btn-primary" id="finGo">Build ' + esc(finishDayName()) + ".zip</button>";
      $("finGo").onclick = function () {
        var selected = {};
        FINISH_ITEMS.forEach(function (it) {
          var box = document.querySelector('[data-fin="' + it.id + '"]');
          selected[it.id] = !!(box && box.checked && !box.disabled);
        });
        if (!Object.keys(selected).some(function (k) { return selected[k]; })) { toast("Select at least one item that has data"); return; }
        FNIdb.kvSet(key, { items: selected, savedAt: new Date().toISOString() });
        closeOverlay();
        buildFinishPackage(selected);
      };
    });
  }

  function blobToU8(blob) {
    return new Promise(function (resolve) {
      var r = new FileReader();
      r.onload = function () { resolve(new Uint8Array(r.result)); };
      r.readAsArrayBuffer(blob);
    });
  }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve) {
      if (!blob) { resolve(""); return; }
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || "")); };
      r.readAsDataURL(blob);
    });
  }
  function canvasToJpegU8Simple(canvas, quality) {
    return new Promise(function (resolve) {
      if (!canvas) { resolve(null); return; }
      canvas.toBlob(function (b) { if (!b) { resolve(null); return; } blobToU8(b).then(resolve); }, "image/jpeg", quality || 0.92);
    });
  }
  function compositeOnWhite(srcCanvas) {
    var c = document.createElement("canvas");
    c.width = srcCanvas.width; c.height = srcCanvas.height;
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(srcCanvas, 0, 0);
    return c;
  }
  function sketchEventToJpegU8(ev) {
    var objs = ev && ev.fields && Array.isArray(ev.fields.sketchObjects) ? ev.fields.sketchObjects : null;
    if (objs && objs.length) {
      return canvasToJpegU8Simple(compositeOnWhite(renderSketchForFieldBook(objs, { orientation: sketchOrientationOf(ev), rotation: sketchRotationOf(ev), fields: ev && ev.fields })));
    }
    if (!ev || !ev.fileId) return Promise.resolve(null);
    return FNIdb.fileGet(ev.fileId).then(function (rec) {
      if (!rec || !rec.blob) return null;
      return blobToImage(rec.blob).then(function (img) {
        if (!img) return null;
        return canvasToJpegU8Simple(compositeOnWhite(cropLegendAndKnockoutWhite(img).canvas));
      });
    });
  }
  function dataUrlToJpegU8(dataUrl) {
    return new Promise(function (resolve) {
      if (!dataUrl) { resolve(null); return; }
      if (/^data:image\/jpeg/i.test(dataUrl)) { resolve(FNPdf.fromDataUrl(dataUrl)); return; }
      var img = new Image();
      img.onload = function () {
        var c = document.createElement("canvas");
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0);
        c.toBlob(function (b) { if (!b) { resolve(null); return; } blobToU8(b).then(resolve); }, "image/jpeg", 0.92);
      };
      img.onerror = function () { resolve(null); };
      img.src = dataUrl;
    });
  }

  function pdfFieldBook() {
    var settings = fieldbookSettings || (window.FNFieldBook && FNFieldBook.loadSettings()) || {};
    var geo = window.FNFieldBook && FNFieldBook.geoFor ? FNFieldBook.geoFor(settings) : { pageW: 342, pageH: 540, typedMargin: 28 };
    var doc = new FNPdf.Doc("Field Book", { pageW: geo.pageW, pageH: geo.pageH, margin: geo.typedMargin || 28 });
    var h = state.header || {};
    doc.heading("Field Book");
    var typ = surveyTypeText(h) || surveyTypeFromJobAndHeader(state);
    doc.para([h.projectTitle || h.jobName || "Field notes", h.jobNo ? "Job " + h.jobNo : "", typ, h.date || "", h.weather || "", formatPointRangeLine(), "CRS: " + FNCrs.formatLine(crsObj())].filter(Boolean).join("  |  "), true);
    doc.gap(6);
    var evs = (state.events || []).slice().sort(function (a, b) { return eventSortKey(a).localeCompare(eventSortKey(b)); });
    evs = tidyImportedBookEvents(evs);
    /* v67: rod / prism height lines */
    var rodPlan = rodHeightPlan(evs);
    var rodBeforeShot = function (ev) { return !!(ev && ev.id && rodPlan.before[ev.id]); };
    /* v66: typed PDF follows the day's Condense setting */
    if (fbCondenseOn()) {
      var packed = [], run = [];
      var flushRun = function () {
        if (run.length >= 2) packed.push({ type: "__run", text: fbRunText(run, state) });
        else packed = packed.concat(run);
        run = [];
      };
      evs.forEach(function (ev) {
        if (fbShotEvent(ev) && !rodBeforeShot(ev)) { run.push(ev); return; }
        flushRun();
        if (fbShotEvent(ev)) { run.push(ev); return; }   /* a height change starts a new range */
        packed.push(ev);
      });
      flushRun();
      evs = packed;
    }
    if (!evs.length) doc.para("No entries were logged this day.");
    var chain = Promise.resolve();
    evs.forEach(function (ev) {
      chain = chain.then(function () {
        var line;
        if (ev.type === "__run") { doc.para(ev.text, true); return; }
        (rodPlan.before[ev.id] || []).forEach(function (t) { doc.para(t, true); });
        if (ev.type === "rod_height") {
          doc.para(rodPlan.manual[ev.id] || eventDetails(ev), true);
          (rodPlan.before[ev.id + "#after"] || []).forEach(function (t) { doc.para(t, true); });
          return;
        }
        if (isPointLogEntry(ev)) {
          doc.para([enteredPointDescription(ev), ev.time || "", eventPoint(ev) ? "Pt " + eventPoint(ev) : "", ev.status || ""].filter(Boolean).join("  "), true);
          (rodPlan.before[ev.id + "#after"] || []).forEach(function (t) { doc.para(t, true); });
          return;
        }
        if (ev.type === "sketch") {
          var skBits = [ev.notes || "", ev.time || "", eventPoint(ev) ? "Pt " + eventPoint(ev) : "", ev.status || ""].filter(Boolean);
          /* Do not print an automatic "Sketch" title; only entered notes (and point/time if present). */
          if (String(ev.notes || "").trim() || eventPoint(ev)) doc.para(skBits.join("  "), true);
        } else {
          line = eventLabel(ev) + "  " + (ev.time || "") + (eventPoint(ev) ? "  Pt " + eventPoint(ev) : "") + (ev.status ? "  " + ev.status : "");
          doc.para(line, true);
          var det = ev.type === "photo" ? "" : eventDetails(ev);
          if (det) doc.para(det);
          if (fieldNotesText(ev.notes)) doc.para(fieldNotesText(ev.notes));
        }
        (rodPlan.before[ev.id + "#after"] || []).forEach(function (t) { doc.para(t, true); });
        if (ev.type !== "sketch") return;
        return sketchEventToJpegU8(ev).then(function (bytes) {
          if (bytes) doc.imageJpeg(bytes, 480);
        });
      });
    });
    return chain.then(function () { return doc.blob(); });
  }
  function pdfDaily() {
    var doc = new FNPdf.Doc("Daily Field Report");
    var d = ensureDaily();
    var L = dailyLabels();
    doc.heading(L.title || "Daily Field Report");
    doc.table([
      ["Job", d.projectName || state.header.projectTitle || "", "Job No.", d.jobNumber || state.header.jobNo || ""],
      ["Date performed", d.datePerformed || state.header.date || "", "Client", d.client || ""],
      ["Work ordered by", d.workOrderedBy || "", "Received by", d.receivedBy || ""]
    ]);
    doc.gap(4);
    doc.para(formatPointRangeLine());
    doc.heading("Detailed work");
    doc.para(d.detailedWork || "No detailed work was entered.");
    return doc.blob();
  }
  function pdfLevel() {
    var doc = new FNPdf.Doc("Level Notes");
    var calc = levelCompute();
    doc.heading("Level Notes");
    doc.para([state.header.jobNo, state.header.date, state.level && state.level.loopName].filter(Boolean).join("  |  "));
    levelHeadLines().forEach(function (t) { doc.para(t, true); });
    var rows = [LEVEL_COLS.slice()];
    levelTableRows(calc).forEach(function (r) { rows.push(r); });
    doc.table(rows);
    doc.para(levelSummaryText(calc));
    return doc.blob();
  }
  function pdfOpus(sol) {
    var doc = new FNPdf.Doc("OPUS summary");
    doc.heading("OPUS summary");
    (FNOpus.summaryFields(sol) || []).forEach(function (f) { doc.para(f.label + ": " + f.value); });
    if (sol.quality) {
      doc.gap(4);
      doc.para("Flags: " + sol.quality.overall, true);
      (sol.quality.rows || []).forEach(function (r) {
        doc.para((r.pass === false ? "FLAG  " : "") + r.label + "  " + r.value + (r.note ? " -- " + r.note : ""));
      });
    }
    if (FNOpus.usftBlockLines) {
      doc.gap(8);
      FNOpus.usftBlockLines(sol).forEach(function (l, i) { doc.para(l, i === 0); });
    }
    return doc.blob();
  }

  function buildFinishPackage(selected) {
    if (typeof JSZip === "undefined") { toast("JSZip is not available"); return; }
    if (typeof FNPdf === "undefined") { toast("PDF writer is not available"); return; }
    var zip = new JSZip();
    var root = finishDayName() + "/";
    var files = [];
    function add(path, data) { zip.file(root + path, data); files.push(path); }
    toast("Building " + finishDayName() + ".zip\u2026");
    var chain = Promise.resolve();
    if (selected.fieldBook) {
      chain = chain.then(function () { return exportFieldBookHandBlob(); }).then(function (blob) { if (blob) add("FieldBook.pdf", blob); });
    }
    if (selected.photoReport) {
      chain = chain.then(function () { return exportPhotoReportBlob(); }).then(function (blob) { if (blob) add("PhotoReport.pdf", blob); });
    }
    if (selected.fieldBookTyped) {
      chain = chain.then(function () { return Promise.resolve(pdfFieldBook()); }).then(function (blob) { if (blob) add("FieldBook-Typed.pdf", blob); });
    }
    if (selected.daily) add("DailyFieldReport.pdf", pdfDaily());
    if (selected.points) {
      var pts = (state.importedPoints || []).slice();
      (state.events || []).forEach(function (ev) {
        if (ev.type === "point_log" || ev.type === "topo") {
          var f = ev.fields || {};
          pts.push({ name: ev.pointNo, n: f.n, e: f.e, z: f.z || f.elev, desc: ev.notes, lat: ev.lat, lon: ev.lon, sourceFile: ev.importedFrom || "log" });
        }
      });
      add("Points.csv", pointsCsv(pts));
    }
    if (selected.control) add("Control.csv", pointsCsv(state.controlList));
    if (selected.level) {
      add("LevelNotes/LevelNotes.pdf", pdfLevel());
      add("LevelNotes/LevelNotes.csv", levelCsv());
    }
    if (selected.opus) {
      (state.opusReports || []).forEach(function (sol, i) {
        var tag = sanitize((sol.rinex || "opus") + "-" + (i + 1)) || ("opus-" + (i + 1));
        add("OPUS/" + tag + ".txt", FNOpus.toText(sol));
        add("OPUS/" + tag + ".csv", FNOpus.toCsv(sol));
        add("OPUS/" + tag + ".pdf", pdfOpus(sol));
      });
    }
    if (selected.kmz) {
      chain = chain.then(function () { return buildJobKmzBlob(); }).then(function (blob) { if (blob) add("Job.kmz", blob); });
    }
    if (selected.photos) {
      add("Photos/PhotoLog.csv", photoLogCsv());
      (state.events || []).forEach(function (ev) {
        if (ev.type !== "photo" || !ev.fileId) return;
        chain = chain.then(function () {
          return FNIdb.fileGet(ev.fileId).then(function (rec) {
            if (!rec || !rec.blob) return;
            add("Photos/" + (ev.filename || (eventPoint(ev) || ev.id) + ".jpg"), rec.blob);
          });
        });
      });
    }
    if (selected.sketches) {
      (state.events || []).forEach(function (ev) {
        if (ev.type !== "sketch" || !ev.fileId) return;
        chain = chain.then(function () {
          return FNIdb.fileGet(ev.fileId).then(function (rec) {
            if (!rec || !rec.blob) return;
            add("Sketches/" + (ev.filename || ev.id + ".png"), rec.blob);
          });
        });
      });
    }
    if (selected.manholes) {
      chain = chain.then(function () { return pdfManholes().then(function (blob) { add("ManholeDips/ManholeDips.pdf", blob); }); });
    }
    chain.then(function () {
      var typLine = surveyTypeText(state.header) || surveyTypeFromJobAndHeader(state);
      var manifest = "Field Notes package\n" + finishDayName() + "\n" +
        (state.header.date || todayISO()) + "\n" +
        (typLine ? "Type of survey: " + typLine + "\n" : "") +
        formatPointRangeLine() + "\n" +
        "CRS: " + FNCrs.formatLine(crsObj()) + "\n\nFiles:\n" + files.join("\n") + "\n";
      add("manifest.txt", manifest);
      return zip.generateAsync({ type: "blob" });
    }).then(function (blob) {
      return FNPlatform.saveBlob(blob, finishDayName() + ".zip");
    }).then(function () { markDayPackaged(); toast("Saved " + finishDayName() + ".zip"); })
      .catch(function () { toast("Could not build the package"); });
  }

  function buildJobKmzBlob() {
    var zip;
    try { zip = new JSZip(); } catch (e) { return Promise.resolve(null); }
    var hrefs = {};
    var chain = Promise.resolve();
    (state.events || []).forEach(function (ev) {
      if (ev.type !== "photo" || !ev.fileId) return;
      chain = chain.then(function () {
        return FNIdb.fileGet(ev.fileId).then(function (rec) {
          if (!rec || !rec.blob) return;
          var name = ev.filename || (eventPoint(ev) || ev.id) + ".jpg";
          hrefs[name] = "files/" + name;
          zip.file("files/" + name, rec.blob);
        });
      });
    });
    return chain.then(function () {
      zip.file("doc.kml", buildKml(hrefs));
      return zip.generateAsync({ type: "blob" });
    });
  }

  function pdfManholes() {
    var doc = new FNPdf.Doc("Manhole Dips");
    var sheet = ensureManholes();
    doc.heading("Manhole Dips");
    doc.para([sheet.jobName, sheet.jobNo, state.header.date].filter(Boolean).join("  |  "));
    (sheet.holes || []).forEach(function (hole, i) {
      doc.para("Manhole " + (i + 1) + "  Point " + (hole.pointNo || ""), true);
      doc.para([hole.desc1, hole.desc2, hole.rimElev ? "Rim " + dispLen(hole.rimElev) + " " + unitTag() : ""].filter(Boolean).join("  |  "));
      var rows = [["Dir", "Size", "Inv", "Dip", "Notes"]];
      (hole.pipes || []).forEach(function (r) { rows.push([r.pt || r.dir || "", r.size || "", dispLen(r.ie || ""), dispLen(r.dip || ""), r.notes || ""]); });
      if (rows.length > 1) doc.table(rows);
    });
    return Promise.resolve(doc.blob());
  }


    function bindUi() {
    if ($("btnBack")) $("btnBack").addEventListener("click", onBackButton);
    document.querySelectorAll("[data-view]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var view = btn.getAttribute("data-view");
        if (view === "tools") toolsFrom = (activeDayId && currentView !== "menu" && currentView !== "job") ? "day" : "menu";
        showView(view);
      });
    });
    if ($("btnSettings")) $("btnSettings").addEventListener("click", openSettings);
    if ($("btnNewJob")) $("btnNewJob").addEventListener("click", openNewJobForm);
    if ($("btnOpenJob")) $("btnOpenJob").addEventListener("click", function () { showView("open"); });
    if ($("btnHomeTools")) $("btnHomeTools").addEventListener("click", openToolsFromMenu);
    if ($("btnHomeMaps")) $("btnHomeMaps").addEventListener("click", function () { toolsFrom = "menu"; mapsFromHome = true; showView("maps"); });
    if ($("btnHomeNav")) $("btnHomeNav").addEventListener("click", openNavigateHome);
    if ($("btnHomeTemplates")) $("btnHomeTemplates").addEventListener("click", function () { showView("templates"); });
    if ($("btnNewTemplate")) $("btnNewTemplate").addEventListener("click", function () { openTemplateEditor(null); });
    if ($("btnSaveDayTemplate")) $("btnSaveDayTemplate").addEventListener("click", openSaveDayTemplate);
    if ($("btnMore")) $("btnMore").addEventListener("click", openMoreMenu);
    if ($("btnNewDay")) $("btnNewDay").addEventListener("click", newDay);
    if ($("btnEditJob")) $("btnEditJob").addEventListener("click", openEditJobForm);
    if ($("btnStartToday")) $("btnStartToday").addEventListener("click", function () { startOrContinueToday(findJob(activeJobId)); });
    if ($("btnJobDays")) $("btnJobDays").addEventListener("click", function () { showView("days"); });
    if ($("btnJobIO")) $("btnJobIO").addEventListener("click", function () { showView("io"); });
    if ($("btnJobTools")) $("btnJobTools").addEventListener("click", openToolsFromJob);
    if ($("ioControl")) $("ioControl").addEventListener("click", function () { ioEnsureThen(function () { toolsFrom = "io"; showView("control"); }); });
    if ($("ioPoints")) $("ioPoints").addEventListener("click", function () { ioEnsureThen(function () { $("pointsInput").click(); }); });
    if ($("ioJxl")) $("ioJxl").addEventListener("click", function () { ioEnsureThen(function () { $("jxlInput").click(); }); });
    if ($("ioRef")) $("ioRef").addEventListener("click", function () { ioEnsureThen(function () { $("refInput").click(); }); });
    if ($("btnPreview")) $("btnPreview").addEventListener("click", openPreview);
    /* v55: the one collection menu */
    if ($("cmBase")) $("cmBase").addEventListener("click", function () { openGnss(); });
    if ($("cmTs")) $("cmTs").addEventListener("click", function () { openTs(); });
    if ($("cmNet")) $("cmNet").addEventListener("click", function () { openNetwork(); });
    if ($("cmCal")) $("cmCal").addEventListener("click", function () { openCalibration(); });
    if ($("cmLog")) $("cmLog").addEventListener("click", function () { openMeasurePoint(); });
    if ($("cmStake")) $("cmStake").addEventListener("click", function () { openStakeout(); });
    if ($("cmPhoto")) $("cmPhoto").addEventListener("click", openPhotoChoices);
    if ($("daySetupLine")) $("daySetupLine").addEventListener("click", openSetupPicker);
    if ($("btnCollectEditJob")) $("btnCollectEditJob").addEventListener("click", openEditJobForm);
    if ($("btnDayLog")) $("btnDayLog").addEventListener("click", function () { if (!activeDayId) { toast("Open a day first"); return; } fieldFrom = "collect"; showView("field"); });
    if ($("btnDayMenu")) $("btnDayMenu").addEventListener("click", openDayMenu);
    if ($("fbStage")) $("fbStage").addEventListener("click", function (e) {
      var hit = e.target && e.target.closest && e.target.closest("[data-ev]");
      if (!hit) return;
      var id = hit.getAttribute("data-ev");
      /* v66: tap a condensed range line to expand / collapse it inline */
      if (fbCondenseOn() && hit.querySelector && /[▸▾]/.test(hit.textContent || "") && Object.prototype.hasOwnProperty.call(fbRunKeys(), id)) {
        if (fieldbookMode === "day" && fbPencilHit(hit, e)) { openRangeLabelEditor(id); return; }
        fbExpandedRuns[id] = !fbExpandedRuns[id];
        rebuildFieldBookPages();
        if (fieldbookIndex >= fieldbookPages.length) fieldbookIndex = Math.max(0, fieldbookPages.length - 1);
        paintFieldBook();
        return;
      }
      if (fieldbookMode === "day") editFromBook(hit.getAttribute("data-ev"));
    });
    if ($("fbStage")) {
      var lpTimer = null, lpStart = null, lpFired = false;
      function lpRangeId(e) {
        var hit = e.target && e.target.closest && e.target.closest("[data-ev]");
        if (!hit || fieldbookMode !== "day" || !fbCondenseOn()) return "";
        var id = hit.getAttribute("data-ev");
        return (/[\u25b8\u25be]/.test(hit.textContent || "") && Object.prototype.hasOwnProperty.call(fbRunKeys(), id)) ? id : "";
      }
      $("fbStage").addEventListener("pointerdown", function (e) {
        lpFired = false;
        var id = lpRangeId(e);
        if (!id) return;
        lpStart = { x: e.clientX, y: e.clientY };
        lpTimer = setTimeout(function () { lpTimer = null; lpFired = true; openRangeLabelEditor(id); }, 600);
      });
      $("fbStage").addEventListener("pointermove", function (e) {
        if (lpTimer && lpStart && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 12) { clearTimeout(lpTimer); lpTimer = null; }
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { $("fbStage").addEventListener(t, function () { if (lpTimer) clearTimeout(lpTimer); lpTimer = null; }); });
      $("fbStage").addEventListener("click", function (e) { if (lpFired) { lpFired = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
      $("fbStage").addEventListener("contextmenu", function (e) { if (lpRangeId(e)) e.preventDefault(); });
    }
    if ($("fbCondense")) {
      $("fbCondense").checked = fbCondenseOn();
      $("fbCondense").addEventListener("change", function () {
        setFbCondense($("fbCondense").checked);
        fbExpandedRuns = {};
        rebuildFieldBookPages();
        fieldbookIndex = Math.min(fieldbookIndex, Math.max(0, fieldbookPages.length - 1));
        paintFieldBook();
      });
    }
    if ($("btnPhotoReport")) $("btnPhotoReport").addEventListener("click", function () { openPhotoReport("field"); });
    if ($("prPrev")) $("prPrev").addEventListener("click", function () { photoReportGo(-1); });
    if ($("prNext")) $("prNext").addEventListener("click", function () { photoReportGo(1); });
    if ($("prPdf")) $("prPdf").addEventListener("click", savePhotoReportPdf);
    if ($("surveyType")) $("surveyType").addEventListener("change", function () { syncSurveyTypeOtherUi("surveyType", "surveyTypeOtherWrap"); });
    if ($("ovClose")) $("ovClose").addEventListener("click", onBackButton);
    if ($("btnEod")) $("btnEod").addEventListener("click", saveFieldBookHandPdf);
    if ($("btnControlReport")) $("btnControlReport").addEventListener("click", printControl);
    if ($("btnDailyPrint")) $("btnDailyPrint").addEventListener("click", printDaily);
    if ($("btnDailyFromLog")) $("btnDailyFromLog").addEventListener("click", fillDailyFromLog);
    if ($("btnMhPrint")) $("btnMhPrint").addEventListener("click", printManholes);
    if ($("btnMhAdd")) $("btnMhAdd").addEventListener("click", function () {
      ensureManholes().holes.push(emptyManhole());
      scheduleSave(); renderManholes();
    });
    if ($("btnEarth")) $("btnEarth").addEventListener("click", exportEarth);
    if ($("btnCsv")) $("btnCsv").addEventListener("click", downloadCsv);
    if ($("btnImportControl")) $("btnImportControl").addEventListener("click", function () { $("controlInput").click(); });
  }
  function installHint() {
    var el = $("installHint");
    if (!el) return;
    if (location.protocol === "file:") {
      el.textContent = "Opened from a file. Logging works here. For install, offline, and automatic weather, serve the app over http (python3 serve.py).";
      return;
    }
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    if (ios) el.textContent = "On iPhone or iPad: Safari → Share → Add to Home Screen. The app must be served over http(s).";
    else el.textContent = "Install as an app from the browser menu when prompted, or use it in the browser. Serve over http(s) so offline works.";
  }
  function loadProfile() {
    loadRoles();
    return FNIdb.kvGet(PROFILE_KEY).then(function (saved) {
      if (saved && validateProfile(saved)) { profile = saved; return profile; }
      var id = (config && config.defaultProfile) || "generic-default";
      return fetchPreset(id).then(function (pr) { return setProfile(pr).then(function () { return pr; }); })
        .catch(function () { profile = genericFallback(); return profile; });
    });
  }
  function init() {
    requestPersistentStorage();
    bindHeader();
    bindUi();
    bindFiles();
    bindFieldBook();
    bindLengthFields();
    renderMoreLog();
    installHint();
    if ($("productName") && config && config.productName) $("productName").textContent = config.productName;
    writeHeader();
    renderTimeline();
    renderJobs();
    bindOverlayDirty();
    try { history.replaceState({ fn: 0 }, ""); } catch (e) {}
    window.addEventListener("popstate", onFnPopState);
    showView("menu");
    if (/[?&]test=1(?:&|$)/.test(location.search)) {
      window.__fnTest = {
        pdfFieldBook: pdfFieldBook,
        openSettings: openSettings,
        suppressed: function () { return state.suppressedSetups || []; },
        setupSigs: function () { return state.events.filter(function (e) { return e.type === "ts_setup"; }).map(function (e) { return setupSig(e) + ' imp=' + e.importedFrom; }); },
        renderSketchPng: function (ev) { var f = ev.fields || {}; return preloadSketchImages(f.sketchObjects).then(function () { var c = renderSketchForFieldBook(f.sketchObjects, { orientation: sketchOrientationOf(f), fields: f }); return c.toDataURL("image/png"); }); },
        openDay: openDay,
        editEventById: function (id) { var ev = (state.events || []).filter(function (e) { return e.id === id; })[0]; if (ev) editEvent(ev); return !!ev; },
        backupNow: function () { forceBackupNext = true; return saveNow(); },
        eventCount: function () { return state && state.events ? state.events.length : -1; },
        levelSet: function (L) { state.level = L; scheduleSave(); },
        levelCalc: function () { return levelCompute(); },
        openFieldBook: openFieldBook,
        closeFieldBook: closeFieldBook,
        openFieldBooksShelf: openFieldBooksShelf,
        openMonthBook: openMonthBook,
        listFieldBookMonths: listFieldBookMonths,
        seedDay: function (opts) {
          opts = opts || {};
          return saveNow().then(function () {
            var job = opts.jobId ? findJob(opts.jobId) : null;
            if (!job && opts.jobNo) {
              job = jobsList.filter(function (j) { return j.jobNo === opts.jobNo; })[0];
            }
            if (!job) job = createJob(opts.jobNo || "SAMPLE-JOB", opts.jobName || "SAMPLE JOB", {
              surveyType: opts.surveyType || "",
              surveyTypeOther: opts.surveyTypeOther || ""
            });
            if (opts.surveyType) {
              job.surveyType = opts.surveyType;
              job.surveyTypeOther = opts.surveyTypeOther || "";
              persistJobs();
            }
            var day = dayByDate(job.id, opts.date);
            if (!day) day = createDayFor(job, opts.date).meta;
            return loadDayRecord(job.id, day.id).then(function (saved) {
              var st = normalizeDay(saved);
              if (opts.header) Object.keys(opts.header).forEach(function (k) { st.header[k] = opts.header[k]; });
              if (opts.date) st.header.date = opts.date;
              if (opts.replaceEvents) {
                st.events = [];
                FNIdb.kvDeleteByPrefix(evPrefix(job.id, day.id));
                Object.keys(journalSig).forEach(function (k) { if (k.indexOf(evPrefix(job.id, day.id)) === 0) delete journalSig[k]; });
              }
              if (Array.isArray(opts.importedPoints)) st.importedPoints = opts.importedPoints.slice();
              (opts.events || []).forEach(function (ev) {
                ev = ev || {};
                if (!ev.id) ev.id = uid();
                if (!ev.ts) ev.ts = isoNow();
                if (!ev.time) ev.time = nowTime();
                st.events.push(ev);
              });
              day.eventCount = (st.events || []).length;
              if (opts.packaged) day.packagedAt = day.packagedAt || isoNow();
              st.savedSeq = nextSeq();
              return FNIdb.kvSet(jobDayRecordKey(job.id, day.id), storableState(st)).then(function () {
                return persistDays(job.id);
              }).then(function () {
                if (activeJobId === job.id && activeDayId === day.id) {
                  state = st;
                  applyDayToUi();
                }
                return { jobId: job.id, dayId: day.id };
              });
            });
          });
        },
        fieldBookPages: function () { return fieldbookPages; },
        setFieldBookPage: function (i) { fieldbookIndex = Math.max(0, i || 0); paintFieldBook(); },
        rotateCurrentFieldBookSketch: rotateCurrentFieldBookSketch,
        currentSketchRotation: function () { var p = currentSketchPage(); return p && p.items && p.items[0] ? p.items[0].rotation : null; },
        fieldBookRight: fieldBookRight,
        enteredPointDescription: enteredPointDescription,
        fieldBookIndex: function () { return fieldbookIndex; },
        fieldBookLast: fieldBookLast,
        fieldBookGo: fieldBookGo,
        gotoFieldBookPage: function (i) {
          fieldbookIndex = Math.max(0, Math.min(fieldbookPages.length - 1, i | 0));
          paintFieldBook();
        },
        setFieldBookStyle: applyFieldBookStyle,
        fieldBookSettings: function () { return fieldbookSettings; },
        exportFieldBookHandBlob: exportFieldBookHandBlob,
        openTools: function (id) { showView("tools"); if (id && window.FNTools) FNTools.open(id); },
        listJobCoordPoints: listJobCoordPoints,
        fieldBookLegacyFlags: function () { return fieldBookLegacyFlags.slice(); },
        setDayPackaged: function (on) {
          var days = daysByJob[activeJobId] || [];
          days.forEach(function (d) {
            if (d.id === activeDayId) d.packagedAt = on ? (d.packagedAt || new Date().toISOString()) : "";
          });
        },
        dayIsFinished: dayIsFinished,
        pushEvent: function (ev) {
          ev = ev || {};
          if (!ev.id) ev.id = uid();
          if (!ev.ts) ev.ts = isoNow();
          if (!ev.time) ev.time = nowTime();
          state.events = state.events || [];
          state.events.push(ev);
          renderTimeline();
          scheduleSave();
          return ev.id;
        },
        writeHeaderFields: function (o) {
          o = o || {};
          Object.keys(o).forEach(function (k) { state.header[k] = o[k]; });
          writeHeader();
          scheduleSave();
        },
        readHeader: function () { return state.header; },
        activeJob: function () { return activeJobId; },
        openGuidedPhoto: openGuidedPhoto,
        guidedDraft: function () { return guidedDraft; },
        renderGuidedPhoto: renderGuidedPhoto,
        saveGuidedPhotos: saveGuidedPhotos,
        lastUsedPointNo: lastUsedPointNo,
        lookingLine: lookingLine,
        setGuidedShot: function (id, dataUrl, extra) {
          if (!guidedDraft) return;
          extra = extra || {};
          guidedDraft.shots[id] = Object.assign({ dataUrl: dataUrl, lookId: "", lookSource: "", headingDeg: "" }, extra);
          guidedDraft.retaken[id] = true;
          renderGuidedPhoto();
        },
        gotoGuidedStep: function (i) {
          if (!guidedDraft) return;
          guidedDraft.stepIndex = i;
          renderGuidedPhoto();
        },
        openNavigate: openNavigate,
        listNavigatePoints: listNavigatePoints,
        resolvePointLonLat: resolvePointLonLat,
        mapsDirUrl: mapsDirUrl,
        mapsViewUrl: mapsViewUrl,
        lastNavigate: function () { return lastNavigate; },
        setImportedPoints: function (list) {
          state.importedPoints = list || [];
          fillControlDatalist();
          updateImportSummary();
          scheduleSave();
        },
        setControlPoints: function (list) {
          state.controlList = list || [];
          fillControlDatalist();
          updateImportSummary();
          if (currentView === "control") renderControl();
          scheduleSave();
        },
        showView: showView,
        openJob: openJob,
        openNewJobForm: openNewJobForm,
        openEditJobForm: openEditJobForm,
        openDefaultEquip: openDefaultEquip,
        openMoreMenu: openMoreMenu,
        openGearMenu: openMoreMenu,
        openNavigateHome: openNavigateHome,
        loadJobNavPoints: loadJobNavPoints,
        templatesList: function () { return JSON.parse(JSON.stringify(templates)); },
        openTemplateEditor: function (id) { openTemplateEditor(id ? findTemplate(id) : null); },
        openSaveDayTemplate: openSaveDayTemplate,
        openUseTemplatePrompt: openUseTemplatePrompt,
        currentView: function () { return currentView; },
        goBack: onBackButton,
        openPreview: openPreview,
        openSetupPicker: openSetupPicker,
        openNetwork: openNetwork,
        openDayMenu: openDayMenu,
        openNoteSketch: openNoteSketch,
        fieldBookItems: function () { return fieldBookItems(); },
        dayEvents: function () { return (state && state.events) || []; },
        dayHeader: function () { return state && state.header; },
        activeDay: function () { return activeDayId; },
        performBack: performBack,
        overlayIsOpen: overlayIsOpen,
        overlayDirty: function () { return overlayDirty; },
        setOverlayDirty: function (on) { overlayDirty = !!on; },
        navDepth: function () { return navDepth; },

        openStartDayCrew: openStartDayCrew,
        startOrContinueToday: startOrContinueToday,
        defaultEquipment: function () { return Object.assign({}, defaultEquipment); },
        saveDefaultEquipment: saveDefaultEquipment,
        jobsList: function () { return jobsList.slice(); },
        daysFor: function (jobId) { return (daysByJob[jobId] || []).slice(); },
        pkgRootName: pkgRootName,
        createJob: createJob,
        openMeasurePoint: openMeasurePoint,
        openPointRange: openPointRange,
        openStakeout: openStakeout,
        parsePointRange: parsePointRange,
        fieldBookItems: fieldBookItems,
        fieldBookLeft: fieldBookLeft,
        fieldBookRight: fieldBookRight,
        openSketch: openSketch,
        sketchOrientationOf: sketchOrientationOf,
        sketchPageSizeOf: sketchPageSizeOf,
        sketchRotationOf: sketchRotationOf,
        transformSketchObjects: transformSketchObjects,
        appVersion: function () { return APP_VERSION; },
        openPhotoReport: openPhotoReport,
        photoReportSheets: function () { return photoReportSheetsFor(); },
        exportPhotoReportBlob: exportPhotoReportBlob,
        rebuildFieldBookPages: rebuildFieldBookPages
      };
    }
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      setupServiceWorkerUpdates();
    }
  }
  function showUpdateBanner() {
    var bar = $("swUpdateBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "swUpdateBar";
      bar.className = "sw-update";
      bar.innerHTML = '<span>A new version is available.</span><button type="button" class="btn btn-sm btn-primary" id="swReload">Reload</button>';
      document.body.appendChild(bar);
      bar.querySelector("#swReload").addEventListener("click", function () {
        var ready = navigator.serviceWorker && navigator.serviceWorker.ready;
        Promise.resolve(ready).then(function (reg) {
          if (reg && reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
          else location.reload();
        });
      });
    }
    bar.classList.remove("hidden");
    bar.hidden = false;
  }
  function hideUpdateBanner() {
    var bar = $("swUpdateBar");
    if (bar) { bar.classList.add("hidden"); bar.hidden = true; }
  }
  var swRefreshing = false;
  function setupServiceWorkerUpdates() {
    var sw = navigator.serviceWorker;
    sw.addEventListener("controllerchange", function () {
      if (swRefreshing) return;
      swRefreshing = true;
      location.reload();
    });
    sw.register("./sw.js", { updateViaCache: "none" }).then(function (reg) {
      if (reg.waiting) showUpdateBanner();
      reg.addEventListener("updatefound", function () {
        var inst = reg.installing;
        if (!inst) return;
        inst.addEventListener("statechange", function () {
          if (inst.state === "installed" && sw.controller) showUpdateBanner();
        });
      });
      try { reg.update(); } catch (e) {}
    }).catch(function () {});
  }
  function checkForAppUpdate(fromMenu) {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) {
      if (fromMenu) toast("This copy is Version " + APP_VERSION + ". Open the live app or the Desktop mockup folder after a sync to get updates.");
      return;
    }
    navigator.serviceWorker.getRegistration("./sw.js").then(function (reg) {
      if (!reg) { if (fromMenu) toast("Version " + APP_VERSION); return; }
      return reg.update().then(function () {
        if (reg.waiting) showUpdateBanner();
        else if (fromMenu) toast("Already on Version " + APP_VERSION);
      });
    }).catch(function () { if (fromMenu) toast("Version " + APP_VERSION); });
  }

  Promise.resolve()
    .then(function () { return FNIdb.open(); })
    .then(loadConfig)
    .then(function (cfg) { config = cfg; return loadBundled(); })
    .then(loadProfile)
    .then(loadStartup)
    .then(init)
    .catch(function (err) {
      profile = profile || genericFallback();
      state = state || emptyState();
      init();
      toast("Started with a local session — some storage may be unavailable");
      console.error(err);
    });
})();
