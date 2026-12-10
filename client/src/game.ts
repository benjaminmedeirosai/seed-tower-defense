import { recordAction, startRecording, validRecording, type GameRecording } from "./game-recording";
import type { TutorialScenario } from "./tutorial-scenarios";
// Seed Tower Defense — game engine.
//
// A faithful TypeScript port of the static Space's simulation, with the
// changes from the rebuild brief:
//  - The board is 8 x 11 and each barn is a physical 2x2 block of tiles on
//    the board (enemy: rows 0-1, cols 3-4; player: rows 9-10, cols 3-4).
//    (It was 8 x 20, then 8 x 14, then 8 x 12 until the 2026-12-05 shrink
//    to 11 — one fertile row dropped with it — so the whole board fits a
//    phone screen; parseGame wipes saves written for a different height —
//    see the board-size block there.)
//    Barn tiles are not plantable; farmers depart from / return to them,
//    animals spawn in front of their own barn and damage the enemy barn by
//    reaching its tiles.
//  - The whole state is plain JSON-serializable data so the client can save
//    it to the server on every tick and restore it verbatim on open. Game
//    time is a tick count only — nothing here reads a wall clock.

import { LOADOUTS, LOADOUTS_BY_ID, OPPONENT_LOADOUT_ID, PLAYS_BY_ID, TACTICS_BY_ID, type PlayDef } from "./library";

export const ROWS = 11;
export const COLS = 8;

/* ============================== TERRAIN ============================== */

/** SOIL: every board tile is one of three soils. There is ONE
 *  layout — the same in every match, derived from the tile's
 *  position alone (canonicalTerrain), never dealt or randomized:
 *  the MIDDLE THREE ROWS (4–6) are Fertile (every plantable tile),
 *  the plantable tiles in each barn's BACK ROW (row 0 for the
 *  enemy, row 10 for the player — ONE row only, the row the barn's
 *  back half sits in) are Arid, and everything else (rows 1–3 and
 *  7–9) is Normal grass. The state
 *  carries the layout as a string of ROWS×COLS characters
 *  ("n" / "f" / "a", row-major) — the sims stage custom ground
 *  through that string — but the game itself never deals one:
 *  freshGame writes the canonical layout and parseGame DERIVES it
 *  for any save of the current state version. (The 11-row shrink
 *  DID bump the version — geometry changes wipe, see parseGame.)
 *  The soil is
 *  PUBLIC — it is printed on the board for both sides to see — and
 *  its effects are species-blind, so the mystery rule is untouched:
 *  a growing plant on rich soil is exactly as anonymous as one on
 *  plain grass.
 *  Mature health, attack damage, thorns, and coin intervals come
 *  from the explicit balance tables below. Fertile generally helps
 *  and arid generally weakens a plant, but there is no universal
 *  multiplier. Growth and thirst remain identical on every soil.
 *  The layout is mirror-symmetric: 24 fertile, 12 arid, and 44
 *  plantable grass tiles, plus 8 unplantable barn tiles. */
export type TerrainKind = "normal" | "fertile" | "arid";
/** Legacy numeric soil identifiers for older callers; never multiply plant stats by these. */
export const TERRAIN_MULT: Record<TerrainKind, number> = { normal: 1, fertile: 1.3, arid: 0.7 };
/** Growth speed by soil — UNIFORM, deliberately: fertile used to
 *  grow plants ~1.5× faster (maturing in ~50 ticks instead of 75),
 *  until the player removed it (2026-12-05): a seed now matures in
 *  the same ticks on every soil, and fertile's ONLY advantage is
 *  the ×1.3 power once mature. The table (and terrainGrowthAt)
 *  stays so the rule lives in one named place — and so the race
 *  the bonus used to create (fertile plantings outrunning the
 *  hunt window) is gone by construction, not by tuning. */
export const TERRAIN_GROWTH: Record<TerrainKind, number> = { normal: 1, fertile: 1, arid: 1 };
export const TERRAIN_NAME: Record<TerrainKind, string> = {
  normal: "Grass",
  fertile: "Fertile soil",
  arid: "Arid soil",
};
/** The ONE soil layout, derived from tile position alone — the
 *  same board in every match: the middle three rows are Fertile,
 *  the plantable tiles in each barn's BACK ROW (row 0 / row
 *  ROWS-1 — one row only) are Arid, and the rows in between are
 *  Normal grass. Barn tiles carry "n" (they are not plantable;
 *  their soil is never read). */
export function canonicalTerrain(): string {
  const cells: string[] = new Array<string>(ROWS * COLS).fill("n");
  const fertileLo = (ROWS - 3) / 2; // first of the middle three rows (4 on the 11-row board)
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      if (r >= fertileLo && r < fertileLo + 3) cells[r * COLS + c] = "f"; // the middle three rows
      else if (r === 0 || r === ROWS - 1) cells[r * COLS + c] = "a"; // each barn's back row — one row only
    }
  }
  return cells.join("");
}

/** The soil of one tile in this match. */
export function terrainAt(gs: GameState, r: number, c: number): TerrainKind {
  const ch = gs.terrain ? gs.terrain[r * COLS + c] : undefined;
  return ch === "f" ? "fertile" : ch === "a" ? "arid" : "normal";
}

/** The mature-stat multiplier of the soil at (r, c): 1.3 fertile,
 *  1 normal, 0.7 arid. */
export function terrainMultAt(gs: GameState, r: number, c: number): number {
  return TERRAIN_MULT[terrainAt(gs, r, c)];
}

/** The growth-speed factor of the soil at (r, c): 1 on every soil
 *  (see TERRAIN_GROWTH — growth is uniform; soil speaks only at
 *  maturity, through power). */
export function terrainGrowthAt(gs: GameState, r: number, c: number): number {
  return TERRAIN_GROWTH[terrainAt(gs, r, c)];
}

/* ============================== THE WHITE PICKET GATE ==============================
   The middle four tiles of the board's midline row — C6, D6, E6,
   F6 — start every match occupied by a neutral WHITE PICKET GATE
   (the player's addition, 2026-12-05: "it lessens the forward-rush
   play — the sprint for the middle line now hits a fence"). The
   gate is four independent sections, one per tile, each with its
   own HP, and its rules are exact:
   - While a section stands, NO ONE can plant on its tile (the
     ban is physical, not doctrine: orderSeed refuses for both
     sides, the player included, and plot selection never offers
     the tile).
   - ANIMALS are the only thing that can damage it, and only by
     trying to pass: an animal whose next step would land on a
     standing gate tile bites the section instead (the Pig slams
     it, frontal row and all). Plants NEVER attack the gate —
     exactly as plants never attack the barn — and farmers NEVER
     attack it: they path around it (farmerStep detours through
     the open flank columns) until an animal chews a section down.
   - A destroyed section is gone for the match: the tile becomes
     ordinary plantable ground and its fertile midline soil
     applies like any other tile's.
   Section HP is 100 (raised from 36 at the player's call — his
   range was 100–200 and 100 is the chosen value, recorded so he
   can push it to 200 later): nine Pig slams or Chicken bites
   (12 each), seven Goat bites (16) — a chewing animal is held on
   the sprint line for ~18 ticks on the shared attack beat, and a
   slam that catches a section inside its frontal row damages it
   whether the fence was the slam's target or not (one slam, one
   row, everything in it — plants, barn, fence). The state is
   four numbers (GameState.gateHp, aligned with GATE_COLS); a
   section at 0 is destroyed. */
export const GATE_ROW = (ROWS - 1) / 2; // row 5 — coord row 6, the midline
export const GATE_COLS: readonly number[] = [2, 3, 4, 5]; // C6 D6 E6 F6
export const GATE_MAX_HP = 500;

/** A gate layout: which row the fence stands on, which columns it
 *  covers, and each section's HP. The STANDARD layout is the one
 *  above; Challenge Hub worlds (see the WORLDS section) may move,
 *  widen, shrink, strengthen or remove the fence — the layout a
 *  match plays under is read from its world, never hard-coded in
 *  the mechanics. A null layout means no gate at all. */
export interface GateLayout {
  row: number;
  cols: number[];
  hp: number;
  /** Optional sections for fences spanning several rows. */
  tiles?: { r: number; c: number }[];
}
export const STANDARD_GATE: GateLayout = { row: GATE_ROW, cols: [...GATE_COLS], hp: GATE_MAX_HP };

/** The gate layout THIS match plays under (its world's, or the
 *  standard fence). Null when the world has no gate. */
export function gateLayout(gs: GameState): GateLayout | null {
  if (gs.mapId && Object.hasOwn(MATCH_MAPS_BY_ID, gs.mapId)) return MATCH_MAPS_BY_ID[gs.mapId]!.gate;
  const w = WORLDS_BY_ID[gs.worldId || gs.freePlayTerrainId || ""];
  if (w) return w.gate;
  return STANDARD_GATE;
}

export function gateTiles(layout: GateLayout | null): { r: number; c: number }[] {
  return layout ? layout.tiles ?? layout.cols.map(c => ({ r: layout.row, c })) : [];
}
function gateIndex(layout: GateLayout, r: number, c: number): number {
  return layout.tiles ? layout.tiles.findIndex(tile => tile.r === r && tile.c === c) : r === layout.row ? layout.cols.indexOf(c) : -1;
}
export function isGateTile(gs: GameState, r: number, c: number): boolean {
  const layout = gateLayout(gs);
  return layout !== null && gateIndex(layout, r, c) >= 0;
}

/** A fresh match's gate under a layout: every section standing at
 *  full HP (an empty array when the world has no gate). */
export function freshGate(layout: GateLayout | null = STANDARD_GATE): number[] {
  return gateTiles(layout).map(() => layout!.hp);
}

/** The HP of the gate section on (r, c) — 0 when the tile is not a
 *  gate tile or its section is destroyed. */
export function gateHpAt(gs: GameState, r: number, c: number): number {
  const layout = gateLayout(gs);
  if (!layout) return 0;
  const i = gateIndex(layout, r, c);
  if (i < 0) return 0;
  const hp = Array.isArray(gs.gateHp) ? gs.gateHp[i] : undefined;
  return typeof hp === "number" && hp > 0 ? hp : 0;
}

/** Is a gate section still standing on (r, c)? */
export function gateStandingAt(gs: GameState, r: number, c: number): boolean {
  return gateHpAt(gs, r, c) > 0;
}

/** The tile keys of every STANDING gate section in this match —
 *  the blocked set pathing and stance searches route around. */
export function gateBlockedTiles(gs: GameState): Set<string> {
  const out = new Set<string>();
  const layout = gateLayout(gs);
  if (!layout) return out;
  for (const { r, c } of gateTiles(layout)) if (gateStandingAt(gs, r, c)) out.add(key(r, c));
  return out;
}

/** Damage one gate section. Logs the destruction (the moment a
 *  section falls is match news: a lane just opened). */
function damageGate(gs: GameState, side: SideId, r: number, c: number, dmg: number, byText: string): void {
  const layout = gateLayout(gs);
  if (!layout) return;
  if (!Array.isArray(gs.gateHp)) gs.gateHp = freshGate(layout);
  const i = gateIndex(layout, r, c);
  if (i < 0) return;
  const cur = gs.gateHp[i] ?? 0;
  if (cur <= 0) return;
  gs.gateHp[i] = Math.max(0, cur - dmg);
  if (gs.gateHp[i] === 0) {
    logEvent(
      gs, side, "gate",
      "🚧 The white picket gate at " + coordLabel(r, c) + " was chewed through by " + byText + " — the tile is open ground now",
    );
  }
}
// There is no tick limit: a match ends when a barn falls, full stop.
/** Real milliseconds per sim tick at 1× speed. The pace was halved twice
 *  at the player's request (1s → 2s): at 1× everything — movement,
 *  growth, drain, economy — now runs at half the original rate, and the
 *  old 1× feel is what 2× gives. A full 1200-tick match is ~40 real
 *  minutes at 1×, ~20 at 2×. The sim itself is unchanged in tick space,
 *  so all balance numbers (measured in ticks) still hold. */
export const TICK_MS = 1000;
export const BARN_COINS_PER_TICK = 0.25;

export type SideId = "P" | "E";
export type Family = "attack" | "defense" | "economy";
export type PlantId = "snapper" | "pod" | "bramble" | "coin";
export type AnimalId = "chicken" | "pig" | "goat";

/* ============================== DATA ============================== */

export interface PlantDef {
  name: string;
  icon: string;
  family: Family;
  cost: number;
  hp: number;
  dmg: number;
  /** Attack footprint: a square block of (2·rangeR+1)² tiles centred on
   *  the plant. Snapper rangeR 1 = its 3×3 block (9 tiles); Pod Shooter
   *  rangeR 2 with cutCorners = a 5×5 block with the four corner tiles
   *  snipped (21 tiles). Bramble rangeR 1 marks its thorn zone (it never
   *  attacks — anything that bites it from inside the block takes thorns
   *  back). Coinflower rangeR 0 = no footprint at all. There is NO
   *  per-plant attack speed: every attacker in the game strikes on the
   *  one shared beat, ATTACK_PERIOD. */
  rangeR: number;
  cutCorners: boolean;
  drain: number; // ticks per drop consumed
  thorns: number; // damage dealt back to an animal that bites this plant (Bramble only)
  desc: string;
}

/** THE shared attack beat: every attacker in the game — Snapper, Pod
 *  Shooter, Chicken, Pig, Goat, a defending farmer's pitchfork, even a
 *  barn bite — lands one hit every ATTACK_PERIOD ticks, all on the same
 *  marker. There are no per-unit attack speeds or cooldowns anymore;
 *  balance is tuned through damage and HP only. (Bramble thorns are
 *  exempt: they're a reaction to being bitten, not an attack. Movement
 *  speeds are not attack speeds and stay per-unit.) */
export const ATTACK_PERIOD = 2;

/** Is the tile at offset (dr, dc) from a plant inside that plant's
 *  attack footprint? The plant's own tile counts (an animal standing on
 *  the plant is in reach). Pod Shooter: the 5×5 block minus its four
 *  corner tiles. */
export function plantRangeContains(def: PlantDef, dr: number, dc: number): boolean {
  const ar = Math.abs(dr);
  const ac = Math.abs(dc);
  if (Math.max(ar, ac) > def.rangeR) return false;
  if (def.cutCorners && ar === def.rangeR && ac === def.rangeR) return false;
  return true;
}

/** Plain-language footprint for the dictionary and info panels. */
export function plantRangeText(def: PlantDef): string {
  if (def.rangeR <= 0) return "no attack footprint";
  const size = 2 * def.rangeR + 1;
  const tiles = size * size - (def.cutCorners ? 4 : 0);
  return def.cutCorners
    ? size + "×" + size + " block with the corners snipped (" + tiles + " tiles)"
    : size + "×" + size + " block (" + tiles + " tiles)";
}

/** Editable balance values. Array indices are water drops: 0, 1, 2, 3. */
export const PLANT_HEALTH: Record<PlantId, Record<TerrainKind, number>> = {
  snapper: { fertile: 50, normal: 40, arid: 30 },
  pod: { fertile: 25, normal: 20, arid: 15 },
  bramble: { fertile: 75, normal: 60, arid: 45 },
  coin: { fertile: 40, normal: 30, arid: 20 },
};
export const PLANT_ATTACK: Record<"snapper" | "pod", Record<TerrainKind, readonly number[]>> = {
  snapper: { fertile: [0, 7, 12, 15], normal: [0, 6, 10, 12], arid: [0, 5, 8, 9] },
  pod: { fertile: [0, 4, 5, 6], normal: [0, 3, 4, 5], arid: [0, 2, 3, 4] },
};
export const BRAMBLE_THORNS = [0, 9, 12, 15] as const;
export const COINFLOWER_SECONDS: Record<TerrainKind, readonly number[]> = {
  fertile: [Infinity, 20, 15, 10], normal: [Infinity, 25, 20, 15], arid: [Infinity, 30, 25, 20],
};

export const PLANTS: Record<PlantId, PlantDef> = {
  snapper: {
    name: "Snapper", icon: "🌺", family: "attack", cost: 10, hp: PLANT_HEALTH.snapper.normal, dmg: PLANT_ATTACK.snapper.normal[3]!, rangeR: 1, cutCorners: false, drain: 120, thorns: 0,
    desc: "Bites the nearest animal in reach.",
  },
  pod: {
    name: "Pod Shooter", icon: "🫛", family: "attack", cost: 10, hp: PLANT_HEALTH.pod.normal, dmg: PLANT_ATTACK.pod.normal[3]!, rangeR: 2, cutCorners: true, drain: 90, thorns: 0,
    desc: "Fires peas that can lure animals off their routes.",
  },
  bramble: {
    name: "Bramble", icon: "🌵", family: "defense", cost: 10, hp: PLANT_HEALTH.bramble.normal, dmg: 0, rangeR: 1, cutCorners: false, drain: 240, thorns: BRAMBLE_THORNS[3],
    desc: "Returns thorn damage when bitten within its thorn zone.",
  },
  coin: {
    name: "Coinflower", icon: "🌻", family: "economy", cost: 10, hp: PLANT_HEALTH.coin.normal, dmg: 0, rangeR: 0, cutCorners: false, drain: 60, thorns: 0,
    desc: "Produces coins while mature and watered.",
  },
};
export const PLANT_IDS = Object.keys(PLANTS) as PlantId[];

/** Baseline seconds to earn one Coinflower coin at full water on grass. */
export const COIN_TICKS = 15;
export function coinRatePerTick(eff: number): number {
  return eff / COIN_TICKS;
}

export const FAMILY_ICON: Record<Family, string> = { attack: "⚔️", defense: "🛡️", economy: "💰" };
export const FAMILIES: Family[] = ["attack", "defense", "economy"];

export interface AnimalDef {
  name: string;
  icon: string;
  cost: number;
  hp: number;
  moveEvery: number;
  plantDmg: number;
  /** How many tiles of route this species can be GIVEN when a route
   *  is drawn for it. The drawing UI counts down the remaining
   *  tiles. When
   *  the drawn tiles run out the animal goes LOOSE in the final
   *  arrow's direction (see Animal.looseDir / animalTick). */
  pathCap: number;
  /** Area attack flag; 0 = single-target. The Pig (1) attacks with
   *  its SLAM — NOT a radius: a slam hits the THREE TILES IN FRONT
   *  of the Pig (front-left, front-center, front-right of its
   *  FACING): every plant standing on those tiles, AND the barn
   *  when a barn tile is among them, all in the same slam. Targets
   *  beside or behind the Pig take nothing (see animalBitePlants
   *  and slamTilesFor; pinned by sim/slam.ts). */
  aoe: number;
  desc: string;
}

export const ANIMALS: Record<AnimalId, AnimalDef> = {
  chicken: {
    name: "Chicken", icon: "🐓", cost: 30, hp: 110, moveEvery: 4, plantDmg: 12, pathCap: 6, aoe: 0,
    desc: "Pecks one target at a time.",
  },
  goat: {
    name: "Goat", icon: "🐐", cost: 40, hp: 150, moveEvery: 3, plantDmg: 16, pathCap: 9, aoe: 0,
    desc: "Delivers the strongest single-target bite.",
  },
  pig: {
    name: "Pig", icon: "🐖", cost: 50, hp: 200, moveEvery: 6, plantDmg: 12, pathCap: 12, aoe: 1,
    desc: "Attacks a target directly ahead and splashes the three frontal tiles, hitting each covered barn tile.",
  },
};
export const ANIMAL_IDS = Object.keys(ANIMALS) as AnimalId[];

export interface PolicyDef {
  id: string;
  icon: string;
  name: string;
  /** One short plain-language line shown above the policy icon row so
   *  the selected policy explains itself — no memorising icons. */
  blurb: string;
  desc: string;
}

export const POLICIES: PolicyDef[] = [
  { id: "closest", icon: "📍", name: "Closest", blurb: "each farmer waters the nearest thirsty plant first", desc: "Greedy: each stop is the nearest thirsty plant from wherever the farmer stands." },
  { id: "tight", icon: "🧭", name: "Tight Route", blurb: "planned loop — least travel per drop", desc: "Plans the whole loop at the barn to minimise travel per drop delivered — may pass a near 1-drop plant for a slightly farther 2-drop one." },
  { id: "wilt", icon: "🥀", name: "Wilt First", blurb: "plants closest to drying out get water first", desc: "Lowest drops first, emergencies first, distance ignored." },
  { id: "front", icon: "🚩", name: "Frontline", blurb: "plants nearest the enemy first", desc: "Farthest plants from your barn first, working back home." },
  { id: "young", icon: "🌱", name: "Young First", blurb: "seeds and sprouts first", desc: "Seeds and buds before mature plants — a growth push." },
  { id: "vital", icon: "⭐", name: "Vital First", blurb: "Coinflowers and key plants first", desc: "Coinflowers and top combat plants first. The scarce-water triage." },
  { id: "topup", icon: "✨", name: "Top-Up", blurb: "keep everything topped to 3 drops", desc: "Plants sitting at 2 drops first — cheapest stop, buys full 100% shine for 1 drop." },
];
export function policyDef(id: string): PolicyDef {
  return POLICIES.find((p) => p.id === id) ?? POLICIES[0]!;
}

/* ============================== BARN RULES ==============================
   Farmer behavior is no longer a row of icon toggles. Each side has a set
   of BARN RULES: plain data the engine reads. The player works the rules
   out in words — in chat with the assistant (the "barn manager") or as a
   command from the game's 🤖 panel — and the keeper posts the result;
   the in-game notice board only DISPLAYS the posted rules (there is
   nothing to flip in the UI). The posted text is GENERATED from this
   data (rulesSummary), so what the post says is always what the farmer
   will actually do. The baseline stuff everyone wants (don't let plants
   run dry, keep seeds moving) is not a rule at all — it's just how the
   farmer works; the rules are only the real choices, each statable in
   one plain sentence:
   - partialBucket: the farmer may leave with a part-full bucket
   - stayHome:      the farmer never leaves — he stays by the barn
   - bell:          when the barn bell rings (a threat in the defense
                    ring), the farmer "drops" everything and runs home,
                    or "finishes" the job in hand first
   - watering:      the baseline route-planning behavior (a POLICIES id)
   - leash:         the farmer never works farther from the barn than
                    the closest enemy animal (a wilting plant is the one
                    exception), and hurries home when an enemy comes
                    within 2 tiles of the barn
   - autoRepairPct: for the solo opponent only, this % of barn health gives
                    repairs priority over seed deliveries. At 0,
                    repairs wait for the farmer's queued work to finish
   - autoQueue:     LEGACY — the retired Chicken Spam standing order
                    (see AutoQueueRule). Nothing reads it any more:
                    sanitizeRules folds a still-enabled one into
                    Seed Attack, whose pressure mode is its successor
   - note:          the player's own posted words, shown above the
                    generated rules at the barn                          */

/** LEGACY — the retired CHICKEN SPAM standing order. Chicken Spam
 *  was a standalone automation ("spam chickens whenever they come
 *  up"); Seed Attack strictly dominates it — it already chooses the
 *  Chicken when the Chicken is right, and its no-target PRESSURE
 *  mode (see the SEED ATTACK section) covers what the spam was for — so the
 *  spam was retired as a separate tactic and this setting is kept
 *  only so old saves and keeper settings still parse. Nothing in
 *  the engine reads it: sanitizeRules performs the migration — a
 *  still-enabled auto-queue folds into Seed Attack (enabled) with
 *  this flag cleared, so the player's "spam chickens" intent keeps
 *  working as Seed Attack's pressure mode and nothing silently
 *  changes behavior. */
export interface AutoQueueRule {
  enabled: boolean;
  species: AnimalId;
  routePreset: "bottom";
  behavior: "enroute";
}

export const DEFAULT_AUTO_QUEUE: AutoQueueRule = {
  enabled: false,
  species: "chicken",
  routePreset: "bottom",
  behavior: "enroute",
};

/** The SEED ATTACK player strategy (set only by the barn keeper —
 *  no UI control): while enabled, the engine watches for new enemy
 *  plantings and evaluates a hunter at them — the species chosen
 *  per job (see the SEED ATTACK section). On the player's side the
 *  evaluation is ADVICE ONLY (autoplay is retired — it never queues
 *  anything for him); the opponent's drivers act on the same
 *  evaluation for real. It began as a fixed-chicken "Seed Hunter",
 *  and the settings field keeps that name so saves and the keeper
 *  schema are untouched. It is a PLAYER STRATEGY, not a farmer
 *  policy — it lives in the settings data because the keeper
 *  writes settings, but it is presented in the Strategies view,
 *  never in the Barn Rules post. */
export interface SeedHunterRule {
  enabled: boolean;
}

export interface BarnRules {
  partialBucket: boolean;
  stayHome: boolean;
  bell: "drop" | "finish";
  watering: string;
  leash: boolean;
  autoRepairPct: number;
  autoQueue: AutoQueueRule;
  seedHunter: SeedHunterRule;
  note: string;
}

export const DEFAULT_RULES: BarnRules = {
  partialBucket: true,
  stayHome: false,
  bell: "drop",
  watering: "closest",
  leash: false,
  autoRepairPct: 0,
  autoQueue: { ...DEFAULT_AUTO_QUEUE },
  seedHunter: { enabled: false },
  note: "",
};

export function sanitizeRules(r: unknown): BarnRules {
  const out: BarnRules = { ...DEFAULT_RULES };
  if (r && typeof r === "object") {
    const o = r as Record<string, unknown>;
    if (typeof o.partialBucket === "boolean") out.partialBucket = o.partialBucket;
    if (typeof o.stayHome === "boolean") out.stayHome = o.stayHome;
    if (o.bell === "drop" || o.bell === "finish") out.bell = o.bell;
    if (typeof o.watering === "string" && POLICIES.some((p) => p.id === o.watering)) out.watering = o.watering;
    if (typeof o.leash === "boolean") out.leash = o.leash;
    if (typeof o.autoRepairPct === "number" && Number.isFinite(o.autoRepairPct)) {
      out.autoRepairPct = Math.max(0, Math.min(100, Math.floor(o.autoRepairPct)));
    }
    if (o.autoQueue && typeof o.autoQueue === "object") {
      const aq = o.autoQueue as Record<string, unknown>;
      out.autoQueue = {
        enabled: aq.enabled === true,
        species:
          typeof aq.species === "string" && (ANIMAL_IDS as string[]).includes(aq.species)
            ? (aq.species as AnimalId)
            : DEFAULT_AUTO_QUEUE.species,
        routePreset: "bottom",
        behavior: "enroute",
      };
    }
    if (o.seedHunter && typeof o.seedHunter === "object") {
      const sh = o.seedHunter as Record<string, unknown>;
      out.seedHunter = { enabled: sh.enabled === true };
    }
    // THE CHICKEN SPAM MIGRATION (see AutoQueueRule): a settings
    // object that still carries the retired auto-queue switched ON
    // folds into Seed Attack — Seed Attack ends up enabled (its
    // pressure mode IS the spam's successor: a Chicken launched
    // whenever one is affordable and nothing better claims the
    // coins) and the legacy flag is cleared so the fold happens
    // once, here, wherever settings are read.
    if (out.autoQueue.enabled) {
      out.seedHunter = { enabled: true };
      out.autoQueue = { ...out.autoQueue, enabled: false };
    }
    if (typeof o.note === "string") out.note = o.note.slice(0, 2000);
  }
  return out;
}

/** The posted Barn Rules, generated from the settings data — one plain
 *  sentence per rule, always in sync with what the engine will do. */
export function rulesSummary(rules: BarnRules): string[] {
  const watering = policyDef(rules.watering);
  return [
    `💧 ${watering.name} · ${watering.blurb}.`,
    "🔨 Barn repairs happen only when you queue them.",
    rules.partialBucket ? "🪣 Partial buckets allowed." : "🪣 Waits for a full bucket.",
    rules.stayHome ? "🏠 Stays at the barn." : "🏠 Leaves the barn for field work.",
    rules.bell === "drop" ? "🔔 Drops the current job when the barn is threatened." : "🔔 Finishes the current job before answering a threat.",
    ...(rules.leash ? ["🦮 Stays closer to the barn than the nearest enemy animal, except to water a wilting plant."] : []),
  ];
}

/** The player's own automation is a TACTIC from the shared library
 *  (library.ts): Seed Attack — hunts plus its pressure mode (the
 *  retired Chicken Spam's successor). It is a separate family from
 *  the Barn Rules above — those are FARMER POLICY (what the farmer
 *  does); this is the player's standing order to the queue. Its
 *  definition, dials, and running presentation live in the library
 *  and the Strategies view; the settings data here (seedHunter on
 *  BarnRules) is just the keeper's on/off switch for it. */

/** Apply a rules patch to a side and note it in the match log. */
export function setBarnRules(gs: GameState, sideId: SideId, patch: Partial<BarnRules>, byPlayer: boolean): void {
  const side = gs.sides[sideId];
  const before = JSON.stringify(side.rules);
  side.rules = sanitizeRules({ ...side.rules, ...patch });
  if (JSON.stringify(side.rules) !== before) {
    recordAction(gs, sideId, "set-rules", { rules: side.rules }, "command", byPlayer ? "player" : "ai");
    logEvent(gs, sideId, "rules", "📜 Barn Rules updated — the posted rules at the barn changed");
    if (byPlayer) recordPlayer(gs, { type: "rules" });
  }
}

/* ============================== MATCH LOG ==============================
   Every meaningful move by BOTH sides is appended to the match log:
   seed orders, plantings, animal launches, upgrades, policy/rule
   changes, barn bites, and deaths — with water deaths called out
   explicitly (species, tile, and that its drops hit 0). The log is part
   of the saved state, is shown in-game (dictionary → Match Log), and is
   readable outside the game through the getMatchLog action so a finished
   match can be reviewed in chat. The live log is a short tail; recorded
   matches retain every event in recording.events. */

export type LogKind =
  | "start" | "seed" | "planted" | "animal" | "upgrade" | "policy" | "rules"
  | "death-plant" | "death-animal" | "water" | "barn" | "end" | "queue" | "scar" | "gate";

export interface LogEntry {
  tick: number;
  side: SideId;
  kind: LogKind;
  text: string;
}

export const LOG_CAP = 400;

export function beginGameRecording(gs: GameState, resumed = false): void {
  startRecording(gs, { plants: PLANTS, animals: ANIMALS, upgrades: UPGRADES, tacticParams: Object.fromEntries(Object.values(TACTICS_BY_ID).map(t => [t.id, t.params])), matureAge: MATURE_AGE, tickMs: TICK_MS, loadouts: LOADOUTS, gate: gateLayout(gs) }, resumed);
}

export function logEvent(gs: GameState, side: SideId, kind: LogKind, text: string): void {
  if (!Array.isArray(gs.log)) gs.log = [];
  const event = { tick: gs.tick, side, kind, text };
  gs.log.push(event);
  if (gs.recording && !(gs as GameState & { __forecast?: boolean }).__forecast) gs.recording.events.push({ ...event });
  if (gs.log.length > LOG_CAP) gs.log.splice(0, gs.log.length - LOG_CAP);
}

export interface UpgradeDef {
  id: string;
  icon: string;
  name: string;
  base: number;
  desc: string;
}

// Stored upgrade counts are zero-based: 0 purchases = displayed Level 1.
export const MAX_UPGRADE_LEVEL = 4; // Displayed Level 5; four purchasable upgrades.
export const UPGRADE_TICKS_PER_LEVEL = 0; // Compatibility for legacy paid jobs; new purchases apply immediately.
export const BARN_BASE_HP = 200;
export const BELL_GUARD_SECONDS = 3;
const PITCHFORK_DAMAGE_PER_LEVEL = 5;
export const FARMER_BASE_TILES_PER_SECOND = 0.7;
const FARMER_SPEED_PER_LEVEL = 0.10;
const BASE_PUMP_DROPS_PER_MINUTE = 5;
const PUMP_UPGRADE_DROPS_PER_MINUTE = 1;

export const UPGRADES: UpgradeDef[] = [
  { id: "pitchfork", icon: "🔱", name: "+Pitchfork", base: 10, desc: `+${PITCHFORK_DAMAGE_PER_LEVEL} damage per pitchfork hit.` },
  { id: "speed", icon: "👢", name: "+Farmer Speed", base: 10, desc: `+${FARMER_SPEED_PER_LEVEL.toFixed(1)} tiles/second per level.` },
  { id: "pump", icon: "🚰", name: "+Pump", base: 10, desc: `+${PUMP_UPGRADE_DROPS_PER_MINUTE} drop per 60 seconds per level.` },
  { id: "tank", icon: "🛢️", name: "+Tank", base: 10, desc: "+1 drop of water storage per level." },
  { id: "bucket", icon: "🪣", name: "+Bucket Size", base: 10, desc: "+1 drop carried per trip." },
];
export const WATER_UPGRADE_IDS = ["pump", "tank"];
export const FARMER_UPGRADE_IDS = ["pitchfork", "speed", "bucket"];
export const BARN_UPGRADE_IDS = WATER_UPGRADE_IDS;

export function upgDef(id: string): UpgradeDef {
  return UPGRADES.find((u) => u.id === id) ?? UPGRADES[0]!;
}
/** Price of buying the next level from the current level. */
export function upgCost(def: UpgradeDef, lvl: number): number {
  return def.base * (lvl + 1);
}

export function upgCostFormula(def: UpgradeDef): string {
  return `${upgCost(def, 0)} × n`;
}
export function fmtRate(r: number): string {
  return (Math.round(r * 100) / 100).toString();
}

/* ============================== STATE ============================== */

export interface Plant {
  side: SideId;
  species: PlantId;
  r: number;
  c: number;
  hp: number;
  maxHp: number;
  drops: number;
  wateringOff?: boolean;
  age: number;
  drainT: number;
  atkCd: number;
  kills: number;
  /** Weighted progress toward the next one-coin payout, out of COIN_TICKS. */
  coinT: number;
  /** Ticks of full-reservoir healing banked toward the next +2 HP
   *  (healing pays out every 5). A counter, not an age check: age
   *  advanced fractionally on fertile soil while the growth bonus
   *  lived, and the counter kept the cadence even there. Absent in
   *  old fixtures — plantTick reads it defensively and parseGame
   *  defaults it to 0. */
  healT: number;
  /** Lifetime coins this plant has generated (Coinflower only; fractional,
   *  efficiency-scaled). Absent in saves from before the field existed —
   *  parseGame defaults it to 0. Used to grade Coinflower payback. */
  coinsGen: number;
  lastHit: number;
  flash: number;
  /** Tiles this plant's most recent attack hit, shown briefly on the board. */
  fxTiles: string[];
  fxT: number;
}

export type AttackMode = "enroute" | "onarrival";

export interface Animal {
  id: number;
  side: SideId;
  species: AnimalId;
  hp: number;
  maxHp: number;
  r: number;
  c: number;
  moveCd: number;
  atkCd: number;
  flash: number;
  /** Tiles this animal's most recent attack hit (the whole trample area
   *  for the Pig), shown briefly on the board. */
  fxTiles: string[];
  fxT: number;
  /** The Pig's SLAM AUDIT footprint (the player's ask, 2026-12-05):
   *  on EVERY slam — plant slams and gate slams alike — ALL THREE
   *  frontal tiles (exactly slamTilesFor's output: front-left,
   *  front-center, front-right, off-board tiles dropped), whether
   *  or not anything stood on them. The board flashes the whole
   *  row in a color of its own so the player can audit the slam's
   *  geometry against the damage it dealt: fxTiles stays the
   *  DAMAGE footprint (tiles that took a hit), this is the
   *  GEOMETRY footprint. If the two ever disagree with the damage
   *  log, the log is the bug report. Cleared alongside fxTiles
   *  when fxT runs out. Absent for non-Pigs and in old saves. */
  slamTiles?: string[];
  /** Ticks since Bramble thorns last hurt this animal. Renders as a
   *  thorn burst on the animal's own tile — deliberately NOT the generic
   *  hit flash, so retaliation reads as "the bush bit back", never as
   *  something shooting the animal. */
  thornT: number;
  /** Remaining drawn route (tile keys) the animal is following. Empty =
   *  no route: it heads straight for the enemy barn as before. */
  path: string[];
  /** The full route as drawn at spawn, kept for display. */
  pathFull: string[];
  /** LOOSE direction: the direction of the drawn route's FINAL step,
   *  captured at spawn. When a barn-bound animal's route runs out it
   *  is not on rails anymore, but it is not random either: it keeps
   *  stepping in this direction while that doesn't take it farther
   *  from the enemy barn, and homes on the barn otherwise (see
   *  animalTick). Absent when the animal was given no route (or a
   *  one-tile route) — it simply homes. */
  looseDir?: { dr: number; dc: number };
  /** FACING: the direction of the animal's last step (a single-axis
   *  unit vector), or the direction of its current fight target
   *  while it stands and fights. Only the Pig's SLAM reads it —
   *  the slam hits the three tiles in front of the facing — but
   *  every animal carries it so the rule is uniform. Set at spawn
   *  (toward the enemy barn), updated by every step
   *  (stepAnimalTo) and by animalBitePlants when a fight turns the
   *  animal toward its target. Absent in old saves — parseGame
   *  defaults it toward the enemy barn. */
  face?: { dr: number; dc: number };
  /** LEGACY — the spawn-time behavior toggle is retired. There is ONE
   *  behavior model now (see animalTick): follow the route, attack
   *  plantings on the path, and RETALIATE against whatever shoots
   *  you, with focus lock. The field is still parsed from old saves
   *  and old orders so nothing breaks, but the engine ignores it. */
  attackMode: AttackMode;
  /** RETALIATION state: the tile key of the plant this animal has
   *  turned on — it beelines for that plant and bites nothing else
   *  until the plant dies (focus lock). Set when a plant shoots the
   *  animal while it is not already attacking something and the
   *  attacker is cheap to reach (see retaliationPath). */
  retaliateKey?: string;
  /** The tile key of the plant this animal most recently BIT — its
   *  current fight. Focus lock reads it: an animal mid-fight with a
   *  plant still in bite reach does not re-aggro onto a new shooter.
   *  (Merely standing NEAR a plant is not a fight — an animal that
   *  has not bitten the Bramble beside it yet is free to ignore it
   *  and go for the Pod Shooter behind it.) */
  fightingKey?: string;
  /** The tile key of the plant that most recently SHOT this animal
   *  (a plant with a real attack — Bramble thorns and farmer hits
   *  don't count), and the tick it happened. Read by the retaliation
   *  adoption check while the shot is fresh. */
  lastAttackerKey?: string;
  lastAttackerTick?: number;
  /** The "chewing your barn" warning fires once per animal. */
  barnTold: boolean;
  /** True once this animal has LANDED at least one bite on the enemy
   *  barn. This is the farmer's ATTACK trigger: he positions against
   *  any animal that approaches the barn, but he only FIGHTS an
   *  animal that has hit the barn (see farmerTick's defense). Absent
   *  in old saves — parseGame rebuilds it from barnTold, which is set
   *  on exactly the same first landed bite. */
  hitBarn?: boolean;
  /** Seed-hunter target plant tiles (hunter chickens only). */
  hunterTargets?: string[];
}

export interface SpawnOptions {
  path?: string[];
  attackMode?: AttackMode;
  /** Seed-hunter target plant tiles, carried onto the animal so the
   *  strategy never sends a second hunter at the same cluster. */
  hunterTargets?: string[];
}

export interface SeedJob {
  r: number;
  c: number;
  species: PlantId;
  workOrder?: number;
  queueId?: string;
}

/* ============================== ORDER QUEUE ==============================
   The player's standing orders: ONE unified FIFO queue mixing seed
   orders and animal launches in the exact order they were given. The
   head of the queue blocks everything behind it — an order executes
   only when it reaches the head AND is affordable AND executable, and
   nothing behind it ever executes early (no skipping, no reordering by
   the engine). Coins are charged at EXECUTION, never at enqueue, so an
   order placed while broke simply waits at the head until the coins
   drip in. A seed order whose tile has become occupied by the time it
   reaches the head stays there, blocked, until the player removes it
   or moves another order above it — it is never silently dropped or
   substituted. The AI does not use the queue. */

export type QueuedOrder =
  | { kind: "seed"; species: PlantId; r: number; c: number }
  | {
      kind: "animal";
      species: AnimalId;
      path: string[];
      attackMode: AttackMode;
      /** True when an automation appended this order (a Seed Attack
       *  pressure launch, as opposed to the player queueing it by
       *  hand) — shown in the Queue tab so an auto order is never
       *  mistaken for a manual one. */
      auto?: boolean;
      /** True when the Seed Attack strategy appended this order; its
       *  target plant tiles ride along so no second hunter is sent at
       *  the same cluster (and so the spawned hunter carries them). */
      hunter?: boolean;
      hunterTargets?: string[];
    }
  | {
      /** An upgrade purchase as a queue order: it buys the NEXT level
       *  of the named upgrade when it reaches the head and the coins
       *  cover it. The price is read at EXECUTION time (the level it
       *  will actually buy then), never locked at queue time — two
       *  queued Pumps buy Lv+1 then Lv+2, each at its own price. A
       *  queued upgrade is also the player's declared SAVINGS TARGET:
       *  while one sits in the queue unaffordable, the intent strip
       *  pools for it (see queuedUpgradeTarget). */
      kind: "upgrade";
      upgrade: string;
    };

/** What an order costs. For an upgrade order the cost is the price of
 *  the level it would buy for `side` RIGHT NOW (execution-time
 *  pricing); without a side, the level-0 price. */
export function orderCost(o: QueuedOrder, side?: Side): number {
  if (o.kind === "seed") return PLANTS[o.species].cost;
  if (o.kind === "upgrade") {
    const lvl = side ? queuedUpgradeLevel(side, o) : 0;
    return upgCost(upgDef(o.upgrade), lvl);
  }
  return ANIMALS[o.species].cost;
}

/** One-line description of a queued order, for the queue UI and the log. */
export function describeOrder(o: QueuedOrder, side?: Side): string {
  if (o.kind === "seed") {
    const def = PLANTS[o.species];
    return def.icon + " " + def.name + " seed → " + coordLabel(o.r, o.c);
  }
  if (o.kind === "upgrade") {
    const def = upgDef(o.upgrade);
    const name = def.name.replace(/^\+/, "");
    if (side) {
      const lvl = queuedUpgradeLevel(side, o);
      return def.icon + " " + name + " Lv+1 → Lv " + (lvl + 2);
    }
    return def.icon + " " + name + " Lv+1";
  }
  const def = ANIMALS[o.species];
  let s = def.icon + " " + def.name;
  if (o.auto) s += " · 🤖 auto (your command)";
  if (o.hunter) s += " · 🎯 seed attack";
  if (o.path.length) {
    s +=
      " · route " + o.path.length + " tiles" +
      " · then the enemy barn";
  }
  return s;
}

/** Why an order cannot execute right now, or null when it could. Used
 *  both by the processor (a non-null reason on the HEAD blocks the
 *  whole queue) and by the UI (to say what the head is waiting on). */
export function orderBlockReason(gs: GameState, sideId: SideId, o: QueuedOrder): string | null {
  const side = gs.sides[sideId];
  if (o.kind === "upgrade" && plannedUpgradeLevel(side, o.upgrade) >= MAX_UPGRADE_LEVEL) {
    return "Upgrade is at maximum level";
  }
  const cost = orderCost(o, side);
  if (side.coins < cost) return "needs " + (cost - Math.floor(side.coins)) + " more coins";
  if (o.kind === "seed") {
    if (isBarnTile(o.r, o.c)) return "a barn sits on " + coordLabel(o.r, o.c);
    if (gateStandingAt(gs, o.r, o.c)) return "the white picket gate stands on " + coordLabel(o.r, o.c);
    if (plantAt(gs, o.r, o.c)) return coordLabel(o.r, o.c) + " is occupied";
    if (side.seedQueue.some((q) => q.r === o.r && q.c === o.c))
      return "a seed is already on its way to " + coordLabel(o.r, o.c);
  }
  if (o.kind === "animal" && !animalLaunchPath(gs, sideId, o.species, o.path)) {
    return "waiting for a clear launch tile";
  }
  return null;
}

export type FarmerState = "idle" | "seed" | "water" | "home" | "defend" | "repair" | "upgrade" | "fill" | "fence-repair";

/** One entry in a farmer's IMMEDIATE QUEUE — work the player put on his
 *  plate directly, which he serves before any policy job:
 *  - "plant":  go to this plant NEXT and water it. If it's already full
 *              he waits beside it and waters the instant it drops a
 *              level (pre-positioning); the task completes when the
 *              plant is back to full.
 *  - "repair": one repair unit at the barn — REPAIR_HP_PER_UNIT HP for
 *              1 coin, charged when work begins.
 *  - "upgrade": a paid level, installed at the barn over ten ticks.
 *  The solo opponent queues its own repairs here, one unit at a time. */
export type FarmerTask = { queueId?: string } & (
  | { kind: "plant"; key: string; workOrder?: number }
  | { kind: "fence-repair"; key: string; workOrder?: number }
  | { kind: "repair"; workOrder?: number; started?: boolean }
  | { kind: "upgrade"; upgrade: string; progress: number; workOrder: number; paidCost?: number }
);
/** One repair unit: this much barn HP restored… */
export const REPAIR_HP_PER_UNIT = 10;
/** …for this many ticks of the farmer's work at the barn… */
export const REPAIR_TICKS_PER_UNIT = 10;
/** …at 1 coin per unit, charged when the work starts. */
export const REPAIR_HP_PER_COIN = REPAIR_HP_PER_UNIT;

export interface Farmer {
  id: number;
  side: SideId;
  r: number;
  c: number;
  moveCd: number;
  state: FarmerState;
  /** Drops of water currently in his bucket. Buckets themselves are
   *  indestructible and never need buying or replacing — this count and
   *  the bucket's capacity are all that exist of the bucket system. */
  bucketDrops: number;
  /** Drops still to load, one per simulation second. */
  fillRemaining?: number;
  fillResume?: Exclude<FarmerState, "fill" | "defend">;
  seedJob: SeedJob | null;
  route: string[];
  routeIdx: number;
  /** His immediate queue: player-injected plant orders and repair
   *  units, served in order, ahead of every policy job. */
  tasks: FarmerTask[];
  /** Set by the 🔔 call-home button: he drops his job, comes home at
   *  once, guards at the barn for three seconds, then tops up his bucket. */
  bellHome: boolean;
  /** End of the short guard period after a manual bell recall reaches home. */
  bellGuardUntil?: number;
  policyUsed: string;
  /** Cooldown between defense hits while in the "defend" state. */
  defCd: number;
  /** Work ticks completed on the current paid repair unit. */
  repairT: number;
  priorityChange?: { tick: number; reason: string };
  /** Fractional movement credit for the Speed upgrade: the farmer banks
   *  tiles at farmerTilesPerTick and steps whenever a whole tile is banked. */
  moveAcc: number;
  /** GATE DETOUR in progress: when the greedy step toward his job
   *  target lands on a standing gate section, farmerStepOnce routes
   *  him around the fence by BFS and COMMITS him to the remaining
   *  detour tiles here (tile keys, in walking order), keyed to the
   *  target tile they were computed for (detourKey). He follows
   *  them one by one until they run out. Without this memory the
   *  detour lasted exactly one step: the next tick's greedy
   *  row-first step walked him straight back to the fence, the
   *  detour fired again, and he paced the same two tiles forever
   *  beside the last standing section (the player's live Game 15:
   *  (5,4) ↔ (6,4), his Bramble at (5,6) unwatered behind the
   *  (5,5) section). Absent in old saves — he simply has no detour
   *  in progress, and the next blocked step computes one. */
  detour?: string[];
  detourKey?: string;
  /** Tiles this farmer's most recent pitchfork hit struck, shown briefly
   *  on the board (same fx convention as plants and animals). */
  fxTiles: string[];
  fxT: number;
}

export interface CoinSpending {
  since: number;
  seeds: number;
  animals: number;
  upgrades: number;
  water: number;
  repairs: number;
  refunds: number;
}

function freshCoinSpending(since: number): CoinSpending {
  return { since, seeds: 0, animals: 0, upgrades: 0, water: 0, repairs: 0, refunds: 0 };
}

function spendCoins(gs: GameState, side: Side, category: keyof Omit<CoinSpending, "since" | "refunds">, amount: number) {
  side.coins -= amount;
  (side.coinSpending ??= freshCoinSpending(gs.tick))[category] += amount;
}

function refundPurchase(gs: GameState, side: Side, amount: number) {
  side.coins += amount;
  (side.coinSpending ??= freshCoinSpending(gs.tick)).refunds += amount;
}

export interface WaterStats {
  since: number;
  bought: number;
  wasted: number;
  delivered: number;
  thirstDeaths: number;
  waitingTicks: number;
  deliveryStreak: number;
  waterTicks: [number, number, number];
}
function freshWaterStats(since: number): WaterStats {
  return { since, bought: 0, wasted: 0, delivered: 0, thirstDeaths: 0, waitingTicks: 0, deliveryStreak: 0, waterTicks: [0, 0, 0] };
}

export interface CoinflowerStats {
  since: number;
  earned: number;
  /** Mature production seconds at one, two and three drops, summed across plants. */
  waterTicks: [number, number, number];
}
function freshCoinflowerStats(since: number): CoinflowerStats {
  return { since, earned: 0, waterTicks: [0, 0, 0] };
}

export interface Side {
  coins: number;
  coinFrac: number;
  coinSpending?: CoinSpending;
  coinflowerStats?: CoinflowerStats;
  waterStats?: WaterStats;
  water: number;
  tankCap: number;
  /** BUY WATER auto-buy toggle (the player's switch, default OFF):
   *  when ON, a farmer who comes to fill his bucket and finds the
   *  tank short has the shortfall bought automatically at
   *  WATER_BUY_PRICE. Only the player's UI ever sets this, and only
   *  on his side — no AI path reads or sets it, so no loadout can
   *  buy water. parseGame defaults it OFF for older saves. */
  autoBuyWater: boolean;
  barnHP: number;
  barnMax: number;
  /** The side's Barn Rules — plain data the engine reads (see the
   *  BarnRules docs above). Replaces the old policy icon row and the
   *  ranked priorities list; the baseline watering behavior lives here
   *  as `rules.watering`. */
  rules: BarnRules;
  upg: { pitchfork: number; speed: number; pump: number; tank: number; bucket: number };
  plants: Record<string, Plant>;
  animals: Animal[];
  farmers: Farmer[];
  seedQueue: SeedJob[];
  farmerWorkSequence?: number;
  /** The player's standing order queue (strict FIFO — see QueuedOrder).
   *  Only the player side ever holds entries; the AI plays immediately. */
  orderQueue: QueuedOrder[];
  /** This side's recent losses to PLANT FIRE: immature plants shot
   *  down by enemy plants (damagePlantByPlant records them — the
   *  victim's tile, the firing plant's tile, the tick). The memory
   *  the Contested Ground second clause reads: a tile that just
   *  lost a plant to fire is refused while the firing plant stands,
   *  and two losses to one standing line trigger the anti-line
   *  answer (driveLineStrike). Capped at the last 12; parseGame
   *  defaults it to [] for older saves. */
  fireLosses: { tile: string; shooter: string; tick: number }[];
}

export type PlayerAction =
  | { type: "plant"; species: PlantId; r: number; c: number }
  | { type: "animal"; species: AnimalId }
  | { type: "upgrade"; id: string }
  | { type: "policy"; id: string }
  | { type: "rules" };

export interface GameState {
  recording?: GameRecording;
  /** Persisted deterministic Baseline decision counters. */
  aiDecision?: number;
  aiMirrorSeen?: number;
  /** Isolated practice session: no opponent decisions or match records. */
  tutorial?: true;
  tutorialScenario?: TutorialScenario;
  v: 7;
  /** Both seats are human in a live multiplayer match. */
  versus?: true;
  /** Board height this state was written for. parseGame wipes (by
   *  returning null) any save whose height differs from the current
   *  board — the player's standing rule for breaking changes. */
  rows: number;
  /** The match's soil layout: ROWS×COLS characters, row-major —
   *  "n" normal grass, "f" fertile, "a" arid (see the TERRAIN
   *  section). The layout is CANONICAL — derived from tile position
   *  (canonicalTerrain), identical in every match; parseGame
   *  re-derives it on load rather than trusting the stored string.
   *  The string stays in the state because the sims stage custom
   *  ground through it. `terrainSeed` is vestigial: it named the
   *  per-match random deal's seed before the map was simplified;
   *  it is kept (always 0) only so v5 saves keep their shape. */
  terrainSeed: number;
  terrain: string;
  /** The terrain this match STARTED on — the baseline the board's
   *  death scars are measured against (a tile is scarred when its
   *  current kind differs from its starting kind). Canonical bands
   *  for a standard match; a Challenge Hub world deals its own. */
  baseTerrain: string;
  /** The Challenge Hub world this match is played in ("" = a
   *  standard match). The world's definition (gate layout, dealt
   *  terrain, starting assets, defending loadout) lives in the
   *  WORLDS table; the id is all the state carries. */
  worldId: string;
  plantBalanceVersion?: number;
  freePlayTerrainId?: string;
  /** Named map, independent of campaign stage and opponent. */
  mapId?: string;
  /** The white picket gate's sections (see the GATE section): HP
   *  per section, aligned with the match's gate layout columns;
   *  0 = destroyed. Kept in the state so a reload mid-chew resumes
   *  the fence exactly. Empty when the world has no gate. */
  gateHp: number[];
  /** Saved maximum distinguishes old intact fences from damaged current fences. */
  gateMaxHp?: number;
  /** This match's number — matches are numbered in the order they
   *  are started (the player's call, 2026-12-05: "we need to make
   *  sure we start naming these games with numbers"). The counter
   *  itself lives server-side (the claimGameNumber action) so it
   *  survives save wipes; the number a match was claimed under is
   *  stored here and shown in the header and the match log. 0 =
   *  unnumbered (sims and hand-built states). */
  gameNumber: number;
  tick: number;
  paused: boolean;
  speed: number;
  gameOver: boolean;
  endResult: "win" | "lose" | "draw" | null;
  uid: number;
  /** The opponent loadout's tactic state (see runOpponentLoadout):
   *  aiTimer is the Improvisation tactic's countdown to its next
   *  check; aiMirror is the Mirror Opponent tactic's queue of noted
   *  player actions waiting out their delay. (The field names predate
   *  the library; the sims clear them to field scripted loadouts on
   *  both sides instead.) */
  aiTimer: number;
  aiMirror: { at: number; action: PlayerAction }[];
  /** The loadout the opponent fields in THIS match — a library
   *  loadout id, chosen in the new-match picker (the dictionary's
   *  New game button) and stored in the match so a reload fields the
   *  same opponent. Saves from before the picker have no field and
   *  parseGame defaults them to the Baseline AI — the opponent they
   *  were already facing — so an in-progress match is never swapped
   *  or wiped by this addition. */
  oppLoadout: string;
  /** Serializable decision state for the fielded loadout's driver
   *  (see runOpponentLoadout): the decision cadence plus the Adaptive
   *  loadout's posture machinery. The Baseline's state lives in
   *  aiTimer/aiMirror above; the other loadouts keep theirs here so
   *  a save/reload resumes the driver exactly where it left off. */
  aiDrive: AiDriveState;
  /** The match log: every meaningful move by both sides, oldest first. */
  log: LogEntry[];
  sides: Record<SideId, Side>;
}

/* PLAYER-SIDE AUTOPLAY IS RETIRED (2026-12-05, the player's word):
 * there is no autoControl state any more — no autoplay toggle, no
 * hold-all, no per-tactic pause for the player's side. The player's
 * tactics (Seed Attack) NEVER spend his coins, enqueue or launch
 * anything: the order queue is his hands, permanently. The tactics
 * still evaluate and speak as ADVICE (seedAttackProgress, in the
 * informational Strategies view), and they remain fully alive as
 * the OPPONENT's drivers (driveSeedAttack and friends) and in the
 * sims. */

/** The opponent drivers' persisted state (GameState.aiDrive). Every
 *  field is plain JSON data; parseGame rebuilds it defensively, the
 *  same way it rebuilds upgrade levels. */
export interface AiDriveState {
  /** Tick at which the driver next makes a decision (decisions land
   *  every DRIVER_ACT_GAP ticks, the cadence the sim drivers use). */
  nextAct: number;
  /* ----- the Adaptive loadout's posture machinery ----- */
  posture: "garden" | "screen" | "punish";
  pendingPosture: "garden" | "screen" | "punish" | null;
  pendingReads: number;
  /** Tick of the last posture switch (-1000 = never switched). */
  lastSwitchTick: number;
  /** Tick at which the current mature-Coinflower clump was first
   *  seen (null = no clump standing). */
  clumpSince: number | null;
  /** Ids of enemy animals currently on the field, as last seen —
   *  an id NOT in this list is a fresh launch (the Adaptive screen
   *  signal reads launch cadence). Ids are never reused, so pruning
   *  dead animals' ids from the list is safe. */
  seenFoeIds: number[];
  /** Ticks at which enemy launches were seen (recent ones only —
   *  the reader only looks back 150 ticks). */
  foeLaunches: number[];
  /** The Row Sweep loadout's working state (the player-derived
   *  loadout): its own decision cadence, its phase in the
   *  build → sweep → pig cycle, and how many sweeps it has flown. */
  sweep?: { nextAct: number; phase: number; count: number };
  /** The Pod Rush (play) loadout's working state: its decision
   *  cadence, its phase (0 = running the play, 1 = follow-through),
   *  the play steps it has completed, and the steps the standing
   *  gate skipped (retried in phase 1 once their sections fall).
   *  Like the sweep state, it is lazily rebuilt by the driver and
   *  not carried through parseGame's defensive rebuild. */
  play?: PlayRushState;
}

export function freshAiDrive(): AiDriveState {
  return {
    nextAct: 0,
    posture: "garden",
    pendingPosture: null,
    pendingReads: 0,
    lastSwitchTick: -1000,
    clumpSince: null,
    seenFoeIds: [],
    foeLaunches: [],
  };
}

export function key(r: number, c: number): string {
  return r + "," + c;
}
export function parseTileKey(k: string): { r: number; c: number } {
  const [r = 0, c = 0] = k.split(",").map(Number);
  return { r, c };
}
/** Strict tile-key parse for the EFFECTS layer: returns null unless the
 *  key is exactly two integer components naming a real board tile. The
 *  lenient parseTileKey above defaults a malformed key to (0,0) — fine
 *  for engine bookkeeping, but an effect resolved that way would render
 *  at the board's top-left corner, so effect positions must fail closed
 *  (null → the effect is skipped) instead of defaulting to the origin. */
export function parseTileKeyStrict(k: string): { r: number; c: number } | null {
  const parts = k.split(",");
  if (parts.length !== 2) return null;
  const r = Number(parts[0]);
  const c = Number(parts[1]);
  if (!Number.isInteger(r) || !Number.isInteger(c)) return null;
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
  return { r, c };
}
export function coordLabel(r: number, c: number): string {
  return "ABCDEFGH"[c]! + (r + 1);
}
export function dist(a: { r: number; c: number }, b: { r: number; c: number }): number {
  return Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
}
export function other(side: SideId): SideId {
  return side === "P" ? "E" : "P";
}

/* ---------- barn geometry: 2x2 blocks on the board ---------- */
export function barnTiles(side: SideId): { r: number; c: number }[] {
  const rows = side === "E" ? [0, 1] : [ROWS - 2, ROWS - 1];
  const tiles: { r: number; c: number }[] = [];
  for (const r of rows) for (const c of [3, 4]) tiles.push({ r, c });
  return tiles;
}
export function barnSideAt(r: number, c: number): SideId | null {
  if (c !== 3 && c !== 4) return null;
  if (r === 0 || r === 1) return "E";
  if (r === ROWS - 2 || r === ROWS - 1) return "P";
  return null;
}
export function isBarnTile(r: number, c: number): boolean {
  return barnSideAt(r, c) !== null;
}
export function isOwnBarn(side: SideId, r: number, c: number): boolean {
  return barnSideAt(r, c) === side;
}
/** The barn tile farmers treat as the door: the one facing the field. */
export function barnDoor(side: SideId): { r: number; c: number } {
  return side === "P" ? { r: ROWS - 2, c: 3 } : { r: 1, c: 3 };
}
export function spawnRow(side: SideId): number {
  return side === "P" ? ROWS - 3 : 2;
}
/** The barn's two FRONT DOOR tiles: the tiles immediately in front
 *  of the 2x2 barn's front face, facing midfield — (spawnRow, 3) and
 *  (spawnRow, 4). An animal leaves its barn ONLY through one of
 *  these two tiles: never out a side, never off a diagonal corner
 *  (the player's rule, 2026-12-05). spawnAnimal enforces it for
 *  every launch, and every route planner in the engine starts its
 *  routes here, so the route a tactic prices is the route the
 *  animal walks. (Challenge/playbook preset animals are placed on
 *  the field by applyWorld near their barn — they never
 *  exit a barn and are unaffected.) */
export function barnFrontTiles(side: SideId): { r: number; c: number }[] {
  const r = spawnRow(side);
  return [
    { r, c: 3 },
    { r, c: 4 },
  ];
}
export function isBarnFrontTile(side: SideId, r: number, c: number): boolean {
  return r === spawnRow(side) && (c === 3 || c === 4);
}

/* ---------- Economy Placement doctrine (shared strategy library) ----------
   Which plot a Coinflower takes is decided by the PLOT SELECTION
   formulas (below): every free tile inside the Watering Range
   doctrine (Chebyshev ≤ 5 of a barn tile) is a candidate, and the
   adopted formula ranks them — soil weighed against the farmer's
   travel. The barn flanks and back rows remain the garden's home
   ground: they are the closest plots on the board, and the ranking's
   tiebreak prefers them. EVERY AI/loadout Coinflower decision routes
   through pickEconomyTile / isEconomyTile: the opponent's Mirror
   Opponent and Improvisation tactics below, and the sim loadouts
   (sim/matchups.ts, sim/strategy.ts). The player's own manual
   plantings are NOT routed — doctrine governs AI/loadout decisions,
   never the player's hand. */

/** Chebyshev distance from a tile to the side's nearest barn tile. */
export function barnCheb(sideId: SideId, r: number, c: number): number {
  let best = Infinity;
  for (const t of barnTiles(sideId)) {
    best = Math.min(best, Math.max(Math.abs(t.r - r), Math.abs(t.c - c)));
  }
  return best;
}

/** The tiles flanking the side's 2x2 barn: the barn's own rows, one
 *  column out on each side — field-facing barn row first. */
export function barnFlankTiles(sideId: SideId): { r: number; c: number }[] {
  const rows = sideId === "E" ? [1, 0] : [ROWS - 2, ROWS - 1];
  const out: { r: number; c: number }[] = [];
  for (const r of rows) for (const c of [2, 5]) out.push({ r, c });
  return out;
}

/** The two rows nearest the side's barn on the field side (the "back
 *  rows"), nearest row first, columns centre-out from the barn. */
export function backRowTiles(sideId: SideId): { r: number; c: number }[] {
  const rows = sideId === "E" ? [2, 3] : [ROWS - 3, ROWS - 4];
  const cols = [3, 4, 2, 5, 1, 6, 0, 7];
  const out: { r: number; c: number }[] = [];
  for (const r of rows) for (const c of cols) out.push({ r, c });
  return out;
}

/** Every Economy Placement zone tile for a side, in planting priority
 *  order: barn flanks first, then the back rows. */
export function economyTiles(sideId: SideId): { r: number; c: number }[] {
  return [...barnFlankTiles(sideId), ...backRowTiles(sideId)];
}

/** Is this tile an Economy Placement spot for this side? Since the
 *  Plot Selection formulas landed, ANY free tile inside watering
 *  range is a candidate plot — the formula (see PLOT SELECTION
 *  below) decides which candidate a Coinflower takes, weighing the
 *  tile's soil against the farmer's travel to reach it. A tile
 *  outside watering range is never an economy spot. */
export function isEconomyTile(_gs: GameState, sideId: SideId, r: number, c: number): boolean {
  if (isBarnTile(r, c)) return false;
  return barnCheb(sideId, r, c) <= 5; // the Watering Range doctrine
}

/* ============================== PLOT SELECTION ==============================
   Which tile a Coinflower takes is a named tactic family in the
   shared library ("plot-selection", library.ts) — three FORMULAS
   for ranking the candidate plots (every free tile inside watering
   range, Chebyshev ≤ 5 of the barn):

   - "nearest"     NEAREST FIRST: distance only — the player's old
                   heuristic. Soil breaks ties.
   - "soil-first"  SOIL FIRST: fertile > normal > arid, distance as
                   the tiebreak — the heuristic the soil pass shipped.
   - "value-per-trip" VALUE PER TRIP: a blend — score = soil
                   multiplier ÷ (1 + distance ÷ EXCHANGE RATE). The
                   exchange rate is the family's dial: roughly, how
                   many tiles of travel a point of soil value is
                   worth before distance halves the tile's value.
                   The dial's default is MEASURED, not guessed —
                   sim/plot-selection.ts runs a one-sided economy
                   (Coinflowers only, base farmer, base pump) under
                   each formula and sweeps the dial; the library
                   records the results and the adopted settings.

   The engine reads the adopted formula and dial from the library
   tactic's params (formulaCode 0/1/2, exchangeRate), so the words
   in the Strategies view and the behavior cannot drift apart. */

export type PlotFormulaId = "nearest" | "soil-first" | "value-per-trip";

export const PLOT_FORMULA_IDS: PlotFormulaId[] = ["nearest", "soil-first", "value-per-trip"];

export function plotFormulaFromCode(code: number | undefined): PlotFormulaId {
  return code === 0 ? "nearest" : code === 1 ? "soil-first" : "value-per-trip";
}

/** The adopted plot-selection settings, read from the library. */
export function adoptedPlotFormula(): { formula: PlotFormulaId; exchangeRate: number } {
  const t = TACTICS_BY_ID["plot-selection"];
  return {
    formula: plotFormulaFromCode(t?.params.formulaCode),
    exchangeRate: typeof t?.params.exchangeRate === "number" && t.params.exchangeRate > 0 ? t.params.exchangeRate : 3,
  };
}

/** One candidate plot, with the facts the formulas weigh. */
export interface PlotCandidate {
  r: number;
  c: number;
  /** Chebyshev distance to the side's nearest barn tile — the
   *  farmer's travel proxy (his trips are priced in tiles). */
  dist: number;
  /** The tile's soil multiplier (1.3 fertile / 1 normal / 0.7 arid). */
  mult: number;
  kind: TerrainKind;
}

/** Every free candidate plot for a Coinflower on this side: no barn
 *  tile, no plant standing, no seed already queued by either side,
 *  inside the Watering Range doctrine. */
export function plotCandidates(gs: GameState, sideId: SideId): PlotCandidate[] {
  const queued = new Set<string>();
  for (const s of ["P", "E"] as SideId[]) {
    for (const q of gs.sides[s].seedQueue) queued.add(key(q.r, q.c));
  }
  const out: PlotCandidate[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      if (gateStandingAt(gs, r, c)) continue; // the fence's tiles are not plots while it stands
      if (plantAt(gs, r, c) || queued.has(key(r, c))) continue;
      const d = barnCheb(sideId, r, c);
      if (d > 5) continue; // the Watering Range doctrine
      out.push({ r, c, dist: d, mult: plantCoinInterval({drops:3}, "normal") / plantCoinInterval({drops:3}, terrainAt(gs,r,c)), kind: terrainAt(gs, r, c) });
    }
  }
  return out;
}

/** A formula's score for one candidate — higher is better. */
export function plotScore(formula: PlotFormulaId, mult: number, dist: number, exchangeRate: number): number {
  if (formula === "nearest") return -dist * 100 + mult;
  if (formula === "soil-first") return mult * 1000 - dist;
  return mult / (1 + dist / exchangeRate);
}

/** All candidate plots for a Coinflower, ranked best-first by a
 *  plot-selection formula. Ties break toward the doctrine zone
 *  tiles (barn flanks, then back rows — the garden's home ground),
 *  then by position, so the ranking is fully deterministic. */
export function rankEconomyTiles(
  gs: GameState,
  sideId: SideId,
  formula: PlotFormulaId,
  exchangeRate: number,
): PlotCandidate[] {
  const zoneOrder = new Map<string, number>();
  economyTiles(sideId).forEach((t, i) => zoneOrder.set(key(t.r, t.c), i));
  const zoneRank = (t: PlotCandidate): number => zoneOrder.get(key(t.r, t.c)) ?? 999;
  return plotCandidates(gs, sideId)
    .map((t) => ({ t, score: plotScore(formula, t.mult, t.dist, exchangeRate) }))
    .sort((a, b) => b.score - a.score || zoneRank(a.t) - zoneRank(b.t) || a.t.dist - b.t.dist || a.t.r - b.t.r || a.t.c - b.t.c)
    .map((x) => x.t);
}

/** The best free Economy Placement tile for a Coinflower on this
 *  side — or null when every candidate is taken, in which case the
 *  caller chooses a different plant or holds. The pick is made by
 *  the Plot Selection formula the library adopts (see the PLOT
 *  SELECTION section above): by default the adopted formula and
 *  exchange rate from the "plot-selection" tactic's params; a
 *  caller (a sim, a loadout dial override) may pass its own. */
export function pickEconomyTile(
  gs: GameState,
  sideId: SideId,
  formula?: PlotFormulaId,
  exchangeRate?: number,
): { r: number; c: number } | null {
  const adopted = adoptedPlotFormula();
  const ranked = rankEconomyTiles(gs, sideId, formula ?? adopted.formula, exchangeRate ?? adopted.exchangeRate);
  const best = ranked[0];
  return best ? { r: best.r, c: best.c } : null;
}

export function pumpRate(side: Side): number {
  return (BASE_PUMP_DROPS_PER_MINUTE + side.upg.pump * PUMP_UPGRADE_DROPS_PER_MINUTE) / 60;
}
export function bucketCap(side: Side): number {
  return 2 + side.upg.bucket;
}
/** Tank capacity: 3 drops at
 *  base, +1 per Tank level. Starting water (3) is therefore a full
 *  tank. Nothing couples the two capacities: a bucket may outgrow
 *  the tank — the farmer simply can't carry home more than the tank
 *  can hold, and the excess stays his problem, not a rule. */
export function tankCapacity(tankLvl: number): number {
  return 3 + tankLvl * 1;
}

/** Price of one bought drop. At this price, the first Pump
 *  upgrade pays back after 240 game seconds of extra production
 *  if every extra drop replaces a purchase. */
export const WATER_BUY_PRICE = 3;

/** Can this side's tank take one more whole bought drop right
 *  now? Bought water moves in whole drops, so a tank with less
 *  than a full drop of room left is full for buying purposes. */
export function waterDropFits(side: Side): boolean {
  return side.tankCap - side.water >= 1 - 1e-9;
}

/** BUY WATER, manual: buy ONE drop for 🪙 WATER_BUY_PRICE — one
 *  press, one drop (the player's rule, 2026-12-05: he taps through
 *  as many drops as he wants rather than being sold a whole tank
 *  fill in one press). A tank without room for a whole drop does
 *  nothing; a purse under the price buys nothing. Every purchase
 *  is logged. Returns true when a drop was bought. */
export function buyWaterDrop(
  gs: GameState,
  sideId: SideId,
  byPlayer: boolean,
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  if (!waterDropFits(side)) {
    if (byPlayer) notify("💧 The tank is full");
    return false;
  }
  if (side.coins < WATER_BUY_PRICE) {
    if (byPlayer) notify("Not enough coins — a drop costs 🪙 " + WATER_BUY_PRICE);
    return false;
  }
  recordAction(gs, sideId, "buy-water", { drops: 1, cost: WATER_BUY_PRICE });
  spendCoins(gs, side, "water", WATER_BUY_PRICE);
  side.water = Math.min(side.tankCap, side.water + 1);
  (side.waterStats ??= freshWaterStats(gs.tick)).bought++;
  logEvent(gs, sideId, "water", "💧 Bought water: +1 drop for 🪙 " + WATER_BUY_PRICE);
  return true;
}

/** Retained for old action payloads; water purchases are manual only. */
export function setAutoBuyWater(gs: GameState, sideId: SideId, _on: boolean): void {
  gs.sides[sideId].autoBuyWater = false;
}
export function farmerSpeedAt(level: number): number {
  return Math.round((FARMER_BASE_TILES_PER_SECOND + FARMER_SPEED_PER_LEVEL * level) * 10) / 10;
}
/** Relative speed retained for callers comparing upgrade effects. */
export function farmerSpeedMultiplier(level: number): number {
  return farmerSpeedAt(level) / FARMER_BASE_TILES_PER_SECOND;
}

/** Movement credit banked per tick, in tiles. */
export function farmerTilesPerTick(side: Side): number {
  return farmerSpeedAt(side.upg.speed);
}
export function farmerTicksPerTile(side: Side): number {
  return 1 / farmerTilesPerTick(side);
}
/** Damage one pitchfork hit from this side's farmer deals while
 *  defending the barn: the retuned base (one farmer now holds the barn
 *  alone — see the siege checks in sim/balance.ts) plus the Pitchfork
 *  upgrade's per-level damage. */
export function farmerDefenseDmg(side: Side): number {
  return FARMER_DEFENSE_DMG + PITCHFORK_DAMAGE_PER_LEVEL * side.upg.pitchfork;
}
/** Approximate water efficiency for summaries and legacy estimates, never plant mechanics. */
export function effOf(plant: Pick<Plant, "drops">): number {
  return plant.drops >= 3 ? 1 : plant.drops === 2 ? 0.8 : plant.drops === 1 ? 0.6 : 0;
}
function waterRow(plant: Pick<Plant, "drops">): number {
  return Math.max(0, Math.min(3, Math.floor(plant.drops)));
}
/** Numeric soil identifiers remain accepted by older simulation callers. */
function balanceSoil(soil: TerrainKind | number): TerrainKind {
  return typeof soil === "string" ? soil : soil === TERRAIN_MULT.fertile ? "fertile" : soil === TERRAIN_MULT.arid ? "arid" : "normal";
}
export function plantAttackDamage(plant: Pick<Plant, "species" | "drops">, soil: TerrainKind | number): number {
  return plant.species === "snapper" || plant.species === "pod" ? PLANT_ATTACK[plant.species][balanceSoil(soil)][waterRow(plant)]! : 0;
}
export function plantThornDamage(plant: Pick<Plant, "drops">): number {
  return BRAMBLE_THORNS[waterRow(plant)]!;
}
export function plantCoinInterval(plant: Pick<Plant, "drops">, soil: TerrainKind | number): number {
  return COINFLOWER_SECONDS[balanceSoil(soil)][waterRow(plant)]!;
}
export function plantMatureHp(species: PlantId, soil: TerrainKind | number): number {
  return PLANT_HEALTH[species][balanceSoil(soil)];
}
/** Rounded mean of soil-dependent health, damage, and coin-production ratios to grass. */
export function soilPowerApprox(soil: TerrainKind): number {
  const ratios = PLANT_IDS.map(species => plantMatureHp(species, soil) / plantMatureHp(species, "normal"));
  for (const species of ["snapper", "pod"] as const) for (const drops of [1, 2, 3]) {
    ratios.push(plantAttackDamage({ species, drops }, soil) / plantAttackDamage({ species, drops }, "normal"));
  }
  for (const drops of [1, 2, 3]) ratios.push(plantCoinInterval({ drops }, "normal") / plantCoinInterval({ drops }, soil));
  return Math.round(ratios.reduce((sum, value) => sum + value, 0) / ratios.length * 10) / 10;
}
export type Stage = "seed" | "sprout" | "bud" | "mature";
/** The age at which a plant matures and its species stats begin. */
export const MATURE_AGE = 75;
export function stageOf(plant: Plant): Stage {
  return plant.age < 20 ? "seed" : plant.age < 45 ? "sprout" : plant.age < MATURE_AGE ? "bud" : "mature";
}

/** THE SHARED GROWING PROFILE: while a plant is growing (seed, sprout,
 *  bud — every species, both sides), it has ONE profile: this HP, this
 *  drain rate, no attack, no thorns. Species stats (HP, damage, thorns,
 *  species thirst) apply only from maturity. The profile is the
 *  weakest species' own growing numbers — the Coinflower's 30 HP and
 *  a drop every 60 seconds — because seeds are fragile: the seed-hunter's
 *  ROI math assumes easy kills. At maturity the plant takes its
 *  species HP with the damage it took while growing preserved (a
 *  full-health seed matures at full species HP). This is also what
 *  makes the mystery honest: an immature plant is indistinguishable
 *  in stats, not just in looks — nothing about it leaks its species. */
export const IMMATURE_HP = 30;
export const IMMATURE_DRAIN = 60;

/** The drain rate a plant actually drinks at right now: the shared
 *  growing rate while immature, its species rate once mature. */
export function plantDrain(p: Plant): number {
  return stageOf(p) === "mature" ? PLANTS[p.species].drain : IMMATURE_DRAIN;
}

/** How a plant may be NAMED in shared text (the match log and feeds —
 *  the player's view of the board): the owning side's plants are
 *  always named, but the OPPONENT's plants are named only once
 *  mature. While one is growing, shared text calls it by its stage
 *  only — a Seed, a Sprout, a Bud — exactly as it appears on the
 *  board. (The engine's log is the player's log: side P is the
 *  viewer, side E is the opponent whose plants stay mysterious.) */
export function plantLogName(p: Plant): string {
  const st = stageOf(p);
  if (p.side === "E" && st !== "mature") {
    return plantEmoji(p) + " " + (st === "seed" ? "Seed" : st === "sprout" ? "Sprout" : "Bud");
  }
  const def = PLANTS[p.species];
  return def.icon + " " + def.name;
}

/** PLANTING CAPACITY — the Planting Capacity doctrine (library.ts),
 *  derived from the watering capacity model (sim/watering.ts). A
 *  garden's size uses the delivery model's reference unit, one
 *  drop every 160 seconds. A side can keep watered, at a given
 *  distance from its barn, the SMALLER of:
 *   - SUPPLY: pumpRate × 160, wherever the plants stand;
 *   - DELIVERY: what the one farmer can actually service that far
 *     out, measured in sim/watering.ts at 12 / 11 / 10 units for
 *     gardens ~3 / ~5 / ~7 tiles out (base farmer, with a quarter of
 *     his time reserved for his other duties), falling beyond that,
 *     and scaled by the two delivery upgrade lines together (bucket
 *     size × farmer speed).
 *  The doctrine: a new planting must fit — current load (living
 *  plants + queued seeds, at mature rates) plus the new plant's
 *  units must not exceed the capacity at the new plant's distance.
 *  It binds strategy/AI planting (the engine AI below); the player's
 *  own hand is never blocked by it. */
export function plantUnits(species: PlantId): number {
  return 160 / PLANTS[species].drain;
}

export function wateringLoad(side: Side): number {
  let load = 0;
  for (const p of Object.values(side.plants)) load += plantUnits(p.species);
  for (const q of side.seedQueue) load += plantUnits(q.species);
  // A seed in the farmer's hands is already committed garden — it
  // leaves the queue while he carries it, and leaving it out would
  // open a one-plant hole in every capacity check made mid-delivery.
  for (const f of side.farmers) if (f.seedJob) load += plantUnits(f.seedJob.species);
  return load;
}

function deliveryBase(dist: number): number {
  if (dist <= 3) return 12;
  if (dist <= 5) return 12 - (dist - 3) / 2;
  if (dist <= 7) return 11 - (dist - 5) / 2;
  return Math.max(6, 10 - (dist - 7) * 0.5);
}

export function wateringCapacity(gs: GameState, sideId: SideId, r: number, c: number): number {
  const side = gs.sides[sideId];
  const supply = pumpRate(side) * 160;
  const deliveryScale = (bucketCap(side) / 3) * (farmerTilesPerTick(side) * FARMER_TICKS_PER_TILE);
  const delivery = deliveryBase(barnCheb(sideId, r, c)) * deliveryScale;
  return Math.min(supply, delivery);
}

export function plantingWithinCapacity(gs: GameState, sideId: SideId, species: PlantId, r: number, c: number): boolean {
  return wateringLoad(gs.sides[sideId]) + plantUnits(species) <= wateringCapacity(gs, sideId, r, c) + 1e-9;
}

/** Total water consumption of a side's living plants, in drops per 60 ticks. */
export function consumptionPer60Ticks(side: Side): number {
  let total = 0;
  for (const k of Object.keys(side.plants)) {
    const p = side.plants[k];
    if (p) total += 60 / plantDrain(p);
  }
  return total;
}

/** A current estimate and observable delivery pressure, not a capacity guarantee. */
export function waterSummary(side: Side) {
  const plants = Object.values(side.plants).filter(plant => !plant.wateringOff);
  const demand = plants.reduce((sum, plant) => sum + 60 / plantDrain(plant)
    * (plant.drops >= 3 && plant.hp < plant.maxHp ? 3 : 1), 0);
  const net = pumpRate(side) * 60 - demand;
  const urgent = plants.filter(plant => plant.drops <= 1).length;
  const available = side.water >= 1 || side.farmers.some(farmer => farmer.bucketDrops > 0);
  let label = "Watering is keeping up";
  let detail = "No plants are at one drop. Keep an eye on the net flow as your garden grows.";
  if (!plants.length) {
    label = "No watering demand";
    detail = "There are no plants with watering enabled.";
  } else if (urgent && available && (side.waterStats?.deliveryStreak ?? 0) >= 10) {
    label = "Delivery backlog";
    detail = `${urgent} plants are at one drop while water is available. This has continued for ${side.waterStats!.deliveryStreak}s; travel or other farmer jobs are delaying delivery.`;
  } else if (net < -1e-9) {
    label = "Pump below demand";
    detail = `Current plant use exceeds free production by ${fmtRate(-net)} drops per 60 game seconds.`;
  } else if (urgent && !available) {
    label = "Waiting for tank refill";
    detail = `${urgent} plants are at one drop, with no full drop in the tank or a farmer's bucket.`;
  } else if (urgent) {
    label = "Urgent watering in progress";
    detail = `${urgent} plants are at one drop and water is available. A short wait can be normal while the farmer travels.`;
  }
  return { plants: plants.length, demand, net, urgent, label, detail };
}

export function queuedSeedWaterDemand(side: Side): { count: number; perMinute: number } {
  const tiles = new Set<string>();
  const add = (seed: { r: number; c: number }) => {
    const tile = key(seed.r, seed.c);
    if (!side.plants[tile]) tiles.add(tile);
  };
  for (const order of side.orderQueue) if (order.kind === "seed") add(order);
  for (const seed of side.seedQueue) add(seed);
  for (const farmer of side.farmers) if (farmer.seedJob) add(farmer.seedJob);
  return { count: tiles.size, perMinute: tiles.size * 60 / IMMATURE_DRAIN };
}

/** The next genuinely-unique unit id, from the ONE counter shared by
 *  both sides and both unit kinds (animals and farmers). The counter is
 *  the source, but this also skips any id a living unit already holds —
 *  so even a state whose counter fell behind its units can never hand
 *  out a colliding id. (That desync is exactly how duplicate ids once
 *  shipped: player actions incremented a COPY of the state while the
 *  tick loop's canonical object kept the old counter, so the player's
 *  spawns and the AI's spawns kept reusing the same id — and the render
 *  layer, which keys units by id, overwrote one unit with the other.) */
export function nextUid(gs: GameState): number {
  const used = new Set<number>();
  for (const sideId of ["P", "E"] as SideId[]) {
    for (const a of gs.sides[sideId].animals) used.add(a.id);
    for (const f of gs.sides[sideId].farmers) used.add(f.id);
  }
  let id = typeof gs.uid === "number" && Number.isFinite(gs.uid) ? Math.max(1, Math.floor(gs.uid)) : 1;
  while (used.has(id)) id++;
  gs.uid = id + 1;
  return id;
}

function makeFarmer(gs: GameState, side: SideId): Farmer {
  const s = gs.sides[side];
  const door = barnDoor(side);
  return {
    id: nextUid(gs),
    side,
    r: door.r,
    c: 3 + (s.farmers.length % 2),
    moveCd: 0,
    state: "idle",
    bucketDrops: 0,
    seedJob: null,
    route: [],
    routeIdx: 0,
    tasks: [],
    bellHome: false,
    policyUsed: s.rules.watering,
    defCd: 0,
    repairT: 0,
    moveAcc: 0,
    fxTiles: [],
    fxT: 0,
  };
}

function makeSide(): Side {
  return {
    coins: 45,
    coinFrac: 0,
    coinSpending: freshCoinSpending(0),
    coinflowerStats: freshCoinflowerStats(0),
    waterStats: freshWaterStats(0),
    water: 3,
    tankCap: tankCapacity(0),
    autoBuyWater: false,
    barnHP: BARN_BASE_HP,
    barnMax: BARN_BASE_HP,
    rules: { ...DEFAULT_RULES },
    upg: { pitchfork: 0, speed: 0, pump: 0, tank: 0, bucket: 0 },
    plants: {},
    animals: [],
    farmers: [],
    seedQueue: [],
    orderQueue: [],
    fireLosses: [],
  };
}

/** A fresh match. `oppLoadoutId` is the loadout the opponent fields
 *  (the new-match picker's choice); anything that isn't a library
 *  loadout id falls back to the Baseline AI — which is also the
 *  default, so every existing caller (the sims included) fields
 *  exactly the opponent it always did. The ground is the canonical
 *  banded layout — the same in every match. */
export function freshGame(oppLoadoutId: string = OPPONENT_LOADOUT_ID, gameNumber: number = 0): GameState {
  const loadout = LOADOUTS_BY_ID[oppLoadoutId];
  const oppLoadout = loadout ? oppLoadoutId : OPPONENT_LOADOUT_ID;
  const gs: GameState = {
    v: 7,
    rows: ROWS,
    terrainSeed: 0,
    terrain: canonicalTerrain(),
    baseTerrain: canonicalTerrain(),
    worldId: "",
    plantBalanceVersion: 1,
    gateHp: freshGate(),
    gateMaxHp: GATE_MAX_HP,
    gameNumber,
    tick: 0,
    paused: false,
    speed: 1,
    gameOver: false,
    endResult: null,
    uid: 1,
    aiTimer: 0,
    aiMirror: [],
    oppLoadout,
    aiDrive: freshAiDrive(),
    log: [],
    sides: { P: makeSide(), E: makeSide() },
  };
  // ONE farmer per side — he is the whole logistics and home guard.
  gs.sides.P.farmers.push(makeFarmer(gs, "P"));
  gs.sides.E.farmers.push(makeFarmer(gs, "E"));
  logEvent(
    gs, "P", "start",
    "🌱 Match started" +
      (gameNumber > 0 ? " — Game " + gameNumber : "") +
      " — fell the enemy barn before yours falls" +
      (oppLoadout !== OPPONENT_LOADOUT_ID && loadout
        ? " · Opponent loadout: " + loadout.icon + " " + loadout.name
        : ""),
  );
  return gs;
}

export function serializeGame(gs: GameState): string {
  return JSON.stringify(gs);
}

export function parseGame(json: string): GameState | null {
  try {
    const data = JSON.parse(json) as GameState;
    // State version 7 is the white picket gate + numbered games:
    // the midline row's middle four tiles start occupied by the
    // gate (GameState.gateHp) and every match carries the number
    // it was claimed under (GameState.gameNumber). A v6 save was
    // written for a board with no gate on it — its midline
    // plantings (the player's own Snapper stood on D6, a gate
    // tile, in the match this shipped against) cannot coexist
    // with the fence — per the player's standing call on breaking
    // changes it is NOT migrated: returning null here makes the
    // client start a fresh match and save that instead, wiping
    // the old one. (v6 was the 11-row board; v5 the movement
    // overhaul; v4 the soil layout; v3 the rescaled water
    // economy; v2 the one-farmer model; v1 the two-farmer game.)
    if (!data || data.v !== 7 || !data.sides || !data.sides.P || !data.sides.E) return null;
    // The match's world (Challenge Hub): an unknown or missing id
    // parses as a standard match — additive field, no wipe.
    data.worldId =
      typeof data.worldId === "string" && WORLDS_BY_ID[data.worldId] ? data.worldId : "";
    data.mapId = typeof data.mapId === "string" && Object.hasOwn(MATCH_MAPS_BY_ID, data.mapId) ? data.mapId : undefined;
    data.freePlayTerrainId = typeof data.freePlayTerrainId === "string" && WORLDS_BY_ID[data.freePlayTerrainId] ? data.freePlayTerrainId : undefined;
    // The terrain the match STARTED on (the scar baseline): a
    // valid stored string is kept; anything else falls back to the
    // canonical bands (a pre-hub save's baseline is the bands).
    if (
      typeof data.baseTerrain !== "string" ||
      data.baseTerrain.length !== ROWS * COLS ||
      /[^anf]/.test(data.baseTerrain)
    ) {
      data.baseTerrain = canonicalTerrain();
    }
    // The gate, defensively: one finite number per section of the
    // match's own gate layout, clamped to [0, layout HP]; anything
    // malformed restarts the fence at full strength rather than
    // failing the match.
    const pLayout = gateLayout(data as GameState);
    data.gateHp =
      Array.isArray(data.gateHp) && pLayout !== null && data.gateHp.length === gateTiles(pLayout).length
        ? data.gateHp.map((hp) =>
            typeof hp === "number" && Number.isFinite(hp) ? Math.max(0, Math.min(pLayout.hp, Math.floor(hp))) : pLayout.hp,
          )
        : freshGate(pLayout);
    // Upgrade intact legacy sections; preserve damage and destroyed sections.
    const oldGateMax = typeof data.gateMaxHp === "number" ? data.gateMaxHp
      : data.gateHp.every(hp => hp <= 36) && data.gateHp.some(hp => hp === 36) ? 36 : 100;
    if (pLayout && oldGateMax < pLayout.hp) {
      data.gateHp = data.gateHp.map(hp => hp === oldGateMax ? pLayout.hp : hp);
    }
    data.gateMaxHp = pLayout?.hp ?? 0;
    if (typeof data.gameNumber !== "number" || !Number.isFinite(data.gameNumber) || data.gameNumber < 0) {
      data.gameNumber = 0;
    }
    // TERRAIN: a fresh match starts on the canonical banded layout
    // (canonicalTerrain), but the stored string is then the match's
    // living ground — DEATH SCARRING degrades tiles as animals die
    // on them, and those scars must survive a reload. So a valid
    // stored string is preserved as-is; only a missing or malformed
    // one falls back to the canonical bands. Soil is read at effect
    // time (output, damage, growth).
    if (
      typeof data.terrain !== "string" ||
      data.terrain.length !== ROWS * COLS ||
      /[^anf]/.test(data.terrain)
    ) {
      data.terrain = canonicalTerrain();
    }
    if (typeof data.terrainSeed !== "number" || !Number.isFinite(data.terrainSeed)) {
      data.terrainSeed = 0;
    }
    if (typeof data.tick !== "number" || typeof data.uid !== "number") return null;
    // BOARD SIZE: the board is 11 rows (it was 12, 14, and 20
    // before that). A save written for a different height is NOT remapped:
    // per the player's standing call on breaking changes, returning
    // null here makes the client start a fresh match on the new
    // board and save that instead, wiping the old one. (An earlier
    // 20→14 shrink did remap proportionally; that migration is
    // retired — a 14-row save now wipes like any other mismatch.)
    {
      const savedRows = typeof data.rows === "number" ? Math.floor(data.rows) : 0;
      if (savedRows !== ROWS) return null;
      data.rows = ROWS;
    }
    // Saves from before lifetime coin tracking: default the counter.
    // Saves from before drawn animal routes / barn defense: default the
    // new fields so old animals behave exactly as they used to (no route,
    // barn-bound, attacks en route) and old farmers can defend.
    for (const sideId of ["P", "E"] as SideId[]) {
      data.sides[sideId].coinSpending ??= freshCoinSpending(data.tick);
      const history = data.sides[sideId].coinflowerStats;
      const count = (value: number) => Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
      data.sides[sideId].coinflowerStats = history && Number.isInteger(history.since)
        && history.since >= 0 && history.since <= data.tick && Array.isArray(history.waterTicks) && history.waterTicks.length === 3
        ? { since: history.since, earned: count(history.earned), waterTicks: history.waterTicks.map(count) as [number, number, number] }
        : freshCoinflowerStats(data.tick);
      const waterHistory = data.sides[sideId].waterStats;
      const safeWater = freshWaterStats(data.tick);
      if (waterHistory && Number.isInteger(waterHistory.since) && waterHistory.since >= 0 && waterHistory.since <= data.tick) {
        safeWater.since = waterHistory.since;
        for (const field of ["bought", "delivered", "thirstDeaths", "waitingTicks", "deliveryStreak"] as const) safeWater[field] = count(waterHistory[field]);
        safeWater.wasted = Number.isFinite(waterHistory.wasted) ? Math.max(0, waterHistory.wasted) : 0;
        if (Array.isArray(waterHistory.waterTicks) && waterHistory.waterTicks.length === 3) safeWater.waterTicks = waterHistory.waterTicks.map(count) as [number, number, number];
      }
      data.sides[sideId].waterStats = safeWater;
      const plants = data.sides[sideId].plants;
      for (const k of Object.keys(plants)) {
        const p = plants[k];
        if (p && typeof p.coinsGen !== "number") p.coinsGen = 0;
        // healT is deliberately NOT defaulted here: a plant without
        // a counter gets one phase-aligned to its age on its first
        // healing tick (see plantTick).
        // Saves from before the shared growing profile: a plant still
        // growing that carries species HP is converted into the
        // profile, damage taken preserved — the same rule maturity
        // applies in reverse.
        if (p && typeof p.age === "number" && p.age < MATURE_AGE && p.maxHp !== IMMATURE_HP) {
          const dmgTaken = Math.max(0, (p.maxHp || IMMATURE_HP) - p.hp);
          p.maxHp = IMMATURE_HP;
          p.hp = Math.max(1, IMMATURE_HP - dmgTaken);
        }
        if (data.plantBalanceVersion !== 1 && p && p.age >= MATURE_AGE && p.hp > 0) {
          const oldHp: Record<PlantId, Record<TerrainKind, number>> = {
            snapper: { fertile: 52, normal: 40, arid: 28 }, pod: { fertile: 33, normal: 25, arid: 18 },
            bramble: { fertile: 78, normal: 60, arid: 42 }, coin: { fertile: 39, normal: 30, arid: 21 },
          };
          const oldSoil = (Object.keys(oldHp[p.species]) as TerrainKind[]).find(soil => oldHp[p.species][soil] === p.maxHp)
            ?? (p.species === "pod" ? ({39:"fertile",30:"normal",21:"arid"} as Record<number,TerrainKind>)[p.maxHp] : undefined)
            ?? terrainAt(data, p.r, p.c);
          const damage = Math.max(0, p.maxHp - p.hp);
          p.maxHp = plantMatureHp(p.species, oldSoil);
          p.hp = Math.max(1, p.maxHp - damage);
          if (p.species === "coin") p.coinT = Math.max(0, Math.min(14 - 1e-9, p.coinT || 0)) * COIN_TICKS / 14;
        }
      }
      for (const a of data.sides[sideId].animals) {
        if (!Array.isArray(a.path)) a.path = [];
        if (!Array.isArray(a.pathFull)) a.pathFull = [];
        // Loose direction (new): kept only when it is a single-axis
        // unit step; anything else is dropped and the animal homes.
        if (
          !a.looseDir || typeof a.looseDir !== "object" ||
          ![-1, 0, 1].includes(a.looseDir.dr) || ![-1, 0, 1].includes(a.looseDir.dc) ||
          Math.abs(a.looseDir.dr) + Math.abs(a.looseDir.dc) !== 1
        ) {
          a.looseDir = undefined;
        }
        // Facing (the Pig's slam reads it): kept only when it is a
        // single-axis unit vector; anything else defaults to the
        // enemy-barn direction for the animal's side.
        if (
          !a.face || typeof a.face !== "object" ||
          ![-1, 0, 1].includes(a.face.dr) || ![-1, 0, 1].includes(a.face.dc) ||
          Math.abs(a.face.dr) + Math.abs(a.face.dc) !== 1
        ) {
          a.face = sideId === "P" ? { dr: -1, dc: 0 } : { dr: 1, dc: 0 };
        }
        if (a.attackMode !== "enroute" && a.attackMode !== "onarrival") a.attackMode = "enroute";
        if (typeof a.barnTold !== "boolean") a.barnTold = false;
        if (typeof a.thornT !== "number") a.thornT = 0;
        // Slam audit footprint: kept only as a list of tile keys.
        if (!Array.isArray(a.slamTiles)) a.slamTiles = undefined;
        else a.slamTiles = a.slamTiles.filter((t) => typeof t === "string");
        // Retaliation state (new): anything that isn't a tile key is dropped.
        if (typeof a.retaliateKey !== "string") a.retaliateKey = undefined;
        if (typeof a.fightingKey !== "string") a.fightingKey = undefined;
        if (typeof a.lastAttackerKey !== "string") a.lastAttackerKey = undefined;
        if (typeof a.lastAttackerTick !== "number") a.lastAttackerTick = undefined;
      }
      for (const f of data.sides[sideId].farmers) {
        if (typeof f.defCd !== "number") f.defCd = 0;
        if (typeof f.repairT !== "number") f.repairT = 0;
        if (f.priorityChange && (typeof f.priorityChange !== "object" || !Number.isFinite(f.priorityChange.tick) || typeof f.priorityChange.reason !== "string")) f.priorityChange = undefined;
        if (!Array.isArray(f.tasks)) f.tasks = [];
        f.tasks = f.tasks.filter(
          (t) =>
            t !== null && typeof t === "object" &&
            ((t as FarmerTask).kind === "repair" ||
              (((t as FarmerTask).kind === "plant" || (t as FarmerTask).kind === "fence-repair") && typeof (t as { key?: unknown }).key === "string" && !!parseTileKeyStrict((t as { key: string }).key)) ||
              (t.kind === "upgrade" && UPGRADES.some((def) => def.id === t.upgrade))),
        );
        for (const task of f.tasks) {
          if (task.kind === "upgrade") {
            task.progress = Number.isFinite(task.progress)
              ? Math.max(0, Math.min(0, Math.floor(task.progress))) : 0;
          }
        }
        if (f.state === "upgrade" && f.tasks[0]?.kind !== "upgrade") f.state = "home";
        if (typeof f.bellHome !== "boolean") f.bellHome = false;
        if (!Number.isFinite(f.bellGuardUntil)) delete f.bellGuardUntil;
        else f.bellGuardUntil = Math.min(data.tick + BELL_GUARD_SECONDS, Math.max(0, f.bellGuardUntil!));
        if (typeof f.moveAcc !== "number") f.moveAcc = 0;
        if (!Array.isArray(f.fxTiles)) f.fxTiles = [];
        if (typeof f.fxT !== "number") f.fxT = 0;
        // Gate detour: kept only as a list of tile keys with its
        // target key; anything else is dropped (he recomputes the
        // detour at the fence). Saves from before the detour have
        // neither field — no detour in progress.
        if (Array.isArray(f.detour)) {
          f.detour = f.detour.filter((t) => typeof t === "string");
          if (!f.detour.length || typeof f.detourKey !== "string") {
            f.detour = undefined;
            f.detourKey = undefined;
          }
        } else {
          f.detour = undefined;
          f.detourKey = undefined;
        }
      }
      // Upgrade levels: rebuild the record with the current upgrade set
      // so a missing key can never read as undefined downstream.
      {
        const rawUpg = (data.sides[sideId].upg ?? {}) as unknown as Record<string, unknown>;
        const lvl = (k: string): number =>
          typeof rawUpg[k] === "number" && Number.isFinite(rawUpg[k]) ? Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(rawUpg[k] as number))) : 0;
        data.sides[sideId].upg = {
          pitchfork: lvl("pitchfork"),
          speed: lvl("speed"),
          pump: lvl("pump"),
          tank: lvl("tank"),
          bucket: lvl("bucket"),
        };
      }
      // Tank capacity is DERIVED from the Tank level (3 + 1/level,
      // mirroring the bucket): a save written under the old 5 + 3/level
      // model keeps its level and its match — only the cap is
      // recomputed from the level, and stored water clamps to it.
      const side = data.sides[sideId];
      // Barn maximum is a match setting; preserve configured and legacy saves.
      side.barnMax = Number.isFinite(side.barnMax) && side.barnMax >= 1
        ? Math.min(10_000, Math.floor(side.barnMax)) : BARN_BASE_HP;
      side.barnHP = Math.min(side.barnHP, side.barnMax);
      for (const farmer of side.farmers) farmer.bucketDrops = Math.min(farmer.bucketDrops, bucketCap(side));
      data.sides[sideId].tankCap = tankCapacity(data.sides[sideId].upg.tank);
      if (typeof data.sides[sideId].water === "number" && data.sides[sideId].water > data.sides[sideId].tankCap) {
        data.sides[sideId].water = data.sides[sideId].tankCap;
      }
      for (const plant of Object.values(side.plants)) plant.wateringOff = plant.wateringOff === true;
      side.autoBuyWater = false;
      // Retired player automation cannot reactivate when an old match resumes.
      delete (side as Side & { autoRepair?: boolean }).autoRepair;
      // Saves from before Barn Rules: a side's old watering policy
      // carries over into the rules; everything else takes the defaults.
      const raw = data.sides[sideId] as unknown as Record<string, unknown>;
      const carried: Partial<BarnRules> = {};
      if (typeof raw.policy === "string") carried.watering = raw.policy;
      data.sides[sideId].rules = sanitizeRules({ ...carried, ...(raw.rules as object | undefined) });
      // Saves from before the order queue: start with an empty one.
      // Entries are shape-checked — a malformed entry is dropped, never
      // trusted, so a corrupt queue can't wedge the processor.
      side.orderQueue = sanitizeOrderQueue(raw.orderQueue);
      for (const farmer of side.farmers) {
        for (const task of farmer.tasks) if (task.kind === "upgrade") installUpgrade(data, sideId, task.upgrade);
        farmer.tasks = farmer.tasks.filter(task => task.kind !== "upgrade");
        if (farmer.state === "upgrade") farmer.state = "home";
        farmer.fillRemaining = Math.max(0, Math.min(bucketCap(side), Math.floor(farmer.fillRemaining ?? 0)));
        if (farmer.state === "fill" && !farmer.fillRemaining) farmer.state = "idle";
      }
      trimUpgradeQueue(side);
      // Saves from before the fire-loss memory: start empty. Entries
      // are shape-checked like the queue's — a malformed memory is
      // dropped, never trusted.
      data.sides[sideId].fireLosses = Array.isArray(raw.fireLosses)
        ? raw.fireLosses
            .filter(
              (e): e is { tile: string; shooter: string; tick: number } =>
                !!e && typeof e === "object" &&
                typeof (e as { tile?: unknown }).tile === "string" &&
                typeof (e as { shooter?: unknown }).shooter === "string" &&
                typeof (e as { tick?: unknown }).tick === "number",
            )
            .slice(-12)
        : [];
    }
    // ID REPAIR: saves written while the uid counter could desync from
    // the units it had handed out (see nextUid) can hold several live
    // animals/farmers sharing ONE id — in the wild: three chickens, both
    // sides, all id 5 with the counter at 6. The render layer keys units
    // by id, so duplicates overwrite each other and a unit vanishes or
    // renders at its twin's position. Re-normalize on load: the first
    // unit holding an id keeps it; every later duplicate (or a missing /
    // invalid id) gets a fresh id above every id in use, and the counter
    // is raised past the largest id so future spawns stay unique. The
    // match itself — positions, HP, routes — is untouched. Plants need
    // no repair: they carry no id at all; each lives under its tile key
    // in the side's plant record, unique by construction.
    {
      const units: { id: number }[] = [];
      for (const sideId of ["P", "E"] as SideId[]) {
        units.push(...data.sides[sideId].farmers, ...data.sides[sideId].animals);
      }
      let maxId = 0;
      for (const u of units) {
        if (typeof u.id === "number" && Number.isFinite(u.id) && u.id > maxId) maxId = u.id;
      }
      let fresh = Math.max(Math.floor(data.uid) || 1, maxId + 1);
      const seen = new Set<number>();
      for (const u of units) {
        if (typeof u.id !== "number" || !Number.isFinite(u.id) || seen.has(u.id)) {
          u.id = fresh++;
        }
        seen.add(u.id);
      }
      if (data.uid < fresh) data.uid = fresh;
    }
    separateStackedAnimals(data, data.sides.P.animals);
    separateStackedAnimals(data, data.sides.E.animals);
    // Saves from before the match log: start an empty one.
    if (!Array.isArray(data.log)) data.log = [];
    // Saves from before the opponent picker: the match was fielding
    // the Baseline AI (the only opponent that existed), so default
    // to it — the in-progress match keeps the opponent it has. A
    // stored id that isn't a library loadout falls back the same
    // way. The driver state is rebuilt defensively like everything
    // else: a corrupt field resets that piece, never the match.
    data.oppLoadout =
      typeof data.oppLoadout === "string" && LOADOUTS_BY_ID[data.oppLoadout]
        ? data.oppLoadout
        : OPPONENT_LOADOUT_ID;
    const savedDrive = data.aiDrive;
    {
      const rawDrive = (data.aiDrive ?? {}) as Partial<AiDriveState>;
      const num = (v: unknown, dflt: number): number =>
        typeof v === "number" && Number.isFinite(v) ? v : dflt;
      const posture = (v: unknown): AiDriveState["posture"] =>
        v === "screen" || v === "punish" ? v : "garden";
      const numList = (v: unknown): number[] =>
        Array.isArray(v) ? v.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(-400) : [];
      data.aiDrive = {
        nextAct: Math.max(0, Math.floor(num(rawDrive.nextAct, 0))),
        posture: posture(rawDrive.posture),
        pendingPosture:
          rawDrive.pendingPosture === "garden" || rawDrive.pendingPosture === "screen" || rawDrive.pendingPosture === "punish"
            ? rawDrive.pendingPosture
            : null,
        pendingReads: Math.max(0, Math.floor(num(rawDrive.pendingReads, 0))),
        lastSwitchTick: num(rawDrive.lastSwitchTick, -1000),
        clumpSince: typeof rawDrive.clumpSince === "number" && Number.isFinite(rawDrive.clumpSince) ? rawDrive.clumpSince : null,
        seenFoeIds: numList(rawDrive.seenFoeIds),
        foeLaunches: numList(rawDrive.foeLaunches),
      };
    }
    if (data.aiDrive && typeof data.aiDrive === "object") {
      const raw = savedDrive;
      if (raw?.sweep && [raw.sweep.nextAct, raw.sweep.phase, raw.sweep.count].every((n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) data.aiDrive.sweep = { ...raw.sweep };
      if (raw?.play && [raw.play.nextAct, raw.play.phase].every((n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
        && [raw.play.doneSteps, raw.play.gateSkipped].every(a => Array.isArray(a) && a.every((n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0))) data.aiDrive.play = { ...raw.play };
    }
    // The per-strategy activity feed was removed (too much
    // information — each tactic's live progress line carries its
    // state now); drop any legacy feed a save still carries.
    delete (data as unknown as Record<string, unknown>).strategyFeed;
    // Player-side autoplay is retired: drop any autoControl blob a
    // save still carries — nothing reads it.
    delete (data as unknown as Record<string, unknown>).autoControl;
    // Saves from before the hit-the-barn defense rule: an animal
    // that had already bitten a barn carries barnTold (set on the
    // same first landed bite), so rebuild its attack-trigger flag
    // from that — a mid-chew animal stays a legal farmer target.
    for (const sideId of ["P", "E"] as SideId[]) {
      for (const a of data.sides[sideId].animals) {
        if (a.hitBarn !== true) a.hitBarn = a.barnTold === true;
      }
    }
    if (!validRecording(data.recording)) delete data.recording;
    data.aiDecision = Number.isSafeInteger(data.aiDecision) && data.aiDecision! >= 0 ? data.aiDecision : 0;
    data.aiMirrorSeen = Number.isSafeInteger(data.aiMirrorSeen) && data.aiMirrorSeen! >= 0 ? data.aiMirrorSeen : 0;
    data.plantBalanceVersion = 1;
    return data;
  } catch {
    return null;
  }
}

/* ============================== HELPERS ============================== */

export function plantAt(gs: GameState, r: number, c: number): Plant | null {
  return gs.sides.P.plants[key(r, c)] ?? gs.sides.E.plants[key(r, c)] ?? null;
}

export function sortedPlantsForPolicy(
  gs: GameState,
  side: Side,
  policyId: string,
  fromPos: { r: number; c: number },
  exclude?: Set<string>,
): Plant[] {
  const list = Object.keys(side.plants)
    .map((k) => side.plants[k])
    .filter((p): p is Plant => !!p && !p.wateringOff && p.drops < 3 && !(exclude && exclude.has(key(p.r, p.c))));
  const door = barnDoor(side === gs.sides.P ? "P" : "E");
  const pos = fromPos ?? door;
  const d = (p: Plant) => dist(pos, p);
  const stageRank = (p: Plant) => {
    const s = stageOf(p);
    return s === "seed" ? 0 : s === "sprout" ? 1 : s === "bud" ? 2 : 3;
  };
  const vitalRank = (p: Plant) => (p.species === "coin" ? 0 : p.species === "snapper" ? 1 : p.species === "pod" ? 2 : 3);
  switch (policyId) {
    case "closest": {
      const out: Plant[] = [];
      let cur = pos;
      const pool = list.slice();
      while (pool.length) {
        pool.sort((a, b) => dist(cur, a) - dist(cur, b));
        const n = pool.shift()!;
        out.push(n);
        cur = n;
      }
      return out;
    }
    case "tight":
      return list.sort((a, b) => d(a) / Math.max(1, 3 - a.drops) - d(b) / Math.max(1, 3 - b.drops));
    case "wilt":
      return list.sort((a, b) => a.drops - b.drops || d(a) - d(b));
    case "front":
      return list.sort(
        (a, b) => dist(door, b) - dist(door, a) || a.drops - b.drops,
      );
    case "young":
      return list.sort((a, b) => stageRank(a) - stageRank(b) || a.drops - b.drops || d(a) - d(b));
    case "vital":
      return list.sort((a, b) => vitalRank(a) - vitalRank(b) || a.drops - b.drops || d(a) - d(b));
    case "topup":
      return list.sort((a, b) => {
        const ra = a.drops === 2 ? 0 : a.drops === 1 ? 1 : 2;
        const rb = b.drops === 2 ? 0 : b.drops === 1 ? 1 : 2;
        return ra - rb || d(a) - d(b);
      });
    default:
      return list;
  }
}

function buildRoute(gs: GameState, side: Side, policyId: string, capDrops: number, exclude?: Set<string>): string[] {
  const sideId: SideId = side === gs.sides.P ? "P" : "E";
  const sorted = sortedPlantsForPolicy(gs, side, policyId, barnDoor(sideId), exclude);
  const route: string[] = [];
  let used = 0;
  for (const p of sorted) {
    if (used >= capDrops) break;
    route.push(key(p.r, p.c));
    used += 3 - p.drops;
  }
  return route;
}

function stepToward(ent: { r: number; c: number }, target: { r: number; c: number }): void {
  if (ent.r !== target.r) ent.r += Math.sign(target.r - ent.r);
  else if (ent.c !== target.c) ent.c += Math.sign(target.c - ent.c);
}

/** Farmers move one tile every 2 ticks at base speed — half the old
 *  pace, so the previous 1x movement speed is now what 2x feels like.
 *  The Speed upgrade adds +0.1 tiles/second per level;
 *  farmerStep banks fractional tiles and steps when a whole one lands,
 *  so upgraded speed is smooth rather than a new integer cadence. */
export const FARMER_TICKS_PER_TILE = 1 / FARMER_BASE_TILES_PER_SECOND;

/** One farmer tile-step toward `target`: the ordinary greedy
 *  step (row first), EXCEPT onto a standing gate tile — farmers
 *  never attack the white picket gate and never stand on it, so
 *  when the greedy step would land on the fence, the step detours
 *  around it (BFS over the board with the gate sections and the
 *  enemy barn as blocked ground; the flank columns are always
 *  open, so a detour always exists). The detour is COMMITTED:
 *  the BFS route's remaining tiles are stored on the farmer
 *  (f.detour, keyed to this target) and followed tile by tile —
 *  a one-step detour with no memory walked him back into the
 *  fence on the next tick's greedy step and paced him between
 *  two tiles forever (see the detour field's note). The stored
 *  detour is followed only while it still leads from where he
 *  stands (its next tile within one step); a new target or a
 *  broken chain drops it and the step is computed fresh. */
function farmerStepOnce(gs: GameState, f: Farmer, target: { r: number; c: number }): void {
  const tKey = key(target.r, target.c);
  if (f.detourKey !== tKey) {
    f.detour = undefined;
    f.detourKey = undefined;
  }
  if (f.detour && f.detour.length) {
    const next = parseTileKey(f.detour[0]!);
    if (dist(f, next) <= 1) {
      stepToward(f, next);
      if (atPos(f, next)) f.detour.shift();
      if (!f.detour.length) {
        f.detour = undefined;
        f.detourKey = undefined;
      }
      return;
    }
    f.detour = undefined; // the chain no longer leads from here — recompute below
    f.detourKey = undefined;
  }
  const from = { r: f.r, c: f.c };
  stepToward(f, target);
  if (!gateStandingAt(gs, f.r, f.c)) return;
  f.r = from.r;
  f.c = from.c;
  const blocked = new Set<string>();
  for (const k of gateBlockedTiles(gs)) blocked.add(k);
  for (const t of barnTiles(other(f.side))) blocked.add(key(t.r, t.c));
  const route = bfsRoute([key(from.r, from.c)], key(target.r, target.c), blocked);
  if (!route) return; // no way around (shouldn't happen) — he waits
  const steps = route.filter((k) => k !== key(from.r, from.c));
  const first = steps[0];
  if (!first) return;
  const t = parseTileKey(first);
  f.r = t.r;
  f.c = t.c;
  // Commit to the rest of the way around (the target tile itself
  // is never a detour tile — service happens from beside it).
  const rest = steps.slice(1).filter((k) => k !== tKey);
  if (rest.length) {
    f.detour = rest;
    f.detourKey = tKey;
  }
}

function farmerStep(gs: GameState, f: Farmer, target: { r: number; c: number }): void {
  if (atPos(f, target)) {
    f.moveAcc = 0;
    return;
  }
  f.moveAcc += farmerTilesPerTick(gs.sides[f.side]);
  while (f.moveAcc >= 1 && !atPos(f, target)) {
    f.moveAcc -= 1;
    farmerStepOnce(gs, f, target);
  }
  if (atPos(f, target)) f.moveAcc = Math.min(f.moveAcc, 0.99);
}
function atPos(ent: { r: number; c: number }, target: { r: number; c: number }): boolean {
  return ent.r === target.r && ent.c === target.c;
}

/* ============================== ACTIONS ============================== */

type Notify = (msg: string) => void;
const silent: Notify = () => {};

/** The MIRROR OPPONENT tactic's ear (see library.ts): the player's
 *  VISIBLE actions are candidate copies — animal launches, upgrade
 *  purchases, policy changes, and plantings AT PLANTING TIME (a
 *  planting is noted when the seed lands, never when it was
 *  ordered: queued intentions are hidden information, symmetric
 *  both ways — see orderSeed). With the tactic's copy-chance dial the
 *  action is noted into the opponent's mirror queue, to be replayed —
 *  board-flipped — after the tactic's delay dial. The numbers come
 *  from the tactic definition, not from constants here. The ear only
 *  exists when the loadout the opponent fields actually fields the
 *  Mirror Opponent tactic — against any other loadout nothing is
 *  noted (and no copy-chance roll is spent). */
function recordPlayer(gs: GameState, action: PlayerAction): void {
  if (gs.versus) return;
  const loadout = LOADOUTS_BY_ID[gs.oppLoadout] ?? LOADOUTS_BY_ID[OPPONENT_LOADOUT_ID];
  if (!loadout?.tactics.some((r) => r.tactic === "mirror-opponent")) return;
  const p = TACTICS_BY_ID["mirror-opponent"]!.params;
  gs.aiMirrorSeen = (gs.aiMirrorSeen ?? 0) + 1;
  const every = Math.max(1, Math.round(1 / (p.chance ?? 0.5)));
  if (gs.aiMirrorSeen % every === 0) {
    gs.aiMirror.push({
      at: gs.tick + (p.delayBase ?? 4),
      action,
    });
  }
}

/* CONTESTED GROUND — the doctrine floor and the Defense tactic of
 * the same name (library: doctrine "contested-ground", tactic
 * "contested-ground"). Born from the player's live game of
 * 2026-12-05: the AI replanted a seed on the exact spot his Chicken
 * had just cleared, with the Chicken still standing there — the
 * seed was fed straight to the attacker. The floor: NEVER plant
 * what will be eaten before it matures and has no defensive value.
 * It binds EVERY AI planting path — the loadout drivers and the
 * Baseline's tactic-less mirror copies and improvisation alike —
 * because they all plant through orderSeed, and the check lives
 * here. (The player's own orders are never refused: his queue is
 * his hands.)
 *
 * The worked-out tactic, as evaluated here: an enemy animal is
 * ACTIVELY WRECKING a side's ground when it is fighting one of the
 * side's plants (fightingKey) or stands in bite reach of one. The
 * contested ground is that fight's cluster — the engaged plants
 * and every plant of the side linked to them within Chebyshev 2 —
 * plus every tile within Chebyshev 1 of the cluster or of the
 * attacker (which covers the tile the attacker just freed). A
 * planting on contested ground is refused when the attacker would
 * reach and eat it before it matures — with ONE exception, the
 * Bramble answer: a Bramble that matures BEFORE the attacker can
 * reach its tile (the attacker still has the cluster's nearer
 * plants to eat through first) AND whose thorns change the fight
 * (over the bites needed to kill it, its thorn output reaches at
 * least a quarter of the attacker's current HP — the tactic's
 * thornShare dial). A Bramble eaten as a 30-HP seed is not an
 * answer; its thorns never exist. Delay alone is never value: the
 * yardstick (the tactic's letThroughRepair dial, ~🪙 4) — letting
 * the attacker through to the barn costs roughly 🪙 4 of repair by
 * the time the farmer kills it, while a fed seed costs 🪙 10 AND
 * postpones that kill — so no "buying time" branch exists here. */
export function plantingRefusedByContestedGround(
  gs: GameState,
  sideId: SideId,
  species: PlantId,
  r: number,
  c: number,
): boolean {
  const me = gs.sides[sideId];
  const foe = gs.sides[other(sideId)];
  const myPlants = Object.values(me.plants);
  if (myPlants.length === 0 || foe.animals.length === 0) return false;
  const cheb = (a: { r: number; c: number }, b: { r: number; c: number }) =>
    Math.max(Math.abs(a.r - b.r), Math.abs(a.c - b.c));
  // The engaged attackers, and the plants they are working on.
  const engaged: Animal[] = [];
  const engagedKeys = new Set<string>();
  for (const a of foe.animals) {
    let on = false;
    if (a.fightingKey && me.plants[a.fightingKey]) {
      on = true;
      engagedKeys.add(a.fightingKey);
    }
    for (const p of myPlants) {
      if (inBiteReach(a, p)) {
        on = true;
        engagedKeys.add(key(p.r, p.c));
      }
    }
    if (on) engaged.push(a);
  }
  if (engaged.length === 0) return false;
  // The cluster: engaged plants plus everything linked within
  // Chebyshev 2 (a row being eaten link by link).
  const cluster = new Set<string>(engagedKeys);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of myPlants) {
      const k = key(p.r, p.c);
      if (cluster.has(k)) continue;
      for (const ck of cluster) {
        const cp = me.plants[ck]!;
        if (cheb(p, cp) <= 2) {
          cluster.add(k);
          grew = true;
          break;
        }
      }
    }
  }
  const clusterPlants = [...cluster].map((k) => me.plants[k]!);
  // Is the proposed tile contested at all?
  let contested = cluster.has(key(r, c));
  if (!contested) {
    for (const p of clusterPlants) if (cheb({ r, c }, p) <= 1) { contested = true; break; }
  }
  if (!contested) {
    for (const a of engaged) if (cheb({ r, c }, a) <= 1) { contested = true; break; }
  }
  if (!contested) return false;
  const ticksToMature = Math.ceil(MATURE_AGE / terrainGrowthAt(gs, r, c));
  // When would the fastest engaged attacker START eating this tile?
  // It eats through the cluster plants nearer to it than the tile
  // first (each costs ceil(hp / its plant damage) attack beats),
  // then travels to bite reach.
  let contact = Infinity;
  let contactAnimal: Animal | null = null;
  for (const a of engaged) {
    const aDef = ANIMALS[a.species];
    const dTile = cheb(a, { r, c });
    let t = Math.max(0, dTile - 1) * aDef.moveEvery;
    for (const p of clusterPlants) {
      // Eaten before this tile: everything strictly nearer to the
      // attacker than the tile — AND whatever the attacker is
      // engaged with right now (its fightingKey / bite-reach
      // plant), wherever the tile sits: an animal finishes the
      // plant in its jaws before it turns for a new one, even one
      // planted behind it. (Without the engagement term, a seed
      // planted behind a busy attacker read as "contact now" and
      // the Bramble answer behind a deep cluster was refused.)
      const engagedNow =
        a.fightingKey === key(p.r, p.c) || inBiteReach(a, p);
      if (engagedNow || cheb(a, p) < dTile) t += Math.ceil(p.hp / aDef.plantDmg) * ATTACK_PERIOD;
    }
    if (t < contact) {
      contact = t;
      contactAnimal = a;
    }
  }
  if (!contactAnimal) return false;
  if (species === "bramble") {
    // The Bramble answer: matures before contact, and its thorns
    // change the fight (the tactic's thornShare dial — a quarter of
    // the attacker's current HP over the bites it takes to kill).
    if (contact < ticksToMature) return true;
    const aDef = ANIMALS[contactAnimal.species];
    const brambleHp = plantMatureHp("bramble", terrainAt(gs, r, c));
    const bites = Math.ceil(brambleHp / aDef.plantDmg);
    const thornTotal = bites * PLANTS.bramble.thorns;
    return thornTotal < 0.25 * contactAnimal.hp;
  }
  // Everything else: refused when it would be eaten before it
  // matures. If the attacker cannot reach it until after maturity,
  // it is a real plant by then — the floor does not refuse it.
  return contact < ticksToMature;
}

/* CONTESTED GROUND, SECOND CLAUSE — THE FIRING SOLUTION (the
 * player's Game 9 review finding, confirmed live in Game 13:
 * Long Garden planted E5/C5/B5 more than ten times across ticks
 * 114–266 and his Pods shot EVERY seed down within a few ticks —
 * the contested-ground floor above only ever watched ANIMALS, so
 * a static plant line farming a planting row was invisible to
 * it). The rule, binding every AI planting through orderSeed like
 * the first clause: never plant on a tile inside a mature enemy
 * shooter's footprint when the seed cannot survive to maturity
 * under that fire — and a tile where this side just lost a plant
 * to plant fire is refused until the firing plant is gone.
 *
 * The survival computation is clean because the growing profile
 * is shared: a seed is IMMATURE_HP (30) for the whole climb, the
 * climb is MATURE_AGE ticks on every soil (growth is uniform —
 * fertile no longer matures faster), and a covering shooter deals
 * its soil-scaled damage every ATTACK_PERIOD ticks. An immature
 * covering shooter is priced by the same race: planted now, the
 * seed faces its fire for the shooter's current age in ticks
 * (both climb at one tick per tick, so the exposure window is
 * exactly the shooter's age). Where the computation is not the
 * whole story — a screen plant nearer the shooter drawing its
 * fire, a shooter about to die, a Bramble whose trade is not
 * priced by seed survival — the FORECAST GATE below arbitrates;
 * the static rule only refuses outright when the seed dies twice
 * over with nothing screening it and nothing to trade. */

/** Ticks a forecast steps the engine — the Forecast Gate's window. */
export const FORECAST_TICKS = 20;
/** A forecast delta at or below this is CLEARLY net-negative —
 *  the action is rejected. The proven failure (a seed planted and
 *  dead inside the window, its price gone, nothing dealt back)
 *  reads exactly −10; a trade that merely swaps equal value (a
 *  screen plant for the plant it saves) reads ~0 and is kept. */
export const FORECAST_REJECT_AT = -2;

/** The Forecast Gate's ledger, from `sideId`'s perspective: liquid
 *  coins plus standing assets at replacement cost (plants at their
 *  seed price; animals at their price weighted by remaining HP),
 *  plus barn HP priced at the repair rate (🪙 1 per 10 HP), minus
 *  the same for the enemy — damage dealt to the enemy reads as
 *  their lost wealth and lost barn. Exported so the lab's
 *  forecast-vs-actual audit scores realized outcomes with exactly
 *  the gate's own arithmetic. */
export function forecastScore(gs: GameState, sideId: SideId): number {
  const wealth = (s: Side): number => {
    let w = s.coins + s.coinFrac;
    for (const p of Object.values(s.plants)) w += PLANTS[p.species].cost;
    for (const a of s.animals) w += (ANIMALS[a.species].cost * Math.max(0, a.hp)) / a.maxHp;
    return w;
  };
  const me = gs.sides[sideId];
  const foe = gs.sides[other(sideId)];
  return wealth(me) + 0.1 * Math.max(0, me.barnHP) - wealth(foe) - 0.1 * Math.max(0, foe.barnHP);
}

/** One AI action the Forecast Gate can price: a planting (applied
 *  in the clone as the farmer's finished work — the seed in the
 *  ground at age 0, its price paid) or an animal launch (applied
 *  through spawnAnimal with the launch's own route and targets).
 *  The gate ENFORCES plantings today (orderSeed); launches are
 *  priced by the same machinery for the lab audit, and the gate
 *  extends to them by wiring driveSeedAttack through it. */
export type ForecastAction =
  | { kind: "plant"; species: PlantId; r: number; c: number }
  | {
      kind: "launch";
      species: AnimalId;
      path: string[];
      hunterTargets?: string[];
    };

let forecastDepth = 0;

/** A forecast clone: a deep copy of the match with every AI
 *  decision-maker gagged — the opponent drivers do not run
 *  (runOpponentLoadout reads the __forecast flag and returns),
 *  the mirror's noted copies are cleared. Both clones follow the same
 *  deterministic rules so their difference prices the action. The world itself — farmers,
 *  plants, animals, water, thirst — ticks for real. */
function cloneForForecast(gs: GameState): GameState {
  const clone = JSON.parse(JSON.stringify({ ...gs, recording: undefined })) as GameState;
  (clone as unknown as { __forecast?: boolean }).__forecast = true;
  clone.aiMirror = [];
  return clone;
}

function applyForecastAction(clone: GameState, sideId: SideId, action: ForecastAction): void {
  const side = clone.sides[sideId];
  if (action.kind === "plant") {
    const def = PLANTS[action.species];
    side.coins -= def.cost;
    // The farmer's finished work, exactly as farmerTick lays it:
    // the shared growing profile, three drops, age zero.
    side.plants[key(action.r, action.c)] = {
      side: sideId, species: action.species, r: action.r, c: action.c,
      hp: IMMATURE_HP, maxHp: IMMATURE_HP,
      drops: 3, age: 0, drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0,
      lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
    };
  } else {
    spawnAnimal(clone, sideId, action.species, false, silent, {
      path: action.path,
      attackMode: "enroute",
      hunterTargets: action.hunterTargets,
    });
  }
}

/** THE FORECAST GATE (doctrine — library: "forecast-gate"). Clone
 *  the match twice; apply the action in one clone and nothing in
 *  the other; step both FORECAST_TICKS ticks deterministically;
 *  score both with forecastScore. The delta is what the action
 *  itself is worth over doing nothing — coins spent, own assets
 *  lost or gained, damage dealt to the enemy, all in one number.
 *  A planting the gate is asked about inside a forecast (a mirror
 *  copy in a clone) is never re-gated: forecastDepth guards the
 *  recursion, and the clones' drivers are gagged anyway. */
export function forecastAction(gs: GameState, sideId: SideId, action: ForecastAction): { delta: number } {
  if (forecastDepth > 0) return { delta: 0 };
  forecastDepth++;
  try {
    const run = (withAction: boolean): number => {
      const clone = cloneForForecast(gs);
      if (withAction) applyForecastAction(clone, sideId, action);
      for (let i = 0; i < FORECAST_TICKS; i++) gameTick(clone, silent);
      return forecastScore(clone, sideId);
    };
    const acted = run(true);
    const idle = run(false);
    return { delta: acted - idle };
  } finally {
    forecastDepth--;
  }
}

/** The gate's planting evaluation, exported for the lab audit and
 *  the standing checks: the forecast delta of planting `species`
 *  at (r, c) for `sideId` right now. */
export function forecastPlanting(
  gs: GameState,
  sideId: SideId,
  species: PlantId,
  r: number,
  c: number,
): { delta: number } {
  return forecastAction(gs, sideId, { kind: "plant", species, r, c });
}

/** The firing-solution gate consulted by orderSeed for every AI
 *  planting (see the section header): loss memory first (a fact,
 *  not a forecast), then the static survival computation as the
 *  fast path, then the Forecast Gate as arbiter wherever the
 *  computation is not the whole story. Returns true = refused. */
export function plantingRefusedByFire(
  gs: GameState,
  sideId: SideId,
  species: PlantId,
  r: number,
  c: number,
): boolean {
  const me = gs.sides[sideId];
  const foe = gs.sides[other(sideId)];
  const tile = key(r, c);
  // LOSS MEMORY: a tile where this side just lost a plant to plant
  // fire is refused until the firing plant is gone.
  for (const loss of me.fireLosses) {
    if (loss.tile === tile && foe.plants[loss.shooter]) return true;
  }
  // Covering shooters: any enemy plant with a real attack whose
  // footprint holds the tile, mature or still growing.
  const covering: Plant[] = [];
  for (const q of Object.values(foe.plants)) {
    const qDef = PLANTS[q.species];
    if (qDef.dmg <= 0) continue;
    if (plantRangeContains(qDef, r - q.r, c - q.c)) covering.push(q);
  }
  if (covering.length === 0) return false;
  // THE STATIC COMPUTATION: damage the seed would take before it
  // matures, under full focused fire. A mature shooter fires for
  // the whole climb; a growing one only after it matures — the
  // seed's exposure to it is the shooter's current age in ticks.
  const ticksToMature = Math.ceil(MATURE_AGE / terrainGrowthAt(gs, r, c));
  let fullFireDamage = 0;
  for (const q of covering) {
    const perShot = plantAttackDamage(q, terrainAt(gs, q.r, q.c));
    const exposure = stageOf(q) === "mature" ? ticksToMature : Math.min(ticksToMature, q.age);
    fullFireDamage += perShot * (exposure / ATTACK_PERIOD);
  }
  if (fullFireDamage < IMMATURE_HP) return false; // survives even under full fire — no gate needed
  // THE FAST PATH: the seed dies twice over, it is not a Bramble
  // (whose trade seed-survival math cannot price), and no plant of
  // mine stands nearer a covering shooter to draw its fire (no
  // screen) — refused without spending a forecast.
  const screened = Object.values(me.plants).some((p) =>
    covering.some((q) => stageOf(q) === "mature" && dist(q, p) < dist(q, { r, c })),
  );
  if (fullFireDamage >= 2 * IMMATURE_HP && species !== "bramble" && !screened) return true;
  // THE BOUNDARY: the Forecast Gate arbitrates — it sees the
  // screen draw fire, the shooter die mid-window, the trade a
  // Bramble makes at the line's edge, none of which the static
  // computation prices.
  return forecastPlanting(gs, sideId, species, r, c).delta <= FORECAST_REJECT_AT;
}

/* CONTESTED TILES (the player's mechanic, 2026-12-05): both sides
 * may queue a seed order for the SAME tile — it is a race, and
 * whoever's farmer gets the seed in the ground first owns the tile.
 * Queueing into a tile the other side has merely QUEUED (not yet
 * planted) is explicitly legal; the existing checks only ever
 * refuse a side's OWN duplicate or an already-planted tile. The
 * moment a tile is planted, every other seed order targeting it is
 * EJECTED, on both sides, in all three places an order can live:
 *  - the FIFO order queue: the entry simply vanishes — it was never
 *    charged (orders charge at execution), so the loser spends
 *    nothing and the farmer never departs for it;
 *  - the paid seed queue: the entry is removed and its 🪙 10 is
 *    refunded;
 *  - a farmer already CARRYING a seed for the tile: his job cancels
 *    on the spot, the 🪙 10 is refunded, and he is freed for his
 *    next job (he turns for home like a farmer whose job finished).
 * Symmetric for player and AI: an AI whose target tile was just
 * taken finds its order gone and replans at its next decision tick
 * instead of planting into an occupied tile. */
export function ejectContestedTile(gs: GameState, r: number, c: number, planter?: Farmer): void {
  for (const sideId of ["P", "E"] as SideId[]) {
    const s = gs.sides[sideId];
    const before = s.orderQueue.length;
    s.orderQueue = s.orderQueue.filter((o) => !(o.kind === "seed" && o.r === r && o.c === c));
    if (s.orderQueue.length !== before) {
      logEvent(
        gs, sideId, "queue",
        "🚫 Contested tile " + coordLabel(r, c) + " was planted first by the other side — queued seed order ejected (nothing spent)",
      );
    }
    for (let i = s.seedQueue.length - 1; i >= 0; i--) {
      const q = s.seedQueue[i]!;
      if (q.r === r && q.c === c) {
        s.seedQueue.splice(i, 1);
        refundPurchase(gs, s, PLANTS[q.species].cost);
        logEvent(
          gs, sideId, "queue",
          "🚫 Contested tile " + coordLabel(r, c) + " was planted first by the other side — seed order ejected (🪙 " + PLANTS[q.species].cost + " refunded)",
        );
      }
    }
    for (const f of s.farmers) {
      if (f === planter) continue; // the farmer who just planted it keeps his (completed) job
      if (f.seedJob && f.seedJob.r === r && f.seedJob.c === c) {
        refundPurchase(gs, s, PLANTS[f.seedJob.species].cost);
        logEvent(
          gs, sideId, "queue",
          "🚫 Contested tile " + coordLabel(r, c) + " was planted first by the other side — the carried seed order cancels (🪙 " + PLANTS[f.seedJob.species].cost + " refunded)",
        );
        f.seedJob = null;
        if (f.state === "seed") f.state = "home";
      }
    }
  }
}

export function orderSeed(
  gs: GameState,
  sideId: SideId,
  species: PlantId,
  r: number,
  c: number,
  byPlayer: boolean,
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  const def = PLANTS[species];
  if (isBarnTile(r, c)) return false;
  // THE WHITE PICKET GATE: while a section stands, its tile is
  // occupied ground — no seed goes in there, for either side, the
  // player's own orders included. This is a physical ban, not a
  // doctrine, so it binds where the contested-ground floor below
  // exempts the player: his queue is his hands, but his hands
  // cannot plant through a fence.
  if (gateStandingAt(gs, r, c)) {
    if (byPlayer) notify("🚧 The white picket gate stands on " + coordLabel(r, c) + " — nothing can be planted there until an animal chews through");
    return false;
  }
  // CONTESTED GROUND (see plantingRefusedByContestedGround): every
  // AI planting path funnels through here, so the doctrine floor
  // binds them all. The player's own orders are exempt — his queue
  // is his hands, and if he wants to feed a chicken, that's his call.
  if (!byPlayer && plantingRefusedByContestedGround(gs, sideId, species, r, c)) return false;
  // CONTESTED GROUND, SECOND CLAUSE (see plantingRefusedByFire):
  // the firing solution — a static plant line farming a planting
  // row is refused the same way, by the static survival
  // computation with the Forecast Gate arbitrating the boundary.
  // Inside a forecast clone the gate never re-fires (the clone's
  // own plantings are the simulation, not decisions).
  if (!byPlayer && forecastDepth === 0 && plantingRefusedByFire(gs, sideId, species, r, c)) return false;
  if (side.coins < def.cost) {
    if (byPlayer) notify("Not enough coins");
    return false;
  }
  if (plantAt(gs, r, c) || side.seedQueue.some((q) => q.r === r && q.c === c)) return false;
  // A tile a farmer is already CARRYING a seed to is claimed just
  // the same: the job left the queue when he picked it up, but the
  // plot is spoken for until the seed lands. Without this, a
  // driver counting only planted + queued flowers re-orders the
  // very plot its own farmer is walking to — the duplicate is
  // ejected unrefunded when the first seed lands (the forecast
  // audit's first catch, 2026-12-05: Long Garden paid 🪙 10 twice
  // for one (4,0) Coinflower, the second order placed while the
  // first seed was mid-field in its farmer's hands).
  if (side.farmers.some((f) => f.seedJob && f.seedJob.r === r && f.seedJob.c === c)) return false;
  recordAction(gs, sideId, "seed-paid", { species, r, c, cost: def.cost }, "executed");
  spendCoins(gs, side, "seeds", def.cost);
  side.seedQueue.push({ r, c, species, workOrder: nextFarmerWorkOrder(side) });
  // HIDDEN INFORMATION (the player's report, 2026-12-05): an enemy
  // seed order is secret until the seed is IN THE GROUND. The old
  // line logged the order WITH its target tile the moment it was
  // placed, so the player could read the enemy's intentions in the
  // Match Log (and the board marked the tile — see App.tsx) and
  // pre-plant the tile to sabotage the planting. Now the enemy's
  // order makes NO log entry at all: the planting itself is the
  // reveal, logged at planting time, by stage only (see the
  // farmer's planting in farmerTick). The player's own orders are
  // his own information and still log in full — and the Mirror's
  // ear notes his PLANTINGS at planting time, never his orders, so
  // the symmetry holds both ways (see recordPlayer).
  if (gs.versus || sideId === "P") {
    logEvent(
      gs, sideId, "seed",
      def.icon + " " + def.name + " seed ordered → " + coordLabel(r, c) + " (🪙 " + def.cost + ")",
    );
  }
  return true;
}

/** FRONT-DOOR ENFORCEMENT (the player's rule, 2026-12-05): every
 *  launched animal exits its barn through one of the two front
 *  door tiles (barnFrontTiles) — never a side tile, never a
 *  diagonal corner. This is the one gate every launch passes
 *  through, so the rule holds for the player's animals and the
 *  AI's alike, whoever built the route:
 *  - no route: the animal steps out of a front door (which door is
 *    the old no-route spawn's random pick, narrowed from any
 *    spawn-row column to the two legal tiles) and heads loose for
 *    the enemy barn;
 *  - a route already starting on a front door: untouched;
 *  - a route starting on the side's own barn tiles (a hand-built
 *    fixture's shape — the drawing UI never produces one): legal
 *    only when the first tile OFF the barn is a front door;
 *    otherwise the barn head is dropped and the route re-bases at
 *    the doors like any other;
 *  - any other route: a shortest orthogonal connector from the
 *    nearer front door to the route's first tile is prepended, so
 *    the animal walks out the front and around to where its route
 *    always began — the route's intent is preserved, only its
 *    first step out changes. The connector is engine routing, not
 *    drawn tiles, so it is added AFTER the route cap is applied
 *    and does not eat the animal's drawn-tile budget.
 *  Returns a path whose first tile is a front door tile (or, for
 *  the degenerate all-barn route, the route unchanged — it never
 *  leaves the barn, so there is no exit to police). */
function frontDoorPath(sideId: SideId, drawn: string[]): string[] {
  const front = barnFrontTiles(sideId).map((t) => key(t.r, t.c));
  if (front.includes(drawn[0]!)) return drawn;
  let rest = drawn;
  const first = parseTileKey(drawn[0]!);
  if (isOwnBarn(sideId, first.r, first.c)) {
    let i = 0;
    while (i < drawn.length) {
      const t = parseTileKey(drawn[i]!);
      if (!isOwnBarn(sideId, t.r, t.c)) break;
      i++;
    }
    if (i >= drawn.length) return drawn; // all-barn route: no exit exists
    if (front.includes(drawn[i]!)) return drawn; // steps off through a front door
    rest = drawn.slice(i);
    if (front.includes(rest[0]!)) return rest;
  }
  const blocked = new Set<string>();
  for (const s of ["P", "E"] as SideId[]) {
    for (const t of barnTiles(s)) blocked.add(key(t.r, t.c));
  }
  const connector = bfsRoute(front, rest[0]!, blocked);
  if (!connector) return [front[0]!, ...rest];
  return [...connector, ...rest.slice(1)];
}

function animalAt(side: Side, r: number, c: number): boolean {
  return side.animals.some((animal) => animal.r === r && animal.c === c);
}

function animalLaunchPath(gs: GameState, side: SideId, species: AnimalId, drawn: string[], _choose = false): string[] | null {
  if (!drawn.length) {
    const clear = barnFrontTiles(side).filter(({ r, c }) => !animalAt(gs.sides[side], r, c));
    if (!clear.length) return null;
    const tile = clear[0]!;
    return [key(tile.r, tile.c)];
  }
  const path = frontDoorPath(side, drawn.slice(0, ANIMALS[species].pathCap));
  const start = parseTileKey(path[0]!);
  return animalAt(gs.sides[side], start.r, start.c) ? null : path;
}

/** Move extra teammates from legacy stacks to nearby free ground,
 *  leaving any opposing animals that share a tile in place. */
function separateStackedAnimals(gs: GameState, animals: Animal[]): void {
  const occupied = new Set<string>();
  const stacked: Animal[] = [];
  for (const animal of animals) {
    const tile = key(animal.r, animal.c);
    if (occupied.has(tile)) stacked.push(animal);
    else occupied.add(tile);
  }
  if (!stacked.length) return;

  const free = Array.from({ length: ROWS * COLS }, (_, i) => ({ r: Math.floor(i / COLS), c: i % COLS }))
    .filter(({ r, c }) => !occupied.has(key(r, c)) && !isBarnTile(r, c) && !gateStandingAt(gs, r, c));
  for (const animal of stacked) {
    free.sort((a, b) => dist(animal, a) - dist(animal, b));
    const tile = free.shift();
    if (!tile) {
      animals.splice(animals.indexOf(animal), 1);
      continue;
    }
    const old = key(animal.r, animal.c);
    if (animal.path[0] === old) animal.path.shift();
    animal.r = tile.r;
    animal.c = tile.c;
  }
}

export function spawnAnimal(
  gs: GameState,
  sideId: SideId,
  species: AnimalId,
  byPlayer: boolean,
  notify: Notify = silent,
  opts: SpawnOptions = {},
): boolean {
  const side = gs.sides[sideId];
  const def = ANIMALS[species];
  if (side.coins < def.cost) {
    if (byPlayer) notify("Not enough coins");
    return false;
  }
  const path = animalLaunchPath(gs, sideId, species, opts.path ?? [], true);
  if (!path) {
    if (byPlayer) notify("Waiting for a clear launch tile");
    return false;
  }
  const start = parseTileKey(path[0]!);
  spendCoins(gs, side, "animals", def.cost);
  // The route's final step becomes the animal's LOOSE direction —
  // where it keeps heading, unguided, once the drawn tiles run out.
  // Orthogonalized row-first, the way the animal itself steps, so a
  // route whose last leg ran diagonally (an old save's drawing)
  // still yields a single-axis direction.
  let looseDir: { dr: number; dc: number } | undefined;
  if (path.length >= 2) {
    const prev = parseTileKey(path[path.length - 2]!);
    const last = parseTileKey(path[path.length - 1]!);
    const dr = Math.sign(last.r - prev.r);
    const dc = Math.sign(last.c - prev.c);
    if (dr !== 0) looseDir = { dr, dc: 0 };
    else if (dc !== 0) looseDir = { dr: 0, dc };
  }
  // FACING at spawn: along the route's first step when there is
  // one, else toward the enemy barn (the direction it will walk).
  let face: { dr: number; dc: number } = sideId === "P" ? { dr: -1, dc: 0 } : { dr: 1, dc: 0 };
  if (path.length >= 2) {
    const p0 = parseTileKey(path[0]!);
    const p1 = parseTileKey(path[1]!);
    const dr = Math.sign(p1.r - p0.r);
    const dc = Math.sign(p1.c - p0.c);
    if (dr !== 0) face = { dr, dc: 0 };
    else if (dc !== 0) face = { dr: 0, dc };
  }
  recordAction(gs, sideId, "animal-launched", { species, path, drawnPath: opts.path ?? [], cost: def.cost, animalId: gs.uid }, "executed");
  side.animals.push({
    id: nextUid(gs),
    side: sideId,
    species,
    hp: def.hp,
    maxHp: def.hp,
    r: start.r,
    c: start.c,
    moveCd: 0,
    atkCd: 0,
    flash: 0,
    fxTiles: [],
    fxT: 0,
    thornT: 0,
    path,
    pathFull: path.slice(),
    looseDir,
    face,
    attackMode: opts.attackMode ?? "enroute",
    barnTold: false,
    hunterTargets: opts.hunterTargets ? opts.hunterTargets.slice() : undefined,
  });
  {
    let detail = "";
    if (path.length) {
      detail += " · route: " + path.length + " tiles · then on to the enemy barn";
    }
    logEvent(gs, sideId, "animal", def.icon + " " + def.name + " launched (🪙 " + def.cost + ")" + detail);
  }
  if (byPlayer) recordPlayer(gs, { type: "animal", species });
  return true;
}

/** Keep only upgrade orders for levels that can still be bought.
 *  Seed and animal orders retain their relative order. */
function trimUpgradeQueue(side: Side): void {
  const planned = { ...side.upg };
  const pending = new Set<string>();
  for (const farmer of side.farmers) {
    for (const task of farmer.tasks) {
      if (task.kind === "upgrade") { planned[task.upgrade as keyof Side["upg"]]++; pending.add(task.upgrade); }
    }
  }
  side.orderQueue = side.orderQueue.filter((order) => {
    if (order.kind !== "upgrade") return true;
    const key = order.upgrade as keyof Side["upg"];
    if (pending.has(key) || planned[key] >= MAX_UPGRADE_LEVEL) return false;
    pending.add(key);
    planned[key]++;
    return true;
  });
}

export function pendingUpgradeCount(side: Side, id: string): number {
  return side.farmers.reduce((count, farmer) =>
    count + farmer.tasks.filter((task) => task.kind === "upgrade" && task.upgrade === id).length, 0);
}

export function plannedUpgradeLevel(side: Side, id: string): number {
  return (side.upg[id as keyof Side["upg"]] ?? 0) + pendingUpgradeCount(side, id);
}

function queuedUpgradeLevel(side: Side, order: Extract<QueuedOrder, { kind: "upgrade" }>): number {
  let level = plannedUpgradeLevel(side, order.upgrade);
  for (const earlier of side.orderQueue) {
    if (earlier === order) break;
    if (earlier.kind === "upgrade" && earlier.upgrade === order.upgrade) level++;
  }
  return level;
}

/** Apply the next upgrade level immediately when its purchase is paid. */
export function buyUpgrade(
  gs: GameState,
  sideId: SideId,
  upgId: string,
  byPlayer: boolean,
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  const def = UPGRADES.find(({ id }) => id === upgId);
  if (!def) return false;
  const lvl = plannedUpgradeLevel(side, upgId);
  if (lvl >= MAX_UPGRADE_LEVEL) {
    if (byPlayer) notify("Upgrade is at maximum level");
    return false;
  }
  const cost = upgCost(def, lvl);
  if (side.coins < cost) {
    if (byPlayer) notify("Not enough coins");
    return false;
  }
  spendCoins(gs, side, "upgrades", cost);
  installUpgrade(gs, sideId, upgId);
  trimUpgradeQueue(side);
  return true;
}

function installUpgrade(gs: GameState, sideId: SideId, upgId: string): void {
  const side = gs.sides[sideId];
  const def = upgDef(upgId);
  const id = upgId as keyof Side["upg"];
  const prev = side.upg[id];
  if (prev >= MAX_UPGRADE_LEVEL) return;
  const cost = upgCost(def, prev);
  recordAction(gs, sideId, "upgrade-installed", { id: upgId, level: prev + 2, cost }, "executed");
  side.upg[id]++;
  let detail = "";
  if (upgId === "pitchfork") {
    detail = ", " + farmerDefenseDmg(side) + " damage a hit";
  } else if (upgId === "speed") {
    detail = ", " + fmtRate(farmerSpeedAt(side.upg.speed)) + " tiles/second farmer speed";
  } else if (upgId === "tank") {
    side.tankCap = tankCapacity(side.upg.tank);
  } else if (upgId === "bucket") {
    detail = ", " + bucketCap(side) + " drops/trip";
  }
  logEvent(gs, sideId, "upgrade", def.icon + " " + def.name + " upgraded → Lv " + (side.upg[id] + 1) + detail + " (🪙 " + cost + " coins)");
  if (sideId === "P") recordPlayer(gs, { type: "upgrade", id: upgId });
}

/** The baseline watering behavior is one of the Barn Rules now; this
 *  sets it (the AI still changes its own from time to time). */
export function setPolicy(gs: GameState, sideId: SideId, policyId: string, byPlayer: boolean): void {
  const side = gs.sides[sideId];
  if (side.rules.watering === policyId) return;
  recordAction(gs, sideId, "set-policy", { id: policyDef(policyId).id });
  side.rules = { ...side.rules, watering: policyDef(policyId).id };
  const def = policyDef(policyId);
  logEvent(gs, sideId, "policy", def.icon + " Watering behavior → " + def.name + " — " + def.blurb);
  if (byPlayer) recordPlayer(gs, { type: "policy", id: policyId });
}

/* ============================== ORDER QUEUE OPS ==============================
   Enqueueing uses the same flows as ordering directly (the tile panel,
   the route-drawing launch), then the processor runs at once — so when
   the queue is empty and the player can afford the order, it executes
   immediately, exactly as ordering always did. The processor also runs
   every game tick (see gameTick) so a waiting head executes the moment
   the dripping coins cover it. */

export function sanitizeOrderQueue(v: unknown): QueuedOrder[] {
  if (!Array.isArray(v)) return [];
  const out: QueuedOrder[] = [];
  for (const e of v) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (
      o.kind === "seed" &&
      typeof o.species === "string" &&
      (PLANT_IDS as string[]).includes(o.species) &&
      typeof o.r === "number" &&
      typeof o.c === "number" &&
      o.r >= 0 && o.r < ROWS && o.c >= 0 && o.c < COLS &&
      !isBarnTile(o.r, o.c)
    ) {
      out.push({ kind: "seed", species: o.species as PlantId, r: Math.floor(o.r), c: Math.floor(o.c) });
    } else if (
      o.kind === "upgrade" &&
      typeof o.upgrade === "string" &&
      UPGRADES.some((u) => u.id === o.upgrade)
    ) {
      out.push({ kind: "upgrade", upgrade: o.upgrade });
    } else if (
      o.kind === "animal" &&
      typeof o.species === "string" &&
      (ANIMAL_IDS as string[]).includes(o.species)
    ) {
      out.push({
        kind: "animal",
        species: o.species as AnimalId,
        path: Array.isArray(o.path) ? o.path.filter((k): k is string => typeof k === "string").slice(0, 200) : [],
        attackMode: o.attackMode === "onarrival" ? "onarrival" : "enroute",
        auto: o.auto === true ? true : undefined,
        hunter: o.hunter === true ? true : undefined,
        hunterTargets: Array.isArray(o.hunterTargets)
          ? o.hunterTargets.filter((k): k is string => typeof k === "string").slice(0, 40)
          : undefined,
      });
    }
    if (out.length >= 60) break;
  }
  return out;
}

/** Queue a seed order. Affordability is NOT checked — that's the point
 *  of the queue: the order waits at the head until the coins arrive.
 *  Returns true when the order was accepted (queued or executed). */
export function enqueueSeedOrder(
  gs: GameState,
  sideId: SideId,
  species: PlantId,
  r: number,
  c: number,
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  if (isBarnTile(r, c)) {
    notify("Can't plant on a barn tile");
    return false;
  }
  if (gateStandingAt(gs, r, c)) {
    notify("🚧 The white picket gate stands on " + coordLabel(r, c) + " — nothing can be planted there until an animal chews through");
    return false;
  }
  if (plantAt(gs, r, c)) {
    notify("That tile is occupied");
    return false;
  }
  if (side.seedQueue.some((q) => q.r === r && q.c === c)) {
    notify("A seed is already on its way there");
    return false;
  }
  if (side.orderQueue.some((o) => o.kind === "seed" && o.r === r && o.c === c)) {
    notify("That seed is already in the queue");
    return false;
  }
  const order: QueuedOrder = { kind: "seed", species, r, c };
  recordAction(gs, sideId, "queue-order", { order });
  side.orderQueue.push(order);
  // The queue is the PLAYER's surface: his entries log in full.
  // An enemy order (no AI path uses this queue today) would log
  // nothing — queued intentions are hidden information (see
  // orderSeed), and the planting is the reveal.
  if (gs.versus || sideId === "P") {
    logEvent(
      gs, sideId, "queue",
      "📋 Queued #" + side.orderQueue.length + ": " + describeOrder(order) + " (🪙 " + orderCost(order) + ")",
    );
  }
  processOrderQueue(gs, sideId, notify);
  return true;
}

/** Queue an animal launch with the route and toggles exactly as drawn.
 *  Returns true when the order was accepted (queued or executed). */
export function enqueueAnimalOrder(
  gs: GameState,
  sideId: SideId,
  species: AnimalId,
  opts: SpawnOptions = {},
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  const order: QueuedOrder = {
    kind: "animal",
    species,
    path: opts.path ? opts.path.slice() : [],
    attackMode: opts.attackMode ?? "enroute",
  };
  recordAction(gs, sideId, "queue-order", { order });
  side.orderQueue.push(order);
  if (gs.versus || sideId === "P") {
    logEvent(
      gs, sideId, "queue",
      "📋 Queued #" + side.orderQueue.length + ": " + describeOrder(order) + " (🪙 " + orderCost(order) + ")",
    );
  }
  processOrderQueue(gs, sideId, notify);
  return true;
}

/** Run the queue from the head: execute each head order while it is
 *  affordable and executable, charging at execution. STRICT FIFO — the
 *  first blocked head stops the whole queue; nothing behind it runs. */
export function processOrderQueue(gs: GameState, sideId: SideId, notify: Notify = silent): void {
  if (gs.gameOver) return;
  const side = gs.sides[sideId];
  if (!Array.isArray(side.orderQueue)) side.orderQueue = [];
  const byPlayer = gs.versus || sideId === "P";
  let guard = 0;
  while (side.orderQueue.length > 0 && guard++ < 60) {
    const head = side.orderQueue[0]!;
    if (head.kind === "upgrade" && plannedUpgradeLevel(side, head.upgrade) >= MAX_UPGRADE_LEVEL) {
      side.orderQueue.shift();
      continue;
    }
    if (orderBlockReason(gs, sideId, head) !== null) break;
    const description = byPlayer ? describeOrder(head, side) + " (🪙 " + orderCost(head, side) + ")" : "";
    side.orderQueue.shift();
    const ok =
      head.kind === "seed"
        ? orderSeed(gs, sideId, head.species, head.r, head.c, byPlayer, notify)
        : head.kind === "upgrade"
          ? buyUpgrade(gs, sideId, head.upgrade, byPlayer, notify)
          : spawnAnimal(gs, sideId, head.species, byPlayer, notify, {
              path: head.path,
              attackMode: head.attackMode,
              hunterTargets: head.hunterTargets,
            });
    if (!ok) {
      side.orderQueue.unshift(head);
      break;
    }
    // The executed-order line describes the order (a seed order's
    // species and tile included) — the player's surface only, for
    // the same hidden-information reason as the queue lines above.
    if (byPlayer) {
      logEvent(gs, sideId, "queue", "▶ Queue order executed: " + description);
    }
  }
}

/** Queue an upgrade purchase. Like every order it is charged at
 *  EXECUTION, at the price of the level it buys when it reaches the
 *  head — queueing while broke is the point: the order waits, the
 *  coins pool toward it (the intent strip reports the pooling),
 *  and the purchase lands the tick the pool covers it. Each upgrade
 *  type can have only one pending purchase at a time. */
export function enqueueUpgradeOrder(
  gs: GameState,
  sideId: SideId,
  upgId: string,
  notify: Notify = silent,
): boolean {
  const side = gs.sides[sideId];
  if (!UPGRADES.some((u) => u.id === upgId)) return false;
  const level = plannedUpgradeLevel(side, upgId);
  const queued = side.orderQueue.filter((order) => order.kind === "upgrade" && order.upgrade === upgId).length;
  if (queued > 0 || pendingUpgradeCount(side, upgId) > 0) {
    notify("This upgrade is already queued");
    return false;
  }
  if (level + queued >= MAX_UPGRADE_LEVEL) {
    notify(side.upg[upgId as keyof Side["upg"]] >= MAX_UPGRADE_LEVEL
      ? "Upgrade is at max level" : "All remaining upgrade levels are paid for or queued");
    return false;
  }
  const order: QueuedOrder = { kind: "upgrade", upgrade: upgId };
  recordAction(gs, sideId, "queue-order", { order });
  side.orderQueue.push(order);
  if (gs.versus || sideId === "P") {
    logEvent(
      gs, sideId, "queue",
      "📋 Queued #" + side.orderQueue.length + ": " + describeOrder(order, side) + " (🪙 " + orderCost(order, side) + ")",
    );
  }
  processOrderQueue(gs, sideId, notify);
  return true;
}

/** The player's declared SAVINGS TARGET: the first upgrade order
 *  sitting in his queue, priced at the level it will buy. While the
 *  pool is short of it, the intent strip reports the pooling — the
 *  queued upgrade IS the savings goal, not a parallel mechanism. */
export function queuedUpgradeTarget(gs: GameState, sideId: SideId = "P"): { def: UpgradeDef; cost: number; level: number } | null {
  const side = gs.sides[sideId];
  for (const o of side.orderQueue) {
    if (o.kind !== "upgrade") continue;
    const def = upgDef(o.upgrade);
    const level = queuedUpgradeLevel(side, o);
    return { def, cost: upgCost(def, level), level };
  }
  return null;
}

/** The bottom-lane route: straight up the barn-door column from the
 *  spawn row in front of the side's barn to the tile in front of the
 *  enemy barn. The route preset Seed Attack's pressure mode uses. */
export function bottomLanePath(sideId: SideId): string[] {
  const out: string[] = [];
  if (sideId === "P") {
    for (let r = ROWS - 3; r >= 2; r--) out.push(key(r, 3));
  } else {
    for (let r = 2; r <= ROWS - 3; r++) out.push(key(r, 3));
  }
  return out;
}

/* ============================== SEED ATTACK ==============================
   The SEED ATTACK tactic from the shared library (library.ts) —
   it began life as a fixed-chicken "Seed Hunter"; the settings field
   keeps the old name (seedHunter) so saves and the keeper schema are
   untouched. The EVALUATION below is shared: it reads a side's view
   of the enemy's NEW plantings (any growing stage — none of them
   can fight back) and prices ONE hunter at a cluster when three
   gates all pass (the Seed Hunter's gates, window widened to buds).
   Who ACTS on the evaluation differs by side: the OPPONENT's
   loadout drivers launch from it for real (driveSeedAttack); on
   the PLAYER's side it is ADVICE ONLY — player-side autoplay is
   retired, so nothing here ever queues or launches for him
   (seedAttackProgress phrases the same evaluation as advice):
   - ROI: the plantings the hunter can actually reach while still
     immature must be worth at least the gate (the library dial,
     🪙 30 by default);
   - TIMING: travel time (path steps × the hunter's move cadence)
     must land it on each counted planting before it MATURES
     (age 75) — seeds, sprouts and buds are all fair game, because
     a growing plant is the same fragile mystery plant at every
     stage and only maturity makes it a fighter;
   - ROUTE: a full path must exist that never steps inside a mature
     enemy plant's attack footprint and never steps on or next to an
     enemy animal (positions at planning time). No safe route, no
     launch — a suicidal hunter is worse than none.
   THE CHOOSER picks the species for the job:
   - plantings CLUSTERED (one Pig standing tile tramples two or
     more) → the PIG. It is considered FIRST for a cluster, because
     the Pig is slow: it must set out while the plantings are young
     if it is to arrive inside the window at all;
   - plantings FAR or nearly grown — the Goat (fastest animal)
     reaches plantings the Chicken cannot reach in time, or reaches
     strictly more of them → the GOAT;
   - otherwise (spread out, in easy reach) → the CHICKEN.
   THE BUDGET GATE: when the chosen hunter is not yet affordable,
   the evaluation reports it as the savings target (holdReason
   "saving") — unless gold is low (more than 🪙 10 short of the
   chosen hunter's price) and a Chicken is affordable and can do a
   passing job, in which case the Chicken is the pick instead.
   One hunter per cluster: targets already claimed by a queued or
   living hunter are excluded.
   PRESSURE MODE — the tactic's other half, and the retired
   CHICKEN SPAM's successor: when no hunt passes, the tactic's
   answer is pressure — a Chicken down the bottom lane, bound for
   the enemy barn. On the opponent's side the loadout drivers fire
   it for real (drivePressureChicken); on the player's side it is
   advice phrasing only. A live hunt or its savings target ALWAYS
   outranks pressure: a barn-bound launch that eats the savings a
   hunt was about to spend is exactly the misplay (the tick-307
   chicken) this ordering exists to prevent. */

/** The hunt window: a planting is a target while it is still
 *  GROWING — seed, sprout or bud, i.e. any age before maturity
 *  (MATURE_AGE). Buds are targets: a bud is the same fragile,
 *  mystery 30-HP plant as a sprout, and the player's standing
 *  instruction was "before they grow up" — grow up means mature.
 *  (An earlier build closed the window at the sprout boundary, 45,
 *  and budding plantings were left alone while a spam chicken
 *  walked past them; the player called that out and the window
 *  now runs to maturity.) */
export const HUNTER_IMMATURE_AGE = MATURE_AGE;

/** Ticks until this growing plant matures. Growth is uniform on
 *  every soil (the fertile growth-speed bonus was removed —
 *  TERRAIN_GROWTH is 1 everywhere), so this is the age gap; the
 *  division by the soil's growth factor stays so the window is
 *  still priced through the one terrain function. */
export function immatureTicksLeft(gs: GameState, p: Plant): number {
  return (HUNTER_IMMATURE_AGE - p.age) / terrainGrowthAt(gs, p.r, p.c);
}

export type SeedAttackSituation = "spread" | "clustered" | "far";

export interface SeedAttackEval {
  enabled: boolean;
  immature: number;
  hunterOut: boolean;
  /** The chooser's pick — also the savings target while the budget
   *  gate holds. Null when no species has a passing job. */
  species: AnimalId | null;
  situation: SeedAttackSituation | null;
  targets: Plant[];
  value: number;
  reachableCount: number;
  neededCount: number;
  /** Ticks until the earliest target grows out of the hunt window. */
  maturesIn: number | null;
  ready: boolean;
  holdReason: "coins" | "saving" | "roi" | "route" | "timing" | null;
  route: string[] | null;
}

/** 4-directional (Manhattan) BFS from any of `starts` to `goal`,
 *  never entering a blocked tile (the goal itself must not be
 *  blocked). Returns the tile keys from the start tile to the goal,
 *  inclusive, or null. It MUST stay 4-directional: animals step one
 *  orthogonal tile at a time, so an 8-directional route both draws
 *  diagonal legs the animal cannot walk and under-counts the travel
 *  time the Seed Attack timing gate prices from the route's length
 *  (a diagonal leg is one BFS step but two real steps). */
function bfsRoute(starts: string[], goal: string, blocked: Set<string>): string[] | null {
  if (blocked.has(goal)) return null;
  const prev = new Map<string, string | null>();
  const queue: string[] = [];
  for (const s of starts) {
    if (!blocked.has(s) && !prev.has(s)) {
      prev.set(s, null);
      queue.push(s);
    }
  }
  if (prev.has(goal)) return [goal];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const t = parseTileKey(cur);
    for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = t.r + d[0];
      const c = t.c + d[1];
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
      const k = key(r, c);
      if (blocked.has(k) || prev.has(k)) continue;
      prev.set(k, cur);
      if (k === goal) {
        const path: string[] = [k];
        let p = prev.get(k);
        while (p) {
          path.unshift(p);
          p = prev.get(p);
        }
        return path;
      }
      queue.push(k);
    }
  }
  return null;
}

/** The danger map for a hunt by `sideId`: every tile inside a mature
 *  enemy plant's attack footprint (plus the plant's own tile), every
 *  tile an enemy animal stands on or next to, and both barns. Shared
 *  by the Seed Attack evaluation and its pressure route — one
 *  definition of "safe to walk" for every hunting route. */
export function huntDangerBlocked(gs: GameState, sideId: SideId): Set<string> {
  const enemy = gs.sides[other(sideId)];
  const blocked = new Set<string>();
  for (const p of Object.values(enemy.plants)) {
    if (stageOf(p) === "mature") {
      for (const k of plantRangeTiles(p)) blocked.add(k);
      blocked.add(key(p.r, p.c)); // the plant's own tile too (plantRangeTiles excludes it)
    }
  }
  for (const a of enemy.animals) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = a.r + dr;
        const c = a.c + dc;
        if (r >= 0 && r < ROWS && c >= 0 && c < COLS) blocked.add(key(r, c));
      }
    }
  }
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (isBarnTile(r, c)) blocked.add(key(r, c));
  // The standing gate is blocked ground for route planning too: a
  // hunt route that "crosses" the midline through a fence section
  // would promise an arrival time that ignores the chew, so the
  // planner goes around through the open flank columns instead.
  for (const k of gateBlockedTiles(gs)) blocked.add(k);
  return blocked;
}

/** Launch tiles for a hunt by `sideId`: the side's two FRONT DOOR
 *  tiles that aren't danger-blocked. Animals exit only through
 *  the barn's front (see barnFrontTiles), so a hunt routes from
 *  the doors — a door inside a mature plant's footprint is not a
 *  safe start, and when both doors are covered there is no safe
 *  route and no launch, exactly as the tactic's route gate says. */
export function huntLaunchStarts(sideId: SideId, blocked: Set<string>): string[] {
  return barnFrontTiles(sideId)
    .map((t) => key(t.r, t.c))
    .filter((k) => !blocked.has(k));
}

/** The full gate + chooser evaluation for the SEED ATTACK tactic
 *  (library.ts) against the CURRENT board, for `sideId`, with the
 *  tactic's gate dial set to `minValue` — the reachable plantings
 *  must be worth at least that much. The defaults are the live
 *  game's own settings (the player's side, the library's default
 *  dial = the ROI gate); a loadout in the sim harness evaluates the
 *  SAME tactic for either side with its own dial (the Sunflower
 *  Opener sets 20 — a 2-planting threshold). `forceEnabled` lets a
 *  loadout field the tactic without the keeper setting. Pure read —
 *  the opponent's drivers act on it (driveSeedAttack), and the
 *  Strategies view renders the player's advice line from it, so
 *  what the player reads is exactly what the tactic prices. */
export function evaluateSeedAttack(
  gs: GameState,
  sideId: SideId = "P",
  minValue: number = TACTICS_BY_ID["seed-attack"]!.params.minValue ?? ANIMALS.chicken.cost,
  forceEnabled = false,
): SeedAttackEval {
  const side = gs.sides[sideId];
  const enemy = gs.sides[other(sideId)];
  const neededCount = Math.max(1, Math.ceil(minValue / PLANTS.snapper.cost));
  const base: SeedAttackEval = {
    enabled: side.rules.seedHunter.enabled || forceEnabled,
    immature: 0,
    hunterOut: false,
    species: null,
    situation: null,
    targets: [],
    value: 0,
    reachableCount: 0,
    neededCount,
    maturesIn: null,
    ready: false,
    holdReason: null,
    route: null,
  };
  if (!base.enabled || gs.gameOver) return base;
  const immature = Object.values(enemy.plants).filter((p) => p.age < HUNTER_IMMATURE_AGE);
  base.immature = immature.length;
  if (immature.length === 0) return base;

  // Targets already claimed by a queued or living hunter.
  const claimed = new Set<string>();
  for (const o of side.orderQueue) {
    if (o.kind === "animal" && o.hunter && o.hunterTargets) for (const k of o.hunterTargets) claimed.add(k);
  }
  for (const a of side.animals) {
    if (a.hunterTargets) for (const k of a.hunterTargets) claimed.add(k);
  }
  base.hunterOut = immature.some((p) => claimed.has(key(p.r, p.c)));

  // Cluster the unclaimed plantings (link: Chebyshev ≤ 2 — one chicken
  // can sweep a cluster in a single trip).
  const pool = immature.filter((p) => !claimed.has(key(p.r, p.c)));
  if (pool.length === 0) return base;
  const clusters: Plant[][] = [];
  const seen = new Set<string>();
  for (const p of pool) {
    const pk = key(p.r, p.c);
    if (seen.has(pk)) continue;
    const cluster: Plant[] = [];
    const stack = [p];
    seen.add(pk);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      cluster.push(cur);
      for (const q of pool) {
        const qk = key(q.r, q.c);
        if (seen.has(qk)) continue;
        if (Math.max(Math.abs(q.r - cur.r), Math.abs(q.c - cur.c)) <= 2) {
          seen.add(qk);
          stack.push(q);
        }
      }
    }
    clusters.push(cluster);
  }
  clusters.sort((a, b) => b.length - a.length || a.reduce((s, p) => s + p.age, 0) - b.reduce((s, p) => s + p.age, 0));
  const cluster = clusters[0]!;

  // Danger and launch tiles: the shared hunt helpers (the pressure
  // route runs on the same map).
  const blocked = huntDangerBlocked(gs, sideId);
  const starts = huntLaunchStarts(sideId, blocked);

  // Per-target safe paths (species-independent geometry), then
  // per-species reachability: a species counts a planting only if
  // ITS travel time lands it there while the planting is still a
  // seed/sprout.
  const paths = new Map<string, string[]>();
  let anyPath = false;
  for (const p of cluster) {
    const path = bfsRoute(starts, key(p.r, p.c), blocked);
    if (path) {
      anyPath = true;
      paths.set(key(p.r, p.c), path);
    }
  }
  interface Cand {
    reachable: { plant: Plant; dist: number }[];
    value: number;
  }
  const cand = {} as Record<AnimalId, Cand>;
  for (const sp of ["chicken", "goat", "pig"] as AnimalId[]) {
    const moveEvery = ANIMALS[sp].moveEvery;
    const reachable: { plant: Plant; dist: number }[] = [];
    for (const p of cluster) {
      const path = paths.get(key(p.r, p.c));
      if (!path) continue;
      const travelTicks = (path.length - 1) * moveEvery;
      if (travelTicks < immatureTicksLeft(gs, p)) reachable.push({ plant: p, dist: path.length - 1 });
    }
    reachable.sort((a, b) => a.dist - b.dist);
    cand[sp] = { reachable, value: reachable.reduce((s, x) => s + PLANTS[x.plant.species].cost, 0) };
  }
  const passes = (sp: AnimalId): boolean => cand[sp].reachable.length > 0 && cand[sp].value >= minValue;

  // CLUSTERED: the plantings the Pig can reach all fit in one small
  // patch (every pair within Chebyshev 2) — the Pig grinds through
  // the patch trampling two-for-ones instead of walking between
  // single bites. A chain of plantings strung out over more ground
  // than that is SPREAD, however many there are.
  const pigTargets = cand.pig.reachable.map((x) => x.plant);
  let pigDiameter = 0;
  for (const p of pigTargets) {
    for (const q of pigTargets) {
      const d = Math.max(Math.abs(q.r - p.r), Math.abs(q.c - p.c));
      if (d > pigDiameter) pigDiameter = d;
    }
  }
  const clustered = pigTargets.length >= 2 && pigDiameter <= 2;

  // THE CHOOSER (see the section header). The Pig is considered
  // first for a cluster — it is slow, so its decision must come
  // early, while the plantings are young enough for it to arrive.
  let species: AnimalId | null = null;
  let situation: SeedAttackSituation | null = null;
  if (clustered && passes("pig")) {
    species = "pig";
    situation = "clustered";
  } else if (passes("goat") && cand.goat.reachable.length > cand.chicken.reachable.length) {
    species = "goat";
    situation = "far";
  } else if (passes("chicken")) {
    species = "chicken";
    situation = "spread";
  } else if (passes("goat")) {
    species = "goat";
    situation = "far";
  } else if (passes("pig")) {
    species = "pig";
    situation = "clustered";
  }

  if (!species) {
    // No passing job: say which gate stopped everything.
    const anyReachable = (["chicken", "goat", "pig"] as AnimalId[]).some((sp) => cand[sp].reachable.length > 0);
    base.holdReason = !anyPath ? "route" : anyReachable ? "roi" : "timing";
    // Still report the closest picture for the progress line.
    base.reachableCount = cand.chicken.reachable.length;
    base.value = cand.chicken.value;
    return base;
  }

  // THE BUDGET GATE: the chosen hunter is the savings target. Gold
  // far short of it (more than 🪙 10 away) with an affordable,
  // passing Chicken on the table settles for the Chicken instead.
  let chosen = cand[species];
  if (side.coins < ANIMALS[species].cost) {
    const settled =
      species !== "chicken" &&
      passes("chicken") &&
      side.coins >= ANIMALS.chicken.cost &&
      side.coins < ANIMALS[species].cost - 10;
    if (!settled) {
      base.species = species;
      base.situation = situation;
      base.targets = chosen.reachable.map((x) => x.plant);
      base.reachableCount = chosen.reachable.length;
      base.value = chosen.value;
      base.maturesIn = Math.min(...chosen.reachable.map((x) => Math.ceil(immatureTicksLeft(gs, x.plant))));
      base.holdReason = species === "chicken" ? "coins" : "saving";
      return base;
    }
    species = "chicken";
    situation = "spread";
    chosen = cand.chicken;
  }

  base.species = species;
  base.situation = situation;
  base.targets = chosen.reachable.map((x) => x.plant);
  base.reachableCount = chosen.reachable.length;
  base.value = chosen.value;
  base.maturesIn = Math.min(...chosen.reachable.map((x) => Math.ceil(immatureTicksLeft(gs, x.plant))));
  // Full route: start → each target in distance order, every leg
  // routed around the danger tiles. Any failed leg = no launch.
  const appendLeg = (route: string[], leg: string[]): void => {
    for (const k of leg) if (route.length === 0 || route[route.length - 1] !== k) route.push(k);
  };
  const legsRoute = (): string[] | null => {
    const route: string[] = [];
    let from = starts;
    for (const x of chosen.reachable) {
      const leg = bfsRoute(from, key(x.plant.r, x.plant.c), blocked);
      if (!leg) return null;
      appendLeg(route, leg);
      from = [key(x.plant.r, x.plant.c)];
    }
    return route;
  };
  // THE PIG'S APPROACH GEOMETRY: a Pig doesn't walk plant to
  // plant — it takes a STANCE: a reachable tile AND a facing whose
  // FRONTAL SLAM ROW (the three tiles in front of the facing —
  // the slam is frontal now, not a radius) covers the most targets
  // at once, preferring a row that also overlaps the enemy barn,
  // so one slam takes the clustered plantings together and the Pig
  // is already facing the barn when they fall. The facing the Pig
  // fights with is the direction of its primary target from the
  // stance (animalBitePlants turns it so), so a stance is scored
  // per candidate primary: turn toward that plant, read the row,
  // count what the row covers. Only targets the best row can't
  // cover get their own leg afterwards. (The player's example: a
  // pair of buds beside the barn — approached from the side, one
  // stance's row covers both plants and the barn at once.)
  const stanceRoute = (): string[] | null => {
    const targets = chosen.reachable.map((x) => x.plant);
    let best: { tile: string; covered: Set<string>; score: number; leg: string[] } | null = null;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const tk = key(r, c);
        if (blocked.has(tk)) continue;
        // Candidate primaries: targets close enough for the Pig
        // standing here to engage (its ring, Chebyshev ≤ 1).
        for (const primary of targets) {
          if (Math.abs(primary.r - r) + Math.abs(primary.c - c) !== 1) continue;
          const facing = faceToward({ r, c }, primary);
          if (!facing) continue;
          const row = slamTilesFrom(r, c, facing);
          const rowKeys = new Set(row.map((t) => key(t.r, t.c)));
          const covered = new Set<string>();
          for (const p of targets) if (rowKeys.has(key(p.r, p.c))) covered.add(key(p.r, p.c));
          if (covered.size === 0) continue;
          const barnTouch = row.some((t) => isOwnBarn(other(sideId), t.r, t.c));
          // Coverage dominates; overlapping the barn breaks the
          // tie, so the stance the Pig takes is the one whose slam
          // row takes the cluster AND faces the barn. First found
          // wins exact ties — deterministic.
          const score = covered.size * 2 + (barnTouch ? 1 : 0);
          if (best && score <= best.score) continue;
          const leg = bfsRoute(starts, tk, blocked);
          if (!leg) continue;
          best = { tile: tk, covered, score, leg };
        }
      }
    }
    if (!best || best.covered.size < 2) return null; // a stance is only worth it for a real two-for-one
    const route: string[] = [];
    appendLeg(route, best.leg);
    let from = [best.tile];
    for (const x of chosen.reachable) {
      if (best.covered.has(key(x.plant.r, x.plant.c))) continue; // the stance's slam row covers it
      const leg = bfsRoute(from, key(x.plant.r, x.plant.c), blocked);
      if (!leg) return null;
      appendLeg(route, leg);
      from = [key(x.plant.r, x.plant.c)];
    }
    return route;
  };
  let route = (species === "pig" ? stanceRoute() : null) ?? legsRoute();
  // THE ROUTE CAP binds the solver too (the player's caps,
  // 2026-12-05: Chicken 6 / Goat 9 / Pig 12 drawn tiles): a hunt
  // whose chained route runs past the hunter's cap would be cut
  // at launch and arrive unguided — the evaluation may not
  // promise it. Trim the hunt to the farthest targets that fit
  // inside the cap (rebuilding the route per trim); a hunt whose
  // FIRST target already sits past the cap is no route at all,
  // and a trim that drops the hunt's value under the gate is an
  // ROI hold, not a launch.
  const cap = ANIMALS[species].pathCap;
  let trimmed = false;
  while (route && route.length > cap && chosen.reachable.length > 1) {
    chosen.reachable = chosen.reachable.slice(0, -1);
    trimmed = true;
    route = (species === "pig" ? stanceRoute() : null) ?? legsRoute();
  }
  if (route && route.length > cap) route = null;
  if (trimmed) {
    base.targets = chosen.reachable.map((x) => x.plant);
    base.reachableCount = chosen.reachable.length;
    base.value = chosen.reachable.reduce((s, x) => s + PLANTS[x.plant.species].cost, 0);
  }
  if (!route) {
    base.holdReason = "route";
    base.route = null;
    base.ready = false;
    return base;
  }
  if (trimmed && base.value < minValue) {
    base.holdReason = "roi";
    base.route = null;
    base.ready = false;
    return base;
  }
  base.route = route;
  base.ready = true;
  return base;
}

/** Why the chooser picked the species it picked, in one phrase —
 *  shared by the activation log line and the progress line. */
function seedAttackSituationText(ev: SeedAttackEval): string {
  if (ev.situation === "clustered") return "clustered — one Pig frontal slam covers them together";
  if (ev.situation === "far") return "far off — only the Goat gets there in time";
  return "spread out — the Chicken is the right tool";
}

/** Live one-line ADVICE for the Seed Attack, from the same
 *  evaluation the opponent's drivers act on — for the Strategies
 *  view. Player-side autoplay is retired: on the player's side the
 *  tactic NEVER queues or launches anything; this line says what
 *  it WOULD do with the board as it stands, and the player's hands
 *  decide. (The opponent fields the same tactic for real — see
 *  driveSeedAttack.) */
export function seedAttackProgress(gs: GameState): string {
  const ev = evaluateSeedAttack(gs);
  if (!ev.enabled) return "Not running — the barn keeper can switch it on from chat.";
  let would: string;
  if (ev.ready && ev.species) {
    would = "it would launch a " + ANIMALS[ev.species].name + " at " + ev.targets.length +
      " enemy plantings (" + seedAttackSituationText(ev) + ")";
  } else if ((ev.holdReason === "saving" || ev.holdReason === "coins") && ev.species) {
    would = "it would be pooling for a " + ANIMALS[ev.species].name + " (🪙 " +
      Math.floor(gs.sides.P.coins) + "/" + ANIMALS[ev.species].cost + ")";
  } else if (ev.hunterOut) {
    would = "a hunter would already be out after the current plantings";
  } else if (ev.holdReason === "route") {
    would = "no hunt is possible — every approach to the new plantings crosses enemy range right now";
  } else if (ev.holdReason === "timing") {
    would = "no hunt is possible — the new plantings grow out of reach before any hunter could arrive";
  } else if (ev.immature > 0) {
    would = "no hunt passes its gates — it would run pressure instead, sending a Chicken when 🪙 " +
      ANIMALS.chicken.cost + " is in hand";
  } else {
    would = "it would run pressure, sending a Chicken down the bottom lane when 🪙 " +
      ANIMALS.chicken.cost + " is in hand";
  }
  return "Seed Attack: advice only — it never queues or launches for you: " + would + ".";
}

/** THE INTENT STRIP's data: what the player's coins are being
 *  pooled for RIGHT NOW — his own declared savings target (a
 *  queued upgrade the pool can't yet cover), or null when nothing
 *  is being saved for. The strip reflects ONLY the player's own
 *  queue: player-side autoplay is retired, so no tactic pooling
 *  is ever shown — no tactic is pooling. */
export interface IntentInfo {
  /** e.g. "Pitchfork upgrade (queued)" */
  label: string;
  have: number;
  target: number;
  /** Optional suffix for the strip. */
  note?: string;
}
export function currentIntent(gs: GameState, sideId: SideId = "P"): IntentInfo | null {
  if (gs.gameOver) return null;
  const side = gs.sides[sideId];
  const target = queuedUpgradeTarget(gs, sideId);
  if (target && side.coins < target.cost) {
    return {
      label: target.def.name.replace(/^\+/, "") + " upgrade (queued)",
      have: Math.floor(side.coins),
      target: target.cost,
    };
  }
  return null;
}

/** Move a queued order one step toward the head (dir -1) or away from
 *  it (dir +1). Reordering is the player's tool for unblocking a queue
 *  whose head is stuck. */
export function moveQueuedOrder(gs: GameState, sideId: SideId, index: number, dir: -1 | 1): void {
  const q = gs.sides[sideId].orderQueue;
  const j = index + dir;
  if (index < 0 || index >= q.length || j < 0 || j >= q.length) return;
  recordAction(gs, sideId, "move-order", { index, dir, order: q[index] });
  const tmp = q[index]!;
  q[index] = q[j]!;
  q[j] = tmp;
  logEvent(gs, sideId, "queue", "📋 Queue: moved " + describeOrder(tmp, gs.sides[sideId]) + " to #" + (j + 1));
}

export function removeQueuedOrder(gs: GameState, sideId: SideId, index: number): void {
  const side = gs.sides[sideId];
  const q = side.orderQueue;
  if (index < 0 || index >= q.length) return;
  recordAction(gs, sideId, "remove-order", { index, order: q[index] });
  const [gone] = q.splice(index, 1);
  if (gone) logEvent(gs, sideId, "queue", "📋 Queue: removed " + describeOrder(gone, side));
  if (gone?.kind === "upgrade") {
    side.orderQueue = q.filter((order, position) => position < index || order.kind !== "upgrade" || order.upgrade !== gone.upgrade);
  }
}

export function clearOrderQueue(gs: GameState, sideId: SideId): void {
  const q = gs.sides[sideId].orderQueue;
  if (!q.length) return;
  recordAction(gs, sideId, "clear-orders", { count: q.length });
  logEvent(gs, sideId, "queue", "📋 Queue cleared — " + q.length + " order" + (q.length === 1 ? "" : "s") + " dropped");
  gs.sides[sideId].orderQueue = [];
}

/* ============================== FARMERS ============================== */

/** Tiles already CLAIMED by a side's other farmers: the plants on their
 *  remaining water routes, their queued plant tasks, and the tiles their
 *  seed deliveries are headed to. A farmer planning a trip excludes
 *  claimed targets and picks the next-best unclaimed ones, so two
 *  farmers work in parallel instead of converging on the same plant.
 *  Claims release on their own: a finished trip clears its route, and a
 *  delivered plant leaves the route as the farmer advances. */
function claimedTiles(gs: GameState, side: Side, except: Farmer): Set<string> {
  const claimed = new Set<string>();
  for (const f2 of side.farmers) {
    if (f2 === except) continue;
    if (f2.state === "water") {
      for (const t of f2.tasks ?? []) if (t.kind === "plant") claimed.add(t.key);
      for (let i = f2.routeIdx; i < f2.route.length; i++) claimed.add(f2.route[i]!);
    }
    if (f2.state === "seed" && f2.seedJob) claimed.add(key(f2.seedJob.r, f2.seedJob.c));
  }
  void gs;
  return claimed;
}

/** With the stay-home rule on, THE farmer never takes a field job (there
 *  is only one of him now): he stays by the barn — queued repair work
 *  still happens (it's barn work), and he is already home when the bell
 *  rings — and planting/watering wait. */
function isStayHomeFarmer(side: Side): boolean {
  return side.rules.stayHome;
}

/** Manhattan distance from a tile to the side's nearest barn tile. */
export function barnDist(sideId: SideId, r: number, c: number): number {
  let best = Infinity;
  for (const t of barnTiles(sideId)) best = Math.min(best, Math.abs(t.r - r) + Math.abs(t.c - c));
  return best;
}

/** How close the closest living enemy animal is to this side's barn
 *  (Infinity when no enemy animal is on the field). */
export function closestEnemyBarnDist(gs: GameState, sideId: SideId): number {
  let best = Infinity;
  for (const a of gs.sides[other(sideId)].animals) best = Math.min(best, barnDist(sideId, a.r, a.c));
  return best;
}

/** The enemy LEASH (a posted rule, default off): while it's on, the
 *  farmer may not work farther from the barn than the closest enemy
 *  animal's distance from the barn. An enemy this close to the barn is
 *  a BREACH: after any wilting save he comes home and stays ready. */
export const LEASH_BREACH_DIST = 2;
function leashLimit(gs: GameState, sideId: SideId): number {
  return gs.sides[sideId].rules.leash ? closestEnemyBarnDist(gs, sideId) : Infinity;
}

/** How many drops the farmer loads for a water trip under the
 *  partial-bucket rule: with it OFF he only leaves when the tank can
 *  fill his bucket completely; with it ON he takes whatever is there
 *  (at least one drop). 0 = he doesn't leave. */
/** Water already in a called-home farmer's bucket counts toward departure. */
function departureLoad(_gs: GameState, f: Farmer, side: Side, rules: BarnRules): number {
  const available = Math.floor(side.water) + f.bucketDrops;
  const cap = bucketCap(side);
  return rules.partialBucket ? Math.min(cap, available) : available >= cap ? cap : 0;
}

function beginBucketFill(f: Farmer, load: number, resume: Exclude<FarmerState, "fill" | "defend">): void {
  f.fillRemaining = Math.max(0, load - f.bucketDrops);
  f.fillResume = resume;
  f.state = f.fillRemaining ? "fill" : resume;
}

/** Queue a directed watering job ahead of automatic watering. It
 *  works even when the plant is FULL: he travels there and waits beside
 *  it, watering the instant it drops a level. Returns false when the
 *  order couldn't be queued (no such farmer/plant, or already queued). */
export function injectPlantTask(gs: GameState, sideId: SideId, farmerId: number, r: number, c: number): boolean {
  const side = gs.sides[sideId];
  const f = side.farmers.find((x) => x.id === farmerId);
  const p = side.plants[key(r, c)];
  if (!f || !p || p.wateringOff) return false;
  if (!Array.isArray(f.tasks)) f.tasks = [];
  const k = key(r, c);
  if (f.tasks.some((t) => t.kind === "plant" && t.key === k)) return false;
  recordAction(gs, sideId, "water-plant", { farmerId, r, c });
  f.tasks.push({ kind: "plant", key: k, workOrder: nextFarmerWorkOrder(side) });
  logEvent(
    gs, sideId, "queue",
    "📌 Queued watering for " + PLANTS[p.species].name + " at " + coordLabel(r, c) +
      (p.drops >= 3 ? " — it's full, so he'll wait beside it and water the moment it drops a level" : ""),
  );
  return true;
}

/** Stop all automatic and directed watering of an owned plant until re-enabled. */
export function setPlantWatering(gs: GameState, sideId: SideId, r: number, c: number, enabled: boolean): boolean {
  const side = gs.sides[sideId];
  const tile = key(r, c);
  const plant = side.plants[tile];
  if (!plant) return false;
  recordAction(gs, sideId, "set-plant-watering", { r, c, enabled });
  plant.wateringOff = !enabled;
  if (!enabled) for (const farmer of side.farmers) {
    farmer.tasks = farmer.tasks.filter(task => task.kind !== "plant" || task.key !== tile);
    const remaining = farmer.route.slice(farmer.routeIdx).filter(target => target !== tile);
    farmer.route = remaining; farmer.routeIdx = 0;
    if (!remaining.length && (farmer.state === "water" || (farmer.state === "fill" && farmer.fillResume === "water"))) {
      farmer.state = "home"; farmer.fillRemaining = 0;
    }
  }
  logEvent(gs, sideId, "queue", `💧 Watering ${enabled ? "enabled" : "stopped"} for ${PLANTS[plant.species].name} at ${coordLabel(r, c)}`);
  return true;
}

/** Queue ONE repair unit into a farmer's immediate queue (the Repair
 *  button in his panel): 10 HP of barn work for 1 coin,
 *  charged when the unit starts. Presses stack. */
export function queueRepairUnit(gs: GameState, sideId: SideId, farmerId?: number): boolean {
  const side = gs.sides[sideId];
  if (side.barnHP >= side.barnMax) return false;
  const f = farmerId !== undefined ? side.farmers.find((x) => x.id === farmerId) : side.farmers[0];
  if (!f) return false;
  if (!Array.isArray(f.tasks)) f.tasks = [];
  const workOrder = gs.versus || sideId === "P" ? nextFarmerWorkOrder(side) : undefined;
  recordAction(gs, sideId, "repair-barn", { farmerId: f.id });
  f.tasks.push({ kind: "repair", workOrder });
  const n = f.tasks.filter((t) => t.kind === "repair").length;
  logEvent(
    gs, sideId, "queue",
    "🔨 Repair unit queued for your farmer (" + n + " in his queue) — " + REPAIR_HP_PER_UNIT +
      " HP for 1 coin, charged as each unit starts at the barn",
  );
  return true;
}

/** Each click adds one manual, shared-fence repair. Either side pays its own coin. */
export function queueFenceRepair(gs: GameState, sideId: SideId, farmerId: number, r: number, c: number): boolean {
  const side = gs.sides[sideId];
  const farmer = side.farmers.find(f => f.id === farmerId);
  const layout = gateLayout(gs);
  const hp = gateHpAt(gs, r, c);
  if (!farmer || !layout || hp <= 0 || hp >= layout.hp) return false;
  recordAction(gs, sideId, "repair-fence", { farmerId, r, c });
  farmer.tasks.push({ kind: "fence-repair", key: key(r, c), workOrder: nextFarmerWorkOrder(side) });
  logEvent(gs, sideId, "queue", `🔨 Fence repair queued at ${coordLabel(r, c)} — +10 HP for 1 coin, 1s beside the fence`);
  return true;
}

function nextFarmerWorkOrder(side: Side): number {
  side.farmerWorkSequence = (side.farmerWorkSequence ?? 0) + 1;
  return side.farmerWorkSequence;
}

/** Untimed tasks keep priority. Manual repairs and paid upgrades wait
 *  behind older seeds, including seed jobs from saves before ordering. */
export function seedPrecedesFarmerTask(seed: SeedJob | undefined, task: FarmerTask | undefined): boolean {
  return seed !== undefined && task?.workOrder !== undefined &&
    (seed.workOrder ?? 0) < task.workOrder;
}

type FarmerWorkEntry = { id: string; active: boolean } & (
  | { kind: "seed"; seed: SeedJob; farmer?: Farmer }
  | { kind: "task"; task: FarmerTask; farmer: Farmer }
);

export function farmerTaskIsActive(farmer: Farmer, index: number, seed?: SeedJob): boolean {
  if (index !== 0) return false;
  const head = farmer.tasks[0];
  return (head?.kind === "plant" && (farmer.state === "water" || farmer.state === "fill") && !seedPrecedesFarmerTask(seed, head)) ||
    (head?.kind === "repair" && farmer.state === "repair") ||
    (head?.kind === "fence-repair" && farmer.state === "fence-repair") ||
    (head?.kind === "upgrade" && farmer.state === "upgrade");
}

export function seedWorkId(seed: SeedJob): string {
  return seed.queueId ?? `seed-${seed.r}-${seed.c}-${seed.workOrder ?? "saved"}`;
}

export function farmerTaskId(farmer: Farmer, task: FarmerTask, index: number): string {
  const identity = task.kind === "plant" ? task.key : task.workOrder ?? `saved-${index}`;
  return task.queueId ?? `farmer-${farmer.id}-${task.kind}-${identity}`;
}

export function farmerWorkEntries(side: Side): FarmerWorkEntry[] {
  const active: FarmerWorkEntry[] = [];
  const tasks: Extract<FarmerWorkEntry, { kind: "task" }>[] = [];
  for (const farmer of side.farmers) {
    if (farmer.seedJob) active.push({ id: seedWorkId(farmer.seedJob), kind: "seed", seed: farmer.seedJob, farmer, active: true });
    farmer.tasks.forEach((task, index) => {
      const entry = { id: farmerTaskId(farmer, task, index), kind: "task" as const, task, farmer, active: farmerTaskIsActive(farmer, index, side.seedQueue[0]) };
      (entry.active ? active : tasks).push(entry);
    });
  }
  const waiting: FarmerWorkEntry[] = [];
  let taskIndex = 0;
  for (const seed of side.seedQueue) {
    while (taskIndex < tasks.length && !seedPrecedesFarmerTask(seed, tasks[taskIndex]!.task)) {
      waiting.push(tasks[taskIndex++]!);
    }
    waiting.push({ id: seedWorkId(seed), kind: "seed", seed, active: false });
  }
  return [...active, ...waiting, ...tasks.slice(taskIndex)];
}

export function moveFarmerWork(gs: GameState, sideId: SideId, id: string, direction: -1 | 1): boolean {
  const side = gs.sides[sideId];
  const waiting = farmerWorkEntries(side).filter((entry) => !entry.active);
  const index = waiting.findIndex((entry) => entry.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= waiting.length) return false;
  const entry = waiting[index]!;
  const neighbor = waiting[next]!;
  if (!canSwapFarmerWork(entry, neighbor)) return false;
  recordAction(gs, sideId, "move-farmer-work", { id, direction });
  waiting[index] = neighbor;
  waiting[next] = entry;
  for (const farmer of side.farmers) farmer.tasks = farmerTaskIsActive(farmer, 0, side.seedQueue[0]) ? farmer.tasks.slice(0, 1) : [];
  side.seedQueue = [];
  for (const item of waiting) {
    if (item.kind === "seed") {
      item.seed.queueId = item.id;
      item.seed.workOrder = nextFarmerWorkOrder(side);
      side.seedQueue.push(item.seed);
    } else {
      item.task.queueId = item.id;
      item.task.workOrder = nextFarmerWorkOrder(side);
      item.farmer.tasks.push(item.task);
    }
  }
  return true;
}

export function canSwapFarmerWork(entry: FarmerWorkEntry | undefined, neighbor: FarmerWorkEntry | undefined): boolean {
  if (!entry || !neighbor) return false;
  if (entry.kind !== "task" || neighbor.kind !== "task") return true;
  return entry.farmer === neighbor.farmer &&
    !(entry.task.kind === "upgrade" && neighbor.task.kind === "upgrade" && entry.task.upgrade === neighbor.task.upgrade);
}

function paidUpgradeEntries(side: Side, upgrade: string) {
  return side.farmers.flatMap((farmer) => farmer.tasks.flatMap((task) =>
    task.kind === "upgrade" && task.upgrade === upgrade ? [task] : []));
}

export function farmerUpgradePayment(side: Side, task: Extract<FarmerTask, { kind: "upgrade" }>): { level: number; cost: number } {
  const level = side.upg[task.upgrade as keyof Side["upg"]] + paidUpgradeEntries(side, task.upgrade).indexOf(task) + 1;
  const cost = typeof task.paidCost === "number" && Number.isFinite(task.paidCost) && task.paidCost > 0
    ? task.paidCost : upgCost(upgDef(task.upgrade), level - 1);
  return { level, cost };
}

function cancelFarmerWorkEntry(gs: GameState, sideId: SideId, entry: FarmerWorkEntry): void {
  const side = gs.sides[sideId];
  if (entry.kind === "seed") {
    refundPurchase(gs, side, PLANTS[entry.seed.species].cost);
    if (entry.farmer) entry.farmer.seedJob = null;
    else side.seedQueue.splice(side.seedQueue.indexOf(entry.seed), 1);
  } else {
    if (entry.task.kind === "upgrade") {
      refundPurchase(gs, side, farmerUpgradePayment(side, entry.task).cost);
    }
    entry.farmer.tasks.splice(entry.farmer.tasks.indexOf(entry.task), 1);
  }
  const farmer = entry.farmer;
  if (entry.active && farmer) {
    farmer.state = "home";
    farmer.repairT = 0;
    farmer.route = [];
    farmer.routeIdx = 0;
  }
}

export function cancelFarmerWork(gs: GameState, sideId: SideId, id: string): boolean {
  const side = gs.sides[sideId];
  const entries = farmerWorkEntries(side);
  const entry = entries.find((item) => item.id === id);
  if (!entry) return false;
  recordAction(gs, sideId, "cancel-farmer-work", { id });
  if (entry.kind === "task" && entry.task.kind === "upgrade") {
    const upgrade = entry.task.upgrade;
    const paid = paidUpgradeEntries(side, upgrade);
    const dependents = new Set(paid.slice(paid.indexOf(entry.task) + 1));
    for (const next of entries.reverse()) {
      if (next.kind === "task" && next.task.kind === "upgrade" && dependents.has(next.task)) cancelFarmerWorkEntry(gs, sideId, next);
    }
    side.orderQueue = side.orderQueue.filter((order) => order.kind !== "upgrade" || order.upgrade !== upgrade);
  }
  cancelFarmerWorkEntry(gs, sideId, entry);
  logEvent(gs, sideId, "queue", "Farmer job cancelled");
  return true;
}

export function clearFarmerWork(gs: GameState, sideId: SideId): void {
  const entries = farmerWorkEntries(gs.sides[sideId]);
  if (entries.length) recordAction(gs, sideId, "clear-farmer-work", { count: entries.length });
  for (const entry of entries.reverse()) cancelFarmerWorkEntry(gs, sideId, entry);
  if (entries.length > 0) logEvent(gs, sideId, "queue", "Farmer job queue cleared");
}

/** The 🔔 call-home button: he drops his current job on the spot (a
 *  carried seed goes back on the seed queue), returns to the barn at
 *  once, guards for three seconds on arrival, then tops up his bucket. His queued
 *  tasks stay queued — the bell only interrupts the job in hand. */
export function callFarmerHome(gs: GameState, sideId: SideId, farmerId: number): boolean {
  const side = gs.sides[sideId];
  const f = side.farmers.find((x) => x.id === farmerId);
  if (!f || f.state === "defend") return false;
  recordAction(gs, sideId, "call-home", { farmerId });
  interruptRepair(gs, f);
  if (f.seedJob) {
    side.seedQueue.unshift(f.seedJob);
    f.seedJob = null;
  }
  f.route = [];
  f.routeIdx = 0;
  f.bellHome = true;
  delete f.bellGuardUntil;
  f.state = "home";
  logEvent(gs, sideId, "barn", "🔔 You rang the barn bell — your farmer comes home, guards for 3 seconds, then refills and resumes work");
  return true;
}

/** The AI barn's emergency line: below this HP, repair is the AI
 *  farmer's ONLY job besides fighting (see the emergency rule in
 *  farmerTick/farmerDepart). */
export const AI_EMERGENCY_HP = 50;

/** BARN THREAT EVALUATION — the AI farmer's defense/recall logic as
 *  one named evaluation (the player's formalization, 2026-12-05;
 *  library tactic "Barn Threat Evaluation"). It replaced the
 *  blanket any-animal recall and the fixed thresholds wherever
 *  they conflicted; the emergency rule below survives as its
 *  limiting case.
 *
 *  THREAT SCORE: for each enemy animal, an ETA to the barn —
 *  straight-line (Manhattan) tiles to a biting position at its
 *  species' pace, routes unknown. The farmer's RETURN DEADLINE is
 *  the earliest ETA minus the time he needs to KILL that animal
 *  (its HP at his pitchfork rate): miss the deadline and the barn
 *  eats free hits while he is still travelling or still fighting.
 *
 *  THE TRADE: a field job is taken only if (a) its round trip fits
 *  inside the return deadline, AND (b) its VALUE beats the barn
 *  damage the same absence would absorb, priced at repair cost
 *  (🪙 1 per 10 HP). Job values are the game's discrete prices:
 *  a wilting save is worth the plant's replacement (🪙 10, plus a
 *  Coinflower's production over the saved window), a top-up ~🪙 2
 *  of efficiency, a seed run its species' expected value.
 *
 *  TIER 2 (the dial, THREAT_TIER2): ETAs are adjusted for the time
 *  an attacker will spend fighting the plant it is currently
 *  chewing, and each deadline is weighted by that attacker's own
 *  kill time. With the dial off, ETAs are raw distance and the
 *  kill time is a flat allowance.
 *
 *  EMERGENCY (the limiting case): below AI_EMERGENCY_HP the price
 *  of damage is effectively infinite — no job trades, ever; the
 *  farmer repairs or fights, nothing else. */
export const THREAT_TIER2 = true;
const THREAT_FLAT_KILL_TICKS = 12;

function threatEta(gs: GameState, sideId: SideId, a: Animal): number {
  const def = ANIMALS[a.species];
  let eta = Math.max(0, barnDist(sideId, a.r, a.c) - 1) * def.moveEvery;
  if (THREAT_TIER2 && a.fightingKey) {
    const p = gs.sides[sideId].plants[a.fightingKey];
    if (p) eta += Math.ceil(p.hp / Math.max(1, def.plantDmg)) * ATTACK_PERIOD;
  }
  return eta;
}

function threatKillTicks(gs: GameState, sideId: SideId, a: Animal): number {
  if (!THREAT_TIER2) return THREAT_FLAT_KILL_TICKS;
  return Math.ceil(a.hp / Math.max(1, farmerDefenseDmg(gs.sides[sideId]))) * ATTACK_PERIOD;
}

/** The evaluation's headline numbers for a side, in ticks from now:
 *  the earliest attacker's ETA, and the return deadline (earliest
 *  ETA minus that attacker's kill time). Both Infinity when no
 *  enemy animal is on the field. */
export function aiThreatEval(gs: GameState, sideId: SideId): { eta: number; deadline: number } {
  const foe = gs.sides[other(sideId)];
  let eta = Infinity;
  let deadline = Infinity;
  for (const a of foe.animals) {
    const e = threatEta(gs, sideId, a);
    eta = Math.min(eta, e);
    deadline = Math.min(deadline, e - threatKillTicks(gs, sideId, a));
  }
  return { eta, deadline };
}

/** The trade, for the AI farmer: may he take a field job whose
 *  round trip lasts `durationTicks` and is worth `value` coins?
 *  Always yes with no threat on the field; never in the emergency;
 *  otherwise both gates — the trip fits inside the return deadline,
 *  and the value beats the damage the absence would absorb (free
 *  bites after each attacker's ETA, at its bite, priced 🪙 1 per
 *  10 HP of repair). */
function aiJobAllowed(gs: GameState, f: Farmer, durationTicks: number, value: number): boolean {
  if (gs.versus || f.side !== "E") return true;
  const side = gs.sides[f.side];
  if (side.barnHP < AI_EMERGENCY_HP) return false;
  const foe = gs.sides[other(f.side)];
  if (foe.animals.length === 0) return true;
  const { deadline } = aiThreatEval(gs, f.side);
  if (durationTicks > deadline) return false;
  let dmgHp = 0;
  for (const a of foe.animals) {
    const eta = threatEta(gs, f.side, a);
    const freeBites = Math.max(0, Math.ceil((durationTicks - eta) / ATTACK_PERIOD));
    dmgHp += freeBites * ANIMALS[a.species].plantDmg;
  }
  return value > dmgHp / 10;
}

/** What a watering visit to one plant is worth, in coins — the
 *  trade's price list. A wilting save (1 drop) is the plant's
 *  replacement cost; a Coinflower adds the production the save
 *  keeps running. A top-up (2 drops) is worth the efficiency it
 *  restores over the window until the next drain. */
function waterVisitValue(p: Plant): number {
  if (p.drops <= 1) return 10 + (p.species === "coin" ? 4 : 0);
  if (p.drops === 2) return 2;
  return 0;
}

/** What a seed run is worth, in coins, by species — the planting's
 *  expected value: a Coinflower is a producing asset, a Bramble a
 *  defensive one, the shooters in between. */
function seedRunValue(species: PlantId): number {
  return species === "coin" ? 8 : species === "bramble" ? 6 : 5;
}

function startFarmerRepair(f: Farmer): void {
  f.state = "repair";
  f.repairT = 0;
  f.bellHome = false;
}

function interruptRepair(gs: GameState, farmer: Farmer): void {
  const task = farmer.tasks[0];
  if (farmer.state !== "repair" || task?.kind !== "repair" || !task.started) return;
  farmer.tasks.shift();
  logEvent(gs, farmer.side, "barn", `🔨 Repair interrupted after ${farmer.repairT}s — HP restored so far kept, coin spent`);
  farmer.repairT = 0;
}

/** Replan automatic field work from the farmer's current position. Seeds
 * are always carried; scarce water is shared between endangered plants
 * before optional top-ups. Explicit jobs, defense and the bell still win. */
function planFieldWork(gs: GameState, f: Farmer): boolean {
  const side = gs.sides[f.side];
  const limit = leashLimit(gs, f.side);
  if (side.rules.stayHome || limit <= LEASH_BREACH_DIST || f.tasks.length) return false;
  const claimed = claimedTiles(gs, side, f);
  const blocked = new Set(gateBlockedTiles(gs));
  for (const tile of barnTiles(other(f.side))) blocked.add(key(tile.r, tile.c));
  const distances = new Map<string, number>([[key(f.r, f.c), 0]]);
  const queue = [{ r: f.r, c: f.c }];
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i]!;
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const r = from.r + dr, c = from.c + dc, k = key(r, c);
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS || blocked.has(k) || distances.has(k)) continue;
      distances.set(k, distances.get(key(from.r, from.c))! + 1);
      queue.push({ r, c });
    }
  }
  const steps = (target: { r: number; c: number }) => Math.min(...[
    [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1],
  ].map(([dr, dc]) => distances.get(key(target.r + dr!, target.c + dc!)) ?? Infinity));
  const tpt = farmerTicksPerTile(side);
  const allowed = (target: { r: number; c: number }, n: number, value: number) =>
    Number.isFinite(n) && aiJobAllowed(gs, f, (n + Math.max(0, barnDist(f.side, target.r, target.c) - 1)) * tpt + 2, value);
  const plants = Object.values(side.plants).filter(p => !p.wateringOff && p.drops < 3 && !claimed.has(key(p.r, p.c)))
    .map(p => ({ p, steps: steps(p), deadline: p.drops * plantDrain(p) - p.drainT }))
    .filter(item => (item.p.drops <= 1 || barnDist(f.side, item.p.r, item.p.c) <= limit)
      && allowed(item.p, item.steps, waterVisitValue(item.p)));
  plants.sort((a, b) => Number(b.p.drops <= 1) - Number(a.p.drops <= 1)
    || (a.p.drops <= 1 && b.p.drops <= 1 ? a.deadline - b.deadline : 0)
    || a.steps - b.steps);
  const water = plants[0];
  const seeds = [f.seedJob, ...side.seedQueue].filter((seed): seed is SeedJob => !!seed)
    .map(seed => ({ seed, steps: steps(seed) }))
    .filter(item => !claimed.has(key(item.seed.r, item.seed.c)) && !plantAt(gs, item.seed.r, item.seed.c)
      && barnDist(f.side, item.seed.r, item.seed.c) <= limit && allowed(item.seed, item.steps, seedRunValue(item.seed.species)))
    .sort((a, b) => a.steps - b.steps);
  const seed = seeds[0];
  const previousSeed = f.seedJob;
  const previousWater = f.state === "water" ? f.route[f.routeIdx] : undefined;
  const announcePriority = (reason: string) => { f.priorityChange = { tick: gs.tick, reason }; };
  const releaseSeed = () => {
    if (f.seedJob) side.seedQueue.unshift(f.seedJob);
    f.seedJob = null;
  };
  // One adjacent planting costs no walking. Take it en route only when
  // it cannot consume the time needed to save the urgent plant.
  const urgent = water && water.p.drops <= 1;
  const quickSeed = seed?.steps === 0 && water && water.steps > 0 && water.deadline > water.steps * tpt + 3;
  if (urgent && f.bucketDrops <= 0 && side.water >= 1 && !isOwnBarn(f.side, f.r, f.c) && !quickSeed) {
    if (previousSeed) announcePriority("Refill first to save thirsty plants");
    releaseSeed();
    f.state = "home";
    return true;
  }
  if (water && f.bucketDrops > 0 && !(quickSeed || (!urgent && seed && seed.steps <= water.steps))) {
    const target = key(water.p.r, water.p.c);
    if (previousSeed || (previousWater && previousWater !== target)) announcePriority(`${urgent ? "Thirsty plant first" : "Closer watering stop"} · ${coordLabel(water.p.r, water.p.c)}`);
    releaseSeed();
    f.route = [target];
    f.routeIdx = 0;
    f.state = "water";
    return true;
  }
  if (seed) {
    if (f.seedJob !== seed.seed) {
      if (previousSeed || side.seedQueue.indexOf(seed.seed) > 0 || quickSeed) announcePriority(`Nearby planting first · ${coordLabel(seed.seed.r, seed.seed.c)}`);
      releaseSeed();
      side.seedQueue.splice(side.seedQueue.indexOf(seed.seed), 1);
      f.seedJob = seed.seed;
    }
    f.state = "seed";
    return true;
  }
  return false;
}

function farmerDepart(gs: GameState, f: Farmer): void {
  const side = gs.sides[f.side];
  const rules = side.rules;
  f.policyUsed = rules.watering;
  if (!Array.isArray(f.tasks)) f.tasks = [];
  const claimed = claimedTiles(gs, side, f);
  const stayHome = isStayHomeFarmer(side);
  const limit = leashLimit(gs, f.side);
  const breach = limit <= LEASH_BREACH_DIST;
  const playerControlled = gs.versus === true || f.side === "P";

  // The auto-repair posted rule: below its threshold he queues ONE
  // repair unit for himself (it re-queues only after that unit is
  // done, so the queue never floods). During a leash breach he stays
  // ready instead — no fresh repair work.
  if (
    !playerControlled &&
    rules.autoRepairPct > 0 &&
    side.barnHP < side.barnMax &&
    side.barnHP < (side.barnMax * rules.autoRepairPct) / 100 &&
    !breach &&
    !f.tasks.some((t) => t.kind === "repair")
  ) {
    f.tasks.push({ kind: "repair" });
  }

  // The AI REPAIR DISCIPLINE (the player's live-play gap,
  // 2026-12-05: the enemy AI was not prioritizing barn repair —
  // its barn sat damaged while cheap repair went unused). The AI
  // farmer-policy default, in the Barn Rules style: "If the barn
  // is hurt and no plant is wilting, the farmer repairs the barn."
  // Repair ranks just below a wilting save (a plant at ≤ 1 drop is
  // about to die and preempts new repair work) and above
  // discretionary trips, because barn HP is the win condition and
  // repair is the cheapest HP in the game (🪙 1 per 10 HP, plus
  // farmer time). It binds AI sides only — seat E, the opponent,
  // which is also the only seat runOpponentLoadout ever drives:
  // the player's farmer takes queued work first unless the posted rule
  // above gives repair priority over seed deliveries. One unit at a time, so
  // the queue never floods; while damage remains, a later
  // departure queues the next unit.
  // The wilting exception, evaluated through the TRADE (see
  // aiJobAllowed): a wilting plant blocks repair only when its
  // save is a job the farmer may actually take right now — the
  // round trip fits the return deadline and the save's value beats
  // the damage priced at repair cost. In the emergency the
  // exception lapses entirely (the price of damage is infinite),
  // and a save the trade refuses does not get to veto repair
  // either: repairing is the best use of a wait he cannot spend
  // in the field.
  let wiltingBlocksRepair = false;
  if (!playerControlled && side.barnHP >= AI_EMERGENCY_HP) {
    const tpt = farmerTicksPerTile(side);
    wiltingBlocksRepair = Object.values(side.plants).some((p) => {
      if (p.wateringOff || p.drops > 1) return false;
      const trip = 2 * Math.max(0, barnDist(f.side, p.r, p.c) - 1) * tpt + 2;
      return aiJobAllowed(gs, f, trip, waterVisitValue(p));
    });
  }
  if (!playerControlled && side.barnHP < side.barnMax && !breach && !wiltingBlocksRepair) {
    const repairIndex = f.tasks.findIndex((task) => task.kind === "repair");
    if (side.barnHP < AI_EMERGENCY_HP) {
      if (repairIndex === -1) f.tasks.unshift({ kind: "repair" });
      else if (repairIndex > 0) f.tasks.unshift(f.tasks.splice(repairIndex, 1)[0]!);
    } else if (repairIndex === -1) {
      f.tasks.push({ kind: "repair" });
    }
  }

  // 1) Serve directed work in order, including paid seed deliveries.
  while (f.tasks.length) {
    const head = f.tasks[0]!;
    if (seedPrecedesFarmerTask(side.seedQueue[0], head)) break;
    if (head.kind === "upgrade") {
      f.state = "upgrade";
      f.bellHome = false;
      return;
    }
    if (head.kind === "fence-repair") {
      const tile = parseTileKeyStrict(head.key);
      const layout = gateLayout(gs);
      if (!tile || !layout || !gateStandingAt(gs, tile.r, tile.c) || gateHpAt(gs, tile.r, tile.c) >= layout.hp) {
        f.tasks.shift(); continue;
      }
      f.state = "fence-repair";
      f.bellHome = false;
      return;
    }
    if (head.kind === "repair") {
      if (side.barnHP >= side.barnMax) {
        f.tasks.shift(); // nothing to fix — the unit is moot, no charge
        continue;
      }
      startFarmerRepair(f);
      return;
    }
    const tp = side.plants[head.key];
    if (!tp || tp.wateringOff) {
      f.tasks.shift(); // the plant is gone — the order is moot
      continue;
    }
    if (stayHome) break; // he never heads out; the task waits
    const load = departureLoad(gs, f, side, rules);
    if (load <= 0) break; // no water to carry yet — the task waits; policy jobs below may still run
    const route = [head.key, ...buildRoute(gs, side, rules.watering, load, claimed).filter((k) => k !== head.key)];
    f.route = route;
    f.routeIdx = 0;
    beginBucketFill(f, load, "water");
    f.bellHome = false;
    return;
  }

  if (planFieldWork(gs, f)) { f.bellHome = false; return; }

  // 2) Policy jobs: seed deliveries, repair, then watering.
  //    Every AI departure passes the Barn Threat Evaluation's TRADE
  //    (aiJobAllowed): the round trip must fit inside the return
  //    deadline and the job's value must beat the damage the
  //    absence would absorb. A refused seed run falls through to
  //    watering — a shorter, more valuable job may still fit.
  if (!stayHome && !breach) {
    const next = side.seedQueue[0];
    if (next && !claimed.has(key(next.r, next.c)) && barnDist(f.side, next.r, next.c) <= limit) {
      const trip = 2 * Math.max(0, barnDist(f.side, next.r, next.c) - 1) * farmerTicksPerTile(side) + 4;
      if (aiJobAllowed(gs, f, trip, seedRunValue(next.species))) {
        f.seedJob = side.seedQueue.shift() ?? null;
        f.state = "seed";
        f.bellHome = false;
        return;
      }
    }
  }

  if (!stayHome) {
    const load = departureLoad(gs, f, side, rules);
    if (load > 0) {
      let route = buildRoute(gs, side, rules.watering, load, claimed);
      if (limit < Infinity) {
        // The leash trims the route: nothing beyond the closest enemy,
        // except a wilting plant (1 drop) — saving it always overrides.
        route = route.filter((k) => {
          const p = side.plants[k];
          return p !== undefined && (p.drops <= 1 || barnDist(f.side, p.r, p.c) <= limit);
        });
      }
      if (route.length) {
        // The trade, on the whole route: its duration is the legs
        // (out, plant to plant, home) at his pace plus service
        // time; its value is the sum of the visits' values.
        const tpt = farmerTicksPerTile(side);
        let tiles = 0;
        let prev = barnDoor(f.side);
        let value = 0;
        for (const k of route) {
          const p = side.plants[k]!;
          tiles += Math.max(0, dist(prev, p) - 1);
          prev = p;
          value += waterVisitValue(p);
        }
        tiles += Math.max(0, barnDist(f.side, prev.r, prev.c) - 1);
        const duration = tiles * tpt + 2 * route.length;
        if (aiJobAllowed(gs, f, duration, value)) {
          f.route = route;
          f.routeIdx = 0;
          beginBucketFill(f, load, "water");
          f.bellHome = false;
          return;
        }
      }
    }
  }
  f.state = "idle";
}

/* ---------- barn defense ----------
   The farmer defends his barn in two stages — APPROACH and ATTACK:
   - APPROACH: any enemy animal or enemy plant within Chebyshev
     distance 1 of any of the barn's tiles rings the barn bell. What
     he does then follows his side's Barn Rules (the bell rule: drop
     everything vs finish the job in hand). He comes home and
     POSITIONS against the nearest intruder — but he does not strike
     it. An animal that hasn't hit the barn yet is never his target,
     even standing right beside him; an animal chewing a plant near
     the barn is likewise left alone (he is peaceful until provoked,
     at the barn just as in the field).
   - ATTACK: the moment an animal lands its first bite ON THE BARN
     (Animal.hitBarn), it becomes a legal target until it is dead or
     gone, and the farmer — already positioned — fights it where it
     stands. The mark PERSISTS: a marked animal stays the farmer's
     target until it dies, even if it leaves the ring to chew plants
     nearby — he follows it and keeps fighting it there (defenseThreats
     below carries marked animals wherever they are; the ring only
     gates UNMARKED intruders). Enemy PLANTS standing in the ring stay
     clearable as before (a plant in the ring is an intrusion, not an
     approach).
   Away from the barn he is peaceful: he never fights anything out in
   the field, however close it passes. Defense damage is tuned to the
   barn threshold (verified in sim/balance.ts): there is only ONE
   farmer now, so the base pitchfork damage was retuned (20 → 40 —
   the same total DPS the old pair of farmers dealt). The approach/
   attack split costs the barn one free bite per attacker — the
   siege line was re-measured under this rule and is reported in
   DATA-PLAN.md. And while he defends, no seeds move and no plants
   get watered. */
export const FARMER_DEFENSE_DMG = 40;
/** Ticks between an animal's bites once it is chewing on a barn — the
 *  shared attack beat, like every other attack in the game. */
export const BARN_BITE_CD = ATTACK_PERIOD;

/** The in-passing barn bite: an animal whose route takes it BESIDE
 *  the enemy barn on its way somewhere else does not always walk
 *  past — each step it takes while standing next to the barn, it
 *  has this chance of stopping to bite the barn instead of
 *  continuing its route. Once it stops, it stays and keeps biting
 *  (the ordinary barn behavior), which is also what marks it for
 *  the defending farmer — barn hits, and therefore farmer aggro,
 *  happen organically when routes pass the barn, not only when a
 *  route ends there. Rolled once per step taken while adjacent
 *  (gated on the step tick), so a pass along the barn's long side
 *  (~3 steps adjacent) turns aside a bit over half the time and a
 *  corner clip (~1 step) about a quarter of the time. */
export const BARN_PASS_BITE_CHANCE = 1;

export function inDefenseZone(sideId: SideId, r: number, c: number): boolean {
  for (const t of barnTiles(sideId)) {
    if (Math.max(Math.abs(t.r - r), Math.abs(t.c - c)) <= 1) return true;
  }
  return false;
}

/** The barn's defense ring as board tile keys: every non-barn tile inside
 *  the defense zone — the perimeter within which the farmer is alerted.
 *  Drawn on the board when the barn is selected, so the player can see
 *  exactly where the bell's reach ends. */
export function defenseRingTiles(sideId: SideId): string[] {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      if (inDefenseZone(sideId, r, c)) out.push(key(r, c));
    }
  }
  return out;
}

type Threat = { kind: "animal"; a: Animal } | { kind: "plant"; p: Plant };

function defenseThreats(gs: GameState, sideId: SideId): Threat[] {
  const foe = gs.sides[other(sideId)];
  const out: Threat[] = [];
  for (const a of foe.animals) {
    // A MARKED animal (hitBarn — it has bitten this barn) is a threat
    // WHEREVER it stands: the farmer keeps it as his target until it
    // is dead, following it if it moves off to eat plants nearby.
    // Unmarked animals only register inside the ring.
    if (a.hitBarn === true || inDefenseZone(sideId, a.r, a.c)) out.push({ kind: "animal", a });
  }
  for (const k of Object.keys(foe.plants)) {
    const p = foe.plants[k]!;
    if (inDefenseZone(sideId, p.r, p.c)) out.push({ kind: "plant", p });
  }
  return out;
}

function farmerTick(gs: GameState, f: Farmer, notify: Notify): void {
  const side = gs.sides[f.side];
  if (f.bellHome && isOwnBarn(f.side, f.r, f.c) && f.bellGuardUntil === undefined) {
    f.bellGuardUntil = gs.tick + BELL_GUARD_SECONDS;
  }
  if (typeof f.moveCd !== "number") f.moveCd = 0; // saves from before the pace change
  if (typeof f.defCd !== "number") f.defCd = 0; // saves from before barn defense
  if (f.defCd > 0) f.defCd--;

  // Barn defense: a threat in the ring around the barn rings the BELL.
  // What a farmer does then is one of his side's Barn Rules:
  //  - bell "drop":   he drops his job on the spot and comes home.
  //  - bell "finish": a farmer out on a seed/water job finishes that job
  //    first; everyone else (idle, heading home, repairing) answers now.
  // Answering the bell is the APPROACH stage: he comes home and
  // positions against the nearest intruder. The ATTACK stage needs a
  // provocation — an animal becomes a legal target only once it has
  // landed a bite on the barn itself (plants standing in the ring
  // stay clearable intrusions, as before). A legal target stays
  // legal: once marked, an animal is hunted until it is dead, even
  // outside the ring — defenseThreats carries it from anywhere.
  const threats = defenseThreats(gs, f.side);
  const attackTargets = threats.filter((t) => t.kind === "plant" || t.a.hitBarn === true);
  const busyOnJob = f.state === "seed" || f.state === "water";
  const mustDefend = threats.length > 0 && (f.state === "defend" || side.rules.bell === "drop" || !busyOnJob);
  if (mustDefend) {
    if (f.state !== "defend") {
      interruptRepair(gs, f);
      if (f.seedJob) {
        side.seedQueue.unshift(f.seedJob);
        f.seedJob = null;
      }
      f.route = [];
      f.routeIdx = 0;
      // His queued tasks survive the interruption — he resumes them
      // when the fighting is done.
      f.state = "defend";
    }
    // Strike the nearest ATTACK target when one exists; otherwise
    // position against the nearest approaching animal.
    const pool = attackTargets.length > 0 ? attackTargets : threats;
    let best: Threat | null = null;
    let bestD = Infinity;
    for (const t of pool) {
      const pos = t.kind === "animal" ? t.a : t.p;
      const d = dist(f, pos);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    const target = best!.kind === "animal" ? best!.a : best!.p;
    const guard = barnTiles(f.side).sort((a, b) => dist(a, target) - dist(b, target) || dist(f, a) - dist(f, b))[0]!;
    if (attackTargets.length === 0) {
      // Prepare INSIDE the barn at its nearest tile, including corners.
      // He still waits for the animal's first barn hit before striking.
      farmerStep(gs, f, guard);
      return;
    }
    // A farmer inside the barn can defend its diagonal corners too.
    // Field pursuit keeps ordinary orthogonal melee range.
    const defendingCorner = best!.kind === "animal" && isOwnBarn(f.side, f.r, f.c)
      && Math.max(Math.abs(f.r - target.r), Math.abs(f.c - target.c)) <= 1;
    if (bestD <= 1 || defendingCorner) {
      if (f.defCd <= 0) {
        f.defCd = ATTACK_PERIOD; // the shared beat, like every attack
        // Record the pitchfork hit as an attack fx on the TARGET's tile
        // (plus a lunge in the render layer) — a melee strike, never a
        // projectile.
        f.fxTiles = [key(target.r, target.c)];
        f.fxT = 2;
        if (best!.kind === "animal") damageAnimal(gs, best!.a, farmerDefenseDmg(side), null, "killed by a defending farmer");
        else damagePlant(gs, best!.p, farmerDefenseDmg(side), undefined, "killed by a defending farmer");
      }
    } else {
      farmerStep(gs, f, best!.kind === "animal" && inDefenseZone(f.side, target.r, target.c) ? guard : target);
    }
    return;
  }
  if (f.bellHome && f.bellGuardUntil !== undefined) {
    if (gs.tick < f.bellGuardUntil) { f.state = "defend"; return; }
    f.bellHome = false;
    delete f.bellGuardUntil;
  }
  if (f.state === "defend") f.state = "home";

  // The enemy LEASH (posted rule): a policy job that would keep him
  // beyond the closest enemy's distance from the barn is abandoned on
  // the spot — he heads back inside the leash. Two exceptions: a
  // wilting plant (1 drop) is always worth the trip, and his queued
  // tasks are YOUR orders, not the policy's — the leash never cancels
  // those. Under a breach (enemy within LEASH_BREACH_DIST of the barn)
  // every policy job is abandoned: he comes home and stays ready.
  {
    const limit = leashLimit(gs, f.side);
    if (limit < Infinity && (f.state === "seed" || f.state === "water")) {
      const breach = limit <= LEASH_BREACH_DIST;
      const servingTask = f.state === "water" && farmerTaskIsActive(f, 0, side.seedQueue[0]);
      if (!servingTask) {
        let abandon = false;
        // ARRIVAL BEATS RECALL: a farmer already standing beside
        // his job's target SERVES it before any recall is heard.
        // The leash's limit moves with the closest enemy animal,
        // and an animal chewing beside the very plant he came to
        // water tightens the limit on the spot — evaluated before
        // service, the recall fired on his arrival tick, every
        // tick, so he crossed the field, turned around at the
        // plant, and came home unwatered, forever (the player's
        // live report, 2026-12-05: the farmer pacing back and
        // forth through the destroyed gate section, the plant at
        // 2 drops the whole time). Service is one tick; the leash
        // re-evaluates next tick, against the NEXT target — he
        // still never lingers beyond the enemy.
        let atWork = false;
        if (f.state === "seed" && f.seedJob) {
          abandon = breach || barnDist(f.side, f.seedJob.r, f.seedJob.c) > limit;
          atWork = dist(f, f.seedJob) <= 1;
        } else if (f.state === "water") {
          for (let i = f.routeIdx; i < f.route.length; i++) {
            const tp = side.plants[f.route[i]!];
            if (tp && tp.drops < 3) {
              if (tp.drops > 1) abandon = breach || barnDist(f.side, tp.r, tp.c) > limit;
              atWork = dist(f, tp) <= 1;
              break;
            }
          }
        }
        if (atWork) abandon = false;
        if (abandon) {
          if (f.seedJob) {
            side.seedQueue.unshift(f.seedJob);
            f.seedJob = null;
          }
          f.route = [];
          f.routeIdx = 0;
          f.state = "home";
        }
      }
    }
  }

  // The AI EMERGENCY REPAIR and the threat-evaluation RECALL (the
  // player's escalation, 2026-12-05 — his last game: he spammed
  // the enemy barn under 25% and the AI farmer kept planting seeds
  // in the field — then formalized the same day as the Barn Threat
  // Evaluation, library tactic of the same name). AI sides (seat
  // E) only:
  //  - EMERGENCY REPAIR: when the barn falls below 50 HP, repair
  //    becomes the farmer's ONLY priority besides fighting: he
  //    drops everything, comes home, and repairs until the barn is
  //    out of the emergency zone — no watering trips, no seed runs,
  //    not even a wilting save. A marked animal actively hitting
  //    the barn is fought instead (the defense block above already
  //    ran and returned in that case); the moment it is dead or
  //    gone, he is back on repair. In the evaluation's terms the
  //    emergency is the limiting case: the price of damage is
  //    infinite, so nothing trades.
  //  - RECALL BY DEADLINE: a farmer out on a job is recalled the
  //    moment he can no longer be home by the RETURN DEADLINE
  //    (earliest attacker ETA minus its kill time, aiThreatEval):
  //    when his travel-home time exceeds the ticks left before
  //    the deadline, he drops the job and comes home — and at
  //    home, farmerDepart's trade refuses any new job that does
  //    not fit inside the deadline, so he repairs while he waits
  //    and is already home when the attackers arrive.
  // Abandoning works like the bell and the leash: a carried seed
  // goes back on the seed queue, the route is dropped.
  if (!gs.versus && f.side === "E" && (f.state === "seed" || f.state === "water" || f.state === "upgrade")) {
    const emergency = side.barnHP < AI_EMERGENCY_HP;
    let missedDeadline = false;
    if (!emergency && f.state !== "upgrade") {
      const { deadline } = aiThreatEval(gs, f.side);
      if (deadline < Infinity) {
        const travelHome = Math.max(0, barnDist(f.side, f.r, f.c) - 1) * farmerTicksPerTile(side);
        missedDeadline = travelHome > deadline;
      }
    }
    if (emergency || missedDeadline) {
      if (f.seedJob) {
        side.seedQueue.unshift(f.seedJob);
        f.seedJob = null;
      }
      f.route = [];
      f.routeIdx = 0;
      f.state = "home";
    }
  }

  if (isOwnBarn(f.side, f.r, f.c) && f.state !== "fill" &&
      f.bucketDrops < bucketCap(side) && side.water >= 1) {
    beginBucketFill(f, Math.min(bucketCap(side), f.bucketDrops + Math.floor(side.water)), f.state);
    return;
  }

  if (!isOwnBarn(f.side, f.r, f.c) && !f.bellHome &&
      (f.state === "seed" || f.state === "water" || f.state === "home" || f.state === "idle")) {
    planFieldWork(gs, f);
  }

  if (f.state === "fence-repair") {
    const task = f.tasks[0];
    const target = task?.kind === "fence-repair" ? parseTileKeyStrict(task.key) : null;
    const layout = gateLayout(gs);
    if (!target || !layout || !gateStandingAt(gs, target.r, target.c) || gateHpAt(gs, target.r, target.c) >= layout.hp) {
      if (task?.kind === "fence-repair") f.tasks.shift();
      f.state = f.tasks[0]?.kind === "fence-repair" ? "fence-repair" : "home";
      return;
    }
    if (dist(f, target) > 1) {
      const blocked = new Set(gateBlockedTiles(gs));
      for (const tile of barnTiles(other(f.side))) blocked.add(key(tile.r, tile.c));
      const approaches = [{ r: target.r - 1, c: target.c }, { r: target.r + 1, c: target.c },
        { r: target.r, c: target.c - 1 }, { r: target.r, c: target.c + 1 }]
        .filter(tile => tile.r >= 0 && tile.r < ROWS && tile.c >= 0 && tile.c < COLS && !blocked.has(key(tile.r, tile.c)))
        .map(tile => ({ tile, route: bfsRoute([key(f.r, f.c)], key(tile.r, tile.c), blocked) }))
        .filter(item => item.route).sort((a, b) => a.route!.length - b.route!.length);
      if (approaches[0]) farmerStep(gs, f, approaches[0].tile);
      return;
    }
    if (side.coins < 1) return;
    const index = gateIndex(layout, target.r, target.c);
    const restored = Math.min(10, layout.hp - gs.gateHp[index]!);
    spendCoins(gs, side, "repairs", 1);
    gs.gateHp[index]! += restored;
    f.tasks.shift();
    logEvent(gs, f.side, "gate", `🔨 Fence ${coordLabel(target.r, target.c)} repaired +${restored} HP for 1 coin (${gs.gateHp[index]}/${layout.hp})`);
    if (f.tasks[0]?.kind !== "fence-repair" || seedPrecedesFarmerTask(side.seedQueue[0], f.tasks[0])) f.state = "home";
    return;
  }

  // Pay on the first work tick, then restore HP as each tick completes.
  if (f.state === "repair") {
    const atBarnEdge =
      isOwnBarn(f.side, f.r, f.c) || barnTiles(f.side).some((tile) => dist(f, tile) <= 1);
    if (!atBarnEdge) {
      farmerStep(gs, f, barnDoor(f.side));
      return;
    }
    const task = f.tasks[0];
    if (task?.kind !== "repair") {
      f.state = "idle";
      return;
    }
    if (side.barnHP >= side.barnMax) {
      f.tasks.shift();
      f.repairT = 0;
      f.state = "idle";
      return;
    }
    if (!task.started) {
      if (side.coins < 1) return;
      spendCoins(gs, side, "repairs", 1);
      task.started = true;
      f.repairT = 0; // Older saves may have progress from an unpaid unit.
    }
    const rate = REPAIR_HP_PER_UNIT / REPAIR_TICKS_PER_UNIT;
    const healed = Math.min(rate, side.barnMax - side.barnHP);
    side.barnHP += healed;
    f.repairT++;
    if (f.repairT >= REPAIR_TICKS_PER_UNIT || side.barnHP >= side.barnMax) {
      const restored = (f.repairT - 1) * rate + healed;
      f.tasks.shift();
      f.repairT = 0;
      logEvent(gs, f.side, "barn", `🔨 A farmer finished a repair unit — barn +${restored} HP for 1 coin (${side.barnHP}/${side.barnMax})`);
      if (f.tasks[0]?.kind !== "repair" || side.barnHP >= side.barnMax ||
          seedPrecedesFarmerTask(side.seedQueue[0], f.tasks[0])) {
        f.state = "idle";
      }
    }
    return;
  }

  if (f.state === "fill") {
    if (!isOwnBarn(f.side, f.r, f.c)) { f.state = "home"; return; }
    if ((f.fillRemaining ?? 0) > 0 && side.water >= 1 && f.bucketDrops < bucketCap(side)) {
      side.water -= 1;
      f.bucketDrops++;
      f.fillRemaining!--;
    }
    if (!f.fillRemaining || f.bucketDrops >= bucketCap(side)) {
      f.fillRemaining = 0;
      f.state = f.fillResume ?? "idle";
    }
    return;
  }

  const atBarn = isOwnBarn(f.side, f.r, f.c);
  if (atBarn && f.state !== "seed" && f.state !== "water") {
    // Keep carried drops and top up before taking the next job.
    if (f.state === "home" || f.state === "idle") {
      f.state = "idle";
      farmerDepart(gs, f);
      if (f.state === "idle") return;
    }
  }
  if (f.state === "upgrade") {
    const task = f.tasks[0];
    if (task?.kind !== "upgrade") {
      f.state = "home";
      return;
    }
    if (!atBarn) {
      farmerStep(gs, f, barnDoor(f.side));
      return;
    }
    task.progress++;
    if (task.progress >= UPGRADE_TICKS_PER_LEVEL) {
      f.tasks.shift();
      installUpgrade(gs, f.side, task.upgrade);
      f.state = "idle";
    }
    return;
  }
  if (f.state === "idle") return;

  if (f.state === "seed" && f.seedJob) {
    const t = { r: f.seedJob.r, c: f.seedJob.c };
    // Planting is done from an ADJACENT square, like every farmer
    // service (pitchfork, watering, repair): he stands beside the
    // plot and works it — a plot diagonal to him is two steps away
    // and he must close to a side first. He never has to stand ON
    // the plot (and standing on it is fine too — dist 0 serves).
    if (dist(f, t) <= 1) {
      if (!plantAt(gs, t.r, t.c)) {
        const sp = f.seedJob.species;
        side.plants[key(t.r, t.c)] = {
          side: f.side, species: sp, r: t.r, c: t.c,
          // Every plant starts life on the shared growing profile;
          // species HP arrives at maturity (see plantTick).
          hp: IMMATURE_HP, maxHp: IMMATURE_HP,
          drops: 3, age: 0, drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0, lastHit: -99, flash: 0,
          fxTiles: [], fxT: 0,
        };
        // The opponent's planting is logged by stage only — its
        // species stays hidden until maturity, in text as on the board.
        logEvent(
          gs, f.side, "planted",
          f.side === "E"
            ? "🫘 Seed planted at " + coordLabel(t.r, t.c)
            : PLANTS[sp].icon + " " + PLANTS[sp].name + " planted at " + coordLabel(t.r, t.c),
        );
        // The Mirror's ear hears the player's plantings HERE, at
        // planting time — never at order time. A queued or carried
        // seed is hidden information (symmetric both ways: the
        // player learns the enemy's targets only when they plant,
        // and the Mirror copies only planted results).
        recordAction(gs, f.side, "seed-planted", { species: sp, r: t.r, c: t.c, farmerId: f.id }, "executed");
        if (f.side === "P") recordPlayer(gs, { type: "plant", species: sp, r: t.r, c: t.c });
        // CONTESTED TILES: this tile just fell. Any seed order for
        // it — either side's, queued or already being carried — is
        // ejected (see ejectContestedTile).
        ejectContestedTile(gs, t.r, t.c, f);
      }
      f.seedJob = null;
      f.state = "home";
      return;
    }
    farmerStep(gs, f, t);
    return;
  }

  if (f.state === "water") {
    // His immediate queue first: a plant you sent him to is served
    // before the policy route — and if it's FULL he waits beside it
    // and waters the instant it drops a level (pre-positioning). The
    // task completes when the plant is back to full; if his bucket
    // runs dry mid-task he goes home, refills, and comes back to it.
    const head = f.tasks[0];
    if (head?.kind === "plant" && !seedPrecedesFarmerTask(side.seedQueue[0], head)) {
      const tp = side.plants[head.key];
      if (!tp || tp.wateringOff) {
        f.tasks.shift(); // the plant is gone — fall through to the route
      } else if (f.bucketDrops <= 0) {
        f.state = "home";
        return;
      } else if (dist(f, tp) <= 1) {
        if (tp.drops >= 3) return; // WAITING beside the full plant — literally beside it: watering is an adjacency service
        const give = Math.min(1, 3 - tp.drops, f.bucketDrops);
        tp.drops += give;
        f.bucketDrops -= give;
        (side.waterStats ??= freshWaterStats(gs.tick)).delivered += give;
        if (tp.drops >= 3) {
          f.tasks.shift();
          if (f.route[f.routeIdx] === head.key) f.routeIdx++;
        }
        if (f.bucketDrops <= 0) f.state = "home";
        return;
      } else {
        farmerStep(gs, f, tp);
        return;
      }
    }
    // The policy route: plants in order, skipping any that filled up
    // or died since the route was planned.
    let targetKey: string | null = null;
    while (f.routeIdx < f.route.length) {
      const k = f.route[f.routeIdx]!;
      const pl = side.plants[k];
      if (pl && !pl.wateringOff && pl.drops < 3 && f.bucketDrops > 0) {
        targetKey = k;
        break;
      }
      f.routeIdx++;
    }
    if (!targetKey) {
      f.state = "home";
      return;
    }
    const tp = side.plants[targetKey]!;
    if (dist(f, tp) <= 1) {
      // Watering from the adjacent square — he pours standing
      // beside the plant, never on it (see the seed job's note).
      const give = Math.min(1, 3 - tp.drops, f.bucketDrops);
      tp.drops += give;
      f.bucketDrops -= give;
      (side.waterStats ??= freshWaterStats(gs.tick)).delivered += give;
      if (tp.drops >= 3) f.routeIdx++;
      if (f.bucketDrops <= 0) f.state = "home";
      return;
    }
    farmerStep(gs, f, tp);
    return;
  }

  if (f.state === "home") {
    if (atBarn) {
      f.state = "idle";
      return;
    }
    farmerStep(gs, f, barnDoor(f.side));
    if (f.bellHome && isOwnBarn(f.side, f.r, f.c)) {
      f.bellGuardUntil = gs.tick + BELL_GUARD_SECONDS;
      f.state = "defend";
    }
    return;
  }
  void notify;
}

export function farmerRouteTiles(gs: GameState, f: Farmer): string[] {
  const tiles: string[] = [];
  let cur = { r: f.r, c: f.c };
  const leg = (to: { r: number; c: number }) => {
    const p = { r: cur.r, c: cur.c };
    let guard = 0;
    while ((p.r !== to.r || p.c !== to.c) && guard++ < 120) {
      if (p.r !== to.r) p.r += Math.sign(to.r - p.r);
      else p.c += Math.sign(to.c - p.c);
      tiles.push(key(p.r, p.c));
    }
    cur = { r: to.r, c: to.c };
  };
  if (f.state === "seed" && f.seedJob) leg(f.seedJob);
  if (f.state === "fence-repair" && f.tasks[0]?.kind === "fence-repair") {
    const target = parseTileKeyStrict(f.tasks[0].key);
    if (target) leg(target);
  }
  if (f.state === "water") {
    const side = gs.sides[f.side];
    const head = f.tasks[0];
    if (head?.kind === "plant" && side.plants[head.key]) leg(side.plants[head.key]!);
    for (let i = f.routeIdx; i < f.route.length; i++) {
      const pl = side.plants[f.route[i]!];
      if (pl) leg(pl);
    }
  }
  leg(barnDoor(f.side));
  return tiles;
}

export function farmerETA(gs: GameState, f: Farmer): number {
  return Math.ceil(farmerRouteTiles(gs, f).length * farmerTicksPerTile(gs.sides[f.side]));
}

/* ============================== ANIMALS & PLANTS ============================== */

function damagePlant(gs: GameState, plant: Plant, dmg: number, attacker?: Animal, cause?: string): void {
  plant.hp -= dmg;
  plant.lastHit = gs.tick;
  plant.flash = 1;
  if (plant.hp <= 0) {
    delete gs.sides[plant.side].plants[key(plant.r, plant.c)];
    // Shared text names the plant through plantLogName: an opponent's
    // plant that dies while growing is mourned as a Seed / Sprout /
    // Bud — its species is never revealed, even by its death.
    if (cause === "thirst") {
      logEvent(
        gs, plant.side, "water",
        "💧 " + plantLogName(plant) + " at " + coordLabel(plant.r, plant.c) +
          " DIED OF THIRST — its drops hit 0 (it drinks a drop every " + plantDrain(plant) +
          " seconds). No farmer got water to it in time.",
      );
    } else {
      logEvent(
        gs, plant.side, "death-plant",
        plantLogName(plant) + " at " + coordLabel(plant.r, plant.c) + " was destroyed" + (cause ? " — " + cause : ""),
      );
    }
  }
  // Bramble thorns: a mature Bramble never attacks, but anything that bites
  // it takes heavy thorn damage back, scaled by the Bramble's water level
  // ONLY — thorn damage is deliberately NOT soil-scaled. Soil scales each
  // plant's EFFECTIVE POWER once, through the attributes that constitute
  // that power: for the Bramble, HP is the output currency (its lifetime
  // thorn output is thorns-per-bite × bites survived), so HP alone carries
  // the multiplier — scaling thorns too compounded it (measured in
  // sim/terrain.ts §8's harness: fertile lifetime output ×1.56, arid
  // ×0.49, against the ×1.30 / ×0.70 targets).
  if (attacker && plant.species === "bramble" && stageOf(plant) === "mature") {
    const thorns = plantThornDamage(plant);
    if (thorns > 0) damageAnimal(gs, attacker, thorns, plant);
  }
}

/** One plant shooting another (plant-vs-plant, plantTick's second
 *  target class). The victim takes the shot; the kill is credited
 *  to the shooter and logged with the shooter named (a shooter is
 *  mature by definition, so its species is public information).
 *  THORNS ARE CONTACT-ONLY: a Bramble's thorn retaliation triggers
 *  only when the attacker is in contact — an animal biting it, or
 *  a plant attacking from an ADJACENT tile (dist ≤ 1). A Pod
 *  Shooter plinking a Bramble from range 2 takes ZERO thorn
 *  damage: range is the Bramble's counter, and that asymmetry is
 *  the design. (The animal path is contact by construction — bites
 *  and slams are adjacency — so damagePlant's thorn branch already
 *  obeys the rule; this helper is where the rule binds plants.)
 *  A dying Bramble's thorns still answer a contact shot, exactly
 *  as they answer the animal bite that kills it. */
function damagePlantByPlant(gs: GameState, plant: Plant, dmg: number, shooter: Plant): void {
  plant.hp -= dmg;
  plant.lastHit = gs.tick;
  plant.flash = 1;
  if (plant.hp <= 0) {
    delete gs.sides[plant.side].plants[key(plant.r, plant.c)];
    shooter.kills++;
    // FIRE-LOSS MEMORY (Contested Ground, second clause): an
    // immature plant shot down by plant fire is remembered by its
    // side — the tile it died on and the plant that fired — so the
    // planting gate can refuse that tile while the shooter stands
    // and count the losses that trigger the anti-line answer.
    // Mature deaths are ordinary combat and are not recorded.
    if (plant.age < MATURE_AGE) {
      const losses = gs.sides[plant.side].fireLosses;
      losses.push({ tile: key(plant.r, plant.c), shooter: key(shooter.r, shooter.c), tick: gs.tick });
      if (losses.length > 12) losses.splice(0, losses.length - 12);
    }
    logEvent(
      gs, plant.side, "death-plant",
      plantLogName(plant) + " at " + coordLabel(plant.r, plant.c) + " was destroyed — shot down by " +
        PLANTS[shooter.species].icon + " " + PLANTS[shooter.species].name + " at " + coordLabel(shooter.r, shooter.c),
    );
  }
  if (plant.species === "bramble" && stageOf(plant) === "mature" && dist(plant, shooter) <= 1) {
    const thorns = plantThornDamage(plant);
    if (thorns > 0) {
      shooter.hp -= thorns;
      shooter.flash = 1;
      shooter.lastHit = gs.tick;
      if (shooter.hp <= 0) {
        delete gs.sides[shooter.side].plants[key(shooter.r, shooter.c)];
        plant.kills++;
        logEvent(
          gs, shooter.side, "death-plant",
          plantLogName(shooter) + " at " + coordLabel(shooter.r, shooter.c) +
            " was destroyed — on 🌵 Bramble thorns at " + coordLabel(plant.r, plant.c),
        );
      }
    }
  }
}

function damageAnimal(gs: GameState, a: Animal, dmg: number, byPlant: Plant | null, cause?: string): void {
  const wasAlive = a.hp > 0;
  a.hp -= dmg;
  if (!wasAlive) return; // A lethal multi-Bramble slam records only one death and kill.
  // RETALIATION bookkeeping: a plant with a real attack (dmg > 0 —
  // Snappers and Pod Shooters) marks itself as this animal's latest
  // attacker; animalTick's adoption check decides whether the animal
  // turns on it. Bramble thorns (dmg 0 — the animal is already biting
  // the bush) and farmer hits (byPlant null) never mark.
  if (byPlant && PLANTS[byPlant.species].dmg > 0 && a.hp > 0) {
    a.lastAttackerKey = key(byPlant.r, byPlant.c);
    a.lastAttackerTick = gs.tick;
  }
  // Bramble thorns get their own marker (a thorn burst on the animal's
  // tile) instead of the generic hit flash — retaliation must not read
  // as the animal being shot at.
  if (byPlant && byPlant.species === "bramble") a.thornT = 2;
  else a.flash = 1;
  if (a.hp <= 0) {
    const arr = gs.sides[a.side].animals;
    const i = arr.indexOf(a);
    if (i >= 0) arr.splice(i, 1);
    if (byPlant) byPlant.kills++;
    const def = ANIMALS[a.species];
    const why =
      cause ??
      (byPlant
        ? byPlant.species === "bramble"
          ? "on 🌵 Bramble thorns at " + coordLabel(byPlant.r, byPlant.c)
          : "shot down by " + PLANTS[byPlant.species].icon + " " + PLANTS[byPlant.species].name + " at " + coordLabel(byPlant.r, byPlant.c)
        : "");
    logEvent(
      gs, a.side, "death-animal",
      def.icon + " " + def.name + " died at " + coordLabel(a.r, a.c) + (why ? " — " + why : ""),
    );
    // DEATH SCARRING (the player's mechanic, proposed 2026-12-05 as
    // a war-of-attrition pressure — "sending out animals devalues
    // the enemy's land over time" — reviewed with guardrails, then
    // called live the same day when he watched animals die with no
    // land change): the tile an animal dies on drops ONE soil tier
    // — Fertile → Normal → Arid → stays Arid. Exactly his spec: one
    // tier per death, no extra conditions, both sides' animals, on
    // whatever tile the death occurs. Soil is read at effect time,
    // so a plant standing on ground that degrades weakens with its
    // ground from the next tick, and the board re-renders the new
    // tier immediately. The scar lives in the match's terrain
    // string (parseGame now preserves a valid stored string instead
    // of re-deriving the canonical bands — the bands are only the
    // fresh-match starting ground).
    if (!isBarnTile(a.r, a.c)) {
      const ti = a.r * COLS + a.c;
      const ch = gs.terrain ? gs.terrain[ti] : undefined;
      if (ch === "f" || ch === "n") {
        const next = ch === "f" ? "n" : "a";
        gs.terrain = gs.terrain.substring(0, ti) + next + gs.terrain.substring(ti + 1);
        logEvent(
          gs, a.side, "scar",
          "🩸 Tile " + coordLabel(a.r, a.c) + " degraded to " + (next === "n" ? "Normal" : "Arid") +
            " — a " + def.name + " died there",
        );
      }
    }
  }
}

function nearestBarnTile(from: { r: number; c: number }, foeId: SideId): { r: number; c: number } {
  let best = barnTiles(foeId)[0]!;
  let bestD = Infinity;
  for (const t of barnTiles(foeId)) {
    const d = dist(from, t);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/** The single-axis direction from `from` toward `to`, row first —
 *  the way every unit in this game actually steps (see stepToward).
 *  Null when the two tiles coincide. */
export function faceToward(
  from: { r: number; c: number },
  to: { r: number; c: number },
): { dr: number; dc: number } | null {
  if (to.r !== from.r) return { dr: Math.sign(to.r - from.r), dc: 0 };
  if (to.c !== from.c) return { dr: 0, dc: Math.sign(to.c - from.c) };
  return null;
}

/** Move animal `a` onto tile (r, c), recording the step's direction
 *  as its FACING. Every animal position change in animalTick goes
 *  through here, so a Pig's facing is always its last step (or its
 *  fight target, which animalBitePlants sets when it turns to
 *  fight). Teammates block the step and leave its movement
 *  cooldown where they are. */
function stepAnimalTo(gs: GameState, a: Animal, r: number, c: number): boolean {
  if (animalAt(gs.sides[a.side], r, c)) return false;
  a.moveCd = ANIMALS[a.species].moveEvery - 1;
  const f = faceToward(a, { r, c });
  if (f) a.face = f;
  a.r = r;
  a.c = c;
  return true;
}

/** The three tiles a slam from (r, c) facing `face` hits:
 *  front-center and the two front diagonals — the row of three
 *  tiles directly ahead of the facing. Off-board tiles are dropped. */
export function slamTilesFrom(
  r: number,
  c: number,
  face: { dr: number; dc: number },
): { r: number; c: number }[] {
  const fr = r + face.dr;
  const fc = c + face.dc;
  const perp = face.dr !== 0 ? { dr: 0, dc: 1 } : { dr: 1, dc: 0 };
  const out: { r: number; c: number }[] = [];
  for (const s of [-1, 0, 1]) {
    const tr = fr + perp.dr * s;
    const tc = fc + perp.dc * s;
    if (tr >= 0 && tr < ROWS && tc >= 0 && tc < COLS) out.push({ r: tr, c: tc });
  }
  return out;
}

/** The tiles animal `a`'s slam would hit right now, from its
 *  position and facing (defaulting to its side's barn-ward
 *  direction when a save predates facing). */
export function slamTilesFor(a: Animal): { r: number; c: number }[] {
  const face = a.face ?? (a.side === "P" ? { dr: -1, dc: 0 } : { dr: 1, dc: 0 });
  return slamTilesFrom(a.r, a.c, face);
}

/** The tile one step from `ent` toward `target` (row first), without moving. */
function stepTile(ent: { r: number; c: number }, target: { r: number; c: number }): { r: number; c: number } {
  const p = { r: ent.r, c: ent.c };
  stepToward(p, target);
  return p;
}

/** The tile one step from `ent` toward `target`, column first — the
 *  alternate step an on-arrival animal tries when its route is blocked. */
function stepTileAlt(ent: { r: number; c: number }, target: { r: number; c: number }): { r: number; c: number } {
  const p = { r: ent.r, c: ent.c };
  if (p.c !== target.c) p.c += Math.sign(target.c - p.c);
  else if (p.r !== target.r) p.r += Math.sign(target.r - p.r);
  return p;
}

/** The barn half of one attack: the damage itself (there is NO
 *  separate barn-damage stat — a hit on the barn deals the animal's
 *  ordinary attack damage, plantDmg), the hitBarn flag (the defending
 *  farmer may fight the animal from this hit on), and the first-hit
 *  log line + warning. Shared by the single-target barn bite and by
 *  the Pig's slam, so both paths mark the barn hit identically.
 *  `dmg` is the damage THIS hit deals: a plain bite is one tile's
 *  worth (plantDmg); a slam is plantDmg PER BARN TILE its frontal
 *  row overlaps (see animalBitePlants) — the log line and the
 *  warning state the damage actually dealt, multiplier included. */
function applyBarnHit(gs: GameState, a: Animal, notify: Notify, dmg: number = ANIMALS[a.species].plantDmg): void {
  const foeId = other(a.side);
  const foe = gs.sides[foeId];
  const def = ANIMALS[a.species];
  foe.barnHP -= dmg;
  a.hitBarn = true; // the defending farmer may fight it from this hit on
  if (!a.barnTold) {
    a.barnTold = true;
    // The Pig SLAMS — it never bites. Every other animal bites/chews.
    const slam = a.species === "pig";
    logEvent(
      gs, a.side, "barn",
      def.icon + " " + def.name + " reached the " + (foeId === "P" ? "player" : "enemy") +
        " barn and started " + (slam ? "slamming" : "biting") + " (−" + dmg + " HP a " + (slam ? "slam" : "bite") + ")",
    );
    if (foeId === "P") {
      notify(
        slam
          ? def.icon + " An enemy Pig is slamming your barn! −" + dmg + " HP a slam"
          : def.icon + " An enemy animal is chewing your barn! −" + dmg + " HP a bite",
      );
    }
  }
}

/** One attack at enemy plants — and, for the Pig, at the barn too.
 *  The Pig's SLAM is a FRONTAL attack (the player's redesign,
 *  2026-12-05 — it is NOT a radius any more): the Pig first TURNS
 *  to face its target — the primary plant, or the nearest barn
 *  tile on a barn slam — and the slam then hits the THREE TILES IN
 *  FRONT of that facing (front-left, front-center, front-right):
 *  every enemy plant standing on those tiles, plus the enemy barn
 *  when a barn tile is among them, all as one event — and the barn
 *  takes the per-tile damage once for EVERY barn tile the row
 *  covers (the overlap rule: a row across the 2-wide barn's face
 *  deals double). Plants beside
 *  or behind the Pig take nothing, so orientation is a real
 *  tactical input — the stance solvers (evaluateSeedAttack's Pig
 *  stance, drivePunishPig) choose position AND facing so the
 *  frontal row covers the cluster, and the barn when possible.
 *  The target set is collected BEFORE any damage lands, so Bramble
 *  thorns killing the Pig mid-slam never spare the rest of the row.
 *  (The slam's ancestors were two separate attacks that never
 *  mixed, then a 3×3 radius; sim/slam.ts pins the frontal
 *  behavior.) Everyone else bites the one plant for its plain
 *  plantDmg. Bramble thorns answer per plant bitten. */
function animalBitePlants(gs: GameState, a: Animal, primary: Plant | null, notify: Notify): void {
  const foeId = other(a.side);
  const foe = gs.sides[foeId];
  const def = ANIMALS[a.species];
  if (def.aoe > 0) {
    // Turn to face the target: the primary plant when there is
    // one; on a pure barn slam, the nearest barn tile. The primary
    // must occupy the adjacent tile directly ahead.
    const aim = primary ?? nearestBarnTile(a, foeId);
    const turn = faceToward(a, aim);
    if (turn) a.face = turn;
    const center = { r: a.r + (a.face?.dr ?? 0), c: a.c + (a.face?.dc ?? 0) };
    if (primary && (primary.r !== center.r || primary.c !== center.c)) return;
    if (!primary && !isOwnBarn(foeId, center.r, center.c) && !gateStandingAt(gs, center.r, center.c)) return;
    const tiles = slamTilesFor(a);
    // The audit footprint: the WHOLE frontal row flashes, hit or
    // not (see the slamTiles field note) — fxTiles below stays
    // the damage footprint only.
    a.slamTiles = tiles.map((t) => key(t.r, t.c));
    const tileKeys = new Set(tiles.map((t) => key(t.r, t.c)));
    const hits: Plant[] = [];
    for (const k of Object.keys(foe.plants)) {
      const p = foe.plants[k];
      if (p && tileKeys.has(k)) hits.push(p);
    }
    // THE OVERLAP RULE (the player's call, 2026-12-05): a slam
    // deals its per-tile damage to EVERY barn tile its frontal
    // row covers — the barn takes plantDmg × the number of barn
    // tiles overlapped. The barn is 2 tiles wide, so a slam whose
    // row connects across the barn's face hits 2 tiles and deals
    // 2× (24 for the Pig) — before this, the barn took a flat 12
    // however the row lay, which made the Goat's plain 16-damage
    // bite the stronger anti-barn hit. It is the general rule —
    // per-tile damage × tiles overlapped — not a barn multiplier:
    // a row clipping one barn tile still deals one tile's worth.
    const barnTilesHit = tiles.filter((t) => isOwnBarn(foeId, t.r, t.c));
    // A slam is ONE physical event: gate sections standing inside
    // the frontal row take it too, exactly as they do when the
    // fence is the slam's target (animalBiteGate). Before this, a
    // Pig fighting plants beside the fence flashed its gold row
    // across the sections and damaged none of them — the live
    // report: "a Pig attacking the fence did no damage."
    const gateTiles = tiles.filter((t) => gateStandingAt(gs, t.r, t.c));
    a.fxTiles = hits.map((p) => key(p.r, p.c));
    for (const t of barnTilesHit) a.fxTiles.push(key(t.r, t.c));
    for (const t of gateTiles) a.fxTiles.push(key(t.r, t.c));
    a.fxT = 2;
    for (const p of hits) {
      damagePlant(gs, p, def.plantDmg, a, "slammed by " + def.icon + " " + def.name);
    }
    for (const t of gateTiles) damageGate(gs, a.side, t.r, t.c, def.plantDmg, def.icon + " " + def.name);
    if (barnTilesHit.length) applyBarnHit(gs, a, notify, def.plantDmg * barnTilesHit.length);
  } else {
    if (!primary) return; // single-target attackers are always aimed at a plant here
    a.fxTiles = [key(primary.r, primary.c)];
    a.fxT = 2;
    damagePlant(gs, primary, def.plantDmg, a, "eaten by " + def.icon + " " + def.name);
  }
  // The aimed plant (when there is one) is the animal's current
  // fight — focus lock reads fightingKey. A pure barn slam (primary
  // null) leaves it alone: the barn engagement is tracked separately.
  if (primary) a.fightingKey = key(primary.r, primary.c);
  // The shared beat: animalTick decrements atkCd at its top, so setting
  // ATTACK_PERIOD makes the next bite land exactly ATTACK_PERIOD ticks
  // after this one — the same marker plants and farmers strike on.
  a.atkCd = ATTACK_PERIOD;
}

/** Bite the WHITE PICKET GATE: the animal's next step would land
 *  on a standing section, so it chews the fence instead of moving
 *  — the ONLY way the gate takes damage (plants never attack it,
 *  exactly as they never attack the barn; farmers never attack it
 *  either). The biters chew the one section in their way; the Pig
 *  SLAMS — every standing section inside its frontal row takes the
 *  hit, because the slam is its bite and the fence is what it's
 *  biting. On the shared beat, like every attack. */
function animalBiteGate(gs: GameState, a: Animal, tile: { r: number; c: number }): void {
  const def = ANIMALS[a.species];
  const turn = faceToward(a, tile);
  if (turn) a.face = turn;
  const byText = def.icon + " " + def.name;
  if (def.aoe > 0 && a.face) {
    const row = slamTilesFrom(a.r, a.c, a.face);
    // A gate slam is a slam: the whole frontal row flashes for the
    // audit (see slamTiles), not just the sections it chewed.
    a.slamTiles = row.map((t) => key(t.r, t.c));
    const tiles = row.filter((t) => gateStandingAt(gs, t.r, t.c));
    // And the row's other half of the bargain (see animalBitePlants):
    // foe plants standing in the row take the same slam — one event,
    // everything in the row. (The adjacency rule usually makes a
    // plant the primary target first; this covers the shapes where
    // the fence is what the Pig is biting with a plant in its row.)
    const foe = gs.sides[other(a.side)];
    const rowKeys = new Set(row.map((t) => key(t.r, t.c)));
    const plantHits = Object.keys(foe.plants)
      .filter((k) => rowKeys.has(k))
      .map((k) => foe.plants[k]!)
      .filter(Boolean);
    a.fxTiles = [...tiles.map((t) => key(t.r, t.c)), ...plantHits.map((p) => key(p.r, p.c))];
    a.fxT = 2;
    for (const p of plantHits) damagePlant(gs, p, def.plantDmg, a, "slammed by " + byText);
    for (const t of tiles) damageGate(gs, a.side, t.r, t.c, def.plantDmg, byText);
  } else {
    a.fxTiles = [key(tile.r, tile.c)];
    a.fxT = 2;
    damageGate(gs, a.side, tile.r, tile.c, def.plantDmg, byText);
  }
  a.atkCd = ATTACK_PERIOD;
}

/** Chew the enemy barn. The animal STAYS and keeps hitting on a
 *  cooldown until something kills it — that something is usually the
 *  defending farmers, which is the whole point of barn defense. For
 *  the Pig this is the same SLAM as its plant attack (see
 *  animalBitePlants): the plants standing inside its trample radius
 *  take the slam along with the barn. */
function biteBarn(gs: GameState, a: Animal, notify: Notify): void {
  const foeId = other(a.side);
  const def = ANIMALS[a.species];
  if (a.atkCd > 0) return;
  if (def.aoe > 0) {
    animalBitePlants(gs, a, null, notify);
    return;
  }
  applyBarnHit(gs, a, notify);
  // NOTE: no a.flash here — flash means "this animal was hit". Setting it
  // on the ATTACKER made a barn-biting animal flash a hit burst on
  // itself, reading as the animal being attacked while its HP never
  // moved. The bite burst on the barn tile (fxTiles below) plus the
  // attacker's lunge carry the attack's direction.
  const t = nearestBarnTile(a, foeId);
  a.fxTiles = [key(t.r, t.c)];
  a.fxT = 2;
  a.atkCd = BARN_BITE_CD;
}

/** RETALIATION budget: an attacker counts as cheap to reach when the
 *  shortest clear path to a biting position beside it is at most this
 *  many steps: one clear move into attack range. Beyond that the
 *  animal does not chase: it keeps to its route
 *  and bites whatever blocks its way instead (usually the plant that
 *  was standing in front of the shooter). */
const RETALIATE_MAX_STEPS = 1;
/** A shot stays fresh for retaliation this many ticks; older shots
 *  are forgotten, so retaliation can never become a cross-map chase
 *  after a plant that shot the animal long ago and far away. */
const RETALIATE_FRESH_TICKS = 12;

/** Shortest 4-directional path (the way animals actually step) from
 *  `from` to any tile in `goals`, as tile keys EXCLUDING the start
 *  and INCLUDING the goal — stepping only on tiles free of the foe's
 *  plants, fences, barns, and allied animals. Null when no goal is
 *  reachable within maxSteps. */
function bfsSteps(
  gs: GameState,
  foe: Side,
  from: Animal,
  goals: Set<string>,
  maxSteps: number,
): string[] | null {
  const startK = key(from.r, from.c);
  if (goals.has(startK)) return [];
  const prev = new Map<string, string>();
  const seen = new Set<string>([startK]);
  let frontier: { r: number; c: number }[] = [from];
  for (let depth = 1; depth <= maxSteps; depth++) {
    const nextFrontier: { r: number; c: number }[] = [];
    for (const t of frontier) {
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nr = t.r + d[0];
        const nc = t.c + d[1];
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        const k = key(nr, nc);
        if (seen.has(k)) continue;
        if (isBarnTile(nr, nc)) continue;
        if (gateStandingAt(gs, nr, nc)) continue; // a retaliation detour goes around the fence, never through it
        if (foe.plants[k] || animalAt(gs.sides[from.side], nr, nc)) continue;
        seen.add(k);
        prev.set(k, key(t.r, t.c));
        if (goals.has(k)) {
          const path: string[] = [];
          let cur = k;
          while (cur !== startK) {
            path.unshift(cur);
            cur = prev.get(cur)!;
          }
          return path;
        }
        nextFrontier.push({ r: nr, c: nc });
      }
    }
    frontier = nextFrontier;
    if (!frontier.length) return null;
  }
  return null;
}

/** Could animal `a`, standing where it stands, bite plant `t`? */
function inBiteReach(a: Animal, t: { r: number; c: number }): boolean {
  return a.species === "pig" ? dist(a, t) === 1 : dist(a, t) <= 1;
}

/** The tiles from which animal `a` could bite plant `t`. */
function biteTilesFor(_a: Animal, t: { r: number; c: number }): Set<string> {
  const out = new Set<string>();
  for (let r = Math.max(0, t.r - 1); r <= Math.min(ROWS - 1, t.r + 1); r++) {
    for (let c = Math.max(0, t.c - 1); c <= Math.min(COLS - 1, t.c + 1); c++) {
      if (r === t.r && c === t.c) continue;
      const ok =
        Math.abs(r - t.r) + Math.abs(c - t.c) <= 1;
      if (ok) out.add(key(r, c));
    }
  }
  return out;
}

function animalTick(gs: GameState, a: Animal, notify: Notify): void {
  const foeId = other(a.side);
  const foe = gs.sides[foeId];

  if (a.atkCd > 0) a.atkCd--;
  if (!Array.isArray(a.path)) a.path = []; // very old saves; parseGame also defaults this

  // Waypoints the animal is already standing on are done.
  while (a.path.length) {
    const wp = parseTileKey(a.path[0]!);
    if (wp.r === a.r && wp.c === a.c) a.path.shift();
    else break;
  }
  const onPath = a.path.length > 0;

  // Attacks plantings directly on its path: ANY plant within reach,
  // not just one sitting on the next route tile — the nearest enemy
  // plant within 1 tile of where it stands, on its tile or beside it,
  // seed, sprout or mature — stops it, and it chews until the plant
  // is dead, then resumes its route. Passing NEXT to a plant is
  // enough; the route never has to cross it. Reach is ADJACENCY for
  // the biters (Manhattan ≤ 1 — fights happen from an adjacent
  // tile, never from on the plant: there is no mounting). The Pig's
  // reach is cardinal adjacency: it turns toward a real target
  // directly ahead, and its frontal row receives the slam.
  {
    // Focus within the rule: a plant the animal is already fighting
    // (and can still reach) keeps its teeth; otherwise the nearest.
    const reach = (p: Plant): number => a.species === "pig" && dist(a, p) === 0 ? Infinity : dist(a, p);
    const fighting = a.fightingKey ? (foe.plants[a.fightingKey] ?? null) : null;
    let adj: Plant | null = fighting && reach(fighting) <= 1 ? fighting : null;
    if (!adj && a.species === "pig" && !a.path.length && a.face) {
      const ahead = foe.plants[key(a.r + a.face.dr, a.c + a.face.dc)];
      if (ahead && reach(ahead) <= 1) adj = ahead;
    }
    if (!adj) {
      const destination = a.path.length ? parseTileKey(a.path[0]!) : nearestBarnTile(a, foeId);
      const next = stepTile(a, destination);
      const blocker = foe.plants[key(next.r, next.c)];
      if (blocker && reach(blocker) <= 1) adj = blocker;
    }
    if (!adj) {
      const attackerKey = a.retaliateKey ?? (a.lastAttackerTick !== undefined
        && gs.tick - a.lastAttackerTick <= RETALIATE_FRESH_TICKS ? a.lastAttackerKey : undefined);
      const attacker = attackerKey ? foe.plants[attackerKey] : undefined;
      if (attacker && reach(attacker) <= 1) adj = attacker;
    }
    if (!adj) {
      let adjD = Infinity;
      for (const k of Object.keys(foe.plants)) {
        const p = foe.plants[k];
        if (!p) continue;
        const d = reach(p);
        if (d <= 1 && d < adjD) {
          adjD = d;
          adj = p;
        }
      }
    }
    if (adj) {
      if (a.retaliateKey !== key(adj.r, adj.c)) a.retaliateKey = undefined;
      if (a.atkCd <= 0) animalBitePlants(gs, a, adj, notify);
      return;
    }
  }

  /* RETALIATION — the one behavior model (the spawn-time attack-mode
   * toggle is retired; this is simply how animals behave):
   * an animal follows its drawn route, then the barn; it attacks
   * plantings on its path (the adjacency rule above); and it turns
   * on whatever SHOOTS it — with discipline:
   *  - FOCUS LOCK: an animal already attacking something — a plant
   *    in bite reach, the barn under its teeth, or the attacker it
   *    is already beelining for — never re-aggroes onto a different
   *    attacker. It finishes its current target first.
   *  - NEARBY PLANTS FIRST: a reachable plant, especially the next
   *    route blocker, is bitten before considering a shooter elsewhere.
   *  - ONE CLEAR STEP: retaliation may take one unoccupied step into
   *    bite range. It never circles a plant screen to reach a shooter.
   *  - NO CROSS-MAP CHASES: a shot expires after
   *    RETALIATE_FRESH_TICKS, and the budget is re-measured from
   *    where the animal stands when it becomes free.
   *  - The LURE is intended: a Pod Shooter's shots pull animals off
   *    their route toward it — and into range of whatever stronger
   *    hitters stand near it. */
  if (a.retaliateKey) {
    const target = foe.plants[a.retaliateKey] ?? null;
    if (!target) {
      a.retaliateKey = undefined; // the target died — resume the route
    } else if (inBiteReach(a, target)) {
      if (a.atkCd <= 0) animalBitePlants(gs, a, target, notify);
      return;
    } else {
      const path = bfsSteps(gs, foe, a, biteTilesFor(a, target), RETALIATE_MAX_STEPS);
      if (!path || path.length === 0) {
        a.retaliateKey = undefined; // fenced off since — resume the route
      } else {
        if (a.moveCd > 0) {
          a.moveCd--;
          return;
        }
        const step = parseTileKey(path[0]!);
        stepAnimalTo(gs, a, step.r, step.c);
        return;
      }
    }
  }
  if (
    !a.retaliateKey &&
    a.lastAttackerKey &&
    a.lastAttackerTick !== undefined &&
    gs.tick - a.lastAttackerTick <= RETALIATE_FRESH_TICKS
  ) {
    const attacker = foe.plants[a.lastAttackerKey] ?? null;
    if (attacker && !inBiteReach(a, attacker)) {
      // Engaged already? Mid-fight with a plant still in bite reach
      // (fightingKey), or the barn under its teeth with its route
      // spent — focus lock: finish that first. Standing NEAR a plant
      // it hasn't bitten is NOT engagement.
      const fighting = a.fightingKey ? (foe.plants[a.fightingKey] ?? null) : null;
      let engaged = !!(fighting && inBiteReach(a, fighting));
      if (!engaged && a.path.length === 0 && barnTiles(foeId).some((t) => dist(a, t) <= 1)) {
        engaged = true;
      }
      if (!engaged) {
        const path = bfsSteps(gs, foe, a, biteTilesFor(a, attacker), RETALIATE_MAX_STEPS);
        if (path && path.length > 0) {
          a.retaliateKey = a.lastAttackerKey;
          a.lastAttackerKey = undefined;
          if (a.moveCd > 0) {
            a.moveCd--;
            return;
          }
          const step = parseTileKey(path[0]!);
          stepAnimalTo(gs, a, step.r, step.c);
          return;
        }
      }
    }
  }

  // PASSING BITE: an animal beside the enemy barn always stops to attack
  // on its next step. Stopping spends the
  // route: from here the animal is a barn attacker like any other
  // (for the Pig, biteBarn is its slam — the plants beside the barn
  // are inside the same slam).
  if (onPath && a.moveCd <= 0 && a.atkCd <= 0) {
    const bt = nearestBarnTile(a, foeId);
    if (dist(a, bt) <= 1) {
      a.path = [];
      biteBarn(gs, a, notify);
      return;
    }
  }

  // where would the next step land? Route waypoint first, then the barn.
  // (The Goat used to detour here toward a chosen plant family — the
  // family-targeting system is scrapped; the Goat's identity is speed,
  // and it simply follows its route like every other animal, faster.)
  const moveTarget = onPath ? parseTileKey(a.path[0]!) : nearestBarnTile(a, foeId);
  const headingToBarn = !onPath;
  // Equal shortest approaches use a fixed tie-break: rows first, then columns.
  const next = stepTile(a, moveTarget);
  const nextIsBarn = isOwnBarn(foeId, next.r, next.c);

  // Reaching the enemy barn: bite it, and keep biting until killed.
  if (nextIsBarn && headingToBarn) {
    biteBarn(gs, a, notify);
    return;
  }

  const blockPlant = !nextIsBarn ? (foe.plants[key(next.r, next.c)] ?? null) : null;
  if (blockPlant) {
    // A plant standing on the route is attacked, never stepped
    // around — the adjacency rule above normally fires first (the
    // blocker is within reach); this covers the beat between bites.
    // (The retired on-arrival mode sidestepped blockers; under the
    // one behavior model there is nothing to sidestep for.)
    if (a.atkCd <= 0) animalBitePlants(gs, a, blockPlant, notify);
    return;
  }

  // THE WHITE PICKET GATE blocks the step the same way a plant
  // does — and is answered the same way, by chewing: the animal
  // whose path takes it through a gate tile attacks the section
  // until it falls, then walks through the gap. (A gate tile never
  // holds a plant while it stands, so the two blocks can't stack.)
  if (!nextIsBarn && gateStandingAt(gs, next.r, next.c)) {
    if (a.atkCd <= 0) animalBiteGate(gs, a, next);
    return;
  }

  if (nextIsBarn) {
    // A route step would cross a barn tile — sidestep along the other axis.
    const alt = stepTileAlt(a, moveTarget);
    if ((alt.r !== a.r || alt.c !== a.c) && !isBarnTile(alt.r, alt.c) && !gateStandingAt(gs, alt.r, alt.c) && !foe.plants[key(alt.r, alt.c)]) {
      if (a.moveCd > 0) {
        a.moveCd--;
        return;
      }
      stepAnimalTo(gs, a, alt.r, alt.c);
    }
    return;
  }

  // (Farmers and their buckets are never attacked — animals only fight
  // plants, the barn, and the farmers defending it.)

  // advance — exactly the computed step, nothing else. Animals walk
  // their drawn route DETERMINISTICALLY (wandering was removed at the
  // player's word: a drawn route is a contract, broken only when
  // something attacks the animal and the retaliation rules answer).
  // Every step in this engine is a single orthogonal tile — stepTile,
  // the retaliation BFS, the barn approach above — and sim/orthogonal.ts
  // asserts across full games that no unit ever changes both axes in
  // one step. (The old wander drift was the one diagonal step in the
  // game: it advanced a row AND slid a column in the same tick.)
  if (a.moveCd > 0) {
    a.moveCd--;
    return;
  }
  if (!stepAnimalTo(gs, a, next.r, next.c)) return;
  const stepped = foe.plants[key(a.r, a.c)];
  if (a.species === "pig" && stepped && stageOf(stepped) !== "mature" && a.atkCd <= 0) {
    a.fxTiles = [key(a.r, a.c)];
    a.fxT = 2;
    damagePlant(gs, stepped, 8, a);
    a.atkCd = ATTACK_PERIOD;
  }
}

/** The EXCHANGE TEST for plant-vs-plant fire (the player's
 *  refinement, 2026-12-05): a plant fires on an enemy plant only
 *  if it WINS the exchange — it kills the target before the
 *  target's retaliation kills it. The Snapper is a melee plant:
 *  beside a Bramble it bites and eats thorn damage per bite, so a
 *  dumb Snapper would suicide — but "never attack a Bramble" is
 *  also wrong as an absolute, because a worn-down Bramble against
 *  a fresh Snapper is a winning trade, and the test takes it.
 *  Retaliation is priced honestly: a mature Bramble answers a
 *  CONTACT attacker with thorns per hit (a ranged attacker takes
 *  none — it wins by default), and a target that can shoot back
 *  inside its own footprint answers with its own per-hit damage.
 *  Both sides fire on the shared beat, so the race is counted in
 *  beats: hits-to-kill must be strictly fewer than hits-to-die.
 *  Plants stay dumb about PLACEMENT — a Snapper planted beside a
 *  Bramble is still a wasted plant; it just stands there holding
 *  fire instead of dying for free. */
function plantWinsExchange(gs: GameState, p: Plant, q: Plant): boolean {
  const myHit = plantAttackDamage(p, terrainAt(gs, p.r, p.c));
  const beatsToKill = Math.ceil(q.hp / myHit);
  let retaliation = 0;
  if (q.species === "bramble" && stageOf(q) === "mature" && dist(p, q) <= 1) {
    retaliation += plantThornDamage(q);
  }
  const qDef = PLANTS[q.species];
  if (stageOf(q) === "mature" && qDef.dmg > 0 && plantRangeContains(qDef, p.r - q.r, p.c - q.c)) {
    retaliation += plantAttackDamage(q, terrainAt(gs, q.r, q.c));
  }
  if (retaliation <= 0) return true;
  const beatsToDie = Math.ceil(p.hp / retaliation);
  return beatsToKill < beatsToDie;
}

function plantTick(gs: GameState, p: Plant): void {
  const side = gs.sides[p.side];
  const def = PLANTS[p.species];
  // SOIL: the tile's multiplier scales this plant's power attributes
  // (mature HP for every species; damage for the shooters; coin
  // output for the Coinflower — Bramble thorns are the one combat
  // number soil never touches, see damagePlant). Growth is NOT
  // soil-scaled: the growth factor is 1 on every soil (the fertile
  // growth bonus was removed), so a plant ages one tick per tick
  // wherever it stands, and soil speaks only at maturity. Drain
  // below is deliberately NOT soil-scaled either.
  const mult = terrainAt(gs, p.r, p.c);
  const wasGrowing = p.age < MATURE_AGE;
  p.age += terrainGrowthAt(gs, p.r, p.c);
  // MATURITY: the species stats begin. The plant takes its species HP
  // — scaled by its soil — with the damage it took while growing
  // preserved: a seed chewed down to half matures at half of its
  // (soil-scaled) species HP, not full.
  if (wasGrowing && p.age >= MATURE_AGE) {
    const dmgTaken = Math.max(0, IMMATURE_HP - p.hp);
    p.maxHp = plantMatureHp(p.species, mult);
    p.hp = Math.max(1, p.maxHp - dmgTaken);
  }
  // Healing burns the third drop: a hurt plant heals ONLY at a full 3-drop
  // reservoir (+2 HP every 5 ticks), and while it heals, that third drop
  // drains 3x faster than normal. The moment it falls to 2 drops healing
  // stops — at 2 or 1 drops there is no healing at all — until a farmer
  // tops it back up to 3.
  const healing = p.drops >= 3 && p.hp < p.maxHp;
  p.drainT += healing ? 3 : 1;
  if (p.drainT >= plantDrain(p)) {
    p.drainT = 0;
    p.drops--;
    if (p.drops <= 0) {
      if (!p.wateringOff) (side.waterStats ??= freshWaterStats(gs.tick)).thirstDeaths++;
      damagePlant(gs, p, 9999, undefined, "thirst");
      return;
    }
  }
  if (healing) {
    // +2 HP every 5 healing ticks, counted on healT: while the
    // fertile growth bonus lived, age ran fractional there and an
    // age-modulo cadence would have skipped and stuttered. The
    // counter's PHASE starts from
    // the plant's age (a fixture or a pre-healT save has no counter),
    // so on plain ground the payouts land on exactly the ticks the
    // old age-aligned cadence used.
    p.healT = (typeof p.healT === "number" ? p.healT : Math.floor(p.age) % 5) + 1;
    if (p.healT >= 5) {
      p.healT = 0;
      p.hp = Math.min(p.maxHp, p.hp + 2);
    }
  }
  if (stageOf(p) !== "mature") return;
  if (p.species === "coin") {
    const history = side.coinflowerStats ??= freshCoinflowerStats(gs.tick);
    history.waterTicks[Math.max(0, Math.min(2, p.drops - 1))]!++;
    p.coinT += COIN_TICKS / plantCoinInterval(p, mult);
    if (p.coinT >= COIN_TICKS - 1e-9) {
      const coins = Math.floor((p.coinT + 1e-9) / COIN_TICKS);
      p.coinT = Math.max(0, p.coinT - coins * COIN_TICKS);
      side.coinFrac += coins;
      p.coinsGen = (p.coinsGen ?? 0) + coins;
      history.earned += coins;
    }
    return;
  }
  if (def.dmg <= 0) return; // Bramble never attacks — its damage is thorns on being bitten
  if (p.atkCd > 0) {
    p.atkCd--;
    return;
  }
  const foe = gs.sides[other(p.side)];
  let target: Animal | null = null;
  let bestD = Infinity;
  for (const a of foe.animals) {
    if (!plantRangeContains(def, a.r - p.r, a.c - p.c)) continue;
    const d = dist(p, a);
    if (d < bestD) {
      bestD = d;
      target = a;
    }
  }
  // PLANT-VS-PLANT (the player's live-play check, 2026-12-05: his
  // Pod Shooter stood in range of an enemy Bramble and never shot
  // it — because plants only ever targeted animals; the range RPS
  // existed only as an analytic model in sim/balance.ts §5, which
  // said so in its own comment. Now the live engine fights plants
  // too): the nearest enemy PLANT inside the footprint is a target
  // on the same shared beat. Selection: the nearest attackable
  // enemy in the footprint, ANIMALS BEFORE PLANTS ON TIES (animals
  // are the barn threat) — and symmetrically, a plant being shot
  // by an enemy plant it can reach fires back under the same rule.
  let targetPlant: Plant | null = null;
  let bestPD = Infinity;
  for (const k of Object.keys(foe.plants)) {
    const q = foe.plants[k]!;
    if (!plantRangeContains(def, q.r - p.r, q.c - p.c)) continue;
    // The EXCHANGE TEST: a plant target is only attackable if this
    // plant wins the trade against it (see plantWinsExchange). A
    // losing target is skipped entirely — the plant holds fire on
    // it and prefers any other target in range.
    if (!plantWinsExchange(gs, p, q)) continue;
    const d = dist(p, q);
    if (d < bestPD) {
      bestPD = d;
      targetPlant = q;
    }
  }
  if (targetPlant && (!target || bestPD < bestD)) {
    damagePlantByPlant(gs, targetPlant, plantAttackDamage(p, mult), p);
    p.fxTiles = [key(targetPlant.r, targetPlant.c)];
    p.fxT = 2;
    p.atkCd = ATTACK_PERIOD - 1;
    return;
  }
  if (target) {
    damageAnimal(gs, target, plantAttackDamage(p, mult), p);
    p.fxTiles = [key(target.r, target.c)];
    p.fxT = 2;
    // The shared beat: plantTick decrements-then-returns, so setting
    // ATTACK_PERIOD - 1 makes the next shot land exactly ATTACK_PERIOD
    // ticks after this one — the same marker every attacker uses.
    p.atkCd = ATTACK_PERIOD - 1;
  }
}

/** Tiles a mature plant can hit, shaped by its real attack footprint:
 *  the Snapper's 3×3 block, the Pod Shooter's 5×5 block with the four
 *  corners snipped, the Bramble's 3×3 thorn zone. (The plant's own tile
 *  is part of the footprint for targeting, but isn't highlighted — the
 *  plant itself is standing on it.) */
export function plantRangeTiles(p: Plant): string[] {
  if (stageOf(p) !== "mature") return [];
  const def = PLANTS[p.species];
  if (def.rangeR <= 0) return [];
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (r === p.r && c === p.c) continue;
      if (plantRangeContains(def, r - p.r, c - p.c)) out.push(key(r, c));
    }
  }
  return out;
}

/* ============================== OPPONENT LOADOUT ==============================
   The opponent is not a hardcoded AI. It fields a LOADOUT from the
   shared library (client/src/library.ts) — the one the player picked
   for this match in the new-match picker (GameState.oppLoadout; the
   Baseline AI when none was picked, which is every match from before
   the picker existed). Two kinds of tactics have implementations
   here: the Baseline's Mirror Opponent and Improvisation (below),
   which the runner walks off the loadout's tactic list exactly like
   any other loadout composition; and the DRIVERS for the other six
   loadouts (further below), ported from the sim harness
   (sim/matchups.ts, sim/lab.ts) where those loadouts learned to
   play — the same decision logic, the same 5-tick decision cadence,
   the same dials read out of the library, with their per-driver
   state carried in GameState.aiDrive so a save/reload resumes them
   mid-match. A loadout's dials live in its library definition, never
   in a private constant here, so the words and the behavior cannot
   drift apart. */

function flipRow(r: number): number {
  return ROWS - 1 - r;
}

/** Replay one noted player action for the opponent, board-flipped:
 *  a planting lands on the mirrored tile, a launch/upgrade/policy is
 *  adopted as its own. (Used by the Mirror Opponent tactic.) Returns
 *  whether the copy actually happened — a copy blocked by the board
 *  (zones full, past planting capacity, tile taken) did not. */
function aiExecute(gs: GameState, action: PlayerAction, side: SideId): boolean {
  if (action.type === "plant") {
    const r = flipRow(action.r);
    const c = COLS - 1 - action.c;
    if (action.species === "coin") {
      // Economy Placement doctrine: a mirrored Coinflower lands in the
      // mirrored good spots by the ENEMY barn — if the raw mirrored tile
      // is itself an Economy Placement spot for E it is used as-is;
      // otherwise the flower goes to the first free doctrine spot
      // (barn flank first, then back row), never mid-field. Both zones
      // full → the copy is held; it does not scatter. Planting
      // Capacity doctrine: the copy is also held when the garden is
      // already all the farmer can water at that distance.
      if (isEconomyTile(gs, side, r, c) && !isBarnTile(r, c) && plantingWithinCapacity(gs, side, "coin", r, c)) {
        if (orderSeed(gs, side, "coin", r, c, false)) return true;
      }
      const spot = pickEconomyTile(gs, side);
      if (spot && plantingWithinCapacity(gs, side, "coin", spot.r, spot.c)) return orderSeed(gs, side, "coin", spot.r, spot.c, false);
      return false;
    }
    if (!isBarnTile(r, c) && plantingWithinCapacity(gs, side, action.species, r, c)) return orderSeed(gs, side, action.species, r, c, false);
    return false;
  } else if (action.type === "animal") {
    return spawnAnimal(gs, side, action.species, false);
  } else if (action.type === "upgrade") {
    return buyUpgrade(gs, side, action.id, false);
  } else if (action.type === "policy") {
    setPolicy(gs, side, action.id, false);
    return true;
  } else if (action.type === "rules") {
    // A mirrored rules change: the enemy adopts the same bell setting
    // the player just posted.
    const pr = gs.sides[other(side)].rules;
    setBarnRules(gs, side, { bell: pr.bell }, false);
    return true;
  }
  return false;
}

/** What a noted copy would cost the opponent right now (0 for the
 *  free adoptions — policy and bell rule). */
function mirrorCopyPrice(gs: GameState, action: PlayerAction, side: SideId): number {
  if (action.type === "plant") return PLANTS[action.species].cost;
  if (action.type === "animal") return ANIMALS[action.species].cost;
  if (action.type === "upgrade") {
    const lvl = plannedUpgradeLevel(gs.sides[side], action.id);
    return upgCost(upgDef(action.id), lvl);
  }
  return 0;
}

/** MIRROR OPPONENT tactic: replay every noted player action whose
 *  delay has run out (the noting half is recordPlayer, where the
 *  player acts). A copy that comes due while the opponent cannot
 *  afford its price is HELD, not dropped: it stays noted and is
 *  retried on later ticks until the opponent can pay or the tactic's
 *  hold dial runs out (a copy older than that is stale — the board
 *  it answered no longer exists — and is dropped). A copy the
 *  opponent CAN afford but the board refuses (zones full, past
 *  planting capacity) is spent: those blocks are the doctrines
 *  working as written, not a reason to retry forever. */
function mirrorOpponentTick(gs: GameState, side: SideId): void {
  const hold = TACTICS_BY_ID["mirror-opponent"]!.params.holdTicks ?? 60;
  for (let i = gs.aiMirror.length - 1; i >= 0; i--) {
    const note = gs.aiMirror[i]!;
    if (gs.tick < note.at) continue;
    if (note.action.type === "upgrade" && plannedUpgradeLevel(gs.sides[side], note.action.id) >= MAX_UPGRADE_LEVEL) {
      gs.aiMirror.splice(i, 1);
      continue;
    }
    if (mirrorCopyPrice(gs, note.action, side) > gs.sides[side].coins) {
      if (gs.tick - note.at > hold) gs.aiMirror.splice(i, 1);
      continue;
    }
    aiExecute(gs, note.action, side);
    gs.aiMirror.splice(i, 1);
  }
}

const IMPROV_UPGRADE_IDS = ["pump", "tank", "bucket", "pitchfork", "speed"] as const;

/** The upgrades Improvisation may buy right now: the ones it can pay
 *  for OUT OF SURPLUS — after the purchase a seed's price (🪙 10)
 *  stays in hand. An upgrade is a luxury; bought with the purse's
 *  last coins it starves every other action for dozens of ticks
 *  (the tactic once spent 40 of its 45 starting coins on a Pump
 *  before it had a single plant, and then could afford nothing —
 *  not a seed, not a copied action — for most of the early game). */
function improvAffordableUpgrades(gs: GameState, side: SideId): string[] {
  const me = gs.sides[side];
  return IMPROV_UPGRADE_IDS.filter((id) => {
    const lvl = plannedUpgradeLevel(me, id);
    return lvl < MAX_UPGRADE_LEVEL && me.coins - upgCost(upgDef(id), lvl) >= PLANTS.coin.cost;
  });
}

/** One improvised action, picked by the Improvisation tactic's mix
 *  dial: plant / animal / upgrade / policy. The mix is rolled over
 *  the kinds the opponent can currently PAY for — the tactic's own
 *  line promises "a random legal action", and an action priced out
 *  of the purse is not legal: rolling the kind first and discovering
 *  the price afterwards burned the check silently (an opponent under
 *  🪙 30 wasted every animal and upgrade roll, which is most of the
 *  mix). Policy is always affordable, so a check can always act. */
function aiInitiative(gs: GameState, side: SideId): void {
  const me = gs.sides[side];
  const turn = gs.aiDecision ?? 0;
  gs.aiDecision = turn + 1;
  const kinds = ["plant"];
  if (me.coins >= Math.min(...ANIMAL_IDS.map(id => ANIMALS[id].cost))) kinds.push("animal");
  if (improvAffordableUpgrades(gs, side).length) kinds.push("upgrade");
  kinds.push("policy");
  const kind = kinds[turn % kinds.length];
  if (kind === "plant" && me.coins >= PLANTS.coin.cost) {
    const species = PLANT_IDS[Math.floor(turn / kinds.length) % PLANT_IDS.length]!;
    if (species === "coin") {
      const spot = pickEconomyTile(gs, side);
      if (spot && plantingWithinCapacity(gs, side, species, spot.r, spot.c)) orderSeed(gs, side, species, spot.r, spot.c, false);
    } else {
      const zoneRows = Math.max(2, Math.floor((ROWS - 4) / 2));
      // Stable scan through every planting tile; occupied or illegal plots are skipped.
      for (let i = 0; i < zoneRows * COLS; i++) {
        const plot = (turn + i) % (zoneRows * COLS);
        const row = 2 + Math.floor(plot / COLS), r = side === "E" ? row : flipRow(row), c = plot % COLS;
        if (plantingWithinCapacity(gs, side, species, r, c) && orderSeed(gs, side, species, r, c, false)) break;
      }
    }
  } else if (kind === "animal") {
    const picks = (["chicken", "chicken", "pig", "goat"] as AnimalId[]).filter(id => ANIMALS[id].cost <= me.coins);
    spawnAnimal(gs, side, picks[Math.floor(turn / kinds.length) % picks.length]!, false);
  } else if (kind === "upgrade") {
    const options = improvAffordableUpgrades(gs, side);
    buyUpgrade(gs, side, options[Math.floor(turn / kinds.length) % options.length]!, false);
  } else if (kind === "policy") {
    setPolicy(gs, side, POLICIES[Math.floor(turn / kinds.length) % POLICIES.length]!.id, false);
  }
}

/** Fixed cadence replaces the old probability roll: at the default dials,
 *  initiative acts every 14 ticks, with a persistent round-robin choice. */
function improvisationTick(gs: GameState, side: SideId): void {
  const p = TACTICS_BY_ID["improvisation"]!.params;
  gs.aiTimer++;
  const period = Math.max(1, Math.round((p.period ?? 7) / (p.chance ?? 0.5)));
  if (gs.aiTimer >= period) {
    gs.aiTimer = 0;
    aiInitiative(gs, side);
  }
}

/* ================= LOADOUT DRIVERS (the other six loadouts) =================
   The Baseline's tactics are walked off its tactic list above. The
   other six library loadouts play through DRIVERS: decision logic
   ported from the sim harness (sim/matchups.ts for the Sunflower
   Opener and Pig Punish, sim/lab.ts for the four lab archetypes),
   where those loadouts learned to play and were tournament-tested.
   The ports are faithful — same decision order, same 5-tick
   decision cadence, same dials read out of the library — with the
   drivers' working state carried in GameState.aiDrive instead of
   class fields, so a save/reload resumes a driver mid-match. The
   sim harness keeps its own copies for the lab/matchup reports;
   these are the live engine's. */

/** Ticks between a driver's decisions — the sim drivers' cadence. */
const DRIVER_ACT_GAP = 5;

function chebTiles(r1: number, c1: number, r2: number, c2: number): number {
  return Math.max(Math.abs(r1 - r2), Math.abs(c1 - c2));
}

/** The Seed Attack gate dial a loadout fields, read from its library
 *  tactic ref (falling back to the tactic's own default dial). */
function loadoutSeedAttackMin(loadoutId: string): number {
  const ref = LOADOUTS_BY_ID[loadoutId]?.tactics.find((t) => t.tactic === "seed-attack");
  return ref?.dials?.minValue ?? TACTICS_BY_ID["seed-attack"]!.params.minValue ?? 30;
}

/** Plants of a species standing plus seeds of it already queued. */
function driveStanding(gs: GameState, side: SideId, species: PlantId): number {
  return (
    Object.values(gs.sides[side].plants).filter((p) => p.species === species).length +
    gs.sides[side].seedQueue.filter((q) => q.species === species).length
  );
}

/** Plant a Coinflower in an Economy Placement spot (barn flank
 *  first, then back rows). `withCapacity` applies the Planting
 *  Capacity doctrine — the lab archetypes play under it; the
 *  Sunflower Opener's loadout does not list it, so its driver passes
 *  false, exactly as its sim driver does. */
function drivePlantCoin(gs: GameState, side: SideId, withCapacity: boolean): boolean {
  // Walk the ranked plots best-first instead of taking only the
  // top pick: when the best plot is refused — the firing-solution
  // gate above all (a flower row inside a Pod line's footprint is
  // exactly Game 13's loop) — the garden RELOCATES to the next
  // plot instead of retrying the refused one every act until the
  // match ends. The doctrines are checked per plot, in order.
  const adopted = adoptedPlotFormula();
  const ranked = rankEconomyTiles(gs, side, adopted.formula, adopted.exchangeRate);
  for (const spot of ranked) {
    if (withCapacity && !plantingWithinCapacity(gs, side, "coin", spot.r, spot.c)) continue;
    if (barnCheb(side, spot.r, spot.c) > 5) continue; // the Watering Range doctrine
    if (orderSeed(gs, side, "coin", spot.r, spot.c, false)) return true;
  }
  return false;
}

/** Plant in the row right in front of the side's barn, centre-out —
 *  where screens and guards stand. The Planting Capacity doctrine
 *  applies (a planting past capacity is held, not planted). SOIL: a
 *  defensive plant on arid ground matures at ×0.7 HP (for a Bramble
 *  that IS its power — thorn damage per bite is the same on every
 *  soil), so an arid tile is passed over while any non-arid tile in
 *  the row is still free — position decides among sound tiles, soil
 *  vetoes the dry ones; if the whole free row is dry, the first dry
 *  tile is planted anyway (a weak guard beats no guard). */
function drivePlantFront(gs: GameState, side: SideId, species: PlantId): boolean {
  const r = side === "P" ? ROWS - 3 : 2;
  let firstArid: { r: number; c: number } | null = null;
  for (const c of [3, 4, 2, 5, 1, 6, 0, 7]) {
    if (isBarnTile(r, c)) continue;
    if (plantAt(gs, r, c)) continue;
    if (gs.sides[side].seedQueue.some((q) => q.r === r && q.c === c)) continue;
    if (terrainAt(gs, r, c) === "arid") {
      if (!firstArid) firstArid = { r, c };
      continue;
    }
    if (!plantingWithinCapacity(gs, side, species, r, c)) return false;
    return orderSeed(gs, side, species, r, c, false);
  }
  if (firstArid) {
    if (!plantingWithinCapacity(gs, side, species, firstArid.r, firstArid.c)) return false;
    return orderSeed(gs, side, species, firstArid.r, firstArid.c, false);
  }
  return false;
}

/** The Seed Attack tactic, fired immediately (the AI has no order
 *  queue): evaluate the shared tactic for this side at the loadout's
 *  dial and launch the chosen hunter on the evaluation's own safe
 *  route when every gate passes and the hunter is affordable. */
export function driveSeedAttack(gs: GameState, side: SideId, minValue: number): boolean {
  const ev = evaluateSeedAttack(gs, side, minValue, true);
  if (!ev.ready || !ev.route || !ev.species) return false;
  if (gs.sides[side].coins < ANIMALS[ev.species].cost) return false;
  return spawnAnimal(gs, side, ev.species, false, undefined, {
    path: ev.route,
    attackMode: "enroute",
    hunterTargets: ev.targets.map((p) => key(p.r, p.c)),
  });
}

/** Seed Attack's PRESSURE mode fired immediately (the AI has no
 *  order queue): one Chicken down the bottom lane. This is the
 *  launch the retired Chicken Spam tactic used to name; loadouts
 *  that field pressure field it as part of Seed Attack now. */
export function drivePressureChicken(gs: GameState, side: SideId): boolean {
  if (gs.sides[side].coins < ANIMALS.chicken.cost) return false;
  return spawnAnimal(gs, side, "chicken", false, undefined, {
    path: bottomLanePath(side),
    attackMode: "enroute",
  });
}

/** Group plants into clusters linked by Chebyshev distance ≤ 2 (one
 *  animal can sweep a cluster in a single trip). Largest first. */
function driveClusters(plants: Plant[]): Plant[][] {
  const clusters: Plant[][] = [];
  const seen = new Set<string>();
  for (const p of plants) {
    const pk = key(p.r, p.c);
    if (seen.has(pk)) continue;
    const cluster: Plant[] = [];
    const stack = [p];
    seen.add(pk);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      cluster.push(cur);
      for (const q of plants) {
        const qk = key(q.r, q.c);
        if (seen.has(qk)) continue;
        if (chebTiles(q.r, q.c, cur.r, cur.c) <= 2) {
          seen.add(qk);
          stack.push(q);
        }
      }
    }
    clusters.push(cluster);
  }
  clusters.sort((a, b) => b.length - a.length);
  return clusters;
}

/** The side's two FRONT DOOR tiles — where a routed launch sets
 *  out from (animals exit only through the barn's front; see
 *  barnFrontTiles). */
function driveLaunchStarts(side: SideId, blocked: Set<string>): string[] {
  return barnFrontTiles(side)
    .map((t) => key(t.r, t.c))
    .filter((k) => !blocked.has(k));
}

/** The Clump Punish tactic: a Pig at the middle of the biggest
 *  MATURE Coinflower clump (mature only — a growing plant's species
 *  is hidden information, and the punish may not count a flower it
 *  cannot yet know is a flower), one Pig on the field at a time. */
function drivePunishPig(gs: GameState, side: SideId, clumpSize: number): boolean {
  const me = gs.sides[side];
  if (me.coins < ANIMALS.pig.cost) return false;
  if (me.animals.some((a) => a.species === "pig")) return false;
  const clump = driveClusters(
    Object.values(gs.sides[other(side)].plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
  )[0];
  if (!clump || clump.length < clumpSize) return false;
  const blocked = new Set<string>();
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (isBarnTile(r, c)) blocked.add(key(r, c));
  for (const k of gateBlockedTiles(gs)) blocked.add(k); // a stance is a tile the Pig can STAND on — the fence is not one
  const starts = driveLaunchStarts(side, blocked);
  // THE STANCE (frontal slam geometry): the Pig slams the three
  // tiles in front of its facing, so the punish picks a POSITION
  // and a FACING together — a tile in some clump flower's ring,
  // facing that flower, whose frontal row covers the most of the
  // clump at once (the enemy barn in the row breaks ties: a slam
  // that takes flowers and barn together is the punish's best
  // shape). The route ends AT the stance: the Pig walks there,
  // turns on the primary, and slams the row.
  let bestStance: { tile: string; cover: number; score: number; path: string[] } | null = null;
  for (const primary of clump) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const sr = primary.r + dr;
        const sc = primary.c + dc;
        if (sr < 0 || sr >= ROWS || sc < 0 || sc >= COLS) continue;
        const sk = key(sr, sc);
        if (blocked.has(sk)) continue;
        if (Math.abs(primary.r - sr) + Math.abs(primary.c - sc) !== 1) continue;
        if (plantAt(gs, sr, sc)) continue; // the stance must be a tile the Pig can stand on
        const facing = faceToward({ r: sr, c: sc }, primary);
        if (!facing) continue;
        const rowKeys = new Set(slamTilesFrom(sr, sc, facing).map((t) => key(t.r, t.c)));
        let cover = 0;
        for (const p of clump) if (rowKeys.has(key(p.r, p.c))) cover++;
        if (cover < 2) continue; // a stance is only worth it for a real two-for-one
        const barnTouch = slamTilesFrom(sr, sc, facing).some((t) => isOwnBarn(other(side), t.r, t.c));
        const score = cover * 2 + (barnTouch ? 1 : 0);
        if (bestStance && score <= bestStance.score) continue;
        const path = bfsRoute(starts, sk, blocked);
        if (!path) continue;
        // A stance is a promise about FACING on arrival — it only
        // counts if the Pig reaches it AS DRAWN, inside its route
        // cap (12). A stance past the cap would be arrived at
        // loose, facing wherever the loose walk left it.
        if (path.length > ANIMALS.pig.pathCap) continue;
        bestStance = { tile: sk, cover, score, path };
      }
    }
  }
  if (bestStance) {
    return spawnAnimal(gs, side, "pig", false, undefined, { path: bestStance.path, attackMode: "enroute" });
  }
  // No two-for-one stance exists (a strung-out clump): aim at the
  // clump's middle flower (the medoid) and let the Pig work
  // through them one slam-facing at a time.
  let target = clump[0]!;
  let best = Infinity;
  for (const p of clump) {
    const s = clump.reduce((sum, q) => sum + chebTiles(p.r, p.c, q.r, q.c), 0);
    if (s < best) {
      best = s;
      target = p;
    }
  }
  const path = bfsRoute(starts, key(target.r, target.c), blocked);
  if (!path) return false;
  return spawnAnimal(gs, side, "pig", false, undefined, { path, attackMode: "enroute" });
}

/** Is the PUNISH WINDOW open against this side's opponent — a
 *  cluster of MATURE enemy Coinflowers at least `clumpSize` strong
 *  standing revealed on the board (the Clump Punish tactic's own
 *  trigger)? The Punish Window doctrine (library.ts) makes every
 *  loadout — economy builds included — answer this before it
 *  plants: while the window stands open, the Pig's price is held
 *  in reserve and planting spends only the surplus above it. */
function clumpWindowOpen(gs: GameState, side: SideId, clumpSize: number): boolean {
  const clump = driveClusters(
    Object.values(gs.sides[other(side)].plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
  )[0];
  return !!clump && clump.length >= clumpSize;
}

/** The SPREAD screen (lab strategy iteration, 2026-12-05): Brambles
 *  in the front row at the lane column FIRST (the plug — the tile a
 *  lane animal must stop at), then the two flank columns TWO tiles
 *  out. The old screen planted (lane, lane+1, lane−1) — three
 *  Brambles within one tile of the plug — and a single rushing
 *  Chicken chain-ate all three as fragile seeds in one stop while
 *  the farmer watched, then bit the barn. Spread, only the plug is
 *  within reach of a lane animal: it is eaten, replanted at once,
 *  and mature (thorns up) by the next wave, while the flanks mature
 *  untouched and guard the flowers. Replants always refill the
 *  earliest missing screen column. */
const SCREEN_COLS = [3, 1, 5];
function drivePlantScreen(gs: GameState, side: SideId): boolean {
  const me = gs.sides[side];
  const r = side === "P" ? ROWS - 3 : 2;
  const have = new Set<number>();
  for (const p of Object.values(me.plants)) if (p.r === r && p.species === "bramble") have.add(p.c);
  for (const q of me.seedQueue) if (q.r === r && q.species === "bramble") have.add(q.c);
  // SOIL: the screen still fills all three columns, but when the
  // plug's tile is ARID (a ×0.7 plug: 42 HP — thorns stay 15 on
  // every soil; HP is the Bramble's soil-scaled power) and
  // another missing column stands on FERTILE soil, the fertile
  // column is planted first and the plug one decision later — the
  // spread geometry is unchanged, only the fill order follows the
  // ground. In every other case the plug goes in first, as always.
  const missing = SCREEN_COLS.filter((c) => {
    if (have.has(c)) return false;
    if (plantAt(gs, r, c)) return false;
    if (gs.sides[other(side)].plants[key(r, c)]) return false; // a foe plant holds the tile
    return true;
  });
  if (missing.length === 0) return false;
  let order = missing;
  if (
    missing.length > 1 &&
    terrainAt(gs, r, missing[0]!) === "arid" &&
    missing.some((c) => terrainAt(gs, r, c) === "fertile")
  ) {
    order = [...missing].sort(
      (a, b) => terrainMultAt(gs, r, b) - terrainMultAt(gs, r, a),
    );
  }
  for (const c of order) {
    if (!plantingWithinCapacity(gs, side, "bramble", r, c)) return false;
    return orderSeed(gs, side, "bramble", r, c, false);
  }
  return false;
}

/** The screen's FARMER DISCIPLINE (same lab iteration): between
 *  waves, the farmer's idle time is repair time. Whenever the barn
 *  is hurt, no enemy animal is near it, and he holds no repair work
 *  already, the driver queues him ONE repair unit (10 HP for
 *  🪙 1 — the ordinary queued-repair mechanic). A wave's ~36 HP of
 *  bites costs ~4 coins and a fraction of the inter-wave lull to
 *  undo; unrepaired, the same bites simply accumulate to a kill. */
function driveScreenRepair(gs: GameState, side: SideId): void {
  const me = gs.sides[side];
  if (me.barnHP >= me.barnMax) return;
  const f = me.farmers[0];
  if (!f) return;
  if (f.tasks.some((t) => t.kind === "repair")) return;
  const threatNear = gs.sides[other(side)].animals.some((a) => barnCheb(side, a.r, a.c) <= 2);
  if (threatNear) return;
  queueRepairUnit(gs, side);
}

/* ----- Sunflower Opener (driver ported from sim/matchups.ts) ----- */
const OPENER_COIN_CAP = 6; // back-row Coinflowers before just saving

function openerDriverTick(gs: GameState, side: SideId): void {
  if (gs.gameOver || gs.tick < gs.aiDrive.nextAct) return;
  gs.aiDrive.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];
  const standing = Object.values(me.plants);
  const coinStanding = standing.filter((p) => p.species === "coin").length;
  const coinQueued = me.seedQueue.filter((q) => q.species === "coin").length;
  // The Opener's own planting rule: never beyond the Watering Range
  // doctrine (5 tiles from the barn).
  const plant = (species: PlantId, r: number, c: number): boolean => {
    if (barnCheb(side, r, c) > 5) return false;
    return orderSeed(gs, side, species, r, c, false);
  };

  // 1) The opening: two Coinflowers in the Economy Placement zones,
  //    no reserve yet.
  if (coinStanding + coinQueued < 2) {
    const spot = pickEconomyTile(gs, side);
    if (spot) plant("coin", spot.r, spot.c);
    return;
  }
  // 1b) THE PUNISH WINDOW (doctrine — library.ts): past the opening
  //     pair, a mature enemy flower cluster is answered with the
  //     Pig before the hunt and before any planting — an economy
  //     build is not exempt from punishing greed, and while the
  //     cluster stands, steps 3–4 hold the Pig's price and plant
  //     only from the surplus above it.
  const clumpSize = TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3;
  const windowOpen = clumpWindowOpen(gs, side, clumpSize);
  if (windowOpen && drivePunishPig(gs, side, clumpSize)) return;
  // 2) The hunter: time-sensitive, so it outranks further planting.
  //    The chooser picks the species; the launch is direct (the AI
  //    has no queue), on the evaluation's safe route.
  const ev = evaluateSeedAttack(gs, side, loadoutSeedAttackMin("sunflower-opener"), true);
  if (ev.ready && ev.route && ev.species) {
    spawnAnimal(gs, side, ev.species, false, undefined, {
      path: ev.route,
      attackMode: "enroute",
      hunterTargets: ev.targets.map((p) => key(p.r, p.c)),
    });
    return;
  }
  // 3) At 4+ standing Coinflowers, a Bramble directly in front of
  //    the group — animals chewing it step into the defense ring.
  //    (While the punish window is open it also holds the Pig's
  //    price, like every other planting.)
  const brambleUp =
    standing.some((p) => p.species === "bramble") || me.seedQueue.some((q) => q.species === "bramble");
  if (
    coinStanding >= 4 && !brambleUp &&
    me.coins >= ANIMALS.chicken.cost + PLANTS.bramble.cost &&
    (!windowOpen || me.coins - PLANTS.bramble.cost >= ANIMALS.pig.cost)
  ) {
    const cols = standing.filter((p) => p.species === "coin").map((p) => p.c).sort((a, b) => a - b);
    const mid = cols[Math.floor(cols.length / 2)] ?? 3;
    if (plant("bramble", side === "P" ? ROWS - 4 : 3, mid)) return;
  }
  // 4) Threshold not met: keep filling the back rows, but hold the
  //    30-coin chicken reserve once the opening pair is down — and
  //    the Pig's price instead while the punish window is open.
  const reserve = windowOpen ? ANIMALS.pig.cost : ANIMALS.chicken.cost;
  if (coinStanding + coinQueued < OPENER_COIN_CAP && me.coins >= reserve + PLANTS.coin.cost) {
    const spot = pickEconomyTile(gs, side);
    if (spot) plant("coin", spot.r, spot.c);
  }
}

/* ----- Pig Punish (driver ported from sim/matchups.ts) ----- */
function pigPunishDriverTick(gs: GameState, side: SideId): void {
  if (gs.gameOver || gs.tick < gs.aiDrive.nextAct) return;
  gs.aiDrive.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];

  // 1) Token defense: two Snappers in front of the barn, then stop.
  const snappers =
    Object.values(me.plants).filter((p) => p.species === "snapper").length +
    me.seedQueue.filter((q) => q.species === "snapper").length;
  if (snappers < 2) {
    const r = side === "P" ? ROWS - 3 : 2;
    for (const c of [3, 4]) {
      if (orderSeed(gs, side, "snapper", r, c, false)) return;
    }
    return;
  }
  // 2) The Clump Punish tactic, repeated as affordable.
  const clumpSize = TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3;
  drivePunishPig(gs, side, clumpSize);
}

/* ----- Pressure Offense (driver ported from sim/lab.ts) ----- */
function pressureDriverTick(gs: GameState, side: SideId): void {
  if (gs.gameOver || gs.tick < gs.aiDrive.nextAct) return;
  gs.aiDrive.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];
  // Opening: exactly one Coinflower before any pressure.
  if (driveStanding(gs, side, "coin") < 1) {
    if (me.coins >= PLANTS.coin.cost) drivePlantCoin(gs, side, true);
    return;
  }
  // Seed Attack spends first (the library's listed order) — its
  // pressure mode leads, the archetype's bet: constant pressure
  // before saved hunts.
  if (drivePressureChicken(gs, side)) return;
  // Seed Attack at the loadout's aggressive dial.
  if (driveSeedAttack(gs, side, loadoutSeedAttackMin("pressure-offense"))) return;
  // Transition: pressure established → grow toward 3 flowers.
  if (me.animals.length >= 2 && driveStanding(gs, side, "coin") < 3) drivePlantCoin(gs, side, true);
}

/* ----- Bramble Screen (driver ported from sim/lab.ts) ----- */
function screenDriverTick(gs: GameState, side: SideId): void {
  if (gs.gameOver || gs.tick < gs.aiDrive.nextAct) return;
  gs.aiDrive.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];
  // The farmer's time is part of the screen: between waves he
  // repairs (see driveScreenRepair).
  driveScreenRepair(gs, side);
  // The screen itself is SPREAD — plug on the lane column, flanks
  // two columns out (see drivePlantScreen) — and it is refilled
  // before anything else spends.
  if (driveStanding(gs, side, "bramble") < 3) {
    if (me.coins >= PLANTS.bramble.cost) drivePlantScreen(gs, side);
    return;
  }
  if (driveStanding(gs, side, "coin") < 2) {
    if (me.coins >= PLANTS.coin.cost) drivePlantCoin(gs, side, true);
    return;
  }
  if (driveSeedAttack(gs, side, loadoutSeedAttackMin("bramble-screen"))) return;
  drivePressureChicken(gs, side);
}

/* ----- Long Garden (driver ported from sim/lab.ts) ----- */
function longGardenDriverTick(gs: GameState, side: SideId): void {
  if (gs.gameOver || gs.tick < gs.aiDrive.nextAct) return;
  gs.aiDrive.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];
  const flowers = driveStanding(gs, side, "coin");
  // THE PUNISH WINDOW (doctrine — library.ts) runs BEFORE any
  // planting, whatever stage the garden is at. "Not ready yet" is
  // not a defense: a hoarder that only ever plants loses its whole
  // garden — and then the game — to the first opponent who attacks
  // while it builds (the player's 537-tick win over this loadout,
  // diagnosed in the lab report: zero launches all game, because
  // the build order never completed, the reserve was never held,
  // and the mature clusters the player stood up were a target for
  // nothing this loadout fielded). So:
  //  - a mature enemy flower cluster (the Clump Punish trigger) is
  //    answered with the Pig the moment it is affordable, and while
  //    the cluster stands, planting holds the Pig's price — only
  //    the surplus above 🪙 50 may plant;
  //  - under pressure (the barn bitten, or an enemy animal on the
  //    field), a hunt at the tactic's STANDARD gate (🪙 30 of
  //    reachable plantings) also outranks planting.
  const clumpSize = TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3;
  const windowOpen = clumpWindowOpen(gs, side, clumpSize);
  if (windowOpen && drivePunishPig(gs, side, clumpSize)) return;
  const underPressure = me.barnHP < me.barnMax || gs.sides[other(side)].animals.length > 0;
  if (underPressure && flowers >= 2 && driveSeedAttack(gs, side, TACTICS_BY_ID["seed-attack"]!.params.minValue ?? 30)) return;
  // ECONOMY FIRST while the garden is incomplete: the next flower
  // is bought before any hunt is considered. (The hunter-first
  // ordering starved the garden outright on the 12-row board —
  // hunts fire the moment 🪙 30 lands, so the "plant from surplus
  // above the reserve" branch never saw a surplus: the garden sat
  // at its opening pair for a whole game while the driver launched
  // six hunters. A Long Garden that never gardens is not Long
  // Garden; the hunter is HELD for enemy plantings, and it gets
  // its turn from the completed garden's surplus.)
  if (flowers < 6) {
    // Spend-promptly overflow (lab iteration 2): 4+ flowers and a
    // full bank — the late pressure starts from the surplus instead
    // of waiting for a sixth flower that may never stand.
    if (flowers >= 4 && me.coins >= 75 && drivePressureChicken(gs, side)) return;
    // While the punish window stands open, planting holds the
    // Pig's price (see above) — a replant never eats the punish.
    const mayPlant = !windowOpen || me.coins - PLANTS.coin.cost >= ANIMALS.pig.cost;
    if (mayPlant && me.coins >= PLANTS.coin.cost && drivePlantCoin(gs, side, true)) return;
  }
  // The Bramble transition: at 4+ flowers, one Bramble in front of
  // the group, bought from the surplus above the hunter reserve —
  // and, while the window is open, above the Pig's price too.
  if (
    flowers >= 4 && driveStanding(gs, side, "bramble") < 1 &&
    me.coins - PLANTS.bramble.cost >= (windowOpen ? ANIMALS.pig.cost : 30)
  ) {
    if (drivePlantFront(gs, side, "bramble")) return;
  }
  if (flowers >= 2 && driveSeedAttack(gs, side, loadoutSeedAttackMin("long-garden"))) return;
  // The garden is complete (6 flowers + the Bramble): the reserve
  // dissolves into late pressure.
  if (flowers >= 6) drivePressureChicken(gs, side);
}

/* ----- Adaptive (driver ported from sim/lab.ts) -----
   Postures are read from the opponent's REVEALED state only: mature
   Coinflowers (a growing plant's species is hidden), launches
   actually seen, animals actually approaching. The posture machinery
   (2 confirming reads, the 100-tick minimum hold with Punish
   pre-empting) lives in GameState.aiDrive. */
type AiPosture = "garden" | "screen" | "punish";

function adaptiveReadPosture(gs: GameState, side: SideId): AiPosture {
  const d = gs.aiDrive;
  const foe = gs.sides[other(side)];
  const matureCoins = Object.values(foe.plants).filter(
    (p) => p.species === "coin" && stageOf(p) === "mature",
  ).length;
  if (matureCoins >= 3) {
    if (d.clumpSince === null) d.clumpSince = gs.tick;
    return "punish";
  }
  d.clumpSince = null;
  // Pressure arrives single-file, so the signal reads the launch
  // cadence and the approach, not a headcount of animals alive.
  const recentLaunches = d.foeLaunches.filter((t) => gs.tick - t <= 150).length;
  const approaching = foe.animals.some((a) => barnCheb(side, a.r, a.c) <= 6);
  if (recentLaunches >= 2 || approaching) return "screen";
  return "garden";
}

function adaptiveDriverTick(gs: GameState, side: SideId): void {
  const d = gs.aiDrive;
  const me = gs.sides[side];
  const foe = gs.sides[other(side)];
  // Bookkeeping every tick: the foe's launches (new animal ids
  // appearing on the field). Ids are never reused, so the seen list
  // only needs the ids of animals currently alive.
  {
    const seen = new Set(d.seenFoeIds);
    for (const a of foe.animals) {
      if (!seen.has(a.id)) d.foeLaunches.push(gs.tick);
    }
    d.seenFoeIds = foe.animals.map((a) => a.id);
    d.foeLaunches = d.foeLaunches.filter((t) => gs.tick - t <= 150);
  }
  if (gs.gameOver || gs.tick < d.nextAct) return;
  d.nextAct = gs.tick + DRIVER_ACT_GAP;

  // Posture switching: the signal must hold for 2 consecutive
  // reads, and a posture once taken is held at least 100 ticks —
  // without the hold, the approach signal flapped 160 times in 30
  // lab runs as chickens crossed the 6-tile band and died. PUNISH
  // pre-empts the hold: a flower clump is a perishable opportunity.
  const want = adaptiveReadPosture(gs, side);
  const held = d.lastSwitchTick >= 0 && gs.tick - d.lastSwitchTick < 100;
  if (want !== d.posture && !(held && want !== "punish")) {
    if (d.pendingPosture === want) d.pendingReads++;
    else {
      d.pendingPosture = want;
      d.pendingReads = 1;
    }
    if (d.pendingReads >= 2) {
      d.posture = want;
      d.pendingPosture = null;
      d.pendingReads = 0;
      d.lastSwitchTick = gs.tick;
    }
  } else {
    d.pendingPosture = null;
    d.pendingReads = 0;
  }

  if (d.posture === "punish") {
    if (drivePunishPig(gs, side, TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3)) return;
    // Seed Attack still runs — but never out of the Pig's savings.
    if (me.coins >= ANIMALS.pig.cost + ANIMALS.chicken.cost) {
      driveSeedAttack(gs, side, loadoutSeedAttackMin("adaptive"));
    }
    return;
  }
  if (d.posture === "screen") {
    // The screen posture fields the same screen the Bramble Screen
    // loadout does — spread tiles, and the farmer repairs between
    // waves (the lab strategy iteration's two fixes).
    driveScreenRepair(gs, side);
    if (driveStanding(gs, side, "bramble") < 3) {
      if (me.coins >= PLANTS.bramble.cost) drivePlantScreen(gs, side);
      return;
    }
    driveSeedAttack(gs, side, loadoutSeedAttackMin("adaptive"));
    return;
  }
  // garden
  if (driveStanding(gs, side, "coin") < 4) {
    if (me.coins >= PLANTS.coin.cost) drivePlantCoin(gs, side, true);
    return;
  }
  if (driveSeedAttack(gs, side, loadoutSeedAttackMin("adaptive"))) return;
  drivePressureChicken(gs, side);
}

/** Run the opponent's fielded loadout for one tick. The fielded
 *  loadout is the match's own (GameState.oppLoadout — the picker's
 *  choice, Baseline by default): its tactic list is walked in
 *  loadout order (the Baseline's Mirror Opponent and Improvisation
 *  run there), and a loadout with a driver runs its driver. This is
 *  the ONLY way the opponent acts — change the loadout in the
 *  library, or pick a different one at match start, and this is what
 *  changes. */
/** ============================ ROW SWEEP ============================
 *  The player-derived loadout, transcribed from the player's own
 *  live game against Long Garden (2026-12-05; the full read is in
 *  the library's born-from note). Its shape, in his sequence:
 *  a tight 2×2 garden on the fertile row — Bramble + Snapper on
 *  the front row, Coinflowers behind — then ONE early Chicken on a
 *  long route that SWEEPS the enemy's garden row laterally, eating
 *  the whole planting line (his ate seven plantings, replants
 *  included, then bit the barn), the economy expanding behind the
 *  screen the whole time, and a Pig on a perimeter route (up the
 *  west edge, across the garden row, in to the barn) as the second
 *  wave. Ported to the 11-row board and the current route caps:
 *  the sweep traverses the densest three columns of the enemy's
 *  densest planting row from the row beside it, and loose
 *  continuation + en-route engagement do the rest, as his did.
 *  One animal out at a time — the cadence is the discipline. */
export interface RowSweepState {
  nextAct: number;
  phase: number;
  count: number;
}

export function driveRowSweep(gs: GameState, side: SideId, st: RowSweepState): void {
  if (gs.gameOver || gs.tick < st.nextAct) return;
  st.nextAct = gs.tick + DRIVER_ACT_GAP;
  const me = gs.sides[side];
  const foe = gs.sides[other(side)];
  const P_ = side === "P";
  const frontRow = P_ ? 6 : 4; // the fertile row nearest the middle, facing the enemy
  const backRow = P_ ? 7 : 3;
  const spawnRow = P_ ? ROWS - 3 : 2;
  const plantAtMe = (r: number, c: number) => me.plants[key(r, c)] ?? foe.plants[key(r, c)];
  const myPlants = Object.values(me.plants);
  const queued = (species: PlantId, r: number, c: number) =>
    me.seedQueue.some((q) => q.species === species && q.r === r && q.c === c) ||
    (!!me.plants[key(r, c)] && me.plants[key(r, c)]!.species === species);
  const tryPlant = (species: PlantId, r: number, c: number): boolean => {
    if (me.coins < PLANTS[species].cost) return false;
    if (plantAtMe(r, c)) return false;
    if (me.seedQueue.some((q) => q.r === r && q.c === c)) return false;
    return orderSeed(gs, side, species, r, c, false);
  };

  // The enemy's densest planting row (plantings are observable;
  // species of growing ones are not — the count is plantings, any
  // age, exactly what his chicken swept). THE LAB'S COMPLETION:
  // his game's garden happened to stand in one row; the general
  // shape his sweep answers is the garden MASS, so the trigger
  // also reads the largest Chebyshev-linked cluster of plantings
  // and sweeps its median row when the mass is ≥ 4 even if no
  // single row holds 3.
  const rowCounts = new Map<number, number>();
  for (const p of Object.values(foe.plants)) rowCounts.set(p.r, (rowCounts.get(p.r) ?? 0) + 1);
  let denseRow = -1;
  let denseCount = 0;
  for (const [r, n] of rowCounts) if (n > denseCount) { denseCount = n; denseRow = r; }
  {
    const all = Object.values(foe.plants);
    const seen = new Set<string>();
    let bestCluster: Plant[] = [];
    for (const p of all) {
      const pk = key(p.r, p.c);
      if (seen.has(pk)) continue;
      const cluster: Plant[] = [];
      const stack = [p];
      seen.add(pk);
      while (stack.length) {
        const cur = stack.pop()!;
        cluster.push(cur);
        for (const q of all) {
          const qk = key(q.r, q.c);
          if (seen.has(qk)) continue;
          if (Math.max(Math.abs(q.r - cur.r), Math.abs(q.c - cur.c)) <= 2) {
            seen.add(qk);
            stack.push(q);
          }
        }
      }
      if (cluster.length > bestCluster.length) bestCluster = cluster;
    }
    if (bestCluster.length >= 4) {
      const rows = bestCluster.map((p) => p.r).sort((a, b) => a - b);
      const medRow = rows[Math.floor(rows.length / 2)]!;
      const medCount = bestCluster.filter((p) => p.r === medRow).length;
      if (denseCount < 3) {
        denseRow = medRow;
        denseCount = Math.max(medCount, 3); // the cluster trigger counts as a sweepable row
      }
    }
  }

  const animalsOut = me.animals.length > 0;

  if (st.phase === 0) {
    // THE BLOCK, in his order: back-left Coinflower, front-left
    // Bramble, back-right Coinflower, front-right Snapper, then a
    // third Coinflower behind. One seed in flight at a time.
    // THE STAGGER (the lab's completion, from his own Seed Attack
    // doctrine): a fresh cluster of plantings is exactly what a
    // hunt eats — against a hunting opponent the unstaggered
    // block was eaten sprout by sprout and the replant loop
    // starved the sweep forever (measured: 0 waves flown, barn
    // down by ~tick 500 against the Opener, the Screen, Pressure
    // and Long Garden alike). So the next block seed goes in only
    // once every standing block plant is past the sprout window
    // (age ≥ 35): at most one young planting stands at a time,
    // worth 🪙 10 alone — under every hunt's gate.
    // ORDER, the lab's completion: his live order interleaved the
    // flowers (coin, bramble, coin, snapper, coin) because nothing
    // hunted him. Against a hunting opponent that order is a
    // harvest: each hunt Chicken eats the young front pair and the
    // block never stands (measured above). His own doctrine —
    // kills before planting, screen before garden — puts the
    // DEFENDERS first: Bramble and Snapper mature behind the
    // stagger, and only then do the flowers go in behind them.
    const block: [PlantId, number, number][] = [
      ["bramble", frontRow, 4],
      ["snapper", frontRow, 5],
      ["coin", backRow, 4],
      ["coin", backRow, 5],
      ["coin", backRow, 3],
    ];
    const next = block.find(([sp, r, c]) => !queued(sp, r, c));
    if (!next) { st.phase = 1; return; }
    const youngStanding = block.some(([, r, c]) => {
      const p = me.plants[key(r, c)];
      return !!p && p.age < 35;
    });
    if (me.seedQueue.length === 0 && !youngStanding) tryPlant(next[0], next[1], next[2]);
    return;
  }

  // Expansion behind the screen (phases ≥ 1, when no sweep is
  // being saved for): up to six Coinflowers standing. THE LAB'S
  // COMPLETION (his own recorded doctrine — animal spam is
  // answered with a Bramble screen and kills before planting):
  // while an enemy animal stands in my half, expansion HOLDS and
  // the front row's open flank spots take Brambles first — his
  // source game never showed this because no pressure ever came,
  // but it is the answer his doctrine gives, and without it the
  // transcribed line bleeds its barn to any loadout that streams
  // Chickens back.
  const expandSpots: [number, number][] = [[backRow, 2], [backRow, 6], [frontRow, 3], [frontRow, 6]];
  const coinCount = myPlants.filter((p) => p.species === "coin").length + me.seedQueue.filter((q) => q.species === "coin").length;
  const foeInMyHalf = Object.values(foe.animals).some((a) => (P_ ? a.r >= 5 : a.r <= 5));
  const maybeExpand = (): void => {
    if (me.seedQueue.length > 0) return;
    if (foeInMyHalf) {
      for (const c of [3, 6]) {
        if (!plantAtMe(frontRow, c)) {
          tryPlant("bramble", frontRow, c);
          return;
        }
      }
      return; // hold expansion while the pressure is in my half
    }
    if (coinCount >= 6) return;
    // A broken block is rebuilt before the garden grows: the front
    // pair (Bramble, Snapper) and any lost flower spot refill in
    // his build order — a garden with its screen eaten is not
    // expanded, it is restored.
    const block: [PlantId, number, number][] = [
      ["bramble", frontRow, 4], ["snapper", frontRow, 5], ["coin", backRow, 4],
      ["coin", backRow, 5], ["coin", backRow, 3],
    ];
    for (const [sp, r, c] of block) {
      if (!queued(sp, r, c)) {
        tryPlant(sp, r, c);
        return;
      }
    }
    for (const [r, c] of expandSpots) {
      if (!plantAtMe(r, c) && !me.seedQueue.some((q) => q.r === r && q.c === c)) {
        tryPlant("coin", r, c);
        return;
      }
    }
  };

  if (animalsOut) return; // one animal at a time — wait for the wave to finish

  // THE PIG (second wave and every cycle after the first sweep):
  // the perimeter route — up the west edge, across the enemy's
  // garden row, in to the barn.
  if (st.phase >= 2 && me.coins >= ANIMALS.pig.cost && denseCount >= 3) {
    const dir = P_ ? -1 : 1;
    const path: string[] = [];
    const push = (r: number, c: number) => {
      const k = key(r, c);
      if (path[path.length - 1] !== k) path.push(k);
    };
    push(spawnRow, 2);
    push(spawnRow, 1);
    for (let r = spawnRow + dir; r !== denseRow + dir; r += dir) push(r, 1);
    for (let c = 2; c <= 5; c++) push(denseRow, c);
    const barnRow = P_ ? 2 : ROWS - 3;
    for (let r = denseRow + dir; r !== barnRow + dir; r += dir) push(r, 5);
    if (spawnAnimal(gs, side, "pig", false, undefined, { path, attackMode: "enroute" })) {
      st.count++;
      st.phase = 2;
      return;
    }
  }

  // THE CHICKEN SWEEP: the enemy's densest planting row has ≥ 3
  // plantings and the purse holds a Chicken — fly the traverse.
  if (me.coins >= ANIMALS.chicken.cost && denseCount >= 3 && denseRow >= 0) {
    const inRow = Object.values(foe.plants).filter((p) => p.r === denseRow).map((p) => p.c);
    let bestW = 0;
    let bestN = -1;
    for (let w = 0; w <= COLS - 3; w++) {
      const n = inRow.filter((c) => c >= w && c <= w + 2).length;
      if (n > bestN) { bestN = n; bestW = w; }
    }
    const approachRow = P_ ? denseRow + 1 : denseRow - 1;
    const AR = approachRow >= 0 && approachRow < ROWS && !isBarnTile(approachRow, bestW) ? approachRow : denseRow;
    const startCol = Math.min(5, Math.max(2, bestW));
    const path: string[] = [];
    const push = (r: number, c: number) => {
      const k = key(r, c);
      if (path[path.length - 1] !== k) path.push(k);
    };
    push(spawnRow, startCol);
    for (let c = startCol; c !== bestW; c += Math.sign(bestW - c)) push(spawnRow, c);
    const dir = P_ ? -1 : 1;
    for (let r = spawnRow + dir; r !== AR + dir; r += dir) push(r, bestW);
    push(AR, bestW + 1);
    push(AR, bestW + 2);
    if (spawnAnimal(gs, side, "chicken", false, undefined, { path, attackMode: "enroute" })) {
      st.count++;
      st.phase = 2;
      return;
    }
  }

  // THE COUNTER-PUNCH (the lab's completion, from his spend
  // ranking): when the sweep isn't flying and the purse is deep,
  // a Seed Attack hunt at the standard gate spends the surplus on
  // the enemy's new plantings — his line never lets coins sit
  // while the enemy plants.
  if (st.phase >= 1 && me.coins >= 60 && driveSeedAttack(gs, side, 30)) {
    st.count++;
    return;
  }

  maybeExpand();
}

/* ============================== PLAYS — THE PLAYBOOK ==============================
   A PLAY is a named FORMATION: an ordered list of plantings on
   named tiles (library.ts PLAYS — the Pod Front Line from the
   player's own rush game, the Triangle from the game before it).
   A play is not an opening: it can be run at ANY point in a match,
   and re-run after the garden is wrecked — it simply orders the
   steps that aren't already standing, in formation order. Two
   executors share the step logic below:
   - the PLAYER runs a play from the Strategies view: its seed
     orders join his order queue in formation order (runPlay) —
     his queue, his coins, charged at execution like every order;
   - an AI loadout built on a play (Pod Rush) runs it through
     orderSeed directly, one step per decision (playRushDriverTick).
   Steps are written in the PLAYER's orientation; the opponent's
   executor mirrors them (flipRow + column mirror, the same flip
   the Mirror Opponent tactic uses). A step whose tile is held by
   a standing GATE section is skipped while the fence stands — the
   gate sits right on the rush's reinforcement row, which is the
   point of it — and a play re-run after the section falls fills
   the step in. */
export interface PlayRushState {
  nextAct: number;
  phase: number;
  doneSteps: number[];
  gateSkipped: number[];
}

/** A play step's tile for a side: the formation is written from
 *  the player's seat; the opponent's is the board flip of it. */
export function playStepTile(sideId: SideId, step: { r: number; c: number }): { r: number; c: number } {
  return sideId === "P" ? { r: step.r, c: step.c } : { r: flipRow(step.r), c: COLS - 1 - step.c };
}

/** Where one play step stands for a side right now:
 *  - "done": the planting stands (or a seed for the tile is
 *    already queued, or another plant holds the tile — the shape
 *    adapts; a play never evicts);
 *  - "gate": a standing gate section holds the tile — the step
 *    waits for an animal to open it;
 *  - "open": the step can be ordered now. */
export function playStepStatus(gs: GameState, sideId: SideId, play: PlayDef, idx: number): "done" | "gate" | "open" {
  const step = play.steps[idx];
  if (!step) return "done";
  const t = playStepTile(sideId, step);
  if (gateStandingAt(gs, t.r, t.c)) return "gate";
  const mine = gs.sides[sideId];
  if (plantAt(gs, t.r, t.c)) return "done";
  if (mine.seedQueue.some((q) => q.r === t.r && q.c === t.c)) return "done";
  if (mine.orderQueue.some((o) => o.kind === "seed" && o.r === t.r && o.c === t.c)) return "done";
  return "open";
}

export interface PlayRunResult {
  queued: number;
  alreadyStanding: number;
  gateBlocked: number;
}

/** Run a play for the PLAYER: every open step joins his order
 *  queue as a seed order, in formation order (the queue charges at
 *  execution and pools for unaffordable heads, as always). Steps
 *  already standing are counted, gate-held steps are counted and
 *  skipped — re-running the play after the fence falls fills
 *  them. Returns the tallies for the caller's feedback line. */
export function runPlay(gs: GameState, sideId: SideId, playId: string, notify: Notify = silent): PlayRunResult {
  const play = PLAYS_BY_ID[playId];
  const res: PlayRunResult = { queued: 0, alreadyStanding: 0, gateBlocked: 0 };
  if (!play) return res;
  recordAction(gs, sideId, "run-play", { id: playId }, "executed");
  for (let i = 0; i < play.steps.length; i++) {
    const status = playStepStatus(gs, sideId, play, i);
    if (status === "done") {
      res.alreadyStanding++;
      continue;
    }
    if (status === "gate") {
      res.gateBlocked++;
      continue;
    }
    const step = play.steps[i]!;
    const t = playStepTile(sideId, step);
    if (enqueueSeedOrder(gs, sideId, step.species as PlantId, t.r, t.c, notify)) res.queued++;
  }
  if (res.queued > 0) {
    logEvent(
      gs, sideId, "queue",
      "📋 Play queued: " + play.icon + " " + play.name + " — " + res.queued + " seed order" + (res.queued === 1 ? "" : "s") +
        (res.gateBlocked > 0 ? " · " + res.gateBlocked + " step" + (res.gateBlocked === 1 ? "" : "s") + " held by the 🚧 gate" : ""),
    );
  }
  return res;
}

/* ----- Pod Rush (play) — the loadout that fields the Pod Front
   Line play as its whole opening -----
   Phase 0 runs the play one step per decision, in formation
   order: the two Pods sprint for the far edge of the fertile band
   (the rush the player wrecked the Baseline with), the flowers go
   in behind them, and the Snapper step — D6 mirrored, a gate tile
   — waits on the fence: the play skips it and comes back for it
   in phase 1 once an animal has chewed the section down. Phase 1
   is the follow-through: the skipped step, economy to four
   flowers, Seed Attack at its standard gate, and pressure from a
   deep purse. */
/** The Pod Rush driver, seat-parameterized with its state
 *  carried by the caller (the live engine carries it in
 *  GameState.aiDrive.play; the sim yard carries its own, the same
 *  arrangement as driveRowSweep). */
export function drivePlayRush(gs: GameState, side: SideId, st: PlayRushState): void {
  if (gs.gameOver || gs.tick < st.nextAct) return;
  st.nextAct = gs.tick + DRIVER_ACT_GAP;
  const play = PLAYS_BY_ID["pod-front-line"];
  if (!play) return;
  const me = gs.sides[side];

  if (st.phase === 0) {
    for (let i = 0; i < play.steps.length; i++) {
      if (st.doneSteps.includes(i)) continue;
      const status = playStepStatus(gs, side, play, i);
      if (status === "done") {
        st.doneSteps.push(i);
        return;
      }
      if (status === "gate") {
        // The fence holds this step (the Snapper's tile): skip it
        // for now — phase 1 retries it once the section falls.
        st.doneSteps.push(i);
        st.gateSkipped.push(i);
        return;
      }
      const step = play.steps[i]!;
      const t = playStepTile(side, step);
      const species = step.species as PlantId;
      if (me.coins < PLANTS[species].cost) return; // pool for the step; the play waits
      // A refusal (capacity/contested doctrine) spends the step:
      // the play is a shape, not a suicide pact.
      orderSeed(gs, side, species, t.r, t.c, false);
      st.doneSteps.push(i);
      return;
    }
    st.phase = 1;
    return;
  }

  // Phase 1 — the follow-through.
  for (const i of st.gateSkipped.slice()) {
    const status = playStepStatus(gs, side, play, i);
    if (status === "done") {
      st.gateSkipped.splice(st.gateSkipped.indexOf(i), 1);
      continue;
    }
    if (status === "open") {
      const step = play.steps[i]!;
      const t = playStepTile(side, step);
      const species = step.species as PlantId;
      if (me.coins >= PLANTS[species].cost && orderSeed(gs, side, species, t.r, t.c, false)) {
        st.gateSkipped.splice(st.gateSkipped.indexOf(i), 1);
      }
      return; // the recovered step outranks everything else this decision
    }
  }
  if (driveStanding(gs, side, "coin") < 4 && me.coins >= PLANTS.coin.cost && drivePlantCoin(gs, side, true)) return;
  if (driveSeedAttack(gs, side, loadoutSeedAttackMin("play-rush"))) return;
  if (me.coins >= 60) drivePressureChicken(gs, side);
}

/* ================= CAMPAIGN — WORLDS =================
   Campaign stages define terrain, fences, standing enemy forces and
   the defending loadout. Harder stages also raise enemy barn health.
   Both purses still start at 45 coins; no free upgrades are granted.
   worldGrantValue measures only the starting forces, not barn health. */
export interface WorldPlantGrant {
  species: PlantId;
  r: number;
  c: number;
}
export interface WorldAnimalGrant {
  species: AnimalId;
  /** Start inside a fenced pen and chew through its screen before advancing. */
  penned?: boolean;
  /** Preferred starting tile near the enemy barn. Blocked tiles are
   *  relocated within the barn area for the selected map. */
  r: number;
  c: number;
}
export interface WorldDef {
  /** Campaign map, independent of its enemy head start. */
  mapId?: string;
  /** Campaign enemy barn maximum, independent of upgrades. */
  enemyBarnHP?: number;
  id: string;
  /** World number (display order in the hub — the map's path runs
   *  easy→hard, so this is also the difficulty order). */
  n: number;
  icon: string;
  name: string;
  /** Short label for the map node (the full name shows in the
   *  detail view). */
  mapName: string;
  /** Difficulty label, graded by the field deficit (see the
   *  section header). */
  difficulty: "Easy" | "Moderate" | "Hard" | "Brutal";
  /** What the label rests on — the deficit it was priced from,
   *  shown in the detail view until real results replace it. */
  difficultyBasis: string;
  /** The defending AI loadout (a library loadout id). */
  oppLoadout: string;
  /** The gate this world plays under; null = no gate. */
  gate: GateLayout | null;
  /** Terrain permutations: rows re-dealt to a soil kind (the
   *  mirror row gets the same kind — the board stays symmetric).
   *  Null = the canonical bands. */
  terrainRows: { rows: number[]; kind: "f" | "n" | "a" }[] | null;
  /** Mature, full-water plants standing at the first tick. */
  enemyPlants: WorldPlantGrant[];
  playerPlants: WorldPlantGrant[];
  /** Enemy animals starting near their barn, marching toward the player. */
  enemyAnimals: WorldAnimalGrant[];
  /** Explicit siege formations may occupy the entire orchard across midfield. */
  forwardPlants?: boolean;
  /** The field deficit, stated plainly for the detail view:
   *  "You start against: …". */
  deficit: string;
  /** One line for the detail view. */
  line: string;
  /** The permutation summary, as compact chips. */
  chips: string[];
}

export const WORLDS: WorldDef[] = [
  {
    id: "first-steps",
    mapId: "crossroads",
    n: 1,
    enemyBarnHP: 100,
    icon: "🌱",
    name: "First Steps",
    mapName: "First Steps",
    difficulty: "Easy",
    difficultyBasis: "field deficit 🪙 0 — nothing stands against you yet",
    oppLoadout: "baseline-ai",
    gate: { row: 5, cols: [2, 3, 4, 5], hp: GATE_MAX_HP },
    terrainRows: null,
    enemyPlants: [],
    playerPlants: [],
    enemyAnimals: [],
    deficit: "no starting units; only the fence and the Baseline stand between you and their barn",
    line: "Gate on the midline, an empty field, and the Baseline defending a 100 HP barn across the fence.",
    chips: ["🚧 Gate ×4", "🌾 Standard band", "🏚️ Enemy barn: 100 HP", "🤖 Baseline AI"],
  },
  {
    id: "open-field",
    mapId: "crossroads",
    n: 2,
    enemyBarnHP: 100,
    icon: "🌻",
    name: "First Harvest",
    mapName: "First Harvest",
    difficulty: "Easy",
    difficultyBasis: "field deficit 🪙 10 — one mature Coinflower already producing",
    oppLoadout: "sunflower-opener",
    gate: { row: 5, cols: [2, 3, 4, 5], hp: GATE_MAX_HP },
    terrainRows: null,
    enemyPlants: [{ species: "coin", r: 2, c: 3 }],
    playerPlants: [],
    enemyAnimals: [],
    deficit: "one mature Coinflower already producing behind the fence",
    line: "Return to Crossroads against an economy opener whose first Coinflower is already growing.",
    chips: ["🚧 Gate ×4", "🌻 Enemy: 1 mature Coinflower", "🤖 Sunflower Opener"],
  },
  {
    id: "the-long-fence",
    mapId: "narrow-divide",
    n: 3,
    enemyBarnHP: 200,
    icon: "🧱",
    name: "The Long Fence",
    mapName: "Long Fence",
    difficulty: "Moderate",
    difficultyBasis: "field deficit 🪙 20 — 2 mature Brambles already standing mid-field",
    oppLoadout: "bramble-screen",
    gate: { row: 5, cols: [1, 2, 3, 4, 5, 6], hp: GATE_MAX_HP },
    terrainRows: [{ rows: [4, 6], kind: "n" }],
    enemyPlants: [
      { species: "bramble", r: 3, c: 3 },
      { species: "bramble", r: 3, c: 4 },
    ],
    playerPlants: [],
    enemyAnimals: [],
    deficit: "2 mature Brambles already standing mid-field, behind a six-section fence, with fertile ground shrunk to the midline row alone",
    line: "The fence runs six sections wide and fertile ground shrinks to the midline row alone — and the Screen's first Brambles are already standing when you arrive.",
    chips: ["🚧 Gate ×6", "🌾 Fertile: midline row only", "🌵 Enemy: 2 mature Brambles standing", "🤖 Bramble Screen"],
  },
  {
    id: "pod-line-head-start",
    mapId: "narrow-divide",
    n: 4,
    enemyBarnHP: 200,
    icon: "🫛",
    name: "Pod Line Head Start",
    mapName: "Pod Line",
    difficulty: "Hard",
    difficultyBasis: "field deficit 🪙 60 — 6 mature plants standing, 4 of them shooters",
    oppLoadout: "baseline-ai",
    gate: { row: 5, cols: [1, 2, 3, 4, 5, 6], hp: GATE_MAX_HP },
    terrainRows: [{ rows: [4, 6], kind: "n" }],
    enemyPlants: [
      { species: "pod", r: 4, c: 2 },
      { species: "pod", r: 4, c: 3 },
      { species: "pod", r: 4, c: 4 },
      { species: "pod", r: 4, c: 5 },
      { species: "coin", r: 3, c: 3 },
      { species: "coin", r: 3, c: 4 },
    ],
    playerPlants: [],
    enemyAnimals: [],
    deficit: "4 mature Pods covering the approaches, and 2 Coinflowers already producing behind them",
    line: "The enemy opens with four mature Pod Shooters on the grass behind Narrow Divide (C5–F5), full water, covering every approach — and two Coinflowers already producing behind the line. You start fresh: turn the tide.",
    chips: ["🚧 Gate ×6", "🫛 Enemy: 4 mature Pods", "🌻 Enemy: 2 Coinflowers producing", "🤖 Baseline AI"],
  },
  {
    id: "rich-enemy",
    mapId: "clover-basin",
    n: 5,
    enemyBarnHP: 200,
    icon: "🌊",
    name: "The First Wave",
    mapName: "First Wave",
    difficulty: "Hard",
    difficultyBasis: "field deficit 🪙 70 — an economy already running, a Pod pair forward, a Chicken near the enemy barn",
    oppLoadout: "pressure-offense",
    gate: null,
    terrainRows: null,
    enemyPlants: [
      { species: "coin", r: 2, c: 3 },
      { species: "coin", r: 2, c: 4 },
      { species: "pod", r: 4, c: 3 },
      { species: "pod", r: 4, c: 4 },
    ],
    playerPlants: [],
    enemyAnimals: [{ species: "chicken", r: 2, c: 4 }],
    deficit: "2 Coinflowers already producing, 2 mature Pods on the fertile band, and a Chicken starting near the enemy barn",
    line: "Nothing here is a purse: the enemy's garden is already growing, its Pods already stand on the band, and its first Chicken starts near the barn. Pressure Offense just keeps the wave coming.",
    chips: ["🌿 Clover Basin", "🌻 Enemy: 2 Coinflowers producing", "🫛 Enemy: 2 mature Pods forward", "🐓 Enemy: a Chicken near the enemy barn", "🤖 Pressure Offense"],
  },
  {
    id: "fortress",
    mapId: "clover-basin",
    n: 6,
    enemyBarnHP: 200,
    icon: "🏰",
    name: "Fortress",
    mapName: "Fortress",
    difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 120 — a defended barn, a held band, and a Pig near the enemy barn",
    oppLoadout: "long-garden",
    gate: null,
    terrainRows: null,
    enemyPlants: [
      { species: "bramble", r: 2, c: 3 },
      { species: "bramble", r: 2, c: 4 },
      { species: "coin", r: 2, c: 2 },
      { species: "coin", r: 2, c: 5 },
      { species: "snapper", r: 4, c: 2 },
      { species: "pod", r: 4, c: 3 },
      { species: "pod", r: 4, c: 4 },
    ],
    playerPlants: [],
    enemyAnimals: [{ species: "pig", r: 2, c: 3 }],
    deficit: "a defended barn — 2 Brambles with a Coinflower behind each — a Snapper and 2 Pods holding the fertile band, and a Pig starting near the enemy barn",
    line: "The enemy barn starts defended by ground, not gold: Brambles on its doorstep with Coinflowers behind them, a Snapper and Pods holding the band, a Pig near the enemy barn — and a Long Garden growing behind the wall.",
    chips: ["🌿 Clover Basin", "🏰 Enemy: 2 Brambles + 2 Coinflowers at the barn", "🫛 Enemy: Snapper + 2 Pods on the band", "🐖 Enemy: a Pig near the enemy barn", "🤖 Long Garden"],
  },
  {
    id: "garden-watch", n: 7, mapId: "garden-keeps", enemyBarnHP: 300,
    icon: "🛡️", name: "Garden Watch", mapName: "Garden Watch", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 140 — a symmetric firing line and two Chickens",
    oppLoadout: "bramble-screen", gate: keepFence(), terrainRows: null,
    enemyPlants: [
      { species: "coin", r: 0, c: 2 }, { species: "coin", r: 0, c: 5 },
      { species: "bramble", r: 1, c: 2 }, { species: "bramble", r: 1, c: 5 },
      { species: "pod", r: 2, c: 2 }, { species: "pod", r: 2, c: 3 },
      { species: "pod", r: 2, c: 4 }, { species: "pod", r: 2, c: 5 },
    ],
    playerPlants: [], enemyAnimals: [{ species: "chicken", r: 2, c: 0 }, { species: "chicken", r: 2, c: 7 }],
    deficit: "2 Coinflowers, 2 Brambles, 4 Pods, and 2 Chickens beside the enemy keep near its barn",
    line: "A symmetric four-Pod firing line guards the keep while two Chickens set out along opposite flanks.",
    chips: ["🏰 Garden Keeps", "🌻 Enemy: 2 Coinflowers", "🫛 Enemy: 4 Pods", "🐓 Enemy: 2 Chickens"],
  },
  {
    id: "keep-siege", n: 8, mapId: "garden-keeps", enemyBarnHP: 300,
    icon: "🏰", name: "Siege of the Keeps", mapName: "Keep Siege", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 160 — a symmetric Bramble garden and two Goats",
    oppLoadout: "long-garden", gate: keepFence(), terrainRows: null,
    enemyPlants: [
      { species: "coin", r: 0, c: 2 }, { species: "coin", r: 0, c: 5 },
      { species: "bramble", r: 1, c: 2 }, { species: "bramble", r: 1, c: 5 },
      { species: "bramble", r: 2, c: 2 }, { species: "bramble", r: 2, c: 5 },
      { species: "pod", r: 2, c: 3 }, { species: "pod", r: 2, c: 4 },
    ],
    playerPlants: [], enemyAnimals: [{ species: "goat", r: 2, c: 0 }, { species: "goat", r: 2, c: 7 }],
    deficit: "2 Coinflowers, 4 Brambles, 2 Pods, and 2 Goats beside the enemy keep near its barn",
    line: "A symmetric Bramble screen shields the garden while a Goat sets out on each flank.",
    chips: ["🏰 Garden Keeps", "🌻 Enemy: 2 Coinflowers", "🌵 Enemy: 4 Brambles", "🐐 Enemy: 2 Goats"],
  },
  {
    id: "chicken-king", n: 9, mapId: "double-pens", enemyBarnHP: 300,
    icon: "🐓", name: "Chicken King", mapName: "Chicken King", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 180 — six Chickens behind a fence screen",
    oppLoadout: "pressure-offense", gate: penFence(), terrainRows: null,
    enemyPlants: [], playerPlants: [],
    enemyAnimals: penChickens([0]),
    deficit: "6 Chickens filling the western rear pen; the fence must fall before they can advance",
    line: "Six Chickens crowd one rear pen. Build your defense while they chew through the fence; both barns have the same protected pens.",
    chips: ["🚧 Double Pens", "🐓 Enemy: 6 penned Chickens", "⏳ One fence row before release", "🤖 Pressure Offense"],
  },
  {
    id: "royal-roost", n: 10, mapId: "double-pens", enemyBarnHP: 300,
    icon: "🐔", name: "Royal Roost", mapName: "Royal Roost", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 360 — twelve Chickens behind two fence screens",
    oppLoadout: "pressure-offense", gate: penFence(), terrainRows: null,
    enemyPlants: [], playerPlants: [],
    enemyAnimals: penChickens([0, 5]),
    deficit: "12 Chickens filling both enemy rear pens, each behind one row of fences",
    line: "Both royal pens are full. Use the fence-breaking interval to prepare for Chicken waves on both flanks.",
    chips: ["🚧 Double Pens", "🐓 Enemy: 12 penned Chickens", "⏳ One fence row on each flank", "🤖 Pressure Offense"],
  },  {
    id: "eastern-crown", n: 11, mapId: "east-orchard", enemyBarnHP: 300,
    icon: "👑", name: "The Eastern Crown", mapName: "Eastern Crown", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 200 — an orchard defense and a mixed animal trio",
    oppLoadout: "pressure-offense", gate: orchardFence(), terrainRows: null,
    enemyPlants: [
      { species: "coin", r: 1, c: 5 }, { species: "coin", r: 1, c: 6 }, { species: "coin", r: 1, c: 7 },
      { species: "bramble", r: 3, c: 6 }, { species: "bramble", r: 3, c: 7 },
      { species: "pod", r: 4, c: 6 }, { species: "pod", r: 4, c: 7 }, { species: "pod", r: 5, c: 6 },
    ],
    playerPlants: [], enemyAnimals: [
      { species: "chicken", r: 2, c: 2 }, { species: "goat", r: 2, c: 3 }, { species: "pig", r: 2, c: 4 },
    ],
    deficit: "3 rear Coinflowers, 2 Brambles, 3 Pods, and a Chicken, Goat, and Pig near the enemy barn",
    line: "Breach the eastern orchard while a Chicken, Goat, and Pig set out from the barn. Three rear Coinflowers fund the defense.",
    chips: ["🌿 East Orchard", "🌻 Enemy: 3 rear Coinflowers", "🫛 Enemy: 3 Pods", "🐓🐐🐖 Enemy: mixed trio"],
  },
  {
    id: "orchard-barrage", n: 12, mapId: "east-orchard", enemyBarnHP: 300,
    icon: "🫛", name: "Orchard Barrage", mapName: "Orchard Barrage", difficulty: "Brutal",
    difficultyBasis: "field deficit 🪙 130 — all ten orchard tiles hold mature Pod Shooters",
    oppLoadout: "long-garden", gate: orchardFence(), terrainRows: null, forwardPlants: true,
    enemyPlants: [
      { species: "coin", r: 1, c: 5 }, { species: "coin", r: 1, c: 6 }, { species: "coin", r: 1, c: 7 },
      ...Array.from({ length: 10 }, (_, i): WorldPlantGrant => ({ species: "pod", r: 3 + Math.floor(i / 2), c: 6 + i % 2 })),
    ],
    playerPlants: [], enemyAnimals: [],
    deficit: "3 rear Coinflowers and 10 mature Pod Shooters filling the entire fenced orchard, including its southern half",
    line: "Every tile inside the eastern orchard is a mature Pod Shooter. Use the preparation time before the enemy sends animals to break the firing line.",
    chips: ["🌿 East Orchard", "🫛 Enemy: 10 Pods fill the orchard", "🌻 Enemy: 3 rear Coinflowers", "🐾 No starting animals"],
  },

];
export const WORLDS_BY_ID: Record<string, WorldDef> = Object.fromEntries(WORLDS.map((w) => [w.id, w]));

/** The FIELD DEFICIT a world deals, in coins — what the standing
 *  enemy assets would have cost to put there (their maturity, full
 *  water and forward positions come free on top). This is the
 *  field-deficit metric. Enemy barn health is a separate stage setting;
 *  no purse grants or free upgrades are included in this price. */
export function worldGrantValue(w: WorldDef, sideId: SideId): number {
  const plants = sideId === "E" ? w.enemyPlants : w.playerPlants;
  const animals = sideId === "E" ? w.enemyAnimals : [];
  return (
    plants.reduce((s, g) => s + PLANTS[g.species].cost, 0) +
    animals.reduce((s, g) => s + ANIMALS[g.species].cost, 0)
  );
}

/** Build the starting soil layout used by the match and the stage preview. */
export function worldTerrain(terrainRows: WorldDef["terrainRows"]): string {
  const cells = canonicalTerrain().split("");
  for (const { rows, kind } of terrainRows ?? []) {
    for (const r of rows) {
      cells.fill(kind, r * COLS, (r + 1) * COLS);
      const mirror = ROWS - 1 - r;
      cells.fill(kind, mirror * COLS, (mirror + 1) * COLS);
    }
  }
  return cells.join("");
}

export interface MatchMap {
  id: string;
  name: string;
  description: string;
  basics: string;
  terrain: string;
  gate: GateLayout | null;
}
const mapSoil = (soil: (r: number, c: number) => "n" | "f" | "a") => Array.from({ length: ROWS * COLS }, (_, i) => {
  const r = Math.floor(i / COLS), c = i % COLS;
  return isBarnTile(r, c) ? "n" : soil(r, c);
}).join("");
function keepFence(): GateLayout {
  const tiles: { r: number; c: number }[] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 1; c <= 6; c++) {
    const end = Math.min(r, ROWS - 1 - r);
    if (end <= 3 && (c === 1 || c === 6 || end === 3)) tiles.push({ r, c });
  }
  return { row: 3, cols: [1, 2, 3, 4, 5, 6], hp: GATE_MAX_HP, tiles };
}
function orchardFence(): GateLayout {
  const tiles: { r: number; c: number }[] = [];
  for (let r = 2; r <= 8; r++) for (let c = 5; c < COLS; c++) {
    if ((r === 2 || r === 8 || c === 5) && !(r === 5 && c === 5)) tiles.push({ r, c });
  }
  return { row: 2, cols: [5, 6, 7], hp: GATE_MAX_HP, tiles };
}
/** Board edges and barn walls close each six-tile rear pen. One fence
 *  row faces midfield, mirrored at the other end of the board. */
function penFence(): GateLayout {
  const cols = [0, 1, 2, 5, 6, 7];
  return { row: 2, cols, hp: GATE_MAX_HP,
    tiles: [2, ROWS - 3].flatMap(r => cols.map(c => ({ r, c }))) };
}
function penChickens(starts: number[]): WorldAnimalGrant[] {
  return starts.flatMap(c => Array.from({ length: 6 }, (_, i) => ({
    species: "chicken" as const, r: Math.floor(i / 3), c: c + i % 3, penned: true,
  })));
}
export const MATCH_MAPS: MatchMap[] = [
  { id: "crossroads", basics: "Middle band, 4 fences", name: "Crossroads", description: "A fertile middle band divided by four fence sections.", terrain: canonicalTerrain(), gate: STANDARD_GATE },
  { id: "greenway", basics: "Wide fertile band, no fences", name: "Greenway", description: "Five fertile center rows, with no fences to slow an advance.", terrain: worldTerrain([{ rows: [3, 7], kind: "f" }]), gate: null },
  { id: "narrow-divide", basics: "1 fertile row, 6 fences", name: "Narrow Divide", description: "One fertile center row behind a six-section fence.", terrain: worldTerrain([{ rows: [4, 6], kind: "n" }]), gate: { row: GATE_ROW, cols: [1, 2, 3, 4, 5, 6], hp: GATE_MAX_HP } },
  { id: "garden-keeps", basics: "Fenced gardens, dry middle", name: "Garden Keeps", description: "Fenced fertile gardens shelter both barns; dry ground separates them.", terrain: mapSoil((r, c) => Math.min(r, ROWS - 1 - r) <= 2 && c >= 2 && c <= 5 ? "f" : "a"), gate: keepFence() },
  { id: "ribbon-fields", basics: "Alternating soil columns", name: "Ribbon Fields", description: "Mirrored ribbons of dry soil, grass, and fertile ground run the length of the field.", terrain: mapSoil((_r, c) => (["a", "n", "f", "n", "n", "f", "n", "a"] as const)[c]!), gate: null },
  { id: "clover-basin", basics: "Fertile center, dry edges", name: "Clover Basin", description: "A rounded fertile patch sits in a grass basin, surrounded by dry edges.", terrain: mapSoil((r, c) => (r - 5) ** 2 + (c - 3.5) ** 2 <= 4 ? "f" : r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1 ? "a" : "n"), gate: null },
  { id: "twin-lanes", basics: "2 fertile columns", name: "Twin Lanes", description: "Two fertile columns connect the barns through open grass.", terrain: mapSoil((r, c) => c === 3 || c === 4 ? "f" : r === 0 || r === ROWS - 1 ? "a" : "n"), gate: null },
  { id: "double-pens", basics: "Rear pens, single fence screens", name: "Double Pens", description: "Two 3×2 rear pens flank each barn. Board edges and barn walls close the pens; one fence row screens each pen from midfield. The center lane stays open.", terrain: mapSoil((r, c) => Math.min(r, ROWS - 1 - r) < 2 && (c < 3 || c > 4) ? "f" : "n"), gate: penFence() },
  { id: "east-orchard", basics: "Fenced orchard, 1 entrance", name: "East Orchard", description: "Fences enclose the fertile eastern orchard, with one entrance on the middle row at F6.", terrain: mapSoil((r, c) => r >= 3 && r <= 7 && c >= 6 ? "f" : r === 0 || r === ROWS - 1 ? "a" : "n"), gate: orchardFence() },
];
export const MATCH_MAPS_BY_ID: Record<string, MatchMap> = Object.fromEntries(MATCH_MAPS.map(map => [map.id, map]));
export function mapForWorld(worldId: string): MatchMap {
  return MATCH_MAPS_BY_ID[WORLDS_BY_ID[worldId]?.mapId ?? "crossroads"]!;
}
export function resolveMatchMap(id: string): MatchMap | undefined {
  return MATCH_MAPS.find(map => map.id === id) ?? (Object.hasOwn(WORLDS_BY_ID, id) ? mapForWorld(id) : undefined);
}
export function applyMap(gs: GameState, mapId: string): boolean {
  const map = resolveMatchMap(mapId);
  if (!map) return false;
  gs.mapId = map.id;
  gs.terrain = map.terrain; gs.baseTerrain = map.terrain;
  gs.gateHp = freshGate(map.gate); gs.gateMaxHp = map.gate?.hp ?? 0;
  return true;
}

/** Resolve starting units once for both previews and actual match setup. */
export function resolveWorldGrants(map: Pick<MatchMap, "gate">, world?: Pick<WorldDef, "enemyPlants" | "playerPlants" | "enemyAnimals" | "forwardPlants">) {
  const occupied = new Set(gateTiles(map.gate).map(t => key(t.r, t.c)));
  const tiles = Array.from({ length: ROWS * COLS }, (_, i) => ({ r: Math.floor(i / COLS), c: i % COLS }));
  // Keep preset animals outside sealed gardens, with an open route to midfield.
  const open = tiles.filter(t => !isBarnTile(t.r, t.c) && !occupied.has(key(t.r, t.c)));
  const queue = open.filter(t => t.r === Math.floor(ROWS / 2));
  const reachable = new Set(queue.map(t => key(t.r, t.c)));
  for (let i = 0; i < queue.length; i++) {
    for (const t of open) {
      const k = key(t.r, t.c);
      if (!reachable.has(k) && dist(queue[i]!, t) === 1) {
        reachable.add(k);
        queue.push(t);
      }
    }
  }
  const place = <T extends WorldPlantGrant | WorldAnimalGrant>(source: T, side: SideId, animal = false): T[] => {
    const penned = animal && "penned" in source && source.penned;
    const valid = (t: { r: number; c: number }) => !isBarnTile(t.r, t.c) && !occupied.has(key(t.r, t.c))
      && (animal ? t.r <= spawnRow("E") && (penned || reachable.has(key(t.r, t.c)))
        : world?.forwardPlants || (side === "E" ? t.r <= Math.floor(ROWS / 2) : t.r >= Math.floor(ROWS / 2)));
    const tile = valid(source) ? source : tiles.filter(valid)
      .sort((a, b) => dist(a, source) - dist(b, source))[0];
    if (!tile) return [];
    occupied.add(key(tile.r, tile.c));
    return [{ ...source, r: tile.r, c: tile.c }];
  };
  return {
    enemyPlants: (world?.enemyPlants ?? []).flatMap(g => place(g, "E")),
    playerPlants: (world?.playerPlants ?? []).flatMap(g => place(g, "P")),
    enemyAnimals: (world?.enemyAnimals ?? []).flatMap(g => place(g, "E", true)),
  };
}

/** Orthogonal route toward the player's barn, avoiding the starting fences.
 *  If a keep encloses the barn, stop at the closest reachable approach. */
function worldAnimalRoute(gate: GateLayout | null, start: WorldAnimalGrant): string[] {
  if (start.penned) {
    // A penned animal must break the fence screen rather than bypass its pen.
    return Array.from({ length: ROWS - 3 - start.r }, (_, i) => key(start.r + i + 1, start.c));
  }
  const blocked = new Set(gateTiles(gate).map(t => key(t.r, t.c)));
  const prev = new Map<string, string>();
  const queue = [start];
  const startKey = key(start.r, start.c);
  prev.set(startKey, "");
  const distance = (t: { r: number; c: number }) => Math.min(...barnTiles("P").map(b => dist(t, b)));
  let closest = start;
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i]!;
    if (distance(t) < distance(closest)) closest = t;
    if (distance(t) === 1) break;
    for (const [dr, dc] of [[1, 0], [0, -1], [0, 1], [-1, 0]] as const) {
      const r = t.r + dr, c = t.c + dc, k = key(r, c);
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS || prev.has(k) || blocked.has(k) || isBarnTile(r, c)) continue;
      prev.set(k, key(t.r, t.c));
      queue.push({ ...start, r, c });
    }
  }
  const path: string[] = [];
  for (let k = key(closest.r, closest.c); k !== startKey; k = prev.get(k)!) path.unshift(k);
  return path;
}

/** Apply a world to a FRESH match: its gate, its dealt terrain
 *  (which becomes the match's scar baseline), its granted plants
 *  (mature, full water, at their soil-scaled HP), and its granted
 *  animals (near their barn, routed toward the player's).
 *  Purses are never touched — every world starts both sides at
 *  the standard 🪙 45; the deficit is on the field, not in a bank.
 *  The defending loadout is the world's own — freshGame was called
 *  with it. Logs the start so the match log tells the story. */
export function applyWorld(gs: GameState, worldId: string): boolean {
  return applyWorldSetup(gs, WORLDS_BY_ID[worldId], true);
}

/** Configure a fresh match's current and maximum barn health together. */
export function setStartingBarnHealth(gs: GameState, health: number, sideId?: SideId): void {
  const value = Number.isInteger(health) && health > 0 && health <= 10_000 ? health : BARN_BASE_HP;
  for (const id of sideId ? [sideId] : ["P", "E"] as const) {
    gs.sides[id].barnMax = value;
    gs.sides[id].barnHP = value;
  }
}

/** Free Play combines a map and an independent enemy head start, keeping the chosen AI. */
export function applyFreePlay(gs: GameState, mapId: string, headStartId: string, barnHealth = BARN_BASE_HP): boolean {
  const map = resolveMatchMap(mapId);
  if (!map) return false;
  const head = WORLDS_BY_ID[headStartId];
  applyMap(gs, map.id);
  gs.freePlayTerrainId = WORLDS_BY_ID[mapId] ? mapId : undefined;
  setStartingBarnHealth(gs, barnHealth);
  return applyWorldSetup(gs, {
    ...WORLDS[0]!, gate: map.gate, terrainRows: null,
    name: map.name,
    enemyPlants: head?.enemyPlants ?? [], enemyAnimals: head?.enemyAnimals ?? [],
    forwardPlants: head?.forwardPlants,
    playerPlants: [], deficit: head?.deficit ?? "Empty field",
  }, false);
}

function applyWorldSetup(gs: GameState, w: WorldDef | undefined, campaign: boolean): boolean {
  if (!w) return false;
  gs.worldId = campaign ? w.id : "";
  if (campaign) {
    applyMap(gs, mapForWorld(w.id).id);
    gs.oppLoadout = w.oppLoadout;
    setStartingBarnHealth(gs, BARN_BASE_HP, "P");
    setStartingBarnHealth(gs, w.enemyBarnHP ?? BARN_BASE_HP, "E");
  }
  gs.gateHp = freshGate(w.gate);
  gs.gateMaxHp = w.gate?.hp ?? 0;
  if (w.terrainRows) {
    gs.terrain = worldTerrain(w.terrainRows);
    gs.baseTerrain = gs.terrain;
  }
  const grants = resolveWorldGrants({ gate: w.gate }, w);
  const grant = (sideId: SideId, g: WorldPlantGrant): void => {
    const maxHp = plantMatureHp(g.species, terrainAt(gs, g.r, g.c));
    gs.sides[sideId].plants[key(g.r, g.c)] = {
      side: sideId, species: g.species, r: g.r, c: g.c,
      hp: maxHp, maxHp, drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0,
      coinT: 0, healT: 0, coinsGen: 0, lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
    };
  };
  for (const g of grants.enemyPlants) grant("E", g);
  for (const g of grants.playerPlants) grant("P", g);
  // Grants are free assets near the barn. Route around existing fences;
  // an enclosed enemy keep is approached from outside before chewing in.
  for (const g of grants.enemyAnimals) {
    const def = ANIMALS[g.species];
    const path = worldAnimalRoute(w.gate, g).slice(0, def.pathCap);
    gs.sides.E.animals.push({
      id: nextUid(gs),
      side: "E",
      species: g.species,
      hp: def.hp,
      maxHp: def.hp,
      r: g.r,
      c: g.c,
      moveCd: 0,
      atkCd: 0,
      flash: 0,
      fxTiles: [],
      fxT: 0,
      thornT: 0,
      path,
      pathFull: path.slice(),
      looseDir: { dr: 1, dc: 0 },
      face: { dr: 1, dc: 0 },
      attackMode: "enroute",
      barnTold: false,
    });
  }
  logEvent(
    gs, "P", "start",
    campaign ? "🌍 Campaign: " + w.icon + " " + w.name + " (" + w.difficulty + ", provisional) — " + w.line +
      " You start against: " + w.deficit + "." : "🌾 Free Play: " + w.name + ". Enemy head start: " + w.deficit + ".",
  );
  return true;
}

/* THE ANTI-LINE ANSWER (Contested Ground's second clause, the
 * offensive half — the player's prescription from the Game 13
 * review): when a side's plantings are being FARMED by a static
 * line — two seed losses to plant fire from shooters still
 * standing — it stops feeding the line and answers the line
 * itself: a coordinated animal strike whose target is the line,
 * not the barn. Species and routing follow the Seed Attack
 * chooser's logic: a line packed into one small patch (diameter
 * ≤ 2, the clustered case) gets a Pig through it; a line strung
 * out gets the Goat — routed around the perimeter to engage the
 * end Pod and eat along the line — and paired Goats, one from
 * each end, when the purse affords both. While the answer is
 * being saved for, the loadout holds ALL its spending (the
 * runOpponentLoadout early return): coins spent elsewhere are
 * coins the strike waits for. The strike derives everything from
 * the field and the fire-loss memory — no stored state — so a
 * save/reload resumes it exactly. */

/** The standing firing line that has farmed `sideId`'s plantings:
 *  the mature enemy shooters named by at least two fire losses,
 *  expanded to every mature enemy shooter linked to them within
 *  Chebyshev 2 (the line as one cluster). Null when fewer than
 *  two losses stand against live shooters. */
export function fireLine(gs: GameState, sideId: SideId): Plant[] | null {
  const me = gs.sides[sideId];
  const foe = gs.sides[other(sideId)];
  const named = new Map<string, Plant>();
  let losses = 0;
  for (const loss of me.fireLosses) {
    const q = foe.plants[loss.shooter];
    if (q && stageOf(q) === "mature" && PLANTS[q.species].dmg > 0) {
      named.set(loss.shooter, q);
      losses++;
    }
  }
  if (losses < 2 || named.size === 0) return null;
  const line = [...named.values()];
  const inLine = new Set(line.map((p) => key(p.r, p.c)));
  let grew = true;
  while (grew) {
    grew = false;
    for (const q of Object.values(foe.plants)) {
      const k = key(q.r, q.c);
      if (inLine.has(k) || stageOf(q) !== "mature" || PLANTS[q.species].dmg <= 0) continue;
      if (line.some((p) => Math.max(Math.abs(p.r - q.r), Math.abs(p.c - q.c)) <= 2)) {
        line.push(q);
        inLine.add(k);
        grew = true;
      }
    }
  }
  return line;
}

/** A route into and along the line: the danger map with the
 *  line's own tiles and footprints opened (the strike goes in
 *  through the fire deliberately — that is the job), every other
 *  plant's tile closed (animals bite from beside a plant, never
 *  through one), entering at the ordered line's first plant and
 *  walking it to the last. */
function strikeRoute(gs: GameState, sideId: SideId, orderedLine: Plant[]): string[] | null {
  const blocked = huntDangerBlocked(gs, sideId);
  const lineTiles = new Set(orderedLine.map((p) => key(p.r, p.c)));
  for (const p of orderedLine) {
    blocked.delete(key(p.r, p.c));
    for (const t of plantRangeTiles(p)) blocked.delete(t);
  }
  for (const s of ["P", "E"] as SideId[]) {
    for (const p of Object.values(gs.sides[s].plants)) {
      const k = key(p.r, p.c);
      if (!lineTiles.has(k)) blocked.add(k);
    }
  }
  const starts = huntLaunchStarts(sideId, blocked);
  if (starts.length === 0) return null;
  const first = orderedLine[0]!;
  const toFirst = bfsRoute(starts, key(first.r, first.c), blocked);
  if (!toFirst) return null;
  if (orderedLine.length === 1) return toFirst;
  const last = orderedLine[orderedLine.length - 1]!;
  const onward = bfsRoute([key(first.r, first.c)], key(last.r, last.c), blocked);
  if (!onward) return toFirst;
  return [...toFirst, ...onward.slice(1)];
}

/** The anti-line answer, checked before every loadout act (see
 *  runOpponentLoadout). Returns "saving" while the strike is the
 *  savings target — the caller then makes no other decision this
 *  tick, so the whole purse pools for the answer. */
export function driveLineStrike(gs: GameState, sideId: SideId): "launched" | "saving" | "idle" {
  const line = fireLine(gs, sideId);
  if (!line) return "idle";
  const me = gs.sides[sideId];
  const lineTiles = new Set(line.map((p) => key(p.r, p.c)));
  // A strike is already out: its hunters carry the line's tiles
  // as their targets. The loadout plays on (relocating its garden
  // out of the footprint) while the answer travels.
  if (me.animals.some((a) => a.hunterTargets?.some((k) => lineTiles.has(k)))) return "idle";
  // Order the line along its long axis, in both directions: the
  // strike enters at whichever end routes shorter, and a paired
  // Goat takes the other end.
  const rs = line.map((p) => p.r);
  const cs = line.map((p) => p.c);
  const vertical = Math.max(...rs) - Math.min(...rs) >= Math.max(...cs) - Math.min(...cs);
  const orderA = [...line].sort((a, b) => (vertical ? a.r - b.r || a.c - b.c : a.c - b.c || a.r - b.r));
  const orderB = [...orderA].reverse();
  const routeA = strikeRoute(gs, sideId, orderA);
  const routeB = strikeRoute(gs, sideId, orderB);
  const targetsOf = (ordered: Plant[]): string[] => ordered.map((p) => key(p.r, p.c));
  let diameter = 0;
  for (const p of line) {
    for (const q of line) {
      diameter = Math.max(diameter, Math.max(Math.abs(p.r - q.r), Math.abs(p.c - q.c)));
    }
  }
  const clustered = line.length >= 2 && diameter <= 2;
  const launch = (species: AnimalId, route: string[] | null, targets: string[]): boolean =>
    route !== null &&
    spawnAnimal(gs, sideId, species, false, silent, {
      path: route,
      attackMode: "enroute",
      hunterTargets: targets,
    });
  let launched = false;
  let launchedText = "";
  if (clustered && me.coins >= ANIMALS.pig.cost && (routeA || routeB)) {
    const useA = routeA !== null && (routeB === null || routeA.length <= routeB.length);
    launched = launch("pig", useA ? routeA : routeB, targetsOf(useA ? orderA : orderB));
    if (launched) launchedText = "🐖 Pig through the line";
  } else if (me.coins >= ANIMALS.goat.cost && (routeA || routeB)) {
    const useA = routeA !== null && (routeB === null || routeA.length <= routeB.length);
    launched = launch("goat", useA ? routeA : routeB, targetsOf(useA ? orderA : orderB));
    if (launched) {
      launchedText = "🐐 Goat along the line";
      // Paired Goats when affordable: the second takes the far end.
      if (line.length >= 2 && me.coins >= ANIMALS.goat.cost) {
        if (launch("goat", useA ? routeB : routeA, targetsOf(useA ? orderB : orderA))) {
          launchedText = "🐐🐐 Paired Goats from both ends of the line";
        }
      }
    }
  }
  if (!launched) return "saving";
  logEvent(
    gs, sideId, "animal",
    "🎯 Anti-line answer — " + launchedText + ": " +
      line.map((p) => PLANTS[p.species].icon + " at " + coordLabel(p.r, p.c)).join(", ") +
      " farmed this side's plantings; the strike hunts the line, not the barn",
  );
  return "launched";
}

/** Default calls drive the campaign enemy. Simulations may drive either seat,
 *  supplying that seat's loadout and swapping its independent AI state first. */
export function runOpponentLoadout(gs: GameState, side: SideId = "E", loadoutId = gs.oppLoadout): void {
  // A forecast clone ticks the world but makes no decisions: the
  // Forecast Gate prices an action against a world that reacts
  // physically (fire, thirst, retaliation), not one that also
  // spends the actor's coins on its next idea mid-window.
  if ((gs as unknown as { __forecast?: boolean }).__forecast) return;
  // THE ANTI-LINE ANSWER outranks every loadout decision: while a
  // standing line has farmed two plantings and the strike is being
  // saved for, the loadout makes NO other decision — every coin
  // pools for the answer (see driveLineStrike).
  if (driveLineStrike(gs, side) === "saving") return;
  const loadout = LOADOUTS_BY_ID[loadoutId] ?? LOADOUTS_BY_ID[OPPONENT_LOADOUT_ID];
  if (!loadout) return;
  if (!gs.aiDrive) gs.aiDrive = freshAiDrive(); // hand-built states in the sims
  for (const ref of loadout.tactics) {
    if (ref.tactic === "mirror-opponent") mirrorOpponentTick(gs, side);
    else if (ref.tactic === "improvisation") improvisationTick(gs, side);
  }
  switch (loadout.id) {
    case "sunflower-opener":
      openerDriverTick(gs, side);
      break;
    case "pig-punish":
      pigPunishDriverTick(gs, side);
      break;
    case "pressure-offense":
      pressureDriverTick(gs, side);
      break;
    case "bramble-screen":
      screenDriverTick(gs, side);
      break;
    case "long-garden":
      longGardenDriverTick(gs, side);
      break;
    case "adaptive":
      adaptiveDriverTick(gs, side);
      break;
    case "row-sweep":
      if (!gs.aiDrive.sweep) gs.aiDrive.sweep = { nextAct: 0, phase: 0, count: 0 };
      driveRowSweep(gs, side, gs.aiDrive.sweep);
      break;
    case "play-rush":
      if (!gs.aiDrive.play) gs.aiDrive.play = { nextAct: 0, phase: 0, doneSteps: [], gateSkipped: [] };
      drivePlayRush(gs, side, gs.aiDrive.play);
      break;
  }
}

/* ============================== MAIN TICK ============================== */

function sideEconomy(side: Side, tick: number): void {
  const history = side.waterStats ??= freshWaterStats(tick - 1);
  history.wasted += Math.max(0, side.water + pumpRate(side) - side.tankCap);
  side.coinFrac += BARN_COINS_PER_TICK; // passive: 1 coin / 4 ticks
  side.water = Math.min(side.tankCap, side.water + pumpRate(side));
  const whole = Math.floor(side.coinFrac);
  if (whole > 0) {
    side.coins += whole;
    side.coinFrac -= whole;
  }
}

function checkEnd(gs: GameState): void {
  if (gs.gameOver) return;
  const P = gs.sides.P;
  const E = gs.sides.E;
  if (P.barnHP <= 0 || E.barnHP <= 0) {
    gs.gameOver = true;
    if (E.barnHP <= 0 && P.barnHP > 0) gs.endResult = "win";
    else if (P.barnHP <= 0 && E.barnHP > 0) gs.endResult = "lose";
    else if (P.barnHP === E.barnHP) gs.endResult = "draw";
    else gs.endResult = P.barnHP > E.barnHP ? "win" : "lose";
    logEvent(
      gs, "P", "end",
      (gs.endResult === "win" ? "🏆 Match over — YOU WIN" : gs.endResult === "lose" ? "💥 Match over — your barn fell" : "🤝 Match over — a draw") +
        " · barns: yours " + Math.max(0, P.barnHP) + " HP, enemy " + Math.max(0, E.barnHP) + " HP · " + gs.tick + " seconds",
    );
  }
}

export function gameTick(gs: GameState, notify: Notify = silent): void {
  if (gs.paused || gs.gameOver) return;
  gs.tick++;
  // Alternate which human seat acts first on contested ticks.
  const sides: readonly SideId[] = gs.versus && gs.tick % 2 === 0 ? ["E", "P"] : ["P", "E"];
  // clear last tick's hit flashes; age the attack-area highlights
  for (const sideId of sides) {
    const s = gs.sides[sideId];
    for (const k of Object.keys(s.plants)) {
      const p = s.plants[k]!;
      p.flash = 0;
      if (p.fxT) {
        p.fxT--;
        if (p.fxT <= 0) p.fxTiles = [];
      }
    }
    for (const a of s.animals) {
      a.flash = 0;
      if (a.fxT) {
        a.fxT--;
        if (a.fxT <= 0) {
          a.fxTiles = [];
          a.slamTiles = [];
        }
      }
      if (a.thornT) a.thornT--;
    }
    for (const f of s.farmers) {
      if (f.fxT) {
        f.fxT--;
        if (f.fxT <= 0) f.fxTiles = [];
      }
    }
  }
  sideEconomy(gs.sides.P, gs.tick);
  sideEconomy(gs.sides.E, gs.tick);
  // The player's order queue runs: a head order that just became
  // affordable executes this tick, in strict FIFO order. NOTHING
  // adds to the player's queue but the player — player-side
  // autoplay is retired, so no tactic tops it up here. (The AI has
  // no queue — it acts immediately, through its loadout driver.)
  if (gs.versus) {
    for (const sideId of sides) processOrderQueue(gs, sideId, notify);
  } else {
    processOrderQueue(gs, "P", notify);
  }
  for (const sideId of sides) {
    for (const f of gs.sides[sideId].farmers.slice()) farmerTick(gs, f, notify);
  }
  for (const sideId of sides) {
    const s = gs.sides[sideId];
    const history = s.waterStats!;
    const activePlants = Object.values(s.plants).filter(plant => !plant.wateringOff);
    for (const plant of activePlants) history.waterTicks[Math.max(0, Math.min(2, plant.drops - 1))]!++;
    const urgent = activePlants.some(plant => plant.drops <= 1);
    const available = s.water >= 1 || s.farmers.some(farmer => farmer.bucketDrops > 0);
    history.deliveryStreak = urgent && available ? history.deliveryStreak + 1 : 0;
    if (activePlants.some(plant => plant.drops < 3) && !available && !s.rules.stayHome
      && s.farmers.some(farmer => isOwnBarn(sideId, farmer.r, farmer.c) && farmer.state === "idle")) history.waitingTicks++;
    const plants = Object.keys(s.plants).map((k) => s.plants[k]!);
    for (const p of plants) {
      if (s.plants[key(p.r, p.c)] === p) plantTick(gs, p);
    }
    for (const a of s.animals.slice()) {
      if (s.animals.includes(a)) animalTick(gs, a, notify);
    }
  }
  if (!gs.versus && !gs.tutorial) runOpponentLoadout(gs);
  // A practice session stays available until the learner exits.
  if (gs.tutorial) {
    gs.sides.P.barnHP = Math.max(1, gs.sides.P.barnHP);
    gs.sides.E.barnHP = Math.max(1, gs.sides.E.barnHP);
  }
  checkEnd(gs);
}

/* ============================== DISPLAY HELPERS ============================== */

/** Compact live readouts for the upgrade buttons. */
export function upgValueText(side: Side, id: string): string {
  if (id === "pitchfork") return farmerDefenseDmg(side) + " DMG";
  if (id === "speed") return fmtRate(farmerSpeedAt(side.upg.speed)) + " tiles/s";
  if (id === "pump") return fmtRate(pumpRate(side) * 60) + "/60s";
  if (id === "tank") return side.tankCap + " drops";
  if (id === "bucket") return bucketCap(side) + " drops";
  return "";
}

export function upgValueAt(id: string, lvl: number): string {
  if (id === "pitchfork") return (FARMER_DEFENSE_DMG + PITCHFORK_DAMAGE_PER_LEVEL * lvl) + " DMG/hit";
  if (id === "speed") return fmtRate(farmerSpeedAt(lvl)) + " tiles/s";
  if (id === "pump") return (BASE_PUMP_DROPS_PER_MINUTE + lvl * PUMP_UPGRADE_DROPS_PER_MINUTE) + " drops/60s";
  if (id === "tank") return tankCapacity(lvl) + " drops";
  if (id === "bucket") return (2 + lvl) + " drops/trip";
  return "";
}

export function upgGainText(id: string, compact = false): string {
  if (id === "pitchfork") return `+${PITCHFORK_DAMAGE_PER_LEVEL} damage`;
  if (id === "speed") return `+${FARMER_SPEED_PER_LEVEL.toFixed(1)}${compact ? "" : " tiles/second"}`;
  if (id === "pump") return `+${PUMP_UPGRADE_DROPS_PER_MINUTE}${compact ? "/60s" : " drop / 60s"}`;
  if (id === "tank") return "+1 storage";
  if (id === "bucket") return compact ? "+1 drop" : "+1 drop per trip";
  return "";
}

export function plantEmoji(p: Plant): string {
  const st = stageOf(p);
  if (st === "seed") return "🫘";
  if (st === "sprout") return "🌱";
  // A bud leaks NOTHING: the same generic bud for every species. (An
  // older design showed a per-family bud icon — that was a species
  // leak in the render channel and it is gone.)
  if (st === "bud") return "🌷";
  return PLANTS[p.species].icon;
}

export function findFarmer(gs: GameState, id: number): Farmer | null {
  for (const sideId of ["P", "E"] as SideId[]) {
    const f = gs.sides[sideId].farmers.find((x) => x.id === id);
    if (f) return f;
  }
  return null;
}
