import { useEffect, useRef, useState } from "react";
import { OverlaySheet } from "./OverlaySheet";
import { prepareFeedbackAttachment, MAX_FEEDBACK_ATTACHMENTS, MAX_FEEDBACK_ATTACHMENT_DATA, type FeedbackAttachment } from "./feedback-attachments";
import { issueId, issueReporter, saveIssue, type StoredIssue } from "./issue-store";
import { connectIssueReceiver, type IssueConnection } from "./issue-sharing";
import { readDeviceStats } from "./match-settings";

/** Capture the visible layout before opening the report changes it. */
export function captureIssueDiagnostics() {
  const rect = (element: Element) => {
    const r = element.getBoundingClientRect();
    const css = getComputedStyle(element);
    return { x: r.x, y: r.y, width: r.width, height: r.height,
      clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight,
      overflow: css.overflow, touchAction: css.touchAction,
      gridColumns: css.gridTemplateColumns, gridRows: css.gridTemplateRows };
  };
  return {
    capturedAt: new Date().toISOString(), userAgent: navigator.userAgent,
    page: location.origin + location.pathname,
    assets: Array.from(document.querySelectorAll("script[src], link[rel=stylesheet]")).map(el => el.getAttribute("src") ?? el.getAttribute("href")),
    device: readDeviceStats(), language: navigator.language,
    viewport: window.visualViewport && { width: visualViewport!.width, height: visualViewport!.height,
      scale: visualViewport!.scale, offsetLeft: visualViewport!.offsetLeft, offsetTop: visualViewport!.offsetTop },
    screenOrientation: screen.orientation?.type,
    supports: { containerUnits: CSS.supports("width", "1cqh"), aspectRatio: CSS.supports("aspect-ratio", "1"), dynamicViewport: CSS.supports("height", "100dvh") },
    frame: document.querySelector(".game")?.getAttribute("data-display-frame"),
    layout: Object.fromEntries(["html", "body", ".phone-frame", ".game", "#topbar", "#boardWrap", "#board", ".farmerDock"].map(selector => {
      const el = document.querySelector(selector); return [selector, el ? rect(el) : null];
    })),
    tiles: Array.from(document.querySelectorAll("#board .tile")).map(el => ({ label: el.getAttribute("aria-label"), ...rect(el) })),
  };
}

export type IssueSnapshot = { gameState: unknown; context: unknown; diagnostics: ReturnType<typeof captureIssueDiagnostics> };

export function useIssueChannel() {
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const connection = useRef<IssueConnection | null>(null);
  const available = true;
  useEffect(() => {
    if (!available) return;
    connection.current = connectIssueReceiver((ready, text) => { setConnected(ready); setMessage(text); });
    return () => { connection.current?.close(); connection.current = null; };
  }, [available, attempt]);
  return { available, connected, message, retry: () => { setConnected(false); setAttempt(n => n + 1); },
    send: async (report: StoredIssue) => { if (!connection.current) throw new Error("No feedback device is connected."); await connection.current.send(report); } };
}

export function FeedbackConnectionStatus({ connected, message, retry }: { connected: boolean; message: string; retry(): void }) {
  const connecting = !connected && /connecting|checking/i.test(message);
  return <div className="feedbackConnection" role="status" data-connected={connected} title={message}>
    <span className="feedbackConnectionIcon" aria-hidden="true">{connected ? "●" : connecting ? "◌" : "○"}</span>
    <span>{connected ? "Connected" : connecting ? "Connecting…" : "Not connected"}</span>
    {!connected && !connecting && <button type="button" onClick={retry}>Retry</button>}
  </div>;
}

function insertFeedbackText(editor: HTMLElement, text: string): void {
  const selection = window.getSelection();
  if (selection?.rangeCount && editor.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0); range.deleteContents();
    const node = document.createTextNode(text); range.insertNode(node); range.setStartAfter(node); range.collapse(true);
    selection.removeAllRanges(); selection.addRange(range);
  } else editor.append(document.createTextNode(text));
}
async function pastedImageFile(src: string): Promise<File> {
  const blob = await (await fetch(src)).blob();
  return new File([blob], "Pasted image.png", { type: blob.type || "image/png" });
}

export function IssueReport({ snapshot, onClose, onViewFeedback }: { snapshot: IssueSnapshot; onClose(): void; onViewFeedback(openOnly: boolean): void }) {
  const [id] = useState(issueId);
  const [reporter] = useState(issueReporter);
  const channel = useIssueChannel();
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<FeedbackAttachment[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);
  const [shared, setShared] = useState(false);
  const [operation, setOperation] = useState<"save" | "share" | null>(null);
  useEffect(() => { setSaved(false); setShared(false); }, [description, attachments]);
  const report = (published: boolean): StoredIssue => ({ format: "seed-tower-defense-issue-v1", id,
    description, reporter, ...snapshot, screenshots: [], attachments, published, updatedAt: new Date().toISOString(),
    status: "open", statusUpdatedAt: snapshot.diagnostics.capturedAt, statusBy: reporter.id });
  const save = async (share: boolean) => {
    setBusy(true); setOperation(share ? "share" : "save"); setMessage("");
    try {
      const saved = report(share);
      if (JSON.stringify(saved).length > 8 * 1024 * 1024) throw new Error("Feedback is too large. Remove an attachment and try again.");
      await saveIssue(saved); setSaved(true);
      if (!share) return;
      try { await channel.send(saved); await saveIssue(saved, "shared"); setShared(true); }
      catch (error) { setMessage("Saved here. " + (error instanceof Error ? error.message : "Sharing failed; retry from Feedback history.")); }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this report."); }
    finally { setBusy(false); setOperation(null); }
  };
  const attach = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true); setMessage("");
    try {
      if (attachments.length + files.length > MAX_FEEDBACK_ATTACHMENTS) throw new Error("Attach up to 8 files.");
      const added = await Promise.all(files.map(prepareFeedbackAttachment));
      if ([...attachments, ...added].reduce((sum, a) => sum + a.data.length, 0) > MAX_FEEDBACK_ATTACHMENT_DATA) throw new Error("Attachments are too large together. Remove a file and try again.");
      setAttachments(current => [...current, ...added]);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not attach files."); }
    finally { setBusy(false); }
  };
  if (shared) return <OverlaySheet adaptive compact title="Thank you" onClose={onClose}>
    <div className="feedbackThanks">
      <span className="feedbackSuccessIcon" aria-hidden="true">✓</span>
      <h3>Thanks for your feedback!</h3>
      <p>Saved here and received by a connected device.</p>
      <div className="issueReportActions"><button type="button" disabled>✓ Saved</button><button type="button" disabled>✓ Shared</button></div>
      <button type="button" onClick={() => onViewFeedback(true)}>View all open feedback</button>
      <button type="button" onClick={() => onViewFeedback(false)}>View all feedback</button>
    </div>
  </OverlaySheet>;
  return <OverlaySheet adaptive compact title="Send feedback" onClose={onClose}>
    <div className="issueReport">
      <div className="feedbackComposer">
        <label className="feedbackLabel" htmlFor="feedback-message">What’s on your mind?</label>
        <div id="feedback-message" className="feedbackEditor" role="textbox" aria-label="Feedback message" aria-multiline="true" contentEditable={!busy} suppressContentEditableWarning data-placeholder="Share an idea, describe a problem, or paste an image…"
          onInput={event => {
            const editor = event.currentTarget;
            const images = Array.from(editor.querySelectorAll("img"));
            const sources = images.map(image => image.src).filter(src => src.startsWith("data:image/") || src.startsWith("blob:"));
            images.forEach(image => image.remove());
            setDescription(editor.innerText.slice(0, 20_000));
            if (sources.length) void Promise.all(sources.map(pastedImageFile)).then(attach).catch(() => setMessage("Could not read the pasted image. Use Attach files to select it."));
          }}
          onPaste={event => {
            event.preventDefault();
            const editor = event.currentTarget;
            const items = Array.from(event.clipboardData.items).filter(item => item.kind === "file").flatMap(item => { const file = item.getAsFile(); return file ? [file] : []; });
            const files = items.length ? items : Array.from(event.clipboardData.files);
            const text = event.clipboardData.getData("text/plain");
            if (text) insertFeedbackText(editor, text);
            setDescription(editor.innerText.slice(0, 20_000));
            if (files.length) { void attach(files); return; }
            const html = event.clipboardData.getData("text/html");
            if (html) {
              const sources = Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("img")).map(image => image.getAttribute("src") ?? "").filter(src => src.startsWith("data:image/"));
              if (sources.length) void Promise.all(sources.map(pastedImageFile)).then(attach).catch(() => setMessage("Could not read the pasted image. Use Attach files to select it."));
            }
          }} />
        <input ref={fileInput} type="file" multiple hidden disabled={busy} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void attach(files); }} />
        <div className="feedbackTools"><button type="button" className="feedbackAttach" disabled={busy || attachments.length >= MAX_FEEDBACK_ATTACHMENTS} onClick={() => fileInput.current?.click()}>📎 Attach files</button>
        <button type="button" className="feedbackPaste" disabled={busy || attachments.length >= MAX_FEEDBACK_ATTACHMENTS} onClick={async () => {
          if (!window.isSecureContext || !navigator.clipboard?.read) { setMessage("This browser needs HTTPS for clipboard image access. Use Attach files to choose the image on this connection."); return; }
          try {
            const items = await navigator.clipboard.read();
            const files: File[] = [];
            for (const item of items) {
              const type = item.types.find(type => type.startsWith("image/"));
              if (type) files.push(new File([await item.getType(type)], "Pasted image.png", { type }));
            }
            if (!files.length) { setMessage("No image found on the clipboard. Copy an image or use Attach files."); return; }
            await attach(files);
          } catch { setMessage("Clipboard image access was blocked. Allow clipboard access, paste into the message, or use Attach files."); }
        }}>📋 Paste image</button></div>
        <small>Paste images or attach files · up to 8 attachments.</small>
        <div className="feedbackAttachments">
          {attachments.map((attachment, i) => <figure key={i}>
            {attachment.type === "image/jpeg" && attachment.data.startsWith("data:image/jpeg;") && <img src={attachment.data} alt={attachment.name} />}
            <figcaption>📎 {attachment.name}</figcaption>
            <button type="button" aria-label={`Remove attachment ${i + 1}: ${attachment.name}`} disabled={busy} onClick={() => setAttachments(current => current.filter((_, n) => n !== i))}>Remove</button>
          </figure>)}
        </div>
      </div>
      <div className="feedbackDelivery"><small>Save on this device, or share with connected players.</small>
      {channel.available && <FeedbackConnectionStatus connected={channel.connected} message={channel.message} retry={channel.retry} />}</div>
      <div className="issueReportActions feedbackSubmitActions"><button type="button" disabled={busy || saved} onClick={() => void save(false)}>{operation === "save" ? "Saving…" : saved ? "✓ Saved" : "Save feedback"}</button>
      {channel.available && <button type="button" className="feedbackPrimary" disabled={busy || !channel.connected || shared} onClick={() => void save(true)}>{operation === "share" ? "Sharing…" : shared ? "✓ Shared" : "Share feedback"}</button>}<button type="button" className="feedbackHistoryLink" onClick={() => onViewFeedback(false)}>View all feedback</button></div>
      {message && <p role="status">{message}</p>}
    </div>
  </OverlaySheet>;
}
