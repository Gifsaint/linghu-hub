// Pack guide tests: public tags/steps, members-only core prompts.
// Local mock: deno run -A tests/members/pack_guide_test.mjs
// Optional: PACK_GUIDES_FILE=/private/guides.json also scans the repo for the full real prompts.
// Live read-only: LIVE=1 deno run -A tests/members/pack_guide_test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("  ✓ " + name); }

function repoFiles(dir = ROOT, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "node_modules") continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) repoFiles(f, out);
    else if (/\.(html?|m?js|ts|json|css|md|txt|sql|py|sh|gs|ya?ml)$/i.test(e.name)) out.push(f);
  }
  return out;
}
const files = repoFiles().map((f) => [path.relative(ROOT, f), fs.readFileSync(f, "utf8")]);

await check("public repository contains no locked prompt text (fingerprints)", () => {
  const fp = JSON.parse(fs.readFileSync(new URL("./locked_prompt_fingerprints.json", import.meta.url), "utf8"));
  const want = new Set(fp.sha256_prefix);
  assert(want.size > 0);
  const seen = new Set();
  for (const [name, text] of files) {
    for (const line of text.split("\n")) {
      if (line.length < fp.window || !/[\u4e00-\u9fff]/.test(line)) continue;
      for (let i = 0; i + fp.window <= line.length; i++) {
        const w = line.slice(i, i + fp.window);
        if (seen.has(w)) continue;
        seen.add(w);
        const h = crypto.createHash("sha256").update(w).digest("hex").slice(0, 24);
        assert(!want.has(h), "locked prompt text found in " + name);
      }
    }
  }
});
const realFile = Deno.env.get("PACK_GUIDES_FILE");
if (realFile) await check("public repository contains none of the real locked prompts", () => {
  const real = JSON.parse(fs.readFileSync(realFile, "utf8")).filter((g) => !g.free && g.prompt.length >= 6);
  for (const g of real) for (const [name, text] of files) {
    assert(!text.includes(g.prompt) && !text.includes(JSON.stringify(g.prompt).slice(1, -1)), "locked prompt of " + g.slug + " in " + name);
  }
});
await check("frontend embeds no prompt data and keeps GA4 and YouTube sync markers", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert(html.includes("G-15K6QK8C6S") && html.includes("yt-source") && /YT_FEATURED_/.test(html) && /YT_MORE_/.test(html));
  for (const [name, text] of files) if (/^(index\.html|members\/|assets\/)/.test(name)) assert(!/"core_prompt"\s*:/.test(text), name);
});

if (Deno.env.get("LIVE") === "1") {
  const cfg = fs.readFileSync(path.join(ROOT, "assets/member-config.js"), "utf8");
  const key = cfg.match(/supabaseAnonKey:\s*"([^"]+)"/)[1];
  const base = "https://jvmnkduemptuyrjwzuyp.supabase.co";
  const headers = { apikey: key, Authorization: "Bearer " + key, Origin: "https://gifsaint.github.io" };
  await check("live: anon cannot read member_pack_guides directly", async () => {
    const r = await fetch(base + "/rest/v1/member_pack_guides?select=*", { headers });
    const body = await r.text();
    assert(r.status === 401 || r.status === 403 || (r.status === 200 && body.trim() === "[]"), String(r.status));
  });
  await check("live: anon cannot load the member library", async () => {
    const r = await fetch(base + "/functions/v1/member-api", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ action: "library" }) });
    assert.equal(r.status, 401);
    assert(!(await r.text()).includes("core_prompt"));
  });
  await check("live: public catalog has prompts only on free packs", async () => {
    const r = await fetch(base + "/functions/v1/member-api/public-catalog", { headers });
    const data = await r.json();
    assert.equal(r.status, 200);
    for (const p of data.packs) if (!p.is_free) assert(!("core_prompt" in p) && !("prompt_hint" in p), p.slug);
    console.log("    packs with tags:", data.packs.filter((p) => p.tool_tags?.length).length, "/", data.packs.length);
  });
} else {
  const { startMock } = await import("./mock_backend.mjs");
  const { publicGuideView } = await import("../../supabase/functions/_shared/pack_guide_logic.js");
  const mock = await startMock();
  const S = mock.state;
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:" + mock.port);
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
  Deno.env.set("SUPABASE_ANON_KEY", "anon");
  Deno.env.set("ALLOWED_ORIGINS", "https://gifsaint.github.io");
  await import("../../supabase/functions/member-api/index.ts");
  await new Promise((r) => setTimeout(r, 300));
  const FN = "http://127.0.0.1:8000/member-api";
  const LOCKED = "MOCK-LOCKED-PROMPT 仅会员可见", FREE = "MOCK-FREE-PROMPT", HIDDEN = "MOCK-HIDDEN-PROMPT";
  const steps = ["第一步", "第二步", "第三步"];
  const pack = (slug, extra = {}) => ({ id: slug, slug, title: "资料 " + slug, category: "其他", description: "", format: "", pack_date: "2026-12-24",
    featured: false, is_free: false, published: true, sort_order: 0, created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z",
    folder_url: "https://drive.google.com/drive/folders/MockFolder" + slug + "0000", ...extra });
  const guide = (slug, core_prompt, extra = {}) => ({ slug, tool_tags: ["Codex", "手機可用"], usage_steps: steps, core_prompt, prompt_hint: "MOCK-HINT-" + slug, ...extra });
  S.packs.push(pack("locked"), pack("free", { is_free: true }), pack("hidden", { published: false, is_free: true }), pack("empty"), pack("plain"), pack("leaky"));
  S.guides.push(guide("locked", LOCKED), guide("free", FREE), guide("hidden", HIDDEN), guide("empty", null),
    guide("leaky", null, { tool_tags: ["Claude", "https://example.com/x"], usage_steps: ["a", "MockFolderlocked0000", "c"] }));
  const call = async (action, token, extra = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const r = await fetch(FN, { method: "POST", headers, body: JSON.stringify({ action, ...extra }) });
    return { status: r.status, data: await r.json() };
  };
  const noSecret = (d) => { const t = JSON.stringify(d); for (const s of [LOCKED, HIDDEN, "MOCK-HINT-locked"]) assert(!t.includes(s), s); };

  const cat = await (await fetch(FN + "/public-catalog?select=*&is_free=true")).json();
  const by = Object.fromEntries(cat.packs.map((p) => [p.slug, p]));
  await check("anon sees tags and steps but no locked prompt", () => {
    assert.deepEqual(by.locked.tool_tags, ["Codex", "手機可用"]);
    assert.deepEqual(by.locked.usage_steps, steps);
    assert(!("core_prompt" in by.locked) && !("prompt_hint" in by.locked));
    noSecret(cat);
  });
  await check("free pack prompt is public; packs without a guide are unchanged", () => {
    assert.equal(by.free.core_prompt, FREE);
    assert(!("tool_tags" in by.plain));
  });
  await check("POST public_catalog does not leak either", async () => noSecret((await call("public_catalog", null, { slug: "locked" })).data));
  await check("links in public guide fields are dropped", () => {
    assert.deepEqual(by.leaky.tool_tags, ["Claude"]);
    assert.deepEqual(by.leaky.usage_steps, []);
  });
  await check("view refuses a prompt for a locked pack even if one is passed in", async () => {
    const v = await publicGuideView(pack("locked"), guide("locked", LOCKED), guide("locked", LOCKED));
    noSecret(v);
    const w = await publicGuideView(pack("free", { is_free: true }), guide("free", ""), guide("free", "see https://drive.google.com/x"));
    assert(!("core_prompt" in w));
  });
  await check("anon and forged tokens cannot read locked prompts", async () => {
    for (const t of [null, "anon", "forged"]) { const r = await call("library", t); assert.equal(r.status, 401); noSecret(r.data); }
    const r = await fetch("http://127.0.0.1:" + mock.port + "/rest/v1/member_pack_guides?select=*", { headers: { apikey: "anon" } });
    assert.equal(r.status, 401); await r.text();
  });
  const user = (name) => { const id = "00000000-0000-4000-8000-" + (100 + S.users.length); const email = name + "@example.com"; S.users.push({ id, email }); S.tokens["t-" + name] = id; return { id, email, token: "t-" + name }; };
  const none = user("none");
  await check("logged-in non-member gets no locked prompt", async () => {
    const r = await call("library", none.token); assert.equal(r.status, 403); noSecret(r.data);
  });
  for (const plan of ["monthly", "yearly", "lifetime"]) {
    const u = user(plan);
    S.emailStatus.push({ email: u.email, user_id: u.id, active: true, state: "active", product_key: plan === "lifetime" ? "lifetime" : "membership",
      recurrence: plan === "lifetime" ? null : plan, verified_at: new Date().toISOString(), access_until: null });
    await check(plan + " member receives locked prompts", async () => {
      const r = await call("library", u.token);
      assert.equal(r.status, 200);
      const m = Object.fromEntries(r.data.packs.map((p) => [p.id, p]));
      assert.equal(m.locked.core_prompt, LOCKED);
      assert.equal(m.locked.prompt_hint, "MOCK-HINT-locked");
      assert.deepEqual(m.locked.usage_steps, steps);
      assert(!("core_prompt" in m.empty));
      assert(!m.hidden);
    });
  }
  await check("guide table failure does not break catalog or library", async () => {
    S.guides = null;
    const r = await fetch(FN + "/public-catalog"); assert.equal(r.status, 200); assert.equal((await r.json()).packs.length, 5);
    const l = await call("library", "t-monthly"); assert.equal(l.status, 200); assert.equal(l.data.packs.length, 5);
  });
}
console.log(passed + " passed");
Deno.exit(0);
