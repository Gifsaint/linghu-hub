// Integration tests for member-api against local mocks (Supabase auth/REST + Gumroad are MOCKED).
// Run: deno run -A tests/members/api_test.mjs   (starts the real Edge Function code with Deno.serve)
import { startMock } from "./mock_backend.mjs";

const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port;
const FN_PORT = 18795;
Object.assign(Deno.env.toObject(), {});
Deno.env.set("SUPABASE_URL", base);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("GUMROAD_API_BASE", base);
Deno.env.set("ALLOWED_ORIGINS", "*");
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 300));
const FN = "http://127.0.0.1:8000/";

let pass = 0, fail = 0;
function ok(cond, name, extra = "") { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } }

const S = mock.state;
const future = new Date(Date.now() + 20 * 86400e3).toISOString();
const past = new Date(Date.now() - 5 * 86400e3).toISOString();
function lic(product, purchase, status = 200) { return { product, status, body: status === 200 ? { success: true, uses: 0, purchase } : purchase }; }
S.gumroad = {
  "AAAA1111-BBBB2222-CCCC3333-DDDD4444": lic("xaeolo", { email: "life@example.com", sale_id: "s-life", refunded: false, disputed: false, chargebacked: false, recurrence: null }),
  "LIFE-REFUNDED-0001-0002": lic("xaeolo", { email: "refund@example.com", sale_id: "s-ref", refunded: true }),
  "MMMM1111-BBBB2222-CCCC3333-DDDD4444": lic("rsidll", { email: "month@example.com", sale_id: "s-mon", recurrence: "monthly", subscription_cancelled_at: null, subscription_ended_at: null, subscription_failed_at: null }),
  "MMMM-CANCLEDACTIVE-0001": lic("rsidll", { email: "c1@example.com", sale_id: "s-c1", recurrence: "yearly", subscription_cancelled_at: future }),
  "MMMM-CANCLEDENDED-0001": lic("rsidll", { email: "c2@example.com", sale_id: "s-c2", recurrence: "monthly", subscription_cancelled_at: past }),
  "MMMM-FAILED-0001-0002": lic("rsidll", { email: "f@example.com", sale_id: "s-f", recurrence: "monthly", subscription_failed_at: past }),
  "MMMM-DISABLED-0001-0002": { product: "rsidll", status: 404, body: { success: false, message: "This license key has been disabled." } },
  "MMMM-REVOKED-0001-0002": { product: "rsidll", status: 404, body: { success: false, message: "Access to the purchase associated with this license has expired." } },
};
// packs: 3 published + 1 unpublished, fake links
S.packs.push(
  { id: "p1", slug: "old", title: "旧资料", category: "A", description: "", format: "", pack_date: "2026-10-01", featured: false, is_free: false, published: true, sort_order: 1, folder_url: "https://drive.example/old", zip_url: null, created_at: "2026-10-01" },
  { id: "p2", slug: "mid", title: "中间资料 Codex", category: "B", description: "codex", format: "", pack_date: "2026-12-01", featured: false, is_free: false, published: true, sort_order: 1, folder_url: "https://drive.example/mid", zip_url: "https://drive.example/midzip", created_at: "2026-12-01" },
  { id: "p3", slug: "new", title: "最新资料", category: "A", description: "", format: "", pack_date: "2026-12-20", featured: true, is_free: false, published: true, sort_order: 1, folder_url: null, zip_url: "https://drive.example/new", created_at: "2026-12-20" },
  { id: "p4", slug: "hidden", title: "未发布", category: "A", description: "", format: "", pack_date: "2026-12-22", featured: false, is_free: false, published: false, sort_order: 1, folder_url: "https://drive.example/hidden", zip_url: null, created_at: "2026-12-22" },
);

async function signup(email, password = "password123") {
  const r = await fetch(base + "/auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password }) });
  return { status: r.status, body: await r.json() };
}
async function call(token, action, payload = {}) {
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify({ action, ...payload }) });
  let data = {}; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

console.log("member-api integration (mocked Supabase + Gumroad)");
// product_ids unset in member_settings -> activation and reset fail closed
{
  const pre = await signup("pre@example.com");
  let x = await call(pre.body.access_token, "activate", { license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444" });
  ok(x.status === 503 && x.data.error === "activation_not_configured" && /配置中/.test(x.data.message), "product_ids unset -> activate fails closed with Chinese message", JSON.stringify(x));
  x = await call(null, "reset_with_license", { email: "pre@example.com", license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444", new_password: "newpassword1" });
  ok(x.status === 503 && x.data.error === "activation_not_configured", "product_ids unset -> password reset fails closed", JSON.stringify(x));
  S.settings.find((r) => r.key === "gumroad_product_id_membership").value = "rsidll";
  x = await call(pre.body.access_token, "activate", { license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444" });
  ok(x.status === 503, "only one product_id set -> still fails closed", JSON.stringify(x));
  S.users.length = 0;
  await new Promise((r) => setTimeout(r, 61000)); // settings cache TTL
  S.settings.find((r) => r.key === "gumroad_product_id_lifetime").value = "xaeolo";
}
// unauthenticated
let r = await call(null, "library"); ok(r.status === 401, "library without login -> 401");
r = await call("tok-bogus", "status"); ok(r.status === 401, "status with invalid token -> 401");

// user registers with someone else's purchase email, no key
const eve = await signup("life@example.com");
ok(eve.status === 200, "register account with a buyer's email succeeds as an account");
r = await call(eve.body.access_token, "library");
ok(r.status === 403 && !JSON.stringify(r.data).includes("drive.example"), "same email as buyer but no license -> no library, no links", JSON.stringify(r.data));
r = await call(eve.body.access_token, "activate", { license_key: "life@example.com" });
ok(r.status === 400, "typing an email instead of a key is rejected");

// lifetime buyer activates
r = await call(eve.body.access_token, "activate", { license_key: " aaaa1111-bbbb2222-cccc3333-dddd4444 " });
ok(r.status === 200 && r.data.active && r.data.plan === "lifetime", "lifetime key activates (normalized)", JSON.stringify(r.data));
r = await call(eve.body.access_token, "library");
ok(r.status === 200 && r.data.packs.length === 3, "active member gets published packs only", JSON.stringify(r.data.packs?.map(p=>p.id)));
ok(r.data.packs[0].id === "new" && r.data.packs[2].id === "old", "packs newest first");
ok(r.data.packs[0].zip === "https://drive.example/new", "links returned to active member");
ok(!JSON.stringify(r.data).includes("AAAA1111"), "license key is not echoed back");

// another account cannot reuse the same key
const mallory = await signup("mallory@example.com");
r = await call(mallory.body.access_token, "activate", { license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444" });
ok(r.status === 409, "key already bound to another account -> 409");
r = await call(mallory.body.access_token, "library"); ok(r.status === 403, "second account still has no library");

// refunded lifetime
const ref = await signup("refund@example.com");
r = await call(ref.body.access_token, "activate", { license_key: "LIFE-REFUNDED-0001-0002" });
ok(r.status === 200 && !r.data.active && r.data.state === "refunded", "refunded lifetime key -> inactive", JSON.stringify(r.data));
r = await call(ref.body.access_token, "library"); ok(r.status === 403, "refunded -> library 403");

// monthly active, then cancelled later -> loses access on recheck
const mon = await signup("month@example.com");
r = await call(mon.body.access_token, "activate", { license_key: "MMMM1111-BBBB2222-CCCC3333-DDDD4444" });
ok(r.status === 200 && r.data.active && r.data.plan === "monthly", "monthly subscription active", JSON.stringify(r.data));
S.gumroad["MMMM1111-BBBB2222-CCCC3333-DDDD4444"] = lic("rsidll", { email: "month@example.com", sale_id: "s-mon", recurrence: "monthly", subscription_cancelled_at: past });
S.licenses.find((l) => l.sale_id === "s-mon").verified_at = new Date(Date.now() - 7 * 3600e3).toISOString();
r = await call(mon.body.access_token, "library");
ok(r.status === 403 && r.data.state === "cancelled", "cancelled+ended subscription loses access at next recheck", JSON.stringify(r.data));

// cancelled but paid period not over -> still active
const c1 = await signup("c1@example.com");
r = await call(c1.body.access_token, "activate", { license_key: "MMMM-CANCLEDACTIVE-0001" });
ok(r.status === 200 && r.data.active && r.data.plan === "yearly", "cancelled yearly keeps access until period end", JSON.stringify(r.data));

// disabled / revoked / unknown
const c2 = await signup("c2@example.com");
r = await call(c2.body.access_token, "activate", { license_key: "MMMM-CANCLEDENDED-0001" });
ok(r.status === 200 && !r.data.active, "already ended subscription cannot activate");
r = await call(c2.body.access_token, "activate", { license_key: "MMMM-DISABLED-0001-0002" });
ok(r.status === 200 && !r.data.active && r.data.state === "disabled", "disabled license -> inactive", JSON.stringify(r.data));
r = await call(c2.body.access_token, "activate", { license_key: "MMMM-REVOKED-0001-0002" });
ok(r.status === 200 && !r.data.active && r.data.state === "revoked", "revoked purchase -> inactive", JSON.stringify(r.data));
r = await call(c2.body.access_token, "activate", { license_key: "ZZZZ0000-0000-0000-0000" });
ok(r.status === 404, "unknown key -> 404");

// Gumroad down: within grace keep access, beyond grace fail closed
const g = S.licenses.find((l) => l.sale_id === "s-life");
g.verified_at = new Date(Date.now() - 7 * 3600e3).toISOString();
S.gumroadDown = true;
r = await call(eve.body.access_token, "library"); ok(r.status === 200, "Gumroad down, verified 7h ago -> still served (grace)");
g.verified_at = new Date(Date.now() - 80 * 3600e3).toISOString();
r = await call(eve.body.access_token, "library"); ok(r.status === 403 && r.data.state === "unverified", "Gumroad down > 72h -> access closed", JSON.stringify(r.data));
S.gumroadDown = false;
r = await call(eve.body.access_token, "library"); ok(r.status === 200, "Gumroad back -> access restored");

// owner block override
S.overrides.push({ user_id: eve.body.user.id, access: "block" });
r = await call(eve.body.access_token, "library"); ok(r.status === 403 && r.data.state === "blocked", "owner block override denies access");
S.overrides.length = 0;

// password reset with license
r = await call(null, "reset_with_license", { email: "life@example.com", license_key: "MMMM-FAILED-0001-0002", new_password: "newpassword1" });
ok(r.status === 400, "reset with a key not bound to that account -> rejected");
r = await call(null, "reset_with_license", { email: "mallory@example.com", license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444", new_password: "newpassword1" });
ok(r.status === 400, "reset other account with someone else's key -> rejected");
r = await call(null, "reset_with_license", { email: "life@example.com", license_key: "AAAA1111-BBBB2222-CCCC3333-DDDD4444", new_password: "newpassword1" });
ok(r.status === 200, "reset with own bound key -> ok", JSON.stringify(r.data));
let lg = await fetch(base + "/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email: "life@example.com", password: "newpassword1" }) });
ok(lg.status === 200, "login with new password works");

// brute force throttle
const bf = await signup("bf@example.com");
let last;
for (let i = 0; i < 10; i++) last = await call(bf.body.access_token, "activate", { license_key: "ZZZZ0000-0000-0000-00" + String(10 + i) });
ok(last.status === 429, "repeated bad keys -> 429 throttled", String(last.status));

// logout invalidates token (mock) -> 401
const tok = eve.body.access_token;
await fetch(base + "/auth/v1/logout", { method: "POST", headers: { Authorization: "Bearer " + tok } });
r = await call(tok, "library"); ok(r.status === 401, "after logout token no longer works");

console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close();
Deno.exit(fail ? 1 : 0);
