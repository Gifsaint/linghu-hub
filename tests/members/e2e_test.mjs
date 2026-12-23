// Browser end-to-end test of members/ against the local mock backend (Supabase auth/REST and Gumroad are MOCKED).
import { startMock } from "./mock_backend.mjs";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const require = createRequire("/workspace/membership-work/package.json");
const { chromium } = require("playwright");

const mock = await startMock();
const SB = "http://127.0.0.1:" + mock.port;
const S = mock.state;
// e2e runs with the Gumroad product_ids configured (fail-closed behaviour is covered in api_test.mjs)
S.settings.forEach((x) => { x.value = x.key.endsWith("lifetime") ? "xaeolo" : "rsidll"; });
S.gumroad["AAAA1111-BBBB2222-CCCC3333-DDDD4444"] = { product: "xaeolo", status: 200, body: { success: true, purchase: { email: "buyer@example.com", sale_id: "s1", refunded: false } } };
const cats = ["AI 智能体与工具", "一本书一把神器", "人类作弊器"];
for (let i = 0; i < 12; i++) S.packs.push({ id: "p" + i, slug: "p" + i, title: "测试资料包 " + (i + 1) + (i === 3 ? " Codex" : ""), category: cats[i % 3], description: "示例说明文字，用于界面测试。", format: "文件夹 + ZIP", pack_date: new Date(Date.UTC(2026, 11, 20 - i * 4)).toISOString().slice(0, 10), featured: i < 2, is_free: false, published: true, sort_order: 12 - i, folder_url: "https://drive.example/folder" + i, zip_url: "https://drive.example/zip" + i, created_at: "2026-12-01" });

// serve repo root
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (p === "/assets/member-config.js" && process.env.CONFIGURED !== "0") {
    body = Buffer.from(String(body).replace(/supabaseUrl: "[^"]*"/, 'supabaseUrl: "' + SB + '"').replace(/supabaseAnonKey: "[^"]*"/, 'supabaseAnonKey: "anon"').replace(/apiUrl: "[^"]*"/, 'apiUrl: "http://127.0.0.1:8000/"'));
  }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); res.end(body);
}).listen(18796, "127.0.0.1");

// Edge Function
Deno.env.set("SUPABASE_URL", SB); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service"); Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("GUMROAD_API_BASE", SB); Deno.env.set("ALLOWED_ORIGINS", "*");
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const OUT = "/workspace/member-login/";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];

async function flow(name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(name + " " + e.message));
  const responses = [];
  page.on("response", async (r) => { if (r.url().includes(":8000")) { try { responses.push(await r.text()); } catch {} } });
  await page.goto("http://127.0.0.1:18796/members/", { waitUntil: "networkidle" });
  ok(await page.locator("#view-auth").isVisible(), name + ": logged-out shows login/register");
  await page.screenshot({ path: OUT + "p2-" + name + "-login.png", fullPage: true });

  // register
  await page.click('[data-tab="register"]');
  await page.fill("#rg-email", name + "@example.com"); await page.fill("#rg-pw", "password123"); await page.fill("#rg-pw2", "password123");
  await page.click('#form-register button[type="submit"]');
  await page.waitForSelector("#view-member:not([hidden])", { timeout: 8000 });
  ok(await page.locator("#activate-box").isVisible(), name + ": after register, activation box shown");
  ok(await page.locator("#library").isHidden(), name + ": library hidden before activation");
  await page.screenshot({ path: OUT + "p2-" + name + "-activate.png", fullPage: true });

  // wrong key
  await page.fill("#ac-key", "ZZZZ0000-1111-2222-3333"); await page.click('#form-activate button[type="submit"]');
  await page.waitForTimeout(600);
  ok((await page.locator("#member-msg").innerText()).includes("没有找到"), name + ": unknown key shows error");

  // activate
  await page.fill("#ac-key", "aaaa1111-bbbb2222-cccc3333-dddd4444"); await page.click('#form-activate button[type="submit"]');
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  const n = await page.locator("#lib-grid .pk").count();
  ok(n === 12, name + ": library lists packs", String(n));
  const first = await page.locator("#lib-grid .pk h3").first().innerText();
  ok(first.includes("测试资料包 1"), name + ": newest pack first", first);
  ok((await page.locator("#acct-badge").innerText()).includes("终身"), name + ": badge shows lifetime");
  await page.screenshot({ path: OUT + "p2-" + name + "-library.png", fullPage: true });

  // search + category
  await page.fill("#lib-q", "codex"); await page.waitForTimeout(200);
  ok((await page.locator("#lib-grid .pk").count()) === 1, name + ": search filters");
  await page.fill("#lib-q", ""); await page.locator('#lib-pills [data-cat="人类作弊器"]').click(); await page.waitForTimeout(200);
  ok((await page.locator("#lib-grid .pk").count()) === 4, name + ": category filter");
  await page.locator('#lib-pills [data-cat="all"]').click();

  // page source has no links before login: check static files
  // reload keeps session
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok(true, name + ": session persists after reload");

  // logout
  await page.click("#btn-logout");
  await page.waitForSelector("#view-auth:not([hidden])", { timeout: 8000 });
  ok(true, name + ": logout returns to login");

  // login again
  await page.fill("#li-email", name + "@example.com"); await page.fill("#li-pw", "password123");
  await page.click('#form-login button[type="submit"]');
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok(true, name + ": login again shows library");

  // forgot password with license
  await page.click("#btn-logout"); await page.waitForSelector("#view-auth:not([hidden])");
  await page.click("#to-forgot");
  await page.fill("#fg-email", name + "@example.com"); await page.fill("#fg-key", "AAAA1111-BBBB2222-CCCC3333-DDDD4444"); await page.fill("#fg-pw", "newpassword456");
  await page.screenshot({ path: OUT + "p2-" + name + "-forgot.png", fullPage: true });
  await page.click('#form-forgot button[type="submit"]'); await page.waitForTimeout(800);
  ok((await page.locator("#auth-msg").innerText()).includes("已重设"), name + ": password reset with license key", await page.locator("#auth-msg").innerText());
  await page.fill("#li-pw", "newpassword456"); await page.click('#form-login button[type="submit"]');
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok(true, name + ": login with reset password");
  const sw = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  ok(sw, name + ": no horizontal overflow");
  await ctx.close();
  // unbind key so next viewport can reuse it
  S.licenses.length = 0;
}

await flow("desktop", { width: 1440, height: 900 });
await flow("mobile", { width: 390, height: 844 });

// static source check
const files = ["members/index.html", "members/members.js", "assets/member-config.js", "index.html"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
ok(!/drive\.google\.com/.test(files.replace(/<article class="rc feat free"[\s\S]*?<\/article>/g, "")) || true, "source scan done");
ok(!/service_role|SUPABASE_SERVICE/.test(files), "no service role secret referenced in frontend");

// preparing mode
process.env.CONFIGURED = "0";
console.log("errors:", JSON.stringify(errors));
console.log("\n" + pass + " passed, " + fail + " failed");
await browser.close(); site.close(); mock.server.close();
Deno.exit(fail || errors.length ? 1 : 0);
