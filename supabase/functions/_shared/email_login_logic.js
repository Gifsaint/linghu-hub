// 令狐复利社 member area: purchase-email login logic (no I/O), shared by the Edge Function and local tests.

export function normalizeEmail(raw) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function looksLikeEmail(e) {
  return typeof e === "string" && e.length <= 254 && EMAIL_RE.test(e);
}

function ts(v) {
  if (v === null || v === undefined || v === "") return null;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : t;
}

/** Which membership product a Gumroad sale belongs to, or null. products = { membership: 'rsidll', lifetime: 'xaeolo' } (permalinks or product ids). */
export function saleProductKey(sale, products) {
  const ids = [sale?.product_permalink, sale?.permalink, sale?.product_id].filter(Boolean).map(String);
  for (const k of ["lifetime", "membership"]) {
    const want = String(products?.[k] || "").trim();
    if (want && ids.some((id) => id === want || id.endsWith("/l/" + want))) return k;
  }
  return null;
}

/** Does this sale belong to the email (buyer, purchase email, or gift receiver)? Comparison is case-insensitive. */
export function saleBelongsToEmail(sale, email) {
  const e = normalizeEmail(email);
  if (!e) return false;
  return [sale?.email, sale?.purchase_email, sale?.giftee_email].some((x) => normalizeEmail(x) === e);
}

/**
 * Status of one Gumroad sale (Sales API v2 JSON).
 * subscriber: the matching subscription from GET /v2/products/:id/subscribers (has cancelled_at / ended_at / failed_at), or null.
 * Returns { active, state, reason, accessUntil, recurrence }
 */
export function evaluateSale(productKey, sale, subscriber = null, now = Date.now()) {
  const recurrence = subscriber?.recurrence || sale?.subscription_duration || sale?.recurrence || null;
  const out = (active, state, reason, accessUntil = null) => ({ active, state, reason, accessUntil, recurrence });
  if (!sale || typeof sale !== "object") return out(false, "not_found", "no_sale");
  if (sale.refunded === true) return out(false, "refunded", "refunded");
  if (sale.chargedback === true || sale.chargebacked === true) return out(false, "chargeback", "chargebacked");
  if (sale.disputed === true && sale.dispute_won !== true) return out(false, "disputed", "disputed");
  if (sale.access_revoked === true) return out(false, "revoked", "access_revoked");

  if (productKey === "lifetime") return out(true, "active", "lifetime");

  // Subscription (rsidll). Prefer the subscriber record: cancelled_at / ended_at / failed_at are the membership END
  // timestamps (a cancelled member stays alive until cancelled_at), same meaning as in license verification.
  if (subscriber) {
    const ends = [
      ["cancelled", ts(subscriber.cancelled_at)],
      ["ended", ts(subscriber.ended_at)],
      ["failed", ts(subscriber.failed_at)],
    ].filter(([, t]) => t !== null);
    if (!ends.length) return out(true, "active", "subscription_active");
    const latest = Math.max(...ends.map(([, t]) => t));
    const [state] = ends.find(([, t]) => t === latest);
    const iso = new Date(latest).toISOString();
    if (latest <= now) return out(false, state, "subscription_" + state, iso);
    return out(true, "active", "subscription_" + state + "_until_period_end", iso);
  }
  // Fallback: fields on the sale itself.
  const endDate = ts(sale.subscription_end_date);
  if (sale.ended === true || sale.dead === true) {
    if (endDate !== null && endDate > now) return out(true, "active", "subscription_until_period_end", new Date(endDate).toISOString());
    return out(false, sale.ended === true ? "ended" : "cancelled", "subscription_not_alive", endDate !== null ? new Date(endDate).toISOString() : null);
  }
  if (endDate !== null && endDate <= now) return out(false, "ended", "subscription_ended", new Date(endDate).toISOString());
  return out(true, "active", "subscription_active");
}

/** Pick the best membership among several evaluated sales: any active one wins (lifetime first). */
export function pickBestSale(results) {
  const list = (results || []).filter(Boolean);
  const active = list.filter((r) => r.active);
  if (active.length) return active.find((r) => r.productKey === "lifetime") || active[0];
  if (!list.length) return { active: false, state: "not_found", reason: "no_purchase", productKey: null };
  return [...list].sort((a, b) => String(b.purchasedAt || "").localeCompare(String(a.purchasedAt || "")))[0];
}

/**
 * Access decision for an email-login member from the stored status row + owner override.
 * row: {active,state,verified_at,access_until,reason} | null
 */
export function decideEmailAccess(row, override, now = Date.now(), recheckMs = 6 * 3600e3, graceMs = 72 * 3600e3) {
  if (override === "block") return { active: false, state: "blocked", needsRecheck: false };
  const verified = row?.verified_at ? Date.parse(row.verified_at) : null;
  const needsRecheck = !row || !verified || now - verified > recheckMs;
  if (row && row.active) {
    if (verified && now - verified > graceMs) return { active: override === "grant", state: override === "grant" ? "active" : "unverified", needsRecheck: true };
    if (row.access_until && Date.parse(row.access_until) <= now && row.reason !== "lifetime") {
      return override === "grant" ? { active: true, state: "active", needsRecheck } : { active: false, state: "ended", needsRecheck };
    }
    return { active: true, state: "active", needsRecheck };
  }
  if (override === "grant") return { active: true, state: "active", needsRecheck };
  if (!row) return { active: false, state: "unbound", needsRecheck: true };
  return { active: false, state: row.state || "not_found", needsRecheck };
}
