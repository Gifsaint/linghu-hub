// Browser end-to-end test of password login + activation links on members/ against local mocks (Supabase MOCKED; no real backend, no email).
// Run: deno run -A tests/members/password_e2e_test.mjs
import { startMock } from "./mock_backend.mjs";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const require = createRequire(process.env.PLAYWRIGHT_PACKAGE || "/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/package.json");
const { chromium } = require("playwright");

const mock = await startMock();
const SB = "http://127.0.0.1:" + mock.port;
const S = mock.state;
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (p === "/assets/member-config.js") body = Buffer.from(String(body).replace(/supabaseUrl: "[^"]*"/, 'supabaseUrl: "' + SB + '"').replace(/apiUrl: "[^"]*"/, 'apiUrl: "http://127.0.0.1:18818/"'));
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); res.end(body);
}).listen(18817, "127.0.0.1");
const SITE = "http://127.0.0.1:18817";
const proxy = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const h = { ...req.headers }; delete h.host;
  const r = await fetch("http://127.0.0.1:8000/", { method: req.method, headers: h, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
  const out = Buffer.from(await r.arrayBuffer());
  const hh = {}; r.headers.forEach((v, k) => { hh[k] = v; });
  res.writeHead(r.status, hh); res.end(out);
});
await new Promise((r) => proxy.listen(18818, "127.0.0.1", r));

Deno.env.set("SUPABASE_URL", SB); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service"); Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("ALLOWED_ORIGINS", "*");
Deno.env.set("GUMROAD_API_BASE", SB);
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));

// packs: the real 51-pack vault data (titles, categories, dates) where it exists, otherwise made-up packs of the same shape; fake Drive links
const VAULT = "/workspace/linghu-hub-concepts/vault-update-20261224/linghu-member-vault.html";
const CATS = ["AI 智能体与工具", "一本书一把神器", "人类作弊器", "知识管理与认知", "一人公司与商业", "视觉与视频流", "投资研究"];
const data = fs.existsSync(VAULT)
  ? JSON.parse(fs.readFileSync(VAULT, "utf8").match(/<script[^>]*id="vault-data"[^>]*>(.*?)<\/script>/s)[1])
  : Array.from({ length: 51 }, (_, i) => i === 12 // rows 12-19 are the newest additions below
    ? { t: "资讯早餐 · 测试包", c: CATS[0], d: "每天自动生成早报的 Skill", fmt: "Skill", date: "2026-12-24", zip: true }
    : { t: "测试资料包 " + i, c: CATS[i % 7], d: "测试介绍", fmt: "PDF", date: "2026-12-" + String(23 - (i % 20)).padStart(2, "0"), zip: i % 3 === 0 });
data.forEach((r, i) => S.packs.push({ id: "p" + i, slug: "pack-" + i, title: r.t, category: r.c, description: r.d, format: r.fmt, pack_date: r.date, featured: !!r.f, is_free: !!r.free, published: true, sort_order: 100 - i, folder_url: "https://drive.example/folder/" + i, zip_url: r.zip ? "https://drive.example/zip/" + i : null, created_at: i >= 12 && i <= 19 ? "2026-12-24T14:42:38Z" : "2026-12-23T08:00:02Z" }));
S.founding.push({ email: "tester@example.com", active: true, plan: "lifetime" });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
function addLink(purpose) {
  const t = crypto.randomBytes(32).toString("base64url");
  S.activation.push({ id: "a" + S.activation.length, email: "tester@example.com", token_hash: sha(t), purpose, expires_at: new Date(Date.now() + 30 * 86400e3).toISOString(), used_at: null, revoked_at: null, created_at: new Date().toISOString() });
  return t;
}

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];

async function flow(name, viewport, token) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(name + " " + e.message));
  await page.goto(SITE + "/members/", { waitUntil: "networkidle" });
  ok(await page.isVisible("#form-login"), name + ": login form with email + password");
  ok(!(await page.$("#form-email")) && !(await page.$("#em-code")), name + ": no email-code UI");
  await page.click("#btn-forgot");
  ok(/gifsaint@gmail\.com/.test(await page.textContent("#forgot-box")), name + ": forgot password points to gifsaint@gmail.com");

  await page.goto(SITE + "/members/#activate=" + token, { waitUntil: "networkidle" });
  await page.waitForSelector("#act-body:not([hidden])");
  const masked = await page.textContent("#act-email");
  ok(masked === "te***@example.com", name + ": activation page shows masked email", masked);
  ok(!page.url().includes(token), name + ": token removed from the address bar");
  await page.fill("#ac-pass", "phone password 1");
  await page.fill("#ac-pass2", "phone password 2");
  await page.click("#act-submit");
  await page.waitForTimeout(300);
  ok(/不一样/.test(await page.textContent("#act-msg")), name + ": mismatched passwords rejected");
  await page.fill("#ac-pass2", "phone password 1");
  await page.click("#act-submit");
  await page.waitForSelector("#view-member:not([hidden])", { timeout: 10000 });
  await page.waitForSelector(".sec", { timeout: 10000 });
  const wt = await page.textContent("#welcome-title");
  ok(/欢迎回来，创始终身会员/.test(wt), name + ": personal welcome 创始终身会员", wt);
  const secs = await page.$$eval(".sec-h h2", (h) => h.map((x) => x.textContent));
  ok(secs[0] === "最新上新" && secs.length === 8, name + ": 最新上新 first, then 7 categories", secs.join("|"));
  const newTitles = await page.$$eval(".sec.new .pk h3", (h) => h.map((x) => x.textContent));
  ok(newTitles.length === 8 && /^资讯早餐/.test(newTitles[0]), name + ": 8 new packs, 资讯早餐 first", newTitles.join("|"));
  const cards = await page.$$eval("#lib-sections .pk", (x) => x.length);
  ok(cards === 59, name + ": all 51 packs shown grouped (+8 repeated in 最新上新)", String(cards));
  const btns = await page.$$eval(".sec:not(.new) .pk .rb", (a) => a.map((x) => x.textContent));
  ok(btns.includes("打开文件夹") && btns.includes("下载 ZIP") && !btns.includes("在线浏览"), name + ": buttons say 打开文件夹 / 下载 ZIP");
  const pills = await page.$$eval("#lib-pills button", (b) => b.map((x) => x.textContent));
  ok(pills.some((p) => /^工具与 Skill/.test(p)), name + ": 工具与 Skill group", pills.join("|"));
  await page.click('#lib-pills button[data-cat="__tools__"]');
  const toolSecs = await page.$$eval(".sec-h h2", (h) => h.map((x) => x.textContent));
  ok(toolSecs.length === 1 && toolSecs[0] === "工具与 Skill", name + ": tools filter shows one group");
  await page.click('#lib-pills button[data-cat="all"]');
  await page.fill("#lib-q", "早报");
  const found = await page.$$eval("#lib-sections .pk h3", (h) => h.map((x) => x.textContent));
  ok(found.length === 1 && /资讯早餐/.test(found[0]), name + ": search 早报 finds 资讯早餐", found.join("|"));
  await page.fill("#lib-q", "資訊早餐");
  ok((await page.$$eval("#lib-sections .pk h3", (h) => h.map((x) => x.textContent))).some((t) => /资讯早餐/.test(t)), name + ": Traditional search finds the Simplified title");
  await page.fill("#lib-q", "");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!overflow, name + ": no horizontal overflow");

  await page.click("#btn-logout");
  await page.waitForSelector("#view-auth:not([hidden])");
  ok((await page.$$eval("#lib-sections .pk", (x) => x.length)) === 0, name + ": logout clears the library");
  await page.fill("#lg-email", "tester@example.com");
  await page.fill("#lg-pass", "wrong password");
  await page.click("#form-login button[type=submit]");
  await page.waitForTimeout(600);
  ok(/邮箱或密码不正确/.test(await page.textContent("#auth-msg")), name + ": wrong password rejected", await page.textContent("#auth-msg"));
  await page.fill("#lg-pass", "phone password 1");
  await page.click("#form-login button[type=submit]");
  await page.waitForSelector("#view-member:not([hidden])", { timeout: 10000 });
  await page.waitForSelector(".sec", { timeout: 10000 });
  ok(true, name + ": login with email + password shows library");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#view-member:not([hidden])", { timeout: 10000 });
  ok(true, name + ": session persists after reload");

  await page.goto(SITE + "/members/#activate=" + token, { waitUntil: "networkidle" });
  await page.waitForSelector("#view-activate:not([hidden])");
  await page.waitForTimeout(500);
  const am = await page.textContent("#act-msg");
  ok(/已使用|无效/.test(am) && !(await page.isVisible("#act-body")), name + ": reused activation link rejected", am);
  await ctx.close();
}

await flow("desktop", { width: 1280, height: 860 }, addLink("activate"));
await flow("mobile", { width: 390, height: 844 }, addLink("reset"));

// Self-service activation: hidden until the backend offers it, then email + license key + password opens the library.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("self " + e.message));
  await page.goto(SITE + "/members/", { waitUntil: "networkidle" });
  ok(!(await page.isVisible("#self-act")), "self: hidden while switched off");
  S.settings.push({ key: "self_activation_enabled", value: "true" });
  S.settings[0].value = "PID_M"; S.settings[1].value = "PID_L";
  const key = "AAAA1111-BBBB2222-CCCC3333-DDDD4444";
  S.gumroad[key] = { product: "PID_L", status: 200, body: { success: true, purchase: { email: "buyer@example.com", product_id: "PID_L", sale_id: "s1" } } };
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#btn-self", { state: "visible", timeout: 5000 });
  ok(!(await page.isVisible("#form-self")), "self: form folded at first");
  await page.goto(SITE + "/members/#license");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#form-self", { state: "visible", timeout: 5000 });
  ok((await page.getAttribute("#btn-self", "aria-expanded")) === "true", "self: members/#license opens the form right away");
  await page.goto(SITE + "/members/"); await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#btn-self", { state: "visible", timeout: 5000 });
  await page.click("#btn-self");
  await page.fill("#sa-email", "buyer@example.com"); await page.fill("#sa-key", key.replace("AAAA", "ZZZZ")); await page.fill("#sa-pass", "my new password");
  if (Deno.env.get("SCREENSHOT_DIR")) await page.screenshot({ path: Deno.env.get("SCREENSHOT_DIR") + "/phone-self-activation.png" });
  await page.click("#form-self button[type=submit]");
  await page.waitForSelector("#auth-msg.err");
  ok(/对不上/.test(await page.textContent("#auth-msg")), "self: wrong key explained");
  await page.fill("#sa-key", key);
  await page.click("#form-self button[type=submit]");
  await page.waitForSelector("#lib-sections .pk", { timeout: 10000 });
  ok(/创始终身会员/.test(await page.textContent("#welcome-title")), "self: buyer lands in the library");
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), "self: no horizontal overflow");
  await ctx.close();
}
await browser.close(); site.close(); proxy.close(); mock.server.close();
ok(errors.length === 0, "no page errors", errors.join(" | "));
console.log("\n" + pass + " passed, " + fail + " failed");
Deno.exit(fail ? 1 : 0);
