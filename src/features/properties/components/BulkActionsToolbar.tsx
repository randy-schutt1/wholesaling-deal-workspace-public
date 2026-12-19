/**
 * Contextual toolbar shown while rows are selected.
 *
 * Two of these actions are wired to the workspace's real services (move stage, export);
 * the rest are declared here and reported as not-yet-connected rather than silently doing
 * nothing. A toolbar button that appears to work and does not is worse than one that says
 * what it is.
 */

import { STAGE_LABELS, V1_ACTIVE_STAGES } from '../../../domain/stages';
import type { ListingKind, Stage } from '../../../domain/types';
import { LISTING_KINDS, LISTING_KIND_LABELS } from '../../../domain/propertyList';

export interface BulkActionsProps {
  count: number;
  onClear: () => void;
  onMoveStage: (stage: Stage) => void;
  onExport: () => void;
  onArchive: () => void;
  /** Actions whose backend does not exist yet; invoked with the action's label. */
  onUnavailable: (label: string) => void;
  onSetListingKind: (kind: ListingKind) => void;
  /** Put the selected leads into Calls, or take them out to the Calls backlog (D-139). */
  onAddToCalls: (when: 'today' | 'tomorrow') => void;
  onMoveToBacklog: () => void;
  /** Take them out of Calls and leave them on the property list (D-144). */
  onRemoveFromCalls: () => void;
  /** Keep leads their lists rejected (D-139). */
  onKeep: () => void;
  /** Star (or unstar) the selection as top prospects (D-148). */
  onFavorite: (favorite: boolean) => void;
  /** Mark the selection PPL, or add a source — previewed, then reported per lead (D-150). */
  onClassify: () => void;
  busy?: boolean;
}

const PLACEHOLDER_ACTIONS = ['Assign Follow-Up', 'Add Tag', 'Add to Campaign', 'Change Owner'];

export function BulkActionsToolbar({
  count, onClear, onMoveStage, onExport, onArchive, onUnavailable, onSetListingKind,
  onAddToCalls, onMoveToBacklog, onRemoveFromCalls, onKeep, onFavorite, onClassify, busy,
}: BulkActionsProps) {
  return (
    <div className="pp-bulk" role="region" aria-label="Bulk actions">
      <strong>{count.toLocaleString('en-US')} selected</strong>

      <select
        className="pp-select-inline" aria-label="Move selected to stage" value=""
        disabled={busy}
        onChange={(e) => {
          const value = e.target.value as Stage;
          if (value) onMoveStage(value);
          e.currentTarget.value = '';
        }}
      >
        <option value="">Move Stage…</option>
        {V1_ACTIVE_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
        {/* Dead is offered here too (owner, 2026-09-06): a list pull that turns out to be
            all taken or all the wrong type is closed in one pass. The page asks for the
            reason before anything changes — every dead record still carries one. */}
        <option value="DEAD">{STAGE_LABELS.DEAD}…</option>
      </select>

      {/* A list pulled from one rental source is all rentals; marking them one dialog at a
          time is how this field stays UNKNOWN forever (D-090). */}
      <select
        className="pp-select-inline" aria-label="Set sale or rent for selected" value=""
        disabled={busy}
        onChange={(e) => {
          const value = e.target.value as ListingKind;
          if (value) onSetListingKind(value);
          e.currentTarget.value = '';
        }}
      >
        <option value="">Sale or rent…</option>
        {LISTING_KINDS.map((k) => (
          <option key={k} value={k}>{LISTING_KIND_LABELS[k]}</option>
        ))}
      </select>

      {/* Today's queue, or tomorrow's list built ahead (D-144). Picks take places in the daily goal. */}
      <select
        className="pp-select-inline" aria-label="Add selected to Calls" value=""
        disabled={busy}
        onChange={(e) => {
          const value = e.target.value as 'today' | 'tomorrow' | '';
          if (value) onAddToCalls(value);
          e.currentTarget.value = '';
        }}
      >
        <option value="">Add to Calls…</option>
        <option value="today">Call today</option>
        <option value="tomorrow">Call tomorrow</option>
      </select>
      <button type="button" className="pp-btn" disabled={busy} onClick={onRemoveFromCalls}
        title="Out of today's Calls and off any day they were planned for">Remove from Calls</button>
      <button type="button" className="pp-btn" disabled={busy} onClick={onMoveToBacklog}>Move to Calls backlog</button>
      <button type="button" className="pp-btn" disabled={busy} onClick={onKeep}
        title="Keep leads their lists say are not a lead or need verifying">Keep leads</button>
      {/* A filtered list is usually the shortlist; starring it a row at a time is how the
          star stops being used at all (D-148). */}
      <button type="button" className="pp-btn" disabled={busy} onClick={() => onFavorite(true)}
        title="Star the selected properties as top prospects">★ Favorite</button>
      <button type="button" className="pp-btn" disabled={busy} onClick={() => onFavorite(false)}
        title="Remove the star from the selected properties">Unfavorite</button>
      <button type="button" className="pp-btn" disabled={busy} onClick={onClassify}
        title="Mark the selected leads as PPL, or add a source — previewed before anything is saved">Mark as PPL…</button>

      {PLACEHOLDER_ACTIONS.map((label) => (
        <button key={label} type="button" className="pp-btn" disabled={busy}
          onClick={() => onUnavailable(label)}>{label}</button>
      ))}

      <button type="button" className="pp-btn" disabled={busy} onClick={onExport}>Export Selected</button>
      <button type="button" className="pp-btn danger" disabled={busy} onClick={onArchive}>Archive…</button>

      <span className="pp-bulk-spacer" />
      <span className="pp-bulk-note">Selection persists across pages</span>
      <button type="button" className="pp-btn" onClick={onClear}>Clear selection</button>
    </div>
  );
}
