// The door the browser extension knocks on — D-111.
//
// This workspace has no server. The data lives in this browser's IndexedDB, scoped to this
// origin, and every rule about what a property record may contain lives in the app bundle. So
// the shortest honest path from a Zillow page into the workspace is not an API: it is the
// running app itself, doing the same work the Import page does, in the tab that already has
// the database open.
//
// The extension therefore injects a one-line call into this page — `window.__wdwCapture.ingest`
// — and reads the result. Nothing is listening on a socket, no key leaves the browser, and the
// extension holds no database credentials because there are none to hold.
//
// Trust model, stated plainly because a global function is a door:
//
//   * Only code already running on this origin can call it. A page on another origin cannot
//     reach another origin's globals, and the extension's injection is scoped to the WDW host
//     the operator configured.
//   * It is therefore exactly as trusted as the bundle itself, which loads no third-party
//     script (see index.html).
//   * It is NOT trusted with its argument. The payload is an untrusted web-page scrape and is
//     validated by `domain/listingCapture`, which is the same gate a pasted listing goes
//     through. The worst a rogue caller on this origin could do is create a property record
//     it could equally have created through the form.
//   * It writes nothing privileged: no stage change, no offer, no deletion. Enrichment of an
//     existing record is strictly additive (`services/importService.enrichProperty`).

import { CaptureValidationError } from '../domain/listingCapture';
import {
  addPplToCapturedProperty, ingestListingCapture, lookupListingCapture, searchCaptureTargets,
  type CaptureIngestResult, type CaptureLookupResult, type CaptureMatchCandidate,
} from '../services/listingCaptureService';
import type { AttributionResult } from '../services/leadAttributionService';
import { ingestCapturedComps, type CompIngestResult } from '../services/compCaptureService';
import { ingestLeadCapture, type LeadIngestResult } from '../services/leadCaptureService';
import { repos } from '../storage/repositories/repos';
import { getConfig } from '../services/configService';
import { cloudRecordSyncStatus } from '../storage/cloudSync';
import { DB_SCHEMA_VERSION } from '../storage/indexeddb/db';

/**
 * Bumped when the extension has to call this differently. The extension checks it.
 * 4 (D-150): `ingest` accepts an explicit `ppl` choice and a `contactRole`, and `addPpl` retries
 * only the PPL mark. Older payloads, without either, ingest exactly as before.
 * 5 (D-151): the `ppl` choice may carry `sellerName` / `sellerPhone` — the seller as the provider
 * has them — and the result reports `pplSeller`. A v4 bridge ignores both fields.
 * 6 (D-156): `lookup` says what saving would match before anything is saved, `search` finds a
 * record by address, and `ingest` accepts `attachTo` (the operator's chosen record) and
 * `replaceListingUrl`. The result reports `listingLink`. A v5 bridge ignores both fields and
 * matches exactly as before.
 */
export const CAPTURE_BRIDGE_VERSION = 6;

export interface CaptureErrorResult {
  status: 'error';
  message: string;
}

export interface CapturePongResult {
  status: 'ok';
  bridgeVersion: number;
  workspaceName: string;
  schemaVersion: number;
  operator: string;
  /**
   * Whether this workspace is mirroring to the cloud, and as whom.
   *
   * The extension asks because the answer decides something the operator cannot see from a
   * popup: browser storage is per ORIGIN, so a capture filed at localhost and a capture filed
   * at the deployed site land in two different databases. They are one workspace only while
   * both are signed in to the same account. Reporting it here is what makes "which workspace
   * did that go into" answerable before it matters rather than after.
   */
  sync: { configured: boolean; signedIn: boolean; email: string; pending: number };
}

/**
 * A property the operator could attach captured comps to.
 *
 * Square footage travels with it because the extension needs it to judge a comp before the
 * comp is saved: price per square foot is meaningless between houses of different sizes, and
 * the warning belongs at the moment of choosing, not afterwards. Coordinates travel with it
 * so the popup can show how far away each sale was.
 */
export interface CaptureSubject {
  id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  sqft: number | null;
  latitude: number | null;
  longitude: number | null;
  /** ISO timestamp of the last change, which is how the list is ordered. */
  updatedAt: string;
}

export interface CaptureSubjectsResult {
  status: 'ok';
  subjects: CaptureSubject[];
}

export interface ExtensionCaptureApi {
  bridgeVersion: number;
  ping(): Promise<CapturePongResult | CaptureErrorResult>;
  ingest(payload: unknown): Promise<CaptureIngestResult | CaptureErrorResult>;
  /** Properties a captured comp could belong to, most recently touched first. */
  subjects(): Promise<CaptureSubjectsResult | CaptureErrorResult>;
  ingestComps(payload: unknown): Promise<CompIngestResult | CaptureErrorResult>;
  /** A motivated-seller lead read off a LeadZolo lead page (D-146). */
  ingestLead(payload: unknown): Promise<LeadIngestResult | CaptureErrorResult>;
  /** Retry only "Also a PPL lead" on a property a capture already saved (D-150). */
  addPpl(payload: unknown): Promise<AttributionResult | CaptureErrorResult>;
  /** What saving this capture would attach to, without saving (D-156). */
  lookup(payload: unknown): Promise<CaptureLookupResult | CaptureErrorResult>;
  /** Records whose address matches the operator's search (D-156). */
  search(payload: unknown): Promise<{ status: 'ok'; candidates: CaptureMatchCandidate[] } | CaptureErrorResult>;
}

declare global {
  interface Window {
    __wdwCapture?: ExtensionCaptureApi;
  }
}

/**
 * Turn anything thrown into one sentence the operator can act on.
 *
 * A validation error is already written for them. Anything else is a bug or a broken browser
 * storage state, and the extension popup is the wrong place for a stack trace — the console
 * keeps the real error for whoever is debugging.
 */
function humanError(error: unknown): CaptureErrorResult {
  if (error instanceof CaptureValidationError) return { status: 'error', message: error.message };
  console.error('[wdw] capture failed', error);
  const message = error instanceof Error ? error.message : String(error);
  if (/quota|storage/i.test(message)) {
    return { status: 'error', message: 'This browser refused the write — storage may be full. Export a backup from Settings → Data.' };
  }
  if (/older version of this workspace/i.test(message)) {
    return { status: 'error', message: 'Another WDW tab is holding an older version of the workspace open. Close the other tabs and try again.' };
  }
  return { status: 'error', message: 'WDW could not save that capture. Reload WDW and try again.' };
}

/**
 * Install the bridge. Safe to call more than once; the second call is a no-op.
 *
 * Called from `main.tsx` rather than from a component, deliberately: a capture must work while
 * the app is showing a first-run screen, a recovery gate, or an error boundary, none of which
 * mean the database is unavailable.
 */
export function installExtensionCaptureBridge(): void {
  if (typeof window === 'undefined' || window.__wdwCapture) return;

  const api: ExtensionCaptureApi = {
    bridgeVersion: CAPTURE_BRIDGE_VERSION,

    async ping() {
      try {
        const config = await getConfig();
        const operator = config.operators.find((o) => o.id === config.currentOperatorId);
        const cloud = cloudRecordSyncStatus();
        return {
          status: 'ok',
          bridgeVersion: CAPTURE_BRIDGE_VERSION,
          workspaceName: config.workspaceName || 'My Workspace',
          schemaVersion: DB_SCHEMA_VERSION,
          operator: operator?.name ?? '',
          sync: {
            configured: cloud.configured,
            signedIn: cloud.signedIn,
            email: cloud.email,
            pending: cloud.pending,
          },
        };
      } catch (error) {
        return humanError(error);
      }
    },

    async ingest(payload: unknown) {
      try {
        return await ingestListingCapture(payload);
      } catch (error) {
        return humanError(error);
      }
    },

    async subjects() {
      try {
        const properties = await repos.properties.getAll();
        const subjects = properties
          // Land takes no comps, and an archived property is not what anyone is working on.
          .filter((p) => !p.archived && p.propertyType !== 'LAND')
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 40)
          .map((p) => ({
            id: p.id,
            address: p.address1,
            city: p.city,
            state: p.state,
            zip: p.zip,
            sqft: p.sqft.value,
            latitude: p.latitude ?? null,
            longitude: p.longitude ?? null,
            updatedAt: p.updatedAt,
          }));
        return { status: 'ok' as const, subjects };
      } catch (error) {
        return humanError(error);
      }
    },

    async ingestComps(payload: unknown) {
      try {
        return await ingestCapturedComps(payload);
      } catch (error) {
        return humanError(error);
      }
    },

    async ingestLead(payload: unknown) {
      try {
        return await ingestLeadCapture(payload);
      } catch (error) {
        return humanError(error);
      }
    },

    async addPpl(payload: unknown) {
      try {
        return await addPplToCapturedProperty(payload);
      } catch (error) {
        return humanError(error);
      }
    },

    async lookup(payload: unknown) {
      try {
        return await lookupListingCapture(payload);
      } catch (error) {
        return humanError(error);
      }
    },

    async search(payload: unknown) {
      try {
        const p = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
        return { status: 'ok' as const, candidates: await searchCaptureTargets(p.query, p.url) };
      } catch (error) {
        return humanError(error);
      }
    },
  };

  window.__wdwCapture = api;
}
