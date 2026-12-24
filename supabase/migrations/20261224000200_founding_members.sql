-- 令狐复利社 member area: founding members recognised without a Gumroad API token,
-- and bookkeeping for the Gmail (Apps Script) login-email sender.
-- Apply after 20261224000100_email_login.sql.
-- Browsers (anon / authenticated) get no grants and no policies, same as the other member tables.
-- The founding members themselves are NOT listed here: they are inserted directly in the database,
-- never in a migration or in the repository.

-- Purchase emails that the owner has verified by hand (e.g. from Gumroad "You made a sale" emails).
-- member-api treats an active row as a valid membership, so these buyers can log in even when
-- no Gumroad access token is configured. Set active = false to withdraw access.
create table if not exists public.member_founding (
  email        text primary key,               -- normalized (trimmed, lower case) purchase email
  active       boolean not null default true,
  plan         text not null default 'lifetime' check (plan in ('lifetime','membership')),
  source       text not null default 'owner_verified',
  note         text,
  verified_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.member_founding enable row level security;
alter table public.member_founding force row level security;
revoke all on public.member_founding from anon, authenticated;
grant select, insert, update, delete on public.member_founding to service_role;

-- Keep email normalized so lookups by the normalized address always match.
create or replace function public.member_founding_normalize() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.email := lower(btrim(new.email));
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.member_founding_normalize() from public, anon, authenticated;

drop trigger if exists member_founding_normalize on public.member_founding;
create trigger member_founding_normalize before insert or update on public.member_founding
for each row execute function public.member_founding_normalize();

-- Login emails sent through the owner's Gmail via the Apps Script sender.
-- Gmail has a daily sending quota, so member-api stops using this sender for the day once
-- APPS_SCRIPT_DAILY_LIMIT (default 80) login emails were sent in the last 24 hours.
create table if not exists public.member_mail_log (
  id         bigserial primary key,
  sender     text not null,
  created_at timestamptz not null default now()
);
create index if not exists member_mail_log_created_idx on public.member_mail_log (sender, created_at);

alter table public.member_mail_log enable row level security;
alter table public.member_mail_log force row level security;
revoke all on public.member_mail_log from anon, authenticated;
revoke all on sequence public.member_mail_log_id_seq from anon, authenticated;
grant select, insert, delete on public.member_mail_log to service_role;
grant usage, select on sequence public.member_mail_log_id_seq to service_role;
