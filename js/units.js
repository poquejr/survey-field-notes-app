/* Length inputs accept a unit suffix and convert to the field's unit
   (US survey feet on field-book forms) on blur or Enter only.
   1 m = 3937/1200 US survey feet. International foot is 0.3048 m.
   International inch is 0.0254 m. A bare number is already in the field unit. */
(function (global) {
  "use strict";

  var USFT_M = 1200 / 3937;
  var M_PER = {
    m: 1,
    cm: 0.01,
    mm: 0.001,
    sft: USFT_M,
    ift: 0.3048,
    in: 0.0254,
    chain: 66 * USFT_M,
    link: 0.66 * USFT_M,
    rod: 16.5 * USFT_M
  };
  var HINT_LABEL = { m: "m", cm: "cm", mm: "mm", sft: "sft", ift: "ift", in: "in", chain: "ch", link: "lk", rod: "rd" };
  var AUDIT_LABEL = { m: "m", cm: "cm", mm: "mm", sft: "ft", ift: "ift", in: "in", chain: "ch", link: "lk", rod: "rd" };
  var UNIT_ALIASES = {
    m: "m", meter: "m", meters: "m", metre: "m", metres: "m",
    cm: "cm", centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm",
    mm: "mm", millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm",
    ft: "sft", sft: "sft", "us-ft": "sft", usft: "sft", us_ft: "sft", "survey-ft": "sft", surveyft: "sft",
    ift: "ift", "intl-ft": "ift", intlft: "ift", "i-ft": "ift", international: "ift",
    in: "in", inch: "in", inches: "in",
    chain: "chain", chains: "chain", ch: "chain",
    link: "link", links: "link", lk: "link",
    rod: "rod", rods: "rod", pole: "rod", perch: "rod"
  };
  var SUFFIX_RE = /^([+\-]?(?:\d+\.?\d*|\.\d+))(?:\s*)([A-Za-z\-]+)?$/;
  var AUDIT_LINE = /^\s*\d+(?:\.\d+)?\s+ft\s+\(entered .+\)\s*$/;

  function canonical(unit) {
    if (unit == null || unit === "") return "";
    return UNIT_ALIASES[String(unit).trim().toLowerCase()] || "";
  }

  function metersOf(value, unit) {
    var u = canonical(unit) || "sft";
    if (value == null || !isFinite(value)) return null;
    if (u === "sft") return value * 1200 / 3937;
    if (u === "chain") return value * 66 * 1200 / 3937;
    if (u === "link") return value * 0.66 * 1200 / 3937;
    if (u === "rod") return value * 16.5 * 1200 / 3937;
    var f = M_PER[u];
    if (f == null) return null;
    return value * f;
  }

  function fromMeters(meters, unit) {
    var u = canonical(unit) || "sft";
    if (meters == null || !isFinite(meters)) return null;
    if (u === "sft") return meters * 3937 / 1200;
    if (u === "chain") return meters * 3937 / 1200 / 66;
    if (u === "link") return meters * 3937 / 1200 / 0.66;
    if (u === "rod") return meters * 3937 / 1200 / 16.5;
    var f = M_PER[u];
    if (f == null) return null;
    return meters / f;
  }

  function formatNumber(value, decimals) {
    if (value == null || !isFinite(value)) return "";
    var d = decimals == null ? 3 : Number(decimals);
    if (!isFinite(d) || d < 0) d = 3;
    return Number(value).toFixed(d);
  }

  function parseLength(text, opts) {
    opts = opts || {};
    var bareUnit = canonical(opts.bareUnit) || "sft";
    var raw = String(text == null ? "" : text).trim().replace(/,/g, "");
    if (!raw) return { ok: false, empty: true, input: raw };
    var m = SUFFIX_RE.exec(raw);
    if (!m) {
      var trailing = /[A-Za-z]/.test(raw);
      return { ok: false, empty: false, input: raw, unknown: trailing };
    }
    var num = Number(m[1]);
    if (!isFinite(num)) return { ok: false, empty: false, input: raw };
    var suffix = m[2] ? canonical(m[2]) : "";
    if (m[2] && !suffix) return { ok: false, empty: false, input: raw, unknown: true, rawSuffix: m[2] };
    var unit = suffix || bareUnit;
    var meters = metersOf(num, unit);
    if (meters == null) return { ok: false, empty: false, input: raw };
    return {
      ok: true,
      empty: false,
      bare: !suffix,
      input: raw,
      rawNumber: num,
      unit: unit,
      meters: meters,
      to: function (target) { return fromMeters(meters, target || bareUnit); }
    };
  }

  function hintText(parsed, target, decimals) {
    if (!parsed || !parsed.ok || parsed.bare) return "";
    var dest = canonical(target) || "sft";
    if (parsed.unit === dest) return "";
    return parsed.rawNumber + " " + (HINT_LABEL[parsed.unit] || parsed.unit) +
      " to " + formatNumber(parsed.to(dest), decimals) + " " + (HINT_LABEL[dest] || dest);
  }

  function auditText(parsed, target, decimals) {
    if (!parsed || !parsed.ok || parsed.bare) return "";
    var dest = canonical(target) || "sft";
    if (parsed.unit === dest) return "";
    return formatNumber(parsed.to(dest), decimals) + " " + (AUDIT_LABEL[dest] || dest) +
      " (entered " + parsed.rawNumber + " " + (HINT_LABEL[parsed.unit] || parsed.unit) + ")";
  }

  function hintElFor(input) {
    if (!input) return null;
    var root = input.closest ? input.closest("label.fld, td, div") : input.parentNode;
    if (!root) return null;
    return root.querySelector(".len-hint");
  }

  function showHint(input, text, isError) {
    var hint = hintElFor(input);
    if (!hint) {
      if (!text) return;
      hint = (input.ownerDocument || document).createElement("span");
      hint.className = "len-hint";
      if (input.parentNode) {
        if (input.nextSibling) input.parentNode.insertBefore(hint, input.nextSibling);
        else input.parentNode.appendChild(hint);
      }
    }
    if (!text) {
      hint.textContent = "";
      hint.hidden = true;
      hint.classList.remove("is-error");
      return;
    }
    hint.textContent = text;
    hint.hidden = false;
    hint.classList.toggle("is-error", !!isError);
  }

  function applyToInput(el, opts) {
    opts = opts || {};
    if (!el) return null;
    var bareUnit = canonical(typeof opts.bareUnit === "function" ? opts.bareUnit(el) : opts.bareUnit) || "sft";
    var decimals = opts.decimals;
    if (decimals == null && el.getAttribute) {
      var attr = el.getAttribute("data-len");
      decimals = attr === "" || attr == null ? 3 : Number(attr);
    }
    if (!isFinite(decimals)) decimals = 3;
    var parsed = parseLength(el.value, { bareUnit: bareUnit });
    delete el.dataset.lenAudit;
    delete el.dataset.lenHint;
    if (parsed.empty) {
      showHint(el, "");
      return parsed;
    }
    if (!parsed.ok) {
      if (parsed.unknown) {
        var msg = "Unrecognized unit — use m, cm, mm, ft, sft, ift, or in";
        el.dataset.lenHint = msg;
        showHint(el, msg, true);
      } else {
        showHint(el, "");
      }
      return parsed;
    }
    if (parsed.bare || parsed.unit === bareUnit) {
      showHint(el, "");
      return parsed;
    }
    var next = formatNumber(parsed.to(bareUnit), decimals);
    var hint = hintText(parsed, bareUnit, decimals);
    var audit = auditText(parsed, bareUnit, decimals);
    if (el.value !== next) el.value = next;
    if (hint) {
      el.dataset.lenHint = hint;
      showHint(el, hint, false);
    } else {
      showHint(el, "");
    }
    if (audit) el.dataset.lenAudit = audit;
    if (typeof opts.onConvert === "function") opts.onConvert(el, parsed, hint, audit);
    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (e) {}
    return parsed;
  }

  function bind(root, opts) {
    opts = opts || {};
    var doc = typeof document !== "undefined" ? document : null;
    if (!root) root = doc;
    if (typeof root === "string" && doc) root = doc.getElementById(root);
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll("[data-len]").forEach(function (el) {
      if (el.getAttribute("data-fn-units") === "1") return;
      el.setAttribute("data-fn-units", "1");
      function apply() { applyToInput(el, opts); }
      el.addEventListener("blur", apply);
      el.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") apply();
      });
    });
  }

  function applyAll(root, opts) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll("[data-len]").forEach(function (el) { applyToInput(el, opts); });
  }

  function collectAudits(root) {
    if (!root || !root.querySelectorAll) return [];
    var out = [];
    root.querySelectorAll("[data-len]").forEach(function (el) {
      var a = el.dataset && el.dataset.lenAudit;
      if (a && out.indexOf(a) < 0) out.push(a);
    });
    return out;
  }

  function mergeNotes(notes, audits) {
    var text = String(notes == null ? "" : notes);
    var lines = text.split(/\n/).filter(function (line) { return !AUDIT_LINE.test(line); });
    text = lines.join("\n").replace(/\s+$/, "");
    (audits || []).forEach(function (a) {
      if (a && text.indexOf(a) < 0) text = text ? text + "\n" + a : a;
    });
    return text;
  }

  global.FNUnits = {
    USFT_M: USFT_M,
    canonical: canonical,
    parseLength: parseLength,
    formatNumber: formatNumber,
    hintText: hintText,
    auditText: auditText,
    applyToInput: applyToInput,
    applyAll: applyAll,
    bind: bind,
    showHint: showHint,
    collectAudits: collectAudits,
    mergeNotes: mergeNotes,
    fromMeters: fromMeters,
    metersOf: metersOf
  };
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
