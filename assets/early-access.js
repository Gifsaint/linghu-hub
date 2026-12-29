/* Public homepage: locked early-access teasers only. */
(function () {
"use strict";
var root = document.getElementById("early-access");
if (!root) return;
var grid = document.getElementById("ea-grid");
var count = document.getElementById("ea-count");
var CFG = window.LINGHU_MEMBERS || {};
var API = CFG.apiUrl || (CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/$/, "") + "/functions/v1/member-api" : "");

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function https(s) {
  try { var u = new URL(String(s || "")); return u.protocol === "https:" && !u.username && !u.password ? u.href : ""; } catch (e) { return ""; }
}
function timeText(v) {
  var d = v ? new Date(v) : null;
  if (!d || isNaN(d.getTime())) return "公开时间待公布";
  var p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  return "公开时间 " + p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute + " (UTC+8)";
}
// Once the scheduled time has passed the video is public, so it is no longer shown as locked.
function isPublic(item) {
  var t = Date.parse(item.scheduled_public_at || "");
  return !isNaN(t) && t <= Date.now();
}
function track(name, params) { try { if (typeof window.gtag === "function") window.gtag("event", name, params || {}); } catch (e) {} }

function card(item) {
  var thumb = https(item.thumbnail_url);
  var title = String(item.title || "会员抢先看新片");
  return '<article class="ea-card" data-ea-locked data-ea-title="' + esc(title) + '" data-ea-slug="' + esc(item.slug || item.id || "") + '">' +
    '<div class="ea-visual">' + (thumb ? '<img src="' + esc(thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' : "") +
    '<span class="ea-badge">🔒 会员抢先看 · 已上锁</span><span class="ea-lock" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="10.5" width="16" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><circle cx="12" cy="15.5" r="1.3"/></svg></span></div>' +
    '<div class="ea-body"><div class="ea-time">' + esc(timeText(item.scheduled_public_at)) + '</div><h3>' + esc(title) + '</h3>' +
    '<p class="ea-desc">' + esc(item.subtitle || "新片公开前，会员可提前观看专属视频，并同步领取当期交付资料包与置顶整理。") + '</p>' +
    (item.delivery_pack_title ? '<div class="ea-pack">当期交付：' + esc(item.delivery_pack_title) + '</div>' : "") +
    '<div class="ea-actions"><button type="button" class="ea-join" aria-haspopup="dialog">加入会员立即解锁</button>' +
    '<a class="ea-login" href="members/#early-access">已是会员？登录观看</a></div></div></article>';
}

root.addEventListener("click", function (e) {
  var c = e.target.closest("[data-ea-locked]");
  if (!c || !root.contains(c)) return;
  var slug = c.getAttribute("data-ea-slug") || "showcase";
  if (e.target.closest(".ea-login")) { track("click_early_access_login", { episode: slug }); return; }
  var trigger = c.querySelector(".ea-join") || c;
  if (window.LinghuMembership && typeof window.LinghuMembership.openEarlyAccess === "function") {
    window.LinghuMembership.openEarlyAccess(c.getAttribute("data-ea-title") || "会员抢先看", trigger);
  } else if (window.LinghuMembership) {
    window.LinghuMembership.open(null, trigger);
  } else {
    location.hash = "#membership";
  }
  track("click_early_access_locked", { episode: slug, source: "homepage_early_access" });
});

if (!API || !CFG.supabaseAnonKey) return;
var ctrl = typeof AbortController === "function" ? new AbortController() : null;
var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
fetch(API.replace(/\/$/, "") + "/early-access-teaser", {
  method: "GET",
  headers: { apikey: CFG.supabaseAnonKey, Authorization: "Bearer " + CFG.supabaseAnonKey },
  cache: "no-store",
  signal: ctrl ? ctrl.signal : undefined
}).then(function (r) {
  if (!r.ok) throw new Error("teaser unavailable");
  return r.json();
}).then(function (d) {
  var items = d && Array.isArray(d.early_access) ? d.early_access.filter(function (x) { return x && x.status === "early_access" && !isPublic(x); }) : [];
  if (!items.length) return; // keep the static locked benefit showcase
  // Do not replace the card while a visitor has the membership dialog open from it.
  grid.innerHTML = items.map(function (x, i) {
    var h = card(x);
    return items.length === 1 ? h.replace('class="ea-card"', 'class="ea-card ea-feature"') : h;
  }).join("");
  Array.prototype.forEach.call(grid.querySelectorAll("img"), function (img) {
    img.addEventListener("error", function () { img.remove(); });
  });
  count.textContent = items.length + " 期正在抢先看";
}).catch(function () {
  // The static locked showcase remains visible when the teaser request fails.
}).then(function () { if (timer) clearTimeout(timer); });
})();
