// Browser test for the homepage: links, billing period, search in both scripts, early access, popular videos, layout.
// The catalog is live and read-only; the early-access teaser is faked. Run: node tests/members/homepage_e2e_test.mjs
// Optional: PLAYWRIGHT_PACKAGE, CHROME_PATH, SCREENSHOT_DIR
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const { chromium } = createRequire(process.env.PLAYWRIGHT_PACKAGE || "/workspace/membership-work/package.json")("playwright");
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const SHOTS = process.env.SCREENSHOT_DIR || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".xml": "application/xml" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/linghu-hub/, "");
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" });
  res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port + "/linghu-hub/";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("  ✓ " + name); }
const iso = h => new Date(Date.now() + h * 3600e3).toISOString();
const teaser = [
  { id: "a", slug: "past", title: "已经公开的一期", status: "early_access", scheduled_public_at: iso(-2) },
  { id: "b", slug: "next", title: "明天公开的一期", status: "early_access", scheduled_public_at: iso(24) },
];

// The API only answers the production origin, so the browser gets one copy fetched here.
const cfg = fs.readFileSync(path.join(ROOT, "assets/member-config.js"), "utf8");
const API = cfg.match(/supabaseUrl: "([^"]+)"/)[1] + "/functions/v1/member-api/public-catalog";
const key = cfg.match(/supabaseAnonKey: "([^"]+)"/)[1];
const catalog = await (await fetch(API, { headers: { apikey: key, Authorization: "Bearer " + key, Origin: "https://gifsaint.github.io" }, signal: AbortSignal.timeout(20000) })).text();
assert(JSON.parse(catalog).packs.length > 0, "live catalog could not be read");
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };

async function open(viewport, items, init) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await context.route(/googletagmanager|google-analytics/, r => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
  await context.route(/member-api/, r => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const body = /early-access-teaser/.test(r.request().url()) ? JSON.stringify({ ok: true, early_access: items }) : catalog;
    return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body });
  });
  if (init) await page.addInitScript(init);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#pc-grid .pc-card", { timeout: 10000 });
  await page.waitForTimeout(500);
  return { context, page, errors };
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

try {
  console.log("desktop 1440");
  const { context, page, errors } = await open({ width: 1440, height: 900 }, teaser);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "desktop-top.png") });
  await check("no link points at the retired channel name", async () => {
    const hrefs = await page.$$eval("a[href*='youtube.com']", as => as.map(a => decodeURIComponent(a.href)));
    assert(!hrefs.some(h => h.includes("@令狐投资")));
    assert(hrefs.filter(h => h.includes("/channel/UC9YCrcL7kklr6c431YOG3gA")).length >= 3);
  });
  await check("monthly, yearly and lifetime buttons open the matching checkout", async () => {
    const got = await page.$$eval("[data-buy]", bs => bs.map(b => [b.dataset.buy, b.href]));
    assert(got.length >= 6);
    for (const [kind, href] of got) {
      const want = { monthly: "/l/rsidll?recurrence=monthly", yearly: "/l/rsidll?recurrence=yearly", lifetime: "/l/xaeolo" }[kind];
      assert(want && href.endsWith(want), kind + " " + href);
    }
  });
  const count = async q => { await page.fill("#pc-search", q); await page.waitForTimeout(250); return page.$$eval("#pc-grid .pc-card", c => c.length); };
  for (const [s, t] of [["知识库", "知識庫"], ["视频", "視頻"], ["孙子兵法", "孫子兵法"]]) {
    await check(`pack search: ${s} finds the same packs as ${t}`, async () => {
      const a = await count(s), b = await count(t);
      assert(a > 0 && a === b, a + " vs " + b);
    });
  }
  await check("highlight marks the original characters", async () => {
    await count("视频");
    const marks = await page.$$eval("#pc-grid mark", ms => ms.map(m => m.textContent));
    assert(marks.length && marks.every(m => ["视频", "視頻"].includes(m)), marks.join());
    await count("");
  });
  await check("top search: Enter goes to the packs when packs match", async () => {
    await page.fill("#q", "知识库");
    await page.press("#q", "Enter");
    await page.waitForTimeout(1400);
    const top = await page.$eval("#pc-controls", e => e.getBoundingClientRect().top);
    assert(top > -20 && top < 400, "top=" + top);
    await page.fill("#q", "");
    await page.waitForTimeout(300);
  });
  await check("early access: a released episode is gone, the next one stays", async () => {
    const text = await page.$eval("#early-access", e => e.textContent);
    assert(!text.includes("已经公开的一期") && text.includes("明天公开的一期"));
  });
  await check("every topic and workflow offered has videos", async () => {
    const keys = await page.$$eval("[data-goto]:not([hidden])", bs => bs.map(b => b.dataset.goto));
    assert(keys.length >= 1);
    for (const k of await page.$$eval("#tabs [data-topic]", bs => bs.map(b => b.dataset.topic))) {
      await page.click(`#tabs [data-topic="${k}"]`);
      assert(await page.$$eval("#grid .card", c => c.length) > 0, "empty topic " + k);
    }
    for (const k of keys) assert(await page.$(`#tabs [data-topic="${k}"]`), "workflow without topic " + k);
    await page.click('#tabs [data-topic="all"]');
  });
  await check("popular list is sorted by views and has no duplicates", async () => {
    const n = await page.$$eval(".popular-grid .vcard", as => as.map(a => Number(a.dataset.views)));
    assert(n.length >= 6 && n.every((v, i) => !i || v <= n[i - 1]));
    assert.equal(await page.$$eval("#popular li", l => l.length), 6);
    await page.evaluate(() => document.querySelector("#toggle-btn")?.click());
    const ids = await page.$$eval("#grid .card a.cover", as => as.map(a => a.href));
    assert.equal(new Set(ids).size, ids.length);
  });
  await check("order: offer, packs, tutorials, early access, free pack, plans, FAQ", async () => {
    const ys = await page.evaluate(() => ["resources", "tutorials", "early-access", "free-starter", "membership-plans", "faq"].map(id => document.getElementById(id).getBoundingClientRect().top));
    assert(ys.every((y, i) => !i || y > ys[i - 1]), ys.join());
    assert.match(await page.$eval(".hero-offer", e => e.textContent), /^\d+ 套能直接装进 AI 的工具，4 套免费$/);
  });
  await check("hero text stays inside the hero", async () => {
    for (const w of [861, 1000, 1200, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      const [box, txt] = await page.evaluate(() => [".hero", ".hero-txt"].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { t: r.top, b: r.bottom }; }));
      assert(txt.t >= box.t + 8 && txt.b <= box.b - 8, w + " " + JSON.stringify([box, txt]));
    }
  });
  await check("FAQ, privacy page, sitemap and icons are reachable", async () => {
    for (const p of ["privacy.html", "sitemap.xml", "assets/icon-48.png", "assets/icon-180.png", "assets/icon-192.png"]) assert.equal((await page.request.get(base + p)).status(), 200, p);
    assert((await page.$$("#faq details")).length >= 6);
  });
  await check("no script errors", () => assert.deepEqual(errors, []));
  if (SHOTS) {
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; document.getElementById("popular-h").scrollIntoView(); scrollBy(0, -120); });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(SHOTS, "desktop-popular.png") });
  }
  await context.close();

  await check("all episodes released: the static promo stays, nothing looks locked by mistake", async () => {
    const x = await open({ width: 1280, height: 800 }, [teaser[0]]);
    const text = await x.page.$eval("#early-access", e => e.textContent);
    assert(!text.includes("已经公开的一期") && text.trim().length > 20);
    await x.context.close();
  });
  await check("figures older than 14 days are not shown", async () => {
    const now = "Date.now=(o=>()=>o()+30*864e5)(Date.now.bind(Date))";
    const x = await open({ width: 1280, height: 800 }, [], now);
    assert.equal(await x.page.$$eval("[data-member-rating]:not([hidden])", e => e.length), 0);
    assert.equal(await x.page.$$eval("[data-seats-left]", e => e.map(s => s.textContent).join("")), "");
    await x.context.close();
  });

  await Promise.all([390, 640, 861, 900, 1024, 1080, 1180].map(async w => {
    const x = await open({ width: w, height: w < 600 ? 844 : 800 }, teaser);
    await check(`no sideways scroll at ${w}px`, async () => assert((await overflow(x.page)) <= 0, String(await overflow(x.page))));
    if (w === 390) {
      const at = await x.page.evaluate(() => Object.fromEntries(["resources", "tutorials", "early-access", "free-starter", "membership-plans", "faq"].map(id => [id, +((document.getElementById(id).getBoundingClientRect().top + scrollY) / 844).toFixed(1)]).concat([["total", +(document.documentElement.scrollHeight / 844).toFixed(1)]])));
      console.log("  phone screens from top:", JSON.stringify(at));
      await check("phone: pack catalog within 1.2 screens, tutorials right after it", () => assert(at["resources"] <= 1.2 && at["tutorials"] < at["early-access"]));
      if (SHOTS) {
        await x.page.screenshot({ path: path.join(SHOTS, "phone-top.png") });
        for (const id of ["early-access", "membership-plans", "faq"]) {
          await x.page.evaluate(i => { document.documentElement.style.scrollBehavior = "auto"; document.getElementById(i).scrollIntoView(); scrollBy(0, -150); }, id);
          await x.page.waitForTimeout(500);
          await x.page.screenshot({ path: path.join(SHOTS, `phone-${id}.png`) });
        }
      }
    }
    if (w === 1024 && SHOTS) await x.page.screenshot({ path: path.join(SHOTS, "w1024-top.png") });
    await x.context.close();
  }));
  console.log("\n" + passed + " passed");
} finally {
  await browser.close();
  server.close();
}
