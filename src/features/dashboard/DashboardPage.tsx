/**
 * Dashboard — the business command centre.
 *
 * The screen answers three questions in reading order:
 *   1. What needs my attention today?      → Today's Priorities + Follow-Up Queue
 *   2. Which deals are the most promising? → Best Opportunities
 *   3. Is my pipeline moving?              → KPI row + Pipeline Overview
 *
 * It holds no property-analysis form of its own: every row, stage and action routes into
 * the Deal Workspace, which is where a property is actually worked. All data arrives as a
 * single `DashboardSnapshot` from a provider (`getDashboardProvider`), so this component
 * contains layout and interaction only — no queries, no derivations, no business rules.
 */

import { useMemo, useState } from 'react';
import './dashboard.css';
import ProgressPanel from '../progress/ProgressPanel';
import type { DashboardFilters, DashboardSnapshot, DateRange } from '../../domain/dashboard';
import { DEFAULT_FILTERS } from '../../domain/dashboard';
import { buildDateRange } from '../../domain/dateRange';
import { getDashboardProvider } from '../../services/dashboardService';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { PageHeader } from '../../components/PageHeader';
import { DateRangePicker } from './components/DateRangePicker';
import { FilterMenu } from './components/FilterMenu';
import { PipelineOverview } from './components/PipelineOverview';
import { OpportunitiesTable } from './components/OpportunitiesTable';
import { PriorityList } from './components/PriorityList';
import { FollowUpQueue } from './components/FollowUpQueue';
import { DispositionQueue } from './components/DispositionQueue';
import { ActivityFeed } from './components/ActivityFeed';

export default function DashboardPage() {
  const cfg = useConfig();
  const [range, setRange] = useState<DateRange>(() => buildDateRange('THIS_WEEK'));
  const [filters, setFilters] = useState<DashboardFilters>(DEFAULT_FILTERS);
  // Re-runs when the range, filters or dataset change, and — via useQuery's store
  // subscription — whenever any record the live provider reads is written anywhere in the app.
  const { data: snapshot, loading, error } = useQuery<DashboardSnapshot>(
    () => getDashboardProvider().load(range, filters),
    [range.key, filters.market, filters.stageKey, filters.operatorId, filters.activeOnly],
    ['*'],
  );

  // Market list for the filter menu comes from the records themselves, so it can never
  // offer a market that has no properties in it.
  const { data: markets } = useQuery(async () => {
    const properties = await repos.properties.getAll();
    return [...new Set(properties.map((p) => p.market).filter(Boolean))].sort();
  }, [], ['properties']);


  const operators = useMemo(() => cfg?.operators ?? [], [cfg]);

  return (
    <div className="content dashboard">
      <PageHeader
        title="Today"
        subtitle="What needs doing, and what the day looks like"
        actions={
          <>
            <DateRangePicker value={range} onChange={setRange} />
            <FilterMenu
              filters={filters} onChange={setFilters}
              markets={markets ?? []} operators={operators}
            />
          </>
        }
      />

      {error && <div className="notice error">Could not load the dashboard: {error}</div>}

      {!snapshot ? (
        <p className="muted small">{loading ? 'Loading the command centre…' : 'No dashboard data.'}</p>
      ) : (
        <>

          {/* The work leads the page (D-076). Goal progress is worth seeing and worth keeping,
              but it is a scoreboard: it reports what already happened. Reading it before the
              queue meant the first thing on screen every morning was a number the operator
              could not act on, with the actionable list below it.

              The three cards here are the three queues, and all three are work: what I said
              I would do, what is overdue, and which deals are waiting on a buyer. Recent
              Activity used to hold this third slot and is a log — it reports rather than
              asks — so it has moved below the scoreboard, which is the company it keeps. */}
          <div className="dash-row dash-row-secondary">
            <PriorityList actions={snapshot.priorities} />
            <FollowUpQueue model={snapshot.followUp} />
            <DispositionQueue />
          </div>

          <ProgressPanel />

          <div className="dash-row dash-row-log">
            <ActivityFeed events={snapshot.activity} />
          </div>

          {/* The KPI card row was merged into the Pipeline card: its stage counts duplicated the
              funnel, and its unique numbers sit in that card's header. The Needs-Attention strip
              rides in the same card's lower space rather than taking a full band of its own —
              one card carries the pipeline picture and what it says needs work. */}
          <div className="dash-row dash-row-primary">
            <PipelineOverview model={snapshot.pipeline} attention={snapshot.attention} />
            <OpportunitiesTable opportunities={snapshot.opportunities} />
          </div>
        </>
      )}
    </div>
  );
}
