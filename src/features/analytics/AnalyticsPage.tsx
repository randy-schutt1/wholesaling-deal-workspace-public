/**
 * Analytics — the measurement layer.
 *
 * The screen answers, in reading order:
 *   1. Is the business healthy?          → KPI snapshot
 *   2. Where is it breaking?             → Acquisition funnel
 *   3. Is it getting better or worse?    → Activity trend
 *   4. What should I do more of?         → Performance breakdown
 *   5. Did it actually pay?              → Deals & revenue
 *   6. What does that mean?              → Insights and data-quality notes
 *
 * Nothing on this page is entered anywhere: every number is folded out of records the operator
 * produces by working the deals. The page loads the dataset once and re-folds it in memory as
 * the period, comparison or breakdown dimension change, so the controls are instant and touch
 * no storage.
 */

import { useMemo, useState } from 'react';
import './analytics.css';
import {
  buildClosedDeals, buildFunnel, buildInsights, buildSegmentRows, buildTrend, buildVelocity,
  feeSummary, periodWindow, totalsFor,
  type AnalyticsDataset, type FunnelEvent, type SegmentDimension,
} from '../../domain/analytics';
import type { DateRange } from '../../domain/dashboard';
import { buildDateRange, previousRange } from '../../domain/dateRange';
import { ANALYTICS_STORES, loadAnalyticsDataset } from '../../services/analyticsService';
import { useQuery } from '../../app/hooks';
import { PageHeader } from '../../components/PageHeader';
import { AnalyticsControls } from './components/AnalyticsControls';
import { KpiSnapshot } from './components/KpiSnapshot';
import { FunnelCard } from './components/FunnelCard';
import { TrendCard } from './components/TrendCard';
import { BreakdownCard } from './components/BreakdownCard';
import { DealsRevenueCard } from './components/DealsRevenueCard';
import { InsightsCard } from './components/InsightsCard';
import { buildKpis } from './kpis';

export default function AnalyticsPage() {
  const [range, setRange] = useState<DateRange>(() => buildDateRange('LAST_30_DAYS'));
  const [compare, setCompare] = useState(true);
  const [market, setMarket] = useState('');
  const [dimension, setDimension] = useState<SegmentDimension>('CHANNEL');
  const [expanded, setExpanded] = useState(false);

  const { data: dataset, loading, error } = useQuery<AnalyticsDataset>(
    loadAnalyticsDataset, [], ANALYTICS_STORES,
  );

  const markets = useMemo(() => {
    if (!dataset) return [];
    const seen = new Set<string>();
    for (const lead of dataset.dimensions.values()) if (lead.market) seen.add(lead.market);
    return [...seen].sort();
  }, [dataset]);

  /**
   * The market filter is applied to EVENTS via their property's market, not to the dataset:
   * filtering the dataset would rebuild it on every click, and an event's market is a fact
   * about the property it belongs to that never needs recomputing.
   */
  const view = useMemo(() => {
    if (!dataset) return null;
    const window = periodWindow(range);
    const before = periodWindow(previousRange(range));
    const filter = market
      ? (e: FunnelEvent) => dataset.dimensions.get(e.propertyId)?.market === market
      : undefined;

    const totals = totalsFor(dataset, window, filter);
    const previousTotals = compare ? totalsFor(dataset, before, filter) : null;
    const funnel = buildFunnel(totals);
    // The market-scoped views below deliberately reuse the unfiltered dataset with a window:
    // a segment table already groups by a dimension, and market is one of them.
    const scoped = market
      ? { ...dataset, events: dataset.events.filter((e) => filter!(e)) }
      : dataset;

    return {
      window,
      totals,
      kpis: buildKpis(totals, previousTotals),
      funnel,
      trend: buildTrend(scoped, window),
      segments: buildSegmentRows(scoped, window, dimension),
      deals: buildClosedDeals(scoped, window),
      velocity: buildVelocity(scoped, window),
      fees: feeSummary(scoped, window),
      insights: buildInsights(scoped, window, funnel),
    };
  }, [dataset, range, compare, market, dimension]);

  return (
    <div className="content analytics">
      <PageHeader
        title="Analytics"
        subtitle={`What is working, what is wasting time · ${range.label}`}
        actions={
          <AnalyticsControls
            range={range} onRange={setRange}
            compare={compare} onCompare={setCompare}
            market={market} markets={markets} onMarket={setMarket}
          />
        }
      />

      {error && <div className="notice error">Analytics could not load: {error}</div>}

      {!view ? (
        <p className="muted small">{loading ? 'Reading the workspace…' : 'No records to measure yet.'}</p>
      ) : (
        <>
          <KpiSnapshot kpis={view.kpis} compare={compare} />

          <div className="analytics-row analytics-row-split">
            <FunnelCard rows={view.funnel} />
            <TrendCard buckets={view.trend.buckets} granularity={view.trend.granularity} />
          </div>

          <div className="analytics-row">
            <BreakdownCard
              dimension={dimension}
              onDimension={(d) => { setDimension(d); setExpanded(false); }}
              rows={view.segments}
              expanded={expanded}
              onExpanded={setExpanded}
            />
          </div>

          <div className="analytics-row analytics-row-split">
            <DealsRevenueCard deals={view.deals} velocity={view.velocity} fees={view.fees} />
            <InsightsCard insights={view.insights} notes={dataset?.notes ?? []} />
          </div>
        </>
      )}
    </div>
  );
}
