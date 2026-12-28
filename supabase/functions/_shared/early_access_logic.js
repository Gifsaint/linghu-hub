// Early-access views. Public teasers are built from an explicit allowlist.
export const EARLY_TEASER_FIELDS = [
  "id", "slug", "title", "subtitle", "thumbnail_url", "scheduled_public_at", "status", "delivery_pack_title",
];
export const EARLY_MEMBER_FIELDS = [
  ...EARLY_TEASER_FIELDS, "sort_order", "unlisted_youtube_url", "delivery_pack_url", "pinned_comment", "created_at", "updated_at",
];

export function youtubeId(raw) {
  if (typeof raw !== "string") return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  let id = null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "www.youtu.be") {
    if (parts.length === 1) id = parts[0];
  } else if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else if (parts.length === 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) id = parts[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

function decoded(s) {
  let out = String(s);
  for (let i = 0; i < 2; i++) {
    try { const d = decodeURIComponent(out); if (d === out) break; out = d; } catch { break; }
  }
  return out;
}

/** Guard against an owner accidentally putting a private link into a public teaser field. */
export function earlyTeaserView(row) {
  const secrets = [];
  const vid = youtubeId(row.unlisted_youtube_url);
  if (vid) secrets.push(vid);
  if (row.unlisted_youtube_url) secrets.push(String(row.unlisted_youtube_url));
  if (row.delivery_pack_url) {
    secrets.push(String(row.delivery_pack_url));
    try {
      const u = new URL(row.delivery_pack_url);
      const m = u.pathname.match(/\/(?:folders|d)\/([A-Za-z0-9_-]{10,})/);
      if (m) secrets.push(m[1]);
      const id = u.searchParams.get("id");
      if (id && id.length >= 10) secrets.push(id);
    } catch { /* ignore malformed private URL */ }
  }
  if (row.pinned_comment && String(row.pinned_comment).trim().length >= 8) secrets.push(String(row.pinned_comment).trim());

  const out = {};
  for (const k of EARLY_TEASER_FIELDS) out[k] = row[k] ?? null;
  for (const k of ["slug", "title", "subtitle", "thumbnail_url", "delivery_pack_title"]) {
    if (typeof out[k] !== "string") continue;
    const text = decoded(out[k]);
    if (secrets.some((s) => text.includes(s))) out[k] = k === "title" ? "会员抢先看新片" : null;
  }
  if (out.thumbnail_url) {
    try {
      const u = new URL(out.thumbnail_url);
      if (u.protocol !== "https:" || u.username || u.password) out.thumbnail_url = null;
    } catch { out.thumbnail_url = null; }
  }
  return out;
}

export function earlyMemberView(row) {
  const out = {};
  for (const k of EARLY_MEMBER_FIELDS) out[k] = row[k] ?? null;
  out.unlisted_youtube_id = youtubeId(row.unlisted_youtube_url);
  return out;
}
