// Public catalog: explicit allowlist. Private delivery columns are read only to detect accidental copies.
export const PUBLIC_CATALOG_FIELDS = [
  "id", "slug", "title", "category", "description", "format",
  "pack_date", "featured", "is_free", "sort_order", "updated_at",
];

// SHA-256 of the parent sharing folder, which must never be published.
const PARENT_HASH = "f886e3922675033e10f7323d442604ee08dbb1ead3feb502fa6d4757a13f1fcd";
const PARENT_LENGTH = 33;

function decode(value) {
  let s = String(value);
  for (let i = 0; i < 3; i++) {
    let next = s;
    try { next = decodeURIComponent(s); } catch {
      next = s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }
    next = next.normalize("NFKC")
      .replace(/&#(x[0-9a-f]+|\d+);?/gi, (m, n) => {
        const code = n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : parseInt(n, 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      })
      .replace(/&(?:colon|sol|period|dot);/gi, (m) => ({ "&colon;": ":", "&sol;": "/", "&period;": ".", "&dot;": "." }[m.toLowerCase()] || m))
      .replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
    if (next === s) break;
    s = next;
  }
  return s;
}

export function catalogSecrets(rows) {
  const secrets = new Set();
  for (const row of rows || []) {
    for (const value of [row.folder_url, row.zip_url]) {
      if (typeof value !== "string" || !value.trim()) continue;
      secrets.add(value.trim());
      try {
        const u = new URL(value);
        for (const part of u.pathname.split("/")) if (part.length >= 10) secrets.add(part);
        for (const [key, val] of u.searchParams) {
          if (["id", "resourcekey", "token", "key"].includes(key.toLowerCase()) && val.length >= 6) secrets.add(val);
        }
      } catch { /* malformed stored URL */ }
    }
  }
  return [...secrets];
}

export async function containsParent(text) {
  const candidates = new Set();
  for (const run of text.match(/[A-Za-z0-9_-]{33,}/g) || []) {
    for (let i = 0; i + PARENT_LENGTH <= run.length; i++) candidates.add(run.slice(i, i + PARENT_LENGTH));
  }
  const hashes = await Promise.all([...candidates].map(async (part) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(part));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }));
  return hashes.includes(PARENT_HASH);
}

const LINK = /https?:|ftp:\/\/|javascript:|data:text\/html|\/\/[a-z0-9]|drive\s*[.。]\s*google|docs\s*[.。]\s*google|googleusercontent|drive\.usercontent|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|cn|app|dev|gg|ly|xyz)\b/i;

export async function publicCatalogView(row, secrets = []) {
  const out = {};
  for (const key of PUBLIC_CATALOG_FIELDS) {
    const value = row[key];
    if (key === "featured" || key === "is_free") { out[key] = value === true; continue; }
    if (key === "sort_order") { out[key] = typeof value === "number" && Number.isFinite(value) ? value : 0; continue; }
    if (typeof value !== "string") { out[key] = null; continue; }
    const text = decode(value);
    const lower = text.toLowerCase();
    const unsafe = LINK.test(text) || secrets.some((s) => lower.includes(s.toLowerCase())) || await containsParent(text);
    out[key] = unsafe ? (key === "title" ? "会员资料包" : key === "category" ? "其他" : "") : value;
  }
  return out;
}

export async function isUnsafePublicText(value, secrets = []) {
  const text = decode(value);
  const lower = text.toLowerCase();
  return LINK.test(text) || secrets.some((s) => lower.includes(s.toLowerCase())) || await containsParent(text);
}

// Upgrade badge fields are public-safe. They are returned only as a valid pair, so packs without one are unchanged.
export const PACK_VERSION_FIELDS = ["pack_version", "pack_updated_on"];
export function packVersionView(row) {
  const v = row && row.pack_version, d = row && row.pack_updated_on;
  if (typeof v !== "string" || !/^v[0-9]{1,3}(\.[0-9]{1,3}){0,2}$/.test(v)) return {};
  if (typeof d !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d)) return {};
  return { pack_version: v, pack_updated_on: d };
}
