-- 令狐复利社 member area: protected settings read by the member-api Edge Function.
-- Holds the two Gumroad product_ids (not secrets, but never needed by the browser).
-- Browsers (anon / authenticated) have no grants and no RLS policies, so they cannot read or change it.
-- While a product_id is empty, member-api refuses activation and password reset (fails closed).

create table if not exists public.member_settings (
  key         text primary key,
  value       text not null default '',
  description text not null default '',
  updated_at  timestamptz not null default now()
);

insert into public.member_settings (key, value, description) values
  ('gumroad_product_id_membership', '', 'Gumroad product_id of rsidll (monthly / annual membership), shown in the License key block'),
  ('gumroad_product_id_lifetime',   '', 'Gumroad product_id of xaeolo (founding lifetime), shown in the License key block')
on conflict (key) do nothing;

alter table public.member_settings enable row level security;
alter table public.member_settings force row level security;
revoke all on public.member_settings from anon, authenticated;
grant select on public.member_settings to service_role;

create or replace function public.member_settings_touch() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.member_settings_touch() from public, anon, authenticated;

drop trigger if exists member_settings_touch on public.member_settings;
create trigger member_settings_touch before update on public.member_settings
for each row execute function public.member_settings_touch();
