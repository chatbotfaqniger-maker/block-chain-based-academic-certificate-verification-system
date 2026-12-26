import React, { useEffect, useRef, useState } from "react";
import { MessageCircle, Send, ShieldCheck, Sparkles, X, ThumbsUp, ThumbsDown } from "lucide-react";

const suggestionsFor = role => {
  if (role === "ADMIN") return ["How do I review an organization?", "What should I check before approving a capability?", "Explain the audit activity module."];
  if (role === "GRADUATE") return ["How do I activate my student record?", "How do I share a certificate safely?", "How do I respond to a document-access request?"];
  if (role === "EMPLOYER") return ["How do I register my organization?", "How do issuer and verifier permissions work?", "How do I request graduate consent?"];
  return ["What is VERITY?", "How can an institution issue credentials?", "How can an employer verify a certificate?"];
};

export default function AiAssistant({ user = null }) {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState([]);
  const [feedback, setFeedback] = useState({});
  const [workspace, setWorkspace] = useState(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const endRef = useRef(null);

  useEffect(() => {
    if (!open || !user?.role) return;
    let active = true;
    setWorkspaceBusy(true);
    setWorkspaceError("");
    const token = localStorage.getItem("verity_token");
    fetch("/api/ai/workspace-summary", { headers: token ? { Authorization: "Bearer " + token } : {} })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Workspace summary is unavailable.");
        return data.summary;
      })
      .then(summary => { if (active) setWorkspace(summary); })
      .catch(error => { if (active) setWorkspaceError(error.message || "Workspace summary is unavailable."); })
      .finally(() => { if (active) setWorkspaceBusy(false); });
    return () => { active = false; };
  }, [open, user?.role]);

  useEffect(() => {
    let active = true;
    fetch("/api/health").then(response => response.json()).then(data => {
      if (active) setAvailable(Boolean(data?.aiAssistant?.enabled && data?.aiAssistant?.providerConfigured));
    }).catch(() => { if (active) setAvailable(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);

  if (!available) return null;

  async function sendQuestion(value = message) {
    const question = String(value || "").trim();
    if (!question || busy) return;
    setMessage("");
    setError("");
    setMessages(current => [...current, { role: "user", content: question }]);
    setBusy(true);
    try {
      const token = localStorage.getItem("verity_token");
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ message: question })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "VERITY AI could not answer right now.");
      setMessages(current => [...current, {
        role: "assistant",
        content: data.answer || "I could not confirm that from the approved VERITY guidance.",
        citations: data.citations || [],
        status: data.status
      }]);
    } catch (requestError) {
      setError(requestError.message || "Unable to reach VERITY AI.");
    } finally {
      setBusy(false);
    }
  }

  async function submitFeedback(index, item, rating) {
    if (feedback[index] || !item?.content) return;
    try {
      const token = localStorage.getItem("verity_token");
      const response = await fetch("/api/ai/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({
          answer: item.content,
          rating,
          ...(rating === "NOT_HELPFUL" ? { reason: "OTHER" } : {}),
          sourcePaths: (item.citations || []).map(source => source.source).filter(Boolean)
        })
      });
      if (!response.ok) throw new Error("Feedback could not be saved.");
      setFeedback(current => ({ ...current, [index]: rating }));
    } catch {
      setError("Your feedback could not be saved. Please try again.");
    }
  }

  return <div className="verity-ai">
    {open && <section className="verity-ai-panel" role="dialog" aria-modal="false" aria-label="VERITY AI assistant">
      <header className="verity-ai-header">
        <div className="verity-ai-brand"><span><ShieldCheck size={19}/></span><div><b>VERITY AI</b><small>Platform guidance assistant</small></div></div>
        <button type="button" className="verity-ai-close" aria-label="Close assistant" onClick={() => setOpen(false)}><X size={19}/></button>
      </header>
      <div className="verity-ai-thread" aria-live="polite">
      {user?.role && <section className="verity-ai-workspace" aria-label="Workspace intelligence">
        <div className="verity-ai-workspace-heading"><b>Your workspace snapshot</b><button type="button" onClick={() => { setWorkspace(null); setOpen(false); setTimeout(() => setOpen(true), 0); }}>Refresh</button></div>
        {workspaceBusy && <small>Loading your authorized workspace summary…</small>}
        {workspaceError && <small className="verity-ai-error" role="status">{workspaceError}</small>}
        {workspace?.metrics && <div className="verity-ai-workspace-metrics">{Object.entries(workspace.metrics).flatMap(([group, value]) => value && typeof value === "object" ? Object.entries(value).map(([key, amount]) => [group + " " + key, amount]) : [[group, value]]).filter(([, amount]) => typeof amount === "number").map(([label, amount]) => <div key={label}><strong>{amount.toLocaleString()}</strong><small>{label.replace(/([A-Z])/g, " $1").replace(/_/g, " ")}</small></div>)}</div>}
      </section>}
        {!messages.length && <div className="verity-ai-welcome"><span><Sparkles size={19}/></span><h3>Welcome to VERITY.</h3><p>Ask me how the platform works, where to find a feature, or how to complete a supported workflow. I use approved VERITY guidance and show my sources.</p><div className="verity-ai-suggestions">{suggestionsFor(user?.role).map(item => <button type="button" key={item} onClick={() => sendQuestion(item)}>{item}</button>)}</div></div>}
        {messages.map((item, index) => <article className={"verity-ai-message "+item.role} key={index}><div>{item.content}</div>{item.citations?.length>0&&<div className="verity-ai-citations"><small>VERITY sources</small>{item.citations.map(source=><span key={source.id}>{source.title}</span>)}</div>}{item.role==="assistant"&&item.status==="answered"&&<div className="verity-ai-feedback"><small>Was this answer helpful?</small>{feedback[index]?<span>Thank you for your feedback.</span>:<><button type="button" aria-label="Helpful answer" onClick={()=>submitFeedback(index,item,"HELPFUL")}><ThumbsUp size={15}/></button><button type="button" aria-label="Not helpful answer" onClick={()=>submitFeedback(index,item,"NOT_HELPFUL")}><ThumbsDown size={15}/></button></>}</div>}</article>)}
        {busy&&<div className="verity-ai-message assistant pending">VERITY AI is checking approved guidance…</div>}
        <div ref={endRef}/>
      </div>
      {error&&<p className="verity-ai-error" role="alert">{error}</p>}
      <form className="verity-ai-compose" onSubmit={event=>{event.preventDefault();sendQuestion();}}>
        <input value={message} onChange={event=>setMessage(event.target.value)} maxLength={2000} placeholder="Ask VERITY AI…" aria-label="Your question" disabled={busy}/>
        <button type="submit" aria-label="Send question" disabled={busy||message.trim().length<2}><Send size={17}/></button>
      </form>
      <p className="verity-ai-disclaimer">Your question is processed by VERITY’s configured AI provider to generate guidance. Do not share passwords, API keys, access tokens, certificate files or personal student records. AI guidance can be incomplete and cannot approve organizations or change records.</p>
    </section>}
    <button type="button" className="verity-ai-launch" onClick={()=>setOpen(value=>!value)} aria-expanded={open} aria-label={open?"Close VERITY AI":"Open VERITY AI"}>
      {open?<X size={21}/>:<><Sparkles size={18}/> <span>Ask VERITY AI</span></>}
    </button>
  </div>;
}
