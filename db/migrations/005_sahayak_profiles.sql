-- Run independently of the legacy PostGIS drafts. Only the signed-in owner
-- can access their profile. No client-granted admin role or KYC approval.
create table public.sahayak_profiles (
  id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  role text not null check (role in ('driver','mechanic')),
  name text not null check (char_length(name) between 1 and 80),
  lang text not null check (lang in ('en','hi')),
  profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile)='object' and octet_length(profile::text)<8192),
  consents jsonb not null default '[]'::jsonb check (jsonb_typeof(consents)='array' and octet_length(consents::text)<8192),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sahayak_profiles enable row level security;
revoke all on public.sahayak_profiles from public, anon, authenticated;
grant select, delete, insert(role, name, lang), update(name, lang, profile, consents, updated_at)
  on public.sahayak_profiles to authenticated;
create policy profile_owner on public.sahayak_profiles for all to authenticated
  using ((select auth.uid())=id) with check ((select auth.uid())=id);
