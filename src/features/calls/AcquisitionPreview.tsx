import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { PREVIEW_GROUPS, PREVIEW_SCENARIOS, previewData, type PreviewGroup, type PreviewLead, type PreviewScenario } from './acquisitionPreviewData';
import './acquisition-preview.css';

type Outcome = 'No Answer' | 'Voicemail' | 'Connected' | 'Callback' | 'Interested' | 'Wrong Number' | 'DNC';
type Filter = 'ALL' | PreviewGroup | 'OVERFLOW';
const OUTCOMES: Outcome[] = ['No Answer', 'Voicemail', 'Connected', 'Callback', 'Interested', 'Wrong Number', 'DNC'];

/** Phase 3, in the existing WDW shell. State is discarded on reload; never dials or saves a lead. */
export default function AcquisitionPreview() {
  const [scenario, setScenario] = useState<PreviewScenario>('NORMAL');
  return <AcquisitionSample key={scenario} scenario={scenario} onScenario={setScenario} />;
}

function AcquisitionSample({ scenario, onScenario }: { scenario: PreviewScenario; onScenario: (s: PreviewScenario) => void }) {
  const sample = previewData(scenario);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [selectedId, setSelectedId] = useState(sample.leads[0]?.id ?? '');
  const [loggedIds, setLoggedIds] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [notes, setNotes] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('No Answer');
  const [callbackAt, setCallbackAt] = useState('2026-10-09T18:00');
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeReviewed, setIntakeReviewed] = useState(false);
  const [intakeImported, setIntakeImported] = useState(false);
  const [releaseDone, setReleaseDone] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [reviewChoice, setReviewChoice] = useState('Nurture in 30 days');
  const [reviewAt, setReviewAt] = useState('2026-11-02T09:00');
  const [notice, setNotice] = useState('');
  const sampleReleaseSize = 20 - sample.released;
  const extraFresh: PreviewLead[] = releaseDone ? previewData('OVERFLOW').leads.filter((lead) => lead.group === 'FRESH').slice(0, sampleReleaseSize).map((lead, index) => ({
    ...lead, id: `BATCH-${lead.id}`, name: `Batch seller · sample ${index + 1}`, address: `${700 + index} Example Avenue`, phone: `561-555-${String(180 + index).padStart(4, '0')}`,
  })) : [];
  const allLeads = [...sample.leads, ...extraFresh];
  const remaining = allLeads.filter((lead) => !loggedIds.includes(lead.id));
  const completed = sample.completed + loggedIds.length;
  const plan = remaining.slice(0, Math.max(0, 100 - completed));
  const overflow = remaining.slice(plan.length);
  const visible = filter === 'ALL' ? plan : filter === 'OVERFLOW' ? overflow : plan.filter((lead) => lead.group === filter);
  const selected = remaining.find((lead) => lead.id === selectedId) ?? visible[0];
  const freshWorked = sample.firstAttempts + allLeads.filter((lead) => lead.group === 'FRESH' && loggedIds.includes(lead.id)).length;
  const followUps = remaining.filter((lead) => !['FRESH', 'FSBO'].includes(lead.group)).length;
  const dateLabel = scenario === 'OFF_DAY' ? 'Sunday, October 4 · 10:00 AM ET' : 'Saturday, October 3 · 10:00 AM ET';
  const customNext = ['Connected', 'Callback', 'Interested'].includes(outcome);
  const nextLabel = customNext ? `${callbackAt.replace('T', ' at ')} ET · ${outcome === 'Callback' ? 'Seller-requested callback' : 'Custom follow-up'}`
    : outcome === 'DNC' ? 'Suppress outreach; preserve property and history'
      : outcome === 'Wrong Number' ? 'Research alternate contact; keep this number out of rotation'
        : selected?.next ?? '';
  const validCallback = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(callbackAt) && callbackAt > (scenario === 'OFF_DAY' ? '2026-10-04T10:00' : '2026-10-03T10:00');
  const reviewNeedsDate = !['Sold', 'Invalid', 'DNC'].includes(reviewChoice);
  const validReview = reviewAt > (scenario === 'OFF_DAY' ? '2026-10-04T10:00' : '2026-10-03T10:00');
  const inventoryRemaining = sample.inventory + (intakeImported ? 27 : 0) - extraFresh.length;
  const inventoryDays = Math.ceil(inventoryRemaining / 20);
  const exhaustion = new Date('2026-10-03T12:00:00Z');
  for (let remainingDays = inventoryDays; remainingDays > 0;) {
    exhaustion.setUTCDate(exhaustion.getUTCDate() + 1);
    if (exhaustion.getUTCDay() !== 0) remainingDays--;
  }
  const chooseFilter = (value: Filter) => {
    setFilter(value);
    const matches = value === 'ALL' ? plan : value === 'OVERFLOW' ? overflow : plan.filter((lead) => lead.group === value);
    setSelectedId(matches[0]?.id ?? '');
  };
  const logPreview = () => {
    if (!selected || (customNext && !validCallback)) return;
    setNotice(`Sample logged: ${selected.name} · ${outcome}. Next: ${nextLabel}.${notes ? ` Note: ${notes}` : ''}`);
    setLoggedIds([...loggedIds, selected.id]);
    const next = visible.find((lead) => lead.id !== selected.id);
    setSelectedId(next?.id ?? '');
    setNotes('');
    setOutcome('No Answer');
    setPaused(false);
    if (!next) setRunning(false);
  };

  return <div className="content acquisition-preview">
    <div className="notice info acq-preview-label"><strong>Design preview · fictional sample data.</strong> Explore the proposed workflow. Preview actions reset on reload. <a href="#/calls">Return to operating Calls</a></div>
    <PageHeader title="Today" subtitle="Acquisitions" actions={<>
      <label className="acq-scenario">Preview scenario
        <select aria-label="Preview scenario" value={scenario} disabled={running} onChange={(event) => onScenario(event.target.value as PreviewScenario)}>
          {PREVIEW_SCENARIOS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </label>
      <button className="btn" disabled={running} onClick={() => setIntakeOpen(!intakeOpen)}>Batch intake</button>
    </>} />
    <div className="acq-dayline"><span>{dateLabel}</span><span>Working days: Mon–Sat · Floor 50 · Target 75 · Maximum 100</span></div>

    {notice && <div className="notice ok" role="status">{notice}</div>}
    {overflow.length > 0 && <div className="notice warn acq-capacity" role="status">
      <div><strong>{remaining.length} calls due · {overflow.length} exceed today’s capacity</strong><p>100 planned. Seller commitments come first; overflow retains its original due date.</p></div>
      <button className="btn small" disabled={running} onClick={() => chooseFilter('OVERFLOW')}>See overflow ({overflow.length})</button>
    </div>}
    {scenario === 'SHORTAGE' && completed + remaining.length < 50 && <div className="notice warn" role="status"><strong>{completed + remaining.length} appropriate calls · {50 - completed - remaining.length} below the daily floor.</strong> Add verified supplemental Zillow FSBO leads through the existing extension. The sample pool has only 6 fresh leads.</div>}
    {scenario === 'OFF_DAY' && <div className="notice info">Off day: no automatic fresh release or cold cadence. One promised seller callback remains due.</div>}

    <section className="acq-metrics" aria-label="Daily activity">
      <div className="card acq-progress"><span className="acq-eyebrow">CALLS COMPLETED</span><strong>{completed}<small> / 75</small></strong>
        <progress aria-label="Calls completed toward target" max={75} value={Math.min(completed, 75)} />
        <span className="small muted">{plan.length} ready now{sample.waiting ? ` · ${sample.waiting} waiting for their time` : ''}</span>
      </div>
      <Metric label="Fresh first attempts" value={`${freshWorked} / 20`} hint={`${sample.released + extraFresh.length} released today · separate from total calls`} />
      <Metric label="Follow-ups due" value={String(followUps)} hint="Seller promises + spaced cold attempts" />
      <Metric label="Needs attention" value={String(reviewed ? 4 : 5)} hint={`3 no next action · ${reviewed ? 1 : 2} lifecycle reviews`} />
    </section>

    {intakeOpen && <section className="card acq-intake" aria-label="Lead Zolo batch intake">
      <div className="row between"><div><span className="acq-eyebrow">LEADS ENTER ONCE</span><h3>Lead Zolo → WDW inventory → 20 fresh leads</h3></div><button className="btn small" onClick={() => setIntakeOpen(false)}>Close intake</button></div>
      <ol className="acq-intake-steps"><li><strong>Export</strong><span>Claimed Lead Zolo leads as CSV. Export format still needs verification.</span></li><li><strong>Review once</strong><span>Map seller, phones, provider ID, address, received date and Club type.</span></li><li><strong>Import inventory</strong><span>Deduplicate and preserve opt-outs. Bulk arrival does not mean call them all today.</span></li><li><strong>Release 20</strong><span>Only eligible inventory enters Fresh. Enrich a Zillow profile when it helps the call.</span></li></ol>
      <div className="acq-import-review">
        <div><strong>{intakeReviewed ? '27' : '—'}</strong><span>new eligible</span></div><div><strong>{intakeReviewed ? '3' : '—'}</strong><span>existing matches</span></div><div><strong>{intakeReviewed ? '2' : '—'}</strong><span>blocked / review</span></div>
        <button className="btn" disabled={intakeReviewed} onClick={() => setIntakeReviewed(true)}>Preview sample CSV</button>
        <button className="btn primary" disabled={!intakeReviewed || intakeImported} onClick={() => { setIntakeImported(true); setNotice('Sample intake accepted: 27 eligible in inventory, 3 matched, 2 held. No CRM records were written.'); }}>{intakeImported ? 'Sample batch accepted' : 'Accept sample batch'}</button>
      </div>
      {intakeReviewed && <p className="small muted">Sample review: 1 explicit opt-out stays suppressed; 1 missing usable phone needs research. Existing records retain notes, stage, tasks and source history.</p>}
      {intakeImported && <div className="notice info">{sample.released >= 20 ? 'Today’s 20 are already released. The 27 new leads wait in inventory for future days.' : releaseDone ? `${sampleReleaseSize} sample leads joined Fresh to reach today’s 20. Repeated release is disabled in this preview.` : '27 sample leads are waiting in inventory.'}
        {sample.released < 20 && <button className="btn small" disabled={releaseDone || scenario === 'OFF_DAY'} onClick={() => { setReleaseDone(true); setNotice(`Sample release: ${sampleReleaseSize} allocated to reach today’s target of 20. This illustrates the intake handoff; the operational release service is not installed.`); }}>Release {sampleReleaseSize} in sample</button>}
      </div>}
    </section>}

    <div className="acq-workspace">
      <section className="card acq-queue" aria-label="Today's acquisition queue">
        <div className="row between"><h3>Today’s queue</h3><span className="small muted">{plan.length} in plan · {overflow.length} overflow</span></div>
        <div className="acq-filters" aria-label="Queue categories">
          <button aria-pressed={filter === 'ALL'} disabled={running} onClick={() => chooseFilter('ALL')}>All <b>{plan.length}</b></button>
          {PREVIEW_GROUPS.filter(({ id }) => remaining.some((lead) => lead.group === id)).map(({ id, label }) => <button key={id} aria-pressed={filter === id} disabled={running} onClick={() => chooseFilter(id)}>{label} <b>{plan.filter((lead) => lead.group === id).length}</b></button>)}
          {!!overflow.length && <button aria-pressed={filter === 'OVERFLOW'} disabled={running} onClick={() => chooseFilter('OVERFLOW')}>Overflow <b>{overflow.length}</b></button>}
        </div>
        {visible.length ? <ul className="acq-leads">
          {visible.map((lead) => <li key={lead.id}><button className={selected?.id === lead.id ? 'selected' : ''} disabled={running} onClick={() => setSelectedId(lead.id)} aria-pressed={selected?.id === lead.id}>
            <span className={`acq-tier acq-tier-${lead.group.toLowerCase()}`}>{PREVIEW_GROUPS.find((group) => group.id === lead.group)?.short}</span>
            <span className="acq-lead-text"><strong>{lead.name}</strong><span>{lead.address} · {lead.source}</span><small>Attempt {lead.attempt} · Day {lead.age} · {lead.reason}</small></span>
            <span aria-hidden="true">›</span>
          </button></li>)}
        </ul> : <div className="acq-empty"><h3>{scenario === 'COMPLETE' || completed >= 75 ? 'Today’s calling block complete' : filter !== 'ALL' ? 'No planned calls in this category' : 'No appropriate calls ready now'}</h3><p>{scenario === 'EMPTY' ? 'Fresh inventory is exhausted. Check future commitments or add verified supplemental leads.' : 'Check waiting callbacks and next-action exceptions before leaving.'}</p></div>}
        {sample.waiting > 0 && <details className="acq-waiting"><summary>{sample.waiting} waiting until their requested time</summary><p><strong>Sample seller callback · 6:00 PM ET</strong><br />Visible today; held out of Start Calling at 10:00 AM.</p><p className="small muted">2 other callbacks are due at 1:00 PM and 4:30 PM. Priority never bypasses the requested time.</p></details>}
        <details className="acq-waiting"><summary>4 excluded from calling</summary><p>2 DNC / opt-out · 1 invalid number · 1 duplicate phone obligation. Exclusions stay inspectable and do not count toward the floor.</p></details>
      </section>

      <div className="acq-right">
        <section className="card acq-next" aria-label="Next call">
          <div className="row between"><span className="acq-eyebrow">{running ? paused ? 'SAMPLE CALL PAUSED' : 'SAMPLE CALL IN PROGRESS' : filter === 'OVERFLOW' ? 'OVERFLOW REVIEW' : 'NEXT CALL'}</span><span className="badge neutral">Sample</span></div>
          {selected ? <>
            <h2>{selected.name}</h2><p className="acq-address">{selected.address} · Example City, FL</p>
            <div className="row"><span className="badge stage">{selected.source}</span><span className="badge neutral">Attempt {selected.attempt}</span><span className="badge neutral">Day {selected.age} of 30</span></div>
            <div className="acq-why"><strong>Why this lead?</strong><p>{selected.reason}</p></div>
            <div className="acq-previous"><span className="acq-eyebrow">PREVIOUS INTERACTION</span><p>{selected.previous}</p></div>
            {!running ? <button className="btn primary acq-start" disabled={filter === 'OVERFLOW'} onClick={() => { setRunning(true); setNotice('Sample call opened. Choose an outcome and inspect the next action.'); }}>Start Calling · sample</button>
              : <>
                <div className="notice info small">Simulated call · {selected.phone}. No phone hand-off.</div>
                <label className="acq-notes">Concise notes<textarea aria-label="Sample call notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="What changed? What did the seller ask for?" rows={3} /></label>
                <div className="acq-outcomes" role="group" aria-label="Sample call outcome">{OUTCOMES.map((value) => <button className={`btn small${value === outcome ? ' primary' : ''}`} key={value} aria-pressed={value === outcome} onClick={() => setOutcome(value)}>{value}</button>)}</div>
                {customNext && <label className="acq-callback">{outcome === 'Callback' ? 'Seller-requested callback' : 'Next follow-up'} · America/New_York<input aria-label="Sample callback date and time" type="datetime-local" min={scenario === 'OFF_DAY' ? '2026-10-04T10:01' : '2026-10-03T10:01'} value={callbackAt} onChange={(event) => setCallbackAt(event.target.value)} /></label>}
                {customNext && !validCallback && <p className="small acq-error" role="alert">Choose a date and time after the sample’s current time.</p>}
                <div className="acq-next-action"><span className="acq-eyebrow">NEXT ACTION</span><p>{nextLabel}</p>{customNext && <small>Custom follow-up takes over from the generic cold cadence.</small>}</div>
                <div className="row"><button className="btn primary" disabled={paused || (customNext && !validCallback)} onClick={logPreview}>Preview log &amp; next</button><button className="btn" onClick={() => { setPaused(!paused); setNotice(paused ? 'Sample call resumed.' : 'Sample call paused. Notes and outcome remain on this lead.'); }}>{paused ? 'Resume' : 'Pause'}</button></div>
              </>}
            <details className="acq-waiting"><summary>Contact lifecycle &amp; activity</summary><Lifecycle lead={selected} /></details>
          </> : <div className="acq-empty"><h3>{completed >= 75 ? 'Target reached' : 'No next call'}</h3><p>{scenario === 'COMPLETE' ? 'Sample block: 75 calls · 19 conversations · 6 qualified sellers · 3 offers · 1 appointment. Tomorrow: 68 follow-ups plus a separate fresh-release plan.' : 'No call is added merely to reach the target.'}</p></div>}
        </section>

        <section className="card acq-inventory" aria-label="Zolo inventory"><div className="row between"><h3>Zolo inventory</h3><span className="badge neutral">Imported supply</span></div>
          <div className="acq-inventory-numbers"><div><strong>{inventoryRemaining}</strong><span>unreleased eligible</span></div><div><strong>{(scenario === 'EMPTY' ? 500 : 180) + extraFresh.length}</strong><span>released this month</span></div></div>
          <p className="small muted">Sample monthly plan: 500. At 20/day, {inventoryRemaining} remaining lasts {inventoryDays} working days. Today’s {sample.released + extraFresh.length} released are already outside inventory.</p>
          <div className="acq-inventory-pace"><span>24 working days after today</span><strong>{(inventoryRemaining / 24).toFixed(1)}/day to finish {inventoryRemaining}</strong><span>{inventoryRemaining ? `Fixed 20/day projects exhaustion ${exhaustion.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}` : 'No unreleased supply remains'}</span></div>
          <button className="btn small" disabled={running} onClick={() => setIntakeOpen(true)}>Bring in a Lead Zolo batch</button>
          <details className="acq-waiting"><summary>Proposed settings</summary><p>Fresh target: 20 · Working days: Mon–Sat<br />Cold sequence v1: 0 → 1 → 3 → 7 → 14 → 21 → 30<br />Daily floor: 50 · Target: 75 · Maximum: 100</p><p className="small muted">Settings will be editable in the operational integration. A changed sequence gets a new version; saved lead history keeps its original version.</p></details>
        </section>
      </div>
    </div>

    <div className="acq-bottom">
      <section className="card acq-cohorts" aria-label="Active-cycle workload"><div className="row between"><h3>Active-cycle workload</h3><span className="small muted">Sample scheduled work by age · not conversion</span></div>
        <div className="acq-cohort-bars">{[{ day: 0, count: 20 }, { day: 1, count: 17 }, { day: 3, count: 14 }, { day: 7, count: 13 }, { day: 14, count: 7 }, { day: 21, count: 5 }, { day: 30, count: reviewed ? 1 : 2 }].map(({ day, count }) => <div key={day}><strong>{count}</strong><div className="acq-cohort-track"><span style={{ height: `${count / 20 * 100}%` }} /></div><span>Day {day}</span></div>)}</div>
        <p className="small muted">Cold steps follow the saved sequence. Conversations move onto custom next actions. Day 30 prompts a decision.</p>
      </section>
      <section className="card acq-exceptions" aria-label="Next-action exceptions"><h3>Decisions that keep leads moving</h3><p><strong>3 sample leads have no next action.</strong> Reuse Today’s existing exception list to assign one dated task.</p>
        <details open><summary><strong>{reviewed ? 1 : 2} leads at Day 30 need a decision</strong></summary><p className="small">Sample seller · 7 attempts · no connection. Silence has not marked this lead dead.</p>
          <label>Lifecycle decision<select aria-label="Sample lifecycle decision" value={reviewChoice} onChange={(event) => { const choice = event.target.value; setReviewChoice(choice); setReviewAt(choice === 'Recycle in 60 days' ? '2026-12-02T09:00' : choice === 'Recycle in 90 days' ? '2027-01-01T09:00' : choice === 'Continue with a dated plan' ? '2026-10-09T09:00' : '2026-11-02T09:00'); }}>{['Nurture in 30 days', 'Recycle in 60 days', 'Recycle in 90 days', 'Continue with a dated plan', 'Sold', 'Invalid', 'DNC'].map((choice) => <option key={choice}>{choice}</option>)}</select></label>
          {reviewNeedsDate && <label>Next action · America/New_York<input aria-label="Sample lifecycle next action" type="datetime-local" value={reviewAt} onChange={(event) => setReviewAt(event.target.value)} /></label>}
          <button className="btn small" disabled={reviewed || (reviewNeedsDate && !validReview)} onClick={() => { setReviewed(true); setNotice(`Sample lifecycle reviewed: ${reviewChoice}${reviewNeedsDate ? ` · ${reviewAt.replace('T', ' at ')} ET` : ''}. History retained; no automatic dead disposition.`); }}>{reviewed ? 'Sample decision recorded' : 'Preview lifecycle decision'}</button>
        </details>
      </section>
    </div>
  </div>;
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <div className="card acq-metric"><span className="acq-eyebrow">{label}</span><strong>{value}</strong><span className="small muted">{hint}</span></div>;
}

function Lifecycle({ lead }: { lead: PreviewLead }) {
  return <div className="acq-lifecycle"><p><strong>Day {lead.age} of 30 · Attempt {lead.attempt}</strong><br />{lead.group === 'COLD' || lead.group === 'FRESH' ? 'Cold sequence v1' : 'Custom seller follow-up'} · Owner: acquisitions operator</p>
    <ol><li>Imported from {lead.source}; source receipt remains separate.</li><li>{lead.previous}</li><li>Today: {lead.reason}</li><li>Next action is shown before the outcome is logged.</li></ol><p className="small muted">In the finished integration this is the existing property activity feed and FollowUpTask history.</p>
  </div>;
}
