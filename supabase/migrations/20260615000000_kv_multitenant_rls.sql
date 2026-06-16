-- Battle Front Manager — multi-tenant key/value store (public.kv)
-- Supabase project: ettowlijqezephiuhydn
--
-- Every signed-in user can read/write ONLY their own rows (auth.uid() = user_id).
-- Signed-out (anon) callers get nothing. This is the ONE thing that makes the app
-- safe to share: the browser uses the publishable/anon key, so tenant isolation is
-- enforced entirely by the RLS policy below. Without it, any signed-in user could
-- read/overwrite everyone else's rows.
--
-- Idempotent: safe to run repeatedly (SQL editor) or via `supabase db push`.

-- 1. Table (no-op if it already exists from earlier app syncs).
create table if not exists public.kv (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  key        text        not null,
  value      text,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- 2. Enforce row-level security (the multi-tenant gate).
alter table public.kv enable row level security;
alter table public.kv force  row level security;  -- applies even to the table owner; service_role still bypasses (BYPASSRLS)

-- 3. Privileges: authenticated users may touch the table; anon may not.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.kv to authenticated;
revoke all on public.kv from anon;

-- 4. The policy: a row is visible/writable ONLY by its owner.
drop policy if exists "kv_owner_rw" on public.kv;
create policy "kv_owner_rw" on public.kv
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Realtime: let each app session receive its own live updates (idempotent add).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'kv'
  ) then
    execute 'alter publication supabase_realtime add table public.kv';
  end if;
end $$;
