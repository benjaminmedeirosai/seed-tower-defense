import { deserializeRun, historyProfile, MAX_RUN_BYTES, readArchive, storeRun, validRunId, type MatchRun } from "./match-history";

const PAGE_SIZE = 64;
const encoder = new TextEncoder();

export function historySync(send: (message: Record<string, unknown>) => void) {
  let closed = false;
  let inFlight: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queue = new Set<string>();
  const local = readArchive().then((runs) => new Map(runs.map((run) => [run.id, run])));

  async function next() {
    const known = await local;
    if (closed || inFlight) return;
    for (const id of queue) {
      queue.delete(id);
      if (known.has(id)) continue;
      inFlight = id;
      send({ type: "history-request", id });
      timer = setTimeout(() => {
        inFlight = undefined;
        void next();
      }, 10_000);
      break;
    }
  }

  void local.then((known) => {
    if (closed) return;
    const ids = [...known.keys()];
    for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
      send({ type: "history-index", ids: ids.slice(offset, offset + PAGE_SIZE) });
    }
  });

  return {
    async announce(run: MatchRun) {
      const known = await local;
      if (closed) return;
      known.set(run.id, run);
      send({ type: "history-index", ids: [run.id] });
    },
    async receive(message: Record<string, unknown>) {
      const known = await local;
      if (closed) return;
      if (message.type === "history-index" && Array.isArray(message.ids) && message.ids.length <= PAGE_SIZE) {
        for (const id of message.ids) if (validRunId(id) && !known.has(id) && id !== inFlight) queue.add(id);
        void next();
      } else if (message.type === "history-request" && validRunId(message.id)) {
        const run = known.get(message.id);
        const profile = historyProfile();
        const payload = run ? JSON.stringify(run.mode === "solo" && run.playerId === profile.id
          ? { ...run, playerName: profile.name }
          : run) : "";
        send({ type: "history-record", id: message.id, payload: encoder.encode(payload).length <= MAX_RUN_BYTES ? payload : "" });
      } else if (message.type === "history-record" && inFlight && message.id === inFlight) {
        clearTimeout(timer);
        const run = deserializeRun(message.payload, inFlight);
        inFlight = undefined;
        if (run && !known.has(run.id) && (run.mode !== "solo" || run.playerId !== historyProfile().id)) {
          known.set(run.id, run);
          await storeRun(run);
        }
        void next();
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      queue.clear();
    },
  };
}
