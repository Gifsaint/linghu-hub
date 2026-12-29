-- Version badge for upgraded packs. pack_date stays the first-release date and sorting is unchanged.
-- RLS and grants on public.member_packs are untouched.
alter table public.member_packs add column if not exists pack_version text;
alter table public.member_packs add column if not exists pack_updated_on date;

alter table public.member_packs drop constraint if exists member_packs_version_check;
alter table public.member_packs add constraint member_packs_version_check check (
  (pack_version is null and pack_updated_on is null)
  or (pack_version is not null and pack_updated_on is not null
      and pack_version ~ '^v[0-9]{1,3}(\.[0-9]{1,3}){0,2}$'
      and pack_updated_on between date '2000-01-01' and date '2999-12-31')
);

comment on column public.member_packs.pack_version is 'Public upgrade version, e.g. v2.0. Set together with pack_updated_on.';
comment on column public.member_packs.pack_updated_on is 'Public date of the latest upgrade. Not used for sorting.';
