import type { GameState, LogEntry, SideId } from "./game";

export type RecordedAction = {
  sequence: number;
  tick: number;
  side: SideId;
  source: "player" | "ai" | "system";
  phase: "command" | "executed";
  kind: string;
  data: Record<string, unknown>;
  context: {
    coins: number; water: number; barnHP: number; enemyBarnHP: number;
    upgrades: GameState["sides"]["P"]["upg"];
    queueLength: number;
    plants: { side: SideId; species: string; visibleSpecies: string; r: number; c: number; age: number; hp: number; drops: number }[];
    animals: { side: SideId; species: string; r: number; c: number; hp: number }[];
    farmers: { id: number; r: number; c: number; state: string; bucketDrops: number; jobs: number }[];
  };
};

export type GameRecording = {
  version: 1;
  startedAtTick: number;
  complete: boolean;
  rulesVersion: string;
  rules: Record<string, unknown>;
  initialState: Record<string, unknown>;
  decisionModel: "deterministic-v1";
  actions: RecordedAction[];
  events: LogEntry[];
};

export function startRecording(gs: GameState, rules: Record<string, unknown>, resumed = false): void {
  if (gs.tutorial || gs.gameOver) return;
  const rulesVersion = typeof __GAME_BUILD__ === "string" ? __GAME_BUILD__ : "development";
  if (gs.recording) {
    const previous = gs.recording.actions.filter(a => a.kind === "rules-version-change").at(-1)?.data.rulesVersion ?? gs.recording.rulesVersion;
    if (previous !== rulesVersion) recordAction(gs, "P", "rules-version-change", {
      rulesVersion, rules, checkpoint: JSON.parse(JSON.stringify({ ...gs, recording: undefined })),
    }, "executed", "system");
    return;
  }
  gs.recording = {
    version: 1, startedAtTick: gs.tick, complete: !resumed && gs.tick === 0,
    rulesVersion,
    rules: structuredClone(rules), initialState: JSON.parse(JSON.stringify(gs)),
    decisionModel: "deterministic-v1", actions: [],
    events: gs.log.map(event => ({ ...event })),
  };
}

export function recordAction(gs: GameState, side: SideId, kind: string, data: Record<string, unknown>, phase: RecordedAction["phase"] = "command", source?: RecordedAction["source"]): void {
  const recording = gs.recording;
  if (!recording || (gs as GameState & { __forecast?: boolean }).__forecast) return;
  const own = gs.sides[side], enemy = gs.sides[side === "P" ? "E" : "P"];
  recording.actions.push({
    sequence: recording.actions.length + 1, tick: gs.tick, side,
    source: source ?? (gs.versus || side === "P" ? "player" : "ai"), phase, kind,
    data: structuredClone(data),
    context: {
      coins: own.coins, water: own.water, barnHP: own.barnHP, enemyBarnHP: enemy.barnHP,
      upgrades: { ...own.upg }, queueLength: own.orderQueue.length,
      plants: Object.values(gs.sides).flatMap(s => Object.values(s.plants).map(p => ({
        side: p.side, species: p.species, visibleSpecies: p.side === side || p.age >= Number(recording.rules.matureAge ?? 75) ? p.species : "unknown", r: p.r, c: p.c, age: p.age, hp: p.hp, drops: p.drops,
      }))),
      animals: Object.values(gs.sides).flatMap(s => s.animals.map(a => ({ side: a.side, species: a.species, r: a.r, c: a.c, hp: a.hp }))),
      farmers: own.farmers.map(f => ({ id: f.id, r: f.r, c: f.c, state: f.state, bucketDrops: f.bucketDrops, jobs: f.tasks.length })),
    },
  });
}

export function validRecording(value: unknown): value is GameRecording {
  if (!value || typeof value !== "object") return false;
  const r = value as GameRecording;
  const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
  const uint = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  return r.version === 1 && uint(r.startedAtTick) && typeof r.complete === "boolean"
    && typeof r.rulesVersion === "string" && r.rulesVersion.length <= 128
    && r.decisionModel === "deterministic-v1"
    && object(r.rules) && object(r.initialState) && !Object.hasOwn(r.initialState, "recording")
    && Array.isArray(r.actions) && r.actions.every((a, i) => object(a) && a.sequence === i + 1
      && uint(a.tick) && a.tick >= r.startedAtTick && (i === 0 || a.tick >= r.actions[i - 1]!.tick)
      && (a.side === "P" || a.side === "E") && ["player", "ai", "system"].includes(a.source)
      && ["command", "executed"].includes(a.phase) && typeof a.kind === "string" && a.kind.length <= 80
      && object(a.data) && object(a.context)) && Array.isArray(r.events)
    && r.events.every(e => object(e) && uint(e.tick) && (e.side === "P" || e.side === "E")
      && typeof e.kind === "string" && typeof e.text === "string" && e.text.length <= 1024);
}
