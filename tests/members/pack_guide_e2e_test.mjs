// Browser tests for tool tags, 3-step usage and prompt copy. Fully mocked backend.
// Run: node tests/members/pack_guide_e2e_test.mjs   (optional GUIDE_FIXTURE=file SCREENSHOT_DIR=dir)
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

const fixture = process.env.GUIDE_FIXTURE ? JSON.parse(fs.readFileSync(process.env.GUIDE_FIXTURE, "utf8")) : Array.from({ length: 14 }, (_, i) => ({
  slug: "mock-" + i, title: "测试资料包 " + i, category: i % 2 ? "AI 智能體與工具" : "投資研究", description: "介绍 " + i, format: "資料夾",
  pack_date: "2026-12-" + String(28 - i).padStart(2, "0"), featured: false, is_free: i === 1, sort_order: 20 - i,
  tool_tags: i % 2 ? ["Codex", "手機可用"] : ["Obsidian", "手机可用"], usage_steps: ["打开文件", "发送指令", "开始使用"],
  core_prompt: i === 2 ? "" : "MOCK PROMPT " + i + "\n第二行 <b>text</b>", prompt_hint: "测试提示 " + i,
}));
const pub = fixture.map((p, i) => {
  const { core_prompt, prompt_hint, ...rest } = p;
  return { id: "id" + i, updated_at: "", ...rest, ...(p.is_free && core_prompt ? { core_prompt, prompt_hint } : {}) };
});
const lib = fixture.map((p) => ({ id: p.slug, title: p.title, category: p.category, description: p.description, format: p.format, date: p.pack_date,
  featured: p.featured, free: p.is_free, folder: "https://example.com/folder", tool_tags: p.tool_tags, usage_steps: p.usage_steps,
  ...(p.core_prompt ? { core_prompt: p.core_prompt, prompt_hint: p.prompt_hint } : {}) }));
const key = (t) => ({ "手機可用": "手机可用", "零代碼可用": "零代码可用" }[t] || t);
const withPrompt = fixture.find((p) => !p.is_free && p.core_prompt);
const noPrompt = fixture.find((p) => !p.core_prompt);
const freePack = fixture.find((p) => p.is_free && p.core_prompt);
const tool = key(withPrompt.tool_tags[0]);
const toolCount = fixture.filter((p) => p.tool_tags.some((t) => key(t) === tool)).length;
const stub = 'window.supabase={createClient:function(){var s={access_token:"mock",user:{id:"u1",email:"member@example.com"}};var cb;' +
  'return {auth:{getSession:async function(){return {data:{session:s}}},onAuthStateChange:function(f){cb=f},setSession:async function(){return {}},' +
  'signOut:async function(){s=null;cb&&cb("SIGNED_OUT",null);return {}}}}}}';
const events = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)));

try {
  for (const vp of [{ name: "desktop", width: 1440, height: 960 }, { name: "mobile", width: 390, height: 844 }]) {
    console.log(vp.name);
    const mobile = vp.name === "mobile";
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, permissions: ["clipboard-read", "clipboard-write"] });
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };
    await ctx.route("**/*", (route) => {
      const req = route.request(), u = new URL(req.url());
      if (u.hostname === "127.0.0.1") return route.continue();
      if (u.hostname === "cdn.jsdelivr.net") return route.fulfill({ contentType: "application/javascript", body: stub });
      if (u.hostname.endsWith("supabase.co")) {
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const body = u.pathname.endsWith("/public-catalog") ? { ok: true, count: pub.length, packs: pub }
          : u.pathname.endsWith("/early-access-teaser") ? { ok: true, early_access: [] }
          : { ok: true, active: true, plan: "lifetime", state: "active", packs: lib, early_access: [] };
        return route.fulfill({ headers: cors, contentType: "application/json", body: JSON.stringify(body) });
      }
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const tap = (loc) => (mobile ? loc.tap() : loc.click());
    const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, vp.name + "_" + n + ".png") }); } };
    const clip = () => page.evaluate(() => navigator.clipboard.readText());
    const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await page.goto(base);
    await page.waitForSelector(".pc-card .pg-tool");
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; });
    await check("catalog cards show tool tags", async () => {
      assert(await page.locator("#pc-tools").isVisible());
      await fits();
      await page.evaluate(() => { const el = document.getElementById("pc-tools"); window.scrollTo(0, scrollY + el.getBoundingClientRect().top - document.querySelector(".top").getBoundingClientRect().height - 12); });
      await shot("catalog");
    });
    await check("tool filter narrows the catalog and resets", async () => {
      await tap(page.locator('#pc-tools [data-tool="' + tool + '"]'));
      assert.equal(await page.locator(".pc-card").count(), toolCount);
      await tap(page.locator("#pc-reset"));
      assert.equal(await page.locator(".pc-card").count(), Math.min(mobile ? 6 : 12, fixture.length));
    });
    await check("locked preview shows steps and no copy button", async () => {
      await page.fill("#pc-search", withPrompt.title);
      await tap(page.locator('.pc-card[data-slug="' + withPrompt.slug + '"]'));
      assert.equal(await page.locator("#pc-dialog .pg-steps li").count(), 3);
      assert.equal(await page.locator("#pc-dialog .pg-copy").count(), 0);
      assert(await page.locator("#pc-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
      await shot("catalog_modal");
      await page.click(".pc-close");
    });
    await check("free preview copies the prompt and tracks the event", async () => {
      await page.fill("#pc-search", freePack.title);
      await tap(page.locator('.pc-card[data-slug="' + freePack.slug + '"]'));
      await tap(page.locator("#pc-dialog .pg-copy"));
      await page.waitForSelector("#pc-dialog .pg-toast");
      assert.equal(await clip(), freePack.core_prompt);
      assert((await events(page)).some((e) => e[1] === "copy_core_prompt" && e[2].pack_id === freePack.slug));
      await shot("catalog_free_copy");
    });

    await page.goto(base + "members/");
    await page.waitForSelector(".pk .pg-copy");
    const btn = page.locator('[data-copy="' + withPrompt.slug + '"]').first();
    const card = page.locator(".pk").filter({ has: btn }).first();
    await check("member card shows tags, steps and copy button", async () => {
      assert(await card.locator(".pg-tool").count() > 0);
      assert.equal(await page.locator(".pg-copy").count(), fixture.filter((p) => p.core_prompt).length);
      if (noPrompt) assert.equal(await page.locator('[data-copy="' + noPrompt.slug + '"]').count(), 0);
      assert.equal((await events(page)).length, 0, "no analytics before copying");
      await tap(card.locator("summary"));
      assert(await card.locator(".pg-steps li").first().isVisible());
      await fits();
    });
    await check("member copy writes the clipboard, shows a toast and tracks", async () => {
      await card.evaluate((c) => { window.scrollTo(0, scrollY + c.getBoundingClientRect().top - 80); const t = document.querySelector("#library .tools"); const bar = Math.max(70, t.getBoundingClientRect().bottom); if (bar < innerHeight * 0.6) window.scrollBy(0, c.getBoundingClientRect().top - bar - 40); });
      await tap(btn);
      await page.waitForSelector(".pg-toast");
      assert.equal(await clip(), withPrompt.core_prompt);
      const ev = await events(page);
      assert(ev.some((e) => e[1] === "copy_core_prompt" && e[2].pack_id === withPrompt.slug && e[2].source === "member_area"));
      assert(ev.some((e) => e[0] === "config" && e[2].send_page_view === false));
      await shot("members_copy");
    });
    await check("fallback copy works when the Clipboard API is missing", async () => {
      await page.evaluate(async () => {
        await navigator.clipboard.writeText("");
        window.__cb = navigator.clipboard;
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      });
      await tap(btn);
      assert.equal(await page.evaluate(() => window.__cb.readText()), withPrompt.core_prompt);
      await page.evaluate(() => { document.execCommand = () => false; });
      await tap(btn);
      assert.equal(await page.locator(".pg-manual textarea").inputValue(), withPrompt.core_prompt);
    });
    await check("member tool filter works", async () => {
      await tap(page.locator('#lib-tools [data-tool="' + tool + '"]'));
      assert.equal(await page.locator(".pk").count(), toolCount);
    });
    await check("logout clears prompts", async () => {
      await page.evaluate(() => document.getElementById("btn-logout").click());
      await page.waitForSelector("#view-auth");
      assert.equal(await page.locator(".pg-copy, .pg-manual, .pg-toast").count(), 0);
      assert.deepEqual(errors, []);
    });
    await ctx.close();
  }
} finally { await browser.close(); server.close(); }
console.log(passed + " passed");
