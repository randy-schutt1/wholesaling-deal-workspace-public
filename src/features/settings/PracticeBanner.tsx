// The practice workspace announces itself on every screen (owner request 2026-10-03), so it can never be
// mistaken for the real one — and offers the made-up leads to practise on.

import { useState } from 'react';
import { useConfig } from '../../app/hooks';
import { isPracticeBuild } from '../../services/practiceMode';
import { loadPracticeLeads, resetPracticeLeads } from '../../services/practiceSeedService';

export function PracticeBanner() {
  const cfg = useConfig();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (!isPracticeBuild()) return null;
  const operatorId = cfg?.currentOperatorId || 'op-owner';
  const run = (work: () => Promise<string>) => {
    setBusy(true);
    setNote('');
    void work().then(setNote, (e) => setNote(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="notice info practice-banner" role="status" data-testid="practice-banner">
      <span>
        <strong>Practice workspace.</strong> Made-up leads only (numbers in the fictional 555-01xx range). The Call button
        never rings anything, and nothing here syncs to your real workspace or cloud.
        {note && <> {note}</>}
      </span>
      <span className="backup-banner-actions">
        <button className="btn small primary" disabled={busy} onClick={() => run(async () => {
          const r = await loadPracticeLeads(operatorId);
          return r.created ? `Loaded ${r.created} practice leads.` : 'The practice leads are already loaded.';
        })}>Load practice leads</button>
        <button className="btn small" disabled={busy} onClick={() => run(async () => {
          const r = await resetPracticeLeads(operatorId);
          return `Started over: removed ${r.removed}, loaded ${r.created} fresh.`;
        })}>Start over</button>
      </span>
    </div>
  );
}
