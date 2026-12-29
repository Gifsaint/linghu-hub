// API tests for the pack upgrade badge. Run: deno run -A tests/members/pack_version_test.mjs
import assert from "node:assert/strict";
import { startMock } from "./mock_backend.mjs";
import { packVersionView } from "../../supabase/functions/_shared/public_catalog_logic.js";

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("  ✓ " + name); }
const mock = await startMock();
const S = mock.state;
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:" + mock.port);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("ALLOWED_ORIGINS", "https://gifsaint.github.io");
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 300));
const FN = "http://127.0.0.1:8000/member-api";
["2026-12-20", "2026-11-10", "2026-11-10", "2026-10-01"].forEach((d, i) => S.packs.push({
  id: "id" + i, slug: "p" + i, title: "资料 " + i, category: "其他", description: "", format: "", pack_date: d,
  featured: false, is_free: false, published: true, sort_order: 10 - i, created_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z",
  folder_url: "https://drive.google.com/drive/folders/MockFolder" + i + "00000", pack_version: null, pack_updated_on: null,
}));
S.guides.push({ slug: "p3", tool_tags: ["Codex"], usage_steps: ["a", "b", "c"], core_prompt: "MOCK-LOCKED", prompt_hint: "" });
const id = "00000000-0000-4000-8000-000000000100", email = "m@example.com";
S.users.push({ id, email }); S.tokens.t = id;
S.emailStatus.push({ email, user_id: id, active: true, state: "active", product_key: "lifetime", recurrence: null, verified_at: new Date().toISOString(), access_until: null });
const cat = async () => (await (await fetch(FN + "/public-catalog")).json()).packs;
const lib = async () => { const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer t" }, body: JSON.stringify({ action: "library" }) }); assert.equal(r.status, 200); return (await r.json()).packs; };
const V = { pack_version: "v2.0", pack_updated_on: "2026-12-29" };
const strip = (l) => l.map(({ pack_version, pack_updated_on, ...rest }) => rest);
const c0 = await cat(), l0 = await lib();
await check("packs without a version keep their original shape", () => {
  for (const p of [...c0, ...l0]) assert(!("pack_version" in p) && !("pack_updated_on" in p));
});
Object.assign(S.packs[3], V);
const c1 = await cat(), l1 = await lib();
await check("public catalog and member library expose both fields", () => {
  for (const p of [c1.find((x) => x.slug === "p3"), l1.find((x) => x.id === "p3")]) {
    assert.equal(p.pack_version, "v2.0"); assert.equal(p.pack_updated_on, "2026-12-29");
  }
});
await check("order, first-release date and other fields are unchanged", () => {
  assert.deepEqual(strip(c1), c0); assert.deepEqual(strip(l1), l0);
  assert.equal(l1[3].date, "2026-10-01");
});
await check("upgraded locked pack still leaks nothing", () => {
  const t = JSON.stringify(c1); assert(!t.includes("MOCK-LOCKED") && !t.includes("MockFolder"));
});
await check("partial or invalid values are dropped", async () => {
  for (const bad of [{ pack_version: "v2.0" }, { pack_updated_on: "2026-12-29" }, { ...V, pack_version: "https://example.com" },
    { ...V, pack_version: "MockFolder000000" }, { ...V, pack_version: "<b>v2</b>" }, { ...V, pack_updated_on: "soon" }]) {
    assert.deepEqual(packVersionView(bad), {});
    Object.assign(S.packs[0], { pack_version: null, pack_updated_on: null }, bad);
    assert(!("pack_version" in (await cat()).find((x) => x.slug === "p0")));
    assert(!("pack_version" in (await lib()).find((x) => x.id === "p0")));
  }
});
console.log(passed + " passed");
Deno.exit(0);
