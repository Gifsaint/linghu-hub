// Database tests for the purchase-email login migration on PGlite (Postgres in WASM).
import * as E from "../../supabase/functions/_shared/email_login_logic.js";
import { PGlite } from "/workspace/member-login/pgtest/node_modules/@electric-sql/pglite/dist/index.js";
import fs from "node:fs";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const now = Date.parse("2026-12-24T00:00:00Z");
const P = { membership: "rsidll", lifetime: "xaeolo" };

console.log("email_login_logic unit tests");
ok(E.saleProductKey({ product_permalink: "xaeolo" }, P) === "lifetime", "permalink xaeolo -> lifetime");
ok(E.saleProductKey({ product_permalink: "https://gifsaint.gumroad.com/l/rsidll" }, P) === "membership", "full permalink url rsidll -> membership");
ok(E.saleProductKey({ product_permalink: "fspvvi" }, P) === null, "free starter pack -> not a membership");
ok(E.saleBelongsToEmail({ email: "A@Example.com" }, "a@example.com"), "email match is case-insensitive");
ok(E.saleBelongsToEmail({ email: "buyer@example.com", giftee_email: "gift@example.com" }, "gift@example.com"), "gift receiver counts");
ok(!E.saleBelongsToEmail({ email: "a@example.com" }, "b@example.com"), "different email does not match");
ok(E.evaluateSale("lifetime", { refunded: false }).active, "lifetime active");
ok(E.evaluateSale("lifetime", { refunded: true }).state === "refunded", "lifetime refunded");
ok(E.evaluateSale("lifetime", { chargedback: true }).state === "chargeback", "chargeback");
ok(E.evaluateSale("lifetime", { disputed: true, dispute_won: false }).state === "disputed", "open dispute");
ok(E.evaluateSale("lifetime", { disputed: true, dispute_won: true }).active, "won dispute stays active");
ok(E.evaluateSale("lifetime", { access_revoked: true }).state === "revoked", "access revoked");
ok(E.evaluateSale("membership", {}, { cancelled_at: null, ended_at: null, failed_at: null }, now).active, "subscription active");
ok(E.evaluateSale("membership", {}, { cancelled_at: "2027-01-10T00:00:00Z" }, now).active, "cancelled, paid period left -> active");
ok(E.evaluateSale("membership", {}, { cancelled_at: "2026-12-10T00:00:00Z" }, now).state === "cancelled", "cancelled and period over -> cancelled");
ok(E.evaluateSale("membership", {}, { failed_at: "2026-12-10T00:00:00Z" }, now).state === "failed", "failed payment -> failed");
ok(E.evaluateSale("membership", { ended: true, dead: true }, null, now).active === false, "no subscriber record, sale ended -> inactive");
ok(E.evaluateSale("membership", { ended: false, dead: false }, null, now).active, "no subscriber record, sale alive -> active");
ok(E.pickBestSale([{ active: false, state: "refunded", productKey: "membership" }, { active: true, state: "active", productKey: "lifetime" }]).productKey === "lifetime", "any active purchase wins");
ok(E.pickBestSale([]).state === "not_found", "no purchases -> not_found");
ok(E.looksLikeEmail("a.b@example.com") && !E.looksLikeEmail("nope") && !E.looksLikeEmail("a b@example.com"), "email format check");
const h = 3600e3;
ok(E.decideEmailAccess({ active: true, state: "active", verified_at: new Date(now - h).toISOString(), reason: "lifetime" }, null, now).active, "stored active -> active");
ok(E.decideEmailAccess({ active: true, state: "active", verified_at: new Date(now - 80 * h).toISOString(), reason: "lifetime" }, null, now).active === false, "not verified for >72h -> closed");
ok(E.decideEmailAccess({ active: true, state: "active", verified_at: new Date(now).toISOString() }, "block", now).state === "blocked", "owner block wins");
ok(E.decideEmailAccess(null, "grant", now).active, "owner grant without purchase");
ok(E.decideEmailAccess({ active: false, state: "refunded", verified_at: new Date(now).toISOString() }, null, now).state === "refunded", "stored refunded -> refunded");

console.log("\ndatabase tests (PGlite)");
const db = new PGlite();
await db.exec("create schema if not exists auth; create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text); create role anon; create role authenticated; create role service_role bypassrls;");
const mig = (f) => fs.readFileSync(new URL("../../supabase/migrations/" + f, import.meta.url), "utf8").replace(/create extension if not exists pgcrypto[^;]*;/i, "");
let err = "";
try {
  await db.exec(mig("20261223000100_member_area.sql"));
  await db.exec(mig("20261223000200_member_settings.sql"));
  await db.exec(mig("20261224000100_email_login.sql"));
  await db.exec(mig("20261224000100_email_login.sql"));
  await db.exec(mig("20261224000200_founding_members.sql"));
  await db.exec(mig("20261224000200_founding_members.sql"));
} catch (e) { err = e.message; }
ok(!err, "all four migrations apply; email login and founding migrations are idempotent", err);
await db.exec("insert into public.member_email_status (email, active, state) values ('x@example.com', true, 'active')");
for (const role of ["anon", "authenticated"]) {
  for (const t of ["member_email_status", "member_email_overview", "member_packs"]) {
    let denied = false, rows = -1;
    try { await db.exec("set role " + role); const r = await db.query("select * from public." + t); rows = r.rows.length; } catch { denied = true; }
    await db.exec("reset role");
    ok(denied || rows === 0, role + " cannot read " + t, "rows=" + rows);
  }
  let w = false;
  try { await db.exec("set role " + role); await db.exec("insert into public.member_email_status (email) values ('evil@example.com')"); } catch { w = true; }
  await db.exec("reset role");
  ok(w, role + " cannot write member_email_status");
}
{
  await db.exec("set role service_role");
  const r = await db.query("select * from public.member_email_status");
  await db.exec("reset role");
  ok(r.rows.length === 1, "service_role (Edge Function) can read member_email_status");
}

// founding members table
await db.exec("insert into public.member_founding (email) values ('  Founder@Test.Example ')")
{
  const r = await db.query("select email, active, plan from public.member_founding");
  ok(r.rows.length === 1 && r.rows[0].email === "founder@test.example" && r.rows[0].active === true && r.rows[0].plan === "lifetime", "founding email stored normalized, active lifetime by default", JSON.stringify(r.rows));
}
for (const role of ["anon", "authenticated"]) {
  let denied = false, rows = -1;
  try { await db.exec("set role " + role); const r = await db.query("select * from public.member_founding"); rows = r.rows.length; } catch { denied = true; }
  await db.exec("reset role");
  ok(denied || rows === 0, role + " cannot read member_founding", "rows=" + rows);
  let w = false;
  try { await db.exec("set role " + role); await db.exec("insert into public.member_founding (email) values ('evil@example.com')"); } catch { w = true; }
  await db.exec("reset role");
  ok(w, role + " cannot insert into member_founding");
  let u = false;
  try { await db.exec("set role " + role); await db.exec("update public.member_founding set active = false"); } catch { u = true; }
  await db.exec("reset role");
  ok(u, role + " cannot update member_founding");
  let d = false, rows2 = -1;
  try { await db.exec("set role " + role); const r = await db.query("select * from public.member_mail_log"); rows2 = r.rows.length; } catch { d = true; }
  await db.exec("reset role");
  ok(d || rows2 === 0, role + " cannot read member_mail_log");
  const pol = await db.query("select count(*)::int as n from pg_policies where tablename in ('member_founding','member_mail_log')");
  ok(pol.rows[0].n === 0, "no RLS policies on member_founding / member_mail_log");
}
{
  await db.exec("set role service_role");
  const r = await db.query("select * from public.member_founding");
  await db.exec("insert into public.member_mail_log (sender) values ('apps_script')");
  await db.exec("reset role");
  ok(r.rows.length === 1, "service_role (Edge Function) can read member_founding and write member_mail_log");
}
{
  const migText = fs.readFileSync(new URL("../../supabase/migrations/20261224000200_founding_members.sql", import.meta.url), "utf8");
  ok(!/@/.test(migText), "founding migration contains no email addresses (seed lives only in the database)");
}
console.log("\n" + pass + " passed, " + fail + " failed");
