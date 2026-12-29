-- 令狐复利社: per-pack tool tags, 3-step usage and core prompt.
-- Additive only. Guide content is stored in the database, never in this public repository.
-- Browsers (anon / authenticated) get no grants and no policies; only member-api reads this table.

create table if not exists public.member_pack_guides (
  slug          text primary key references public.member_packs (slug) on update cascade on delete cascade,
  tool_tags     text[] not null default '{}' check (cardinality(tool_tags) <= 8),
  usage_steps   text[] not null default '{}' check (cardinality(usage_steps) in (0, 3)),
  core_prompt   text check (core_prompt is null or char_length(core_prompt) between 1 and 20000),
  prompt_hint   text check (prompt_hint is null or char_length(prompt_hint) <= 200),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.member_pack_guides enable row level security;
alter table public.member_pack_guides force row level security;
revoke all on table public.member_pack_guides from public, anon, authenticated;
grant select, insert, update, delete on table public.member_pack_guides to service_role;

comment on table public.member_pack_guides is
  'Per-pack guides. Only member-api may read. tool_tags and usage_steps are public; core_prompt and prompt_hint are members-only unless the pack is free.';

create or replace function public.member_pack_guides_touch() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.member_pack_guides_touch() from public, anon, authenticated;

drop trigger if exists member_pack_guides_touch on public.member_pack_guides;
create trigger member_pack_guides_touch before update on public.member_pack_guides
for each row execute function public.member_pack_guides_touch();

notify pgrst, 'reload schema';
