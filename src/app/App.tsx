import {
  Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode,
} from 'react';
import {
  HashRouter, NavLink, Navigate, Route, Routes, useNavigate, useSearchParams,
} from 'react-router-dom';
import './styles.css';
import { useConfig } from './hooks';
import { updateConfig } from '../services/configService';
import { exportBackupToFile } from '../services/dataService';
import DashboardPage from '../features/dashboard/DashboardPage';
import CallsPage from '../features/calls/CallsPage';
import PropertiesPage from '../features/properties/PropertiesPage';
import RelationshipsPage from '../features/relationships/RelationshipsPage';
import BuyersPage from '../features/buyers/BuyersPage';
import PipelinePage from '../features/properties/PipelinePage';
import WorkspacePage from '../features/properties/WorkspacePage';
const ImportPage = lazy(() => import('../features/imports/ImportPage'));
const LibraryPage = lazy(() => import('../features/library/LibraryPage'));
import DispositionPage from '../features/disposition/DispositionPage';
import FollowUpPage from '../features/follow-up/FollowUpPage';
const SettingsPage = lazy(() => import('../features/settings/SettingsPage'));
// Read-only design proposal: its sample actions never use repositories or the dialer.
const AcquisitionPreview = lazy(() => import('../features/calls/AcquisitionPreview'));
// Analytics is read regularly and is never the reason the app was opened, so it loads on
// demand like the other reference screens — and it carries its own chart drawing.
const AnalyticsPage = lazy(() => import('../features/analytics/AnalyticsPage'));
import SnapshotRecoveryGate from '../features/settings/SnapshotRecoveryGate';
import { SnapshotStatusBanner } from '../features/settings/SnapshotStatusBanner';
import { PracticeBanner } from '../features/settings/PracticeBanner';
import { PracticePhone } from '../features/calls/PracticePhone';
import { isPracticeBuild } from '../services/practiceMode';
import { installPracticeTelGuard } from '../services/phoneHandoff';
import { startAttributionReconciler } from '../services/attributionReconciler';
import {
  cloudRecordSyncStatus, subscribeCloudRecordSync, type CloudRecordSyncStatus,
} from '../storage/cloudSync';
import { checkSnapshotRecovery } from '../storage/snapshot';
import { seedScriptsAndTemplates } from '../seed/seed';
import { seedBundledBuyers } from '../seed/bundledBuyers';
import { closeTasksOnEndedDeals } from '../services/propertyService';
import { ensureOwnerFrameworksPublished } from '../services/scriptService';
import { seedResourceLibrary } from '../services/resourceService';
import { Icon, type IconName } from '../components/icons';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="content">
          <div className="notice error">
            <h2>Something went wrong</h2>
            <p>{this.state.error.message}</p>
            <p className="small">Your data is stored locally in this browser and is not affected by this display error.
              Reload the page to recover. If the problem repeats, export a backup from Settings → Data.</p>
            <button className="btn" onClick={() => { this.setState({ error: null }); window.location.hash = '#/'; window.location.reload(); }}>
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Backup urgency, as one value the icon and the banner both read.
 *
 * `never` is deliberately its own state rather than "very overdue": a workspace that has
 * never been exported is one cleared browser profile away from total loss, and that is a
 * different message from "you are a few days late".
 */
type BackupUrgency = 'OK' | 'DUE' | 'OVERDUE' | 'NEVER';

function backupUrgency(lastBackupAt: string | undefined): { level: BackupUrgency; days: number } {
  if (!lastBackupAt) return { level: 'NEVER', days: Infinity };
  const days = (Date.now() - new Date(lastBackupAt).getTime()) / 86400000;
  if (days > 30) return { level: 'OVERDUE', days };
  if (days > 7) return { level: 'DUE', days };
  return { level: 'OK', days };
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const topbarRef = useRef<HTMLDivElement>(null);
  const { level, days } = backupUrgency(cfg?.lastBackupAt || undefined);
  // Dismissal is per browser session, not permanent: the risk it describes is real and comes
  // back every time the app is reopened, so a permanent dismissal would be a way to silence
  // the only warning standing between the operator and a cleared profile.
  const [bannerDismissed, setBannerDismissed] = useState(
    () => sessionStorage.getItem('wdw-backup-banner-dismissed') === '1',
  );
  const dismissBanner = () => {
    sessionStorage.setItem('wdw-backup-banner-dismissed', '1');
    setBannerDismissed(true);
  };

  // The script drawer's sticky/overlay offset tracks the topbar's REAL rendered height
  // instead of a hardcoded guess — a hardcoded offset clipped the top of the drawer
  // whenever the topbar changed height.
  // D-150 audit: the practice workspace never follows a tel: link (F6); attribution projections that
  // arrive out of step from another device or tab are re-derived from their records (F10).
  useEffect(() => { installPracticeTelGuard(); return startAttributionReconciler(); }, []);

  useEffect(() => {
    const el = topbarRef.current;
    if (!el) return;
    const setVar = () => document.documentElement.style.setProperty('--topbar-h', `${el.offsetHeight}px`);
    setVar();
    const ro = new ResizeObserver(setVar);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const backupLabel = level === 'NEVER'
    ? 'Download a manual backup — this workspace has never been exported'
    : level === 'OK'
      ? `Download a manual backup — last export ${days < 1 ? 'today' : `${Math.floor(days)} days ago`}`
      : `Download a manual backup — last export was ${Math.floor(days)} days ago`;

  return (
    <>
      <div className="topbar" ref={topbarRef}>
        <button className="btn small hamburger" aria-label="Open navigation" onClick={onMenu}>☰</button>
        <form className="search" role="search" onSubmit={(e) => {
          e.preventDefault();
          navigate(`/properties?q=${encodeURIComponent(q)}`);
        }}>
          <input aria-label="Search address, owner, contact, phone, email, APN, or ID"
            placeholder="Search address, contact, phone, email, APN…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <button className="btn small primary topbar-add" onClick={() => navigate('/properties?add=1')}>
          <span aria-hidden="true">+</span> <span className="topbar-add-label">Add Property</span>
        </button>
        <button
          className={`btn small icon-btn backup-btn backup-${level.toLowerCase()}`}
          onClick={() => exportBackupToFile()}
          aria-label={backupLabel}
          title={backupLabel}
        >
          <span aria-hidden="true">⭳</span>
          {level !== 'OK' && <span className="backup-dot" aria-hidden="true" />}
        </button>
      </div>
      {/* Above the backup banner: a paused snapshot is the more urgent of the two, because
          the operator believes that one is handling itself. */}
      <PracticeBanner />
      <PracticePhone />
      {/* A practice workspace holds only made-up leads: the safeguard nags would be noise there. */}
      {!isPracticeBuild() && <SnapshotStatusBanner />}
      {level !== 'OK' && !bannerDismissed && !isPracticeBuild() && (
        <div className="notice warn backup-banner" role="status">
          {/* Short by design: the icon's dot is the persistent signal, so this only has to
              say what is wrong and why it matters, once. */}
          <span>
            {level === 'NEVER'
              ? 'No manual backup yet — cloud sync and recovery snapshots are separate safeguards.'
              : `Last manual backup was ${Math.floor(days)} days ago — cloud sync and recovery snapshots are separate safeguards.`}
          </span>
          <span className="backup-banner-actions">
            <button className="btn small primary" onClick={() => exportBackupToFile()}>Export now</button>
            <button className="btn small" onClick={dismissBanner}
              aria-label="Dismiss until next time the app is opened">Later</button>
          </span>
        </div>
      )}
    </>
  );
}

function Shell() {
  const cfg = useConfig();
  const [navOpen, setNavOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  // The user panel used to state flatly that data lives in this browser only. That stopped
  // being true when cloud sync went live, and "export backups regularly" reads very
  // differently to someone whose records are in fact mirrored. It reports what is actually
  // connected now (D-074).
  const [sync, setSync] = useState<CloudRecordSyncStatus>(() => cloudRecordSyncStatus());
  useEffect(() => subscribeCloudRecordSync(setSync), []);
  // Collapsed state persists: an operator who wants the width back for the property table
  // should not have to re-collapse it on every visit.
  const [navCollapsed, setNavCollapsed] = useState(() => localStorage.getItem('wdw-nav-collapsed') === '1');
  const toggleCollapsed = () => setNavCollapsed((c) => {
    localStorage.setItem('wdw-nav-collapsed', c ? '0' : '1');
    return !c;
  });
  // Whether an empty workspace has a snapshot worth offering before the setup form.
  const [recovery, setRecovery] = useState<'CHECKING' | 'OFFERED' | 'NONE'>('CHECKING');
  useEffect(() => {
    let cancelled = false;
    void checkSnapshotRecovery()
      .then((r) => { if (!cancelled) setRecovery(r.available || r.needsPermission ? 'OFFERED' : 'NONE'); })
      .catch(() => { if (!cancelled) setRecovery('NONE'); });
    return () => { cancelled = true; };
  }, []);

  /**
   * Seed the scripts and email templates a workspace needs to be usable, then publish the
   * owner's frameworks over them. Both are idempotent — they check for existing records and
   * do nothing — so this runs on every load rather than behind a "has setup happened" flag.
   *
   * This used to be a side effect of the first-use setup form. Deleting that form without
   * moving this would have left a fresh workspace with no call script and no email template,
   * which is exactly what the e2e suite caught.
   */
  useEffect(() => {
    if (!cfg) return;
    const operatorId = cfg.currentOperatorId || 'op-owner';
    void seedScriptsAndTemplates(operatorId)
      .then(() => ensureOwnerFrameworksPublished(operatorId))
      .then(() => seedResourceLibrary(operatorId))
      // Buyer lists prepared outside the app (private-data/buyer-packs) merge here, once each.
      .then(() => seedBundledBuyers())
      // Leads that were dead or closed before D-142 still held open tasks; close them once.
      .then(() => closeTasksOnEndedDeals(operatorId))
      .catch(() => { /* a seeding failure must not stop the workspace loading */ });
  }, [cfg?.currentOperatorId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cfg) return <div className="content"><p className="muted">Loading local workspace…</p></div>;

  // There is no setup step. A workspace with nothing in it is a workspace with nothing in it,
  // and a form standing between the operator and an empty dashboard taught nobody anything —
  // it asked for two names that already had defaults and a checkbox acknowledging a notice
  // that lives in Settings. Removed at the owner's instruction (2026-09-05, D-051).
  //
  // The one screen that still comes first is the snapshot recovery, and only when this
  // browser is empty AND a folder holds a copy — because then it is not a new workspace, it
  // is an old one the browser lost.
  // No spinner while the check runs: it short-circuits the moment it sees a single property,
  // so a workspace with data reaches its dashboard without waiting on a file read it will
  // never use. Only an empty one gets as far as reading the folder, and briefly showing that
  // empty dashboard first is honest — it is what this browser actually holds.
  if (recovery === 'OFFERED') {
    return <SnapshotRecoveryGate onSkip={() => setRecovery('NONE')} />;
  }
  /**
   * Four places to work, then the shelf and the controls (D-079).
   *
   * Eleven entries asked the operator to pick a feature before picking a next action, and six
   * of them were not destinations at all: Pipeline is an arrangement of Properties, Follow-Up
   * is the queue on Today, Scripts/Templates/Resources are the Library, and Import has always
   * had a button in the Properties header. Every one of those still has a working URL — the
   * routes redirect — so nothing became unreachable, it stopped competing for a slot.
   *
   * The four that remain are the four questions of a day: what needs doing, which property,
   * who buys it, who brought it.
   */
  const primaryLinks: [string, string, IconName][] = [
    ['/dashboard', 'Today', 'grid'],
    // Calls is the one destination that is an ACTION rather than a record (owner, 2026-09-13,
    // D-127). D-079 kept this list to four questions; this is the fifth by the owner's instruction,
    // because "who do I ring next" is the question the rest of the app exists to answer, and
    // until now it had to be answered by browsing the other four.
    ['/calls', 'Calls', 'phone'],
    ['/properties', 'Properties', 'home'],
    // Buyers sits directly under Properties because the two are the two halves of the
    // marketplace: Properties is supply, Buyers is demand, and a disposition run moves
    // between them constantly.
    ['/buyers', 'Buyers', 'handshake'],
    // Agents follow: an agent is how most on-market opportunities arrive, and that screen
    // links to Properties just as constantly. Named for what it holds — a Sellers view over
    // the same contacts is a later change, and "Relationships" would be a promise until then.
    // "Relationships" rather than "Agents" now that the sellers half exists — until it did,
    // the broader name was a promise the screen could not keep (D-092).
    ['/relationships', 'Relationships', 'user'],
    // Disposition is NOT here. It held a slot for a day (D-084) and gave it up: it is a queue
    // over signals, which is what the Follow-Up card is, and Follow-Up had been folded into
    // Today the day before for exactly that reason. Two destinations both answering "what
    // needs doing" is the split D-079 set out to close. The queue is a card on Today now and
    // `/disposition` still opens the full page — it stopped competing for a slot, not working.
  ];
  // Reference material and configuration: needed regularly, but never the reason the app was
  // opened. Separated by a rule rather than removed.
  // Analytics joins this group rather than the four primaries. It is the measurement layer:
  // read weekly to decide where the next week's dials go, never the answer to "what do I do
  // in the next ten minutes", which is what the four above are for (D-079).
  const secondaryLinks: [string, string, IconName][] = [
    ['/analytics', 'Analytics', 'bar-chart'],
    ['/library', 'Library', 'briefcase'],
    ['/settings', 'Settings', 'settings'],
  ];
  const operator = cfg.operators.find((o) => o.id === cfg.currentOperatorId) ?? cfg.operators[0];
  const initials = (operator?.name ?? '?')
    .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

  return (
    <div className={`shell${navCollapsed ? ' nav-collapsed' : ''}`}>
      <nav className={`nav${navOpen ? ' open' : ''}`} aria-label="Primary">
        <div className="brand">
          <button type="button" className="nav-toggle" onClick={toggleCollapsed}
            aria-expanded={!navCollapsed} aria-label={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{navCollapsed ? '»' : '«'}</button>
          <span className="brand-mark" aria-hidden="true">W</span>
          <span className="brand-sub">Deals</span>
          <span className="brand-text">
            {cfg.workspaceName || 'Wholesaling Deal Workspace'}
          </span>
        </div>
        {primaryLinks.map(([to, label, icon]) => (
          <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}
            onClick={() => setNavOpen(false)} title={label}>
            <span className="nav-icon"><Icon name={icon} size={20} /></span>
            <span className="nav-label">{label}</span>
          </NavLink>
        ))}
        <hr className="nav-rule" />
        {secondaryLinks.map(([to, label, icon]) => (
          <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}
            onClick={() => setNavOpen(false)} title={label}>
            <span className="nav-icon"><Icon name={icon} size={20} /></span>
            <span className="nav-label">{label}</span>
          </NavLink>
        ))}
        <div className="nav-foot">
          {userOpen && (
            <div className="nav-user-panel">
              <strong>{operator?.name ?? 'Operator'}</strong>
              Local operator label, not a login — it names who did the work, and switching it
              signs nobody in or out.
              {!sync.configured ? (
                <> Records live in this browser profile only. Export backups regularly.</>
              ) : !sync.signedIn ? (
                <> Cloud sync is set up but signed out, so records are in this browser profile
                  only right now. Sign in from Settings, and export backups meanwhile.</>
              ) : sync.lastError ? (
                <> Signed in as {sync.email}, but the last sync failed: {sync.lastError}.
                  Recent changes may be in this browser only — check Settings.</>
              ) : sync.pending > 0 ? (
                <> Signed in as {sync.email}. {sync.pending} change{sync.pending === 1 ? '' : 's'}
                  {' '}saved here and still to reach the cloud.</>
              ) : (
                <> Signed in as {sync.email}. Saved changes are mirrored to your account;
                  exports are still the only copy you hold yourself.</>
              )}
              {cfg.operators.length > 1 && (
                <label className="nav-user-switch">
                  Switch operator
                  <select aria-label="Operator" value={cfg.currentOperatorId}
                    onChange={(e) => updateConfig({ currentOperatorId: e.target.value })}>
                    {cfg.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          <button type="button" className="nav-user" aria-expanded={userOpen}
            onClick={() => setUserOpen((o) => !o)}
            title={`Signed in as ${operator?.name ?? 'Operator'}`}>
            <span className="nav-avatar" aria-hidden="true">{initials || '·'}</span>
            <span className="nav-user-name">
              <span>{operator?.name ?? 'Operator'}</span>
              <Icon name="chevron-down" size={13} />
            </span>
          </button>
        </div>
      </nav>
      <div className="main">
        <TopBar onMenu={() => setNavOpen((o) => !o)} />
        <ErrorBoundary>
          {/* Configuration, intake and the reference shelf load on demand (D-086). They are
              never why the app is opened, and between them they carry the sheet parser and
              every editor — about a third of the entry bundle for screens most sessions
              never touch. The fallback is deliberately plain: these open from a click, so a
              spinner would flash and go. */}
          <Suspense fallback={<div className="content"><p className="muted small">Loading…</p></div>}>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/calls" element={<CallsPage />} />
            <Route path="/calls/acquisition-preview" element={<AcquisitionPreview />} />
            <Route path="/properties" element={<PropertiesScreen />} />
            <Route path="/properties/:id" element={<WorkspacePage />} />
            <Route path="/buyers" element={<BuyersPage />} />
            <Route path="/relationships" element={<RelationshipsPage />} />
            <Route path="/realtors" element={<RealtorsRedirect />} />
            <Route path="/pipeline" element={<PipelineRedirect />} />
            <Route path="/follow-up" element={<FollowUpPage />} />
            <Route path="/disposition" element={<DispositionPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/scripts" element={<LibraryRedirect tab="scripts" />} />
            <Route path="/templates" element={<LibraryRedirect tab="templates" />} />
            <Route path="/resources" element={<LibraryRedirect tab="resources" />} />
            <Route path="/imports" element={<ImportPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  );
}

/** The three old shelf routes still work; each opens its own tab of the Library (D-078). */
function LibraryRedirect({ tab }: { tab: string }) {
  return <Navigate to={`/library?tab=${tab}`} replace />;
}

/**
 * `/realtors` is where the agent screen used to live, and `?realtor=<id>` deep-links one of
 * them — the property workspace's agent card and the contact card both use it.
 *
 * This redirect used to point at a fixed `/relationships?tab=agents` and dropped the query
 * with it, so since the rename (D-092) every "open this agent" link landed on the agents list
 * with nobody selected. The query is carried across, the same way the pipeline redirect
 * carries its stage filter.
 */
function RealtorsRedirect() {
  const [params] = useSearchParams();
  const q = new URLSearchParams(params);
  q.set('tab', 'agents');
  return <Navigate to={`/relationships?${q.toString()}`} replace />;
}

/**
 * Properties in either arrangement (D-077).
 *
 * The list and the board are two views of one set of records, so they share a route and are
 * chosen by `?view=`. Keeping them on one path is what lets the switch, the saved filters and
 * a stage deep-link all survive a flip between them.
 */
function PropertiesScreen() {
  const [params] = useSearchParams();
  return params.get('view') === 'board' ? <PipelinePage /> : <PropertiesPage />;
}

/**
 * `/pipeline` is where the board used to live, and plenty still points at it — the dashboard
 * funnel, the KPI cards and every needs-attention row deep-link with `?stage=`. The redirect
 * carries the whole query across rather than dropping the operator on an unfiltered board.
 */
function PipelineRedirect() {
  const [params] = useSearchParams();
  const q = new URLSearchParams(params);
  q.set('view', 'board');
  return <Navigate to={`/properties?${q.toString()}`} replace />;
}

export default function App() {
  return (
    <HashRouter>
      <ErrorBoundary>
        <Shell />
      </ErrorBoundary>
    </HashRouter>
  );
}
