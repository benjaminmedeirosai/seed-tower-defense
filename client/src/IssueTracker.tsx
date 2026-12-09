import { useEffect, useState } from "react";
import { OverlaySheet } from "./OverlaySheet";
import { useIssueChannel, FeedbackConnectionStatus } from "./IssueReport";
import { downloadAllFeedback, downloadIssue, issueReporter, listIssues, saveIssue, setIssueStatus, type StoredIssue } from "./issue-store";
import { downloadFeedbackAttachment } from "./feedback-attachments";

export function IssueTracker({ onClose, initialFilter = "all" }: { onClose(): void; initialFilter?: "all" | "open" }) {
  const [reports, setReports] = useState<StoredIssue[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState(initialFilter);
  const channel = useIssueChannel();
  const self = issueReporter();
  useEffect(() => {
    let active = true;
    const refresh = () => { void listIssues().then(records => { if (active) setReports(records); }).catch(error => { if (active) setMessage(String(error)); }); };
    refresh(); window.addEventListener("seed-issues-changed", refresh);
    const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("seed-issues") : undefined;
    if (bc) bc.onmessage = refresh;
    return () => { active = false; bc?.close(); window.removeEventListener("seed-issues-changed", refresh); };
  }, []);
  const report = reports.find(r => r.id === selected);
  return <OverlaySheet title="Feedback history" onClose={onClose}>
    <div className="issueTracker">
      {channel.available && <FeedbackConnectionStatus connected={channel.connected} message={channel.message} retry={channel.retry} />}
      <div className="issueReportActions"><button type="button" onClick={() => downloadAllFeedback(reports)}>Export all feedback</button><a className="feedbackDataLink" href={`?lobby=${encodeURIComponent(new URLSearchParams(location.search).get("lobby") ?? "main")}&feedback=1`} target="_blank" rel="noreferrer">Open feedback link</a></div>
      {report ? <article>
        <button type="button" onClick={() => setSelected(null)}>← All feedback ({reports.length})</button>
        <h3>{report.status === "fixed" ? "Fixed" : "Open"} · {report.reporter.name}</h3>
        <p>{report.reporter.device} · {new Date(report.diagnostics.capturedAt).toLocaleString()}</p>
        <p className="issueDescription">{report.description || "No description"}</p>
        <p>{report.sharedAt ? "Shared · receipt confirmed" : report.reporter.id !== self.id ? "Synced from another device" : "Not shared by this device"}{report.published ? " · Available for sync" : " · Local only"}</p>
        <div className="issueReportActions">
          <button type="button" disabled={busy} onClick={async () => {
            setBusy(true); try { await setIssueStatus(report, report.status === "fixed" ? "open" : "fixed"); }
            catch (error) { setMessage(String(error)); } finally { setBusy(false); }
          }}>{report.status === "fixed" ? "Reopen feedback" : "Mark fixed"}</button>
          <button type="button" onClick={() => downloadIssue(report)}>Export feedback</button>
          {channel.available && <button type="button" disabled={busy || !channel.connected} onClick={async () => {
            setBusy(true); const shared = { ...report, published: true }; setMessage("");
            try { await saveIssue(shared); await channel.send(shared); await saveIssue(shared, "shared"); setMessage("Receipt confirmed. Saved on both devices."); }
            catch (error) { setMessage("Local copy is safe. " + String(error)); } finally { setBusy(false); }
          }}>{report.sharedAt ? "Share again" : "Share feedback"}</button>}
        </div>
        {(report.attachments ?? []).map((attachment, i) => <figure key={i}>
          {attachment.type === "image/jpeg" && attachment.data.startsWith("data:image/jpeg;") && <img src={attachment.data} alt={attachment.name} />}
          <button type="button" onClick={() => downloadFeedbackAttachment(attachment)}>📎 Download {attachment.name}</button>
        </figure>)}
        {report.screenshots.map((src, i) => <img key={i} src={src} alt={`Feedback image ${i + 1}`} />)}
        <details><summary>Game state and diagnostics</summary><pre>{JSON.stringify({ context: report.context, diagnostics: report.diagnostics, gameState: report.gameState }, null, 2)}</pre></details>
      </article> : <>
        <label className="feedbackFilter">Show <select aria-label="Feedback filter" value={filter} onChange={event => setFilter(event.target.value as "all" | "open")}><option value="all">All feedback</option><option value="open">Open feedback</option></select></label>
        {!reports.length && <p>No feedback saved yet.</p>}
        {filter === "open" && reports.length > 0 && !reports.some(item => item.status === "open") && <p>No open feedback.</p>}
        <ul>{reports.filter(item => filter === "all" || item.status === "open").map(item => <li key={item.id}><button type="button" onClick={() => setSelected(item.id)}>
          <strong>{item.status === "fixed" ? "✓ Fixed" : "Open"} · {item.description.slice(0, 100) || "No description"}</strong>
          <small>{item.reporter.name} · {item.reporter.device} · {new Date(item.diagnostics.capturedAt).toLocaleString()}</small>
          <small>{item.sharedAt ? "Shared" : item.reporter.id !== self.id ? "Synced" : "Not shared"} · {item.published ? "Sync enabled" : "Local only"}</small>
        </button></li>)}</ul>
      </>}
      {message && <p role="status">{message}</p>}
    </div>
  </OverlaySheet>;
}
