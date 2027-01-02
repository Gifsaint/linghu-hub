// Self-service first login (purchase email + Gumroad license key) against local mocks (Supabase and Gumroad MOCKED).
// Run: deno run -A tests/members/self_activation_api_test.mjs
import { startMock } from "./mock_backend.mjs";
const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port, S = mock.state;
for (const [k, v] of Object.entries({ SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", GUMROAD_API_BASE: base, ALLOWED_ORIGINS: "*" })) Deno.env.set(k, v);
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));

let pass = 0, fail = 0, ipn = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function call(body, token = "anon", ip = "10.9." + Math.floor(ipn / 250) + "." + (ipn++ % 250)) {
  const r = await fetch("http://127.0.0.1:8000/", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "x-forwarded-for": ip }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const H = 3600e3, at = (h) => new Date(Date.now() + h * H).toISOString();
const KEY = (n) => `AAAA${n}-BBBB2222-CCCC3333-DDDD4444`;
const lic = (n, product, email, extra = {}) => { S.gumroad[KEY(n)] = { product, status: 200, body: { success: true, purchase: { email, product_id: product, sale_id: "s" + n, sale_timestamp: at(-1), refunded: false, chargebacked: false, disputed: false, subscription_cancelled_at: null, subscription_ended_at: null, subscription_failed_at: null, ...extra } } }; return KEY(n); };
const go = (email, license_key, password = "good password 1", ip) => call({ action: "self_activate", email, license_key, password }, "anon", ip);
S.packs.push({ id: "p1", slug: "p1", title: "包", category: "分类", description: "", format: "", pack_date: "2026-12-01", featured: false, is_free: false, published: true, sort_order: 1, folder_url: "https://drive.example/f", created_at: at(-9) });
const month = lic(1001, "PID_M", "month@example.com", { recurrence: "monthly" });
const life = lic(1002, "PID_L", "life@example.com");

console.log("off by default");
let r = await call({ action: "login_config" });
ok(r.data.self_activation === false && r.data.ready === true && r.data.mode === "password", "login_config: off, other fields unchanged");
r = await go("month@example.com", month); ok(r.status === 503 && !S.users.length, "refused while the switch is off");
S.settings.push({ key: "self_activation_enabled", value: "false" });
const sw = S.settings.at(-1);
Deno.env.set("SELF_ACTIVATION_ENABLED", "true");
S.settings[0].value = "PID_M"; S.settings[1].value = "PID_L";
r = await call({ action: "login_config" }); ok(r.data.self_activation === false, "'false' is off, and the old environment secret does nothing");
S.settings[0].value = ""; S.settings[1].value = "";
sw.value = "true";
r = await call({ action: "login_config" }); ok(r.data.self_activation === false, "still off while product ids are missing");
S.settings[0].value = "PID_M";
r = await go("month@example.com", month); ok(r.status === 503, "still off with only one product id");
S.settings[1].value = "PID_L";
r = await call({ action: "login_config" }); ok(r.data.self_activation === true, "on with the switch and both ids");

console.log("activation");
r = await go("month@example.com", month, "short"); ok(r.status === 400 && r.data.error === "weak_password" && !S.users.length, "weak password rejected, no account made");
r = await go("other@example.com", month); ok(r.status === 403 && !S.users.length, "key with another email refused");
const wrongMail = r.data.message;
r = await go("month@example.com", KEY(9999)); ok(r.status === 403 && r.data.message === wrongMail, "unknown key gets the same answer");
r = await go(" Month@Example.com ", month.toLowerCase()); ok(r.status === 200 && r.data.session?.access_token, "monthly buyer activates (case and spaces ignored)", JSON.stringify(r));
const tok = r.data.session?.access_token;
ok(!JSON.stringify(r.data).includes(month), "license key is not sent back");
r = await call({ action: "library" }, tok); ok(r.status === 200 && r.data.packs.length === 1 && r.data.plan === "monthly", "library opens right away", JSON.stringify(r).slice(0, 200));
r = await go("life@example.com", life); ok(r.status === 200, "lifetime buyer activates");
r = await call({ action: "status" }, r.data.session.access_token); ok(r.data.plan === "lifetime", "lifetime plan recognised");
r = await call({ action: "password_login", email: "month@example.com", password: "good password 1" }); ok(r.status === 200, "later login works with email and password");
r = await go("month@example.com", month, "attacker pass 9"); ok(r.status === 409, "a key cannot replace an existing password");
r = await call({ action: "password_login", email: "month@example.com", password: "attacker pass 9" }); ok(r.status === 401, "the old password still stands");

console.log("no access");
for (const [n, name, extra] of [[1, "refunded", { refunded: true }], [2, "chargeback", { chargebacked: true }], [3, "ended", { subscription_ended_at: at(-1) }], [4, "failed payment", { subscription_failed_at: at(-1) }]]) {
  r = await go(n + "@example.com", lic(2000 + n, "PID_M", n + "@example.com", extra)); ok(r.status === 403 && r.data.message === wrongMail, name + ": refused with the same answer");
}
r = await go("cancel@example.com", lic(2010, "PID_M", "cancel@example.com", { subscription_cancelled_at: at(48) })); ok(r.status === 200, "cancelled but paid until later: allowed");
S.founding.push({ email: "closed@example.com", active: false, plan: "lifetime" });
r = await go("closed@example.com", lic(2011, "PID_L", "closed@example.com")); ok(r.status === 403, "member switched off by the owner: refused");
const bid = mock.uuid(); S.users.push({ id: bid, email: "blocked@example.com", password: null }); S.overrides.push({ user_id: bid, access: "block" });
r = await go("blocked@example.com", lic(2012, "PID_L", "blocked@example.com")); ok(r.status === 403, "blocked member: refused");

console.log("switch off again");
sw.value = "false";
r = await call({ action: "login_config" }); ok(r.data.self_activation === false, "switching off hides the entry at once");
r = await go("late@example.com", lic(2014, "PID_L", "late@example.com")); ok(r.status === 503 && !S.users.some((u) => u.email === "late@example.com"), "new activations refused");
r = await call({ action: "password_login", email: "month@example.com", password: "good password 1" }); ok(r.status === 200, "members who already activated still log in");

console.log("later checks");
const row = () => S.emailStatus.find((x) => x.email === "month@example.com");
row().verified_at = at(-100);
r = await call({ action: "library" }, tok); ok(r.status === 200 && Date.parse(row().verified_at) > Date.now() - H, "after 100 h the license is checked again and access stays, also while switched off");
sw.value = "true";
row().verified_at = at(-7); S.gumroadDown = true;
r = await call({ action: "library" }, tok); ok(r.status === 200, "Gumroad down for a short time: access stays");
r = await go("new@example.com", lic(2013, "PID_L", "new@example.com")); ok(r.status === 502, "Gumroad down: activation asks to retry");
S.gumroadDown = false; S.gumroad[month].body.purchase.refunded = true;
r = await call({ action: "library" }, tok); ok(r.status === 403 && !r.data.packs, "refunded later: access closes at the next check", String(r.status));

console.log("returning members");
S.gumroad[month].body.purchase = { ...S.gumroad[month].body.purchase, refunded: false, subscription_ended_at: at(-1) };
row().verified_at = at(-7);
r = await call({ action: "library" }, tok); ok(r.status === 403, "membership ran out: library closed");
const again = lic(2020, "PID_L", "month@example.com");
r = await go("month@example.com", again, "some other pass 3"); ok(r.status === 409 && r.data.message.includes("购买已核实"), "bought again: told to use the existing password");
r = await call({ action: "password_login", email: "month@example.com", password: "some other pass 3" }); ok(r.status === 401, "the password typed there is not taken over");
r = await call({ action: "library" }, tok); ok(r.status === 200 && r.data.plan === "lifetime", "the new purchase opens the library again", JSON.stringify(r).slice(0, 200));
row().verified_at = at(-7); S.gumroadDownKeys = [again];
r = await call({ action: "library" }, tok); ok(r.status === 200, "new key cannot be checked for a moment: the old ended key does not close access");
S.gumroadDownKeys = []; S.gumroad[again].body.purchase.refunded = true;
r = await call({ action: "library" }, tok); ok(r.status === 403, "new purchase refunded too: closed");

console.log("strangers and open links");
S.confirmEmail = true;
const reg = await fetch(base + "/auth/v1/signup", { method: "POST", body: JSON.stringify({ email: "victim@example.com", password: "stranger pass 1" }) });
ok(reg.status === 200, "a stranger registers the buyer's email through the public sign-up (unconfirmed)");
S.activation.push({ token_hash: "a".repeat(64), email: "victim@example.com", purpose: "activate", expires_at: at(99), used_at: null, revoked_at: null });
r = await go("victim@example.com", lic(2021, "PID_L", "victim@example.com"), "buyer pass 12"); ok(r.status === 200 && r.data.session, "the buyer can still activate", JSON.stringify(r));
r = await call({ action: "password_login", email: "victim@example.com", password: "stranger pass 1" }); ok(r.status === 401, "the stranger's password does not work");
ok(!!S.activation.at(-1).revoked_at, "an activation link still open for this email is closed");

console.log("limits");
for (let i = 0; i < 11; i++) r = await go("life@example.com", life, undefined, "10.200.0.2");
r = await go("shared@example.com", lic(2022, "PID_L", "shared@example.com"), undefined, "10.200.0.2"); ok(r.status === 200, "successful tries from a shared address do not use up the limit");
for (let i = 0; i < 10; i++) r = await go("guess" + i + "@example.com", KEY(3000 + i), undefined, "10.200.0.1");
r = await go("new@example.com", KEY(2013), undefined, "10.200.0.1"); ok(r.status === 429, "10 failed tries from one address: stopped for an hour");
r = await go("new@example.com", KEY(2013)); ok(r.status === 200, "other buyers are not affected");
ok(!JSON.stringify(S.attempts).includes("@example.com"), "no plain emails in the attempt log");
console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close(); Deno.exit(fail ? 1 : 0);
