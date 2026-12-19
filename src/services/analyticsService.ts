/**
 * Analytics assembly — reads the workspace once, folds it into one dataset.
 *
 * The page loads this ONCE per dataset change and then re-folds in memory as the operator
 * changes period, comparison or breakdown dimension. That split is the performance design:
 * IndexedDB is read when records change, not when a control is clicked, so switching from
 * "last 30 days" to "year to date" or from Channel to ZIP is instant and touches no storage.
 *
 * Every store is read with `getAll()` and folded in memory, exactly as the dashboard and the
 * progress panel already do — this database has no indexes by design, and a local workspace of
 * a few thousand properties folds in a few milliseconds. If that ever stops being true, the
 * thing to add is a cached daily rollup keyed by day, not an index: the events are immutable
 * once their day has passed, so yesterday never needs recomputing.
 */

import { buildAnalyticsDataset, type AnalyticsDataset } from '../domain/analytics';
import { deriveProgress } from '../domain/progress';
import { repos } from '../storage/repositories/repos';
import { getConfig } from './configService';
import type { StoreName } from '../storage/indexeddb/db';

/** The stores the dataset is folded from — the subscription list for the page's query. */
export const ANALYTICS_STORES: StoreName[] = [
  'properties', 'propertyContactRoles', 'realtorPropertyRelationships', 'distressSignals',
  'callSessions', 'realtorCallSessions', 'buyerCallSessions', 'buyerPropertyRelationships',
  'transactions', 'offerEvents', 'communicationDrafts', 'emailTemplates', 'timelineEvents',
  'appConfig',
];

export async function loadAnalyticsDataset(): Promise<AnalyticsDataset> {
  const [
    properties, propertyContactRoles, realtorRelationships, distressSignals,
    calls, realtorCalls, buyerCalls, buyerRelationships, transactions,
    offers, drafts, templates, events, config,
  ] = await Promise.all([
    repos.properties.getAll(),
    repos.propertyContactRoles.getAll(),
    repos.realtorPropertyRelationships.getAll(),
    repos.distressSignals.getAll(),
    repos.callSessions.getAll(),
    repos.realtorCallSessions.getAll(),
    repos.buyerCallSessions.getAll(),
    repos.buyerPropertyRelationships.getAll(),
    repos.transactions.getAll(),
    repos.offerEvents.getAll(),
    repos.communicationDrafts.getAll(),
    repos.emailTemplates.getAll(),
    repos.timelineEvents.getAll(),
    getConfig(),
  ]);

  // The same derivation the progress panel reads, so the two screens can never disagree about
  // how many offers were made — and so every correction recorded against a record is applied
  // here without analytics owning a second copy of that rule.
  const progress = deriveProgress(
    { properties, calls, drafts, offers, templates, events, realtorCalls, buyerCalls },
    config.timezone,
  );

  return buildAnalyticsDataset({
    properties, propertyContactRoles, realtorRelationships, distressSignals,
    calls, realtorCalls, buyerCalls, buyerRelationships, transactions,
    progress: progress.activities,
    timezone: config.timezone,
  });
}
