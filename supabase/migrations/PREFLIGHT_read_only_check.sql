-- READ ONLY. Run before the migration. Every statement is a SELECT; nothing is changed.
--
-- ONE query on purpose. The Supabase SQL editor shows only the LAST result set when a script
-- contains several statements, so a multi-statement preflight hides the checks that matter
-- behind the one that happens to run last. This unions them into a single result.
--
-- Read the `verdict` column. A STOP blocks the migration; NOTE records expected context.

with new_sync_collisions as (
  select policyname from pg_policies
  where policyname in (
    'wholesaling_workspace_records_select_own',
    'wholesaling_workspace_records_insert_own',
    'wholesaling_workspace_records_update_own',
    'wholesaling_sync_objects_select_own',
    'wholesaling_sync_objects_insert_own',
    'wholesaling_sync_objects_update_own'
  )
)
select 1 as ord, 'NEW SYNC POLICY NAME COLLISION' as check,
       case when count(*) = 0 then 'OK — none of the new sync policy names exist yet'
            else 'STOP — ' || count(*) || ' already exist: ' || string_agg(policyname, ', ') end as verdict
from new_sync_collisions

union all
select 2, 'schema `wholesaling` already present',
       case when count(*) = 0 then 'OK — will be created fresh'
            else 'NOTE — already exists; the migration adds to it, drops nothing' end
from information_schema.schemata where schema_name = 'wholesaling'

union all
select 3, 'bucket `wholesaling-snapshots` already present',
       case when count(*) = 0 then 'OK — will be created'
            else 'NOTE — already exists; the insert is skipped' end
from storage.buckets where id = 'wholesaling-snapshots'

union all
select 4, 'table `wholesaling.workspace_records` already present',
       case when count(*) = 0 then 'OK — will be created fresh'
            else 'NOTE — already exists; inspect its columns before applying' end
from information_schema.tables
where table_schema = 'wholesaling' and table_name = 'workspace_records'

union all
select 5, 'bucket `wholesaling-sync` already present',
       case when count(*) = 0 then 'OK — will be created'
            else 'NOTE — already exists; the insert is skipped' end
from storage.buckets where id = 'wholesaling-sync'

union all
-- Everything below is context, not a gate: what exists that the migration leaves alone.
select 6, 'existing snapshot policies (kept, not rerun)',
       case when count(*) = 6 then 'OK — earlier snapshot migration is already installed'
            when count(*) = 0 then 'NOTE — earlier snapshot migration is not installed'
            else 'STOP — partial snapshot policy set found (' || count(*) || ' of 6)' end
from pg_policies
where policyname in (
  'wholesaling_snapshots_select_own',
  'wholesaling_snapshots_insert_own',
  'wholesaling_snapshots_delete_own',
  'wholesaling_snapshot_objects_select_own',
  'wholesaling_snapshot_objects_insert_own',
  'wholesaling_snapshot_objects_delete_own'
)

union all
select 7, 'your other schemas (untouched)', string_agg(schema_name, ', ' order by schema_name)
from information_schema.schemata
where schema_name not in ('information_schema', 'pg_catalog', 'pg_toast', 'wholesaling')
  and schema_name not like 'pg_%'

union all
select 8, 'your other storage buckets (untouched)',
       coalesce(string_agg(id, ', ' order by id), '(none)')
from storage.buckets where id not in ('wholesaling-snapshots', 'wholesaling-sync')

union all
select 9, 'existing storage.objects policies (kept, none dropped)',
       coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
from pg_policies where schemaname = 'storage' and tablename = 'objects'

order by ord;
