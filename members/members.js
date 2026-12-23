/* 令狐复利社 member area frontend. Talks to Supabase Auth + the member-api Edge Function.
   Pack links are never embedded here; they are returned by member-api only to active members. */
(function () {
"use strict";
var CFG = window.LINGHU_MEMBERS || {};
var $ = function (id) { return document.getElementById(id); };
var configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
var API = CFG.apiUrl || (CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/$/, "") + "/functions/v1/member-api" : "");
var sb = null, session = null, status = null, packs = [], lib = { q: "", cat: "all" };

Array.prototype.forEach.call(document.querySelectorAll("[data-lib]"), function (a) { if (CFG.gumroadLibraryUrl) a.href = CFG.gumroadLibraryUrl; });
Array.prototype.forEach.call(document.querySelectorAll("[data-lookup]"), function (a) { if (CFG.licenseLookupUrl) a.href = CFG.licenseLookupUrl; });
if (CFG.gumroadLibraryUrl) $("prep-lib").href = CFG.gumroadLibraryUrl;

function show(view) {
  ["view-preparing", "view-auth", "view-member"].forEach(function (v) { $(v).hidden = v !== view; });
  $("logout-top").hidden = view !== "view-member";
}
function msg(id, text, kind) { var m = $(id); m.textContent = text || ""; m.className = "msg" + (text ? " show " + (kind || "info") : ""); }
function busy(form, on) { Array.prototype.forEach.call(form.querySelectorAll("button"), function (b) { b.disabled = on; }); }

async function api(action, payload) {
  var headers = { "Content-Type": "application/json", apikey: CFG.supabaseAnonKey };
  headers.Authorization = "Bearer " + ((session && session.access_token) || CFG.supabaseAnonKey);
  var r = await fetch(API, { method: "POST", headers: headers, body: JSON.stringify(Object.assign({ action: action }, payload || {})) });
  var data = null; try { data = await r.json(); } catch (e) { data = {}; }
  return { status: r.status, data: data || {} };
}

var STATE_TEXT = {
  unbound: "尚未激活会员资格", cancelled: "订阅已取消，会员期已结束", ended: "订阅已结束", failed: "订阅续费失败，会员已失效",
  refunded: "该订单已退款", disputed: "该订单正在争议处理中", chargeback: "该订单已被拒付", revoked: "该购买的访问权限已被收回",
  disabled: "许可证密钥已被停用", blocked: "该账号已被暂停会员权限", unverified: "暂时无法向 Gumroad 核实会员状态，请稍后刷新",
  not_found: "许可证密钥无效"
};
var PLAN_TEXT = { lifetime: "创始终身会员", yearly: "年付会员", monthly: "月付会员", granted: "会员（站长授权）" };

function renderStatus() {
  var s = status || {};
  $("acct-email").textContent = (session && session.user && session.user.email) || "";
  var b = $("acct-badge");
  b.className = "badge " + (s.active ? "on" : "off");
  b.textContent = s.active ? "会员有效 · " + (PLAN_TEXT[s.plan] || "会员") : "未开通";
  var d = "";
  if (s.active && s.membership) {
    d = "购买邮箱 " + (s.membership.purchase_email || "—");
    if (s.membership.access_until) d += " · 会员有效期至 " + String(s.membership.access_until).slice(0, 10);
    if (s.plan === "lifetime") d += " · 永久有效";
  } else d = STATE_TEXT[s.state] || "尚未激活会员资格";
  $("acct-detail").textContent = d;
  $("activate-box").hidden = !!s.active;
  if (!s.active && s.state && s.state !== "unbound") $("activate-hint").textContent = (STATE_TEXT[s.state] || "") + "。如果你重新购买或续费了会员，可以输入新的许可证密钥重新激活。";
  $("library").hidden = !s.active;
}

async function loadStatus() {
  var r = await api("status");
  if (r.status === 401) { await sb.auth.signOut(); return; }
  status = r.data;
  renderStatus();
  if (status.active) await loadLibrary();
}
async function loadLibrary() {
  var r = await api("library");
  if (r.status === 200 && r.data.packs) { packs = r.data.packs; renderPills(); renderPacks(); }
  else { packs = []; status = r.data; renderStatus(); }
}

function cats() { var c = []; packs.forEach(function (p) { if (c.indexOf(p.category) < 0) c.push(p.category); }); return c; }
function renderPills() {
  var h = '<button type="button" data-cat="all"' + (lib.cat === "all" ? ' class="on"' : "") + ">全部 " + packs.length + "</button>";
  cats().forEach(function (c) { var n = packs.filter(function (p) { return p.category === c; }).length; h += '<button type="button" data-cat="' + esc(c) + '"' + (lib.cat === c ? ' class="on"' : "") + ">" + esc(c) + " " + n + "</button>"; });
  $("lib-pills").innerHTML = h;
}
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function renderPacks() {
  var q = lib.q.toLowerCase();
  var list = packs.filter(function (p) { return (lib.cat === "all" || p.category === lib.cat) && (!q || (p.title + " " + p.description + " " + p.category).toLowerCase().indexOf(q) >= 0); });
  var newest = packs.length ? packs[0].date : "";
  // "最新" = added within 30 days of the newest pack date
  var cutoff = newest ? new Date(Date.parse(newest) - 30 * 86400e3).toISOString().slice(0, 10) : "";
  $("lib-count").textContent = "共 " + list.length + " 套" + (list.length !== packs.length ? "（全部 " + packs.length + " 套）" : "");
  if (!list.length) { $("lib-grid").innerHTML = '<div class="empty">没有找到匹配的资料包</div>'; return; }
  $("lib-grid").innerHTML = list.map(function (p) {
    var isNew = p.date >= cutoff;
    var acts = "";
    if (p.folder) acts += '<a class="rb pri" href="' + esc(p.folder) + '" target="_blank" rel="noopener noreferrer">' + (p.zip ? "在线浏览" : "打开资料包") + "</a>";
    if (p.zip) acts += '<a class="rb" href="' + esc(p.zip) + '" target="_blank" rel="noopener noreferrer">下载 ZIP</a>';
    return '<article class="pk' + (isNew ? " new" : "") + '"><div class="pk-top"><span class="tag">' + esc(p.category) + "</span>" + (isNew ? '<span class="tag new">最新</span>' : "") + (p.free ? '<span class="tag free">免费体验</span>' : "") + '<span class="tag">' + esc(p.date) + '</span></div><h3>' + esc(p.title) + "</h3><p>" + esc(p.description) + '</p><div class="pk-foot"><span class="fmt">' + esc(p.format) + '</span><div class="acts">' + acts + "</div></div></article>";
  }).join("");
}

async function onSession(s) {
  session = s;
  if (!s) { status = null; packs = []; $("lib-grid").innerHTML = ""; $("lib-pills").innerHTML = ""; $("lib-count").textContent = ""; $("library").hidden = true; $("ac-key").value = ""; msg("member-msg", ""); show("view-auth"); return; }
  show("view-member");
  await loadStatus();
}

function tab(name) {
  Array.prototype.forEach.call(document.querySelectorAll(".tabs button"), function (b) { b.classList.toggle("on", b.dataset.tab === name); });
  $("form-login").hidden = name !== "login"; $("form-register").hidden = name !== "register"; $("form-forgot").hidden = name !== "forgot";
  document.querySelector(".tabs").hidden = name === "forgot";
  msg("auth-msg", "");
}

function authError(e) {
  var m = (e && e.message) || "";
  if (/invalid login credentials/i.test(m)) return "邮箱或密码不正确。";
  if (/already registered|already exists/i.test(m)) return "这个邮箱已经注册过，请直接登录。";
  if (/password.*(6|8)|weak/i.test(m)) return "密码太短，请至少使用 8 位。";
  if (/rate limit/i.test(m)) return "操作太频繁，请稍后再试。";
  if (/email not confirmed/i.test(m)) return "邮箱尚未确认，请先在邮箱中点击确认链接。";
  return m || "出错了，请稍后再试。";
}

function bind() {
  document.querySelector(".tabs").addEventListener("click", function (e) { var b = e.target.closest("[data-tab]"); if (b) tab(b.dataset.tab); });
  $("to-forgot").addEventListener("click", function (e) { e.preventDefault(); tab("forgot"); });
  $("to-login").addEventListener("click", function (e) { e.preventDefault(); tab("login"); });

  $("form-login").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("auth-msg", "正在登录…");
    var r = await sb.auth.signInWithPassword({ email: $("li-email").value.trim(), password: $("li-pw").value });
    busy(f, false);
    if (r.error) msg("auth-msg", authError(r.error), "err"); else msg("auth-msg", "");
  });
  $("form-register").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target;
    if ($("rg-pw").value !== $("rg-pw2").value) { msg("auth-msg", "两次输入的密码不一致。", "err"); return; }
    busy(f, true); msg("auth-msg", "正在注册…");
    var r = await sb.auth.signUp({ email: $("rg-email").value.trim(), password: $("rg-pw").value });
    busy(f, false);
    if (r.error) { msg("auth-msg", authError(r.error), "err"); return; }
    if (r.data && r.data.user && Array.isArray(r.data.user.identities) && r.data.user.identities.length === 0) { msg("auth-msg", "这个邮箱已经注册过，请直接登录。", "err"); return; }
    if (!r.data.session) msg("auth-msg", "注册成功，请查收确认邮件后再登录。", "ok"); else msg("auth-msg", "");
  });
  $("form-forgot").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("auth-msg", "正在重设…");
    var r = await api("reset_with_license", { email: $("fg-email").value.trim(), license_key: $("fg-key").value, new_password: $("fg-pw").value });
    busy(f, false);
    if (r.status === 200) { tab("login"); $("li-email").value = $("fg-email").value.trim(); msg("auth-msg", r.data.message || "密码已重设，请用新密码登录。", "ok"); }
    else msg("auth-msg", r.data.message || "重设失败。", "err");
  });
  $("form-activate").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("member-msg", "正在向 Gumroad 核实…");
    var r = await api("activate", { license_key: $("ac-key").value });
    busy(f, false);
    if (r.status === 200) {
      status = r.data; renderStatus();
      if (status.active) { msg("member-msg", ""); $("ac-key").value = ""; await loadLibrary(); }
      else msg("member-msg", "密钥有效，但会员资格当前无效：" + (STATE_TEXT[status.state] || status.state), "err");
    } else msg("member-msg", r.data.message || "激活失败，请稍后再试。", "err");
  });
  async function logout() { await sb.auth.signOut(); }
  $("btn-logout").addEventListener("click", logout); $("logout-top").addEventListener("click", logout);
  $("btn-refresh").addEventListener("click", function () { loadStatus(); });
  $("lib-q").addEventListener("input", function (e) { lib.q = e.target.value.trim(); renderPacks(); });
  $("lib-pills").addEventListener("click", function (e) { var b = e.target.closest("[data-cat]"); if (!b) return; lib.cat = b.dataset.cat; renderPills(); renderPacks(); });
}

async function init() {
  if (!configured) { show("view-preparing"); return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  bind();
  sb.auth.onAuthStateChange(function (_evt, s) { setTimeout(function () { onSession(s); }, 0); });
  var r = await sb.auth.getSession();
  await onSession(r.data.session);
}
init();
})();
