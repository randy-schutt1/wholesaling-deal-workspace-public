// The workspace header: who and where, then the things the operator does about it — the
// action buttons and, directly beneath them, the next action those buttons serve.
//
// The stage <select> carries the same phase colour as the tracker below it and the Pipeline
// board elsewhere, driven by one map (STAGE_PHASE). Changing it here repaints the tracker in
// the same render and writes the property record — the three can never disagree.

import { useEffect, useRef, useState } from 'react';
import type { ContactRole, FollowUpTask, Operator, Property, Stage } from '../../../domain/types';
import { CONTACT_ROLE_LABELS } from '../../../domain/propertyList';
import {
  ALL_STAGES, STAGE_LABELS, STAGE_PHASE, V2_PLACEHOLDER_STAGES,
} from '../../../domain/stages';
import { propertyFullAddress } from '../../../domain/factories';
import { Popover } from '../../../components/Popover';
import { OpenListingButton } from '../../../components/ui';
import { useBlobUrls, useQuery } from '../../../app/hooks';
import { photosForProperty } from '../../../services/photoService';
import { fetchStreetViewPhoto, streetViewConfigured } from '../../../services/streetViewService';
import type { ListNeighbours } from '../listContext';
import TasksCard from './TasksCard';
import { ForeclosureClockBadge } from './ForeclosureClock';
import { FavoriteStar } from '../../../components/FavoriteStar';

export interface HeaderActions {
  onEditProperty: () => void;
  onSendEmail: () => void;
  onCall: () => void;
  onScheduleFollowUp: () => void;
  onViewHistory: () => void;
  onClassifyStrategy: () => void;
  onMarkDead: () => void;
  onSetDnc: () => void;
  onDeleteProperty: () => void;
  onOpenPhotos: () => void;
  onRunAnalysis: () => void;
}

export default function PropertyHeader({
  property, ownerName, ownerRole, tasks, operators, operatorId, onBack, onStageChange, onCompleteTask,
  onViewTasks, neighbours, onGoToProperty, actions, callDisabled,
}: {
  property: Property;
  ownerName: string;
  /**
   * What that person actually is to this property. A listing captured from a portal names an
   * AGENT and no seller, and calling them "Owner" on the screen you dial from is simply wrong
   * — so the chip says which of the two it is holding.
   */
  ownerRole: ContactRole | '';
  operatorId: string;
  /** Where this property sits in the operator's list, for the breadcrumb's ‹ › buttons. */
  neighbours: ListNeighbours;
  onGoToProperty: (propertyId: string) => void;
  /** Every task on the property; the card filters and orders them itself. */
  tasks: FollowUpTask[];
  operators: Operator[];
  onBack: () => void;
  onStageChange: (stage: Stage) => void;
  onCompleteTask: (task: FollowUpTask) => void;
  onViewTasks: () => void;
  actions: HeaderActions;
  callDisabled: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const areaLine = [property.city, property.state].filter(Boolean).join(', ')
    + (property.zip ? ` ${property.zip}` : '');

  return (
    <header className="wk-header">
      <div className="wk-breadcrumb-row">
        <nav className="wk-breadcrumb" aria-label="Breadcrumb">
          <button className="link-btn" onClick={onBack}>Properties</button>
          <span aria-hidden="true"> / </span>
          <span className="wk-breadcrumb-current">{property.address1 || '(no address)'}</span>
        </nav>
        {/* Walking a list is the common case, and the pair at the foot of the page is a whole
            workspace away by the time you have decided to move on. Same neighbours object as
            that one, so the two can never point at different properties. */}
        {neighbours.position > 0 && (
          <div className="wk-walk">
            <button className="btn small" disabled={!neighbours.previousId}
              aria-label="Previous property in your list"
              title={neighbours.previousId ? 'Previous property in your list' : 'You are at the start of the list'}
              onClick={() => neighbours.previousId && onGoToProperty(neighbours.previousId)}>‹</button>
            <span className="wk-walk-count small muted">
              {neighbours.position} of {neighbours.total}
            </span>
            <button className="btn small" disabled={!neighbours.nextId}
              aria-label="Next property in your list"
              title={neighbours.nextId ? 'Next property in your list' : 'You are at the end of the list'}
              onClick={() => neighbours.nextId && onGoToProperty(neighbours.nextId)}>›</button>
          </div>
        )}
      </div>

      <div className="wk-header-main">
        {/* Address, then stage, in one column — so the stage row rises into the space
            beside the next-action card instead of waiting below the taller of the two. */}
        <div className="wk-header-lead">
          <div className="wk-header-id">
          <CoverPhoto property={property} operatorId={operatorId} onOpen={actions.onOpenPhotos}
            alt={propertyFullAddress(property)} />

          <div className="wk-identity">
            {/* One heading, two lines: the street address large and the locality beneath it.
                Keeping them inside the same <h1> means the page's accessible heading names the
                whole property — "12 Manual Way, Demoville, FL 01234" — rather than a street
                name that could belong to any of four ZIPs. */}
            {/* The star sits beside the address rather than below it: it is a mark ON this
                property, and in the chips row underneath it reads as one more fact about the
                record instead of the operator's verdict on it. */}
            <div className="wk-title-row">
              <h1>
                <span className="wk-street">
                  {property.address1 || '(no address)'}{property.unit ? `, ${property.unit}` : ''}
                </span>
                <span className="wk-area">{areaLine || '—'}</span>
              </h1>
              <FavoriteStar propertyId={property.id} favorite={!!property.favoritedAt}
                label={property.address1} size={22} className="wk-fav" />
            </div>
            <div className="wk-chips">
              <Chip
                icon="◔"
                label={ownerRole ? CONTACT_ROLE_LABELS[ownerRole] : 'Owner'}
                value={ownerName || 'Unknown'}
              />
              <Chip icon="▤" label="APN" value={property.apn || '—'} mono />
              <Chip icon="⇱" label="Source" value={property.source || '—'} />
              <ForeclosureClockBadge propertyId={property.id} />
              {property.doNotContact && <span className="badge dead">DO NOT CONTACT</span>}
              {property.propertyType === 'LAND' && (
                <span className="badge estimated">LAND — house analysis blocked</span>
              )}
            </div>
          </div>
          </div>

          <div className="wk-header-state">
            <label className="wk-state-field">
              <span className="wk-state-label">Pipeline Stage</span>
              <select
                aria-label="Pipeline stage"
                className={`stage-select phase-${STAGE_PHASE[property.stage]}`}
                value={property.stage}
                onChange={(e) => onStageChange(e.target.value as Stage)}
              >
                {ALL_STAGES.map((s) => (
                  <option key={s} value={s} disabled={V2_PLACEHOLDER_STAGES.includes(s)}>
                    {STAGE_LABELS[s]}{V2_PLACEHOLDER_STAGES.includes(s) ? ' — V2 placeholder' : ''}
                  </option>
                ))}
              </select>
            </label>
            {/* No "Next Follow-Up" field: the next-action card beside this row shows the same
                due date, and scheduling one is reachable from that card's + Add Task and from
                its empty state. Two controls for one date is how they drift apart. */}
            <span className={`badge neutral priority-${property.priority}`}>{property.priority}</span>
            {property.stage === 'DEAD' && property.deadReason && (
              <span className="badge dead">Dead: {property.deadReason}</span>
            )}
          </div>
        </div>

        {/* The actions and the work they lead to, in one column. The band under the buttons
            was empty on every tab, and the next action is the thing the operator reads
            straight after deciding whether to call — so it lives there rather than at the
            bottom of the right-hand column, a scroll away from the button that starts it. */}
        <div className="wk-header-side">
          <div className="wk-header-actions">
            <OpenListingButton url={property.listingUrl} compact />
            <button className="btn" onClick={actions.onSendEmail} disabled={property.doNotContact}>
              ✉ Send Email
            </button>
            {/* The header's primary. Calling is the work; editing the record is maintenance. */}
            <button className="btn amber icon-btn" aria-label="Start a call" title={callDisabled ? 'Suppressed: do-not-contact' : 'Start a call'}
              disabled={callDisabled} onClick={actions.onCall}>☎</button>
            <span className="popover-anchor">
              <button className="btn icon-btn" aria-label="More actions" aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}>⋯</button>
              <Popover open={menuOpen} onClose={() => setMenuOpen(false)} label="Property actions">
                <MenuItem onClick={() => { setMenuOpen(false); actions.onEditProperty(); }}>Edit property details…</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onRunAnalysis(); }}>Run offer analysis</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onClassifyStrategy(); }}>Deal strategy</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onScheduleFollowUp(); }}>Schedule follow-up</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onOpenPhotos(); }}>Photos</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onViewHistory(); }}>View history</MenuItem>
                <MenuItem onClick={() => { setMenuOpen(false); actions.onMarkDead(); }} danger>Mark dead…</MenuItem>
                {!property.doNotContact && (
                  <MenuItem onClick={() => { setMenuOpen(false); actions.onSetDnc(); }} danger>Set do-not-contact…</MenuItem>
                )}
                {/* Last item in the menu, and the only irreversible one. */}
                <MenuItem onClick={() => { setMenuOpen(false); actions.onDeleteProperty(); }} danger>
                  Delete property…
                </MenuItem>
              </Popover>
            </span>
          </div>

          <TasksCard
            tasks={tasks}
            operators={operators}
            priority={property.priority}
            callDisabled={callDisabled}
            onStartCall={actions.onCall}
            onComplete={onCompleteTask}
            onAdd={actions.onScheduleFollowUp}
            onViewAll={onViewTasks}
          />
        </div>
      </div>
    </header>
  );
}

function Chip({ icon, label, value, mono }: { icon: string; label: string; value: string; mono?: boolean }) {
  return (
    <span className="wk-chip" title={`${label}: ${value}`}>
      <span aria-hidden="true" className="wk-chip-icon">{icon}</span>
      <span className="wk-chip-label">{label}:</span>
      <span className={mono ? 'mono' : undefined}>{value}</span>
    </span>
  );
}

function MenuItem({ children, onClick, danger }: {
  children: React.ReactNode; onClick: () => void; danger?: boolean;
}) {
  return (
    <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * The property's cover photo.
 *
 * With no photo of its own and a Google key configured, one Street View image is fetched for
 * this property and stored — once, on the property the operator actually opened, never across
 * the list. Everything about that is deliberate: it is what keeps a workspace of hundreds of
 * imported leads from becoming hundreds of billed requests on one page load.
 *
 * With no key, this is exactly the placeholder it always was.
 */
function CoverPhoto({ property, operatorId, onOpen, alt }: {
  property: Property; operatorId: string; onOpen: () => void; alt: string;
}) {
  const { data: photos } = useQuery(() => photosForProperty(property.id), [property.id], ['propertyPhotos']);
  const cover = photos?.find((p) => p.isCover) ?? photos?.[0];
  const [url] = useBlobUrls([cover?.thumbnail]);
  const [fetching, setFetching] = useState(false);
  const tried = useRef('');

  useEffect(() => {
    // `photos` undefined means the query has not answered yet — fetching then would race the
    // answer and could add a second photo to a property that already has one.
    if (!photos || photos.length > 0 || !streetViewConfigured()) return;
    if (tried.current === property.id) return;
    tried.current = property.id;
    setFetching(true);
    void fetchStreetViewPhoto(property, operatorId)
      .finally(() => setFetching(false));
  }, [photos, property, operatorId]);

  return (
    <button type="button" className="cover-thumb wk-cover" onClick={onOpen}
      aria-label={cover ? 'Open the property photos' : 'Add property photos'}>
      {cover && url
        ? <img src={url} alt={cover.caption || alt} />
        : <span className="wk-cover-empty" aria-hidden="true">{fetching ? '…' : '🏚'}</span>}
    </button>
  );
}
