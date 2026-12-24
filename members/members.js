/* 令狐复利社 member area frontend: purchase-email login (no password, no license key).
   Talks to the member-api Edge Function. Pack links are never embedded here; member-api returns them only to active members. */
(function () {
"use strict";
var CFG = window.LINGHU_MEMBERS || {};
var $ = function (id) { return document.getElementById(id); };
var configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
var API = CFG.apiUrl || (CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/$/, "") + "/functions/v1/member-api" : "");
var sb = null, session = null, status = null, packs = [], lib = { q: "", cat: "all" }, pendingEmail = "";
var STORE_KEY = "linghu-member-packs";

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
  unbound: "这个邮箱目前没有有效的会员资格", not_found: "这个邮箱目前没有有效的会员资格",
  cancelled: "订阅已取消，会员期已结束", ended: "订阅已结束", failed: "订阅续费失败，会员已失效",
  refunded: "该订单已退款", disputed: "该订单正在争议处理中", chargeback: "该订单已被拒付", revoked: "该购买的访问权限已被收回",
  disabled: "该购买已被停用", blocked: "该账号已被暂停会员权限", unverified: "暂时无法向 Gumroad 核实会员状态，请稍后刷新"
};
var PLAN_TEXT = { lifetime: "创始终身会员", yearly: "年付会员", monthly: "月付会员", granted: "会员（站长授权）" };

function clearLibraryDom() {
  packs = []; lib = { q: "", cat: "all" };
  $("lib-grid").innerHTML = ""; $("lib-pills").innerHTML = ""; $("lib-count").textContent = ""; $("lib-q").value = "";
  $("library").hidden = true;
  $("acct-email").textContent = ""; $("acct-detail").textContent = "";
  try { sessionStorage.removeItem(STORE_KEY); localStorage.removeItem(STORE_KEY); } catch (e) {}
}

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
  } else if (s.active) d = "会员有效";
  else d = STATE_TEXT[s.state] || "这个邮箱目前没有有效的会员资格";
  $("acct-detail").textContent = d;
  $("no-access").hidden = !!s.active;
  if (!s.active) $("no-access-text").textContent = (STATE_TEXT[s.state] || "这个邮箱目前没有有效的会员资格") + "。如果你刚刚购买或续费，请稍后点「刷新状态」；如有疑问请联系令狐。";
  $("library").hidden = !s.active;
  if (!s.active) { packs = []; $("lib-grid").innerHTML = ""; $("lib-pills").innerHTML = ""; }
}

async function loadStatus() {
  var r = await api("status");
  if (r.status === 401) { await sb.auth.signOut({ scope: "local" }); return; }
  status = r.data;
  renderStatus();
  if (status.active) await loadLibrary();
}
async function loadLibrary() {
  var r = await api("library");
  if (r.status === 200 && r.data.packs) { status = r.data; renderStatus(); packs = r.data.packs; renderPills(); renderPacks(); }
  else if (r.status === 401) { await sb.auth.signOut({ scope: "local" }); }
  else { packs = []; status = r.data && r.data.state ? r.data : status; renderStatus(); }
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

var lastUid = null;
async function onSession(s) {
  var uid = s && s.user ? s.user.id : null;
  if (uid !== lastUid) clearLibraryDom(); // never show the previous member's data
  lastUid = uid;
  session = s;
  if (!s) { status = null; clearLibraryDom(); msg("member-msg", ""); show("view-auth"); return; }
  show("view-member");
  await loadStatus();
}

function step(name) {
  $("form-email").hidden = name !== "email";
  $("form-code").hidden = name !== "code";
  msg("auth-msg", "");
}

function bind() {
  $("form-email").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("auth-msg", "正在核实，请稍候…");
    var email = $("em-email").value.trim();
    var r = await api("request_login", { email: email });
    busy(f, false);
    if (r.status === 200) {
      pendingEmail = email;
      $("code-email").textContent = email;
      step("code");
      msg("auth-msg", r.data.message || "如果这个邮箱购买过会员，登录邮件已发送。", "ok");
      $("em-code").value = ""; $("em-code").focus();
    } else msg("auth-msg", r.data.message || "请求失败，请稍后再试。", "err");
  });
  $("form-code").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("auth-msg", "正在验证…");
    var r = await api("verify_code", { email: pendingEmail, code: $("em-code").value });
    busy(f, false);
    if (r.status === 200 && r.data.session) {
      var s = r.data.session;
      var res = await sb.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
      if (res.error) msg("auth-msg", "登录失败，请重新获取验证码。", "err");
      else { $("em-code").value = ""; step("email"); }
    } else msg("auth-msg", r.data.message || "验证失败，请稍后再试。", "err");
  });
  $("btn-resend").addEventListener("click", async function () {
    if (!pendingEmail) return step("email");
    msg("auth-msg", "正在重新发送…");
    var r = await api("request_login", { email: pendingEmail });
    msg("auth-msg", r.status === 200 ? "如果这个邮箱购买过会员，新的登录邮件已发送。请使用最新一封邮件里的验证码。" : (r.data.message || "发送失败。"), r.status === 200 ? "ok" : "err");
  });
  $("btn-change-email").addEventListener("click", function () { step("email"); $("em-email").focus(); });

  async function logout() {
    clearLibraryDom();
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
    session = null; status = null; lastUid = null;
    clearLibraryDom(); show("view-auth"); step("email");
  }
  $("btn-logout").addEventListener("click", logout); $("logout-top").addEventListener("click", logout);
  $("btn-refresh").addEventListener("click", function () { loadStatus(); });
  $("lib-q").addEventListener("input", function (e) { lib.q = e.target.value.trim(); renderPacks(); });
  $("lib-pills").addEventListener("click", function (e) { var b = e.target.closest("[data-cat]"); if (!b) return; lib.cat = b.dataset.cat; renderPills(); renderPacks(); });
}

// One-click login link from the email: members/#login_token=<hashed token>
async function consumeLoginLink() {
  var h = location.hash || "";
  var m = h.match(/login_token=([^&]+)/);
  if (!m) return false;
  var token = decodeURIComponent(m[1]);
  history.replaceState(null, "", location.pathname + location.search);
  var res = await sb.auth.verifyOtp({ token_hash: token, type: "magiclink" });
  if (res.error) { show("view-auth"); step("email"); msg("auth-msg", "登录链接无效或已过期，请重新输入购买邮箱获取新的验证码。", "err"); return true; }
  return true;
}

async function init() {
  if (!configured) { show("view-preparing"); return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  bind();
  sb.auth.onAuthStateChange(function (_evt, s) { setTimeout(function () { onSession(s); }, 0); });
  // Same page already open (only the #login_token fragment changes): reload so the link is consumed on load.
  window.addEventListener("hashchange", function () { if (/login_token=/.test(location.hash)) location.reload(); });
  var linkHandled = await consumeLoginLink();
  var r = await sb.auth.getSession();
  if (!linkHandled || r.data.session) await onSession(r.data.session);
  if (!r.data.session) {
    var c = await api("login_config");
    if (c.status === 200 && c.data.ready === false) {
      $("login-not-ready").hidden = false;
      Array.prototype.forEach.call($("form-email").querySelectorAll("button,input"), function (x) { x.disabled = true; });
    }
  }
}
init();
})();
