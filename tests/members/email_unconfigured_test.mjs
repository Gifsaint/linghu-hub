// member-api with no GUMROAD_ACCESS_TOKEN / RESEND_API_KEY: login must fail closed. Mocks only.
import { startMock } from "./mock_backend.mjs";
const mock = await startMock();
const base = "http://127.0.0.1:" + mock.port;
for (const [k, v] of Object.entries({ SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", GUMROAD_API_BASE: base, RESEND_API_BASE: base, ALLOWED_ORIGINS: "*" })) Deno.env.set(k, v);
Deno.env.delete("GUMROAD_ACCESS_TOKEN"); Deno.env.delete("RESEND_API_KEY"); Deno.env.delete("LOGIN_EMAIL_FROM");
Deno.env.set("EMAIL_CODE_LOGIN_ENABLED", "true"); // legacy email-code login is disabled by default since 2026-12-25; this test covers the old path when re-enabled
await import("../../supabase/functions/member-api/index.ts");
await new Promise((r) => setTimeout(r, 400));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function call(action, payload = {}) {
  const r = await fetch("http://127.0.0.1:8000/", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer anon" }, body: JSON.stringify({ action, ...payload }) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
console.log("member-api without Gumroad token / email sender");
let x = await call("login_config");
ok(x.status === 200 && x.data.ready === true && x.data.mode === "password" && x.data.email_code_login === false, "login_config: password login is ready even without an email sender; email-code login not offered");
x = await call("request_login", { email: "life@example.com" });
ok(x.status === 503 && x.data.error === "login_not_configured" && /配置中/.test(x.data.message), "request_login fails closed with Chinese message", JSON.stringify(x));
ok(mock.state.sentEmails.length === 0 && mock.state.users.length === 0 && mock.state.salesCalls.length === 0, "nothing sent, no account created, Gumroad not called");
console.log("\n" + pass + " passed, " + fail + " failed");
mock.server.close();
Deno.exit(fail ? 1 : 0);
