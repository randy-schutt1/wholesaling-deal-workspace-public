-- Admit the property-document stores to the cloud sync allow-list.
--
-- Schema v14 (D-101) attaches the paperwork a deal produces to the property it belongs to:
-- the signed contract, the assignment, a title commitment. `propertyDocuments` is the light
-- catalogue and `propertyDocumentFiles` holds the bodies, which travel to the owner's own
-- private storage bucket by `payload_path` rather than inline, the same route photos and
-- resource files already take.
--
-- The list below must equal STORE_NAMES in src/storage/indexeddb/db.ts; the unit test
-- tests/unit/cloud-sync-store-names.test.ts fails the build when they drift.
--
-- Touches only this constraint, and only widens it — no store is removed, so nothing that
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
    'transactions', 'propertyDocuments', 'propertyDocumentFiles'
  ));

notify pgrst, 'reload schema';
