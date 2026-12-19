-- Admit the `transactions` store to the cloud sync allow-list.
--
-- Schema v13 (D-100) adds the executed-contract record: signature through funding, with the
-- earnest money, the deadlines that cost money when missed, the closing team and the fee that
-- actually landed. Without this constraint change the first sync of a contract row would fail
-- with "violates check constraint workspace_records_store_name_check", which is exactly what
-- happened to resources, dayTasks and buyerTransactions on 2026-09-06 and is why
-- tests/unit/cloud-sync-store-names.test.ts exists.
--
-- The list below must equal STORE_NAMES in src/storage/indexeddb/db.ts; that unit test fails
-- the build when they drift. It caught this one.
--
-- Touches only this constraint. No other schema, table, policy, grant or row is changed, and
-- the constraint is only ever widened — no store is removed from the list, so no row that
-- syncs today can stop syncing.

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
    'propertyLeadSources', 'resources', 'resourceFiles', 'dayTasks', 'buyerTransactions',
    'transactions'
  ));

notify pgrst, 'reload schema';
