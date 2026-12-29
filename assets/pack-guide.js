/* Shared helpers for pack tool tags and one-click prompt copy. Contains no prompt text. */
(function () {
"use strict";
var GA_ID = "G-15K6QK8C6S";
var toastTimer = null;

// Traditional and Simplified spellings of the same tag filter together.
var ALIASES = { "手機可用": "手机可用", "零代碼可用": "零代码可用" };
function tagKey(t) { t = String(t == null ? "" : t); return Object.prototype.hasOwnProperty.call(ALIASES, t) ? ALIASES[t] : t; }
function list(v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === "string" && x; }) : []; }
function tagCounts(packs) {
  var m = new Map();
  packs.forEach(function (p) {
    Array.from(new Set(list(p.tool_tags).map(tagKey))).forEach(function (k) { m.set(k, (m.get(k) || 0) + 1); });
  });
  return Array.from(m.keys()).map(function (k) { return { key: k, count: m.get(k) }; })
    .sort(function (a, b) { return b.count - a.count || a.key.localeCompare(b.key); });
}
function hasTag(p, key) { return !key || list(p.tool_tags).some(function (t) { return tagKey(t) === key; }); }

function host() {
  var d = document.querySelector("dialog[open]");
  return d || document.body; // a modal dialog sits in the top layer, above anything in body
}
function legacyCopy(text) {
  var prev = document.activeElement;
  var ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;";
  host().appendChild(ta);
  var ok = false;
  try {
    var range = document.createRange();
    range.selectNodeContents(ta);
    var sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    ta.select(); ta.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
  } catch (e) { ok = false; }
  ta.remove();
  if (prev && prev.focus) { try { prev.focus({ preventScroll: true }); } catch (e) {} }
  return ok;
}
// Must be called synchronously from the click handler.
function copy(text) {
  if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
    try {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    } catch (e) { /* fall through */ }
  }
  return Promise.resolve(legacyCopy(text));
}

function clear() {
  clearTimeout(toastTimer);
  Array.prototype.forEach.call(document.querySelectorAll(".pg-toast,.pg-manual"), function (n) { n.remove(); });
}
function toast(title, detail) {
  clear();
  var t = document.createElement("div");
  t.className = "pg-toast";
  t.setAttribute("role", "status");
  t.setAttribute("aria-live", "polite");
  var b = document.createElement("b"); b.textContent = title; t.appendChild(b);
  if (detail) { var s = document.createElement("span"); s.textContent = detail; t.appendChild(s); }
  host().appendChild(t);
  toastTimer = setTimeout(function () { t.remove(); }, detail ? 4200 : 2200);
}
function manual(text) {
  clear();
  var box = document.createElement("div");
  box.className = "pg-manual";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "手动复制");
  var p = document.createElement("p"); p.textContent = "浏览器没有允许自动复制，请长按或全选下面的文字复制。";
  var ta = document.createElement("textarea"); ta.value = text; ta.readOnly = true; ta.rows = 6;
  ta.addEventListener("keydown", function (e) { if (e.key !== "Escape") e.stopPropagation(); });
  var x = document.createElement("button"); x.type = "button"; x.textContent = "关闭";
  x.addEventListener("click", function () { box.remove(); });
  box.appendChild(p); box.appendChild(ta); box.appendChild(x);
  host().appendChild(box);
  ta.focus(); ta.select();
}

// The member area has no page analytics. Load GA only for this event, without a page view or URL fragment.
function track(params) {
  try {
    if (typeof window.gtag !== "function") {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag("js", new Date());
      window.gtag("config", GA_ID, { send_page_view: false, page_location: location.origin + location.pathname, page_referrer: "" });
      var s = document.createElement("script");
      s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_ID;
      document.head.appendChild(s);
    }
    window.gtag("event", "copy_core_prompt", params);
  } catch (e) {}
}

function copyPrompt(btn, o) {
  if (!o || !o.text) return Promise.resolve(false);
  return copy(o.text).then(function (ok) {
    if (!ok) { manual(o.text); return false; }
    toast("✓ 已复制核心 Prompt", o.hint || "");
    track({ pack_id: String(o.id || ""), pack_slug: String(o.id || ""), source: o.source || "" });
    if (btn) {
      var label = btn.getAttribute("data-label") || btn.textContent;
      btn.setAttribute("data-label", label);
      btn.textContent = "✓ 已复制";
      btn.classList.add("is-copied");
      clearTimeout(btn._pgTimer);
      btn._pgTimer = setTimeout(function () { btn.textContent = label; btn.classList.remove("is-copied"); }, 2000);
    }
    return true;
  });
}

// Upgrade badge, e.g. "v2.0 · 12-29 更新". Empty unless both fields are valid.
function versionLabel(p) {
  var v = p && p.pack_version, d = p && p.pack_updated_on;
  if (typeof v !== "string" || !/^v[0-9]{1,3}(\.[0-9]{1,3}){0,2}$/.test(v)) return "";
  if (typeof d !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d)) return "";
  return v + " · " + d.slice(5) + " 更新";
}

window.LinghuPackGuide = { versionLabel: versionLabel, tagKey: tagKey, list: list, tagCounts: tagCounts, hasTag: hasTag, copyPrompt: copyPrompt, clear: clear };
})();
