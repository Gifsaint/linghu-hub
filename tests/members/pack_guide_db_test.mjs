// Database tests for the pack guides migration on PGlite.
import { PGlite } from "/workspace/member-login/pgtest/node_modules/@electric-sql/pglite/dist/index.js";
import fs from "node:fs";
import assert from "node:assert/strict";

let passed = 0;
const ok = (n) => { passed++; console.log("  ✓ " + n); };
const db = new PGlite();
await db.exec("create schema if not exists auth; create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text); create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated;");
const mig = (f) => fs.readFileSync(new URL("../../supabase/migrations/" + f, import.meta.url), "utf8").replace(/create extension if not exists pgcrypto[^;]*;/i, "");
await db.exec(mig("20261223000100_member_area.sql"));
await db.exec(mig("20261229000100_pack_guides.sql"));
await db.exec(mig("20261229000100_pack_guides.sql"));
ok("migration applies and is idempotent");
await db.exec("insert into public.member_packs (slug, title, folder_url) values ('p1', 'T', 'https://example.com/p1')");
await db.exec("set role service_role");
await db.exec("insert into public.member_pack_guides (slug, tool_tags, usage_steps, core_prompt) values ('p1', '{Codex}', '{a,b,c}', 'MOCK')");
assert.equal((await db.query("select core_prompt from public.member_pack_guides")).rows[0].core_prompt, "MOCK");
ok("service_role (member-api) can read and write");
await assert.rejects(db.exec("update public.member_pack_guides set usage_steps = '{a}'"));
await assert.rejects(db.exec("insert into public.member_pack_guides (slug) values ('missing')"));
ok("constraints reject partial steps and unknown packs");
await db.exec("reset role");
const rls = (await db.query("select relrowsecurity, relforcerowsecurity from pg_class where relname = 'member_pack_guides'")).rows[0];
assert(rls.relrowsecurity && rls.relforcerowsecurity);
ok("RLS enabled and forced");
for (const role of ["anon", "authenticated"]) {
  await db.exec("set role " + role);
  await assert.rejects(db.query("select core_prompt from public.member_pack_guides"));
  await assert.rejects(db.exec("update public.member_pack_guides set core_prompt = 'x'"));
  await db.exec("reset role");
  ok(role + " cannot read or write guides");
}
await db.exec("grant select on public.member_pack_guides to anon; set role anon");
assert.equal((await db.query("select * from public.member_pack_guides")).rows.length, 0);
ok("RLS hides rows even if a grant is added by mistake");
console.log(passed + " passed");
