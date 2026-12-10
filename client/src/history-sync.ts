import { deserializeRun, historyProfile, renameHistoryPlayer, MAX_RUN_BYTES, readArchive, storeRun, validRunId, type MatchRun } from "./match-history";

const PAGE_SIZE = 64;
export const HISTORY_CHUNK_SIZE = 16 * 1024;
const encoder = new TextEncoder();
type Dependencies = { read: typeof readArchive; store: typeof storeRun; profile: typeof historyProfile; error: (message: string) => void; rename: typeof renameHistoryPlayer };

export function historySync(send: (message: Record<string, unknown>) => void, overrides: Partial<Dependencies> = {}) {
  const deps: Dependencies = {
    read: readArchive, store: storeRun, profile: historyProfile, rename: renameHistoryPlayer,
    error: message => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("history-sync-error", { detail: message })); },
    ...overrides,
  };
  let closed = false;
  let inFlight: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let parts: string[] = [], partCount = 0, receivedBytes = 0;
  const queue = new Set<string>();
  const local = deps.read().then(runs => new Map(runs.map(run => [run.id, run])));
  function reset() {
    clearTimeout(timer); inFlight = undefined; parts = []; partCount = 0; receivedBytes = 0;
  }
  function deadline() {
    clearTimeout(timer);
    timer = setTimeout(() => { deps.error("Game history transfer timed out. Reconnect to retry."); reset(); void next(); }, 30_000);
  }
  async function next() {
    const known = await local;
    if (closed || inFlight) return;
    for (const id of queue) {
      queue.delete(id);
      if (known.has(id)) continue;
      inFlight = id; deadline(); send({ type: "history-request", id, protocol: 2 }); break;
    }
  }
  async function finish(payload: unknown) {
    const id = inFlight;
    if (!id) return;
    clearTimeout(timer);
    const run = deserializeRun(payload, id);
    if (run) {
      const known = await local;
      if (!closed && !known.has(run.id) && (run.mode !== "solo" || run.playerId !== deps.profile().id)) {
        await deps.store(run); known.set(run.id, run);
        if (typeof window !== "undefined") window.dispatchEvent(new Event("match-history-updated"));
      }
    } else deps.error("Received an invalid game history. The local histories were preserved.");
    reset(); void next();
  }
  void local.then(known => {
    if (closed) return;
    const profile = deps.profile();
    send({ type: "history-profile", playerId: profile.id, playerName: profile.name });
    const ids = [...known.keys()];
    for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) send({ type: "history-index", ids: ids.slice(offset, offset + PAGE_SIZE), protocol: 2 });
  });
  const saved = async () => {
    const known = await local;
    if (closed) return;
    const fresh = (await deps.read()).filter(run => !known.has(run.id));
    for (const run of fresh) known.set(run.id, run);
    for (let offset = 0; offset < fresh.length; offset += PAGE_SIZE) send({ type: "history-index", ids: fresh.slice(offset, offset + PAGE_SIZE).map(run => run.id), protocol: 2 });
  };
  const renamed = async () => {
    const known = await local, profile = deps.profile();
    if (closed) return;
    for (const [id, run] of known) if (run.mode === "solo" && run.playerId === profile.id) known.set(id, { ...run, playerName: profile.name });
    await deps.rename(profile.id, profile.name);
    send({ type: "history-profile", playerId: profile.id, playerName: profile.name });
  };
  if (typeof window !== "undefined") window.addEventListener("history-profile-changed", renamed);
  const heartbeat = typeof window !== "undefined" ? setInterval(() => { void saved(); }, 30_000) : undefined;
  if (typeof window !== "undefined") window.addEventListener("match-history-saved", saved);
  return {
    async announce(run: MatchRun) {
      const known = await local;
      if (closed) return;
      known.set(run.id, run); send({ type: "history-index", ids: [run.id], protocol: 2 });
    },
    async receive(message: Record<string, unknown>) {
      const known = await local;
      if (closed) return;
      if (message.type === "history-profile" && typeof message.playerId === "string"
        && validRunId(`solo:${message.playerId}:1`) && typeof message.playerName === "string"
        && message.playerName.trim() && message.playerName.length <= 24) {
        for (const [id, run] of known) if (run.mode === "solo" && run.playerId === message.playerId) known.set(id, { ...run, playerName: message.playerName });
        await deps.rename(message.playerId, message.playerName);
      } else if (message.type === "history-index" && Array.isArray(message.ids) && message.ids.length <= PAGE_SIZE) {
        for (const id of message.ids) if (validRunId(id) && !known.has(id) && id !== inFlight) queue.add(id);
        void next();
      } else if (message.type === "history-request" && validRunId(message.id)) {
        const run = known.get(message.id), profile = deps.profile();
        const payload = run ? JSON.stringify(run.mode === "solo" && run.playerId === profile.id ? { ...run, playerName: profile.name } : run) : "";
        if (encoder.encode(payload).length > MAX_RUN_BYTES || (message.protocol !== 2 && encoder.encode(payload).length > 256 * 1024)) {
          send({ type: "history-error", id: message.id, reason: "Update both devices to sync this larger game history." }); return;
        }
        if (message.protocol !== 2 || payload.length <= HISTORY_CHUNK_SIZE) send({ type: "history-record", id: message.id, payload });
        else {
          const count = Math.ceil(payload.length / HISTORY_CHUNK_SIZE);
          for (let index = 0; index < count && !closed; index++) {
            send({ type: "history-part", id: message.id, index, count, payload: payload.slice(index * HISTORY_CHUNK_SIZE, (index + 1) * HISTORY_CHUNK_SIZE) });
            if (index % 8 === 7) await new Promise(resolve => setTimeout(resolve, 0));
          }
        }
      } else if (inFlight && message.id === inFlight) {
        if (message.type === "history-record") await finish(message.payload);
        else if (message.type === "history-part") {
          const { index, count, payload } = message;
          if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || (count as number) < 1
            || (count as number) > Math.ceil(MAX_RUN_BYTES / HISTORY_CHUNK_SIZE) || index !== parts.length
            || (partCount && count !== partCount) || typeof payload !== "string" || payload.length > HISTORY_CHUNK_SIZE) {
            deps.error("Game history transfer was incomplete. Reconnect to retry."); reset(); void next(); return;
          }
          partCount = count as number; receivedBytes += encoder.encode(payload).length;
          if (receivedBytes > MAX_RUN_BYTES) { deps.error("Game history exceeds the transfer limit."); reset(); void next(); return; }
          parts.push(payload); deadline();
          if (parts.length === partCount) await finish(parts.join(""));
        } else if (message.type === "history-error") {
          deps.error(typeof message.reason === "string" ? message.reason.slice(0, 200) : "Game history could not be transferred."); reset(); void next();
        }
      }
    },
    close() { closed = true; reset(); clearInterval(heartbeat); queue.clear(); if (typeof window !== "undefined") { window.removeEventListener("match-history-saved", saved); window.removeEventListener("history-profile-changed", renamed); } },
  };
}
