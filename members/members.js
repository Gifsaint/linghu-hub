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
var PG = window.LinghuPackGuide || null;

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

var libraryGeneration = 0;

function clearEarlyAccess() {
  var box = $("ea-member-content"), sec = $("early-access");
  if (box) {
    Array.prototype.forEach.call(box.querySelectorAll("iframe"), function (f) { f.removeAttribute("src"); f.remove(); });
    box.replaceChildren();
  }
  if (sec) sec.hidden = true;
}
function eaHttps(v) {
  try { var u = new URL(String(v || "")); return u.protocol === "https:" && !u.username && !u.password ? u.href : ""; } catch (e) { return ""; }
}
function eaTime(v) {
  var d = v ? new Date(v) : null;
  if (!d || isNaN(d.getTime())) return "公开时间待公布";
  var p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
  return "公开时间 " + p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute + " (UTC+8)";
}
function eaGuide(text) {
  var re = /https:\/\/[^\s<>"'，。！？；、）】」』]+/g;
  var out = "", last = 0, m;
  while ((m = re.exec(text)) !== null) {
    out += esc(text.slice(last, m.index));
    var raw = m[0], tail = "";
    while (/[.,;:!?)\]]$/.test(raw)) { tail = raw.slice(-1) + tail; raw = raw.slice(0, -1); }
    var u = eaHttps(raw);
    out += u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(raw) + "</a>" + esc(tail) : esc(m[0]);
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}
function eaEpisode(item, i) {
  var id = /^[A-Za-z0-9_-]{11}$/.test(String(item.unlisted_youtube_id || "")) ? String(item.unlisted_youtube_id) : "";
  var watch = id ? "https://www.youtube.com/watch?v=" + id : "";
  var pack = eaHttps(item.delivery_pack_url);
  var guide = String(item.pinned_comment || "");
  var long = guide.length > 220 || guide.split("\n").length > 7;
  var title = String(item.title || "会员抢先看");
  var player = id
    ? '<div class="ea-player"><iframe src="https://www.youtube-nocookie.com/embed/' + esc(id) + '" title="' + esc(title) + '" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div><div class="ea-video-foot"><a class="rb" href="' + esc(watch) + '" target="_blank" rel="noopener noreferrer">在 YouTube 打开 ↗</a></div>'
    : '<div class="ea-empty">本期视频暂时无法播放，请稍后刷新。</div>';
  var delivery = '<div class="ea-delivery"><h4>当期交付资料包</h4>' +
    (pack ? '<p>会员专属，现在即可领取。</p><a class="btn gold" href="' + esc(pack) + '" target="_blank" rel="noopener noreferrer">' + esc(item.delivery_pack_title || "领取当期交付资料包") + "</a>"
          : '<p style="margin:5px 0 0">本期交付资料包稍后更新。</p>') + "</div>";
  var pinned = guide
    ? '<div class="ea-guide"><div class="ea-guide-head"><h4>📌 当期置顶整理</h4><button type="button" class="ea-small" data-ea-copy="' + i + '">复制全文</button></div>' +
      '<div class="ea-guide-text' + (long ? " collapsed" : "") + '" id="ea-guide-' + i + '">' + eaGuide(guide) + "</div>" +
      '<div class="ea-guide-foot">' + (long ? '<button type="button" class="ea-small" data-ea-expand="' + i + '" aria-expanded="false" aria-controls="ea-guide-' + i + '">展开全文</button>' : "") +
      '<span class="ea-copy-status" role="status"></span></div></div>'
    : '<div class="ea-guide"><h4>📌 当期置顶整理</h4><p class="ea-sub">本期置顶整理稍后更新。</p></div>';
  return '<article class="ea-episode"><div class="ea-episode-head"><div><h3>' + esc(title) + "</h3>" +
    (item.subtitle ? '<p class="ea-sub">' + esc(item.subtitle) + "</p>" : "") +
    '</div><span class="ea-schedule">' + esc(eaTime(item.scheduled_public_at)) + '</span></div><div class="ea-layout"><div>' + player +
    '</div><div class="ea-side">' + delivery + pinned + "</div></div></article>";
}
var earlyGuides = [];
function renderEarlyAccess(data) {
  clearEarlyAccess();
  earlyGuides = [];
  if (!session || !data || !data.active) return;
  var items = Array.isArray(data.early_access) ? data.early_access : [];
  var box = $("ea-member-content");
  if (data.early_access_error) {
    box.innerHTML = '<p class="ea-empty">抢先看内容暂时加载失败，请点「刷新」重试。</p>';
  } else if (!items.length) {
    box.innerHTML = '<p class="ea-empty">抢先看专区已开启：每期新片公开前，不公开专属链接、当期交付资料包和置顶整理都会第一时间出现在这里。</p>';
  } else {
    earlyGuides = items.map(function (x) { return String(x.pinned_comment || ""); });
    box.innerHTML = '<div class="ea-list">' + items.map(eaEpisode).join("") + "</div>";
  }
  $("early-access").hidden = false;
  if (location.hash === "#early-access" && !eaScrolled) {
    eaScrolled = true;
    $("early-access").scrollIntoView({ block: "start" });
  }
}
var eaScrolled = false;

$("ea-member-content").addEventListener("click", async function (e) {
  var ex = e.target.closest("[data-ea-expand]");
  if (ex) {
    var g = $("ea-guide-" + ex.getAttribute("data-ea-expand"));
    if (!g) return;
    var collapsed = g.classList.toggle("collapsed");
    ex.textContent = collapsed ? "展开全文" : "收起";
    ex.setAttribute("aria-expanded", collapsed ? "false" : "true");
    return;
  }
  var cp = e.target.closest("[data-ea-copy]");
  if (!cp || !session) return;
  var text = earlyGuides[Number(cp.getAttribute("data-ea-copy"))] || "";
  var note = cp.closest(".ea-guide").querySelector(".ea-copy-status");
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      cp.closest(".ea-guide").appendChild(ta); ta.select();
      var ok = document.execCommand("copy"); ta.remove();
      if (!ok) throw new Error("copy failed");
    }
    note.textContent = "已复制";
  } catch (err) { note.textContent = "复制失败，请手动选择文字复制。"; }
});

function clearGuideDom() {
  lib.tool = "";
  var bar = $("lib-tools");
  if (bar) { bar.innerHTML = ""; bar.hidden = true; }
  if (PG) PG.clear();
}
function clearLibraryDom() {
  libraryGeneration++;
  clearEarlyAccess(); earlyGuides = [];
  packs = []; lib = { q: "", cat: "all" };
  clearGuideDom();
  $("lib-sections").innerHTML = ""; $("lib-grid").innerHTML = ""; $("lib-pills").innerHTML = ""; $("lib-count").textContent = ""; $("lib-q").value = "";
  $("library").hidden = true;
  $("welcome-title").textContent = "欢迎回来"; $("welcome-sub").textContent = ""; $("welcome-stats").innerHTML = "";
  $("acct-email").textContent = ""; $("acct-detail").textContent = "";
  try { sessionStorage.removeItem(STORE_KEY); localStorage.removeItem(STORE_KEY); } catch (e) {}
}

function isTool(p) { return p.category === "AI 智能体与工具" || p.category === "AI 智能體與工具" || /skill|技能|工具/i.test(p.title || ""); }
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
  if (!s.active) { packs = []; clearGuideDom(); $("lib-sections").innerHTML = ""; $("lib-pills").innerHTML = ""; clearEarlyAccess(); earlyGuides = []; }
  renderWelcome();
}

async function loadStatus() {
  var gen = libraryGeneration;
  var r = await api("status");
  if (gen !== libraryGeneration) return;
  if (r.status === 401) { clearLibraryDom(); await sb.auth.signOut({ scope: "local" }); return; }
  status = r.data;
  renderStatus();
  if (status.active) await loadLibrary();
}
async function loadLibrary() {
  var gen = libraryGeneration;
  var r;
  try { r = await api("library"); }
  catch (err) {
    if (gen === libraryGeneration) { clearEarlyAccess(); earlyGuides = []; }
    throw err;
  }
  if (gen !== libraryGeneration || !session) return; // logged out or switched account while loading
  if (r.status === 200 && r.data.packs) { status = r.data; renderStatus(); packs = r.data.packs; renderWelcome(); renderPills(); renderPacks(); renderEarlyAccess(r.data); }
  else if (r.status === 401) { clearLibraryDom(); await sb.auth.signOut({ scope: "local" }); }
  else { clearEarlyAccess(); earlyGuides = []; packs = []; status = r.data && r.data.state ? r.data : status; renderStatus(); }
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
  renderTools();
}
function renderTools() {
  var bar = $("lib-tools");
  if (!bar) return;
  var all = PG ? PG.tagCounts(packs) : [];
  bar.hidden = !all.length;
  var left = bar.scrollLeft;
  var shown = lib.toolsOpen ? all : all.filter(function (t, i) { return i < 10 || t.key === lib.tool; });
  bar.innerHTML = all.length ? '<span class="pg-filter-label">TOOLS // 适用工具</span>' + shown.map(function (t) {
    return '<button type="button" class="pg-tool" data-tool="' + esc(t.key) + '" aria-pressed="' + (lib.tool === t.key) + '">' + esc(t.key) + "<i>" + t.count + "</i></button>";
  }).join("") + (all.length > 10 ? '<button type="button" class="pg-more" data-tools-more aria-expanded="' + !!lib.toolsOpen + '">' + (lib.toolsOpen ? "收起" : "更多 +" + (all.length - shown.length)) + "</button>" : "") : "";
  bar.scrollLeft = left;
}
function guideHtml(p) {
  if (!PG) return "";
  var tools = PG.list(p.tool_tags), steps = PG.list(p.usage_steps), h = "";
  if (tools.length) h += '<div class="pg-tools" aria-label="适用工具">' + tools.map(function (t) { return '<span class="pg-tool">' + esc(t) + "</span>"; }).join("") + "</div>";
  if (steps.length) h += '<details class="pk-steps"><summary>3 步用法</summary><ol class="pg-steps">' + steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol></details>";
  if (typeof p.core_prompt === "string" && p.core_prompt) {
    h += '<div class="pk-copy"><button type="button" class="pg-copy" data-copy="' + esc(p.id) + '">⧉ 一键复制核心 Prompt</button>' + (p.prompt_hint ? '<span class="pg-hint">' + esc(p.prompt_hint) + "</span>" : "") + "</div>";
  }
  return h;
}

function card(p, markNew) {
  var acts = "";
  if (p.folder) acts += '<a class="rb pri" href="' + esc(p.folder) + '" target="_blank" rel="noopener noreferrer">打开文件夹</a>';
  if (p.zip) acts += '<a class="rb" href="' + esc(p.zip) + '" target="_blank" rel="noopener noreferrer">下载 ZIP</a>';
  var ver = PG && PG.versionLabel ? PG.versionLabel(p) : "";
  return '<article class="pk' + (markNew ? " new" : "") + '"><div class="pk-top"><span class="tag">' + esc(p.category) + "</span>" + (markNew ? '<span class="tag new">新上</span>' : "") + (p.featured ? '<span class="tag">精选</span>' : "") + (p.free ? '<span class="tag free">免费体验</span>' : "") + '<span class="tag">' + esc(p.date) + '</span></div>' + (ver ? '<span class="pg-ver">' + esc(ver) + "</span>" : "") + '<h3>' + esc(p.title) + "</h3><p>" + esc(p.description) + "</p>" + guideHtml(p) + '<div class="pk-foot"><span class="fmt">' + esc(p.format) + '</span><div class="acts">' + acts + "</div></div></article>";
}
function section(title, list, opts) {
  opts = opts || {};
  if (!list.length) return "";
  return '<section class="sec' + (opts.isNew ? " new" : "") + '"><div class="sec-h"><h2>' + esc(title) + '</h2><span class="n">' + list.length + " 套</span>" + (opts.desc ? '<span class="d">' + esc(opts.desc) + "</span>" : "") + '</div><div class="grid">' + list.map(function (p) { return card(p, !!p.recent); }).join("") + "</div></section>";
}
function fold(s) { s = String(s).toLowerCase(); return window.LinghuZh ? window.LinghuZh.fold(s) : s; }
function matches(p, q) {
  if (lib.tool && PG && !PG.hasTag(p, lib.tool)) return false;
  var tools = PG ? PG.list(p.tool_tags) : [];
  return !q || fold(p.title + " " + p.description + " " + p.category + " " + tools.join(" ") + " " + tools.map(PG.tagKey).join(" ")).indexOf(q) >= 0;
}

function renderPacks() {
  var q = fold(lib.q);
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
  if (lib.cat === "all" && !q && !lib.tool) {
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
    html += section(q ? "搜索结果" : "适用 " + lib.tool, list);
  }
  $("lib-sections").innerHTML = html;
}

var lastUid = null;
var loggingOut = false;
async function onSession(s) {
  var uid = s && s.user ? s.user.id : null;
  if (loggingOut && s) return;
  if (uid !== lastUid) clearLibraryDom(); // never show the previous member's data
  lastUid = uid;
  session = s;
  if (activationToken) return; // activation page takes priority over an existing session
  if (!s) { status = null; clearLibraryDom(); show("view-auth"); openSelfFromLink(); return; }
  show("view-member");
  await loadStatus();
}

async function setSessionFrom(s) {
  var res = await sb.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  return !res.error;
}

// members/#license (the button on the Gumroad content page) opens the license key form right away.
var selfOffered = false, selfLinkDone = false;
function toggleSelf(open) {
  $("form-self").hidden = !open;
  $("btn-self").setAttribute("aria-expanded", String(open));
  if (open && !$("sa-email").value) $("sa-email").value = $("lg-email").value;
}
function openSelfFromLink() {
  if (selfLinkDone || !selfOffered || location.hash !== "#license" || $("view-auth").hidden) return;
  selfLinkDone = true;
  toggleSelf(true);
  $("self-act").scrollIntoView({ block: "start" });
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

  // Shown only while the backend offers it; without it the page works exactly as before.
  api("login_config").then(function (r) {
    selfOffered = r.status === 200 && r.data.self_activation === true;
    $("self-act").hidden = !selfOffered;
    openSelfFromLink();
  }).catch(function () {});
  $("btn-self").addEventListener("click", function () {
    var open = $("form-self").hidden;
    toggleSelf(open);
    if (open) $("sa-email").focus();
  });
  $("form-self").addEventListener("submit", async function (e) {
    e.preventDefault(); var f = e.target;
    if ($("sa-pass").value.length < 8) return msg("auth-msg", "密码至少 8 位。", "err");
    busy(f, true); msg("auth-msg", "正在向 Gumroad 核实…");
    var r;
    try { r = await api("self_activate", { email: $("sa-email").value.trim(), license_key: $("sa-key").value.trim(), password: $("sa-pass").value }); }
    catch (err) { busy(f, false); msg("auth-msg", "网络出错，请稍后再试。", "err"); return; }
    busy(f, false);
    if (r.status === 200 && r.data.ok) {
      $("sa-pass").value = ""; $("sa-key").value = "";
      if (r.data.session && (await setSessionFrom(r.data.session))) { msg("auth-msg", ""); return; }
      msg("auth-msg", r.data.message || "密码已设置，请用购买邮箱和密码登录。", "ok");
    } else {
      msg("auth-msg", r.data.message || "开通失败，请稍后再试。", r.status === 409 ? "info" : "err");
      if (r.status === 409) $("lg-email").value = $("sa-email").value.trim();
    }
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
    loggingOut = true;
    clearLibraryDom(); show("view-auth");
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
    session = null; status = null; lastUid = null;
    clearLibraryDom(); show("view-auth"); msg("auth-msg", "");
    loggingOut = false;
  }
  $("btn-logout").addEventListener("click", logout); $("logout-top").addEventListener("click", logout);
  $("btn-refresh").addEventListener("click", function () { loadStatus(); });
  $("lib-q").addEventListener("input", function (e) { lib.q = e.target.value.trim(); renderPacks(); });
  if ($("lib-tools")) $("lib-tools").addEventListener("click", function (e) {
    if (e.target.closest("[data-tools-more]")) { lib.toolsOpen = !lib.toolsOpen; renderTools(); return; }
    var b = e.target.closest("[data-tool]"); if (!b) return;
    var k = b.getAttribute("data-tool");
    lib.tool = lib.tool === k ? "" : k; renderTools(); renderPacks();
  });
  $("lib-sections").addEventListener("click", function (e) {
    var b = e.target.closest("[data-copy]");
    if (!b || !PG || !session || !status || !status.active) return;
    var id = b.getAttribute("data-copy");
    var p = packs.find(function (x) { return String(x.id) === id; });
    if (p) PG.copyPrompt(b, { text: p.core_prompt, hint: p.prompt_hint, id: p.id, source: "member_area" });
  });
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
  window.addEventListener("hashchange", function () {
    if (/activate=/.test(location.hash)) location.reload();
    else if (location.hash === "#license") { selfLinkDone = false; openSelfFromLink(); }
  });
  if (readActivationToken()) { await openActivation(); return; }
  // Old email login links (#login_token=...) are no longer used.
  var oldLink = /login_token=/.test(location.hash || "");
  if (oldLink) history.replaceState(null, "", location.pathname + location.search);
  var r = await sb.auth.getSession();
  await onSession(r.data.session);
  if (oldLink && !r.data.session) msg("auth-msg", "旧的邮件登录链接已停用。请用购买邮箱和密码登录。第一次登录，请用授权码开通，或打开令狐发给你的专属激活链接。", "info");
}
init();
})();
