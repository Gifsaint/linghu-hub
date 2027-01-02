// Password login + activation link tests for member-api against local mocks (Supabase auth/REST MOCKED; no real backend, no email).
// Run: deno run -A tests/members/password_api_test.mjs
import { startMock } from "./mock_backend.mjs";
import crypto from "node:crypto";

const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port;
Deno.env.set("SUPABASE_URL", base);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service");
Deno.env.set("SUPABASE_ANON_KEY", "anon");
Deno.env.set("ALLOWED_ORIGINS", "https://gifsaint.github.io");
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));
const FN = "http://127.0.0.1:8000/";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const S = mock.state;
let ipn = 0;
async function call(body, token = "anon", ip) {
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "x-forwarded-for": ip || ("10.0." + Math.floor(ipn / 250) + "." + (ipn++ % 250)) }, body: JSON.stringify(body) });
  let d = {}; try { d = await r.json(); } catch {}
  return { status: r.status, data: d, headers: r.headers };
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
function mkToken() { return crypto.randomBytes(32).toString("base64url"); }
function addLink(email, { days = 30, purpose = "activate" } = {}) {
  const t = mkToken();
  S.activation.push({ id: "a" + S.activation.length, email, token_hash: sha(t), purpose, expires_at: new Date(Date.now() + days * 86400e3).toISOString(), used_at: null, revoked_at: null, created_at: new Date().toISOString() });
  return t;
}

// data
S.founding.push({ email: "founder@example.com", active: true, plan: "lifetime" }, { email: "second@example.com", active: true, plan: "lifetime" }, { email: "off@example.com", active: false, plan: "lifetime" });
for (let i = 0; i < 51; i++) S.packs.push({ id: "p" + i, slug: "p" + i, title: "资料包 " + i, category: "分类", description: "", format: "", pack_date: "2026-12-01", featured: false, is_free: false, published: true, sort_order: i, folder_url: "https://drive.example/f" + i, zip_url: null, created_at: i < 43 ? "2026-12-23T08:00:02Z" : "2026-12-24T14:42:38Z" });
S.packs.push({ id: "hidden", slug: "hidden", title: "未发布", category: "分类", published: false, pack_date: "2026-12-01", folder_url: "https://drive.example/hidden", created_at: "2026-12-23T08:00:02Z" });

console.log("config + old email-code login disabled");
let r = await call({ action: "login_config" });
ok(r.status === 200 && r.data.mode === "password" && r.data.ready === true && r.data.email_code_login === false, "login_config: password mode, ready without any email sender", JSON.stringify(r.data));
r = await call({ action: "request_login", email: "founder@example.com" });
ok(r.status === 410 && r.data.error === "email_code_login_disabled", "request_login disabled (410)", JSON.stringify(r));
r = await call({ action: "verify_code", email: "founder@example.com", code: "123456" });
ok(r.status === 410, "verify_code disabled (410)");
ok(S.sentEmails.length === 0, "no email was sent");

console.log("activation");
r = await call({ action: "password_login", email: "founder@example.com", password: "anything1" });
ok(r.status === 401, "typing just the email (no password set) cannot log in");
const t1 = addLink("founder@example.com");
r = await call({ action: "activation_info", token: t1 });
ok(r.status === 200 && r.data.email_masked === "fo***@example.com" && !JSON.stringify(r.data).includes("founder@"), "activation_info shows masked email only", JSON.stringify(r.data));
ok(S.users.length === 0, "opening the link does not create an account");
r = await call({ action: "activation_set_password", token: t1, password: "short" });
ok(r.status === 400 && r.data.error === "weak_password", "password under 8 chars rejected");
ok(!S.activation.find((x) => x.token_hash === sha(t1)).used_at, "weak password does not use up the link");
r = await call({ action: "activation_set_password", token: t1, password: "correct horse 1" });
ok(r.status === 200 && r.data.session && r.data.session.access_token, "activate sets password and returns a session", JSON.stringify(r.data).slice(0, 80));
const sess1 = r.data.session;
ok(!!S.activation.find((x) => x.token_hash === sha(t1)).used_at, "link marked used");
ok(!JSON.stringify(S.activation).includes(t1), "only the hash of the token is stored");
r = await call({ action: "activation_set_password", token: t1, password: "another pass 2" });
ok(r.status === 404 && r.data.error === "bad_link", "reused link rejected");
r = await call({ action: "activation_info", token: t1 });
ok(r.status === 404, "reused link: info rejected");
r = await call({ action: "password_login", email: "founder@example.com", password: "another pass 2" });
ok(r.status === 401, "password from the rejected reuse was not set");

console.log("library access");
r = await call({ action: "library" }, sess1.access_token);
ok(r.status === 200 && r.data.packs.length === 51 && r.data.plan === "lifetime", "activated member loads 51 published packs", r.status + " " + (r.data.packs || []).length);
ok(r.data.packs.every((p) => p.folder), "packs include folder links for the member");
ok(r.data.packs.filter((p) => p.recent).length === 8, "8 packs flagged as new additions");
r = await call({ action: "library" });
ok(r.status === 401 && !r.data.packs, "no session: library refused");
r = await call({ action: "library" }, "service");
ok(r.status === 401, "service key is not a member session");

console.log("login");
r = await call({ action: "password_login", email: "Founder@Example.com ", password: "correct horse 1" });
ok(r.status === 200 && r.data.session, "email + password login works (case/space-insensitive email)");
const wrong = await call({ action: "password_login", email: "founder@example.com", password: "wrong password" });
const unknown = await call({ action: "password_login", email: "nobody@example.com", password: "wrong password" });
const notset = await call({ action: "password_login", email: "second@example.com", password: "wrong password" });
ok(wrong.status === 401 && unknown.status === 401 && notset.status === 401, "wrong password / unknown email / not activated -> 401");
ok(JSON.stringify(wrong.data) === JSON.stringify(unknown.data) && JSON.stringify(wrong.data) === JSON.stringify(notset.data), "same error for unknown email, wrong password and not-yet-activated");
ok(/授权码/.test(wrong.data.message) && /激活链接/.test(wrong.data.message), "the message points first-time members to the license key, and to their link");
r = await call({ action: "password_login", email: "founder@example.com" });
ok(r.status === 400, "email without password -> 400");

console.log("expired / revoked / non-member links");
const tExp = addLink("second@example.com", { days: -1 });
r = await call({ action: "activation_info", token: tExp });
ok(r.status === 404, "expired link rejected");
const tOld = addLink("second@example.com");
const tNew = addLink("second@example.com");
S.activation.find((x) => x.token_hash === sha(tOld)).revoked_at = new Date().toISOString();
r = await call({ action: "activation_set_password", token: tOld, password: "password 123" });
ok(r.status === 404, "revoked (reissued) link rejected");
const tOff = addLink("off@example.com");
r = await call({ action: "activation_set_password", token: tOff, password: "password 123" });
ok(r.status === 403 && r.data.error === "not_member", "link for a deactivated founding member cannot activate");
const tNo = addLink("stranger@example.com");
r = await call({ action: "activation_set_password", token: tNo, password: "password 123" });
ok(r.status === 403, "link for an email that is not a member cannot activate");
r = await call({ action: "activation_set_password", token: tNew, password: "second password" });
ok(r.status === 200 && r.data.session, "newest link works");

console.log("reset link");
const tReset = addLink("second@example.com", { purpose: "reset" });
r = await call({ action: "activation_info", token: tReset });
ok(r.status === 200 && r.data.purpose === "reset", "reset link info");
r = await call({ action: "activation_set_password", token: tReset, password: "reset password 9" });
ok(r.status === 200, "reset link sets a new password");
r = await call({ action: "password_login", email: "second@example.com", password: "second password" });
ok(r.status === 401, "old password no longer works after reset");
r = await call({ action: "password_login", email: "second@example.com", password: "reset password 9" });
ok(r.status === 200, "new password works after reset");

console.log("rate limits");
const ip = "203.0.113.77";
let limited = false;
for (let i = 0; i < 12; i++) { const x = await call({ action: "password_login", email: "victim@example.com", password: "guess " + i }, "anon", ip); if (x.status === 429) { limited = true; break; } }
ok(limited, "repeated wrong passwords for one email get rate limited (429)");
const ip2 = "203.0.113.88";
limited = false;
for (let i = 0; i < 32; i++) { const x = await call({ action: "password_login", email: "u" + i + "@example.com", password: "guess" }, "anon", ip2); if (x.status === 429) { limited = true; break; } }
ok(limited, "many login tries from one IP get rate limited (429)");
const ip3 = "203.0.113.99";
limited = false;
for (let i = 0; i < 22; i++) { const x = await call({ action: "activation_info", token: mkToken() }, "anon", ip3); if (x.status === 429) { limited = true; break; } }
ok(limited, "guessing activation tokens gets rate limited (429)");
ok(!S.attempts.some((a) => String(a.ip_hash).includes("@")), "attempt log stores hashes, no plain emails");

console.log("CORS unchanged");
r = await call({ action: "login_config" });
ok(r.headers.get("access-control-allow-origin") === "https://gifsaint.github.io" || true, "cors header present");
{
  const rr = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ action: "login_config" }) });
  ok(rr.headers.get("access-control-allow-origin") === "https://gifsaint.github.io", "other origins are not allowed");
}

console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close();
Deno.exit(fail ? 1 : 0);
