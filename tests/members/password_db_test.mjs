// Database tests for the password activation migration on PGlite (Postgres in WASM).
import { PGlite } from "/workspace/member-login/pgtest/node_modules/@electric-sql/pglite/dist/index.js";
import fs from "node:fs";

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
const db = new PGlite();
await db.exec("create schema if not exists auth; create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, deleted_at timestamptz); create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema auth to service_role;");
const mig = (f) => fs.readFileSync(new URL("../../supabase/migrations/" + f, import.meta.url), "utf8").replace(/create extension if not exists pgcrypto[^;]*;/i, "");
let err = "";
try {
  for (const f of ["20261223000100_member_area.sql", "20261223000200_member_settings.sql", "20261224000100_email_login.sql", "20261224000200_founding_members.sql", "20261225000100_password_activation.sql", "20261225000100_password_activation.sql"]) await db.exec(mig(f));
} catch (e) { err = e.message; }
ok(!err, "password activation migration applies after the earlier ones and is idempotent", err);

const H1 = "a".repeat(64), H2 = "b".repeat(64), H3 = "c".repeat(64), H4 = "d".repeat(64);
await db.exec("insert into public.member_activation_tokens (email, token_hash, expires_at) values ('  Member@Example.COM ', '" + H1 + "', now() + interval '30 days')");
{
  const r = await db.query("select email from public.member_activation_tokens");
  ok(r.rows[0].email === "member@example.com", "activation email stored normalized");
}
let bad = false;
try { await db.exec("insert into public.member_activation_tokens (email, token_hash, expires_at) values ('x@example.com', 'not-a-hash', now())"); } catch { bad = true; }
ok(bad, "token_hash must be a sha256 hex string (plain tokens cannot be stored by mistake)");

for (const role of ["anon", "authenticated"]) {
  for (const t of ["member_activation_tokens", "member_activation_overview", "member_packs"]) {
    let denied = false, rows = -1;
    try { await db.exec("set role " + role); const r = await db.query("select * from public." + t); rows = r.rows.length; } catch { denied = true; }
    await db.exec("reset role");
    ok(denied || rows === 0, role + " cannot read " + t, "rows=" + rows);
  }
  let w = false;
  try { await db.exec("set role " + role); await db.exec("insert into public.member_activation_tokens (email, token_hash, expires_at) values ('evil@example.com', '" + "e".repeat(64) + "', now())"); } catch { w = true; }
  await db.exec("reset role");
  ok(w, role + " cannot insert activation tokens");
  let f = false;
  try { await db.exec("set role " + role); await db.query("select * from public.member_consume_activation('" + H1 + "')"); } catch { f = true; }
  await db.exec("reset role");
  ok(f, role + " cannot call member_consume_activation");
  let g = false;
  try { await db.exec("set role " + role); await db.query("select * from public.member_password_state('member@example.com')"); } catch { g = true; }
  await db.exec("reset role");
  ok(g, role + " cannot call member_password_state");
}
{
  const pol = await db.query("select count(*)::int as n from pg_policies where tablename = 'member_activation_tokens'");
  ok(pol.rows[0].n === 0, "no RLS policies on member_activation_tokens");
  const rls = await db.query("select relrowsecurity, relforcerowsecurity from pg_class where relname = 'member_activation_tokens'");
  ok(rls.rows[0].relrowsecurity && rls.rows[0].relforcerowsecurity, "RLS enabled and forced on member_activation_tokens");
}

await db.exec("insert into auth.users (email, encrypted_password) values ('member@example.com', 'hashed'), ('nopw@example.com', null)");
await db.exec("insert into public.member_founding (email) values ('member@example.com'), ('nopw@example.com')");
await db.exec("set role service_role");
{
  let r = await db.query("select * from public.member_consume_activation('" + H1 + "')");
  ok(r.rows.length === 1 && r.rows[0].email === "member@example.com", "service_role consumes a valid link once");
  r = await db.query("select * from public.member_consume_activation('" + H1 + "')");
  ok(r.rows.length === 0, "second consume of the same link returns nothing (single use)");
  await db.exec("insert into public.member_activation_tokens (email, token_hash, expires_at) values ('e@example.com', '" + H2 + "', now() - interval '1 minute'), ('r@example.com', '" + H3 + "', now() + interval '30 days'), ('r@example.com', '" + H4 + "', now() + interval '30 days')");
  r = await db.query("select * from public.member_consume_activation('" + H2 + "')");
  ok(r.rows.length === 0, "expired link cannot be consumed");
  await db.exec("update public.member_activation_tokens set revoked_at = now() where token_hash = '" + H3 + "'");
  r = await db.query("select * from public.member_consume_activation('" + H3 + "')");
  ok(r.rows.length === 0, "revoked (reissued) link cannot be consumed");
  r = await db.query("select has_password from public.member_password_state('MEMBER@example.com')");
  ok(r.rows.length === 1 && r.rows[0].has_password === true, "member_password_state: password set");
  r = await db.query("select has_password from public.member_password_state('nopw@example.com')");
  ok(r.rows.length === 1 && r.rows[0].has_password === false, "member_password_state: no password");
  r = await db.query("select email, password_set, open_link from public.member_activation_overview order by email");
  ok(r.rows.length === 2 && r.rows.find((x) => x.email === "member@example.com").password_set === true, "owner overview shows activation state", JSON.stringify(r.rows));
}
await db.exec("reset role");
console.log("\n" + pass + " passed, " + fail + " failed");
Deno.exit(fail ? 1 : 0);
