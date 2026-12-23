// 令狐复利社 member area: pure membership logic (no I/O), shared by the Edge Function and local tests.

export const KEY_RE = /^[A-Z0-9]{4,}(-[A-Z0-9]{4,}){1,7}$/;

export function normalizeLicenseKey(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function looksLikeLicenseKey(key) {
  return key.length >= 9 && key.length <= 80 && KEY_RE.test(key);
}

export function normalizeEmail(raw) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function maskEmail(email) {
  const e = normalizeEmail(email);
  const at = e.indexOf("@");
  if (at < 1) return "";
  const name = e.slice(0, at), dom = e.slice(at);
  const head = name.slice(0, Math.min(2, name.length));
  return head + "***" + dom;
}

function ts(v) {
  if (v === null || v === undefined || v === "") return null;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : t;
}

/**
 * Decide access from a Gumroad /v2/licenses/verify response.
 * productKey: 'membership' (rsidll, monthly/annual subscription) or 'lifetime' (xaeolo).
 * Returns { active, state, reason, accessUntil, purchaseEmail, saleId, recurrence, purchasedAt, productId }
 */
export function evaluateLicense(productKey, httpStatus, body, now = Date.now()) {
  const base = { active: false, state: "not_found", reason: "", accessUntil: null, purchaseEmail: null, saleId: null, recurrence: null, purchasedAt: null, productId: null };
  if (!body || typeof body !== "object") return { ...base, state: "error", reason: "bad_response" };
  if (httpStatus === 404 || body.success === false) {
    const msg = String(body.message || "");
    if (/disabled/i.test(msg)) return { ...base, state: "disabled", reason: "license_disabled" };
    if (/expired|revoked/i.test(msg)) return { ...base, state: "revoked", reason: "access_revoked" };
    return { ...base, state: "not_found", reason: "license_not_found" };
  }
  if (httpStatus !== 200 || body.success !== true) return { ...base, state: "error", reason: "gumroad_http_" + httpStatus };
  const p = body.purchase || {};
  const out = {
    ...base,
    purchaseEmail: p.email ? normalizeEmail(p.email) : null,
    saleId: p.sale_id || p.id || null,
    recurrence: p.recurrence || null,
    purchasedAt: p.sale_timestamp || p.created_at || null,
    productId: p.product_id || null,
  };
  if (p.refunded === true) return { ...out, state: "refunded", reason: "refunded" };
  if (p.chargebacked === true) return { ...out, state: "chargeback", reason: "chargebacked" };
  if (p.disputed === true && p.dispute_won !== true) return { ...out, state: "disputed", reason: "disputed" };

  if (productKey === "lifetime") return { ...out, active: true, state: "active", reason: "lifetime" };

  // subscription: Gumroad sets these timestamps to the membership END date (not the day cancellation was requested),
  // and resets them to null when the membership renews or restarts.
  const ends = [
    ["cancelled", ts(p.subscription_cancelled_at)],
    ["ended", ts(p.subscription_ended_at)],
    ["failed", ts(p.subscription_failed_at)],
  ].filter(([, t]) => t !== null);
  if (ends.length) {
    const latest = Math.max(...ends.map(([, t]) => t));
    const [state] = ends.find(([, t]) => t === latest);
    if (latest <= now) return { ...out, state, reason: "subscription_" + state, accessUntil: new Date(latest).toISOString() };
    return { ...out, active: true, state: "active", reason: "subscription_" + state + "_until_period_end", accessUntil: new Date(latest).toISOString() };
  }
  return { ...out, active: true, state: "active", reason: "subscription_active" };
}

/** Pick the best result when a key is checked against both products. */
export function pickBest(results) {
  const found = results.filter((r) => r && r.state !== "not_found" && r.state !== "error");
  const active = found.find((r) => r.active);
  if (active) return active;
  if (found.length) return found[0];
  if (results.some((r) => r && r.state === "error")) return { active: false, state: "error", reason: "gumroad_unavailable" };
  return results[0] || { active: false, state: "not_found", reason: "license_not_found" };
}

/**
 * Combine a user's bound licenses + owner override into one access decision.
 * licenses: rows {product_key,state,verified_at,...}; override: 'grant' | 'block' | null
 */
export function decideAccess(licenses, override, now = Date.now(), recheckMs = 6 * 3600e3, graceMs = 72 * 3600e3) {
  if (override === "block") return { active: false, state: "blocked", plan: null, needsRecheck: [] };
  let list = licenses || [];
  const needsRecheck = list.filter((l) => !l.verified_at || now - Date.parse(l.verified_at) > recheckMs);
  const activeRows = list.filter((l) => {
    if (l.state !== "active") return false;
    // if Gumroad has been unreachable for longer than the grace window, fail closed
    if (l.verified_at && now - Date.parse(l.verified_at) > graceMs) return false;
    if (l.access_until && Date.parse(l.access_until) <= now && l.reason !== "lifetime") return false;
    return true;
  });
  if (activeRows.length) {
    const life = activeRows.find((l) => l.product_key === "lifetime");
    const row = life || activeRows[0];
    return { active: true, state: "active", plan: row.product_key === "lifetime" ? "lifetime" : (row.recurrence === "yearly" ? "yearly" : "monthly"), row, needsRecheck };
  }
  if (override === "grant") return { active: true, state: "active", plan: "granted", needsRecheck };
  if (!list.length) return { active: false, state: "unbound", plan: null, needsRecheck };
  list = [...list].sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")));
  const stale = list.find((l) => l.state === "active");
  if (stale) return { active: false, state: "unverified", plan: null, needsRecheck };
  return { active: false, state: list[0].state, plan: null, needsRecheck };
}

/** Public (browser-safe) view of a pack: never includes links unless withLinks. */
export function packView(p, withLinks) {
  const v = {
    id: p.slug, title: p.title, category: p.category, description: p.description || "", format: p.format || "",
    date: typeof p.pack_date === "string" ? p.pack_date.slice(0, 10) : p.pack_date, featured: !!p.featured, free: !!p.is_free,
  };
  if (withLinks) { if (p.folder_url) v.folder = p.folder_url; if (p.zip_url) v.zip = p.zip_url; }
  return v;
}

export function sortPacksNewestFirst(packs) {
  return [...packs].sort((a, b) => {
    const d = String(b.pack_date).localeCompare(String(a.pack_date));
    if (d) return d;
    const s = (b.sort_order || 0) - (a.sort_order || 0);
    if (s) return s;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
}
