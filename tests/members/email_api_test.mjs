// Purchase-email login tests for member-api against local mocks (Supabase auth/REST, Gumroad Sales API and Resend are MOCKED).
// Run: deno run -A tests/members/email_api_test.mjs
import { startMock } from "./mock_backend.mjs";

const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port;
Deno.env.set("SUPABASE_URL", base);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("GUMROAD_API_BASE", base);
Deno.env.set("RESEND_API_BASE", base);
Deno.env.set("ALLOWED_ORIGINS", "*");
Deno.env.set("GUMROAD_ACCESS_TOKEN", "gumtoken");
Deno.env.set("RESEND_API_KEY", "re_mock");
Deno.env.set("LOGIN_EMAIL_FROM", "令狐复利社 <members@example.test>");
Deno.env.set("EMAIL_CODE_LOGIN_ENABLED", "true"); // legacy email-code login is disabled by default since 2026-12-25; this test covers the old path when re-enabled
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));
const FN = "http://127.0.0.1:8000/";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const S = mock.state;
const future = new Date(Date.now() + 20 * 86400e3).toISOString();
const past = new Date(Date.now() - 5 * 86400e3).toISOString();

let sid = 0;
const sale = (email, product, extra = {}) => ({ id: "sale" + (++sid), email, purchase_email: email, product_permalink: product, product_id: "pid-" + product, created_at: "2026-12-20T00:00:00Z", refunded: false, partially_refunded: false, chargedback: false, disputed: false, dispute_won: false, ...extra });
S.sales = [
  sale("Life@example.com".toLowerCase(), "xaeolo"),
  sale("refund@example.com", "xaeolo", { refunded: true }),
  sale("chargeback@example.com", "xaeolo", { chargedback: true }),
  sale("dispute@example.com", "xaeolo", { disputed: true, dispute_won: false }),
  sale("won@example.com", "xaeolo", { disputed: true, dispute_won: true }),
  sale("revoked@example.com", "xaeolo", { access_revoked: true }),
  sale("free@example.com", "fspvvi"),                         // free starter pack only, not a member
  sale("month@example.com", "rsidll", { subscription_id: "sub-m", is_recurring_billing: true }),
  sale("cancel-active@example.com", "rsidll", { subscription_id: "sub-ca", is_recurring_billing: true }),
  sale("cancel-ended@example.com", "rsidll", { subscription_id: "sub-ce", is_recurring_billing: true, ended: true, dead: true }),
  sale("failed@example.com", "rsidll", { subscription_id: "sub-f", is_recurring_billing: true }),
  sale("refund-then-life@example.com", "rsidll", { subscription_id: "sub-r", refunded: true }),
  sale("refund-then-life@example.com", "xaeolo"),
];
S.subscribers = { rsidll: [
  { id: "sub-m", email: "month@example.com", recurrence: "monthly", cancelled_at: null, ended_at: null, failed_at: null },
  { id: "sub-ca", email: "cancel-active@example.com", recurrence: "yearly", cancelled_at: future, ended_at: null, failed_at: null },
  { id: "sub-f", email: "failed@example.com", recurrence: "monthly", cancelled_at: null, ended_at: null, failed_at: past },
] };
for (let i = 0; i < 5; i++) S.packs.push({ id: "p" + i, slug: "p" + i, title: "资料 " + i, category: "A", description: "", format: "", pack_date: "2026-12-0" + (i + 1), featured: false, is_free: false, published: true, sort_order: i, folder_url: "https://drive.example/f" + i, zip_url: null, created_at: "2026-12-01" });
S.packs.push({ id: "ph", slug: "hidden", title: "未发布", category: "A", description: "", format: "", pack_date: "2026-12-09", published: false, folder_url: "https://drive.example/h", created_at: "2026-12-01" });

async function call(token, action, payload = {}, ip = "1.1.1.1") {
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip, ...(token ? { Authorization: "Bearer " + token } : { Authorization: "Bearer anon" }) }, body: JSON.stringify({ action, ...payload }) });
  let data = {}; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const lastMail = () => S.sentEmails[S.sentEmails.length - 1];
const otpFrom = (m) => (m.text.match(/验证码：(\d{6})/) || [])[1];
const linkTokenFrom = (m) => decodeURIComponent((m.text.match(/#login_token=([^\s]+)/) || [])[1] || "");
async function loginWithCode(email) {
  await call(null, "request_login", { email }, "9.9.9." + Math.floor(Math.random() * 250));
  const m = S.sentEmails.find((x) => x.to[0] === email.toLowerCase() && !x.used);
  if (!m) return null;
  m.used = true;
  const v = await call(null, "verify_code", { email, code: otpFrom(m) });
  return v.status === 200 ? v.data.session.access_token : null;
}

console.log("member-api purchase-email login (mocked Supabase + Gumroad + Resend)");

// config
let x = await call(null, "login_config");
ok(x.status === 200 && x.data.ready === true, "login_config ready when secrets set", JSON.stringify(x));

// anonymous
x = await call(null, "library");
ok(x.status === 401 && !x.data.packs, "anonymous library -> 401, no packs", JSON.stringify(x));
x = await call("anon", "status");
ok(x.status === 401, "publishable key is not a session -> 401");

// bad email
x = await call(null, "request_login", { email: "not-an-email" });
ok(x.status === 400 && x.data.error === "bad_email", "invalid email -> 400");

// lifetime buyer, case-insensitive
const before = S.sentEmails.length;
x = await call(null, "request_login", { email: "  LIFE@example.com " }, "2.2.2.1");
ok(x.status === 200 && /如果这个邮箱购买过会员/.test(x.data.message), "lifetime buyer -> generic message", JSON.stringify(x));
ok(S.sentEmails.length === before + 1 && lastMail().to[0] === "life@example.com", "lifetime buyer -> one login email sent to normalized address");
ok(/^\d{6}$/.test(otpFrom(lastMail())) && /#login_token=/.test(lastMail().text), "email contains 6-digit code and login link");
ok(S.users.some((u) => u.email === "life@example.com" && u.confirmed), "auth user created confirmed, no password");
const genericMsg = x.data.message;

// non-member gets identical response, no email
const n0 = S.sentEmails.length, u0 = S.users.length;
const nm = await call(null, "request_login", { email: "nobody@example.com" }, "2.2.2.2");
ok(nm.status === 200 && nm.data.message === genericMsg, "non-member -> same status and same message");
ok(S.sentEmails.length === n0 && S.users.length === u0, "non-member -> no email, no account");
const fp = await call(null, "request_login", { email: "free@example.com" }, "2.2.2.3");
ok(fp.status === 200 && fp.data.message === genericMsg && S.sentEmails.length === n0, "free starter pack buyer only -> no login email");

for (const e of ["refund@example.com", "chargeback@example.com", "dispute@example.com", "revoked@example.com", "cancel-ended@example.com", "failed@example.com"]) {
  const k = S.sentEmails.length;
  const r = await call(null, "request_login", { email: e }, "3.3.3." + e.length);
  ok(r.status === 200 && r.data.message === genericMsg && S.sentEmails.length === k, e + " -> generic message, no login email");
}
for (const e of ["won@example.com", "month@example.com", "cancel-active@example.com", "refund-then-life@example.com"]) {
  const k = S.sentEmails.length;
  await call(null, "request_login", { email: e }, "4.4.4." + e.length);
  ok(S.sentEmails.length === k + 1, e + " -> login email sent");
}

// resend within 60s is suppressed but response identical
{
  const k = S.sentEmails.length;
  const r = await call(null, "request_login", { email: "life@example.com" }, "2.2.2.9");
  ok(r.status === 200 && r.data.message === genericMsg && S.sentEmails.length === k, "repeat request within 60 s -> no second email, same message");
}

// verify code -> session -> library
const lifeTok = await loginWithCode("life@example.com") ;
// the earlier email for life@ was invalidated by... nothing; loginWithCode was suppressed by 60s rule. Use the first email instead.
let tok = lifeTok;
if (!tok) {
  const m = S.sentEmails.find((x) => x.to[0] === "life@example.com");
  const v = await call(null, "verify_code", { email: "life@example.com", code: otpFrom(m) });
  ok(v.status === 200 && v.data.session?.access_token, "6-digit code -> session", JSON.stringify(v));
  tok = v.data.session?.access_token;
  const again = await call(null, "verify_code", { email: "life@example.com", code: otpFrom(m) });
  ok(again.status === 401, "code cannot be reused");
}
x = await call(tok, "library");
ok(x.status === 200 && x.data.packs?.length === 5 && x.data.plan === "lifetime", "lifetime member -> library with 5 published packs", JSON.stringify({ s: x.status, n: x.data.packs?.length, plan: x.data.plan }));
ok(x.data.packs?.every((p) => p.folder || p.zip) && !x.data.packs.some((p) => p.id === "hidden"), "packs carry links, unpublished pack hidden");
ok(x.data.membership?.purchase_email === "li***@example.com", "purchase email masked in status", x.data.membership?.purchase_email);

// wrong code
x = await call(null, "verify_code", { email: "month@example.com", code: "000000" });
ok(x.status === 401 && !x.data.session, "wrong code -> 401");
// code for another email
{
  const m = S.sentEmails.find((x) => x.to[0] === "month@example.com");
  const r = await call(null, "verify_code", { email: "won@example.com", code: otpFrom(m) });
  ok(r.status === 401, "code does not work with a different email");
}

// login link (token hash) verified by supabase-js directly
{
  const m = S.sentEmails.find((x) => x.to[0] === "won@example.com");
  const r = await fetch(base + "/auth/v1/verify", { method: "POST", body: JSON.stringify({ type: "magiclink", token_hash: linkTokenFrom(m) }) });
  ok(r.status === 200, "login link token verifies");
}

// subscription members
for (const [e, plan] of [["month@example.com", "monthly"], ["cancel-active@example.com", "yearly"]]) {
  const m = S.sentEmails.find((x) => x.to[0] === e);
  const v = await call(null, "verify_code", { email: e, code: otpFrom(m) });
  const lib = await call(v.data.session?.access_token, "library");
  ok(lib.status === 200 && lib.data.packs?.length === 5 && lib.data.plan === plan, e + " -> library, plan " + plan, JSON.stringify({ s: lib.status, plan: lib.data.plan }));
  if (e === "cancel-active@example.com") ok(!!lib.data.membership?.access_until, "cancelled but paid period left -> access_until shown");
}

// logged-in non-member: an account that exists but never bought (e.g. created earlier)
{
  S.users.push({ id: "u-nomember", email: "acct-nomember@example.com", confirmed: true });
  S.tokens["tok-nomember"] = "u-nomember";
  const lib = await call("tok-nomember", "library");
  ok(lib.status === 403 && !lib.data.packs, "logged-in non-member -> 403, no packs", JSON.stringify(lib));
}

// refund after login: member loses access on next recheck
{
  const row = S.emailStatus.find((r) => r.email === "life@example.com");
  S.sales.find((s) => s.email === "life@example.com").refunded = true;
  row.verified_at = new Date(Date.now() - 7 * 3600e3).toISOString();
  const lib = await call(tok, "library");
  ok(lib.status === 403 && !lib.data.packs && lib.data.state === "refunded", "refunded after login -> library 403 on recheck", JSON.stringify(lib));
  S.sales.find((s) => s.email === "life@example.com").refunded = false;
}

// Gumroad down: last known status trusted within grace, closed after 72 h
{
  const row = S.emailStatus.find((r) => r.email === "month@example.com");
  const m = S.sentEmails.find((x) => x.to[0] === "month@example.com");
  // month user token: re-login via link token not possible (code used). Make a session directly.
  const u = S.users.find((u) => u.email === "month@example.com");
  S.tokens["tok-month"] = u.id;
  S.salesDown = true;
  row.verified_at = new Date(Date.now() - 7 * 3600e3).toISOString();
  let lib = await call("tok-month", "library");
  ok(lib.status === 200, "Gumroad down, verified 7 h ago -> still allowed (grace)", JSON.stringify({ s: lib.status }));
  row.verified_at = new Date(Date.now() - 80 * 3600e3).toISOString();
  lib = await call("tok-month", "library");
  ok(lib.status === 403 && !lib.data.packs, "Gumroad down > 72 h -> closed", JSON.stringify({ s: lib.status }));
  S.salesDown = false;
  lib = await call("tok-month", "library");
  ok(lib.status === 200, "Gumroad back -> re-verified and allowed");
}

// owner block
{
  const u = S.users.find((u) => u.email === "month@example.com");
  S.overrides.push({ user_id: u.id, access: "block" });
  const lib = await call("tok-month", "library");
  ok(lib.status === 403 && lib.data.state === "blocked", "owner block -> 403");
  S.overrides.length = 0;
}

// Gumroad failure during request_login
{
  S.salesDown = true;
  const r = await call(null, "request_login", { email: "another@example.com" }, "5.5.5.5");
  ok(r.status === 502 && r.data.error === "gumroad_unavailable", "Gumroad down -> 502 for everyone (no leak)");
  S.salesDown = false;
}

// email send failure does not reveal membership
{
  S.resendFail = true;
  const a = await call(null, "request_login", { email: "won@example.com" }, "6.6.6.1");
  const b = await call(null, "request_login", { email: "nobody2@example.com" }, "6.6.6.2");
  ok(a.status === b.status && a.data.message === b.data.message, "send failure -> same answer as non-member", JSON.stringify({ a, b }));
  S.resendFail = false;
}

// old license-key / password actions are gone
for (const a of ["activate", "reset_with_license", "unbind"]) {
  const r = await call(tok, a, { license_key: "X" });
  ok(r.status === 400 || r.status === 401, "legacy action " + a + " not available", JSON.stringify(r));
}

// IP rate limit
{
  let last;
  for (let i = 0; i < 22; i++) last = await call(null, "request_login", { email: "rl" + i + "@example.com" }, "8.8.8.8");
  ok(last.status === 429, "21st request from one IP within an hour -> 429", JSON.stringify(last));
}

// missing secrets -> fail closed
console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close();
Deno.exit(fail ? 1 : 0);
