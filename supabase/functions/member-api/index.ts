// 令狐复利社 member-api: one Edge Function for membership activation, status and the member library.
// Secrets (set with supabase secrets, never committed):
//   GUMROAD_PRODUCT_ID_MEMBERSHIP  product_id of rsidll (monthly / annual), shown in the License key block
//   GUMROAD_PRODUCT_ID_LIFETIME    product_id of xaeolo (lifetime)
//   ALLOWED_ORIGINS                optional, comma separated; default https://gifsaint.github.io
//   RECHECK_HOURS                  optional, default 6
//   GUMROAD_API_BASE               optional, for local tests only
// Provided by Supabase automatically: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY

import {
  normalizeLicenseKey, looksLikeLicenseKey, normalizeEmail, maskEmail,
  evaluateLicense, pickBest, decideAccess, packView, sortPacksNewestFirst,
} from "../_shared/membership_logic.js";

const env = (k: string, d = "") => (Deno.env.get(k) ?? d);
const SB_URL = env("SUPABASE_URL");
const SERVICE = env("SUPABASE_SERVICE_ROLE_KEY");
const ANON = env("SUPABASE_ANON_KEY");
const GUMROAD = env("GUMROAD_API_BASE", "https://api.gumroad.com");
const RECHECK_MS = Number(env("RECHECK_HOURS", "6")) * 3600e3;
const GRACE_MS = 72 * 3600e3;
const PRODUCTS: Record<string, string> = {
  membership: env("GUMROAD_PRODUCT_ID_MEMBERSHIP", "rsidll"),
  lifetime: env("GUMROAD_PRODUCT_ID_LIFETIME", "xaeolo"),
};

function cors(req: Request) {
  const allowed = env("ALLOWED_ORIGINS", "https://gifsaint.github.io").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") || "";
  const ok = allowed.includes("*") || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "https://gifsaint.github.io",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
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
  if (!r.ok) throw new Error("db " + r.status + " " + (typeof data === "string" ? data : JSON.stringify(data)));
  return data;
}
const svcHeaders = () => ({ apikey: SERVICE, Authorization: "Bearer " + SERVICE });

async function getUser(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(auth)) return null;
  const r = await fetch(SB_URL + "/auth/v1/user", { headers: { apikey: ANON, Authorization: auth } });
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
  return (await sha256("linghu|" + ip)).slice(0, 32);
}

// ---------- Gumroad ----------
async function verifyWithGumroad(productKey: string, key: string) {
  const body = new URLSearchParams({ license_key: key, increment_uses_count: "false" });
  const pid = PRODUCTS[productKey];
  if (pid.includes("=") || pid.length > 12) body.set("product_id", pid); else body.set("product_permalink", pid);
  try {
    const r = await fetch(GUMROAD + "/v2/licenses/verify", { method: "POST", body, headers: { Accept: "application/json" } });
    let data: any = null;
    try { data = await r.json(); } catch { data = null; }
    if (r.status >= 500 || r.status === 429) return { productKey, active: false, state: "error", reason: "gumroad_http_" + r.status };
    return { productKey, ...evaluateLicense(productKey, r.status, data) };
  } catch {
    return { productKey, active: false, state: "error", reason: "gumroad_unreachable" };
  }
}
async function checkKey(key: string) {
  const results: any[] = await Promise.all([verifyWithGumroad("membership", key), verifyWithGumroad("lifetime", key)]);
  const best: any = { ...pickBest(results) };
  if (!best.productKey) best.productKey = (results.find((r) => r.state === best.state) || results[0]).productKey;
  return best;
}

// ---------- membership state ----------
async function loadLicenses(userId: string) {
  return await db("member_licenses?user_id=eq." + userId + "&select=*");
}
async function loadOverride(userId: string) {
  const rows = await db("member_overrides?user_id=eq." + userId + "&select=access");
  return rows[0]?.access ?? null;
}
async function refreshLicenses(rows: any[]) {
  for (const l of rows) {
    const res: any = await verifyWithGumroad(l.product_key, l.license_key);
    if (res.state === "error") continue; // keep previous status; grace window handled in decideAccess
    await db("member_licenses?id=eq." + l.id, {
      method: "PATCH",
      body: JSON.stringify({
        state: res.active ? "active" : res.state, reason: res.reason, access_until: res.accessUntil,
        purchase_email: res.purchaseEmail ?? l.purchase_email, verified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }),
    });
  }
}
async function currentAccess(userId: string) {
  let licenses = await loadLicenses(userId);
  const override = await loadOverride(userId);
  let d: any = decideAccess(licenses, override, Date.now(), RECHECK_MS, GRACE_MS);
  if (d.needsRecheck.length) {
    await refreshLicenses(d.needsRecheck);
    licenses = await loadLicenses(userId);
    d = decideAccess(licenses, override, Date.now(), RECHECK_MS, GRACE_MS);
  }
  return { decision: d, licenses, override };
}

function statusPayload(user: any, decision: any, licenses: any[]) {
  const sorted = [...licenses].sort((a: any, b: any) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)));
  const row = decision.row || sorted[0] || null;
  return {
    account_email: user.email,
    active: !!decision.active,
    state: decision.state,
    plan: decision.plan,
    membership: row ? {
      product: row.product_key, recurrence: row.recurrence, state: row.state, reason: row.reason,
      purchase_email: maskEmail(row.purchase_email || ""), access_until: row.access_until, verified_at: row.verified_at,
      bound_at: row.created_at,
    } : null,
    licenses: licenses.map((l: any) => ({ product: l.product_key, state: l.state, verified_at: l.verified_at })),
  };
}

async function tooManyAttempts(userId: string, ip: string) {
  const since = new Date(Date.now() - 3600e3).toISOString();
  const a = await db("member_attempts?user_id=eq." + userId + "&ok=is.false&created_at=gte." + since + "&select=id");
  const b = await db("member_attempts?ip_hash=eq." + ip + "&ok=is.false&created_at=gte." + since + "&select=id");
  return a.length >= 8 || b.length >= 20;
}
async function logAttempt(userId: string | null, ip: string, kind: string, ok: boolean) {
  await db("member_attempts", { method: "POST", body: JSON.stringify({ user_id: userId, ip_hash: ip, kind, ok }) }).catch(() => {});
}

// ---------- password reset with license key (works without custom SMTP) ----------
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

async function resetWithLicense(req: Request, body: any, ip: string) {
  const email = normalizeEmail(body.email);
  const key = normalizeLicenseKey(body.license_key);
  const pw = typeof body.new_password === "string" ? body.new_password : "";
  const generic = { ok: false, error: "reset_failed", message: "邮箱或许可证密钥不匹配，或该密钥尚未绑定到这个账号。" };
  if (!email || !looksLikeLicenseKey(key) || pw.length < 8) return json(req, 400, { ok: false, error: "bad_input", message: "请填写注册邮箱、许可证密钥和至少 8 位的新密码。" });
  if (await tooManyAttempts("00000000-0000-0000-0000-000000000000", ip)) return json(req, 429, { ok: false, error: "rate_limited", message: "尝试次数过多，请 1 小时后再试。" });
  const rows = await db("member_licenses?license_key=eq." + encodeURIComponent(key) + "&select=user_id");
  const user = await findUserByEmail(email);
  if (!rows.length || !user || rows[0].user_id !== user.id) {
    await logAttempt(null, ip, "reset", false);
    return json(req, 400, generic);
  }
  const r = await fetch(SB_URL + "/auth/v1/admin/users/" + user.id, {
    method: "PUT", headers: { ...svcHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ password: pw }),
  });
  if (!r.ok) return json(req, 500, { ok: false, error: "server_error", message: "重设失败，请稍后再试。" });
  await logAttempt(user.id, ip, "reset", true);
  return json(req, 200, { ok: true, message: "密码已重设，请用新密码登录。" });
}

// ---------- handler ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { ok: false, error: "method_not_allowed" });
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  const action = String(body.action || "");
  const ip = await ipHash(req);

  try {
    if (action === "reset_with_license") return await resetWithLicense(req, body, ip);

    const user = await getUser(req);
    if (!user) return json(req, 401, { ok: false, error: "not_logged_in", message: "请先登录。" });

    if (action === "activate") {
      const key = normalizeLicenseKey(body.license_key);
      if (!looksLikeLicenseKey(key)) return json(req, 400, { ok: false, error: "bad_key_format", message: "许可证密钥格式不对，请从 Gumroad 收据或资料库中完整复制。" });
      if (await tooManyAttempts(user.id, ip)) return json(req, 429, { ok: false, error: "rate_limited", message: "尝试次数过多，请 1 小时后再试。" });
      const existing = await db("member_licenses?license_key=eq." + encodeURIComponent(key) + "&select=user_id");
      if (existing.length && existing[0].user_id !== user.id) {
        await logAttempt(user.id, ip, "activate", false);
        return json(req, 409, { ok: false, error: "key_bound_elsewhere", message: "这个许可证密钥已经绑定到另一个账号。请用当时注册的账号登录，或联系令狐。" });
      }
      const res: any = await checkKey(key);
      if (res.state === "error") return json(req, 502, { ok: false, error: "gumroad_unavailable", message: "暂时无法连接 Gumroad 验证，请稍后再试。" });
      if (res.state === "not_found") {
        await logAttempt(user.id, ip, "activate", false);
        return json(req, 404, { ok: false, error: "license_not_found", message: "没有找到这个许可证密钥。请确认复制完整，或在 Gumroad 资料库里查看。" });
      }
      const row = {
        user_id: user.id, license_key: key, product_key: res.productKey, gumroad_product_id: res.productId, sale_id: res.saleId,
        purchase_email: res.purchaseEmail, recurrence: res.recurrence, state: res.active ? "active" : res.state, reason: res.reason,
        access_until: res.accessUntil, purchased_at: res.purchasedAt, verified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      await db("member_licenses?on_conflict=license_key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(row) });
      await logAttempt(user.id, ip, "activate", !!res.active);
      const { decision, licenses } = await currentAccess(user.id);
      return json(req, 200, { ok: true, ...statusPayload(user, decision, licenses) });
    }

    if (action === "status") {
      const { decision, licenses } = await currentAccess(user.id);
      return json(req, 200, { ok: true, ...statusPayload(user, decision, licenses) });
    }

    if (action === "library") {
      const { decision, licenses } = await currentAccess(user.id);
      if (!decision.active) return json(req, 403, { ok: false, error: "no_active_membership", ...statusPayload(user, decision, licenses) });
      const packs = await db("member_packs?published=is.true&select=slug,title,category,description,format,pack_date,featured,is_free,sort_order,created_at,folder_url,zip_url");
      const sorted = sortPacksNewestFirst(packs);
      return json(req, 200, { ok: true, ...statusPayload(user, decision, licenses), packs: sorted.map((p: any) => packView(p, true)) });
    }

    if (action === "unbind") {
      await db("member_licenses?user_id=eq." + user.id, { method: "DELETE" });
      return json(req, 200, { ok: true });
    }

    return json(req, 400, { ok: false, error: "unknown_action" });
  } catch (e) {
    console.error("member-api error", (e as Error).message);
    return json(req, 500, { ok: false, error: "server_error", message: "服务器出错，请稍后再试。" });
  }
});
