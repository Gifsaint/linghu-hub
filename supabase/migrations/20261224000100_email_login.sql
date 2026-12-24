-- 令狐复利社 member area: purchase-email login (no password, no license key).
-- Apply after 20261223000100_member_area.sql and 20261223000200_member_settings.sql.
-- Browsers (anon / authenticated) get no grants and no policies, same as the other member tables.

-- Last known Gumroad membership status of each purchase email that logged in.
-- The member-api function re-checks Gumroad when the status is older than RECHECK_HOURS.
create table if not exists public.member_email_status (
  email          text primary key,               -- normalized (trimmed, lower case) purchase email
  user_id        uuid references auth.users(id) on delete set null,
  active         boolean not null default false,
  state          text not null default 'not_found',
  reason         text,
  product_key    text check (product_key in ('membership','lifetime')),
  recurrence     text,
  access_until   timestamptz,
  sale_id        text,
  verified_at    timestamptz,                    -- last time Gumroad answered (errors do not update it)
  last_login_at  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.member_email_status enable row level security;
alter table public.member_email_status force row level security;
revoke all on public.member_email_status from anon, authenticated;
grant select, insert, update, delete on public.member_email_status to service_role;

-- Owner view: who logged in with which purchase email and their current status.
create or replace view public.member_email_overview
with (security_invoker = true) as
select s.email, s.active, s.state, s.reason, s.product_key, s.recurrence, s.access_until,
       s.verified_at, s.last_login_at, o.access as override
from public.member_email_status s
left join public.member_overrides o on o.user_id = s.user_id
order by s.last_login_at desc nulls last;
revoke all on public.member_email_overview from anon, authenticated;
