/* 令狐复利社 member area frontend: purchase email + password login, first login via a personal activation link.
   Talks to the member-api Edge Function. Pack links are never embedded here; member-api returns them only to active members. */
(function () {
"use strict";
var CFG = window.LINGHU_MEMBERS || {};
var $ = function (id) { return document.getElementById(id); };
var configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
var API = CFG.apiUrl || (CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/$/, "") + "/functions/v1/member-api" : "");
var sb = null, session = null, status = null, packs = [], lib = { q: "", cat: "all" };
var activationToken = "";
var STORE_KEY = "linghu-member-packs";
var TOOLS = "__tools__";

function show(view) {
  ["view-preparing", "view-auth", "view-activate", "view-member"].forEach(function (v) { $(v).hidden = v !== view; });
  $("logout-top").hidden = view !== "view-member";
}
function msg(id, text, kind) { var m = $(id); m.textContent = text || ""; m.className = "msg" + (text ? " show " + (kind || "info") : ""); }
function busy(form, on) { Array.prototype.forEach.call(form.querySelectorAll("button"), function (b) { b.disabled = on; }); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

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
  disabled: "该购买已被停用", blocked: "该账号已被暂停会员权限", unverified: "暂时无法核实会员状态，请稍后刷新"
};
var PLAN_TEXT = { lifetime: "创始终身会员", yearly: "年付会员", monthly: "月付会员", granted: "会员（站长授权）" };

function clearLibraryDom() {
  packs = []; lib = { q: "", cat: "all" };
  $("lib-sections").innerHTML = ""; $("lib-grid").innerHTML = ""; $("lib-pills").innerHTML = ""; $("lib-count").textContent = ""; $("lib-q").value = "";
  $("library").hidden = true;
  $("welcome-title").textContent = "欢迎回来"; $("welcome-sub").textContent = ""; $("welcome-stats").innerHTML = "";
  $("acct-email").textContent = ""; $("acct-detail").textContent = "";
  try { sessionStorage.removeItem(STORE_KEY); localStorage.removeItem(STORE_KEY); } catch (e) {}
}

function isTool(p) { return p.category === "AI 智能体与工具" || /skill|技能|工具/i.test(p.title || ""); }
function recentPacks() {
  var r = packs.filter(function (p) { return p.recent; });
  // 资讯早餐 first among the new additions, then newest first (server order)
  var i = r.findIndex(function (p) { return /^资讯早餐/.test(p.title || ""); });
  if (i > 0) r.unshift(r.splice(i, 1)[0]);
  return r;
}

function renderWelcome() {
  var s = status || {};
  if (!s.active) { $("welcome").hidden = true; return; }
  $("welcome").hidden = false;
  var plan = PLAN_TEXT[s.plan] || "会员";
  $("welcome-title").textContent = "欢迎回来，" + plan;
  $("welcome-sub").textContent = "这里是你的会员专属资料库。全部资料、工具和 Skill 都整理在这里，每个资料包都可以打开文件夹或下载 ZIP，随时回来都能找到。";
  var cats = {}; packs.forEach(function (p) { cats[p.category] = 1; });
  var zip = packs.filter(function (p) { return p.zip; }).length;
  var rec = packs.filter(function (p) { return p.recent; }).length;
  var tools = packs.filter(isTool).length;
  var items = [["资料包", packs.length], ["分类", Object.keys(cats).length], ["附 ZIP 下载", zip], ["工具与 Skill", tools]];
  if (rec) items.push(["最新上新", rec]);
  $("welcome-stats").innerHTML = items.map(function (x) { return "<div><small>" + x[0] + "</small><b>" + x[1] + "</b></div>"; }).join("");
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
  if (!s.active) $("no-access-text").textContent = (STATE_TEXT[s.state] || "这个邮箱目前没有有效的会员资格") + "。如果你刚刚购买或续费，请稍后点「刷新」；如有疑问请联系令狐（gifsaint@gmail.com）。";
  $("library").hidden = !s.active;
  if (!s.active) { packs = []; $("lib-sections").innerHTML = ""; $("lib-pills").innerHTML = ""; }
  renderWelcome();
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
  if (r.status === 200 && r.data.packs) { status = r.data; renderStatus(); packs = r.data.packs; renderWelcome(); renderPills(); renderPacks(); }
  else if (r.status === 401) { await sb.auth.signOut({ scope: "local" }); }
  else { packs = []; status = r.data && r.data.state ? r.data : status; renderStatus(); }
}

function cats() { var c = []; packs.forEach(function (p) { if (c.indexOf(p.category) < 0) c.push(p.category); }); return c; }
function renderPills() {
  var h = '<button type="button" data-cat="all"' + (lib.cat === "all" ? ' class="on"' : "") + ">全部 " + packs.length + "</button>";
  var rec = packs.filter(function (p) { return p.recent; }).length;
  if (rec) h += '<button type="button" data-cat="__new__"' + (lib.cat === "__new__" ? ' class="on"' : "") + ">最新上新 " + rec + "</button>";
  var tools = packs.filter(isTool).length;
  if (tools) h += '<button type="button" data-cat="' + TOOLS + '"' + (lib.cat === TOOLS ? ' class="on"' : "") + ">工具与 Skill " + tools + "</button>";
  cats().forEach(function (c) { var n = packs.filter(function (p) { return p.category === c; }).length; h += '<button type="button" data-cat="' + esc(c) + '"' + (lib.cat === c ? ' class="on"' : "") + ">" + esc(c) + " " + n + "</button>"; });
  $("lib-pills").innerHTML = h;
}

function card(p, markNew) {
  var acts = "";
  if (p.folder) acts += '<a class="rb pri" href="' + esc(p.folder) + '" target="_blank" rel="noopener noreferrer">打开文件夹</a>';
  if (p.zip) acts += '<a class="rb" href="' + esc(p.zip) + '" target="_blank" rel="noopener noreferrer">下载 ZIP</a>';
  return '<article class="pk' + (markNew ? " new" : "") + '"><div class="pk-top"><span class="tag">' + esc(p.category) + "</span>" + (markNew ? '<span class="tag new">新上</span>' : "") + (p.featured ? '<span class="tag">精选</span>' : "") + (p.free ? '<span class="tag free">免费体验</span>' : "") + '<span class="tag">' + esc(p.date) + '</span></div><h3>' + esc(p.title) + "</h3><p>" + esc(p.description) + '</p><div class="pk-foot"><span class="fmt">' + esc(p.format) + '</span><div class="acts">' + acts + "</div></div></article>";
}
function section(title, list, opts) {
  opts = opts || {};
  if (!list.length) return "";
  return '<section class="sec' + (opts.isNew ? " new" : "") + '"><div class="sec-h"><h2>' + esc(title) + '</h2><span class="n">' + list.length + " 套</span>" + (opts.desc ? '<span class="d">' + esc(opts.desc) + "</span>" : "") + '</div><div class="grid">' + list.map(function (p) { return card(p, !!p.recent); }).join("") + "</div></section>";
}
function matches(p, q) { return !q || (p.title + " " + p.description + " " + p.category).toLowerCase().indexOf(q) >= 0; }

function renderPacks() {
  var q = lib.q.toLowerCase();
  var list = packs.filter(function (p) {
    if (!matches(p, q)) return false;
    if (lib.cat === "all") return true;
    if (lib.cat === "__new__") return !!p.recent;
    if (lib.cat === TOOLS) return isTool(p);
    return p.category === lib.cat;
  });
  $("lib-count").textContent = "共 " + list.length + " 套" + (list.length !== packs.length ? "（全部 " + packs.length + " 套）" : "");
  if (!list.length) { $("lib-sections").innerHTML = '<div class="grid"><div class="empty">没有找到匹配的资料包</div></div>'; return; }
  var html = "";
  if (lib.cat === "all" && !q) {
    var rec = recentPacks();
    html += section("最新上新", rec, { isNew: true, desc: "最近加入会员资料库的资料包" });
    cats().forEach(function (c) { html += section(c, packs.filter(function (p) { return p.category === c; })); });
  } else if (lib.cat === "__new__") {
    var ids = list.map(function (p) { return p.id; });
    html += section("最新上新", recentPacks().filter(function (p) { return ids.indexOf(p.id) >= 0; }), { isNew: true });
  } else if (lib.cat === TOOLS) {
    html += section("工具与 Skill", list, { desc: "可以直接拿来用的 AI 工具和 Skill" });
  } else if (lib.cat !== "all") {
    html += section(lib.cat, list);
  } else {
    html += section("搜索结果", list);
  }
  $("lib-sections").innerHTML = html;
}

var lastUid = null;
async function onSession(s) {
  var uid = s && s.user ? s.user.id : null;
  if (uid !== lastUid) clearLibraryDom(); // never show the previous member's data
  lastUid = uid;
  session = s;
  if (activationToken) return; // activation page takes priority over an existing session
  if (!s) { status = null; clearLibraryDom(); show("view-auth"); return; }
  show("view-member");
  await loadStatus();
}

async function setSessionFrom(s) {
  var res = await sb.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  return !res.error;
}

function bind() {
  $("form-login").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target; busy(f, true); msg("auth-msg", "正在登录…");
    var r;
    try { r = await api("password_login", { email: $("lg-email").value.trim(), password: $("lg-pass").value }); }
    catch (err) { busy(f, false); msg("auth-msg", "网络出错，请稍后再试。", "err"); return; }
    busy(f, false);
    if (r.status === 200 && r.data.session) {
      $("lg-pass").value = "";
      if (!(await setSessionFrom(r.data.session))) msg("auth-msg", "登录失败，请稍后再试。", "err");
      else msg("auth-msg", "");
    } else msg("auth-msg", r.data.message || "登录失败，请稍后再试。", "err");
  });
  $("btn-forgot").addEventListener("click", function () { var b = $("forgot-box"); b.hidden = !b.hidden; });
  Array.prototype.forEach.call(document.querySelectorAll("[data-toggle]"), function (b) {
    b.addEventListener("click", function () { var i = $(b.dataset.toggle); var showPw = i.type === "password"; i.type = showPw ? "text" : "password"; b.textContent = showPw ? "隐藏" : "显示"; });
  });

  $("form-activate").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target;
    var p1 = $("ac-pass").value, p2 = $("ac-pass2").value;
    if (p1.length < 8) return msg("act-msg", "密码至少 8 位。", "err");
    if (p1 !== p2) return msg("act-msg", "两次输入的密码不一样，请再检查一下。", "err");
    busy(f, true); msg("act-msg", "正在设置密码…");
    var r;
    try { r = await api("activation_set_password", { token: activationToken, password: p1 }); }
    catch (err) { busy(f, false); msg("act-msg", "网络出错，请稍后再试。", "err"); return; }
    busy(f, false);
    if (r.status === 200 && r.data.ok) {
      $("ac-pass").value = ""; $("ac-pass2").value = "";
      activationToken = "";
      history.replaceState(null, "", location.pathname);
      try { await sb.auth.signOut({ scope: "local" }); } catch (e2) {}
      if (r.data.session && (await setSessionFrom(r.data.session))) return;
      show("view-auth"); msg("auth-msg", r.data.message || "密码已设置，请用购买邮箱和密码登录。", "ok");
    } else {
      msg("act-msg", r.data.message || "设置失败，请稍后再试。", "err");
      if (r.status === 404) { $("act-body").hidden = true; activationToken = ""; }
    }
  });

  async function logout() {
    clearLibraryDom();
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
    session = null; status = null; lastUid = null;
    clearLibraryDom(); show("view-auth"); msg("auth-msg", "");
  }
  $("btn-logout").addEventListener("click", logout); $("logout-top").addEventListener("click", logout);
  $("btn-refresh").addEventListener("click", function () { loadStatus(); });
  $("lib-q").addEventListener("input", function (e) { lib.q = e.target.value.trim(); renderPacks(); });
  $("lib-pills").addEventListener("click", function (e) { var b = e.target.closest("[data-cat]"); if (!b) return; lib.cat = b.dataset.cat; renderPills(); renderPacks(); });
}

// Personal activation link: members/#activate=<token>. The token stays in the fragment (never sent to the web server).
function readActivationToken() {
  var m = (location.hash || "").match(/activate=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}
async function openActivation() {
  activationToken = readActivationToken();
  history.replaceState(null, "", location.pathname + location.search);
  show("view-activate");
  $("act-body").hidden = true;
  msg("act-msg", "正在检查链接…");
  var r;
  try { r = await api("activation_info", { token: activationToken }); }
  catch (e) { msg("act-msg", "网络出错，请稍后再试。", "err"); return; }
  if (r.status === 200 && r.data.ok) {
    $("act-email").textContent = r.data.email_masked || "";
    $("act-title").textContent = r.data.purpose === "reset" ? "重新设置你的会员密码" : "设置你的会员密码";
    $("act-body").hidden = false;
    msg("act-msg", "");
    $("ac-pass").focus();
  } else {
    activationToken = "";
    msg("act-msg", r.data.message || "这个激活链接无效、已使用或已过期。请联系令狐（gifsaint@gmail.com）重新获取。", "err");
  }
}

async function init() {
  if (!configured) { show("view-preparing"); return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  bind();
  sb.auth.onAuthStateChange(function (_evt, s) { setTimeout(function () { onSession(s); }, 0); });
  window.addEventListener("hashchange", function () { if (/activate=/.test(location.hash)) location.reload(); });
  if (readActivationToken()) { await openActivation(); return; }
  // Old email login links (#login_token=...) are no longer used.
  var oldLink = /login_token=/.test(location.hash || "");
  if (oldLink) history.replaceState(null, "", location.pathname + location.search);
  var r = await sb.auth.getSession();
  await onSession(r.data.session);
  if (oldLink && !r.data.session) msg("auth-msg", "旧的邮件登录链接已停用。请用购买邮箱和密码登录，或使用令狐发给你的专属激活链接。", "info");
}
init();
})();
