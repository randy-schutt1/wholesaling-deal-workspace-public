// A short-lived memory of lead context loads (D-127), so the seller after this one is usually
// already loaded by the time the current call is recorded. Twenty seconds: long enough to cover a
// call's close-out, short enough that nothing stale outlives a store change by much — and the
// workspace re-reads on every store change regardless.

import type { ContactRole } from '../../domain/types';
import { loadCallContext, type CallContext } from '../../services/callWorkspaceService';

const TTL_MS = 20_000;
const cache = new Map<string, { at: number; value: Promise<CallContext> }>();

export function prefetchCallContext(
  propertyId: string, operatorId: string, sittingId: string, role: ContactRole,
): Promise<CallContext> {
  const key = `${sittingId}:${propertyId}:${role}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = loadCallContext(propertyId, operatorId, sittingId, role);
  value.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), value });
  return value;
}
