import { useState } from 'react';
import { useConfig, useQuery } from '../../app/hooks';
import { dayKey } from '../../domain/progress';
import { recordDealMilestone } from '../../services/progressService';
import { repos } from '../../storage/repositories/repos';
import { Field, Modal } from '../../components/ui';
import './progress.css';
export default function DealMilestones({propertyId,operatorId,initialKind=null,onDismiss}:{propertyId:string;operatorId:string;initialKind?:'contracts'|'closings'|null;onDismiss?:()=>void}){
  const cfg=useConfig();
  const {data}=useQuery(async()=>{const events=await repos.timelineEvents.getAll();const voided=new Set(events.map(e=>e.metadata.progressVoidId));return events.filter(e=>e.propertyId===propertyId&&e.metadata.progressKind&&!voided.has(e.id));},[propertyId],['timelineEvents']);
  const [kind,setKind]=useState<'contracts'|'closings'|null>(initialKind);
  const [date,setDate]=useState(dayKey(new Date(),cfg?.timezone??'America/New_York'));const [reference,setReference]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  return <div className="deal-milestones">
    {(['contracts','closings'] as const).map(k=>{const recorded=data?.find(e=>e.metadata.progressKind===k);return recorded?<span className="small" key={k}>✓ {k==='contracts'?'Contract signed':'Closed'} {String(recorded.metadata.actualDate)}</span>:<button key={k} className="btn small" onClick={()=>{setKind(k);setDate(dayKey(new Date(),cfg?.timezone??'America/New_York'));setReference('');setError('');}}>{k==='contracts'?'Record signed contract · +250':'Record closing · +2,500'}</button>;})}
    {kind&&<Modal title={kind==='contracts'?'Confirm fully signed contract':'Confirm deal closed'} onClose={()=>{if(!busy){setKind(null);onDismiss?.();}}}>
      <p className="small muted">Record the actual completed milestone. This updates the property stage, goals and points.</p>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <Field label={kind==='contracts'?'Actual signing date':'Actual closing date'}><input type="date" value={date} max={dayKey(new Date(),cfg?.timezone??'America/New_York')} onChange={e=>setDate(e.target.value)}/></Field>
      <Field label="Document or closing reference"><input value={reference} onChange={e=>setReference(e.target.value)} placeholder="Document name, closing company or confirmation reference"/></Field>
      <button className="btn primary" disabled={busy||!date||!reference.trim()} onClick={async()=>{setBusy(true);try{await recordDealMilestone(propertyId,kind,date,reference,operatorId);setKind(null);onDismiss?.();}catch(e){setError(String(e));}finally{setBusy(false);}}}>{busy?'Saving…':'Confirm completed milestone'}</button>
    </Modal>}
  </div>;
}
