import type { AppConfiguration } from '../domain/types';
import { DEFAULT_CALCULATOR_CONFIG } from '../domain/calculator';
import { DB_SCHEMA_VERSION } from '../storage/indexeddb/db';
import { repos } from '../storage/repositories/repos';
import { nowIso } from '../utils/util';

export const LEGAL_NOTICE =
  'This workspace is an operational tool. It is not legal, brokerage, title, tax, ' +
  'construction, or investment advice. Scripts, templates, offers, assignments, and ' +
  'communication practices require review by a qualified local real-estate attorney and ' +
  'closing professional before live use. Scenario calculations are sensitivity estimates ' +
  'only and are not proof that any transaction is viable, assignable, fundable, legal, ' +
  'or profitable.';

export const DEFAULT_DEAD_REASONS = [
  'Price gap', 'Insufficient evidence', 'Title/authority issue', 'Condition risk',
  'No response after approved cadence', 'Property unavailable', 'Already taken',
  'Wrong property type', 'Out of buy box', 'Legal/professional restriction',
  'Foreclosure completed — title transferred', 'Foreclosure dismissed or resolved', 'Insufficient equity',
  'Auction passed', 'Auction inside 3-week runway', 'Other',
];

/**
 * Reasons added after the list first shipped (owner, 2026-09-06). A workspace that already
 * holds its own edited list gets these appended once; reasons the owner removed from the
 * original defaults are not re-added — only these are guaranteed present.
 */
export const OWNER_ADDED_DEAD_REASONS = [
  'Already taken', 'Wrong property type',
  // D-134: the reasons a list verdict suggests, so a one-click dead records one of the owner's own.
  'Foreclosure completed — title transferred', 'Foreclosure dismissed or resolved', 'Insufficient equity',
  // D-135: the pristine-list rules.
  'Auction passed', 'Auction inside 3-week runway',
];

export function defaultConfig(): AppConfiguration {
  return {
    id: 'config',
    schemaVersion: DB_SCHEMA_VERSION,
    configurationVersion: 1,
    calculator: structuredClone(DEFAULT_CALCULATOR_CONFIG),
    operators: [
      { id: 'op-owner', name: 'Owner', phone: '', email: '' },
      { id: 'op-spouse', name: 'Spouse', phone: '', email: '' },
    ],
    currentOperatorId: 'op-owner',
    markets: [],
    campaigns: [],
    deadReasons: [...DEFAULT_DEAD_REASONS],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    legalNotice: LEGAL_NOTICE,
    savedImportMappings: {},
    workspaceName: 'My Workspace',
    lastBackupAt: '',
    updatedAt: nowIso(),
  };
}

export async function getConfig(): Promise<AppConfiguration> {
  const existing = await repos.appConfig.get('config') as AppConfiguration | undefined;
  if (existing) {
    const missing = OWNER_ADDED_DEAD_REASONS.filter((r) => !existing.deadReasons.includes(r));
    if (missing.length === 0) return existing;
    // Kept ahead of "Other" when the owner still has it last, so the catch-all stays last.
    const list = [...existing.deadReasons];
    const other = list[list.length - 1] === 'Other' ? list.pop() : undefined;
    list.push(...missing);
    if (other) list.push(other);
    const next = { ...existing, deadReasons: list, updatedAt: nowIso() };
    await repos.appConfig.put(next);
    return next;
  }
  const cfg = defaultConfig();
  await repos.appConfig.put(cfg);
  return cfg;
}

export async function updateConfig(patch: Partial<AppConfiguration>): Promise<AppConfiguration> {
  const cfg = await getConfig();
  const next: AppConfiguration = { ...cfg, ...patch, id: 'config', updatedAt: nowIso() };
  if (patch.calculator) next.configurationVersion = cfg.configurationVersion + 1;
  await repos.appConfig.put(next);
  return next;
}

export async function currentOperatorId(): Promise<string> {
  const cfg = await getConfig();
  return cfg.currentOperatorId;
}
