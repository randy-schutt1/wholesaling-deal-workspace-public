-- Admit `distressSignals` to the cloud sync allow-list.
--
-- Schema v15 (D-102) records why an owner might sell as evidence-bearing rows rather than a
-- single band and five scattered fields. Small text records, so they ride inline in the row
-- payload like every other non-blob store.
--
-- The list below must equal STORE_NAMES in src/storage/indexeddb/db.ts; the unit test
-- tests/unit/cloud-sync-store-names.test.ts fails the build when they drift.
--
-- Touches only this constraint, and only widens it.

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
    'transactions', 'propertyDocuments', 'propertyDocumentFiles', 'distressSignals'
  ));

notify pgrst, 'reload schema';
