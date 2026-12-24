// Unit tests for the Google Apps Script Gmail sender (supabase/apps-script/Code.gs), run in Node with stubbed
// Apps Script services. Nothing is sent.
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../../supabase/apps-script/Code.gs", import.meta.url), "utf8");
const SECRET = "x".repeat(20) + "0123456789abcdef0123456789abcdef";
function harness({ secret = SECRET, quota = 50 } = {}) {
  const sent = [];
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === "SHARED_SECRET" ? secret : null) }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s) => ({ s, setMimeType() { return this; }, getContent() { return this.s; } }) },
    MailApp: { getRemainingDailyQuota: () => quota, sendEmail: (m) => sent.push(m) },
    JSON, Math, String, Object,
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } }).getContent());
  return { ctx, sent, post };
}
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const good = { secret: SECRET, to: "buyer@example.com", code: "123456", link: "https://gifsaint.github.io/linghu-hub/members/#login_token=abc123" };

console.log("Apps Script Gmail sender (stubbed MailApp)");
{
  const h = harness();
  const r = h.post(good);
  ok(r.ok === true && h.sent.length === 1, "valid request -> one email", JSON.stringify(r));
  const m = h.sent[0] || {};
  ok(m.to === "buyer@example.com" && !m.cc && !m.bcc, "sent only to the given recipient");
  ok(m.subject === "令狐复利社会员登录验证码：123456" && m.body.includes("验证码：123456") && m.htmlBody.includes(good.link), "fixed template carries code and link");
  ok(JSON.parse(h.ctx.doGet().getContent()).ok === false, "GET sends nothing");
}
{
  const h = harness();
  ok(h.post({ ...good, secret: "wrong" }).error === "unauthorized" && h.sent.length === 0, "wrong secret -> refused, nothing sent");
  ok(h.post({ ...good, secret: SECRET + "x" }).error === "unauthorized" && h.sent.length === 0, "secret prefix/suffix mismatch -> refused");
  ok(h.post({ to: good.to, code: good.code, link: good.link }).error === "unauthorized", "missing secret -> refused");
}
{
  const h = harness({ secret: "" });
  ok(h.post({ ...good, secret: "" }).error === "not_configured" && h.sent.length === 0, "no secret configured -> refused");
  const h2 = harness({ secret: "short" });
  ok(h2.post({ ...good, secret: "short" }).error === "not_configured", "short secret configured -> refused");
}
{
  const h = harness();
  for (const extra of [{ subject: "Buy now" }, { htmlBody: "<b>x</b>" }, { cc: "a@example.com" }, { bcc: "a@example.com" }, { body: "spam" }, { attachments: [] }, { name: "x" }]) {
    const r = h.post({ ...good, ...extra });
    ok(r.error === "unexpected_field", "extra field " + Object.keys(extra)[0] + " -> refused");
  }
  ok(h.sent.length === 0, "no email sent for requests with extra fields");
}
{
  const h = harness();
  for (const to of ["a@example.com,b@example.com", "a@example.com b@example.com", "Name <a@example.com>", "", "not-an-email", "a@example.com\nb@example.com"]) {
    ok(h.post({ ...good, to }).error === "bad_recipient", "recipient " + JSON.stringify(to) + " -> refused");
  }
  ok(h.post({ ...good, to: ["a@example.com"] }).error === "bad_recipient", "recipient array -> refused");
  for (const code of ["12345", "12345678901", "12a456", "<b>1234</b>", 123456]) ok(h.post({ ...good, code }).error === "bad_code", "code " + JSON.stringify(code) + " -> refused");
  for (const link of ["https://evil.example/#login_token=abc", "https://gifsaint.github.io/linghu-hub/members/", "https://gifsaint.github.io.evil.example/linghu-hub/members/#login_token=a", "https://gifsaint.github.io/linghu-hub/members/#login_token=a\"><script>"]) {
    ok(h.post({ ...good, link }).error === "bad_link", "link " + JSON.stringify(link) + " -> refused");
  }
  ok(h.post("not json").error === "bad_json", "invalid JSON -> refused");
  ok(h.sent.length === 0, "no email sent for invalid input");
}
{
  const h = harness({ quota: 0 });
  ok(h.post(good).error === "quota_exhausted" && h.sent.length === 0, "Gmail daily quota exhausted -> reported, nothing sent");
}
{
  const manifest = JSON.parse(fs.readFileSync(new URL("../../supabase/apps-script/appsscript.json", import.meta.url), "utf8"));
  ok(JSON.stringify(manifest.oauthScopes) === JSON.stringify(["https://www.googleapis.com/auth/script.send_mail"]), "manifest requests only the send-mail scope");
  ok(manifest.webapp.executeAs === "USER_DEPLOYING", "web app executes as the deploying owner");
  ok(!/MailApp\.sendEmail\([^)]*\bcc\b/.test(src) && (src.match(/MailApp\.sendEmail/g) || []).length === 1, "script sends mail in exactly one place");
}
console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
