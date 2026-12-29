// Browser tests for the pack upgrade badge. Fully mocked backend.
// Run: node tests/members/pack_version_e2e_test.mjs   (optional VERSION_FIXTURE=file SCREENSHOT_DIR=dir)
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_PACKAGE, import.meta.url, "/workspace/membership-work/package.json",
    "/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/package.json"].filter(Boolean);
  for (const c of candidates) {
    try { return createRequire(c)("playwright"); } catch { /* try next location */ }
  }
  throw new Error("Playwright not found; set PLAYWRIGHT_PACKAGE to a package.json that can resolve it.");
}
const { chromium } = loadPlaywright();
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const SHOTS = process.env.SCREENSHOT_DIR || "";
const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (!p.startsWith("/linghu-hub/")) { res.writeHead(404); return res.end(); }
  p = p.slice("/linghu-hub".length);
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
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const stub = 'window.supabase={createClient:function(){var s={access_token:"mock",user:{id:"u1",email:"member@example.com"}};var cb;' +
  'return {auth:{getSession:async function(){return {data:{session:s}}},onAuthStateChange:function(f){cb=f},setSession:async function(){return {}},' +
  'signOut:async function(){s=null;cb&&cb("SIGNED_OUT",null);return {}}}}}}';
const fixture = process.env.VERSION_FIXTURE ? JSON.parse(fs.readFileSync(process.env.VERSION_FIXTURE, "utf8")) : Array.from({ length: 16 }, (_, i) => ({
  slug: "mock-" + i, title: "测试资料包 " + String(i).padStart(2, "0"), category: i % 2 ? "AI 智能體與工具" : "投資研究", description: "介绍 " + i, format: "資料夾",
  pack_date: "2026-11-" + String(28 - i).padStart(2, "0"), featured: i === 3, is_free: i === 1, sort_order: 20 - i,
  tool_tags: ["Codex"], usage_steps: ["打开文件", "发送指令", "开始使用"],
  ...(i === 13 ? { pack_version: "v2.0", pack_updated_on: "2026-12-29" } : {}),
}));
const target = fixture.find((p) => p.pack_version);
const plain = fixture.find((p) => !p.pack_version);
const labelOf = (p) => p.pack_version + " · " + p.pack_updated_on + " 更新";
const label = labelOf(target);
const versioned = fixture.filter((p) => p.pack_version);
const bare = fixture.map(({ pack_version, pack_updated_on, ...p }) => p);
const partial = bare.map((p, i) => i === 0 ? { ...p, pack_version: "v3.0" } : i === 1 ? { ...p, pack_updated_on: "2026-12-29" } : i === 2 ? { ...p, pack_version: "<b>x</b>", pack_updated_on: "2026-12-29" } : p);
let data = fixture;
const pub = () => data.map(({ core_prompt, prompt_hint, recent, ...p }, i) => ({ id: "id" + i, updated_at: "", ...p, ...(p.is_free && core_prompt ? { core_prompt, prompt_hint } : {}) }));
const lib = () => data.map((p) => ({ id: p.slug, title: p.title, category: p.category, description: p.description, format: p.format, date: p.pack_date,
  featured: p.featured, free: p.is_free, recent: !!p.recent, folder: "https://example.com/folder", tool_tags: p.tool_tags, usage_steps: p.usage_steps,
  ...(p.core_prompt ? { core_prompt: p.core_prompt, prompt_hint: p.prompt_hint } : {}),
  ...(p.pack_version ? { pack_version: p.pack_version } : {}), ...(p.pack_updated_on ? { pack_updated_on: p.pack_updated_on } : {}) }));
try {
  for (const vp of [{ name: "desktop", width: 1440, height: 960 }, { name: "mobile", width: 390, height: 844 }, { name: "mobile375", width: 375, height: 812 }]) {
    console.log(vp.name);
    const mobile = vp.name.startsWith("mobile");
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };
    await ctx.route("**/*", (route) => {
      const req = route.request(), u = new URL(req.url());
      if (u.hostname === "127.0.0.1") return route.continue();
      if (u.hostname === "cdn.jsdelivr.net") return route.fulfill({ contentType: "application/javascript", body: stub });
      if (u.hostname.endsWith("supabase.co")) {
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const body = u.pathname.endsWith("/public-catalog") ? { ok: true, count: data.length, packs: pub() }
          : u.pathname.endsWith("/early-access-teaser") ? { ok: true, early_access: [] }
          : { ok: true, active: true, plan: "lifetime", state: "active", packs: lib(), early_access: [] };
        return route.fulfill({ headers: cors, contentType: "application/json", body: JSON.stringify(body) });
      }
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const tap = (loc) => (mobile ? loc.tap() : loc.click());
    const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOTS, vp.name + "_" + n + ".png") }); } };
    const home = async (d) => { data = d; await page.goto(base); await page.waitForSelector(".pc-card"); await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; }); };
    const expand = async () => { if ((await page.locator(".pc-card").count()) < data.length) await tap(page.locator("#pc-more")); };
    const orders = async () => { const o = {}; await expand(); for (const s of ["newest", "featured", "explore"]) { await page.selectOption("#pc-sort", s); await expand(); o[s] = await page.locator(".pc-card").evaluateAll((l) => l.map((c) => c.dataset.slug)); } return o; };
    const cardOf = (p) => page.locator('.pc-card[data-slug="' + p.slug + '"]');
    // The badge stays on one line, inside its container, and clear of the title and neighbouring badges.
    const inside = (loc) => loc.evaluate((b) => {
      const box = b.closest(".pc-card, .pk, dialog"), r = b.getBoundingClientRect(), c = box.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(b);
      const tops = new Set([...range.getClientRects()].map((x) => Math.round(x.top)));
      const others = [...box.querySelectorAll(".pc-title, .pk h3, .pk-top, #pc-modal-title, .pc-modal-title-row, .pc-close"), ...[...b.parentElement.children].filter((x) => x !== b)];
      const clear = others.every((o) => { const x = o.getBoundingClientRect(); return r.right <= x.left || r.left >= x.right || r.bottom <= x.top || r.top >= x.bottom; });
      return r.width > 0 && r.left >= c.left && r.right <= c.right && r.height < 34 && tops.size === 1 && b.scrollWidth <= b.clientWidth + 1 && clear;
    });
    const center = (loc) => loc.evaluate((c) => window.scrollTo(0, scrollY + c.getBoundingClientRect().top - Math.max(90, (innerHeight - c.offsetHeight) / 2)));

    await home(bare);
    const before = await orders();
    await home(partial);
    await check("catalog hides the badge when fields are missing or invalid", async () => { await expand(); assert.equal(await page.locator(".pg-ver").count(), 0); });
    await home(fixture);
    await check("catalog order is unchanged in every sort mode", async () => assert.deepEqual(await orders(), before));
    await check("only the upgraded catalog card shows the badge", async () => {
      assert.equal(await page.locator(".pg-ver").count(), versioned.length);
      for (const p of versioned) { assert.equal(await cardOf(p).locator(".pg-ver").textContent(), labelOf(p)); assert(await inside(cardOf(p).locator(".pg-ver"))); }
      const b = cardOf(target).locator(".pg-ver");
      assert.equal(await b.textContent(), label);
      assert.equal(await cardOf(target).locator(".pc-date").textContent(), target.pack_date);
      assert(await inside(b));
      await center(cardOf(target));
      await shot("catalog_card");
    });
    await check("modal shows the badge only for the upgraded pack", async () => {
      await tap(cardOf(plain));
      assert.equal(await page.locator("#pc-dialog .pg-ver").count(), 0);
      await page.click(".pc-close");
      for (const p of versioned.slice(1)) {
        await tap(cardOf(p)); await page.waitForTimeout(400);
        assert.equal(await page.locator("#pc-dialog .pg-ver").textContent(), labelOf(p));
        assert(await inside(page.locator("#pc-dialog .pg-ver")));
        await page.click(".pc-close");
      }
      await tap(cardOf(target));
      const b = page.locator("#pc-dialog .pg-ver");
      assert.equal(await b.textContent(), label);
      assert((await page.locator("#pc-dialog .pc-facts").textContent()).includes(target.pack_date));
      await page.waitForTimeout(400);
      assert(await inside(b));
      await shot("catalog_modal");
    });

    const members = async (d) => { data = d; await page.goto(base + "members/"); await page.waitForSelector(".pk"); };
    const titles = () => page.locator(".pk h3").allTextContents();
    await members(bare);
    const m0 = await titles();
    await members(partial);
    await check("member area hides the badge when fields are missing or invalid", async () => assert.equal(await page.locator(".pg-ver").count(), 0));
    await members(fixture);
    await check("member area shows the badge and keeps order", async () => {
      assert.deepEqual(await titles(), m0);
      const cards = page.locator(".pk").filter({ has: page.locator(".pg-ver") });
      const n = await cards.count();
      assert(n >= 1);
      for (let i = 0; i < n; i++) {
        const t = await cards.nth(i).locator("h3").textContent(), p = versioned.find((x) => x.title === t);
        assert(p, t);
        assert.equal(await cards.nth(i).locator(".pg-ver").textContent(), labelOf(p));
        assert((await cards.nth(i).locator(".pk-top").textContent()).includes(p.pack_date));
        assert(await inside(cards.nth(i).locator(".pg-ver")));
      }
      for (const p of versioned) assert((await cards.locator("h3").allTextContents()).includes(p.title));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await cards.last().evaluate((c) => { window.scrollTo(0, scrollY + c.getBoundingClientRect().top - 80); const bar = Math.max(70, document.querySelector("#library .tools").getBoundingClientRect().bottom); if (bar < innerHeight * 0.6) window.scrollBy(0, c.getBoundingClientRect().top - bar - 30); });
      await shot("members_card");
      assert.deepEqual(errors, []);
    });
    await ctx.close();
  }
} finally { await browser.close(); server.close(); }
console.log(passed + " passed");
