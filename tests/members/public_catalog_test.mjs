// Public catalog API tests.
// Local mock: deno run -A tests/members/public_catalog_test.mjs
// Live read-only check: LIVE=1 deno run -A tests/members/public_catalog_test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";

const ALLOWED = ["id", "slug", "title", "category", "description", "format", "pack_date", "featured", "is_free", "sort_order", "updated_at"].sort();
const PARENT_HASH = "f886e3922675033e10f7323d442604ee08dbb1ead3feb502fa6d4757a13f1fcd";
const live = Deno.env.get("LIVE") === "1";
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("  ✓ " + name); }

function assertSafe(data, secrets = []) {
  assert.equal(data.ok, true);
  assert.deepEqual(Object.keys(data).sort(), ["count", "ok", "packs"]);
  assert.equal(data.count, data.packs.length);
  for (const p of data.packs) {
    const extra = "tool_tags" in p ? ["tool_tags", "usage_steps", ...(p.is_free && "core_prompt" in p ? ["core_prompt", "prompt_hint"] : [])] : [];
    assert.deepEqual(Object.keys(p).sort(), [...ALLOWED, ...extra, ...("pack_version" in p ? ["pack_version", "pack_updated_on"] : [])].sort());
    const text = JSON.stringify({ ...p, core_prompt: undefined });
    assert(!/drive\.google\.com|https?:\/\//i.test(text), "link found in " + p.slug);
    for (const secret of secrets) assert(!text.includes(secret), "private value found in " + p.slug);
    for (const value of Object.values(p)) {
      if (typeof value !== "string") continue;
      for (const run of value.match(/[A-Za-z0-9_-]{33,}/g) || []) {
        for (let i = 0; i + 33 <= run.length; i++) {
          const h = crypto.createHash("sha256").update(run.slice(i, i + 33)).digest("hex");
          assert.notEqual(h, PARENT_HASH, "parent folder found in " + p.slug);
        }
      }
    }
  }
}

if (live) {
  const cfg = fs.readFileSync(new URL("../../assets/member-config.js", import.meta.url), "utf8");
  const key = cfg.match(/supabaseAnonKey:\s*"([^"]+)"/)[1];
  const base = "https://jvmnkduemptuyrjwzuyp.supabase.co";
  const headers = { apikey: key, Authorization: "Bearer " + key, Origin: "https://gifsaint.github.io" };
  const r = await fetch(base + "/functions/v1/member-api/public-catalog", { headers });
  const data = await r.json();
  await check("live public catalog returns HTTP 200 and all active packs", () => {
    assert.equal(r.status, 200);
    assert(data.packs.length >= 51);
    assert.equal(new Set(data.packs.map(p => p.slug)).size, data.packs.length);
    assert.equal(r.headers.get("access-control-allow-origin"), "https://gifsaint.github.io");
  });
  await check("live catalog contains only allowlisted fields and no links", () => assertSafe(data));
  await check("live catalog has 4 free packs and the rest locked", () => {
    assert.equal(data.packs.filter(p => p.is_free).length, 4);
    assert.equal(data.packs.filter(p => !p.is_free).length, data.packs.length - 4);
  });
  await check("existing early-access teaser still works", async () => {
    const t = await fetch(base + "/functions/v1/member-api/early-access-teaser", { headers });
    assert.equal(t.status, 200);
    assert(Array.isArray((await t.json()).early_access));
  });
  await check("anonymous member library remains blocked", async () => {
    const t = await fetch(base + "/functions/v1/member-api", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ action: "library" }) });
    assert.equal(t.status, 401);
    await t.text();
  });
  await check("anonymous direct table access remains blocked", async () => {
    const t = await fetch(base + "/rest/v1/member_packs?select=slug", { headers });
    const body = await t.text();
    assert(t.status === 401 || t.status === 403 || (t.status === 200 && body.trim() === "[]"), String(t.status));
  });
} else {
  const { startMock } = await import("./mock_backend.mjs");
  const mock = await startMock();
  const S = mock.state;
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:" + mock.port);
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
  Deno.env.set("SUPABASE_ANON_KEY", "anon");
  Deno.env.set("ALLOWED_ORIGINS", "https://gifsaint.github.io");
  await import("../../supabase/functions/member-api/index.ts");
  await new Promise(r => setTimeout(r, 300));
  const FN = "http://127.0.0.1:8000/member-api";
  const cats = ["AI 智能体与工具", "一本书一把神器", "人类作弊器", "知识管理与认知", "一人公司与商业", "视觉与视频流", "投资研究"];
  for (let i = 0; i < 51; i++) S.packs.push({
    id: "id-" + i, slug: "pack-" + i, title: "资料包 " + i, category: cats[i % cats.length],
    description: "公开介绍 " + i, format: "文件夹 + ZIP", pack_date: "2026-12-01",
    featured: i < 3, is_free: i < 4, published: true, sort_order: i,
    folder_url: "https://drive.google.com/drive/folders/PrivateFolder" + String(i).padStart(4, "0"),
    zip_url: "https://drive.google.com/file/d/PrivateZipFile" + String(i).padStart(4, "0") + "/view",
    drive_url: "https://example.com/extra", url: "https://example.com/extra2", resource_url: "https://example.com/extra3",
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  });
  S.packs.push({ ...S.packs[0], id: "hidden", slug: "hidden", published: false });
  const before = JSON.stringify(S.packs);
  const get = async (suffix = "") => {
    const r = await fetch(FN + "/public-catalog" + suffix, { headers: { Origin: "https://gifsaint.github.io" } });
    return { r, data: await r.json() };
  };
  const { r, data } = await get();
  await check("public catalog returns HTTP 200 and all 51 active packs", () => {
    assert.equal(r.status, 200);
    assert.equal(data.packs.length, 51);
    assert(!data.packs.some(p => p.slug === "hidden"));
    assert.equal(r.headers.get("access-control-allow-origin"), "https://gifsaint.github.io");
  });
  await check("every pack contains only allowlisted fields and no download links", () => {
    assertSafe(data, ["PrivateFolder", "PrivateZipFile"]);
    assert.equal(data.packs.find(p => p.slug === "pack-5").description, "公开介绍 5");
    assert.equal(data.packs.filter(p => p.is_free).length, 4);
  });
  await check("query parameters cannot expand the returned fields", async () => {
    const x = await get("?select=*&published=false&include_links=true");
    assert.deepEqual(x.data, data);
  });
  await check("POST public_catalog matches GET", async () => {
    const x = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "public_catalog" }) });
    assert.equal(x.status, 200);
    assert.deepEqual(await x.json(), data);
  });
  await check("catalog reads do not modify packs", () => assert.equal(JSON.stringify(S.packs), before));
  await check("accidental links and private IDs in metadata are removed", async () => {
    const saved = S.packs;
    const leaks = [
      "https://drive.google.com/drive/folders/UnknownFolder123",
      "http://example.com/download.zip",
      "drive.google.com/open?id=abc",
      "https%3A%2F%2Fexample.com%2Fsecret",
      "PrivateFolder0007",
      "//example.com/file",
      "www.example.com",
    ];
    const parent = Deno.env.get("CATALOG_PARENT_ID");
    if (parent) leaks.push(parent);
    S.packs = saved.map((p, i) => i === 5 ? { ...p } : p);
    for (const leak of leaks) {
      S.packs[5] = { ...saved[5], description: "误填 " + leak, format: leak };
      const x = await get();
      assert.equal(x.r.status, 200);
      const p = x.data.packs.find(p => p.slug === "pack-5");
      assert.equal(p.description, "", leak);
      assert.equal(p.format, "", leak);
      assertSafe(x.data, ["PrivateFolder", "PrivateZipFile"]);
    }
    S.packs = saved;
  });
  await check("existing public and authenticated routes remain compatible", async () => {
    const t = await fetch(FN + "/early-access-teaser");
    assert.equal(t.status, 200);
    assert.deepEqual((await t.json()).early_access, []);
    const lib = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "library" }) });
    assert.equal(lib.status, 401);
    await lib.text();
    const unknown = await fetch(FN + "/unknown");
    assert.equal(unknown.status, 405);
    await unknown.text();
    const opt = await fetch(FN + "/public-catalog", { method: "OPTIONS", headers: { Origin: "https://gifsaint.github.io" } });
    assert.equal(opt.status, 200);
    await opt.text();
  });
  await check("homepage retains only free trial download links", () => {
    const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    const m = html.match(/<script type="application\/json" id="pc-free-data">(.*?)<\/script>/s);
    assert(m);
    const free = JSON.parse(m[1]);
    assert.equal(free.length, 4);
    assert(!html.includes('id="res-data"'));
    const js = fs.readFileSync(new URL("../../assets/pack-catalog.js", import.meta.url), "utf8");
    assert(!/\.innerHTML|insertAdjacentHTML|document\.write/.test(js));
  });
  await check("database failure returns a generic error", async () => {
    const saved = S.packs;
    S.packs = null;
    const x = await get();
    S.packs = saved;
    assert.equal(x.r.status, 500);
    assert.equal(x.data.ok, false);
    assert(!x.data.packs);
  });
}
console.log(passed + " passed");
Deno.exit(0);
