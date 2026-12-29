/* Public homepage catalog. Only sanitized metadata is loaded from member-api. */
(function () {
"use strict";
var root = document.getElementById("resources");
if (!root || !document.getElementById("pc-grid")) return;
var $ = function (id) { return document.getElementById(id); };
var grid = $("pc-grid"), filters = $("pc-filters"), input = $("pc-search"), clear = $("pc-clear");
var sort = $("pc-sort"), more = $("pc-more"), status = $("pc-status");
var CFG = window.LINGHU_MEMBERS || {};
var API = CFG.apiUrl || (CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/$/, "") + "/functions/v1/member-api" : "");
var NS = "http://www.w3.org/2000/svg";
// Phones start with fewer cards so the plans below stay within reach.
var PHONE = !!(window.matchMedia && window.matchMedia("(max-width: 640px)").matches);
var LIMIT = PHONE ? 6 : 12;
var packs = [], loaded = false, loading = false;
var state = { q: "", filter: "all", category: "", tool: "", toolsOpen: false, expanded: false, sort: "explore" };
var PG = window.LinghuPackGuide || null;
var toolBar = $("pc-tools");
var TOOL_LIMIT = PHONE ? 7 : 10;
var dialog = null, current = null, returnFocus = null, viewed = new Set();

var THEMES = {
  "AI 智能体与工具": { c: "34,229,223", code: "AGENT", icon: ["M8 8h8v8H8z", "M5 5h14v14H5z", "M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"] },
  "一本书一把神器": { c: "183,156,255", code: "BOOK", icon: ["M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1z", "M12 6v14", "M6 9h3M15 9h3"] },
  "人类作弊器": { c: "74,222,128", code: "HUMAN+", icon: ["M13 2 4 14h7l-1 8 10-13h-7l0-7z"] },
  "知识管理与认知": { c: "96,165,250", code: "KNOWLEDGE", icon: ["M12 3a3 3 0 1 0 0 .01", "M5 18a3 3 0 1 0 0 .01", "M19 18a3 3 0 1 0 0 .01", "M10.5 6 6.5 15M13.5 6l4 9M8 18h8"] },
  "一人公司与商业": { c: "251,146,60", code: "BUSINESS", icon: ["M3 8h18v12H3z", "M9 8V5h6v3", "M3 13h18M11 12h2v3h-2z"] },
  "视觉与视频流": { c: "244,114,208", code: "VISUAL", icon: ["M3 5h18v14H3z", "M10 9l5 3-5 3z", "M3 9h3M3 15h3M18 9h3M18 15h3"] },
  "投资研究": { c: "245,196,81", code: "INVEST", icon: ["M3 3v18h18", "M6 16l5-5 4 3 6-8", "M16 6h5v5"] }
};
// Category names were converted to Traditional Chinese in the database.
[["AI 智能體與工具", "AI 智能体与工具"], ["一本書一把神器", "一本书一把神器"], ["人類作弊器", "人类作弊器"],
 ["知識管理與認知", "知识管理与认知"], ["一人公司與商業", "一人公司与商业"], ["視覺與視頻流", "视觉与视频流"],
 ["投資研究", "投资研究"]].forEach(function (a) { THEMES[a[0]] = THEMES[a[1]]; });
var FALLBACK = { c: "103,232,249", code: "LAB", icon: ["M12 2 3 7v10l9 5 9-5V7z", "M3 7l9 5 9-5M12 12v10"] };
var LOCK = ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4", "M12 15v2"];
var TAGS = [
  ["AI Skill", /skill/i], ["活体手册", /活体/], ["实战手册", /实战手册|作战手册|战术手册|使用指南/],
  ["提示词", /提示词|prompt|指令/i], ["作战卡", /作战卡|实操卡|操作卡|随身卡|自测卡|速查卡|排雷卡|体检卡/],
  ["Codex", /codex/i], ["Obsidian", /obsidian/i], ["PDF", /pdf/i], ["HTML", /html/i],
  ["口播稿", /口播稿/], ["讲义", /讲义/], ["起手包", /起手包/], ["研究报告", /研究报告|分析报告/]
];

var freeLinks = new Map();
try {
  var freeData = $("pc-free-data");
  JSON.parse(freeData ? freeData.textContent : "[]").forEach(function (f) { freeLinks.set(f.slug, f); });
} catch (e) { /* free links are optional */ }

function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
function svg(paths, cls) {
  var s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("focusable", "false");
  s.setAttribute("class", cls || "pc-icon");
  paths.forEach(function (d) {
    var p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    s.appendChild(p);
  });
  return s;
}
function theme(cat) { return Object.prototype.hasOwnProperty.call(THEMES, cat) ? THEMES[cat] : FALLBACK; }
function paint(n, cat) { n.style.setProperty("--pc", theme(cat).c); return n; }
function track(name, params) { try { if (typeof window.gtag === "function") window.gtag("event", name, params || {}); } catch (e) {} }
function str(v) { return v == null ? "" : String(v); }
function safeFree(url) {
  try {
    var u = new URL(str(url));
    return u.protocol === "https:" && u.hostname === "drive.google.com" && !u.username && !u.password ? u.href : "";
  } catch (e) { return ""; }
}
function tagsOf(p) {
  var text = str(p.title) + " " + str(p.description);
  var out = [];
  TAGS.forEach(function (t) { if (t[1].test(text)) out.push(t[0]); });
  if (/zip/i.test(str(p.format))) out.push("ZIP");
  return out;
}
function zh(s) { return window.LinghuZh ? window.LinghuZh.fold(s) : s; }
function norm(s) { return zh(str(s).normalize("NFKC").toLowerCase()); }
function terms() { return norm(state.q).split(/\s+/).filter(Boolean); }
function matchesQuery(p) {
  var hay = norm([p.title, p.description, p.category, p.format, tagsOf(p).join(" "), toolsOf(p).join(" "), PG ? toolsOf(p).map(PG.tagKey).join(" ") : ""].join(" "));
  return terms().every(function (t) { return hay.indexOf(t) >= 0; });
}
function toolsOf(p) { return p.tool_tags || []; }
function inFilter(p) {
  if (state.tool && PG && !PG.hasTag(p, state.tool)) return false;
  if (state.filter === "free") return p.is_free === true;
  if (state.filter === "featured") return p.featured === true;
  if (state.filter === "category") return p.category === state.category;
  return true;
}
function newest(a, b) {
  return str(b.pack_date).localeCompare(str(a.pack_date)) || (Number(b.sort_order) || 0) - (Number(a.sort_order) || 0);
}
function categories() {
  var m = new Map();
  packs.forEach(function (p) { m.set(p.category, (m.get(p.category) || 0) + 1); });
  var order = Object.keys(THEMES).slice(0, 7).map(function (k) { return THEMES[k]; });
  return Array.from(m.keys()).sort(function (a, b) {
    var ai = order.indexOf(theme(a)), bi = order.indexOf(theme(b));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || m.get(b) - m.get(a);
  }).map(function (c) { return { name: c, count: m.get(c) }; });
}
function sorted(list) {
  var out = list.slice().sort(newest);
  if (state.sort === "newest") return out;
  if (state.sort === "featured") return out.sort(function (a, b) { return Number(b.featured) - Number(a.featured) || newest(a, b); });
  if (state.filter !== "all" || state.q || state.tool) return out;
  // Interleave categories so the first view shows the breadth of the library.
  var groups = categories().map(function (c) { return out.filter(function (p) { return p.category === c.name; }); });
  var mixed = [];
  for (var i = 0; mixed.length < out.length; i++) {
    groups.forEach(function (g) { if (g[i]) mixed.push(g[i]); });
  }
  return mixed;
}
function results() { return sorted(packs.filter(function (p) { return inFilter(p) && matchesQuery(p); })); }

function highlight(node, text) {
  text = str(text);
  var ts = terms();
  if (!ts.length) { node.textContent = text; return node; }
  var lower = zh(text.toLowerCase());
  var ranges = [];
  ts.forEach(function (t) {
    var at = 0, idx;
    while ((idx = lower.indexOf(t, at)) >= 0) { ranges.push([idx, idx + t.length]); at = idx + t.length; }
  });
  if (!ranges.length) { node.textContent = text; return node; }
  ranges.sort(function (a, b) { return a[0] - b[0]; });
  var merged = [];
  ranges.forEach(function (r) {
    var last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push(r.slice());
  });
  var pos = 0;
  merged.forEach(function (r) {
    if (r[0] > pos) node.appendChild(document.createTextNode(text.slice(pos, r[0])));
    node.appendChild(el("mark", "", text.slice(r[0], r[1])));
    pos = r[1];
  });
  if (pos < text.length) node.appendChild(document.createTextNode(text.slice(pos)));
  return node;
}
function categoryPill(p) {
  var c = el("span", "pc-cat");
  c.appendChild(svg(theme(p.category).icon));
  c.appendChild(el("span", "", p.category));
  return c;
}
function accessBadge(p) {
  return el("span", "pc-access " + (p.is_free ? "is-free" : "is-locked"), p.is_free ? "✨ 免费体验" : "🔒 会员解锁");
}
function versionBadge(p) {
  var label = PG && PG.versionLabel ? PG.versionLabel(p) : "";
  return label ? el("span", "pg-ver", label) : null;
}
function number(p) {
  var n = Number(p.sort_order);
  if (!Number.isFinite(n) || n <= 0) n = packs.indexOf(p) + 1;
  return String(n).padStart(2, "0");
}

function card(p) {
  var b = paint(el("button", "pc-card"), p.category);
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("data-slug", str(p.slug || p.id));
  b.setAttribute("data-category", p.category);

  var art = el("span", "pc-art");
  var top = el("span", "pc-card-top");
  top.appendChild(categoryPill(p));
  top.appendChild(accessBadge(p));
  art.appendChild(top);

  var scene = el("span", "pc-scene");
  scene.setAttribute("aria-hidden", "true");
  scene.appendChild(el("span", "pc-orbit pc-orbit-a"));
  scene.appendChild(el("span", "pc-orbit pc-orbit-b"));
  scene.appendChild(el("span", "pc-orbit pc-orbit-c"));
  var core = el("span", "pc-core");
  core.appendChild(svg(theme(p.category).icon));
  scene.appendChild(core);
  art.appendChild(scene);

  var serial = el("span", "pc-serial");
  serial.setAttribute("aria-hidden", "true");
  serial.appendChild(el("small", "", theme(p.category).code + " // PACK"));
  serial.appendChild(el("b", "", number(p)));
  art.appendChild(serial);
  if (p.featured) art.appendChild(el("span", "pc-featured", "★ 精选"));
  b.appendChild(art);

  var body = el("span", "pc-body");
  var ver = versionBadge(p);
  if (ver) body.appendChild(ver);
  var title = highlight(el("span", "pc-title"), p.title);
  body.appendChild(title);
  body.appendChild(highlight(el("span", "pc-desc"), p.description || "点击查看这套资料的详细信息。"));
  var tools = toolsOf(p);
  if (tools.length) {
    var toolRow = el("span", "pc-tags pg-tools");
    toolRow.setAttribute("aria-label", "适用工具");
    var shownTools = tools.slice(0, 4);
    if (state.tool && !shownTools.some(function (t) { return PG.tagKey(t) === state.tool; })) {
      var hit = tools.find(function (t) { return PG.tagKey(t) === state.tool; });
      if (hit) shownTools = [hit].concat(shownTools.slice(0, 3));
    }
    shownTools.forEach(function (t) { toolRow.appendChild(el("span", "pg-tool", t)); });
    if (tools.length > shownTools.length) toolRow.appendChild(el("span", "pc-tool-more", "+" + (tools.length - shownTools.length)));
    body.appendChild(toolRow);
  } else {
    var tagRow = el("span", "pc-tags");
    tagsOf(p).slice(0, 3).forEach(function (t) { tagRow.appendChild(el("span", "pc-tag", t)); });
    body.appendChild(tagRow);
  }

  var foot = el("span", "pc-foot");
  foot.appendChild(el("span", "pc-date", str(p.pack_date)));
  foot.appendChild(el("span", "pc-cue", viewed.has(p.id || p.slug) ? "再看一次能干什么 →" : "点击查看能干什么 →"));
  body.appendChild(foot);
  b.appendChild(body);

  b.addEventListener("pointermove", function (e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    var r = b.getBoundingClientRect();
    b.style.setProperty("--mx", (e.clientX - r.left) + "px");
    b.style.setProperty("--my", (e.clientY - r.top) + "px");
  });
  b.addEventListener("click", function () { openPreview(p, b); });
  return b;
}

function selectFilter(type, category) {
  state.filter = type;
  state.category = category || "";
  state.expanded = false;
  render();
}
function pill(type, category, label, count) {
  var b = el("button", "pc-pill" + (type === "free" ? " pc-pill-free" : ""));
  b.type = "button";
  var active = state.filter === type && (type !== "category" || state.category === category);
  b.setAttribute("aria-pressed", String(active));
  b.setAttribute("data-filter", type);
  if (type === "category") {
    b.setAttribute("data-category", category);
    paint(b, category);
    b.appendChild(svg(theme(category).icon));
  } else if (type === "all") {
    b.appendChild(svg(["M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"]));
  } else if (type === "free") {
    b.appendChild(svg(["M4 11h16v10H4zM2 7h20v4H2zM12 7v14", "M12 7C8 7 6 5 7 3c2-1 5 2 5 4zm0 0c4 0 6-2 5-4-2-1-5 2-5 4z"]));
  } else {
    b.appendChild(svg(["m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"]));
  }
  b.appendChild(el("span", "", label));
  b.appendChild(el("span", "pc-n", count));
  b.addEventListener("click", function () {
    selectFilter(type, category);
    var next = Array.from(filters.children).find(function (x) {
      return x.getAttribute("data-filter") === type && (type !== "category" || x.getAttribute("data-category") === category);
    });
    if (next) next.focus({ preventScroll: true });
  });
  return b;
}
function renderFilters() {
  var frag = document.createDocumentFragment();
  frag.appendChild(pill("all", "", "全部", packs.length));
  categories().forEach(function (c) { frag.appendChild(pill("category", c.name, c.name, c.count)); });
  var free = packs.filter(function (p) { return p.is_free; }).length;
  var feat = packs.filter(function (p) { return p.featured; }).length;
  if (free) frag.appendChild(pill("free", "", "免费体验", free));
  if (feat) frag.appendChild(pill("featured", "", "精选推荐", feat));
  filters.replaceChildren(frag);
}
function selectTool(key) {
  state.tool = state.tool === key ? "" : key;
  state.expanded = false;
  if (state.tool) track("filter_catalog_tool", { tool: state.tool });
  render();
}
function renderTools() {
  if (!toolBar) return;
  var all = PG ? PG.tagCounts(packs) : [];
  toolBar.hidden = !all.length;
  if (!all.length) { toolBar.replaceChildren(); return; }
  var frag = document.createDocumentFragment();
  frag.appendChild(el("span", "pg-filter-label", "TOOLS // 适用工具"));
  var shown = state.toolsOpen ? all : all.filter(function (t, i) { return i < TOOL_LIMIT || t.key === state.tool; });
  shown.forEach(function (t) {
    var b = el("button", "pg-tool", t.key);
    b.type = "button";
    b.setAttribute("data-tool", t.key);
    b.setAttribute("aria-pressed", String(state.tool === t.key));
    b.appendChild(el("i", "", t.count));
    b.addEventListener("click", function () {
      var left = toolBar.scrollLeft;
      selectTool(t.key);
      toolBar.scrollLeft = left;
      var next = Array.from(toolBar.children).find(function (x) { return x.getAttribute("data-tool") === t.key; });
      if (next) next.focus({ preventScroll: true });
    });
    frag.appendChild(b);
  });
  if (all.length > TOOL_LIMIT) {
    var toggle = el("button", "pc-tool-toggle", state.toolsOpen ? "收起" : "更多 +" + (all.length - shown.length));
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(state.toolsOpen));
    toggle.addEventListener("click", function () { state.toolsOpen = !state.toolsOpen; renderTools(); });
    frag.appendChild(toggle);
  }
  toolBar.replaceChildren(frag);
}
function renderSpectrum() {
  var box = $("pc-spectrum");
  var frag = document.createDocumentFragment();
  categories().forEach(function (c) {
    var s = paint(el("button", "pc-seg"), c.name);
    s.type = "button";
    s.style.flexGrow = String(c.count);
    s.title = c.name + " · " + c.count + " 套";
    s.setAttribute("aria-label", "筛选：" + c.name + "，" + c.count + " 套");
    s.setAttribute("aria-pressed", String(state.filter === "category" && state.category === c.name));
    s.addEventListener("click", function () {
      if (state.filter === "category" && state.category === c.name) selectFilter("all");
      else selectFilter("category", c.name);
    });
    frag.appendChild(s);
  });
  box.replaceChildren(frag);
}
function render() {
  if (!loaded) return;
  var list = results();
  var filtering = !!state.q || state.filter !== "all" || !!state.tool;
  var shown = filtering || state.expanded ? list : list.slice(0, LIMIT);
  renderFilters();
  renderTools();
  renderSpectrum();
  var frag = document.createDocumentFragment();
  shown.forEach(function (p, i) {
    var c = card(p);
    c.style.setProperty("--delay", Math.min(i, 11) * 25 + "ms");
    frag.appendChild(c);
  });
  if (!shown.length) {
    var empty = el("div", "pc-empty");
    empty.appendChild(svg(["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "m20 20-4-4"]));
    empty.appendChild(el("b", "", packs.length ? "没有找到匹配的资料包" : "资料包正在整理中"));
    empty.appendChild(el("p", "", packs.length ? "换个关键词，或清除筛选看看其他神器。" : "请稍后再来看看。"));
    if (packs.length) {
      var reset = el("button", "pc-secondary", "清除搜索与筛选");
      reset.type = "button";
      reset.addEventListener("click", resetAll);
      empty.appendChild(reset);
    }
    frag.appendChild(empty);
  }
  grid.replaceChildren(frag);
  clear.hidden = !input.value;
  if (filtering) {
    status.textContent = (state.q ? "搜索 “" + state.q + "” · " : "") + (state.tool ? "#" + state.tool + " · " : "") + "找到 " + list.length + " 套资料包";
  } else {
    status.textContent = "正在显示 " + shown.length + " / " + packs.length + " 套资料包";
  }
  $("pc-reset").hidden = !filtering;
  more.hidden = filtering || packs.length <= LIMIT;
  more.textContent = state.expanded ? "收起，只看前 " + LIMIT + " 套 ↑" : "展开查看全部 " + packs.length + " 套 ↓";
  more.setAttribute("aria-expanded", String(state.expanded));
}
function setQuery(v) {
  input.value = v;
  state.q = v.trim();
  clear.hidden = !input.value;
  render();
}
function resetAll() {
  state.filter = "all"; state.category = ""; state.tool = ""; state.expanded = false;
  setQuery("");
}

function closePreview(restore) {
  if (!dialog || !dialog.open) return;
  if (PG) PG.clear();
  dialog.close();
  document.body.classList.remove("pc-lock");
  current = null;
  if (restore !== false && returnFocus && returnFocus.isConnected) {
    try { returnFocus.focus({ preventScroll: true }); } catch (e) {}
  }
}
function link(cls, text, href, external) {
  var a = el("a", cls, text);
  a.href = href;
  if (external) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  return a;
}
function unlock(p) {
  var trigger = returnFocus;
  closePreview(false);
  track("click_catalog_unlock", { pack_slug: str(p.slug), pack_title: str(p.title), pack_category: str(p.category), source: "homepage_catalog" });
  if (window.LinghuMembership && typeof window.LinghuMembership.open === "function") {
    window.LinghuMembership.open(p.title, trigger);
  } else {
    location.hash = "#membership";
  }
}
function step(delta) {
  if (!current) return;
  var list = results();
  if (list.length < 2) list = packs;
  var i = list.indexOf(current);
  var next = list[(i + delta + list.length) % list.length];
  if (i < 0) next = list[0];
  fillPreview(next);
  dialog.scrollTop = 0;
}
function guideSection(p) {
  var tools = toolsOf(p), steps = p.usage_steps || [];
  var prompt = p.is_free && PG ? p.core_prompt : "";
  if (!tools.length && !steps.length && !prompt) return null;
  var box = el("section", "pc-guide");
  if (tools.length) {
    box.appendChild(el("h4", "", "适用工具 / 环境"));
    var row = el("div", "pg-tools");
    tools.forEach(function (t) {
      var b = el("button", "pg-tool", t);
      b.type = "button";
      b.title = "筛选支持 " + t + " 的资料包";
      b.addEventListener("click", function () {
        closePreview(false);
        state.tool = PG.tagKey(t); state.filter = "all"; state.category = "";
        setQuery("");
        $("pc-controls").scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
      });
      row.appendChild(b);
    });
    box.appendChild(row);
  }
  if (steps.length) {
    box.appendChild(el("h4", "", "3 步用法"));
    var ol = el("ol", "pg-steps");
    steps.forEach(function (s) { ol.appendChild(el("li", "", s)); });
    box.appendChild(ol);
  }
  if (prompt) {
    var wrap = el("div", "pc-copy-row");
    var btn = el("button", "pg-copy", "⧉ 一键复制核心 Prompt");
    btn.type = "button";
    btn.addEventListener("click", function () { PG.copyPrompt(btn, { text: prompt, hint: p.prompt_hint, id: p.slug, source: "homepage_catalog" }); });
    wrap.appendChild(btn);
    if (p.prompt_hint) wrap.appendChild(el("span", "pg-hint", p.prompt_hint));
    box.appendChild(wrap);
  }
  return box;
}
function fillPreview(p) {
  if (PG) PG.clear();
  current = p;
  viewed.add(p.id || p.slug);
  paint(dialog, p.category);
  var frag = document.createDocumentFragment();

  var head = el("div", "pc-modal-head");
  var close = el("button", "pc-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "关闭资料预览");
  close.addEventListener("click", function () { closePreview(true); });
  head.appendChild(close);
  var meta = el("div", "pc-modal-meta");
  meta.appendChild(categoryPill(p));
  meta.appendChild(accessBadge(p));
  var ver = versionBadge(p);
  if (ver) meta.appendChild(ver);
  head.appendChild(meta);
  var titleRow = el("div", "pc-modal-title-row");
  var emblem = el("div", "pc-modal-emblem");
  emblem.appendChild(svg(theme(p.category).icon));
  titleRow.appendChild(emblem);
  var titles = el("div", "pc-modal-titles");
  titles.appendChild(el("div", "pc-modal-kicker", theme(p.category).code + " // PACK " + number(p)));
  var h = el("h3", "", p.title);
  h.id = "pc-modal-title";
  titles.appendChild(h);
  titleRow.appendChild(titles);
  head.appendChild(titleRow);
  frag.appendChild(head);

  var body = el("div", "pc-modal-body");
  body.appendChild(el("h4", "", "这套资料能帮你解决什么 · 包含内容"));
  var desc = el("p", "pc-modal-desc", p.description || "暂无详细介绍。");
  desc.id = "pc-modal-desc";
  body.appendChild(desc);
  var tags = el("div", "pc-modal-tags");
  tagsOf(p).forEach(function (t) { tags.appendChild(el("span", "pc-tag", t)); });
  if (tags.childNodes.length) body.appendChild(tags);
  var guide = guideSection(p);
  if (guide) body.appendChild(guide);

  var facts = el("dl", "pc-facts");
  [["交付形式", p.format || "资料包"], ["资料日期", p.pack_date || "—"], ["领取方式", p.is_free ? "免费体验" : "所有有效会员"]].forEach(function (f) {
    var d = el("div");
    d.appendChild(el("dt", "", f[0]));
    d.appendChild(el("dd", "", f[1]));
    facts.appendChild(d);
  });
  body.appendChild(facts);

  var vault = el("div", "pc-vault" + (p.is_free ? " is-free" : ""));
  var vaultTop = el("div", "pc-vault-top");
  var lock = el("span", "pc-vault-lock");
  lock.appendChild(svg(p.is_free ? ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 7.5-2", "m9 16 2 2 4-4"] : LOCK));
  var vt = el("div");
  vt.appendChild(el("small", "", p.is_free ? "FREE ACCESS // UNLOCKED" : "MEMBER VAULT // LOCKED"));
  vt.appendChild(el("b", "", p.is_free ? "✨ 免费体验交付包 · 无需加入会员" : "🔒 会员专属交付包 · 登录后一键直达云盘领取"));
  vaultTop.appendChild(lock); vaultTop.appendChild(vt);
  vault.appendChild(vaultTop);

  var files = el("div", "pc-vault-files");
  var fileTags = tagsOf(p).slice(0, 3);
  if (!fileTags.length) fileTags = [p.format || "交付资料"];
  fileTags.forEach(function (t) {
    var f = el("div", "pc-vault-file");
    f.appendChild(svg(["M6 2h8l5 5v15H6z", "M14 2v6h5", "M9 13h7M9 17h5"]));
    f.appendChild(el("span", "", t));
    f.appendChild(el("i", "", p.is_free ? "FREE" : "LOCKED"));
    files.appendChild(f);
  });
  vault.appendChild(files);
  body.appendChild(vault);

  var actions = el("div", "pc-modal-actions");
  if (p.is_free) {
    var f = freeLinks.get(p.slug) || {};
    var folder = safeFree(f.folder), zip = safeFree(f.zip);
    [[folder, zip ? "免费在线浏览 →" : "免费打开资料包 →"], [zip, "免费下载 ZIP →"]].forEach(function (item, i) {
      if (!item[0]) return;
      var a = link(i === 0 || !folder ? "pc-primary pc-primary-free" : "pc-secondary", item[1], item[0], true);
      a.addEventListener("click", function () {
        track("click_free_pack", { pack_title: str(p.title), pack_slug: str(p.slug), link_text: item[1], source: "homepage_catalog" });
      });
      actions.appendChild(a);
    });
    if (!folder && !zip) actions.appendChild(link("pc-primary pc-primary-free", "去免费新手包领取 →", "#free-starter"));
  }
  var join = el("button", p.is_free ? "pc-secondary pc-unlock" : "pc-primary pc-unlock", "加入令狐复利社 · 立即解锁全部 " + packs.length + "+ 套");
  join.type = "button";
  join.addEventListener("click", function () { unlock(p); });
  actions.appendChild(join);
  var member = link("pc-member-link", "已是会员？去会员区直接领 →", "members/");
  member.addEventListener("click", function () { track("click_catalog_member_login", { pack_slug: str(p.slug) }); });
  actions.appendChild(member);
  body.appendChild(actions);

  if (packs.length > 1) {
    var nav = el("div", "pc-modal-nav");
    var prev = el("button", "", "← 上一套");
    var next = el("button", "", "下一套 →");
    prev.type = next.type = "button";
    prev.addEventListener("click", function () { step(-1); var x = dialog.querySelector(".pc-prev"); if (x) x.focus({ preventScroll: true }); });
    next.addEventListener("click", function () { step(1); var x = dialog.querySelector(".pc-next"); if (x) x.focus({ preventScroll: true }); });
    prev.className = "pc-prev"; next.className = "pc-next";
    var list = results();
    if (list.indexOf(p) < 0) list = packs;
    nav.appendChild(prev);
    nav.appendChild(el("span", "", (list.indexOf(p) + 1) + " / " + list.length));
    nav.appendChild(next);
    body.appendChild(nav);
  }
  frag.appendChild(body);
  dialog.replaceChildren(frag);
  track("open_catalog_preview", { pack_slug: str(p.slug), pack_title: str(p.title), pack_category: str(p.category), is_free: p.is_free === true });
}
function ensureDialog() {
  if (dialog) return;
  dialog = el("dialog", "pc-dialog");
  dialog.id = "pc-dialog";
  dialog.setAttribute("aria-labelledby", "pc-modal-title");
  dialog.setAttribute("aria-describedby", "pc-modal-desc");
  document.body.appendChild(dialog);
  var downOnBackdrop = false;
  function outside(e) {
    if (e.target !== dialog) return false;
    var r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }
  dialog.addEventListener("pointerdown", function (e) { downOnBackdrop = outside(e); });
  dialog.addEventListener("click", function (e) {
    if (downOnBackdrop && outside(e)) closePreview(true);
    downOnBackdrop = false;
  });
  dialog.addEventListener("cancel", function (e) { e.preventDefault(); closePreview(true); });
  dialog.addEventListener("close", function () {
    if (!dialog.open) document.body.classList.remove("pc-lock");
  });
  dialog.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePreview(true); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    }
  });
}
function openPreview(p, trigger) {
  ensureDialog();
  returnFocus = trigger || document.activeElement;
  fillPreview(p);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  document.body.classList.add("pc-lock");
  var close = dialog.querySelector(".pc-close");
  if (close) close.focus({ preventScroll: true });
}

function showError() {
  loaded = false;
  $("pc-count").textContent = "AI 实战军火库 · 持续更新";
  status.textContent = "";
  var box = el("div", "pc-empty");
  box.appendChild(el("b", "", "资料目录暂时没有加载成功"));
  box.appendChild(el("p", "", "请检查网络后重试，会员也可以直接进入会员区领取资料。"));
  var retry = el("button", "pc-secondary", "重新加载");
  retry.type = "button";
  retry.addEventListener("click", load);
  box.appendChild(retry);
  box.appendChild(link("pc-member-link", "已是会员？去会员区直接领 →", "members/"));
  grid.replaceChildren(box);
}

function load() {
  if (loading) return;
  if (!API || !CFG.supabaseAnonKey) { showError(); return; }
  loading = true;
  grid.setAttribute("aria-busy", "true");
  var ctrl = typeof AbortController === "function" ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 10000) : null;
  fetch(API.replace(/\/$/, "") + "/public-catalog", {
    method: "GET",
    headers: { apikey: CFG.supabaseAnonKey, Authorization: "Bearer " + CFG.supabaseAnonKey },
    cache: "no-store",
    signal: ctrl ? ctrl.signal : undefined
  }).then(function (r) {
    if (!r.ok) throw new Error("catalog " + r.status);
    return r.json();
  }).then(function (data) {
    if (!data || data.ok !== true || !Array.isArray(data.packs)) throw new Error("invalid catalog");
    packs = data.packs.filter(function (p) { return p && typeof p === "object"; }).map(function (p) {
      return {
        id: str(p.id), slug: str(p.slug), title: str(p.title) || "会员资料包",
        category: str(p.category) || "其他", description: str(p.description), format: str(p.format),
        pack_date: str(p.pack_date), featured: p.featured === true, is_free: p.is_free === true,
        sort_order: Number(p.sort_order) || 0, updated_at: str(p.updated_at),
        pack_version: str(p.pack_version), pack_updated_on: str(p.pack_updated_on),
        tool_tags: PG ? PG.list(p.tool_tags) : [], usage_steps: PG ? PG.list(p.usage_steps) : [],
        core_prompt: p.is_free === true && typeof p.core_prompt === "string" ? p.core_prompt : "",
        prompt_hint: p.is_free === true ? str(p.prompt_hint) : ""
      };
    });
    loaded = true;
    var free = packs.filter(function (p) { return p.is_free; }).length;
    $("pc-count").textContent = "AI 实战军火库 · 已收录 " + packs.length + " 套交付包 · 持续更新";
    $("pc-total").textContent = String(packs.length);
    $("pc-stats").textContent = categories().length + " 大分类 · " + free + " 套免费体验";
    var navCount = $("pc-nav-count");
    if (navCount) navCount.textContent = String(packs.length);
    document.querySelectorAll("[data-pc-total]").forEach(function (n) { n.textContent = String(packs.length); });
    document.querySelectorAll("[data-pc-locked]").forEach(function (n) { n.textContent = String(packs.length - free); });
    document.querySelectorAll("[data-pc-free]").forEach(function (n) { n.textContent = String(free); });
    window.LinghuCatalogCount = { total: packs.length, free: free };
    $("pc-random").disabled = !packs.length;
    render();
  }).catch(showError).then(function () {
    if (timer) clearTimeout(timer);
    loading = false;
    grid.setAttribute("aria-busy", "false");
  });
}

input.addEventListener("input", function () { state.q = input.value.trim(); clear.hidden = !input.value; render(); });
input.addEventListener("compositionend", function () { state.q = input.value.trim(); render(); });
clear.addEventListener("click", function () { setQuery(""); input.focus(); });
sort.addEventListener("change", function () { state.sort = sort.value; render(); });
$("pc-reset").addEventListener("click", resetAll);
more.addEventListener("click", function () {
  state.expanded = !state.expanded;
  render();
  if (!state.expanded) $("pc-controls").scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
});
function reduced() { return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
$("pc-random").addEventListener("click", function () {
  var list = results();
  if (!list.length) list = packs;
  if (!list.length) return;
  var unseen = list.filter(function (p) { return !viewed.has(p.id || p.slug); });
  var pool = unseen.length ? unseen : list;
  var p = pool[Math.floor(Math.random() * pool.length)];
  track("click_catalog_random", { pack_slug: str(p.slug) });
  openPreview(p, $("pc-random"));
});
document.addEventListener("click", function (e) {
  var t = e.target.closest && e.target.closest("[data-free-filter]");
  if (!t) return;
  state.q = ""; input.value = ""; state.tool = "";
  selectFilter("free");
  root.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
});

// Preserve the existing top-of-page search integration.
var globalSearch = $("q"), lastGlobal = "";
function syncGlobal() {
  var v = globalSearch ? globalSearch.value.trim() : "";
  if (v === lastGlobal) return;
  lastGlobal = v;
  setQuery(v);
}
if (globalSearch) {
  globalSearch.addEventListener("input", function () { setTimeout(syncGlobal, 100); });
  globalSearch.addEventListener("keydown", function () { setTimeout(syncGlobal, 0); });
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("[data-reset],[data-topic],[data-nav],[data-goto]")) setTimeout(syncGlobal, 120);
  });
}
load();
})();
