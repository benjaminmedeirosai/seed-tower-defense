import { issueVersion, listIssues, parseSharedIssue, saveIssue, wireIssue, type StoredIssue } from "./issue-store";

const feedbackLinks = new Set<{ share(report: StoredIssue): Promise<void> }>();
export const feedbackPeerCount = () => feedbackLinks.size;
const peersChanged = () => window.dispatchEvent(new Event("seed-feedback-peers"));
export async function shareFeedbackWithPeers(report: StoredIssue): Promise<void> {
  for (const link of feedbackLinks) { try { await link.share(report); return; } catch { /* Try another connected peer. */ } }
  throw new Error("No connected device confirmed receipt. Your feedback remains saved here.");
}

/** Exchange only explicitly shared reports. Private drafts never leave their browser. */
export function issueSync(send: (message: Record<string, unknown>) => void) {
  let closed = false;
  let pending: string | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  const queue = new Set<string>();
  const deliveries = new Map<string, { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const link = { async share(report: StoredIssue) {
    if (closed) throw new Error("Peer disconnected.");
    const request = `${report.id}-${Date.now()}-${Math.random()}`;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { deliveries.delete(request); reject(new Error("Peer did not confirm receipt.")); }, 20_000);
      deliveries.set(request, { resolve, reject, timer });
      try { send({ type: "issue-delivery", request, payload: JSON.stringify(wireIssue(report)) }); }
      catch (error) { clearTimeout(timer); deliveries.delete(request); reject(error); }
    });
  } };
  feedbackLinks.add(link); peersChanged();
  async function announce() {
    if (closed) return;
    try {
      const records = (await listIssues()).filter(r => r.published);
      if (closed) return;
      for (let i = 0; i < records.length; i += 64) send({ type: "issue-index", records: records.slice(i, i + 64).map(r => ({ id: r.id, version: issueVersion(r) })) });
    } catch { /* Storage failures must not interrupt a game. */ }
  }
  function changed() { clearTimeout(debounce); debounce = setTimeout(() => void announce(), 100); }
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("seed-issues") : undefined;
  if (channel) channel.onmessage = changed;
  window.addEventListener("seed-issues-changed", changed);
  async function next() {
    if (closed || pending) return;
    const id = queue.values().next().value as string | undefined;
    if (!id) return;
    queue.delete(id); pending = id; send({ type: "issue-request", id });
    timeout = setTimeout(() => { pending = undefined; void next(); }, 15_000);
  }
  void announce();
  return {
    async receive(message: Record<string, unknown>) {
      if (closed) return;
      try {
        if (message.type === "issue-delivered" && typeof message.request === "string") {
          const delivery = deliveries.get(message.request);
          if (delivery) { clearTimeout(delivery.timer); deliveries.delete(message.request); message.ok === true ? delivery.resolve() : delivery.reject(new Error("Peer could not save feedback.")); }
        } else if (message.type === "issue-delivery" && typeof message.request === "string" && message.request.length <= 250) {
          try { const report = parseSharedIssue(message.payload); await saveIssue(report, "received"); send({ type: "issue-delivered", request: message.request, ok: true }); }
          catch { send({ type: "issue-delivered", request: message.request, ok: false }); }
        } else if (message.type === "issue-index" && Array.isArray(message.records) && message.records.length <= 64) {
          const known = new Map((await listIssues()).map(r => [r.id, issueVersion(r)]));
          for (const row of message.records) if (row && typeof row === "object" && typeof row.id === "string" && row.id.length <= 100 && typeof row.version === "string" && known.get(row.id) !== row.version && pending !== row.id && queue.size < 256) queue.add(row.id);
          void next();
        } else if (message.type === "issue-request" && typeof message.id === "string") {
          const report = (await listIssues()).find(r => r.id === message.id && r.published);
          send({ type: "issue-record", id: message.id, payload: report ? JSON.stringify(wireIssue(report)) : "" });
        } else if (message.type === "issue-record" && pending && message.id === pending) {
          clearTimeout(timeout);
          try { const report = parseSharedIssue(message.payload); if (report.id === pending) await saveIssue(report, "received"); } catch { /* Ignore malformed records. */ }
          pending = undefined; void next();
        }
      } catch { /* An unavailable issue store must not break multiplayer. */ }
    },
    close() { closed = true; feedbackLinks.delete(link); peersChanged(); deliveries.forEach(d => { clearTimeout(d.timer); d.reject(new Error("Peer disconnected.")); }); deliveries.clear(); clearTimeout(timeout); clearTimeout(debounce); channel?.close(); window.removeEventListener("seed-issues-changed", changed); queue.clear(); },
  };
}
