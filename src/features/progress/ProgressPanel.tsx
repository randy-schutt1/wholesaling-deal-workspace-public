import { useEffect, useState } from 'react';
import { useConfig, useQuery } from '../../app/hooks';
import { loadProgress } from '../../services/progressService';
import { updateConfig } from '../../services/configService';
import { METRIC_LABELS, POINTS, periodStart, shiftDay, weekStart } from '../../domain/progress';
import type { ProgressMetric } from '../../domain/progress';
import type { ProgressGoal } from '../../domain/types';
import './progress.css';

export default function ProgressPanel() {
  const cfg = useConfig();
  const { data, error, refresh } = useQuery(loadProgress, [], ['properties','callSessions','communicationDrafts','offerEvents','emailTemplates','timelineEvents','appConfig','realtorCallSessions','buyerCallSessions']);
  const [selected, setSelected] = useState('');
  const [month, setMonth] = useState('');
  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState<ProgressGoal>({ metric: 'offers', period: 'day', target: 5 });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const timer = window.setInterval(refresh, 60000); return () => window.clearInterval(timer); }, [refresh]);
  if (error) return <div className="notice error">Progress could not load: {error}</div>;
  if (!data || !cfg) return <p className="muted">Loading your progress…</p>;
  const view = cfg.progress?.view ?? 'goals';
  const todayOffers = data.count('offers', data.today);
  const weekOffers = data.count('offers', weekStart(data.today));
  const calendarMonth = month || data.today.slice(0,7);
  const monthFirst = `${calendarMonth}-01`;
  const nextMonth = new Date(`${monthFirst}T12:00:00Z`); nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
  const daysInMonth = Number(shiftDay(nextMonth.toISOString().slice(0,10),-1).slice(-2));
  const offset = (new Date(`${monthFirst}T12:00:00Z`).getUTCDay()+6)%7;
  const selectedDay = selected || data.today;
  const custom = cfg.progress?.goal;
  const save = async (patch: NonNullable<typeof cfg.progress>, closeEditor = false) => {
    setBusy(true); setMessage('');
    try { await updateConfig({ progress: patch }); if (closeEditor) setEditing(false); }
    catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  };
  return <section className="progress-panel" aria-label="Your progress">
    <div className="progress-heading">
      <div><span className="progress-eyebrow">YOUR DAILY MOMENTUM</span><h2>Small steps. Real deals.</h2><p>5 new offers a day · 35 a week · Monday–Sunday · {cfg.timezone}</p></div>
      {/* The scoreboard says what happened; Analytics says whether it is working. One is the
          short version of the other, so the way between them is on the card rather than in
          the operator's memory of which screen holds the funnel. */}
      <a className="link-btn progress-analytics-link" href="#/analytics">See the full funnel →</a>
      <div className="progress-toggle" aria-label="Progress view">
        {(['goals','points'] as const).map((v) => <button key={v} aria-pressed={view === v} disabled={busy} onClick={() => void save({ ...cfg.progress, view: v })}>{v === 'goals' ? 'Goals' : 'Points'}</button>)}
      </div>
    </div>
    {message && <p role="alert" className="notice error">{message}</p>}
    <div className="progress-layout">
      <div>
        {view === 'goals' ? <div className="progress-goals">
          <Goal label="Offers today" value={todayOffers} target={5} onClick={() => setSelected(data.today)} />
          <Goal label="Offers this week" value={weekOffers} target={35} />
          {custom && <Goal label={`${METRIC_LABELS[custom.metric]} this ${custom.period}`} value={data.count(custom.metric, periodStart(data.today, custom.period))} target={custom.target} />}
          {/* Offers all-time beside the period goals: four offers made last week read as zero
              against a daily target, which is correct and reads as though nothing happened.
              Rejections sit next to it because they are the other half of the same effort and
              are deliberately not counted as offers (D-104). */}
          <p className="small muted progress-alltime">
            All time: <strong>{data.count('offers')}</strong> offer{data.count('offers') === 1 ? '' : 's'} presented
            {data.count('rejections') > 0 && (
              <> · <strong>{data.count('rejections')}</strong> refused a hearing</>
            )}
          </p>
          <button className="link-btn" onClick={() => { setGoal(custom ?? {metric:'offers',period:'day',target:5}); setEditing(!editing); }}>{custom ? 'Edit additional goal' : '+ Add a goal'}</button>
          {editing && <form className="progress-goal-form" onSubmit={(e) => { e.preventDefault(); if (Number.isInteger(goal.target) && goal.target > 0) void save({view,goal},true); }}>
            <label>Metric<select aria-label="Metric" value={goal.metric} onChange={(e) => setGoal({...goal,metric:e.target.value as ProgressGoal['metric']})}>{Object.entries(METRIC_LABELS).filter(([k])=>k!=='revisions'&&k!=='rejections').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label>Period<select aria-label="Period" value={goal.period} onChange={(e)=>setGoal({...goal,period:e.target.value as ProgressGoal['period']})}>{['day','week','month'].map(p=><option key={p}>{p}</option>)}</select></label>
            <label>Target<input type="number" min="1" max="100000" step="1" required value={goal.target} onChange={(e)=>setGoal({...goal,target:Number(e.target.value)})}/></label>
            <button className="btn primary" disabled={busy}>Save goal</button>
          </form>}
        </div> : <div className="progress-points">
          <span className="progress-eyebrow">TOTAL POINTS</span><strong>{data.points.toLocaleString()}</strong>
          <p>Level {data.level} · {(1000-data.levelPoints).toLocaleString()} points to Level {data.level+1}</p>
          <progress max={1000} value={data.levelPoints} aria-label="Progress to next level" />
          <div className="progress-point-rules">{Object.entries(POINTS).filter(([,v])=>v>0).map(([k,v])=><span key={k}>{METRIC_LABELS[k as ProgressMetric]} <b>{k==='quality'?'+':''}{v.toLocaleString()}</b></span>)}</div>
        </div>}
        <div className="progress-streak"><span><b>{data.currentStreak}</b> day streak</span><span>Personal best <b>{data.bestStreak}</b></span></div>
        {todayOffers >= 5 ? <p className="progress-win" role="status">✓ Daily goal complete! Every extra offer builds your week.</p> : <p className="small muted">{5-todayOffers} more new offers to complete today. Each day needs 5 to keep the streak.</p>}
        <div className="progress-badges" aria-label="Milestones">{[
          ['First offer', data.count('offers') >= 1], ['25 offers',data.count('offers')>=25],
          ['100 offers',data.count('offers')>=100], ['First contract',data.count('contracts')>=1], ['First closing',data.count('closings')>=1],
        ].map(([label,earned])=><span key={String(label)} className={earned?'earned':''}>{earned?'✓':'○'} {label}</span>)}</div>
      </div>
      <div className="progress-calendar">
        <div className="row between"><button className="btn small" aria-label="Previous month" onClick={()=>{const d=new Date(`${monthFirst}T12:00:00Z`);d.setUTCMonth(d.getUTCMonth()-1);setMonth(d.toISOString().slice(0,7));}}>‹</button><h3>{new Date(`${monthFirst}T12:00:00Z`).toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})}</h3><button className="btn small" aria-label="Next month" disabled={calendarMonth>=data.today.slice(0,7)} onClick={()=>setMonth(nextMonth.toISOString().slice(0,7))}>›</button></div>
        <div className="offer-calendar-grid">{['M','T','W','T','F','S','S'].map((d,i)=><span className="calendar-weekday" key={`w${i}`}>{d}</span>)}{Array.from({length:offset},(_,i)=><span key={`blank${i}`}/>)}{Array.from({length:daysInMonth},(_,i)=>{
          const day=shiftDay(monthFirst,i), count=data.offersByDay.get(day)??0;
          return <button key={day} disabled={day>data.today} aria-label={`${day}: ${count} offers${count>=5?', goal complete':''}`} aria-pressed={selectedDay===day} className={`offer-day teal-${Math.min(count,5)}${day===data.today?' today':''}`} onClick={()=>setSelected(day)}><span>{i+1}</span><b>{count>=5?'✓ ':''}{count}</b></button>;
        })}</div>
        <div className="calendar-legend"><span>0 offers</span>{[0,1,2,3,4,5].map(n=><i key={n} className={`teal-${n}`} title={`${n}${n===5?'+':''} offers`}/>)}<span>5+ offers</span></div>
      </div>
    </div>
  </section>;
}
function Goal({label,value,target,onClick}:{label:string;value:number;target:number;onClick?:()=>void}){
  return <button className="progress-goal" onClick={onClick}><span>{label}<strong>{value} <small>/ {target}</small></strong></span><progress value={Math.min(value,target)} max={target}/><small>{value>=target?'✓ Goal complete':`${target-value} remaining`}</small></button>;
}
