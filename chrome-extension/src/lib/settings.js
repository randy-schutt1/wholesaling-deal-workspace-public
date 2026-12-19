/**
 * Where this extension thinks WDW is, and nothing else.
 *
 * The workspace is local-first: its data lives in the browser's IndexedDB, scoped to one
 * ORIGIN, and the project pins that origin to http://localhost:4173 on purpose (see
 * vite.config.ts — a server that drifts to another port opens an empty workspace beside the
 * real one). So that is the default, and it is configurable because a deployed copy is a
 * different origin with a different database.
 *
 * No credentials are stored here, because the extension needs none: it hands the payload to
 * the running app, which owns the database. There is nothing in this extension worth stealing.
 */

/**
 * The workspaces a capture can be filed into, and the fact that decides between them:
 * browser storage is scoped to an ORIGIN, so these are two DIFFERENT databases. They hold the
 * same records only while both are signed in to the same cloud account — which is why the
 * options page asks the workspace whether it is syncing, rather than assuming.
 */
export const WORKSPACES = [
  {
    id: 'deployed',
    label: 'Deployed',
    url: 'https://wholesaling-deal-workspace.vercel.app',
    hint: 'The hosted copy. Reachable from any machine you sign in on.',
  },
  {
    id: 'local',
    label: 'This machine',
    url: 'http://localhost:4173',
    hint: 'The local workspace, served by ./start.sh. Works with no internet.',
  },
];

export const DEFAULT_BASE_URL = WORKSPACES[0].url;

/**
 * A request the background worker did not recognise, in either wording.
 *
 * The current worker explains itself; a STALE one cannot, because the explanation only exists
 * in the version it has not loaded. The popup is always fresh, so it recognises both and says
 * what to do — turn the extension off and on, which is the only thing that reliably replaces a
 * running MV3 service worker.
 */
export const STALE_WORKER = /Unknown request|older version of itself/i;

/** The previous shipped default, migrated once when the default changed. */
export const LEGACY_DEFAULT_BASE_URL = 'http://localhost:4173';

/** Trim a typed URL down to a bare origin, or null when it is not a usable one. */
export function normalizeBaseUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The host permission pattern for an origin, as Chrome wants it. */
export function originPattern(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  return origin ? `${origin}/*` : null;
}

export async function getSettings() {
  const stored = await chrome.storage.local.get({ baseUrl: DEFAULT_BASE_URL, debug: false });
  return {
    baseUrl: normalizeBaseUrl(stored.baseUrl) ?? DEFAULT_BASE_URL,
    debug: !!stored.debug,
  };
}

export async function setSettings(patch) {
  await chrome.storage.local.set(patch);
}

/** One place to decide whether a URL is a Zillow property page we can read. */
export function isZillowPropertyUrl(raw) {
  const url = String(raw ?? '');
  if (!isZillowUrl(url)) return false;
  return url.includes('_zpid') || /\/homedetails\//i.test(url);
}

export function isZillowUrl(raw) {
  return /^https?:\/\/[^/]*zillow\.com\//i.test(String(raw ?? ''));
}

/**
 * A list of homes rather than one home — a search or map page, which is where comparable
 * sales come from. Anything on Zillow that is not a listing's own page qualifies; the reader
 * then reports how many sales it actually found, which is the honest test.
 */
export function isZillowResultsUrl(raw) {
  return isZillowUrl(raw) && !isZillowPropertyUrl(raw);
}
