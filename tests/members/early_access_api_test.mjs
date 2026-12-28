// Local early-access API tests (Supabase MOCKED; no real backend).
// Run: deno run -A tests/members/early_access_api_test.mjs
import { startMock } from "./mock_backend.mjs";
import assert from "node:assert/strict";
import { youtubeId } from "../../supabase/functions/_shared/early_access_logic.js";

const mock = await startMock();
const S = mock.state;
const base = "http://127.0.0.1:" + mock.port;
Deno.env.set("SUPABASE_URL", base);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("ALLOWED_ORIGINS", "https://gifsaint.github.io");
await import("../../supabase/functions/member-api/index.ts");
await new Promise(r => setTimeout(r, 300));
const FN = "http://127.0.0.1:8000/member-api";

const VID = "TestVideo01";
const video = "https://youtu.be/" + VID;
const pack = "https://drive.google.com/drive/folders/PrivateTestFolder123";
const pinned = "私密置顶整理：仅会员可见的完整内容";
const row = (slug, extra = {}) => ({
  id: slug, slug, title: "测试新片", subtitle: "公开简介", thumbnail_url: "https://example.com/cover.jpg",
  scheduled_public_at: "2026-12-29T10:00:00Z", status: "early_access", is_active: true, sort_order: 0,
  unlisted_youtube_url: video, delivery_pack_title: "当期资料包", delivery_pack_url: pack, pinned_comment: pinned, ...extra,
});
S.earlyAccess.push(
  row("active"),
  row("accidental", { thumbnail_url: "https://i.ytimg.com/vi/" + VID + "/hqdefault.jpg", subtitle: "误填 " + pack }),
  row("inactive", { is_active: false }),
  row("archived", { status: "archived" }),
  row("public", { status: "public" }),
);

async function call(action, token, extra = {}) {
  const headers = { "Content-Type": "application/json", Origin: "https://gifsaint.github.io" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await fetch(FN, { method: "POST", headers, body: JSON.stringify({ action, ...extra }) });
  return { status: r.status, data: await r.json() };
}
let passed = 0;
function check(name, fn) { fn(); passed++; console.log("  ✓ " + name); }

const teaserR = await fetch(FN + "/early-access-teaser", { headers: { Origin: "https://gifsaint.github.io" } });
const teaser = await teaserR.json();
check("public teaser returns only allowlisted fields", () => {
  assert.equal(teaserR.status, 200);
  assert.deepEqual(teaser.early_access.map(x => x.slug).sort(), ["accidental", "active", "public"]);
  for (const x of teaser.early_access) assert.deepEqual(Object.keys(x).sort(),
    ["delivery_pack_title", "id", "scheduled_public_at", "slug", "status", "subtitle", "thumbnail_url", "title"]);
  const text = JSON.stringify(teaser);
  for (const secret of [VID, pack, pinned]) assert(!text.includes(secret));
  assert.equal(teaser.early_access.find(x => x.slug === "active").thumbnail_url, "https://example.com/cover.jpg");
});
const postTeaser = await call("early_access_teaser");
check("POST teaser matches GET teaser", () => assert.deepEqual(postTeaser.data, teaser));

for (const action of ["library", "early_access"]) {
  const r = await call(action);
  check("unauthenticated " + action + " is 401", () => {
    assert.equal(r.status, 401);
    assert(!JSON.stringify(r.data).includes(VID));
  });
}

function user(name) {
  const id = "00000000-0000-4000-8000-" + String(100 + S.users.length);
  const email = name + "@example.com";
  S.users.push({ id, email });
  S.tokens["token-" + name] = id;
  return { id, email, token: "token-" + name };
}
S.packs.push({ slug: "p1", title: "资料包", category: "其他", pack_date: "2026-12-24", created_at: "2026-12-24T00:00:00Z", published: true, folder_url: "https://example.com/p1" });

for (const plan of ["monthly", "yearly", "lifetime", "granted"]) {
  const u = user(plan);
  if (plan === "granted") S.overrides.push({ user_id: u.id, access: "grant" });
  else S.emailStatus.push({
    email: u.email, user_id: u.id, active: true, state: "active",
    product_key: plan === "lifetime" ? "lifetime" : "membership",
    recurrence: plan === "lifetime" ? null : plan,
    verified_at: new Date().toISOString(), access_until: null,
  });
  const r = await call("library", u.token);
  check(plan + " member receives early access and existing packs", () => {
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.plan, plan);
    assert.equal(r.data.packs.length, 1);
    assert.deepEqual(r.data.early_access.map(x => x.slug), ["active", "accidental"]);
    assert.equal(r.data.early_access[0].unlisted_youtube_id, VID);
    assert.equal(r.data.early_access[0].delivery_pack_url, pack);
    assert.equal(r.data.early_access[0].pinned_comment, pinned);
  });
}

const none = user("none");
const blocked = user("blocked");
S.founding.push({ email: blocked.email, active: true, plan: "lifetime" });
S.overrides.push({ user_id: blocked.id, access: "block" });
for (const u of [none, blocked]) {
  const r = await call("library", u.token);
  check(u.email + " gets no private content", () => {
    assert.equal(r.status, 403);
    assert(!JSON.stringify(r.data).includes(VID));
  });
}

check("YouTube URL parsing", () => {
  for (const u of [video, "https://www.youtube.com/watch?v=" + VID, "https://youtube.com/shorts/" + VID,
    "https://www.youtube.com/live/" + VID, "https://www.youtube-nocookie.com/embed/" + VID]) assert.equal(youtubeId(u), VID);
  for (const u of ["javascript:alert(1)", "https://evil.example/watch?v=" + VID, "http://youtu.be/" + VID]) assert.equal(youtubeId(u), null);
});

S.earlyAccess = null;
const fallback = await call("library", "token-monthly");
check("early-access failure does not break the existing library", () => {
  assert.equal(fallback.status, 200);
  assert.equal(fallback.data.packs.length, 1);
  assert.equal(fallback.data.early_access_error, true);
  assert.deepEqual(fallback.data.early_access, []);
});

console.log(passed + " passed");
Deno.exit(0);
