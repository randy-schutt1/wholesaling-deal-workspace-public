/**
 * Storage durability, stated plainly.
 *
 * Whether the browser will keep this workspace's data or may evict it is normally invisible
 * — you find out when the app opens empty. This panel makes the state readable, offers the
 * one action that can change it, and is honest that the answer is the browser's to give:
 * `persist()` is a request, and Chrome decides on its own engagement heuristics.
 *
 * It deliberately does not overstate a granted request. Persistent storage survives eviction
 * under disk pressure; it does not survive clearing site data, a different browser profile,
 * or a different origin. The exported JSON backup remains the real durability story, which is
 * why this sits directly beneath the backup controls rather than replacing them.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  requestPersistentStorage, storageEstimate, storagePersistenceState,
  type PersistenceState,
} from '../../storage/persistence';

function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'unknown';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const COPY: Record<PersistenceState, { tone: string; label: string; detail: string }> = {
  PERSISTED: {
    tone: 'ok',
    label: 'Persistent',
    detail: 'The browser has agreed to keep this data and will not evict it to reclaim space. '
      + 'Clearing site data or using another browser profile still removes it.',
  },
  BEST_EFFORT: {
    tone: 'warn',
    label: 'Best-effort',
    detail: 'The browser may evict this data without warning if the device runs short of space. '
      + 'Requesting persistence usually succeeds once the site has been visited a few times or '
      + 'bookmarked — until then, keep exporting backups.',
  },
  UNSUPPORTED: {
    tone: 'info',
    label: 'Not reported',
    detail: 'This browser does not expose storage persistence, so durability cannot be confirmed here. '
      + 'Exported backups are the reliable safeguard.',
  },
};

export function StorageDurability() {
  const [state, setState] = useState<PersistenceState | null>(null);
  const [usage, setUsage] = useState<{ usage: number | null; quota: number | null }>({ usage: null, quota: null });
  const [asking, setAsking] = useState(false);

  const refresh = useCallback(async () => {
    setState(await storagePersistenceState());
    setUsage(await storageEstimate());
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  if (state === null) return null;
  const copy = COPY[state];

  return (
    <div className={`notice ${copy.tone} small`} style={{ marginTop: 8 }}>
      <div>
        Browser storage: <strong>{copy.label}</strong>
        {usage.usage !== null && <> · using {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available</>}
      </div>
      <div style={{ marginTop: 4 }}>{copy.detail}</div>
      {state === 'BEST_EFFORT' && (
        <button
          className="btn small"
          style={{ marginTop: 8 }}
          disabled={asking}
          onClick={async () => {
            setAsking(true);
            await requestPersistentStorage();
            await refresh();
            setAsking(false);
          }}
        >
          {asking ? 'Requesting…' : 'Request persistent storage'}
        </button>
      )}
    </div>
  );
}
