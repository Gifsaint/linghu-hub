-- 令狐复利社 member area: password login + personal single-use activation links (no email is sent by the backend).
-- Apply after 20261224000200_founding_members.sql. Additive only: no existing table, row or policy is changed.
-- Browsers (anon / authenticated) get no grants and no policies, same as the other member tables.

-- One row per activation link issued by the owner (scripts/members/member_admin.mjs).
-- Only the SHA-256 hash of the token is stored; the link itself is never stored.
-- A link works once (used_at), expires (expires_at, about 30 days), and older unused links of the same
-- email are revoked (revoked_at) when a new one is issued.
create table if not exists public.member_activation_tokens (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,                  -- normalized (trimmed, lower case) purchase email
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  purpose     text not null default 'activate' check (purpose in ('activate','reset')),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_by  text not null default 'owner',
  created_at  timestamptz not null default now()
);
create index if not exists member_activation_tokens_email_idx on public.member_activation_tokens (email, created_at desc);

alter table public.member_activation_tokens enable row level security;
alter table public.member_activation_tokens force row level security;
revoke all on public.member_activation_tokens from anon, authenticated;
grant select, insert, update, delete on public.member_activation_tokens to service_role;

create or replace function public.member_activation_tokens_normalize() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.email := lower(btrim(new.email));
  return new;
end;
$$;
revoke all on function public.member_activation_tokens_normalize() from public, anon, authenticated;

drop trigger if exists member_activation_tokens_normalize on public.member_activation_tokens;
create trigger member_activation_tokens_normalize before insert or update on public.member_activation_tokens
for each row execute function public.member_activation_tokens_normalize();

-- Atomically mark a valid link as used and return its email. Two simultaneous uses of the same link:
-- only one gets a row back. Invalid, used, revoked and expired links return no row.
create or replace function public.member_consume_activation(p_hash text)
returns table (email text, purpose text)
language sql
security invoker
set search_path = ''
as $$
  update public.member_activation_tokens t
     set used_at = now()
   where t.token_hash = p_hash
     and t.used_at is null
     and t.revoked_at is null
     and t.expires_at > now()
  returning t.email, t.purpose;
$$;
revoke all on function public.member_consume_activation(text) from public, anon, authenticated;
grant execute on function public.member_consume_activation(text) to service_role;

-- Whether a member has set a password (used only to label links as first activation or password reset).
-- Never exposed to browsers. SECURITY DEFINER because service_role cannot read auth.users directly;
-- it returns only the user id and a yes/no, never the password hash.
create or replace function public.member_password_state(p_email text)
returns table (user_id uuid, has_password boolean)
language sql
security definer
set search_path = ''
as $$
  select u.id, (u.encrypted_password is not null and u.encrypted_password <> '')
    from auth.users u
   where lower(u.email) = lower(btrim(p_email)) and u.deleted_at is null
   limit 1;
$$;
revoke all on function public.member_password_state(text) from public, anon, authenticated;
grant execute on function public.member_password_state(text) to service_role;

-- Owner view: which members have activated (set a password) and whether a link is still open.
-- Runs with the owner's rights (security_invoker = false) because it reads auth.users; no browser role can select it.
create or replace view public.member_activation_overview
with (security_invoker = false) as
select f.email, f.active as founding_active, f.plan,
       exists (select 1 from auth.users u where lower(u.email) = f.email and u.deleted_at is null
                 and u.encrypted_password is not null and u.encrypted_password <> '') as password_set,
       (select max(t.created_at) from public.member_activation_tokens t where t.email = f.email) as last_link_issued_at,
       exists (select 1 from public.member_activation_tokens t where t.email = f.email and t.used_at is null
                 and t.revoked_at is null and t.expires_at > now()) as open_link
from public.member_founding f
order by f.created_at;
revoke all on public.member_activation_overview from anon, authenticated;
grant select on public.member_activation_overview to service_role;
