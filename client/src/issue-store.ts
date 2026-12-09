import { isFeedbackAttachment, MAX_FEEDBACK_ATTACHMENTS, MAX_FEEDBACK_ATTACHMENT_DATA, type FeedbackAttachment } from "./feedback-attachments";

export type StoredIssue = {
  format: "seed-tower-defense-issue-v1";
  id: string;
  description: string;
  reporter: { id: string; name: string; device: string };
  published: boolean;
  updatedAt: string;
  status: "open" | "fixed";
  statusUpdatedAt: string;
  statusBy: string;
  gameState: unknown;
  context: unknown;
  diagnostics: { capturedAt: string; [key: string]: unknown };
  screenshots: string[];
  attachments?: FeedbackAttachment[];
  savedAt?: string;
  sharedAt?: string;
  receivedAt?: string;
};
export function issueReporter() {
  let id = ""; let name = "";
  try { id = localStorage.getItem("seed-issue-device") ?? ""; name = localStorage.getItem("seed-tower-defense:player-name") ?? ""; } catch { /* Storage may be restricted. */ }
  if (!id) { id = issueId(); try { localStorage.setItem("seed-issue-device", id); } catch { /* Session identity. */ } }
  const ua = navigator.userAgent;
  const device = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Browser";
  return { id, name: name || device + " " + id.slice(-4), device };
}
export const issueId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("seed-tower-defense-issues", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("reports", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Browser feedback storage is unavailable."));
  });
}
export async function saveIssue(report: StoredIssue, status: "saved" | "shared" | "received" = "saved"): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("reports", "readwrite");
      const store = tx.objectStore("reports");
      const current = store.get(report.id);
      current.onsuccess = () => {
        const previous = current.result as StoredIssue | undefined;
        store.put(mergeIssue(previous, report, status));
      };
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(new Error("Could not save feedback. Browser storage may be full."));
    });
    window.dispatchEvent(new Event("seed-issues-changed"));
    if (typeof BroadcastChannel !== "undefined") { const channel = new BroadcastChannel("seed-issues"); channel.postMessage("changed"); channel.close(); }
  } finally { db.close(); }
}
export async function listIssues(): Promise<StoredIssue[]> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction("reports").objectStore("reports").getAll();
      request.onsuccess = () => resolve((request.result as StoredIssue[]).sort((a, b) => b.diagnostics.capturedAt.localeCompare(a.diagnostics.capturedAt)));
      request.onerror = () => reject(new Error("Could not load saved feedback."));
    });
  } finally { db.close(); }
}
export function downloadIssue(report: StoredIssue): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = `seed-feedback-${report.id}.json`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function issueVersion(report: StoredIssue): string { return [report.updatedAt, report.statusUpdatedAt, report.status, report.statusBy].join("|"); }
export function wireIssue(report: StoredIssue): StoredIssue {
  const { savedAt, sharedAt, receivedAt, ...shared } = report;
  return shared;
}
export function mergeIssue(previous: StoredIssue | undefined, incoming: StoredIssue, delivery: "saved" | "shared" | "received"): StoredIssue {
  const body = previous && previous.updatedAt > incoming.updatedAt ? previous : incoming;
  const statusKey = (r: StoredIssue) => [r.statusUpdatedAt, r.status, r.statusBy].join("|");
  const state = previous && statusKey(previous) > statusKey(incoming) ? previous : incoming;
  const now = new Date().toISOString();
  return { ...body, published: !!(previous?.published || incoming.published || delivery !== "saved"),
    status: state.status, statusUpdatedAt: state.statusUpdatedAt, statusBy: state.statusBy,
    savedAt: previous?.savedAt ?? now,
    sharedAt: delivery === "shared" ? now : previous?.sharedAt,
    receivedAt: delivery === "received" ? previous?.receivedAt ?? now : previous?.receivedAt };
}
export async function setIssueStatus(report: StoredIssue, status: "open" | "fixed"): Promise<void> {
  const updated = new Date(Math.max(Date.now(), Date.parse(report.statusUpdatedAt) + 1)).toISOString();
  await saveIssue({ ...report, status, statusUpdatedAt: updated, statusBy: issueReporter().id });
}
export function parseSharedIssue(body: unknown): StoredIssue {
  if (typeof body !== "string" || body.length > 8 * 1024 * 1024) throw new Error("Report is too large.");
  const report = JSON.parse(body) as StoredIssue;
  if (report.attachments !== undefined && (!Array.isArray(report.attachments) || report.attachments.length > MAX_FEEDBACK_ATTACHMENTS
    || !report.attachments.every(isFeedbackAttachment) || report.attachments.reduce((sum, a) => sum + a.data.length, 0) > MAX_FEEDBACK_ATTACHMENT_DATA)) throw new Error("Invalid feedback attachments.");
  if (report.format !== "seed-tower-defense-issue-v1" || typeof report.id !== "string" || report.id.length > 100
    || typeof report.description !== "string" || report.description.length > 20_000 || !report.diagnostics
    || !Number.isFinite(Date.parse(report.diagnostics.capturedAt)) || !report.gameState || !Array.isArray(report.screenshots)
    || report.screenshots.length > 4 || !report.screenshots.every(image => typeof image === "string" && image.length <= 480_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))
    || !report.reporter || typeof report.reporter.id !== "string" || typeof report.reporter.name !== "string" || typeof report.reporter.device !== "string"
    || !Number.isFinite(Date.parse(report.updatedAt)) || !Number.isFinite(Date.parse(report.statusUpdatedAt))
    || !["open", "fixed"].includes(report.status) || typeof report.statusBy !== "string" || !report.published) throw new Error("Invalid report.");
  return wireIssue(report);
}

export function downloadAllFeedback(reports: StoredIssue[]): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ format: "seed-feedback-export-v1", exportedAt: new Date().toISOString(), reports }, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = "seed-feedback.json"; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
