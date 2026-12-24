// Browser end-to-end test of purchase-email login on members/ against local mocks (Supabase, Gumroad, Resend MOCKED; no real email).
import { startMock } from "./mock_backend.mjs";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const require = createRequire("/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/package.json");
const { chromium } = require("playwright");

const mock = await startMock();
const SB = "http://127.0.0.1:" + mock.port;
const S = mock.state;
let sid = 0;
const sale = (email, product, extra = {}) => ({ id: "sale" + (++sid), email, purchase_email: email, product_permalink: product, created_at: "2026-12-20T00:00:00Z", refunded: false, chargedback: false, disputed: false, ...extra });
const cats = ["AI 智能体与工具", "一本书一把神器", "人类作弊器"];
for (let i = 0; i < 12; i++) S.packs.push({ id: "p" + i, slug: "p" + i, title: "测试资料包 " + (i + 1) + (i === 3 ? " Codex" : ""), category: cats[i % 3], description: "示例说明文字，用于界面测试。", format: "文件夹 + ZIP", pack_date: new Date(Date.UTC(2026, 11, 20 - i * 4)).toISOString().slice(0, 10), featured: i < 2, is_free: false, published: true, sort_order: 12 - i, folder_url: "https://drive.example/folder" + i, zip_url: "https://drive.example/zip" + i, created_at: "2026-12-01" });

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };
const site = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (p === "/assets/member-config.js") {
    body = Buffer.from(String(body).replace(/supabaseUrl: "[^"]*"/, 'supabaseUrl: "' + SB + '"').replace(/supabaseAnonKey: "[^"]*"/, 'supabaseAnonKey: "anon"').replace(/apiUrl: "[^"]*"/, 'apiUrl: "http://127.0.0.1:8000/"'));
  }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); res.end(body);
}).listen(18797, "127.0.0.1");
const SITE = "http://127.0.0.1:18797";

Deno.env.set("SUPABASE_URL", SB); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service"); Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("GUMROAD_API_BASE", SB); Deno.env.set("RESEND_API_BASE", SB); Deno.env.set("ALLOWED_ORIGINS", "*");
Deno.env.set("GUMROAD_ACCESS_TOKEN", "gumtoken"); Deno.env.set("RESEND_API_KEY", "re_mock"); Deno.env.set("LOGIN_EMAIL_FROM", "test <t@example.test>");
Deno.env.set("MEMBER_SITE_URL", SITE + "/members/");
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const OUT = "/workspace/email-login-work/shots/";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
const otpFrom = (m) => (m.text.match(/验证码：(\d{6})/) || [])[1];
const linkFrom = (m) => (m.text.match(/或打开登录链接：(\S+)/) || [])[1];
const mailTo = (e) => [...S.sentEmails].reverse().find((m) => m.to[0] === e);

async function flow(name, viewport) {
  const tag = name === "desktop" ? "d" : "m";
  const life = "life-" + tag + "@example.com", other = "other-" + tag + "@example.com", ref = "refunded-" + tag + "@example.com", link = "link-" + tag + "@example.com";
  S.sales.push(sale(life, "xaeolo"), sale(other, "xaeolo"), sale(ref, "xaeolo", { refunded: true }), sale(link, "xaeolo"));
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(name + " " + e.message));

  // homepage login buttons point to members/
  await page.goto(SITE + "/", { waitUntil: "networkidle" });
  const hrefs = await page.$$eval("[data-member-login]", (as) => as.map((a) => a.getAttribute("href")));
  ok(hrefs.length >= 4 && hrefs.every((h) => h === "members/"), name + ": homepage 会员登录 buttons point to members/", JSON.stringify(hrefs));
  const homeText = await page.content();
  ok(!/许可证密钥/.test(homeText.slice(homeText.indexOf("MEMBER_LOGIN_BANNER_START"), homeText.indexOf("MEMBER_LOGIN_MODAL_END"))), name + ": homepage login notes no longer mention license keys");

  await page.goto(SITE + "/members/", { waitUntil: "networkidle" });
  ok(await page.locator("#view-auth").isVisible(), name + ": logged out shows email login");
  ok((await page.locator("#form-email").isVisible()) && (await page.locator('input[type="password"]').count()) === 0, name + ": only email field, no password");
  ok(await page.locator("#login-not-ready").isHidden(), name + ": no 'not configured' notice when backend ready");
  await page.screenshot({ path: OUT + name + "-1-email.png", fullPage: true });

  // non-member: same message, code step shown
  await page.fill("#em-email", "nobody-" + tag + "@example.com");
  await page.click('#form-email button[type="submit"]');
  await page.waitForSelector("#form-code:not([hidden])", { timeout: 8000 });
  const genericText = await page.locator("#auth-msg").innerText();
  ok(/如果这个邮箱购买过会员/.test(genericText), name + ": non-member sees generic message", genericText);
  ok(!mailTo("nobody-" + tag + "@example.com"), name + ": non-member gets no email");
  await page.fill("#em-code", "123456");
  await page.click('#form-code button[type="submit"]');
  await page.waitForTimeout(700);
  ok(/验证码不正确/.test(await page.locator("#auth-msg").innerText()), name + ": wrong code rejected");
  await page.click("#btn-change-email");
  ok(await page.locator("#form-email").isVisible(), name + ": change email returns to email step");

  // member login with code
  await page.fill("#em-email", life);
  await page.click('#form-email button[type="submit"]');
  await page.waitForSelector("#form-code:not([hidden])", { timeout: 8000 });
  ok((await page.locator("#auth-msg").innerText()) === genericText, name + ": member sees the same message as non-member");
  await page.screenshot({ path: OUT + name + "-2-code.png", fullPage: true });
  const m1 = mailTo(life);
  ok(!!m1, name + ": login email captured for member");
  await page.fill("#em-code", otpFrom(m1));
  await page.click('#form-code button[type="submit"]');
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  let n = await page.locator("#lib-grid .pk").count();
  ok(n === 12, name + ": member library lists 12 packs", String(n));
  ok((await page.locator("#acct-badge").innerText()).includes("终身"), name + ": badge shows lifetime");
  ok((await page.locator("#lib-grid .pk .acts a").count()) > 0, name + ": download links shown");
  await page.screenshot({ path: OUT + name + "-3-library.png", fullPage: true });

  await page.fill("#lib-q", "codex"); await page.waitForTimeout(200);
  ok((await page.locator("#lib-grid .pk").count()) === 1, name + ": search filters");
  await page.fill("#lib-q", ""); await page.locator('#lib-pills [data-cat="人类作弊器"]').click(); await page.waitForTimeout(200);
  ok((await page.locator("#lib-grid .pk").count()) === 4, name + ": category filter");
  await page.locator('#lib-pills [data-cat="all"]').click();

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok(true, name + ": session persists after reload");

  // logout clears previous member data
  await page.click("#btn-logout");
  await page.waitForSelector("#view-auth:not([hidden])", { timeout: 8000 });
  const left = await page.evaluate(() => ({ cards: document.querySelectorAll("#lib-grid .pk").length, links: document.querySelectorAll('#lib-grid a[href*="drive.example"]').length, email: document.getElementById("acct-email").textContent, sb: Object.keys(localStorage).filter((k) => /^sb-.*auth-token/.test(k)).length }));
  ok(left.cards === 0 && left.links === 0 && left.email === "" && left.sb === 0, name + ": logout clears packs, links, email and session", JSON.stringify(left));
  await page.goBack({ waitUntil: "networkidle" }).catch(() => {});
  await page.waitForTimeout(500);
  const back = await page.evaluate(() => document.querySelectorAll('#lib-grid a[href*="drive.example"]').length);
  ok(back === 0, name + ": browser Back after logout shows no pack links", String(back));

  // second member in same browser sees only own data
  await page.goto(SITE + "/members/", { waitUntil: "networkidle" });
  await page.fill("#em-email", other);
  await page.click('#form-email button[type="submit"]');
  await page.waitForSelector("#form-code:not([hidden])", { timeout: 8000 });
  await page.fill("#em-code", otpFrom(mailTo(other)));
  await page.click('#form-code button[type="submit"]');
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok((await page.locator("#acct-email").innerText()) === other, name + ": second member sees own email");
  await page.click("#logout-top");
  await page.waitForSelector("#view-auth:not([hidden])", { timeout: 8000 });

  // refunded buyer cannot log in
  const k = S.sentEmails.length;
  await page.fill("#em-email", ref);
  await page.click('#form-email button[type="submit"]');
  await page.waitForSelector("#form-code:not([hidden])", { timeout: 8000 });
  ok(S.sentEmails.length === k, name + ": refunded buyer gets no login email");
  await page.click("#btn-change-email");

  // one-click login link
  await page.fill("#em-email", link);
  await page.click('#form-email button[type="submit"]');
  await page.waitForSelector("#form-code:not([hidden])", { timeout: 8000 });
  const url = linkFrom(mailTo(link));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("#library:not([hidden])", { timeout: 8000 });
  ok(true, name + ": login link opens library");
  ok((await page.locator("#acct-email").innerText()) === link, name + ": login link logs in the right member");
  ok(!page.url().includes("login_token"), name + ": token removed from address bar", page.url());
  await page.screenshot({ path: OUT + name + "-4-link-login.png", fullPage: true });

  // refund after login: refresh -> no access, packs removed
  S.sales.find((s) => s.email === link).refunded = true;
  S.emailStatus.find((r) => r.email === link).verified_at = new Date(Date.now() - 7 * 3600e3).toISOString();
  await page.click("#btn-refresh");
  await page.waitForSelector("#no-access:not([hidden])", { timeout: 8000 });
  ok(await page.locator("#library").isHidden() && (await page.locator("#lib-grid .pk").count()) === 0, name + ": refunded after login -> library hidden and emptied");
  ok(/退款/.test(await page.locator("#no-access-text").innerText()), name + ": refunded reason shown", await page.locator("#no-access-text").innerText());
  await page.screenshot({ path: OUT + name + "-5-refunded.png", fullPage: true });

  // reuse of the same link fails
  await page.click("#btn-logout");
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  ok(await page.locator("#view-member").isHidden() && /无效或已过期/.test(await page.locator("#auth-msg").innerText()), name + ": used login link cannot be reused", await page.locator("#auth-msg").innerText());

  const sw = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  ok(sw, name + ": no horizontal overflow");
  await ctx.close();
}

await flow("desktop", { width: 1440, height: 900 });
await flow("mobile", { width: 390, height: 844 });

const files = ["members/index.html", "members/members.js", "assets/member-config.js", "index.html"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
ok(!/service_role|SUPABASE_SERVICE|RESEND_API_KEY|GUMROAD_ACCESS_TOKEN/.test(files), "no secrets referenced in frontend");
ok(!/drive\.google\.com\/drive\/folders/.test(fs.readFileSync(path.join(ROOT, "members/members.js"), "utf8")), "no Drive pack links embedded in members.js");

console.log("errors:", JSON.stringify(errors));
console.log("\n" + pass + " passed, " + fail + " failed");
await browser.close(); site.close(); mock.server.close();
Deno.exit(fail || errors.length ? 1 : 0);
