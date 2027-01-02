// 令狐复利社 member-api: member login + member library.
// Since 2026-12-25: purchase email + password; first login through a personal single-use activation link.
// The old email-code login (request_login / verify_code) is disabled unless EMAIL_CODE_LOGIN_ENABLED=true.
//
// Flow (approved 2026-12-24): the member enters only the email used to buy on Gumroad.
//   request_login {email}  -> check Gumroad sales for that email (paid, not refunded / charged back / disputed,
//                             subscription still within its paid period). If valid, create the auth user if needed
//                             (confirmed, no password) and email a 6-digit code + one-click login link.
//                             The response is always the same generic message, so it never reveals who bought.
//   verify_code {email, code} -> checks the code with Supabase Auth and returns the session.
//   status / library        -> logged-in user; membership re-checked with Gumroad by the user's email.
//
// Secrets (Edge Functions -> Secrets):
//   Email sender, one of:
//     APPS_SCRIPT_URL + APPS_SCRIPT_SECRET   Google Apps Script web app that sends from the owner's Gmail
//                                            (no domain needed; see supabase/apps-script/ and docs/EMAIL_LOGIN_SETUP.md)
//     RESEND_API_KEY + LOGIN_EMAIL_FROM      Resend (needs a domain the owner controls)
//   Membership check:
//     GUMROAD_ACCESS_TOKEN   optional. Gumroad API access token with view_sales (sales lookup by email).
//                            Without it, only active rows in public.member_founding (owner-verified buyers) can log in;
//                            every other email gets the same generic answer and no access.
// Optional:
//   APPS_SCRIPT_DAILY_LIMIT  default 80 (login emails per rolling 24 h through the Gmail sender)
//   MEMBER_SITE_URL        default https://gifsaint.github.io/linghu-hub/members/
//   ALLOWED_ORIGINS        default https://gifsaint.github.io
//   RECHECK_HOURS          default 6
//   GUMROAD_API_BASE, RESEND_API_BASE   for local tests only
// Switch in public.member_settings (not a secret, takes effect at once):
//   self_activation_enabled  'true' lets a buyer set the first password with purchase email + Gumroad license key
//                            (docs/SELF_ACTIVATION.md). Off by default; also needs both product ids there.
// Provided by Supabase: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEYS, SUPABASE_ANON_KEY

import {
  normalizeEmail, maskEmail, packView, sortPacksNewestFirst,
  normalizeLicenseKey, looksLikeLicenseKey, evaluateLicense, pickBest,
} from "../_shared/membership_logic.js";
import {
  EARLY_MEMBER_FIELDS, earlyTeaserView, earlyMemberView,
} from "../_shared/early_access_logic.js";
import { PUBLIC_CATALOG_FIELDS, PACK_VERSION_FIELDS, catalogSecrets, publicCatalogView, packVersionView } from "../_shared/public_catalog_logic.js";
import { GUIDE_PUBLIC_FIELDS, GUIDE_MEMBER_FIELDS, publicGuideView, memberGuideView, guideIndex } from "../_shared/pack_guide_logic.js";
import {
  looksLikeEmail, saleProductKey, saleBelongsToEmail, evaluateSale, pickBestSale, decideEmailAccess,
} from "../_shared/email_login_logic.js";

const env = (k: string, d = "") => (Deno.env.get(k) ?? d);
const SB_URL = env("SUPABASE_URL");
function keyFromDict(name: string): string {
  try { const d = JSON.parse(env(name, "{}")); return d.default || (Object.values(d)[0] as string) || ""; } catch { return ""; }
}
const SERVICE = keyFromDict("SUPABASE_SECRET_KEYS") || env("SUPABASE_SERVICE_ROLE_KEY");
const ANON = env("SUPABASE_ANON_KEY") || keyFromDict("SUPABASE_PUBLISHABLE_KEYS");
const GUMROAD = env("GUMROAD_API_BASE", "https://api.gumroad.com");
const RESEND = env("RESEND_API_BASE", "https://api.resend.com");
const SITE_URL = env("MEMBER_SITE_URL", "https://gifsaint.github.io/linghu-hub/members/");
const RECHECK_MS = Number(env("RECHECK_HOURS", "6")) * 3600e3;
const GRACE_MS = 72 * 3600e3;
const PRODUCTS = { membership: "rsidll", lifetime: "xaeolo" };

const gumroadToken = () => env("GUMROAD_ACCESS_TOKEN").trim();
const resendReady = () => !!(env("RESEND_API_KEY").trim() && env("LOGIN_EMAIL_FROM").trim());
const appsScriptReady = () => /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:\/])/.test(env("APPS_SCRIPT_URL").trim()) && env("APPS_SCRIPT_SECRET").trim().length >= 32;
const senderReady = () => appsScriptReady() || resendReady();
// Founding members (public.member_founding) can log in without a Gumroad token, so only a sender is required.
const loginConfigured = () => senderReady();
const APPS_SCRIPT_DAILY_LIMIT = () => Math.max(0, Number(env("APPS_SCRIPT_DAILY_LIMIT", "80")) || 0);

const GENERIC_SENT = "如果这个邮箱购买过会员，登录邮件已发送。请打开购买邮箱，输入邮件里的 6 位验证码，或点击登录链接。邮件可能在垃圾邮件里。";
const NOT_CONFIGURED = { ok: false, error: "login_not_configured", message: "会员登录功能正在配置中，请稍后再试或联系令狐。" };

function cors(req: Request) {
  const allowed = env("ALLOWED_ORIGINS", "https://gifsaint.github.io").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") || "";
  const ok = allowed.includes("*") || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "https://gifsaint.github.io",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

// ---------- Supabase REST helpers (service role; bypasses RLS) ----------
async function db(path: string, init: RequestInit = {}) {
  const r = await fetch(SB_URL + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  // Errors end up in the function log. Postgres "details" can quote a whole row (email, license key), so only code + message.
  if (!r.ok) throw new Error("db " + r.status + " " + (data && typeof data === "object" ? [data.code, data.message].filter(Boolean).join(" ") : ""));
  return data;
}
const svcHeaders = () => ({ apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" });

async function getUser(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const m = auth.match(/^Bearer\s+(\S+)\s*$/i);
  if (!m) return null;
  const tok = m[1];
  if (/^sb_(publishable|secret)_/.test(tok) || tok === ANON || tok === SERVICE) return null;
  const r = await fetch(SB_URL + "/auth/v1/user", { headers: { apikey: ANON, Authorization: "Bearer " + tok } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

async function sha256(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function ipHash(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  return "ip:" + (await sha256("linghu|" + ip)).slice(0, 28);
}
async function emailHash(email: string) {
  return "em:" + (await sha256("linghu-email|" + email)).slice(0, 28);
}

// ---------- rate limits (member_attempts; keys are hashes, no plain emails stored) ----------
async function countAttempts(key: string, kinds: string[], sinceMs: number) {
  const since = new Date(Date.now() - sinceMs).toISOString();
  const rows = await db("member_attempts?ip_hash=eq." + encodeURIComponent(key) + "&kind=in.(" + kinds.join(",") + ")&created_at=gte." + since + "&select=id,ok,created_at&order=created_at.desc");
  return rows as any[];
}
async function logAttempt(key: string, kind: string, ok: boolean, userId: string | null = null) {
  await db("member_attempts", { method: "POST", body: JSON.stringify({ user_id: userId, ip_hash: key, kind, ok }) }).catch(() => {});
}

// ---------- Gumroad sales lookup ----------
async function gumroadGet(path: string) {
  const r = await fetch(GUMROAD + path, { headers: { Authorization: "Bearer " + gumroadToken(), Accept: "application/json" } });
  if (r.status === 401 || r.status === 403) throw new Error("gumroad_auth_" + r.status);
  if (!r.ok) throw new Error("gumroad_http_" + r.status);
  const d = await r.json();
  if (d && d.success === false) throw new Error("gumroad_unsuccessful");
  return d;
}

async function salesByEmail(email: string) {
  const sales: any[] = [];
  let pageKey = "";
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ email });
    if (pageKey) q.set("page_key", pageKey);
    const d = await gumroadGet("/v2/sales?" + q.toString());
    sales.push(...(d.sales || []));
    pageKey = d.next_page_key || "";
    if (!pageKey) break;
  }
  return sales;
}

async function subscribersByEmail(product: string, email: string) {
  const subs: any[] = [];
  let pageKey = "";
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ email, paginated: "true" });
    if (pageKey) q.set("page_key", pageKey);
    const d = await gumroadGet("/v2/products/" + encodeURIComponent(product) + "/subscribers?" + q.toString());
    subs.push(...(d.subscribers || []));
    pageKey = d.next_page_key || "";
    if (!pageKey) break;
  }
  return subs;
}

/** Current membership of an email according to Gumroad. Throws if Gumroad cannot be reached. */
async function checkEmailWithGumroad(email: string) {
  const sales = (await salesByEmail(email)).filter((s) => saleBelongsToEmail(s, email) && saleProductKey(s, PRODUCTS));
  let subs: any[] | null = null;
  const results: any[] = [];
  for (const s of sales) {
    const pk = saleProductKey(s, PRODUCTS)!;
    let sub: any = null;
    if (pk === "membership") {
      if (subs === null) subs = await subscribersByEmail(PRODUCTS.membership, email);
      sub = subs.find((x) => x.id && x.id === s.subscription_id) || subs.find((x) => normalizeEmail(x.email) === email) || null;
    }
    results.push({ productKey: pk, saleId: s.id || null, purchasedAt: s.created_at || null, ...evaluateSale(pk, s, sub) });
  }
  const best: any = pickBestSale(results);
  return { ...best, purchases: results.length };
}

// ---------- Gumroad license keys (self-service first login) ----------
async function memberSettings() {
  const rows = await db("member_settings?key=in.(gumroad_product_id_membership,gumroad_product_id_lifetime,self_activation_enabled)&select=key,value");
  return (k: string) => String((rows as any[]).find((r) => r.key === k)?.value || "").trim();
}
function productsFrom(value: (k: string) => string) {
  const membership = value("gumroad_product_id_membership"), lifetime = value("gumroad_product_id_lifetime");
  return membership && lifetime ? [["membership", membership], ["lifetime", lifetime]] : [];
}
const licenseProducts = async () => productsFrom(await memberSettings());
async function verifyLicense(productKey: string, productId: string, key: string): Promise<any> {
  try {
    const r = await fetch(GUMROAD + "/v2/licenses/verify", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ product_id: productId, license_key: key, increment_uses_count: "false" }),
      signal: AbortSignal.timeout(10e3), // a hanging Gumroad must not hang the member's library
    });
    // Only 200 and 404 are answers about the key. An outage must never read as "no such key" and close a member's access.
    if (r.status !== 200 && r.status !== 404) { await r.body?.cancel(); throw new Error("gumroad_http_" + r.status); }
    return { ...evaluateLicense(productKey, r.status, await r.json().catch(() => null)), productKey };
  } catch { return { active: false, state: "error", reason: "gumroad_unreachable", productKey }; }
}
async function selfActivationReady() {
  try { const value = await memberSettings(); return value("self_activation_enabled") === "true" && productsFrom(value).length > 0; } catch (e) { console.error("member_settings lookup failed", (e as Error).message); return false; }
}
/** Status of a member who activated with a license key. Null: no key on file. Throws if Gumroad cannot be reached. */
async function checkLicensesOfUser(userId: string, email: string) {
  const saved = await db("member_licenses?user_id=eq." + userId + "&select=license_key,product_key");
  if (!Array.isArray(saved) || !saved.length) return null;
  const ids = new Map((await licenseProducts()) as [string, string][]);
  const results: any[] = await Promise.all(saved.map(async (l: any) => {
    const id = ids.get(l.product_key);
    if (!id) return { active: false, state: "error", reason: "product_id_missing" };
    const res = await verifyLicense(l.product_key, id, l.license_key);
    return res.active && res.purchaseEmail !== email ? { ...res, active: false, state: "revoked", reason: "purchase_email_changed" } : res;
  }));
  const active = results.filter((x) => x.active);
  if (active.length) return active.find((x) => x.productKey === "lifetime") || active[0];
  // With several keys on file, an old ended one says nothing while another could not be checked.
  const failed = results.find((x) => x.state === "error");
  if (failed) throw new Error(failed.reason);
  return pickBest(results);
}

// ---------- stored status ----------
async function loadRow(email: string) {
  const rows = await db("member_email_status?email=eq." + encodeURIComponent(email) + "&select=*");
  return rows[0] || null;
}
async function saveRow(email: string, res: any, extra: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const row = {
    email, active: !!res.active, state: res.active ? "active" : (res.state || "not_found"), reason: res.reason ?? null,
    product_key: res.productKey ?? null, recurrence: res.recurrence ?? null, access_until: res.accessUntil ?? null,
    sale_id: res.saleId ?? null, verified_at: now, updated_at: now, ...extra,
  };
  await db("member_email_status?on_conflict=email", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(row) });
}
/** Owner-verified founding member record, or null. Never throws: a missing table means "no record". */
async function loadFounding(email: string) {
  try {
    const rows = await db("member_founding?email=eq." + encodeURIComponent(email) + "&select=email,active,plan");
    return rows[0] || null;
  } catch (e) {
    console.error("member_founding lookup failed", (e as Error).message);
    return null;
  }
}
const foundingResult = (f: any) => ({ active: true, state: "active", reason: f.plan === "membership" ? "founding_membership" : "lifetime", productKey: f.plan === "membership" ? "membership" : "lifetime", saleId: null });

async function loadOverride(userId: string) {
  const rows = await db("member_overrides?user_id=eq." + userId + "&select=access");
  return rows[0]?.access ?? null;
}

async function currentAccess(user: any) {
  const email = normalizeEmail(user.email);
  let row = await loadRow(email);
  const override = await loadOverride(user.id);
  if (override !== "block") {
    const founding = await loadFounding(email);
    if (founding && founding.active) {
      const frow = { ...(row || {}), email, active: true, state: "active", reason: foundingResult(founding).reason, product_key: foundingResult(founding).productKey, access_until: null };
      return { decision: { active: true, state: "active", needsRecheck: false }, row: frow, override };
    }
    // A founding record switched off by the owner closes access unless Gumroad can confirm a purchase.
    if (founding && !founding.active && !gumroadToken() && override !== "grant") {
      return { decision: { active: false, state: "revoked", needsRecheck: false }, row, override };
    }
  }
  let d = decideEmailAccess(row, override, Date.now(), RECHECK_MS, GRACE_MS);
  if (d.needsRecheck && override !== "block") {
    try {
      const res = gumroadToken() ? await checkEmailWithGumroad(email) : await checkLicensesOfUser(user.id, email);
      if (res) {
        await saveRow(email, res, { user_id: user.id });
        row = await loadRow(email);
        d = decideEmailAccess(row, override, Date.now(), RECHECK_MS, GRACE_MS);
      }
    } catch (e) {
      console.error("gumroad recheck failed", (e as Error).message);
      // keep last known status; decideEmailAccess closes access after the grace window
    }
  }
  return { decision: d, row, override };
}

function planOf(row: any, override: any) {
  if (row?.active && row.product_key === "lifetime") return "lifetime";
  if (row?.active && row.product_key === "membership") return row.recurrence === "yearly" ? "yearly" : "monthly";
  return override === "grant" ? "granted" : null;
}
function statusPayload(user: any, decision: any, row: any, override: any) {
  return {
    account_email: user.email,
    active: !!decision.active,
    state: decision.state,
    plan: decision.active ? planOf(row, override) : null,
    membership: row ? {
      product: row.product_key, recurrence: row.recurrence, state: row.state, reason: row.reason,
      purchase_email: maskEmail(row.email || ""), access_until: row.access_until, verified_at: row.verified_at,
    } : null,
  };
}

// ---------- Supabase Auth admin ----------
async function findUserByEmail(email: string) {
  for (let page = 1; page <= 50; page++) {
    const rr = await fetch(SB_URL + "/auth/v1/admin/users?page=" + page + "&per_page=200", { headers: svcHeaders() });
    if (!rr.ok) break;
    const d = await rr.json();
    const users = d.users || [];
    const hit = users.find((u: any) => normalizeEmail(u.email) === email);
    if (hit) return hit;
    if (users.length < 200) break;
  }
  return null;
}
async function ensureUser(email: string) {
  const existing = await findUserByEmail(email);
  if (existing) return existing;
  const r = await fetch(SB_URL + "/auth/v1/admin/users", {
    method: "POST", headers: svcHeaders(),
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (r.ok) return await r.json();
  // raced with another request: look again
  const again = await findUserByEmail(email);
  if (again) return again;
  throw new Error("create_user_failed_" + r.status);
}
async function generateLoginCode(email: string) {
  const r = await fetch(SB_URL + "/auth/v1/admin/generate_link", {
    method: "POST", headers: svcHeaders(),
    body: JSON.stringify({ type: "magiclink", email }),
  });
  if (!r.ok) throw new Error("generate_link_failed_" + r.status);
  const d = await r.json();
  const p = d.properties || d;
  if (!p.hashed_token || !p.email_otp) throw new Error("generate_link_no_token");
  return { hashedToken: String(p.hashed_token), otp: String(p.email_otp) };
}

// ---------- email ----------
function esc(s: string) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)); }
async function sendViaAppsScript(email: string, otp: string, link: string) {
  const payload = JSON.stringify({ secret: env("APPS_SCRIPT_SECRET").trim(), to: email, code: otp, link });
  const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, redirect: "manual" };
  let r = await fetch(env("APPS_SCRIPT_URL").trim(), init);
  // Apps Script answers a POST with a 302 to script.googleusercontent.com; the result is read there with GET.
  for (let i = 0; i < 3 && [301, 302, 303, 307, 308].includes(r.status); i++) {
    const loc = r.headers.get("location");
    if (!loc) break;
    const next = new URL(loc, env("APPS_SCRIPT_URL").trim());
    if (!/(^|\.)google(usercontent)?\.com$/.test(next.hostname) && next.host !== new URL(env("APPS_SCRIPT_URL").trim()).host) throw new Error("apps_script_bad_redirect");
    await r.body?.cancel().catch(() => {});
    r = await fetch(next.toString(), { method: "GET", redirect: "manual" });
  }
  const text = await r.text();
  let d: any = null;
  try { d = JSON.parse(text); } catch { d = null; }
  if (!r.ok || !d || d.ok !== true) throw new Error("apps_script_send_failed_" + r.status + "_" + (d?.error || "no_json"));
}

async function appsScriptSentLast24h() {
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const rows = await db("member_mail_log?sender=eq.apps_script&created_at=gte." + since + "&select=id");
  return (rows as any[]).length;
}

async function sendLoginEmail(email: string, otp: string, link: string) {
  const subject = "令狐复利社会员登录验证码：" + otp;
  const html = '<div style="font-family:-apple-system,PingFang SC,Microsoft YaHei,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1a1a1a">'
    + '<h2 style="margin:0 0 12px">令狐复利社 · 会员登录</h2>'
    + '<p>你的登录验证码（有效期内使用，只能使用一次）：</p>'
    + '<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:12px 0">' + esc(otp) + '</p>'
    + '<p>或者直接点击下面的按钮登录：</p>'
    + '<p><a href="' + esc(link) + '" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#d4a52a;color:#1a1204;font-weight:700;text-decoration:none">登录会员资料库</a></p>'
    + '<p style="color:#666;font-size:13px">如果按钮无法打开，请回到会员中心输入上面的验证码。<br>如果这不是你本人的操作，忽略这封邮件即可。</p>'
    + '<p style="color:#666;font-size:13px">我是令狐，我们会员资料库见。</p></div>';
  const text = "令狐复利社 · 会员登录\n\n验证码：" + otp + "（有效期内使用，只能使用一次）\n\n或打开登录链接：" + link + "\n\n如果这不是你本人的操作，忽略这封邮件即可。";
  if (appsScriptReady()) {
    // Daily cap for the Gmail sender. Counted before sending; if the log cannot be read, send anyway.
    let sent = 0;
    try { sent = await appsScriptSentLast24h(); } catch (e) { console.error("member_mail_log read failed", (e as Error).message); }
    if (sent >= APPS_SCRIPT_DAILY_LIMIT()) throw new Error("apps_script_daily_limit");
    await db("member_mail_log", { method: "POST", body: JSON.stringify({ sender: "apps_script" }) }).catch(() => {});
    return await sendViaAppsScript(email, otp, link);
  }
  const r = await fetch(RESEND + "/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env("RESEND_API_KEY").trim(), "Content-Type": "application/json" },
    body: JSON.stringify({ from: env("LOGIN_EMAIL_FROM").trim(), to: [email], subject, html, text }),
  });
  if (!r.ok) throw new Error("email_send_failed_" + r.status);
}

// ---------- actions ----------
async function requestLogin(req: Request, body: any, ipKey: string) {
  const email = normalizeEmail(body.email);
  if (!looksLikeEmail(email)) return json(req, 400, { ok: false, error: "bad_email", message: "请输入正确的邮箱地址。" });
  if (!loginConfigured()) return json(req, 503, NOT_CONFIGURED);
  const emKey = await emailHash(email);
  // per IP: 20 requests / hour; per email: 5 / hour and at most one email per 60 s
  const ipReqs = await countAttempts(ipKey, ["login_request"], 3600e3);
  if (ipReqs.length >= 20) return json(req, 429, { ok: false, error: "rate_limited", message: "请求太频繁，请 1 小时后再试。" });
  const emReqs = await countAttempts(emKey, ["login_request"], 3600e3);
  await logAttempt(ipKey, "login_request", true);
  await logAttempt(emKey, "login_request", true);
  const generic = json(req, 200, { ok: true, message: GENERIC_SENT });
  if (emReqs.length >= 5) return generic;
  if (emReqs[0] && Date.now() - Date.parse(emReqs[0].created_at) < 60e3) return generic;

  let res: any;
  const founding = await loadFounding(email);
  if (founding && founding.active) {
    res = foundingResult(founding);
  } else if (gumroadToken()) {
    try { res = await checkEmailWithGumroad(email); }
    catch (e) {
      console.error("gumroad lookup failed", (e as Error).message);
      return json(req, 502, { ok: false, error: "gumroad_unavailable", message: "暂时无法向 Gumroad 核实会员资格，请稍后再试。" });
    }
  } else {
    // No Gumroad token: only founding members can be recognised. Everyone else gets the generic answer.
    res = { active: false, state: "not_found", reason: "no_gumroad_token" };
  }
  if (!res.active) {
    // Record status for known emails only if a row exists; never create accounts or send mail for non-members.
    const row = await loadRow(email);
    if (row) await saveRow(email, res);
    return generic;
  }
  try {
    const user = await ensureUser(email);
    const { hashedToken, otp } = await generateLoginCode(email);
    const link = SITE_URL.replace(/#.*$/, "") + "#login_token=" + encodeURIComponent(hashedToken);
    await sendLoginEmail(email, otp, link);
    await saveRow(email, res, { user_id: user.id });
    await logAttempt(emKey, "login_sent", true, user.id);
  } catch (e) {
    // Same generic answer as for non-members, so a send failure cannot reveal that this email bought.
    console.error("login email failed", (e as Error).message);
    return generic;
  }
  return generic;
}

async function verifyCode(req: Request, body: any, ipKey: string) {
  const email = normalizeEmail(body.email);
  const code = String(body.code ?? "").replace(/\s+/g, "");
  if (!looksLikeEmail(email) || !/^\d{6,10}$/.test(code)) return json(req, 400, { ok: false, error: "bad_input", message: "请输入邮箱和邮件里的 6 位验证码。" });
  const fails = await countAttempts(ipKey, ["verify_code"], 3600e3);
  if (fails.filter((x: any) => true).length >= 30) return json(req, 429, { ok: false, error: "rate_limited", message: "尝试次数过多，请稍后再试。" });
  const r = await fetch(SB_URL + "/auth/v1/verify", {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", email, token: code }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    await logAttempt(ipKey, "verify_code", false);
    return json(req, 401, { ok: false, error: "bad_code", message: "验证码不正确或已过期，请重新获取。" });
  }
  const user = d.user || {};
  if (user.id) await db("member_email_status?email=eq." + encodeURIComponent(normalizeEmail(user.email || email)), { method: "PATCH", body: JSON.stringify({ last_login_at: new Date().toISOString(), user_id: user.id }) }).catch(() => {});
  return json(req, 200, {
    ok: true,
    session: { access_token: d.access_token, refresh_token: d.refresh_token, expires_in: d.expires_in, expires_at: d.expires_at, token_type: d.token_type || "bearer" },
  });
}


// ---------- password login + activation links (added 2026-12-25; the backend sends no email) ----------
// Returning members: purchase email + password (checked by Supabase Auth).
// First time / forgot password: the owner issues a personal single-use activation link
// (scripts/members/member_admin.mjs). Only the SHA-256 of the token is stored in member_activation_tokens.
const EMAIL_LOGIN_ENABLED = () => env("EMAIL_CODE_LOGIN_ENABLED").trim() === "true";
const PW_MIN = 8, PW_MAX = 72;
const BAD_LOGIN = { ok: false, error: "bad_credentials", message: "邮箱或密码不正确。如果还没有设置过密码，请先用授权码开通，也可以打开令狐发给你的专属激活链接；忘记密码请联系令狐。" };
const BAD_LINK = { ok: false, error: "bad_link", message: "这个激活链接无效、已使用或已过期。请联系令狐（gifsaint@gmail.com）重新获取。" };
const TOO_MANY = { ok: false, error: "rate_limited", message: "尝试次数过多，请稍后再试。" };

const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

async function passwordGrant(email: string, password: string) {
  const r = await fetch(SB_URL + "/auth/v1/token?grant_type=password", {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) return null;
  return d;
}
const sessionOf = (d: any) => ({ access_token: d.access_token, refresh_token: d.refresh_token, expires_in: d.expires_in, expires_at: d.expires_at, token_type: d.token_type || "bearer" });

async function passwordLogin(req: Request, body: any, ipKey: string) {
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!looksLikeEmail(email) || !password || password.length > 200) return json(req, 400, { ok: false, error: "bad_input", message: "请输入购买邮箱和密码。" });
  const emKey = await emailHash(email);
  // per IP: 30 tries / 15 min; per email: 10 failed tries / 15 min
  const ipTries = await countAttempts(ipKey, ["pw_login"], 900e3);
  if (ipTries.length >= 30) return json(req, 429, TOO_MANY);
  const emFails = (await countAttempts(emKey, ["pw_login"], 900e3)).filter((x: any) => !x.ok);
  if (emFails.length >= 10) return json(req, 429, TOO_MANY);
  await logAttempt(ipKey, "pw_login", true);
  const d = await passwordGrant(email, password);
  if (!d) {
    await logAttempt(emKey, "pw_login", false);
    return json(req, 401, BAD_LOGIN); // same answer for unknown email, no password set yet, and wrong password
  }
  const user = d.user || {};
  if (user.id) await db("member_email_status?email=eq." + encodeURIComponent(normalizeEmail(user.email || email)), { method: "PATCH", body: JSON.stringify({ last_login_at: new Date().toISOString(), user_id: user.id }) }).catch(() => {});
  return json(req, 200, { ok: true, session: sessionOf(d) });
}

async function findActivation(hash: string) {
  const rows = await db("member_activation_tokens?token_hash=eq." + hash + "&select=email,purpose,expires_at,used_at,revoked_at");
  const t = rows[0];
  if (!t || t.used_at || t.revoked_at || Date.parse(t.expires_at) <= Date.now()) return null;
  return t;
}

async function activationInfo(req: Request, body: any, ipKey: string) {
  const token = String(body.token || "");
  const tries = await countAttempts(ipKey, ["activation"], 3600e3);
  if (tries.filter((x: any) => !x.ok).length >= 20) return json(req, 429, TOO_MANY);
  if (!TOKEN_RE.test(token)) { await logAttempt(ipKey, "activation", false); return json(req, 404, BAD_LINK); }
  const t = await findActivation(await sha256(token));
  if (!t) { await logAttempt(ipKey, "activation", false); return json(req, 404, BAD_LINK); }
  return json(req, 200, { ok: true, email_masked: maskEmail(t.email), purpose: t.purpose, expires_at: t.expires_at });
}

/** Is this email a member the owner recognises (founding list, owner grant, or a Gumroad purchase)? */
async function emailIsMember(email: string, userId: string | null) {
  const override = userId ? await loadOverride(userId) : null;
  if (override === "block") return false;
  const founding = await loadFounding(email);
  if (founding) {
    if (founding.active) return true;
    if (!gumroadToken()) return override === "grant";
  }
  if (override === "grant") return true;
  const row = await loadRow(email);
  if (row && decideEmailAccess(row, override, Date.now(), RECHECK_MS, GRACE_MS).active && !gumroadToken()) return true;
  if (gumroadToken()) {
    try { const res = await checkEmailWithGumroad(email); if (res.active) { await saveRow(email, res, userId ? { user_id: userId } : {}); return true; } } catch (e) {
      console.error("gumroad check failed during activation", (e as Error).message);
      if (row && row.active) return true;
    }
  } else if (userId) {
    // Activated with a license key earlier: a reset link issued by the owner must keep working.
    try { const res = await checkLicensesOfUser(userId, email); if (res) await saveRow(email, res, { user_id: userId }); return !!res?.active; } catch (e) {
      console.error("license check failed during activation", (e as Error).message);
      return !!(row && row.active);
    }
  }
  return false;
}

/** Sets the password through the Auth admin API, then logs in. Session is null if only the login failed. */
async function setPasswordAndLogin(userId: string, email: string, password: string) {
  const r = await fetch(SB_URL + "/auth/v1/admin/users/" + userId, { method: "PUT", headers: svcHeaders(), body: JSON.stringify({ password, email_confirm: true }) });
  if (!r.ok) throw new Error("set_password_failed_" + r.status);
  return await passwordGrant(email, password);
}
/** Once a password is set, older activation links of this email must no longer be able to change it. */
async function closeOpenLinks(email: string) {
  await db("member_activation_tokens?email=eq." + encodeURIComponent(email) + "&used_at=is.null&revoked_at=is.null", { method: "PATCH", body: JSON.stringify({ revoked_at: new Date().toISOString() }) }).catch(() => {});
}
const activated = (req: Request, d: any) => json(req, 200, d ? { ok: true, session: sessionOf(d) } : { ok: true, session: null, message: "密码已设置，请用购买邮箱和密码登录。" });

const WEAK_PASSWORD = { ok: false, error: "weak_password", message: "密码至少 " + PW_MIN + " 位，最多 " + PW_MAX + " 位。" };
// One answer for every mismatch, so a guess learns nothing about who bought or which part was wrong.
const NO_MATCH = { ok: false, error: "license_mismatch", message: "购买邮箱和授权码对不上，或者会员资格已经结束。请照 Gumroad 收据核对这两项；还是不行，请联系令狐（gifsaint@gmail.com）。" };

/** First login without a link from the owner: purchase email + Gumroad license key + new password. */
async function selfActivate(req: Request, body: any, ipKey: string) {
  if (!(await selfActivationReady())) return json(req, 503, { ok: false, error: "self_activation_off", message: "授权码开通暂时没有开放，请使用令狐发给你的专属激活链接。" });
  const email = normalizeEmail(body.email);
  const key = normalizeLicenseKey(body.license_key);
  const password = typeof body.password === "string" ? body.password : "";
  if (!looksLikeEmail(email) || !looksLikeLicenseKey(key)) return json(req, 400, { ok: false, error: "bad_input", message: "请输入购买邮箱，以及 Gumroad 收据里的完整授权码。" });
  if (password.length < PW_MIN || password.length > PW_MAX) return json(req, 400, WEAK_PASSWORD);
  // per IP and per email: 10 failed tries / hour
  const emKey = await emailHash(email);
  for (const k of [ipKey, emKey]) if ((await countAttempts(k, ["self_activate"], 3600e3)).filter((x: any) => !x.ok).length >= 10) return json(req, 429, TOO_MANY);
  const refuse = async (reason: string) => {
    console.log("self activation refused:", reason);
    await logAttempt(ipKey, "self_activate", false);
    await logAttempt(emKey, "self_activate", false);
    return json(req, 403, NO_MATCH);
  };
  const res: any = pickBest(await Promise.all((await licenseProducts()).map(([p, id]) => verifyLicense(p, id, key))));
  if (res.state === "error") return json(req, 502, { ok: false, error: "gumroad_unavailable", message: "暂时连不上 Gumroad，没法核实授权码。请过几分钟再试。" });
  if (!res.active || res.purchaseEmail !== email) return await refuse(res.active ? "email_mismatch" : res.state);
  const founding = await loadFounding(email);
  if (founding && !founding.active && !gumroadToken()) return await refuse("founding_closed");

  const state = await db("rpc/member_password_state", { method: "POST", body: JSON.stringify({ p_email: email }) });
  const known = Array.isArray(state) ? state[0] : null;
  if (known && (await loadOverride(known.user_id)) === "block") return await refuse("blocked");
  try {
    const existing = await findUserByEmail(email);
    // A key never replaces an existing password: a leaked receipt must not be enough to take over an account.
    // Exception: an unconfirmed account. Every real member is confirmed; an unconfirmed one was registered by a stranger
    // through Supabase's public sign-up, its password never worked, and it must not keep the buyer out.
    const keepPassword = !!known?.has_password && !(existing && !existing.email_confirmed_at);
    const user = existing || await ensureUser(email);
    const now = new Date().toISOString();
    await db("member_licenses?on_conflict=license_key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({
      user_id: user.id, license_key: key, product_key: res.productKey, gumroad_product_id: res.productId, sale_id: res.saleId, purchase_email: email,
      recurrence: res.recurrence, state: "active", reason: res.reason, access_until: res.accessUntil, purchased_at: res.purchasedAt, verified_at: now, updated_at: now,
    }) });
    if (keepPassword) {
      // Returning member with a new purchase (renewed after expiry, or upgraded to lifetime): the new key counts, the password stays.
      const best = await checkLicensesOfUser(user.id, email).catch(() => null);
      await saveRow(email, best?.active ? best : res, { user_id: user.id });
      await logAttempt(ipKey, "self_activate", true, user.id);
      return json(req, 409, { ok: false, error: "already_activated", message: "购买已核实。这个邮箱已经设置过密码，请直接用原来的密码登录。忘记密码请联系令狐（gifsaint@gmail.com）。" });
    }
    await saveRow(email, res, { user_id: user.id });
    const d = await setPasswordAndLogin(user.id, email, password);
    await closeOpenLinks(email);
    await logAttempt(ipKey, "self_activate", true, user.id);
    return activated(req, d);
  } catch (e) {
    console.error("self activation failed", (e as Error).message);
    return json(req, 500, { ok: false, error: "activation_failed", message: "开通时出错，请稍后再试一次，或联系令狐（gifsaint@gmail.com）。" });
  }
}

async function activate(req: Request, body: any, ipKey: string) {
  const token = String(body.token || "");
  const password = typeof body.password === "string" ? body.password : "";
  const tries = await countAttempts(ipKey, ["activation"], 3600e3);
  if (tries.filter((x: any) => !x.ok).length >= 20) return json(req, 429, TOO_MANY);
  if (!TOKEN_RE.test(token)) { await logAttempt(ipKey, "activation", false); return json(req, 404, BAD_LINK); }
  if (password.length < PW_MIN || password.length > PW_MAX) return json(req, 400, WEAK_PASSWORD);
  const hash = await sha256(token);
  const t = await findActivation(hash);
  if (!t) { await logAttempt(ipKey, "activation", false); return json(req, 404, BAD_LINK); }
  const email = normalizeEmail(t.email);
  const existing = await findUserByEmail(email);
  if (!(await emailIsMember(email, existing?.id ?? null))) {
    await logAttempt(ipKey, "activation", false);
    return json(req, 403, { ok: false, error: "not_member", message: "这个邮箱目前没有有效的会员资格，请联系令狐。" });
  }
  // single use: consume atomically before changing the password
  const consumed = await db("rpc/member_consume_activation", { method: "POST", body: JSON.stringify({ p_hash: hash }) });
  if (!Array.isArray(consumed) || !consumed.length) { await logAttempt(ipKey, "activation", false); return json(req, 404, BAD_LINK); }
  try {
    const user = existing || await ensureUser(email);
    const d = await setPasswordAndLogin(user.id, email, password);
    // a reset link also closes any other open links for this email
    await closeOpenLinks(email);
    await logAttempt(ipKey, "activation", true, user.id);
    return activated(req, d);
  } catch (e) {
    console.error("activation failed", (e as Error).message);
    return json(req, 500, { ok: false, error: "activation_failed", message: "设置密码时出错，这个链接可能已经失效，请联系令狐重新获取。" });
  }
}

// Packs added after the first import (the original 43) are marked as new additions.
const FIRST_IMPORT_END = Date.parse("2026-12-23T12:00:00Z");

// ---------- early access ----------
const EARLY_ORDER = "&order=sort_order.desc,created_at.desc";

async function earlyAccessTeaser(req: Request) {
  // Private columns are read only to strip accidental copies from public fields; earlyTeaserView returns an allowlist.
  const rows = await db("early_access_videos?is_active=is.true&select=" + EARLY_MEMBER_FIELDS.join(",") + EARLY_ORDER);
  return json(req, 200, { ok: true, early_access: (rows as any[]).filter((r) => r.status !== "archived").map(earlyTeaserView) });
}

async function earlyAccessForMember() {
  const rows = await db("early_access_videos?is_active=is.true&status=eq.early_access&select=" + EARLY_MEMBER_FIELDS.join(",") + EARLY_ORDER);
  return (rows as any[]).map(earlyMemberView);
}

// ---------- public pack catalog ----------
async function publicCatalog(req: Request) {
  // Read all published and unpublished rows internally so a private link copied from another pack is also detected.
  const rows = await db("member_packs?select=" + [...PUBLIC_CATALOG_FIELDS, ...PACK_VERSION_FIELDS, "published", "folder_url", "zip_url", "created_at"].join(",") +
    "&order=pack_date.desc,sort_order.desc,created_at.desc,id.asc");
  if (!Array.isArray(rows)) throw new Error("invalid catalog response");
  const secrets = catalogSecrets(rows);
  const visible = rows.filter((r: any) => r.published === true);
  // Locked prompts are never read on the public path. A guide failure must not take down the catalog.
  let guides = new Map<string, any>(), freePrompts = new Map<string, any>();
  try {
    const freeSlugs = visible.filter((r: any) => r.is_free === true && /^[A-Za-z0-9_-]+$/.test(String(r.slug || ""))).map((r: any) => r.slug);
    const [g, f] = await Promise.all([
      db("member_pack_guides?select=" + GUIDE_PUBLIC_FIELDS.join(",")),
      freeSlugs.length ? db("member_pack_guides?select=slug,core_prompt,prompt_hint&slug=in.(" + freeSlugs.join(",") + ")") : [],
    ]);
    guides = guideIndex(g); freePrompts = guideIndex(f);
  } catch (e) { console.error("member-api public guides error", (e as Error).message); }
  const packs = await Promise.all(visible.map(async (r: any) => ({
    ...(await publicCatalogView(r, secrets)),
    ...packVersionView(r),
    ...(await publicGuideView(r, guides.get(r.slug), freePrompts.get(r.slug), secrets)),
  })));
  return json(req, 200, { ok: true, count: packs.length, packs });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method === "GET") {
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    if (/\/member-api\/public-catalog$/.test(path)) {
      try { return await publicCatalog(req); }
      catch (e) {
        console.error("member-api public catalog error", (e as Error).message);
        return json(req, 500, { ok: false, error: "server_error", message: "服务器出错，请稍后再试。" });
      }
    }
    if (/\/member-api\/early-access-teaser$/.test(path)) {
      try { return await earlyAccessTeaser(req); }
      catch (e) {
        console.error("member-api early access teaser error", (e as Error).message);
        return json(req, 500, { ok: false, error: "server_error", message: "服务器出错，请稍后再试。" });
      }
    }
    return json(req, 405, { ok: false, error: "method_not_allowed" });
  }
  if (req.method !== "POST") return json(req, 405, { ok: false, error: "method_not_allowed" });
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  const action = String(body?.action || "");
  const ipKey = await ipHash(req);

  try {
    if (action === "early_access_teaser") return await earlyAccessTeaser(req);
    if (action === "public_catalog") return await publicCatalog(req);
    if (action === "login_config") return json(req, 200, { ok: true, ready: true, mode: "password", email_code_login: EMAIL_LOGIN_ENABLED() && loginConfigured(), self_activation: await selfActivationReady() });
    if (action === "password_login") return await passwordLogin(req, body, ipKey);
    if (action === "self_activate") return await selfActivate(req, body, ipKey);
    if (action === "activation_info") return await activationInfo(req, body, ipKey);
    if (action === "activation_set_password") return await activate(req, body, ipKey);
    // Old email-code login stays in the code but is disabled unless EMAIL_CODE_LOGIN_ENABLED=true.
    if (action === "request_login" || action === "verify_code") {
      if (!EMAIL_LOGIN_ENABLED()) return json(req, 410, { ok: false, error: "email_code_login_disabled", message: "验证码登录已停用，请使用购买邮箱和密码登录。" });
      return action === "request_login" ? await requestLogin(req, body, ipKey) : await verifyCode(req, body, ipKey);
    }

    const user = await getUser(req);
    if (!user) return json(req, 401, { ok: false, error: "not_logged_in", message: "请先登录。" });

    if (action === "status") {
      const { decision, row, override } = await currentAccess(user);
      return json(req, 200, { ok: true, ...statusPayload(user, decision, row, override) });
    }

    if (action === "library") {
      const { decision, row, override } = await currentAccess(user);
      if (!decision.active) return json(req, 403, { ok: false, error: "no_active_membership", ...statusPayload(user, decision, row, override) });
      // Every active site member (monthly, yearly, lifetime, granted) gets early access.
      // An early-access failure must not take down the existing pack library.
      const [packs, early, guides] = await Promise.all([
        db("member_packs?published=is.true&select=slug,title,category,description,format,pack_date,featured,is_free,sort_order,created_at,folder_url,zip_url," + PACK_VERSION_FIELDS.join(",")),
        earlyAccessForMember().then(
          (items) => ({ early_access: items }),
          (e) => {
            console.error("member-api early access error", (e as Error).message);
            return { early_access: [], early_access_error: true };
          },
        ),
        // Prompts ship with the library so copying stays synchronous inside the tap (required by mobile Safari).
        db("member_pack_guides?select=" + GUIDE_MEMBER_FIELDS.join(",")).then(guideIndex, (e) => {
          console.error("member-api guides error", (e as Error).message);
          return new Map();
        }),
      ]);
      const sorted = sortPacksNewestFirst(packs);
      const views = await Promise.all(sorted.map(async (p: any) => ({ ...packView(p, true), ...packVersionView(p), ...(await memberGuideView(guides.get(p.slug))), recent: Date.parse(p.created_at) > FIRST_IMPORT_END })));
      return json(req, 200, { ok: true, ...statusPayload(user, decision, row, override), packs: views, ...early });
    }

    if (action === "early_access") {
      const { decision, row, override } = await currentAccess(user);
      if (!decision.active) return json(req, 403, { ok: false, error: "no_active_membership", ...statusPayload(user, decision, row, override) });
      return json(req, 200, { ok: true, early_access: await earlyAccessForMember() });
    }

    return json(req, 400, { ok: false, error: "unknown_action" });
  } catch (e) {
    console.error("member-api error", (e as Error).message);
    return json(req, 500, { ok: false, error: "server_error", message: "服务器出错，请稍后再试。" });
  }
});
