import React,{useEffect,useState} from "react";

export default function AdminCampaigns({api,notice}){
 const [form,setForm]=useState({title:"",body:"",url:"/",channels:["IN_APP","EMAIL"]});
 const [preview,setPreview]=useState(null),[history,setHistory]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [pendingIdempotencyKey,setPendingIdempotencyKey]=useState("");
 async function load(){
  setError("");
  try{const [p,h]=await Promise.all([api("/admin/campaigns/preview"),api("/admin/campaigns")]);setPreview(p);setHistory(h.campaigns||[]);}
  catch(e){setError(e.message);}
 }
 useEffect(()=>{load();},[]);
 function toggle(channel){setForm(v=>({...v,channels:v.channels.includes(channel)?v.channels.filter(x=>x!==channel):[...v.channels,channel]}));}
 async function send(e){
  e.preventDefault();
  if(!form.channels.length){setError("Select at least one delivery channel.");return;}
  const estimate=preview?.eligible||{};
  const counts=form.channels.map(c=>(c==="IN_APP"?"In-app: ":"Email: ")+(estimate[c]||0)).join(", ");
  if(!window.confirm("Send this single campaign through "+form.channels.join(" + ")+"? Eligible recipients — "+counts+". This sends immediately and cannot be recalled."))return;
  setBusy(true);setError("");
  try{
   const key=pendingIdempotencyKey||crypto.randomUUID();
   if(!pendingIdempotencyKey)setPendingIdempotencyKey(key);
   const result=await api("/admin/campaigns/send",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify(form)});
   notice("Campaign queued: "+result.campaign.recipientCount+" channel deliveries are awaiting processing.");
   setPendingIdempotencyKey("");
   setForm({title:"",body:"",url:"/",channels:["IN_APP","EMAIL"]});
   await load();
  }catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 return <div className="admin-campaigns">
  <section className="panel">
   <div className="panel-head"><div><span className="eyebrow">PLATFORM COMMUNICATION</span><h3>Marketing & upgrade campaigns</h3><p>Compose one announcement and deliver it through email, the in-app Notification Centre, or both.</p></div><button type="button" className="btn-outline" onClick={load}>Refresh</button></div>
   <div className="registration-note">Only users who have opted in to VERITY marketing announcements are included. Their individual channel preferences are checked again when the campaign is sent. Account and security notifications are not affected.</div>
   {error&&<div className="error">{error}</div>}
   <form className="gridform" onSubmit={send}>
    <label>Campaign title<input value={form.title} minLength={3} maxLength={120} onChange={e=>setForm(v=>({...v,title:e.target.value}))} required placeholder="A new update from VERITY"/></label>
    <label>Message<textarea value={form.body} minLength={10} maxLength={4000} rows={6} onChange={e=>setForm(v=>({...v,body:e.target.value}))} required placeholder="Write the announcement or upgrade information…"/></label>
    <label>Destination link (optional)<input value={form.url} maxLength={500} onChange={e=>setForm(v=>({...v,url:e.target.value}))} placeholder="/"/></label>
    <fieldset className="education-level-field"><legend>Delivery channels</legend>
     <div className="education-level-options">
      <label><input type="checkbox" checked={form.channels.includes("IN_APP")} onChange={()=>toggle("IN_APP")}/> In-app Notification Centre</label>
      <label><input type="checkbox" checked={form.channels.includes("EMAIL")} onChange={()=>toggle("EMAIL")}/> Email</label>
     </div>
    </fieldset>
    <div className="health-grid">
     <div className="health-item"><small>In-app eligible</small><b>{preview?.eligible?.IN_APP??"—"}</b></div>
     <div className="health-item"><small>Email eligible</small><b>{preview?.eligible?.EMAIL??"—"}</b></div>
     <div className="health-item"><small>SMTP status</small><b>{preview?(preview.emailConfigured?"Configured":"Not configured"):"Checking…"}</b></div>
    </div>
    {form.channels.includes("EMAIL")&&!preview?.emailConfigured&&<p className="error">Email is not configured. Configure the existing SMTP settings before sending an email campaign.</p>}
    <button className="primary" disabled={busy||!form.title.trim()||!form.body.trim()||!form.channels.length||(form.channels.includes("EMAIL")&&!preview?.emailConfigured)}>{busy?"Queuing campaign…":"Preview & queue campaign"}</button>
   </form>
  </section>
  <section className="panel">
   <div className="panel-head"><div><h3>Campaign history</h3><p>Recent campaign queue status and aggregate delivery counts.</p></div></div>
   {history.length?history.map(c=><div className="rowitem" key={c.id}><div><b>{c.title}</b><small>{(c.channels||[]).join(" + ")} · {new Date(c.createdAt).toLocaleString()} · {c.recipientCount} channel deliveries</small><small>{c.sentCount} sent · {c.failedCount} failed · {c.skippedCount||0} skipped</small></div><span className={"tag "+String(c.status||"").toLowerCase()}>{c.status}</span></div>):<p className="muted">No campaigns have been created yet.</p>}
  </section>
 </div>;
}
