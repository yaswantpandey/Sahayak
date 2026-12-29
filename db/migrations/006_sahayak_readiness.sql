-- Readiness only checks the schema and grants. No profile data is returned.
create function public.sahayak_ready() returns boolean
language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from pg_catalog.pg_class c
    where c.oid = 'public.sahayak_profiles'::regclass and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'select')
      and has_column_privilege('authenticated', c.oid, 'profile', 'update')
      and not has_table_privilege('anon', c.oid, 'select')
  );
$$;
revoke all on function public.sahayak_ready() from public;
grant execute on function public.sahayak_ready() to anon, authenticated;
