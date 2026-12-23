-- 令狐复利社 member area: schema + row level security
-- Apply once in the Supabase SQL editor (or `supabase db push`).
-- All member data lives here, never in the public GitHub repo.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------

-- One row per Gumroad purchase (license) that has been bound to a site account.
create table if not exists public.member_licenses (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  license_key      text not null unique,          -- needed to re-verify with Gumroad; never returned to the browser
  product_key      text not null check (product_key in ('membership','lifetime')),
  gumroad_product_id text,
  sale_id          text,
  purchase_email   text,
  recurrence       text,                          -- monthly / yearly / null (lifetime)
  state            text not null default 'active'
                   check (state in ('active','cancelled','refunded','disputed','chargeback','revoked','disabled','ended','failed','not_found')),
  reason           text,
  access_until     timestamptz,                   -- informational: membership end date reported by Gumroad
  purchased_at     timestamptz,
  verified_at      timestamptz,                   -- last time Gumroad confirmed the status
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists member_licenses_user_idx on public.member_licenses(user_id);

-- Member packs. Links are only handed out by the member-api function to active members.
create table if not exists public.member_packs (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  title        text not null,
  category     text not null default '其他',
  description  text not null default '',
  format       text not null default '',
  pack_date    date not null default current_date,  -- shown as 更新日期; newest first
  featured     boolean not null default false,
  is_free      boolean not null default false,      -- one of the 4 free trial packs
  published    boolean not null default true,       -- unpublish to hide without deleting
  sort_order   integer not null default 0,          -- tiebreaker within the same date (higher first)
  folder_url   text,
  zip_url      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint member_packs_has_link check (folder_url is not null or zip_url is not null)
);
create index if not exists member_packs_date_idx on public.member_packs(pack_date desc, sort_order desc);

-- Manual grants / blocks by the owner (e.g. buyer paid outside Gumroad, or abuse).
create table if not exists public.member_overrides (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  access     text not null check (access in ('grant','block')),
  note       text,
  created_at timestamptz not null default now()
);

-- Throttle license-key guessing.
create table if not exists public.member_attempts (
  id         bigserial primary key,
  user_id    uuid,
  ip_hash    text,
  kind       text not null,
  ok         boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists member_attempts_user_idx on public.member_attempts(user_id, created_at desc);
create index if not exists member_attempts_ip_idx on public.member_attempts(ip_hash, created_at desc);

-- ---------- row level security ----------
-- RLS on, and NO policies for anon / authenticated: the browser can never read these tables directly.
-- Only the service role (used inside the member-api Edge Function) and the owner (SQL editor / Table editor) can.

alter table public.member_licenses  enable row level security;
alter table public.member_packs     enable row level security;
alter table public.member_overrides enable row level security;
alter table public.member_attempts  enable row level security;

alter table public.member_licenses  force row level security;
alter table public.member_packs     force row level security;
alter table public.member_overrides force row level security;
alter table public.member_attempts  force row level security;

revoke all on public.member_licenses, public.member_packs, public.member_overrides, public.member_attempts from anon, authenticated;
revoke all on sequence public.member_attempts_id_seq from anon, authenticated;

-- the Edge Function uses the service role
grant select, insert, update, delete on public.member_licenses, public.member_packs, public.member_overrides, public.member_attempts to service_role;
grant usage, select on sequence public.member_attempts_id_seq to service_role;

-- Safety net: if someone later adds a permissive policy by mistake, nothing changes unless it is for service_role.
-- (No policies are created on purpose.)

-- ---------- status view for the owner (SQL editor only) ----------
create or replace view public.member_overview
with (security_invoker = true) as
select u.email as account_email, l.product_key, l.recurrence, l.state, l.reason, l.purchase_email,
       l.verified_at, l.created_at as bound_at, o.access as override
from public.member_licenses l
join auth.users u on u.id = l.user_id
left join public.member_overrides o on o.user_id = l.user_id
order by l.created_at desc;
revoke all on public.member_overview from anon, authenticated;
