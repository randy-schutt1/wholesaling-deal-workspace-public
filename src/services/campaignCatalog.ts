// Bundled campaign lists — prepared lead lists that ship with the app.
//
// A campaign entry is only a shortcut to the ordinary import flow: it supplies the file, a
// known-good column mapping and the list's provenance settings. The operator still sees the
// mapping screen, the validation, the duplicate decisions and the preview, and nothing is
// written until they confirm. Adding a campaign is a data change (drop a file in
// `private-data/campaigns/` and add a manifest entry), not a code change.

import type { ImportSourceDefaults } from './importService';
import { blankImportDefaults } from './importService';

export interface BundledCampaign {
  id: string;
  label: string;
  file: string;
  description: string;
  defaults: ImportSourceDefaults;
  mapping: Record<string, string>;
}

interface RawCampaign {
  id?: unknown; label?: unknown; file?: unknown; description?: unknown;
  defaults?: unknown; mapping?: unknown;
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'string') as [string, string][],
  );
}

/**
 * Read the manifest. A malformed or missing manifest yields an empty list rather than an
 * error page — a bundled shortcut is a convenience, and its absence must never stop the
 * operator importing a file of their own.
 */
export async function loadBundledCampaigns(): Promise<BundledCampaign[]> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}campaigns/manifest.json`);
    if (!response.ok) return [];
    const parsed = (await response.json()) as { campaigns?: unknown };
    if (!Array.isArray(parsed.campaigns)) return [];
    return parsed.campaigns.flatMap((entry: RawCampaign) => {
      if (typeof entry.id !== 'string' || typeof entry.file !== 'string') return [];
      const defaults = asStringRecord(entry.defaults);
      return [{
        id: entry.id,
        label: typeof entry.label === 'string' ? entry.label : entry.id,
        file: entry.file,
        description: typeof entry.description === 'string' ? entry.description : '',
        defaults: { ...blankImportDefaults(), ...defaults } as ImportSourceDefaults,
        mapping: asStringRecord(entry.mapping),
      }];
    });
  } catch {
    return [];
  }
}

/** Fetch a bundled list as a File, so it enters the identical parse path as an upload. */
export async function fetchCampaignFile(campaign: BundledCampaign): Promise<File> {
  const response = await fetch(`${import.meta.env.BASE_URL}campaigns/${campaign.file}`);
  if (!response.ok) throw new Error(`Could not load the bundled list "${campaign.file}".`);
  const blob = await response.blob();
  return new File([blob], campaign.file, { type: 'text/csv' });
}
