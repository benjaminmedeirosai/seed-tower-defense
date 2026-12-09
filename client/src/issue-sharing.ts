import Peer, { type DataConnection } from "peerjs";
import { issueSync } from "./issue-sync";
import { saveIssue, parseSharedIssue, wireIssue, type StoredIssue } from "./issue-store";

const LABEL = "seed-issue-report-v1";
export const isReceiverDevice = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
export const isIssueDevelopment = () => isReceiverDevice() || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname) || location.hostname.endsWith(".local");
let localReceiverReady = false;
let receiverStatus = "Not connected";
export const issueReceiverStatus = () => receiverStatus;
function updateReceiver(message: string) { receiverStatus = message; window.dispatchEvent(new Event("seed-issue-receiver")); }
async function receiverId(): Promise<string> {
  const response = await fetch(new URL("./issue-receiver.json", location.href), { cache: "no-store" });
  if (!response.ok) throw new Error("Local report receiver is unavailable.");
  const config: unknown = await response.json();
  if (!config || typeof config !== "object" || !("id" in config) || typeof config.id !== "string" || !/^seed-issues-[a-z0-9-]{20,80}$/.test(config.id)) throw new Error("Invalid report receiver configuration.");
  return config.id;
}
/** Only a localhost browser starts the receiver; deployed builds have no receiver config. */
export function startIssueReceiver(): () => void {
  if (!isReceiverDevice()) return () => {};
  let stopped = false; let peer: Peer | undefined;
  const connections = new Set<DataConnection>();
  const links = new Map<DataConnection, ReturnType<typeof issueSync>>();
  updateReceiver("Connecting report receiver…");
  void receiverId().then(id => {
    if (stopped) return;
    peer = new Peer(id);
    peer.on("open", () => { localReceiverReady = true; updateReceiver("This browser is receiving feedback."); });
    peer.on("error", error => { localReceiverReady = false; updateReceiver(error.type === "unavailable-id" ? "Another localhost tab is receiving reports." : "Report receiver disconnected. Reload to reconnect."); });
    peer.on("disconnected", () => { localReceiverReady = false; updateReceiver("Report receiver reconnecting…"); if (!stopped && peer && !peer.destroyed) peer.reconnect(); });
    peer.on("connection", conn => {
      if (conn.label !== LABEL || connections.size >= 4) { conn.close(); return; }
      connections.add(conn);
      conn.on("open", () => links.set(conn, issueSync(message => { if (conn.open) conn.send(message); })));
      conn.on("close", () => { connections.delete(conn); links.get(conn)?.close(); links.delete(conn); });
      conn.on("error", () => { connections.delete(conn); conn.close(); });
      conn.on("data", raw => {
        if (raw && typeof raw === "object" && "type" in raw) { void links.get(conn)?.receive(raw as Record<string, unknown>); return; }
        if (!raw || typeof raw !== "object" || !("kind" in raw)) return;
        if (raw.kind === "ping") { conn.send({ kind: "pong" }); return; }
        if (raw.kind !== "issue" || !("body" in raw)) return;
        void (async () => {
          try { const report = parseSharedIssue(raw.body); await saveIssue(report, "received"); conn.send({ kind: "saved", id: report.id }); }
          catch { conn.send({ kind: "failed", message: "The laptop could not save this report." }); }
        })();
      });
    });
  }).catch(() => updateReceiver("Local report receiver is unavailable. Rebuild and reload."));
  return () => { stopped = true; localReceiverReady = false; links.forEach(link => link.close()); connections.forEach(conn => conn.close()); peer?.destroy(); };
}
export type IssueConnection = { send(report: StoredIssue): Promise<void>; close(): void };
export function connectIssueReceiver(onStatus: (connected: boolean, message: string) => void): IssueConnection {
  let stopped = false; let peer: Peer | undefined; let conn: DataConnection | undefined;
  let sync: ReturnType<typeof issueSync> | undefined;
  let local = false; let ready = false; let lastReply = Date.now();
  let pending: { id: string; resolve(): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> } | undefined;
  const status = (connected: boolean, message: string) => { ready = connected; if (!stopped) onStatus(connected, message); };
  const fail = (message: string) => { status(false, message); if (pending) { clearTimeout(pending.timeout); pending.reject(new Error(message)); pending = undefined; } };
  status(false, "Connecting to the laptop’s report receiver…");
  const initialTimeout = setTimeout(() => { if (!ready) fail("Laptop receiver not connected. Keep its localhost page open, then retry."); }, 20_000);
  void receiverId().then(id => {
    if (stopped) return;
    if (localReceiverReady) { local = true; status(true, "Connected to this browser’s report receiver."); return; }
    peer = new Peer();
    peer.on("open", () => {
      if (stopped || !peer) return;
      conn = peer.connect(id, { label: LABEL, reliable: true });
      conn.on("open", () => { lastReply = Date.now(); conn?.send({ kind: "ping" }); sync = issueSync(message => { if (conn?.open) conn.send(message); }); });
      conn.on("data", raw => {
        if (raw && typeof raw === "object" && "type" in raw) { void sync?.receive(raw as Record<string, unknown>); return; }
        if (!raw || typeof raw !== "object" || !("kind" in raw)) return;
        if (raw.kind === "pong") { lastReply = Date.now(); status(true, "Connected to the laptop’s report receiver."); }
        if (raw.kind === "saved" && "id" in raw && pending && pending.id === raw.id) { clearTimeout(pending.timeout); pending.resolve(); pending = undefined; }
        if (raw.kind === "failed") { if (pending) { clearTimeout(pending.timeout); pending.reject(new Error("The laptop could not save the report.")); pending = undefined; } }
      });
      conn.on("close", () => fail("Laptop receiver disconnected. Your reports remain saved here."));
      conn.on("error", () => fail("Could not connect to the laptop. Your reports remain saved here."));
    });
    peer.on("error", () => fail("Laptop receiver unavailable. Keep its localhost page open, then retry."));
    peer.on("disconnected", () => fail("Report connection lost. Retry to reconnect."));
  }).catch(() => fail("Local report receiver unavailable. Reports can still be saved here."));
  const heartbeat = setInterval(() => {
    if (local) { if (!localReceiverReady) fail("Local receiver disconnected. Retry to reconnect."); return; }
    if (conn?.open) { if (Date.now() - lastReply > 15_000) fail("Laptop receiver stopped responding. Retry to reconnect."); else conn.send({ kind: "ping" }); }
  }, 4000);
  return {
    async send(report) {
      if (!ready) throw new Error("Laptop receiver is not connected.");
      if (local) { await saveIssue(report, "received"); return; }
      if (!conn?.open || pending) throw new Error("Report connection is busy or disconnected.");
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => { pending = undefined; reject(new Error("No save confirmation from the laptop. Your local copy is safe; retry sharing.")); }, 25_000);
        pending = { id: report.id, resolve, reject, timeout };
        try { conn!.send({ kind: "issue", body: JSON.stringify(wireIssue(report)) }); }
        catch { clearTimeout(timeout); pending = undefined; reject(new Error("Could not send report. Your local copy is safe.")); }
      });
    },
    close() { stopped = true; sync?.close(); clearTimeout(initialTimeout); clearInterval(heartbeat); if (pending) { clearTimeout(pending.timeout); pending.reject(new Error("Report connection closed.")); pending = undefined; } conn?.close(); peer?.destroy(); },
  };
}
