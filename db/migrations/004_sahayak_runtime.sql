-- Standalone pilot storage. No client-facing policies or grants.
create table public.sahayak_runtime (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.sahayak_runtime enable row level security;
revoke all on table public.sahayak_runtime from public, anon, authenticated;
grant select, update (revision, payload, updated_at) on public.sahayak_runtime to service_role;
insert into public.sahayak_runtime(id) values (1);
