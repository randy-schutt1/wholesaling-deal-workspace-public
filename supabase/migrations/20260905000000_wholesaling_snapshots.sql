-- Wholesaling Deal Workspace — cloud snapshots.
--
-- ADDITIVE ONLY. There is not a single DROP, DELETE, ALTER-of-anything-shared, or TRUNCATE in
-- this file. Every statement either creates something new under the `wholesaling` schema, or
-- is a no-op when the thing already exists. Running it twice does nothing the second time.
--
-- An earlier draft used `drop policy if exists ... on storage.objects` to make itself
-- re-runnable. `storage.objects` is shared by every bucket in the project, so a policy name
-- that happened to collide with another project's would have been silently removed and that
-- project's storage access broken. Idempotency is worth having; it is not worth a DROP against
-- a shared table. The DO blocks below get the same property without one.
--
-- What this touches outside its own schema, in full:
--   * `storage.buckets` — ONE insert, guarded by ON CONFLICT DO NOTHING.
--   * `storage.objects` — three ADDED policies, each scoped to `bucket_id =
--     'wholesaling-snapshots'`. Postgres combines permissive policies with OR, so an added
--     policy can only ever grant access to this bucket. It cannot restrict, revoke or affect
--     any other bucket's access.
--
-- To remove everything this created, see `20260905000000_wholesaling_snapshots_rollback.sql`.

create schema if not exists wholesaling;

comment on schema wholesaling is
  'Wholesaling Deal Workspace. Self-contained: safe to drop without affecting other projects.';

-- ---------------------------------------------------------------------------
-- Snapshot index
-- ---------------------------------------------------------------------------
-- The payload is a ~24 MB backup envelope and belongs in Storage, not in a row. This table is
-- the catalogue: what exists, when, and what was in it, so the app can list versions without
-- downloading any of them.

create table if not exists wholesaling.workspace_snapshots (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references auth.users (id) on delete cascade,
  taken_at        timestamptz not null default now(),
  -- The app's IndexedDB schema version at the time. A snapshot from a NEWER app must not be
  -- restored into an older one; the client refuses before downloading.
  schema_version  integer not null,
  counts          jsonb not null default '{}'::jsonb,
  byte_size       bigint not null,
  device_label    text not null default '',
  storage_path    text not null unique,
  created_at      timestamptz not null default now()
);

create index if not exists workspace_snapshots_owner_taken_idx
  on wholesaling.workspace_snapshots (owner_id, taken_at desc);

alter table wholesaling.workspace_snapshots enable row level security;

-- One policy per verb. An operator may create and remove their own snapshots and may never
-- update one: a snapshot is a point in time, and editing it would make the catalogue disagree
-- with the file it points at.
do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_snapshots'
                   and policyname = 'wholesaling_snapshots_select_own') then
    create policy wholesaling_snapshots_select_own on wholesaling.workspace_snapshots
      for select using (owner_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_snapshots'
                   and policyname = 'wholesaling_snapshots_insert_own') then
    create policy wholesaling_snapshots_insert_own on wholesaling.workspace_snapshots
      for insert with check (owner_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_snapshots'
                   and policyname = 'wholesaling_snapshots_delete_own') then
    create policy wholesaling_snapshots_delete_own on wholesaling.workspace_snapshots
      for delete using (owner_id = auth.uid());
  end if;
end $$;

-- PostgREST serves only the schemas it is told about. This grant is necessary but not
-- sufficient: add `wholesaling` under Settings → API → Exposed schemas, or the table stays
-- invisible to the client even with the policies correct.
grant usage on schema wholesaling to authenticated;
grant select, insert, delete on wholesaling.workspace_snapshots to authenticated;

-- ---------------------------------------------------------------------------
-- Snapshot payloads
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('wholesaling-snapshots', 'wholesaling-snapshots', false)
on conflict (id) do nothing;

-- Files live at `<uid>/<timestamp>.json`. These policies are what make that prefix a boundary
-- rather than a convention: the first path segment must equal the caller's uid, so one account
-- cannot read another's snapshot by guessing a filename.
--
-- Every policy name is prefixed `wholesaling_` so it is unmistakably this project's, and each
-- is created only if absent — nothing existing is touched.
do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_snapshot_objects_select_own') then
    create policy wholesaling_snapshot_objects_select_own on storage.objects
      for select using (
        bucket_id = 'wholesaling-snapshots' and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_snapshot_objects_insert_own') then
    create policy wholesaling_snapshot_objects_insert_own on storage.objects
      for insert with check (
        bucket_id = 'wholesaling-snapshots' and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_snapshot_objects_delete_own') then
    create policy wholesaling_snapshot_objects_delete_own on storage.objects
      for delete using (
        bucket_id = 'wholesaling-snapshots' and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;
end $$;
