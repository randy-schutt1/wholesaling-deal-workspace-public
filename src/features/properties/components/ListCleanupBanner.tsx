/**
 * Clean out the leads their own lists say are no longer good (D-134).
 *
 * Shown only when there is something to clean. The dialog is the dry run AND the decision: every
 * lead it *could* dead-mark, with the reason each one gets, and the rejected leads it will NOT touch
 * because somebody is already working them. Each lead gets its own answer (D-137, D-139): Dead marks
 * it dead with the list's reason; Keep records that the operator wants it despite that reason, so it
 * leaves the clean-up and returns to Calls; Later leaves it exactly where it is, offered again next
 * time. Nothing changes until they confirm.
 */
import { useMemo, useState } from 'react';
import type { PropertyListRow } from '../../../domain/propertyList';
import { eligibleForAutoDead, WORKED_STAGES } from '../../../domain/leadVerdict';
import { STAGE_LABELS } from '../../../domain/stages';
import { keepLeads, markListRejectsDead } from '../../../services/leadVerdictService';
import { Modal } from '../../../components/ui';

type Choice = 'DEAD' | 'KEEP' | 'LATER';
const CHOICES: { value: Choice; label: string }[] = [
  { value: 'DEAD', label: 'Dead' }, { value: 'KEEP', label: 'Keep' }, { value: 'LATER', label: 'Later' },
];

export function ListCleanupBanner({ rows, operatorId, onDone }: {
  rows: PropertyListRow[]; operatorId: string; onDone: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const eligible = useMemo(() => rows.filter((r) => r.leadVerdict && eligibleForAutoDead(r.pipelineStage, r.leadVerdict)), [rows]);
  const worked = useMemo(() => rows.filter((r) => r.leadVerdict?.state === 'NOT_A_LEAD' && WORKED_STAGES.includes(r.pipelineStage)), [rows]);
  const byReason = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of eligible) m.set(r.leadVerdict!.suggestedDeadReason, (m.get(r.leadVerdict!.suggestedDeadReason) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [eligible]);

  // Every lead starts as Dead, and a choice is only kept while the eligible set it was made against
  // is still the one on screen — an import or a refresh starts from scratch rather than carrying
  // along a lead that has stopped being a reject. Derived in render, so no effect is needed.
  const eligibleKey = useMemo(() => eligible.map((r) => r.id).join(','), [eligible]);
  const [picked, setPicked] = useState<{ key: string; choices: Map<string, Choice> } | null>(null);
  const choices = picked?.key === eligibleKey ? picked.choices : new Map<string, Choice>();
  const choiceOf = (id: string): Choice => choices.get(id) ?? 'DEAD';
  const setChoices = (next: Map<string, Choice>) => setPicked({ key: eligibleKey, choices: next });

  if (eligible.length === 0) return null;

  const dead = eligible.filter((r) => choiceOf(r.id) === 'DEAD');
  const keep = eligible.filter((r) => choiceOf(r.id) === 'KEEP');
  const later = eligible.length - dead.length - keep.length;
  const setOne = (id: string, c: Choice) => setChoices(new Map(choices).set(id, c));
  const setAll = (c: Choice) => setChoices(new Map(eligible.map((r) => [r.id, c])));

  const confirm = async () => {
    setBusy(true);
    const res = await markListRejectsDead(dead.map((r) => r.id), operatorId);
    const kept = await keepLeads(keep.map((r) => r.id), operatorId);
    setBusy(false);
    setOpen(false);
    const skipped = res.skipped + kept.skipped;
    const failed = res.failed + kept.failed;
    onDone(`Marked ${res.marked} lead${res.marked === 1 ? '' : 's'} dead`
      + `; kept ${kept.kept}`
      + (later ? `; ${later} left for later` : '')
      + (skipped ? `; ${skipped} skipped (no longer rejected or now being worked)` : '')
      + (failed ? `; ${failed} could not be changed` : '') + '.');
  };

  return (
    <>
      <div className="notice warn list-cleanup" role="status" data-testid="list-cleanup-banner">
        <strong>{eligible.length} lead{eligible.length === 1 ? '' : 's'} your lists say are no longer good</strong>
        {' — '}{byReason.map(([reason, n]) => `${reason} (${n})`).join(' · ')}
        <button className="btn danger small" style={{ marginLeft: 10 }} onClick={() => setOpen(true)}>
          Review: keep or mark dead
        </button>
      </div>
      {open && (
        <Modal title={`Review ${eligible.length} lead${eligible.length === 1 ? '' : 's'}`} onClose={() => setOpen(false)}>
          <p className="small muted">
            Decide each lead. <strong>Dead</strong> marks it dead with the reason its list gave.{' '}
            <strong>Keep</strong> keeps it: it leaves this review and goes back into Calls, and it only comes
            back here if a newer list reports something different. <strong>Later</strong> leaves it exactly
            where it is. Every change is recorded on the lead's timeline, and a dead lead can be moved back
            to any stage from its page.
          </p>
          <div className="row" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
            <span className="small" data-testid="cleanup-tally">
              <strong data-testid="cleanup-dead-count">{dead.length}</strong> dead · <strong data-testid="cleanup-keep-count">{keep.length}</strong> keep · <strong>{later}</strong> later
            </span>
            <button className="btn small" onClick={() => setAll('DEAD')}>All dead</button>
            <button className="btn small" onClick={() => setAll('KEEP')}>All keep</button>
            <button className="btn small" onClick={() => setAll('LATER')}>All later</button>
          </div>
          <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
            <table className="data">
              <thead><tr><th>Decision</th><th>Property</th><th>Stage</th><th>Dead reason</th><th>Why</th></tr></thead>
              <tbody>
                {eligible.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="seg" role="radiogroup" aria-label={`Decision for ${r.address1}`} style={{ display: 'flex', gap: 2 }}>
                        {CHOICES.map((c) => (
                          <button key={c.value} type="button" role="radio" aria-checked={choiceOf(r.id) === c.value}
                            className={`btn small ${choiceOf(r.id) === c.value ? (c.value === 'DEAD' ? 'danger' : c.value === 'KEEP' ? 'primary' : 'active') : ''}`}
                            onClick={() => setOne(r.id, c.value)}>{c.label}</button>
                        ))}
                      </div>
                    </td>
                    <td>{r.address1}{r.unit ? `, ${r.unit}` : ''}<div className="small muted">{r.city}</div></td>
                    <td className="small">{STAGE_LABELS[r.pipelineStage]}</td>
                    <td className="small">{r.leadVerdict!.suggestedDeadReason}</td>
                    <td className="small muted">{r.leadVerdict!.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {worked.length > 0 && (
            <p className="small" style={{ marginTop: 8 }}>
              Left alone: {worked.length} rejected lead{worked.length === 1 ? ' is' : 's are'} already being worked
              ({worked.map((r) => r.address1).slice(0, 5).join(', ')}{worked.length > 5 ? '…' : ''}). Review those by hand.
            </p>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy || (dead.length === 0 && keep.length === 0)} onClick={() => void confirm()}>
              {busy ? 'Saving…' : `Apply — ${dead.length} dead, ${keep.length} kept`}
            </button>
            <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}
