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
  } catch {
    memory.set(key, value);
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

function migrateLegacySave() {
  const raw = read("save");
  const legacy = stamp(raw);
  if (raw && legacy && !legacy.tutorial) {
    const slot = `save:${soloMode(legacy)}`;
    if (!read(slot)) write(slot, raw);
  }
}

export const browserStorage: GameStorage = {
  async loadGame() {
    migrateLegacySave();
    const state = read("save");
    const legacy = stamp(state);
    const slots: SavedGames = {};
    for (const mode of ["campaign", "free-play"] as const) {
      const raw = read(`save:${mode}`) ?? (legacy && !legacy.tutorial && soloMode(legacy) === mode ? state : null);
      if (raw) slots[mode] = raw;
    }
    return { state, slots };
  },
  async saveGame({ state }) {
    migrateLegacySave();
    const next = stamp(state);
    if (!next || next.tutorial) return;
    const mode = soloMode(next);
    const slot = `save:${mode}`;
    const old = stamp(read(slot)) ?? (() => { const legacy = stamp(read("save")); return legacy && soloMode(legacy) === mode ? legacy : null; })();
    if (old && (old.gameNumber > next.gameNumber || (old.gameNumber === next.gameNumber && old.tick > next.tick))) return;
    write(slot, state);
    write("save", state);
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
