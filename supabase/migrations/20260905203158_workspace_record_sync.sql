-- Wholesaling Deal Workspace — authenticated record mirror and realtime change feed.
--
-- ADDITIVE ONLY. This migration creates one table, one private bucket, uniquely prefixed
-- policies, and one trigger under the existing `wholesaling` schema. It does not remove or
-- rewrite snapshots, business tables, buckets, policies, or data owned by another application.

create schema if not exists wholesaling;

create table if not exists wholesaling.workspace_records (
  owner_id       uuid not null references auth.users (id) on delete cascade,
  store_name     text not null check (store_name in (
    'properties', 'contacts', 'propertyContactRoles', 'listingRecords', 'callSessions',
    'scriptDefinitions', 'scriptVersions', 'comps', 'valuationInputs', 'repairEstimates',
    'analysisRuns', 'recommendedOffers', 'offerEvents', 'strategyClassifications',
    'followUpTasks', 'emailTemplates', 'emailTemplateVersions', 'communicationDrafts',
    'timelineEvents', 'importBatches', 'appConfig', 'savedViews', 'propertyPhotos',
    'dealWorkspaceStates', 'realtors', 'brokerages', 'realtorPropertyRelationships',
    'realtorActivities', 'realtorCallSessions', 'buyers', 'buyerOrganizations',
    'buyerContacts', 'buyerPropertyRelationships', 'buyerActivities', 'buyerCallSessions',
    'propertyLeadSources'
  )),
  record_id      text not null,
  payload        jsonb,
  payload_path   text,
  deleted        boolean not null default false,
  revision       uuid not null,
  source_device  text not null,
  schema_version integer not null,
  updated_at     timestamptz not null default now(),
  primary key (owner_id, store_name, record_id),
  constraint workspace_records_payload_shape check (
    (deleted and payload is null and payload_path is null)
    or
    (not deleted and num_nonnulls(payload, payload_path) = 1)
  )
);

create index if not exists workspace_records_owner_updated_idx
  on wholesaling.workspace_records (owner_id, updated_at desc);

alter table wholesaling.workspace_records enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_records'
                   and policyname = 'wholesaling_workspace_records_select_own') then
    create policy wholesaling_workspace_records_select_own
      on wholesaling.workspace_records for select to authenticated
      using ((select auth.uid()) = owner_id);
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_records'
                   and policyname = 'wholesaling_workspace_records_insert_own') then
    create policy wholesaling_workspace_records_insert_own
      on wholesaling.workspace_records for insert to authenticated
      with check ((select auth.uid()) = owner_id);
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'wholesaling' and tablename = 'workspace_records'
                   and policyname = 'wholesaling_workspace_records_update_own') then
    create policy wholesaling_workspace_records_update_own
      on wholesaling.workspace_records for update to authenticated
      using ((select auth.uid()) = owner_id)
      with check ((select auth.uid()) = owner_id);
  end if;
end $$;

grant usage on schema wholesaling to authenticated;
grant select, insert, update on wholesaling.workspace_records to authenticated;

-- Always use the database clock for cross-device ordering. Client clocks are display-only.
create or replace function wholesaling.set_workspace_record_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = statement_timestamp();
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'wholesaling_workspace_records_updated_at'
      and tgrelid = 'wholesaling.workspace_records'::regclass
      and not tgisinternal
  ) then
    create trigger wholesaling_workspace_records_updated_at
      before update on wholesaling.workspace_records
      for each row execute function wholesaling.set_workspace_record_updated_at();
  end if;
end $$;

-- Postgres Changes only emits tables included in this publication. The guard keeps a second
-- application of the migration a no-op instead of raising "already member of publication".
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'wholesaling'
      and tablename = 'workspace_records'
  ) then
    alter publication supabase_realtime add table wholesaling.workspace_records;
  end if;
end $$;

-- Large Blob-valued records (currently property photos) travel through private Storage so a
-- Realtime row stays small. The current-state path is overwritten; the snapshot system remains
-- the separate version history.
insert into storage.buckets (id, name, public)
values ('wholesaling-sync', 'wholesaling-sync', false)
on conflict (id) do nothing;

do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_sync_objects_select_own') then
    create policy wholesaling_sync_objects_select_own on storage.objects
      for select to authenticated using (
        bucket_id = 'wholesaling-sync'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_sync_objects_insert_own') then
    create policy wholesaling_sync_objects_insert_own on storage.objects
      for insert to authenticated with check (
        bucket_id = 'wholesaling-sync'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'wholesaling_sync_objects_update_own') then
    create policy wholesaling_sync_objects_update_own on storage.objects
      for update to authenticated
      using (
        bucket_id = 'wholesaling-sync'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      )
      with check (
        bucket_id = 'wholesaling-sync'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end $$;
