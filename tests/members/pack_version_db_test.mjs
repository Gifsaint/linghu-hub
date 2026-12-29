// Database tests for the pack version migration on PGlite.
import { PGlite } from "/workspace/member-login/pgtest/node_modules/@electric-sql/pglite/dist/index.js";
import fs from "node:fs";
import assert from "node:assert/strict";

let passed = 0;
const ok = (n) => { passed++; console.log("  ✓ " + n); };
const db = new PGlite();
await db.exec("create schema if not exists auth; create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text); create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated;");
const mig = (f) => fs.readFileSync(new URL("../../supabase/migrations/" + f, import.meta.url), "utf8").replace(/create extension if not exists pgcrypto[^;]*;/i, "");
await db.exec(mig("20261223000100_member_area.sql"));
const acl = async () => (await db.query("select relacl::text a, relrowsecurity r, relforcerowsecurity f from pg_class where relname = 'member_packs'")).rows[0];
const before = await acl();
await db.exec("insert into public.member_packs (slug, title, folder_url) values ('p1', 'T', 'https://example.com/p1')");
await db.exec(mig("20261229000200_pack_version.sql"));
await db.exec(mig("20261229000200_pack_version.sql"));
ok("migration applies and is idempotent");
assert.deepEqual(await acl(), before); assert(before.r && before.f);
ok("RLS and grants unchanged");
const row = (await db.query("select pack_version, pack_updated_on from public.member_packs")).rows[0];
assert.deepEqual(row, { pack_version: null, pack_updated_on: null });
ok("existing rows default to null");
await db.exec("set role service_role");
await db.exec("update public.member_packs set pack_version = 'v2.0', pack_updated_on = '2026-12-29'");
await db.exec("update public.member_packs set pack_version = null, pack_updated_on = null");
ok("service_role can set and clear the pair");
for (const s of ["pack_version = 'v2.0'", "pack_updated_on = '2026-12-29'", "pack_version = 'https://x.y', pack_updated_on = '2026-12-29'", "pack_version = 'v2', pack_updated_on = 'infinity'"])
  await assert.rejects(db.exec("update public.member_packs set " + s));
ok("partial or invalid values are rejected");
await db.exec("reset role");
for (const role of ["anon", "authenticated"]) {
  await db.exec("set role " + role);
  await assert.rejects(db.query("select pack_version from public.member_packs"));
  await db.exec("reset role");
  ok(role + " still cannot read member_packs");
}
console.log(passed + " passed");
