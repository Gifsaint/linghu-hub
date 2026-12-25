// Founding members without a Gumroad token + Gmail Apps Script sender. All backends MOCKED; no real email.
// Run: deno run -A tests/members/founding_apps_script_test.mjs
import { startMock } from "./mock_backend.mjs";

const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port;
for (const [k, v] of Object.entries({ SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", GUMROAD_API_BASE: base, RESEND_API_BASE: base, ALLOWED_ORIGINS: "*" })) Deno.env.set(k, v);
Deno.env.delete("GUMROAD_ACCESS_TOKEN");
Deno.env.delete("RESEND_API_KEY");
Deno.env.delete("LOGIN_EMAIL_FROM");
Deno.env.set("APPS_SCRIPT_URL", base + "/macros/s/mock/exec");
Deno.env.set("APPS_SCRIPT_SECRET", "apps-script-mock-secret-0123456789abcdef");
Deno.env.set("APPS_SCRIPT_DAILY_LIMIT", "80");
Deno.env.set("EMAIL_CODE_LOGIN_ENABLED", "true"); // legacy email-code login is disabled by default since 2026-12-25; this test covers the old path when re-enabled
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));
const FN = "http://127.0.0.1:8000/";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const S = mock.state;
const sale = (email, product, extra = {}) => ({ id: "s-" + email, email, purchase_email: email, product_permalink: product, created_at: "2026-12-20T00:00:00Z", refunded: false, chargedback: false, disputed: false, ...extra });
for (let i = 0; i < 4; i++) S.packs.push({ id: "p" + i, slug: "p" + i, title: "资料 " + i, category: "A", description: "", format: "", pack_date: "2026-12-0" + (i + 1), featured: false, is_free: false, published: true, sort_order: i, folder_url: "https://drive.example/f" + i, zip_url: null, created_at: "2026-12-01" });
// founding list stored in mixed case, as an owner might type it; the DB trigger normalizes it (simulated here)
S.founding.push({ email: "founder1@example.com", active: true, plan: "lifetime" }, { email: "founder2@example.com", active: true, plan: "lifetime" }, { email: "founder-off@example.com", active: false, plan: "lifetime" });
// a real Gumroad lifetime buyer who is NOT on the founding list
S.sales.push(sale("gumbuyer@example.com", "xaeolo"));

let ipn = 0;
async function call(token, action, payload = {}, ip) {
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip || ("10.0." + Math.floor(++ipn / 200) + "." + (ipn % 200)), ...(token ? { Authorization: "Bearer " + token } : { Authorization: "Bearer anon" }) }, body: JSON.stringify({ action, ...payload }) });
  let data = {}; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const otpFrom = (m) => (m.text.match(/验证码：(\d{6})/) || [])[1];
const mailsTo = (e) => S.sentEmails.filter((m) => m.to[0] === e);

console.log("member-api: founding members without Gumroad token, Gmail Apps Script sender (mocked)");

let x = await call(null, "login_config");
ok(x.status === 200 && x.data.ready === true, "login_config ready with Apps Script sender and no Gumroad token", JSON.stringify(x));

// founding member gets a login email through Apps Script
x = await call(null, "request_login", { email: " Founder1@example.com " });
const generic = x.data.message;
ok(x.status === 200 && /如果这个邮箱购买过会员/.test(generic), "founding member -> generic message", JSON.stringify(x));
ok(mailsTo("founder1@example.com").length === 1 && mailsTo("founder1@example.com")[0].via === "apps_script", "founding member -> one login email via Apps Script");
const sent = S.appsScript[S.appsScript.length - 1] || {};
ok(Object.keys(sent).sort().join(",") === "code,link,secret,to", "Apps Script request carries only secret, to, code, link", Object.keys(sent).join(","));
ok(/^\d{6}$/.test(sent.code) && /#login_token=/.test(sent.link), "Apps Script request has 6-digit code and login link");
ok(S.mailLog.length === 1, "Apps Script send counted in member_mail_log");
ok(S.salesCalls.length === 0, "Gumroad not called when no token");

// unknown email and Gumroad buyer not on the list: same answer, no email, no account
for (const e of ["nobody@example.com", "gumbuyer@example.com", "founder-off@example.com"]) {
  const n = S.sentEmails.length, u = S.users.length;
  const r = await call(null, "request_login", { email: e });
  ok(r.status === 200 && r.data.message === generic && S.sentEmails.length === n && S.users.length === u, e + " without token -> same generic answer, no email, no account", JSON.stringify(r));
}

// founding member logs in with the code and sees the library
{
  const m = mailsTo("founder1@example.com")[0];
  const v = await call(null, "verify_code", { email: "founder1@example.com", code: otpFrom(m) });
  ok(v.status === 200 && v.data.session?.access_token, "founding member code -> session", JSON.stringify(v));
  const lib = await call(v.data.session?.access_token, "library");
  ok(lib.status === 200 && lib.data.packs?.length === 4 && lib.data.plan === "lifetime", "founding member -> library, plan lifetime", JSON.stringify({ s: lib.status, n: lib.data.packs?.length, plan: lib.data.plan }));
  // status row older than 72h must not close a founding member when there is no Gumroad token
  const row = S.emailStatus.find((r) => r.email === "founder1@example.com");
  if (row) row.verified_at = new Date(Date.now() - 200 * 3600e3).toISOString();
  const lib2 = await call(v.data.session?.access_token, "library");
  ok(lib2.status === 200, "founding member stays active without Gumroad recheck", JSON.stringify({ s: lib2.status }));

  // owner switches the founding record off -> access closes
  S.founding.find((f) => f.email === "founder1@example.com").active = false;
  const lib3 = await call(v.data.session?.access_token, "library");
  ok(lib3.status === 403 && !lib3.data.packs, "founding record deactivated -> 403, no packs", JSON.stringify({ s: lib3.status }));
  S.founding.find((f) => f.email === "founder1@example.com").active = true;

  // owner block still wins over founding
  const u = S.users.find((u) => u.email === "founder1@example.com");
  S.overrides.push({ user_id: u.id, access: "block" });
  const lib4 = await call(v.data.session?.access_token, "library");
  ok(lib4.status === 403 && lib4.data.state === "blocked", "owner block wins over founding record");
  S.overrides.length = 0;
}

// logged-in account that is neither founding nor Gumroad-verified
{
  S.users.push({ id: "u-x", email: "acct-x@example.com", confirmed: true });
  S.tokens["tok-x"] = "u-x";
  const lib = await call("tok-x", "library");
  ok(lib.status === 403 && !lib.data.packs, "logged-in non-member without token -> 403, no packs", JSON.stringify(lib));
  const lib2 = await call(null, "library");
  ok(lib2.status === 401 && !lib2.data.packs, "anonymous library -> 401, no packs");
}

// wrong Apps Script secret / sender failure -> same generic answer
{
  S.appsScriptFail = true;
  const n = S.sentEmails.length;
  const a = await call(null, "request_login", { email: "founder2@example.com" });
  const b = await call(null, "request_login", { email: "nobody3@example.com" });
  ok(a.status === b.status && a.data.message === b.data.message && S.sentEmails.length === n, "Apps Script failure -> same answer as unknown email, nothing sent");
  S.appsScriptFail = false;
}

// daily limit for the Gmail sender
{
  for (let i = 0; i < 80; i++) S.mailLog.push({ id: "m" + i, sender: "apps_script", created_at: new Date().toISOString() });
  const n = S.sentEmails.length;
  const a = await call(null, "request_login", { email: "founder2@example.com" });
  ok(a.status === 200 && a.data.message === generic && S.sentEmails.length === n, "daily limit reached -> no send, generic answer");
  S.mailLog.length = 0;
  // old sends outside 24 h do not count
  for (let i = 0; i < 100; i++) S.mailLog.push({ id: "o" + i, sender: "apps_script", created_at: new Date(Date.now() - 30 * 3600e3).toISOString() });
}

console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close();
Deno.exit(fail ? 1 : 0);
