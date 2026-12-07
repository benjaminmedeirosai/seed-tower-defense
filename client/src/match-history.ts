import { LOG_CAP, WORLDS_BY_ID, type GameState, type LogEntry } from "./game";

type Result = NonNullable<GameState["endResult"]>;
type RunBase = {
  id: string;
  seconds: number;
  finishedAt: number;
  result: Result;
  log: LogEntry[];
};
export type SoloRun = RunBase & {
  mode: "solo";
  playerId: string;
  playerName: string;
  stageId: string;
  opponent: string;
};
type VersusRun = RunBase & { mode: "versus"; P: string; E: string };
export type MatchRun = SoloRun | VersusRun;

const PROFILE_KEY = "seed-tower-defense:history-profile";
const NAME_KEY = "seed-tower-defense:player-name";
const TOKEN = "\\d{1,10}(?:-\\d{1,10}){3}";
const PROFILE_ID = new RegExp(`^${TOKEN}$`);
const RUN_ID = new RegExp(`^(?:solo:${TOKEN}:\\d{1,16}|versus:${TOKEN})$`);
export const MAX_RUN_BYTES = 256 * 1024;
let profileId: string | undefined;
let database: Promise<IDBDatabase | null> | undefined;
const pendingWrites = new Map<string, MatchRun>();

export function historyProfile() {
  let name = "Local player";
  try {
    profileId ??= localStorage.getItem(PROFILE_KEY) ?? undefined;
    name = localStorage.getItem(NAME_KEY) || name;
  } catch { /* Keep the profile for this page visit. */ }
  if (!profileId || !PROFILE_ID.test(profileId)) {
    profileId = crypto.getRandomValues(new Uint32Array(4)).join("-");
    try { localStorage.setItem(PROFILE_KEY, profileId); } catch { /* Keep the in-memory ID. */ }
  }
  return { id: profileId, name };
}

function openArchive() {
  database ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open("seed-tower-defense-history", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("runs", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return database;
}

export async function readArchive(): Promise<MatchRun[]> {
  const db = await openArchive();
  const saved = db ? await new Promise<MatchRun[]>((resolve) => {
    const request = db.transaction("runs").objectStore("runs").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve([]);
  }) : [];
  const combined = new Map(saved.map((run) => [run.id, run]));
  for (const [id, run] of pendingWrites) if (!combined.has(id)) combined.set(id, run);
  return [...combined.values()];
}

export async function storeRun(run: MatchRun): Promise<void> {
  if (pendingWrites.has(run.id)) return;
  pendingWrites.set(run.id, run);
  const db = await openArchive();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const transaction = db.transaction("runs", "readwrite");
    const store = transaction.objectStore("runs");
    const request = store.getKey(run.id);
    request.onsuccess = () => {
      if (request.result === undefined) store.add(run);
    };
    transaction.oncomplete = () => {
      pendingWrites.delete(run.id);
      resolve();
    };
    transaction.onabort = () => resolve();
  });
}

export function soloRun(game: GameState): SoloRun | null {
  if (!game.gameOver || !game.endResult || game.gameNumber <= 0) return null;
  const profile = historyProfile();
  return {
    id: `solo:${profile.id}:${game.gameNumber}`,
    mode: "solo", playerId: profile.id, playerName: profile.name,
    seconds: game.tick, finishedAt: Date.now(), result: game.endResult,
    stageId: game.worldId, opponent: game.oppLoadout, log: game.log.slice(),
  };
}

export function versusRun(id: string, game: GameState, P: string, E: string): VersusRun | null {
  if (!game.gameOver || !game.endResult) return null;
  return {
    id: `versus:${id}`, mode: "versus", P, E,
    seconds: game.tick, finishedAt: Date.now(), result: game.endResult, log: game.log.slice(),
  };
}

export function validRunId(id: unknown): id is string {
  return typeof id === "string" && id.length <= 72 && RUN_ID.test(id);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function shortString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

const LOG_KINDS = new Set<LogEntry["kind"]>([
  "start", "seed", "planted", "animal", "upgrade", "policy", "rules", "death-plant",
  "death-animal", "water", "barn", "end", "queue", "scar", "gate",
]);

function logEntry(value: unknown): value is LogEntry {
  return object(value) && integer(value.tick) && (value.side === "P" || value.side === "E")
    && shortString(value.text, 1024) && LOG_KINDS.has(value.kind as LogEntry["kind"]);
}

export function deserializeRun(payload: unknown, expectedId: string): MatchRun | null {
  if (!shortString(payload, MAX_RUN_BYTES) || new TextEncoder().encode(payload).length > MAX_RUN_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(payload); } catch { return null; }
  if (!object(value) || value.id !== expectedId || !validRunId(value.id)
    || !integer(value.seconds) || !integer(value.finishedAt) || value.finishedAt > 8.64e15
    || (value.result !== "win" && value.result !== "lose" && value.result !== "draw")
    || !Array.isArray(value.log) || value.log.length > LOG_CAP || !value.log.every(logEntry)) return null;
  const base = {
    id: value.id, seconds: value.seconds, finishedAt: value.finishedAt, result: value.result as Result,
    log: value.log.map(({ tick, side, kind, text }: LogEntry) => ({ tick, side, kind, text })),
  };
  if (value.mode === "solo" && shortString(value.playerId, 43) && PROFILE_ID.test(value.playerId) && value.id.startsWith(`solo:${value.playerId}:`)
    && shortString(value.playerName, 24) && shortString(value.opponent, 64)
    && (value.stageId === "" || (typeof value.stageId === "string" && Object.hasOwn(WORLDS_BY_ID, value.stageId)))) {
    return { ...base, mode: "solo", playerId: value.playerId, playerName: value.playerName, stageId: value.stageId, opponent: value.opponent };
  }
  if (value.mode === "versus" && value.id.startsWith("versus:") && shortString(value.P, 24) && shortString(value.E, 24)) {
    return { ...base, mode: "versus", P: value.P, E: value.E };
  }
  return null;
}

export function stageLeaderboard(runs: readonly MatchRun[], stageId: string) {
  const best = new Map<string, SoloRun>();
  for (const run of runs) {
    if (run.mode !== "solo" || run.stageId !== stageId || run.result !== "win") continue;
    const previous = best.get(run.playerId);
    if (!previous || run.seconds < previous.seconds) best.set(run.playerId, run);
  }
  let rank = 0;
  let previousTime = -1;
  return [...best.values()]
    .sort((a, b) => a.seconds - b.seconds || a.finishedAt - b.finishedAt || a.id.localeCompare(b.id))
    .map((run, index) => {
      if (run.seconds !== previousTime) rank = index + 1;
      previousTime = run.seconds;
      return { rank, run };
    });
}

export function gameTime(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
