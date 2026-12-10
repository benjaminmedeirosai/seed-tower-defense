import { readActiveRecording, writeActiveRecording } from "./active-recording-store";
import { WORLDS_BY_ID } from "./game";

export type SoloMode = "campaign" | "free-play";
export type SavedGames = Partial<Record<SoloMode, string>>;
export const soloMode = (game: { worldId?: string }): SoloMode => game.worldId ? "campaign" : "free-play";

export type WorldResult = { w: number; l: number };
export type RuleRequest = { id: number; kind: "rule" | "command"; text: string; status: "pending" | "applied" | "needs_info"; note: string; tick: number; createdAt: number; resolvedAt: number | null };

export interface GameStorage {
  loadGame(args: Record<string, never>): Promise<{ state: string | null; slots?: SavedGames }>;
  saveGame(args: { state: string }): Promise<unknown>;
  claimGameNumber(args: Record<string, never>): Promise<{ n: number }>;
  getPendingWorld(args: Record<string, never>): Promise<{ worldId: string | null }>;
  getWorldResults(args: Record<string, never>): Promise<{ results: Record<string, WorldResult> }>;
  recordWorldResult(args: { worldId: string; result: "win" | "lose"; gameNumber: number }): Promise<unknown>;
  getBarnRules(args: Record<string, never>): Promise<{ settings: unknown; requests: RuleRequest[] }>;
}

const prefix = "seed-tower-defense:";
const memory = new Map<string, string>();
let warnedSaveFailure = false;

function read(key: string): string | null {
  try {
    return memory.get(key) ?? localStorage.getItem(prefix + key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(prefix + key, value);
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, value);
    return false;
  }
}

export function readQueueSidebar(): boolean { return read("queue-sidebar") !== "false"; }
export function writeQueueSidebar(enabled: boolean): void { write("queue-sidebar", String(enabled)); }

export function readQueueSidebarWidth(): number | null {
  const value = Number(read("queue-sidebar-width"));
  return Number.isFinite(value) && value >= 106 ? Math.min(480, value) : null;
}
export function writeQueueSidebarWidth(width: number | null): void { write("queue-sidebar-width", width === null ? "" : String(width)); }

export type PanelPlacement = "near" | "bottom";
export function readPanelPlacement(kind: "summon" | "details"): PanelPlacement { return read(`${kind}-placement`) === "bottom" ? "bottom" : "near"; }
export function writePanelPlacement(kind: "summon" | "details", placement: PanelPlacement): void { write(`${kind}-placement`, placement); }

export const enemyColors = [
  { id: "crimson", label: "Crimson" },
  { id: "violet", label: "Violet" },
  { id: "ice", label: "Ice blue" },
] as const;

export type EnemyColor = (typeof enemyColors)[number]["id"];

export function readEnemyColor(): EnemyColor {
  const saved = read("enemy-color");
  return enemyColors.find(({ id }) => id === saved)?.id ?? "crimson";
}

export function writeEnemyColor(color: EnemyColor): void {
  write("enemy-color", color);
}

function stamp(raw: string | null) {
  try {
    return raw ? JSON.parse(raw) as { gameNumber: number; tick: number; worldId?: string; tutorial?: boolean } : null;
  } catch {
    return null;
  }
}

function progress(): { results: Record<string, WorldResult>; recorded: number[] } {
  try {
    return JSON.parse(read("progress") ?? "null") ?? { results: {}, recorded: [] };
  } catch {
    return { results: {}, recorded: [] };
  }
}

/** One active solo save; old per-mode slots are only migration fallbacks. */
export const browserStorage: GameStorage = {
  async loadGame() {
    let state = read("save");
    const current = stamp(state);
    if (!current || current.tutorial) {
      state = [read("save:campaign"), read("save:free-play")]
        .filter((raw): raw is string => !!raw && !!stamp(raw) && !stamp(raw)!.tutorial)
        .sort((a, b) => stamp(b)!.gameNumber - stamp(a)!.gameNumber || stamp(b)!.tick - stamp(a)!.tick)[0] ?? null;
      if (state) write("save", state);
    }
    const rich = await readActiveRecording();
    const richStamp = stamp(rich), active = stamp(state);
    if (rich && richStamp && (!active || (richStamp.gameNumber === active.gameNumber && richStamp.tick >= active.tick))) state = rich;
    const saved = stamp(state);
    const slots: SavedGames = {};
    if (state && saved && !saved.tutorial) slots[soloMode(saved)] = state;
    return { state, slots };
  },
  async saveGame({ state }) {
    const next = stamp(state);
    if (!next || next.tutorial) return;
    const old = stamp(read("save"));
    if (old && !old.tutorial && (old.gameNumber > next.gameNumber || (old.gameNumber === next.gameNumber && old.tick > next.tick))) return;
    const parsed = JSON.parse(state);
    if (parsed.recording && await writeActiveRecording(state)) {
      // Full history remains durable; the marker prevents localStorage quota failures.
      const latest = stamp(read("save"));
      if (latest && (latest.gameNumber > next.gameNumber || (latest.gameNumber === next.gameNumber && latest.tick > next.tick))) return;
      write("save", JSON.stringify({ ...parsed, recording: undefined }));
    } else {
      const persisted = write("save", state);
      if (!persisted && !warnedSaveFailure && typeof window !== "undefined") {
        warnedSaveFailure = true;
        window.dispatchEvent(new CustomEvent("history-sync-error", { detail: "Browser storage is full or unavailable. This game is only in memory; export its history before closing the page." }));
      }
      if (persisted) warnedSaveFailure = false;
    }
  },
  async claimGameNumber() {
    const n = Math.max(Number(read("game-number")) || 0, stamp(read("save"))?.gameNumber || 0) + 1;
    write("game-number", String(n));
    return { n };
  },
  async getPendingWorld() { return { worldId: null }; },
  async getWorldResults() { return { results: progress().results }; },
  async recordWorldResult({ worldId, result, gameNumber }) {
    if (!WORLDS_BY_ID[worldId]) return;
    const data = progress();
    if (gameNumber > 0 && data.recorded.includes(gameNumber)) return;
    const tally = data.results[worldId] ??= { w: 0, l: 0 };
    tally[result === "win" ? "w" : "l"]++;
    if (gameNumber > 0) data.recorded.push(gameNumber);
    write("progress", JSON.stringify(data));
  },
  async getBarnRules() { return { settings: null, requests: [] }; },
};
