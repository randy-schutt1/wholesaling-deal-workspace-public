// Export / restore / clear-data orchestration (FR-022, NFR-009, NFR-013).

import { createBackup, restoreBackup, serializeBackup, validateBackup } from '../storage/backup/backup';
import { toCsv } from '../domain/csv';
import { formatCents } from '../domain/money';
import { repos } from '../storage/repositories/repos';
import { loadRealtorListData } from './realtorListService';
import { loadBuyerListData } from './buyerListService';
import { idbClearAll } from '../storage/indexeddb/db';
import { notifyAll } from '../storage/notify';
import { getConfig, updateConfig } from './configService';
import { ensureOwnerFrameworksPublished } from './scriptService';
import { STAGE_LABELS } from '../domain/stages';
import { CHANNEL_LABELS, resolveChannel, sourceLabel } from '../domain/propertyList';
import { downloadTextFile, nowIso } from '../utils/util';

export async function exportBackupToFile(): Promise<void> {
  const env = await createBackup();
  downloadTextFile(`wdw-backup-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(env));
  await updateConfig({ lastBackupAt: nowIso() });
}

/** Auto-backup then atomically restore. A failed validation changes nothing. */
export async function restoreFromText(text: string): Promise<{ preBackupTaken: boolean }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Restore failed: the file is not valid JSON. Current data is untouched.');
  }
  const env = validateBackup(parsed); // throws with a specific message; nothing written yet
  const pre = await createBackup();
  downloadTextFile(`wdw-pre-restore-backup-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(pre));
  await restoreBackup(env);

  // A restore can bring an OLDER script back with it — a backup taken before a framework
  // revision carries the version that was live then. Without this, the workspace sits on that
  // old wording until the next full page load, which is how a restore appeared to undo script
  // changes that were never lost: they were in the code the whole time, waiting for a reload
  // nobody knew to do. Idempotent and fingerprint-matched, so a backup that is already current
  // republishes nothing.
  try {
    const cfg = await getConfig();
    await ensureOwnerFrameworksPublished(cfg?.currentOperatorId || 'op-owner');
  } catch {
    // The restore itself succeeded. A framework that fails to republish is a stale script,
    // not lost data, and must not be reported as a failed restore.
  }
  return { preBackupTaken: true };
}

/** Clear all data — auto-backup first (recoverable), then wipe. */
export async function clearAllWithBackup(): Promise<void> {
  const pre = await createBackup();
  downloadTextFile(`wdw-pre-clear-backup-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(pre));
  await idbClearAll();
  notifyAll();
}

/**
 * CSV operational view of the property list (formula-injection-safe).
 *
 * `propertyIds` narrows the export to a selection. Omit it to export everything — a button
 * labelled "Export Selected" must not quietly hand back the whole database.
 */
export async function exportPropertiesCsv(propertyIds?: readonly string[]): Promise<void> {
  const [all, roles, contacts, cfg] = await Promise.all([
    repos.properties.getAll(), repos.propertyContactRoles.getAll(), repos.contacts.getAll(), getConfig(),
  ]);
  const wanted = propertyIds ? new Set(propertyIds) : null;
  const properties = wanted ? all.filter((p) => wanted.has(p.id)) : all;
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const headers = ['Address', 'Unit', 'City', 'State', 'ZIP', 'County', 'APN', 'Type', 'Stage',
    'Priority', 'Asking price', 'Asking evidence', 'Sqft', 'Sqft evidence', 'Primary contact',
    'Primary role', 'Owner mailing address', 'Ownership type', 'Market', 'Campaign',
    'Channel', 'Lead source (original)', 'Lead source (latest)', 'Source count',
    'Assigned to', 'Do not contact', 'Notes'];
  const rows = properties.map((p) => {
    const primary = roles.find((r) => r.propertyId === p.id && r.isPrimary);
    const c = primary ? contactById.get(primary.contactId) : undefined;
    const op = cfg.operators.find((o) => o.id === p.assignedOperatorId);
    return [
      p.address1, p.unit, p.city, p.state, p.zip, p.county, p.apn, p.propertyType,
      STAGE_LABELS[p.stage], p.priority,
      p.askingPriceCents.value !== null ? formatCents(p.askingPriceCents.value) : '',
      p.askingPriceCents.evidenceStatus,
      p.sqft.value ?? '', p.sqft.evidenceStatus,
      c ? [c.firstName, c.lastName].filter(Boolean).join(' ') : '',
      primary?.role ?? '',
      c?.mailingAddress
        ? [c.mailingAddress.address1, c.mailingAddress.city, c.mailingAddress.state, c.mailingAddress.zip]
          .filter(Boolean).join(', ')
        : '',
      c?.ownershipType ?? '',
      p.market, p.campaign,
      CHANNEL_LABELS[resolveChannel(p)],
      sourceLabel(p.source), sourceLabel(p.latestLeadSource || p.source),
      p.leadSourceCount ?? 1,
      op?.name ?? '', p.doNotContact ? 'YES' : '', p.notes,
    ];
  });
  const name = wanted ? `wdw-properties-selected-${properties.length}.csv` : 'wdw-properties.csv';
  downloadTextFile(name, toCsv(headers, rows), 'text/csv');
}

/**
 * CSV export of the realtor database (formula-injection-safe via `toCsv`).
 *
 * `realtorIds` narrows the export to the operator's current result set. Omit it to export
 * everything — a button pressed while a filter is applied must not quietly hand back the
 * whole database, and vice versa.
 *
 * Unknown values export as blanks, never as "No" or 0: a spreadsheet is exactly where a
 * fabricated "No" would get read as an established fact about an agent.
 */
export async function exportRealtorsCsv(realtorIds?: readonly string[]): Promise<void> {
  const { rows } = await loadRealtorListData();
  const wanted = realtorIds ? new Set(realtorIds) : null;
  const selected = wanted ? rows.filter((r) => wanted.has(r.id)) : rows;

  const headers = [
    'Name', 'First', 'Last', 'Brokerage', 'License #', 'Status', 'Agent types', 'Specialties',
    'Markets', 'ZIPs', 'Property types', 'Deal types', 'Phone', 'Email', 'Investor-friendly',
    'Investor-friendly score', 'Score basis', 'Deals together', 'Properties linked',
    'Active properties', 'Avg response (hours)', 'Last activity', 'Last contact',
    'Next follow-up', 'Lead source', 'Tags', 'Created', 'Updated',
  ];
  const rowsOut = selected.map((r) => [
    r.displayName, r.firstName, r.lastName, r.brokerageName, r.licenseNumber, r.status,
    r.agentTypes.join('; '), r.specialties.join('; '), r.markets.join('; '),
    r.zipCodes.join('; '), r.propertyTypes.join('; '), r.dealTypes.join('; '),
    r.phone, r.email,
    r.investorFriendly === 'UNKNOWN' ? '' : r.investorFriendly,
    r.investorFriendlyScore === 'UNKNOWN' ? '' : r.investorFriendlyScore,
    r.investorFriendlyBasis,
    r.dealsTogether ?? '', r.relatedPropertyCount, r.activePropertyCount,
    r.averageResponseMinutes === null ? '' : (r.averageResponseMinutes / 60).toFixed(1),
    r.lastActivityAt, r.lastContactAt, r.nextFollowUpAt,
    r.leadSource, r.tags.join('; '), r.createdAt, r.updatedAt,
  ]);
  const name = wanted ? `wdw-realtors-filtered-${selected.length}.csv` : 'wdw-realtors.csv';
  downloadTextFile(name, toCsv(headers, rowsOut), 'text/csv');
}

/**
 * CSV export of the buyer database (formula-injection-safe via `toCsv`).
 *
 * `buyerIds` narrows the export to the operator's current result set. Omit it to export
 * everything — a button pressed while a filter is applied must not quietly hand back the
 * whole database, and vice versa.
 *
 * Unknown values export as blanks, never as "No" or 0. A spreadsheet is exactly where a
 * fabricated "No" would get read as an established fact about what a buyer will accept — and
 * where a 0 in the average-fee column would get read as "this buyer is worthless".
 */
export async function exportBuyersCsv(buyerIds?: readonly string[]): Promise<void> {
  const { rows } = await loadBuyerListData();
  const wanted = buyerIds ? new Set(buyerIds) : null;
  const selected = wanted ? rows.filter((r) => wanted.has(r.id)) : rows;

  const headers = [
    'Buyer', 'Company', 'Primary contact', 'Phone', 'Email', 'Status', 'Buyer types',
    'Strategies', 'Markets', 'Counties', 'Cities', 'ZIPs', 'Property types',
    'Min purchase price', 'Max purchase price', 'Min ARV', 'Max ARV', 'Rehab from',
    'Rehab to', 'Min fee', 'Close days min', 'Close days max', 'Cash only', 'HOA',
    'Purchase methods', 'Proof of funds', 'Verified funds', 'Verified amount',
    'Buying capacity', 'Capacity basis', 'Deals closed', 'Closed in workspace',
    'Avg assignment fee', 'Active matches', 'Open deals', 'Deals sent', 'Passed',
    'Last activity', 'Last deal sent', 'Last purchase', 'Next follow-up', 'Lead source',
    'Tags', 'Created', 'Updated',
  ];
  const money = (cents: number | null) => (cents === null ? '' : formatCents(cents));
  const rowsOut = selected.map((r) => [
    r.displayName, r.organizationName, r.primaryContactName, r.phone, r.email, r.status,
    r.buyerTypes.join('; '), r.strategies.join('; '),
    r.markets.join('; '), r.counties.join('; '), r.cities.join('; '), r.zipCodes.join('; '),
    r.propertyTypes.join('; '),
    money(r.minPurchasePriceCents), money(r.maxPurchasePriceCents),
    money(r.minArvCents), money(r.maxArvCents),
    r.rehabToleranceMin ?? '', r.rehabToleranceMax ?? '',
    money(r.minimumAssignmentSpreadCents),
    r.preferredCloseDaysMin ?? '', r.preferredCloseDaysMax ?? '',
    r.cashOnly === 'UNKNOWN' ? '' : r.cashOnly,
    r.hoa === 'UNKNOWN' ? '' : r.hoa,
    r.purchaseMethods.join('; '),
    r.proofOfFundsStatus, r.proofOfFundsVerified ? 'YES' : '',
    money(r.proofOfFundsAmountCents),
    r.buyingCapacity === 'UNKNOWN' ? '' : r.buyingCapacity, r.buyingCapacityBasis,
    r.dealsClosed ?? '', r.closedRelationshipCount,
    money(r.averageAssignmentFeeCents),
    r.matchedPropertyCount, r.openDealCount, r.dealsSentCount, r.passedCount,
    r.lastActivityAt, r.lastDealSentAt, r.lastPurchaseAt, r.nextFollowUpAt,
    r.leadSource, r.tags.join('; '), r.createdAt, r.updatedAt,
  ]);
  const name = wanted ? `wdw-buyers-filtered-${selected.length}.csv` : 'wdw-buyers.csv';
  downloadTextFile(name, toCsv(headers, rowsOut), 'text/csv');
}
