-- Removes everything the wholesaling snapshot migration created, and nothing else.
-- Destructive BY DESIGN — this is the undo. Only the objects named here are affected.

drop policy if exists wholesaling_snapshot_objects_select_own on storage.objects;
drop policy if exists wholesaling_snapshot_objects_insert_own on storage.objects;
drop policy if exists wholesaling_snapshot_objects_delete_own on storage.objects;

-- Empties the bucket's files first; a bucket with objects cannot be removed.
delete from storage.objects where bucket_id = 'wholesaling-snapshots';
delete from storage.buckets where id = 'wholesaling-snapshots';

-- CASCADE is scoped to this schema: it drops the snapshot table and its policies, and can
-- reach nothing outside `wholesaling` because nothing outside it depends on this schema.
drop schema if exists wholesaling cascade;
