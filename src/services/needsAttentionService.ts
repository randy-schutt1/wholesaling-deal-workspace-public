/**
 * "Needs Attention" engine.
 *
 * The dashboard's product premise is that the operator should not have to interpret the
 * screen — the screen should say what needs doing. This module turns a snapshot into a
 * ranked list of signals. Today the rules are deterministic and few; the point of putting
 * them behind one function that consumes a `DashboardSnapshot` and emits `AttentionSignal[]`
 * is that a richer engine (scoring model, learned priorities, server-side rules) can replace
 * the body without any component changing.
 *
 * Rules implemented now:
 *   - overdue follow-up actions
 *   - leads with no next action at all
 *   - offers nearing expiration today
 *   - ranked opportunities whose analysis inputs are incomplete
 *   - pipeline stalls (a stage holding records while nothing moved into the next one)
 *   - buyer-side risk (deals past offer with no secured buyer behind them)
 */

import type { AttentionSignal, AttentionSeverity, DashboardSnapshot } from '../domain/dashboard';

const SEVERITY_RANK: Record<AttentionSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };

export function buildAttentionSignals(snapshot: DashboardSnapshot): AttentionSignal[] {
  const signals: AttentionSignal[] = [];

  const overdue = snapshot.followUp.buckets.find((b) => b.key === 'OVERDUE');
  if (overdue && overdue.count > 0) {
    signals.push({
      id: 'attn-overdue', kind: 'OVERDUE_ACTION', severity: 'CRITICAL',
      title: `${overdue.count} overdue follow-up${overdue.count === 1 ? '' : 's'}`,
      detail: overdue.detail, propertyId: '', href: overdue.href, weight: 100,
    });
  }

  const noNext = snapshot.followUp.buckets.find((b) => b.key === 'NO_NEXT_ACTION');
  if (noNext && noNext.count > 0) {
    signals.push({
      id: 'attn-no-next', kind: 'MISSING_NEXT_ACTION', severity: 'WARNING',
      title: `${noNext.count} lead${noNext.count === 1 ? '' : 's'} with no next action`,
      detail: 'A lead with no scheduled next step is the most common way a deal is lost.',
      propertyId: '', href: noNext.href, weight: 80,
    });
  }

  for (const p of snapshot.priorities.filter((x) => x.kind === 'OFFER_EXPIRING')) {
    signals.push({
      id: `attn-offer-${p.id}`, kind: 'OFFER_EXPIRING', severity: 'CRITICAL',
      title: p.title, detail: `${p.subtitle} — expires ${p.timeLabel}.`,
      propertyId: p.propertyId, href: p.href, weight: 95,
    });
  }

  for (const o of snapshot.opportunities) {
    if (!o.score.provisional && o.estimatedOfferCents !== null) continue;
    const missing = o.score.factors.find((f) => f.key === 'completeness');
    signals.push({
      id: `attn-analysis-${o.propertyId}`, kind: 'MISSING_ANALYSIS', severity: 'WARNING',
      title: `${o.address1} is ranked without complete analysis`,
      detail: missing?.detail ?? 'Analysis inputs are incomplete.',
      propertyId: o.propertyId, href: `/properties/${o.propertyId}?tab=analysis`, weight: 60,
    });
  }

  // A stage holding records while the next stage is empty is where the pipeline is stuck.
  const stages = snapshot.pipeline.stages;
  for (let i = 0; i < stages.length - 1; i++) {
    const here = stages[i];
    const next = stages[i + 1];
    if (here.count >= 5 && next.count === 0) {
      signals.push({
        id: `attn-stall-${here.key}`, kind: 'STALLED', severity: 'INFO',
        title: `${here.count} records sitting in ${here.label}`,
        detail: `Nothing has reached ${next.label}. This is where the pipeline is narrowing.`,
        propertyId: '', href: `/pipeline?stage=${here.key}`, weight: 40,
      });
    }
  }

  const offersOut = stages.find((s) => s.key === 'OFFERS_MADE')?.count ?? 0;
  const buyers = stages.find((s) => s.key === 'BUYER_SECURED')?.count ?? 0;
  const underContract = stages.find((s) => s.key === 'UNDER_CONTRACT')?.count ?? 0;
  if (underContract > buyers) {
    signals.push({
      id: 'attn-buyer-risk', kind: 'BUYER_RISK', severity: 'WARNING',
      title: `${underContract - buyers} contract${underContract - buyers === 1 ? '' : 's'} without a secured buyer`,
      detail: 'Assignment risk: work the buyers list before the inspection period closes.',
      propertyId: '', href: '/pipeline?stage=UNDER_CONTRACT', weight: 85,
    });
  } else if (offersOut > 0 && underContract === 0) {
    signals.push({
      id: 'attn-offers-pending', kind: 'REVIEW_REQUIRED', severity: 'INFO',
      title: `${offersOut} offer${offersOut === 1 ? '' : 's'} out with no acceptance yet`,
      detail: 'Review terms and schedule the next contact on each.',
      propertyId: '', href: '/pipeline?stage=OFFERS_MADE', weight: 30,
    });
  }

  return signals.sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.weight - a.weight);
}
