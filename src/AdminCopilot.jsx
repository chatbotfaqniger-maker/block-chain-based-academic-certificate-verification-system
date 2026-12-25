import React,{useCallback,useEffect,useState} from "react";
import {Activity,AlertTriangle,RefreshCw,ShieldCheck,Clock3} from "lucide-react";

const number=value=>Number(value||0).toLocaleString();
const date=value=>value?new Date(value).toLocaleString():"—";

export default function AdminCopilot({api}){
 const [briefing,setBriefing]=useState(null);
 const [alerts,setAlerts]=useState([]);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState("");

 const load=useCallback(async()=>{
  setBusy(true);setError("");
  try{
   const [summary,feed]=await Promise.all([
    api("/admin/copilot/briefing"),
    api("/admin/copilot/alerts")
   ]);
   if(summary.scope!=="platform"||summary.readOnly!==true)throw new Error("The briefing response did not confirm its read-only platform scope.");
   if(feed.scope!=="platform"||feed.readOnly!==true||feed.advisoryOnly!==true)throw new Error("The alert response did not confirm its advisory-only platform scope.");
   setBriefing(summary);setAlerts(Array.isArray(feed.alerts)?feed.alerts:[]);
  }catch(e){setError(e.message||"Admin Copilot is temporarily unavailable.");}
  finally{setBusy(false);}
 },[api]);

 useEffect(()=>{load();},[load]);

 const metrics=briefing?.metrics||[];
 return <div className="admin-copilot">
  <section className="panel">
   <div className="panel-head">
    <div><span className="eyebrow">VERITY PLATFORM INTELLIGENCE</span><h3>Admin Copilot</h3><p>Read-only operational briefing and evidence-backed monitoring. Copilot findings are advisory and do not change platform records.</p></div>
    <button type="button" className="btn-outline" onClick={load} disabled={busy}><RefreshCw size={15}/> {busy?"Refreshing…":"Refresh"}</button>
   </div>
   <div className="registration-note"><ShieldCheck size={16}/> Verified administrator access · Platform scope · Read-only data</div>
   {error&&<div className="error" role="alert">{error}</div>}
   {busy&&!briefing&&<p className="muted" role="status">Loading the latest platform evidence…</p>}
   {!busy&&!error&&briefing&&<div className="health-grid">
    {metrics.map(metric=><div className="health-item" key={metric.key}><small>{metric.label}</small><b>{number(metric.value)}</b><small>Source: {metric.sourceTable}</small></div>)}
   </div>}
   {briefing&&<p className="muted">Collected {date(briefing.collectedAt)} · Verification window: {date(briefing.window?.from)} to {date(briefing.window?.to)}</p>}
  </section>
  <section className="panel">
   <div className="panel-head"><div><span className="eyebrow">EVIDENCE-BACKED MONITORING</span><h3>Proactive alerts</h3><p>Only deterministic findings with a traceable source are shown here.</p></div><span className="tag">{alerts.length} active findings</span></div>
   {busy&&!briefing&&<p className="muted">Checking operational signals…</p>}
   {!busy&&!error&&!alerts.length&&<div className="registration-note"><Activity size={16}/> No matching alerts were found in the current monitoring window.</div>}
   {alerts.map(alert=><article className="rowitem" key={alert.id}>
    <div>
     <b><AlertTriangle size={15}/> {alert.title}</b>
     <small>{alert.summary}</small>
     <small><strong>Recommended next step:</strong> {alert.recommendation}</small>
     <small>Evidence: {alert.evidence?.sourceTable} · Record {alert.evidence?.recordId} · Status {alert.evidence?.observedStatus}</small>
     <small>Record created: {date(alert.evidence?.recordCreatedAt)} · Observed: {date(alert.evidence?.observedAt)}</small>
    </div>
    <span className="tag warning">{alert.severity}</span>
   </article>)}
  </section>
  <p className="muted"><Clock3 size={14}/> Findings are based on the latest request-time query. They are not continuous monitoring guarantees, incident confirmations or automated decisions.</p>
 </div>;
}
