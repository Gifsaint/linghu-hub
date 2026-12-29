// Browser test for the public catalog, using the live read-only sanitized API.
// Run: node tests/members/public_catalog_e2e_test.mjs
// Optional: SCREENSHOT_DIR=/workspace/catalog_preview_20261228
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

try {
  for (const vp of [
    { name: "desktop", width: 1440, height: 900, cols: 3, first: 12 },
    { name: "tablet", width: 820, height: 1100, cols: 2, first: 12 },
    { name: "mobile", width: 390, height: 844, cols: 1, first: 6 },
  ]) {
    console.log(vp.name + " " + vp.width + "x" + vp.height);
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.name === "mobile", hasTouch: vp.name === "mobile" });
    const page = await context.newPage();
    const errors = [];
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", e => errors.push(String(e)));
    let mode = "live";
    let catalog = null;

    await context.route("**/*", async route => {
      const req = route.request();
      const u = new URL(req.url());
      if (/googletagmanager|google-analytics/.test(u.hostname)) return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      if (u.hostname === "jvmnkduemptuyrjwzuyp.supabase.co") {
        const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (u.pathname.endsWith("/public-catalog") && mode === "error") {
          return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ok: false }) });
        }
        const response = await route.fetch();
        let body = await response.text();
        if (u.pathname.endsWith("/public-catalog")) {
          catalog = JSON.parse(body);
          if (mode === "xss") {
            const copy = structuredClone(catalog);
            copy.packs.forEach(p => {
              p.title = '<img src=x onerror="window.__xss=1">' + p.title;
              p.description = '<script>window.__xss=1</script>' + p.description;
            });
            body = JSON.stringify(copy);
          }
        }
        return route.fulfill({ status: response.status(), headers: { ...response.headers(), ...cors }, body });
      }
      return route.continue();
    });
    await page.addInitScript(() => {
      window.__events = [];
      const original = window.gtag;
      window.gtag = function () { window.__events.push(Array.from(arguments)); if (original) return original.apply(this, arguments); };
      // The page defines gtag later; capture through dataLayer as well.
    });
    await page.goto(base, { waitUntil: "networkidle" });
    await page.waitForSelector(".pc-card");
    await page.evaluate(() => {
      window.gtag = function (...args) { window.__events.push(args); };
      document.documentElement.style.scrollBehavior = "auto";
    });
    const count = () => page.locator(".pc-card").count();
    const overflow = async () => {
      const d = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth, viewport: innerWidth,
        section: document.getElementById("resources").scrollWidth,
        sectionClient: document.getElementById("resources").clientWidth,
      }));
      assert(d.width <= d.viewport, JSON.stringify(d));
      assert(d.section <= d.sectionClient + 1, JSON.stringify(d));
    };
    const dialogOpen = () => page.locator("#pc-dialog").evaluate(d => d.open);

    await check("loads all packs, shows the first cards in the correct grid", async () => {
      assert(catalog.packs.length >= 51);
      assert.equal(await count(), vp.first);
      assert.match(await page.locator("#pc-count").innerText(), new RegExp(catalog.packs.length + " 套"));
      const cols = await page.locator("#pc-grid").evaluate(g => getComputedStyle(g).gridTemplateColumns.split(" ").length);
      assert.equal(cols, vp.cols);
      assert.equal(await page.locator("#res-grid").count(), 0);
      await overflow();
    });

    if (SHOTS && vp.name !== "tablet") {
      await page.evaluate(() => {
        const el = document.getElementById("resources");
        const top = document.querySelector(".top").getBoundingClientRect().height;
        window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - top - 10);
      });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(SHOTS, vp.name + "_catalog.png") });
    }

    await check("search shows all matches and clear restores default", async () => {
      await page.fill("#pc-search", "Skill");
      const expected = await page.evaluate(() => document.querySelectorAll(".pc-card").length);
      assert(expected > 12);
      assert.match(await page.locator("#pc-status").innerText(), new RegExp("找到 " + expected + " 套"));
      await page.fill("#pc-search", "Obsidian");
      const titles = await page.locator(".pc-card").allTextContents();
      assert(titles.length >= 2 && titles.length < catalog.packs.length);
      assert(await page.locator(".pc-card mark").count() > 0);
      await page.fill("#pc-search", "zzzz-no-such-pack");
      assert.equal(await count(), 0);
      assert(await page.locator(".pc-empty").isVisible());
      await page.click("#pc-clear");
      assert.equal(await page.inputValue("#pc-search"), "");
      assert.equal(await count(), vp.first);
    });

    await check("every category filter shows all of its packs", async () => {
      const cats = [...new Set(catalog.packs.map(p => p.category))];
      assert.equal(cats.length, 7);
      for (const c of cats) {
        await page.locator('.pc-pill[data-filter="category"]').filter({ hasText: c }).click();
        const expected = catalog.packs.filter(p => p.category === c).length;
        assert.equal(await count(), expected, c);
        const actual = await page.locator(".pc-card").evaluateAll(ns => ns.map(n => n.getAttribute("data-category")));
        assert(actual.every(x => x === c));
      }
      await page.click('.pc-pill[data-filter="all"]');
      assert.equal(await count(), vp.first);
    });

    await check("expand all and collapse", async () => {
      await page.click("#pc-more");
      assert.equal(await count(), catalog.packs.length);
      assert.equal(await page.locator("#pc-more").getAttribute("aria-expanded"), "true");
      await overflow();
      await page.click("#pc-more");
      assert.equal(await count(), vp.first);
    });

    const locked = page.locator(".pc-card").filter({ has: page.locator(".pc-access.is-locked") }).first();
    await check("locked card opens a safe detail preview", async () => {
      await locked.click();
      assert(await dialogOpen());
      const title = await locked.locator(".pc-title").textContent();
      assert.equal(await page.locator("#pc-modal-title").textContent(), title);
      const html = await page.locator("#pc-dialog").innerHTML();
      assert(!html.includes("drive.google.com") && !html.includes("http://") && !html.includes("https://"));
      assert.match(await page.locator(".pc-vault").innerText(), /会员专属交付包/);
      const href = await page.locator("#pc-dialog .pc-member-link").evaluate(a => a.href);
      assert.equal(href, base + "members/");
      const events = await page.evaluate(() => window.__events);
      assert(events.some(e => e[0] === "event" && e[1] === "open_catalog_preview" && e[2].pack_title === title));
    });

    if (SHOTS && vp.name === "desktop") {
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SHOTS, "desktop_modal.png") });
    }

    await check("Escape, close button and backdrop close the preview", async () => {
      await page.keyboard.press("Escape");
      assert.equal(await dialogOpen(), false);
      await locked.click();
      await page.click(".pc-close");
      assert.equal(await dialogOpen(), false);
      await locked.click();
      await page.mouse.click(3, 3);
      assert.equal(await dialogOpen(), false);
      assert.equal(await page.evaluate(() => document.body.classList.contains("pc-lock")), false);
    });

    await check("previous/next and random discovery work", async () => {
      await locked.click();
      const first = await page.locator("#pc-modal-title").textContent();
      await page.click(".pc-next");
      assert.notEqual(await page.locator("#pc-modal-title").textContent(), first);
      await page.click(".pc-prev");
      assert.equal(await page.locator("#pc-modal-title").textContent(), first);
      await page.keyboard.press("Escape");
      await page.click("#pc-random");
      assert(await dialogOpen());
      const fits = await page.locator("#pc-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1);
      assert(fits);
      await page.keyboard.press("Escape");
    });

    await check("unlock CTA closes preview, tracks event and opens membership modal", async () => {
      await locked.click();
      const slug = await locked.getAttribute("data-slug");
      await page.click("#pc-dialog .pc-unlock");
      assert.equal(await dialogOpen(), false);
      await page.waitForSelector("#mm-back.open");
      assert(await page.locator("#mm-back").isVisible());
      const events = await page.evaluate(() => window.__events);
      assert(events.some(e => e[0] === "event" && e[1] === "click_catalog_unlock" && e[2].pack_slug === slug));
      assert.match(await page.locator("#mm-ctx").innerText(), new RegExp(String(catalog.packs.length)));
      await page.keyboard.press("Escape");
      await page.waitForSelector("#mm-back", { state: "hidden" });
    });

    await check("existing free trial packs remain available", async () => {
      await page.locator("[data-free-filter]").evaluate(b => b.click());
      assert.equal(await count(), 4);
      await page.locator(".pc-card").first().click();
      assert(await page.locator('#pc-dialog a[href^="https://drive.google.com/"]').count() > 0);
      await page.keyboard.press("Escape");
      await page.click("#pc-reset");
    });

    await check("sorting and no horizontal overflow", async () => {
      await page.selectOption("#pc-sort", "newest");
      const dates = await page.locator(".pc-date").allTextContents();
      assert.deepEqual(dates, dates.slice().sort().reverse());
      await overflow();
    });

    await check("zero console errors", async () => assert.deepEqual(errors, []));

    if (vp.name === "desktop") {
      await check("load failure can be retried", async () => {
        mode = "error";
        await page.reload({ waitUntil: "networkidle" });
        await page.waitForSelector("#pc-grid .pc-empty");
        mode = "live";
        await page.click("#pc-grid .pc-empty button");
        await page.waitForSelector(".pc-card");
        assert.equal(await count(), vp.first);
      });
      await check("database text is rendered as text, not HTML", async () => {
        mode = "xss";
        await page.reload({ waitUntil: "networkidle" });
        await page.waitForSelector(".pc-card");
        await page.locator(".pc-card").first().click();
        assert.equal(await page.locator("#resources img, #pc-dialog img, #pc-dialog script").count(), 0);
        assert.match(await page.locator("#pc-modal-title").textContent(), /<img/);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
      });
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(passed + " passed");
