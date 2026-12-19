-- Widen the store_name allow-list on wholesaling.workspace_records to every IndexedDB store
-- the app now syncs. The original list (2026-09-05) predates the Resource Library
-- (resources, resourceFiles), day tasks (dayTasks) and deed-verified buyer transactions
-- (buyerTransactions); the first live sync on 2026-09-06 failed with
-- "violates check constraint workspace_records_store_name_check" on those rows.
--
-- The list below must equal STORE_NAMES in src/storage/indexeddb/db.ts; a unit test
-- (tests/unit/cloud-sync-store-names.test.ts) fails the build when they drift.
-- Touches only this constraint. No other schema, table, policy or grant is changed.

alter table wholesaling.workspace_records
  drop constraint if exists workspace_records_store_name_check;

alter table wholesaling.workspace_records
  add constraint workspace_records_store_name_check check (store_name in (
    'properties', 'contacts', 'propertyContactRoles', 'listingRecords', 'callSessions',
    'scriptDefinitions', 'scriptVersions', 'comps', 'valuationInputs', 'repairEstimates',
    'analysisRuns', 'recommendedOffers', 'offerEvents', 'strategyClassifications',
    'followUpTasks', 'emailTemplates', 'emailTemplateVersions', 'communicationDrafts',
    'timelineEvents', 'importBatches', 'appConfig', 'savedViews', 'propertyPhotos',
    'dealWorkspaceStates', 'realtors', 'brokerages', 'realtorPropertyRelationships',
    'realtorActivities', 'realtorCallSessions', 'buyers', 'buyerOrganizations',
    'buyerContacts', 'buyerPropertyRelationships', 'buyerActivities', 'buyerCallSessions',
    'propertyLeadSources', 'resources', 'resourceFiles', 'dayTasks', 'buyerTransactions'
  ));

notify pgrst, 'reload schema';
