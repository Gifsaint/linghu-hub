// Unit tests for membership_logic.js + database tests (migration, RLS, seed import) on PGlite (Postgres compiled to WASM).
import * as L from "../../supabase/functions/_shared/membership_logic.js";
import { PGlite } from "/workspace/member-login/pgtest/node_modules/@electric-sql/pglite/dist/index.js";
import fs from "node:fs";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const now = Date.parse("2026-12-23T00:00:00Z");
const P = (purchase) => ({ success: true, purchase });

console.log("membership_logic unit tests");
ok(L.evaluateLicense("lifetime", 200, P({ refunded: false }), now).active, "lifetime active");
ok(L.evaluateLicense("lifetime", 200, P({ refunded: true }), now).state === "refunded", "lifetime refunded -> refunded");
ok(L.evaluateLicense("lifetime", 200, P({ chargebacked: true }), now).state === "chargeback", "chargeback -> inactive");
ok(L.evaluateLicense("lifetime", 200, P({ disputed: true, dispute_won: false }), now).state === "disputed", "open dispute -> inactive");
ok(L.evaluateLicense("lifetime", 200, P({ disputed: true, dispute_won: true }), now).active, "won dispute -> active");
ok(L.evaluateLicense("membership", 200, P({ subscription_cancelled_at: null, subscription_failed_at: null }), now).active, "subscription active");
ok(L.evaluateLicense("membership", 200, P({ subscription_cancelled_at: "2027-01-10T00:00:00Z" }), now).active, "cancelled but period not over -> active");
ok(L.evaluateLicense("membership", 200, P({ subscription_cancelled_at: "2026-12-10T00:00:00Z" }), now).state === "cancelled", "cancelled and ended -> cancelled");
ok(L.evaluateLicense("membership", 200, P({ subscription_failed_at: "2026-12-10T00:00:00Z" }), now).state === "failed", "failed renewal -> failed");
ok(L.evaluateLicense("membership", 200, P({ subscription_ended_at: "2026-12-10T00:00:00Z" }), now).state === "ended", "fixed-length ended -> ended");
ok(L.evaluateLicense("membership", 404, { success: false, message: "That license does not exist for the provided product." }, now).state === "not_found", "unknown key -> not_found");
ok(L.evaluateLicense("membership", 404, { success: false, message: "This license key has been disabled." }, now).state === "disabled", "disabled -> disabled");
ok(L.evaluateLicense("membership", 404, { success: false, message: "Access to the purchase associated with this license has expired." }, now).state === "revoked", "revoked access -> revoked");
ok(L.pickBest([{ state: "not_found" }, { state: "active", active: true }]).active, "pickBest prefers active product");
ok(L.pickBest([{ state: "error" }, { state: "not_found" }]).state === "error", "pickBest reports Gumroad error");
ok(L.normalizeLicenseKey("  abcd-1234 ") === "ABCD-1234" && L.looksLikeLicenseKey("ABCD1234-EF567890-1234ABCD-5678EFGH"), "key normalization");
ok(!L.looksLikeLicenseKey("buyer@example.com"), "email is not a license key");
ok(L.maskEmail("someone@example.com") === "so***@example.com", "email masked");

const t = (h) => new Date(now - h * 3600e3).toISOString();
ok(L.decideAccess([], null, now).state === "unbound", "no license -> unbound");
ok(L.decideAccess([{ product_key: "lifetime", state: "active", verified_at: t(1) }], null, now).plan === "lifetime", "active lifetime -> lifetime");
ok(L.decideAccess([{ product_key: "membership", recurrence: "yearly", state: "active", verified_at: t(1) }], null, now).plan === "yearly", "yearly plan label");
ok(!L.decideAccess([{ product_key: "membership", state: "cancelled", verified_at: t(1) }], null, now).active, "cancelled -> inactive");
ok(!L.decideAccess([{ product_key: "lifetime", state: "active", verified_at: t(1) }], "block", now).active, "block override wins");
ok(L.decideAccess([], "grant", now).active, "grant override gives access");
ok(!L.decideAccess([{ product_key: "lifetime", state: "active", verified_at: t(100) }], null, now).active, "not verified for >72h -> closed");
ok(L.decideAccess([{ product_key: "membership", state: "active", verified_at: t(1), access_until: "2026-12-01T00:00:00Z" }], null, now).active === false, "paid period passed -> closed");
const pv = L.packView({ slug: "a", title: "T", category: "C", pack_date: "2026-12-01", folder_url: "https://x/f", zip_url: "https://x/z" }, false);
ok(!("folder" in pv) && !("zip" in pv), "packView without links hides URLs");
ok(L.sortPacksNewestFirst([{ pack_date: "2026-01-01" }, { pack_date: "2026-12-01" }])[0].pack_date === "2026-12-01", "newest first");

console.log("\ndatabase tests (PGlite)");
const db = new PGlite();
await db.exec(`create schema auth; create table auth.users(id uuid primary key default gen_random_uuid(), email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create schema extensions;`);
// pgcrypto lives in extensions schema on Supabase; PGlite may not ship it, gen_random_uuid is built-in since PG13
let mig = fs.readFileSync(new URL("../../supabase/migrations/20261223000100_member_area.sql", import.meta.url), "utf8");
try { await db.exec(mig); ok(true, "migration applies"); }
catch (e) {
  if (/pgcrypto/.test(String(e.message))) { await db.exec(mig.replace(/create extension if not exists pgcrypto with schema extensions;/, "")); ok(true, "migration applies (pgcrypto skipped: not bundled in PGlite)"); }
  else ok(false, "migration applies", e.message);
}
// second migration: protected settings (Gumroad product_ids)
try {
  await db.exec(fs.readFileSync(new URL("../../supabase/migrations/20261223000200_member_settings.sql", import.meta.url), "utf8"));
  await db.exec(fs.readFileSync(new URL("../../supabase/migrations/20261223000200_member_settings.sql", import.meta.url), "utf8"));
  const st = (await db.query("select key, value from public.member_settings order by key")).rows;
  ok(st.length === 2 && st.every((r) => r.value === ""), "settings migration applies (idempotent) with both product_ids empty", JSON.stringify(st));
} catch (e) { ok(false, "settings migration applies", e.message); }

const seedPath = "/workspace/member-login/private/member-packs-seed.sql";
if (fs.existsSync(seedPath)) {
  await db.exec(fs.readFileSync(seedPath, "utf8"));
  const n = (await db.query("select count(*)::int n from public.member_packs")).rows[0].n;
  ok(n === 43, "seed import loads 43 packs", String(n));
  await db.exec(fs.readFileSync(seedPath, "utf8"));
  const n2 = (await db.query("select count(*)::int n from public.member_packs")).rows[0].n;
  ok(n2 === 43, "re-running seed is idempotent", String(n2));
  const top = (await db.query("select pack_date from public.member_packs order by pack_date desc, sort_order desc limit 1")).rows[0];
  ok(!!top.pack_date, "packs sortable newest first (latest " + String(top.pack_date).slice(0, 10) + ")");
}
const uid = (await db.query("insert into auth.users(email) values ('m@example.com') returning id")).rows[0].id;
await db.query("insert into public.member_licenses(user_id, license_key, product_key) values ($1, 'AAAA1111-BBBB2222-CCCC3333-DDDD4444', 'lifetime')", [uid]);

async function as(role, sql) {
  await db.exec("set role " + role);
  try { const r = await db.query(sql); return { rows: r.rows }; } catch (e) { return { error: e.message }; } finally { await db.exec("reset role"); }
}
for (const role of ["anon", "authenticated"]) {
  for (const tbl of ["member_packs", "member_licenses", "member_overrides", "member_attempts", "member_overview", "member_settings"]) {
    const r = await as(role, "select * from public." + tbl);
    ok(!!r.error || r.rows.length === 0, role + " cannot read " + tbl, JSON.stringify(r).slice(0, 120));
  }
  const w = await as(role, "insert into public.member_overrides(user_id, access) values ('" + uid + "', 'grant')");
  ok(!!w.error, role + " cannot write member_overrides");
}
const sr = await as("service_role", "select count(*)::int n from public.member_packs");
ok(!sr.error && sr.rows[0].n >= 0, "service_role can read member_packs", JSON.stringify(sr));

// RLS still blocks even if table grants are added later by mistake
await db.exec("grant select on public.member_packs to anon");
const g = await as("anon", "select * from public.member_packs");
ok(!g.error && g.rows.length === 0, "anon still sees 0 rows even if SELECT is granted (RLS, no policy)", JSON.stringify(g).slice(0, 100));


// settings: browser roles cannot write even if grants are added later; service_role can read
await db.exec("grant select, update on public.member_settings to anon, authenticated");
for (const role of ["anon", "authenticated"]) {
  const w = await as(role, "update public.member_settings set value = 'x'");
  const rd = await as(role, "select * from public.member_settings");
  ok((!!w.error || w.rows?.length === 0) && !rd.error && rd.rows.length === 0, role + " cannot read or change member_settings even with grants (RLS, no policy)", JSON.stringify([w, rd]).slice(0, 160));
}
await db.exec("revoke select, update on public.member_settings from anon, authenticated");
const srs = await as("service_role", "select count(*)::int n from public.member_settings");
ok(!srs.error && srs.rows[0].n === 2, "service_role can read member_settings", JSON.stringify(srs));
const untouched = (await db.query("select count(*)::int n from public.member_settings where value = ''")).rows[0].n;
ok(untouched === 2, "settings unchanged after browser write attempts");

console.log("\n" + pass + " passed, " + fail + " failed (incl. settings)");
process.exit(fail ? 1 : 0);
