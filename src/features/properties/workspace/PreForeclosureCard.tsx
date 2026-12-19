/**
 * The pre-foreclosure card (D-132): the case and the money, as the list stated them.
 *
 * Everything here is read by `domain/preForeclosureFacts` from the lead sources — nothing is
 * stored. Money figures are the list's ESTIMATES and are badged that way; a status read from a
 * published notice says the docket was not checked. The card only renders for a property a
 * pre-foreclosure list actually spoke about.
 */

import type { ReactNode } from 'react';
import { EvidenceBadge } from '../../../components/ui';
import { formatCents } from '../../../domain/money';
import {
  factCents, factNumber, type PreForeclosureFacts, type StatedFact,
} from '../../../domain/preForeclosureFacts';
import { formatDate } from '../../../utils/util';

const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'reported', SALE_SCHEDULED: 'estimated', CALLABLE: 'reported',
  UNKNOWN_REQUIRES_REVIEW: 'unknown', BANKRUPTCY_OTHER_HOLD: 'unknown',
  DISMISSED: 'neutral', SOLD_AT_FORECLOSURE: 'neutral', RESOLVED_RELEASED: 'neutral',
};

const words = (v: string) => v.replace(/^\d+_/, '').replace(/_/g, ' ').toLowerCase();
const money = (f: StatedFact | undefined) => {
  const c = factCents(f);
  return c === null ? null : formatCents(c);
};
const day = (f: StatedFact | undefined) => (f ? formatDate(f.value) || f.value : null);

export default function PreForeclosureCard({ facts }: { facts: PreForeclosureFacts }) {
  const status = facts.status?.value.toUpperCase();
  const basis = facts.statusBasis?.value.toUpperCase();
  const minDays = factNumber(facts.filingAgeMinDays);
  const filing = facts.filingDate
    ? day(facts.filingDate)
    : minDays !== null
      ? `at least ${minDays} days ago${facts.filingLatestPossible ? ` (on or before ${day(facts.filingLatestPossible)})` : ''} — not verified`
      : null;
  const debtRange = facts.debtLow && facts.debtHigh ? `${money(facts.debtLow)} – ${money(facts.debtHigh)}` : null;
  const equityPct = factNumber(facts.equityPercent);
  const equityLow = factNumber(facts.equityPercentLow);
  const offerRange = facts.offerLow && facts.offerHigh ? `${money(facts.offerLow)} – ${money(facts.offerHigh)}` : null;
  const newest = Object.values(facts).filter(Boolean).sort((a, b) => b!.observedAt.localeCompare(a!.observedAt))[0];

  return (
    <section className="card pre-foreclosure-card" data-testid="pre-foreclosure-card">
      <div className="row between card-head">
        <h2>Foreclosure case</h2>
        {facts.priority && <span className="badge reported" title={facts.priorityRule?.value}>{words(facts.priority.value)}</span>}
      </div>

      <dl className="kf-list">
        {status && (
          <Row label="Status">
            <span className={`badge ${STATUS_TONE[status] ?? 'neutral'}`}>{words(status)}</span>
            {basis === 'CLERK_VERIFIED' && <span className="small muted"> docket verified</span>}
            {basis === 'PUBLISHED_NOTICE' && <span className="small muted"> from a published notice — docket not checked</span>}
          </Row>
        )}
        {facts.statusReason && <Text label="Why" value={facts.statusReason.value} />}
        {!status && facts.stage && <Text label="Stage" value={words(facts.stage.value)} />}
        {facts.plaintiff && <Text label="Plaintiff / lender" value={facts.plaintiff.value} />}
        {facts.defendants && <Text label="Defendants" value={facts.defendants.value} />}
        {facts.caseNumber && <Text label="Case" value={facts.caseNumber.value} mono />}
        {filing && <Text label="Filed" value={filing} />}
        {facts.firstNoticeDate && <Text label="First notice" value={day(facts.firstNoticeDate)!} />}
        {facts.judgmentDate && (
          <Text label="Judgment" value={`${day(facts.judgmentDate)}${money(facts.judgmentAmount) ? ` · ${money(facts.judgmentAmount)}` : ''}`} />
        )}
      </dl>

      {(facts.estimatedArv || facts.estimatedDebt || equityPct !== null || offerRange) && (
        <>
          <div className="row between" style={{ marginTop: 10 }}>
            <h3 className="small">The list’s numbers</h3>
            <EvidenceBadge status="ESTIMATED" />
          </div>
          <dl className="kf-list">
            {money(facts.estimatedArv) && (
              <Row label="Est. ARV">
                <span className="kf-value" title={facts.arvMethod?.value}>{money(facts.estimatedArv)}</span>
                {facts.arvConfidence && <span className="small muted"> {facts.arvConfidence.value.toLowerCase()} confidence</span>}
              </Row>
            )}
            {money(facts.estimatedDebt) && (
              <Row label="Est. debt">
                <span className="kf-value" title={facts.debtMethod?.value}>{money(facts.estimatedDebt)}</span>
                {debtRange && <span className="small muted"> range {debtRange}</span>}
              </Row>
            )}
            {equityPct !== null && (
              <Row label="Est. equity">
                <span className="kf-value">{equityPct}%</span>
                {equityLow !== null && <span className="small muted"> ({equityLow}% at the high debt)</span>}
              </Row>
            )}
            {offerRange && (
              <Row label="Prelim. contract range">
                <span className="kf-value">{offerRange}</span>
                {facts.offerCoversDebt?.value.toUpperCase() === 'NO' && <span className="small tone-danger"> below the estimated debt</span>}
              </Row>
            )}
          </dl>
          {facts.debtMethod && <p className="small muted">{facts.debtMethod.value}</p>}
        </>
      )}

      {(facts.coOwner || facts.homestead || facts.yearsOwned || facts.lastSaleDate) && (
        <dl className="kf-list" style={{ marginTop: 10 }}>
          {facts.coOwner && <Text label="Also on title" value={facts.coOwner.value} />}
          {facts.homestead && <Text label="Homestead" value={words(facts.homestead.value)} />}
          {facts.yearsOwned && <Text label="Owned" value={`${facts.yearsOwned.value} years`} />}
          {facts.lastSaleDate && (
            <Text label="Last sale" value={`${day(facts.lastSaleDate)}${money(facts.lastSalePrice) ? ` · ${money(facts.lastSalePrice)}` : ''}`} />
          )}
        </dl>
      )}

      {facts.manualReviewReason && (
        <p className="small" style={{ marginTop: 10 }}><strong>Check first:</strong> {facts.manualReviewReason.value}</p>
      )}
      {newest && (
        <p className="small muted" style={{ marginTop: 6 }}>
          Per {newest.sourceName}, observed {formatDate(newest.observedAt)}
          {facts.dataConfidence && ` · data confidence ${facts.dataConfidence.value.toLowerCase()}`}
        </p>
      )}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kf-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Short values sit beside their label; a sentence or a trustee's full name stacks under it. */
function Text({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  if (value.length > 32) {
    return (
      <div className="kf-row pf-long">
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    );
  }
  return <Row label={label}><span className={`kf-value${mono ? ' mono' : ''}`}>{value}</span></Row>;
}
