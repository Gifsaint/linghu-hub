-- 令狐复利社: member early access.
-- Additive only. Episode data is stored in the database, never in this public repository.
-- Browsers (anon / authenticated) get no grants and no policies; only member-api reads this table.

create table if not exists public.early_access_videos (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text unique,
  title                text not null,
  subtitle             text,
  thumbnail_url        text,
  scheduled_public_at  timestamptz,
  status               text not null default 'early_access' check (status in ('early_access','public','archived')),
  is_active            boolean not null default true,
  sort_order           int not null default 0,
  unlisted_youtube_url text not null,
  delivery_pack_title  text,
  delivery_pack_url    text,
  pinned_comment       text,
  created_at           timestamptz default now(),
  updated_at           timestamptz default now()
);

create index if not exists early_access_videos_active_idx
  on public.early_access_videos (is_active, status, sort_order desc);

alter table public.early_access_videos enable row level security;
alter table public.early_access_videos force row level security;
revoke all on table public.early_access_videos from public, anon, authenticated;
grant select, insert, update, delete on table public.early_access_videos to service_role;

comment on table public.early_access_videos is
  'Member early-access episodes. Only member-api may read; public teaser fields are title, subtitle, thumbnail_url, scheduled_public_at, status, delivery_pack_title.';

create or replace function public.early_access_videos_touch() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.early_access_videos_touch() from public, anon, authenticated;

drop trigger if exists early_access_videos_touch on public.early_access_videos;
create trigger early_access_videos_touch before update on public.early_access_videos
for each row execute function public.early_access_videos_touch();

notify pgrst, 'reload schema';
