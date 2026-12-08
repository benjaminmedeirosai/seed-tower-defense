import { useState } from "react";
import { OverlaySheet } from "./OverlaySheet";
import { prepareScreenshot } from "./screenshot";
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

export function IssueReport({ snapshot, onClose }: { snapshot: IssueSnapshot; onClose(): void }) {
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const file = () => new File([JSON.stringify({ format: "seed-tower-defense-issue-v1", description, ...snapshot, screenshots: images }, null, 2)],
    `seed-issue-${snapshot.diagnostics.capturedAt.replace(/[:.]/g, "-")}.json`, { type: "application/json" });
  return <OverlaySheet compact title="Report issue" onClose={onClose}>
    <div className="issueReport">
      <p>Describe what happened and what you expected. The report includes this game’s state and device, viewport, and tile sizing diagnostics.</p>
      <label>What went wrong?<textarea rows={4} value={description} onChange={e => setDescription(e.target.value)} /></label>
      <label>Attach screenshots (up to 4)<input type="file" accept="image/*" multiple disabled={busy || images.length >= 4}
        onChange={async e => {
          const files = Array.from(e.target.files ?? []).slice(0, 4 - images.length); e.target.value = "";
          setBusy(true); setMessage("");
          try { const added = await Promise.all(files.map(prepareScreenshot)); setImages(current => [...current, ...added]); }
          catch (error) { setMessage(error instanceof Error ? error.message : "Could not attach screenshots."); }
          finally { setBusy(false); }
        }} /></label>
      {images.map((src, i) => <figure key={src}><img src={src} alt={`Attached screenshot ${i + 1}`} /><button type="button" onClick={() => setImages(current => current.filter((_, n) => n !== i))}>Remove screenshot {i + 1}</button></figure>)}
      <p>Save the report, then attach the file when reporting the issue. Nothing is uploaded automatically.</p>
      <div className="issueReportActions"><button type="button" disabled={busy} onClick={() => {
        const report = file(); const url = URL.createObjectURL(report); const link = document.createElement("a");
        link.href = url; link.download = report.name; document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000); setMessage("Report ready. Check your browser’s downloads.");
      }}>Save report</button>
      {typeof navigator.share === "function" && <button type="button" disabled={busy} onClick={async () => {
        const report = file();
        if (!navigator.canShare?.({ files: [report] })) { setMessage("File sharing is unavailable here. Use Save report instead."); return; }
        try { await navigator.share({ files: [report], title: "Seed Tower Defense issue" }); setMessage("Report shared."); }
        catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setMessage("Could not share. Use Save report instead."); }
      }}>Share report</button>}</div>
      {message && <p role="status">{message}</p>}
    </div>
  </OverlaySheet>;
}
