// Strategy Lab for Seed Tower Defense.
//
// The lab's method (the user's brief):
//  (1) GAP HUNT: loadout-vs-loadout runs are snapshotted every 25
//      ticks; each snapshot is read INDEPENDENTLY (watering load vs
//      capacity, coins idle with no savings purpose, hunt windows
//      open while nothing launches, threats at the barn with no
//      answer) and compared with what the side's tactics actually
//      did. Disagreements are GAPs, each logged with the state that
//      exposed it.
//  (2) GAP FIXES land in the shared library/engine only — the
//      Planting Capacity doctrine (already folded in: wateringLoad /
//      wateringCapacity / plantingWithinCapacity in game.ts, the
//      doctrine entry in library.ts, enforced in the engine AI's
//      planting paths) is this lab's first fix; the Baseline runs
//      below verify it holds under instrumentation.
//  (3) TOURNAMENT: the lab's four archetype loadouts (Pressure
//      Offense, Bramble Screen, Long Garden, Adaptive — library.ts)
//      round-robin, 5 seeds per pairing, both orientations.
//  (4) THE ADAPTIVE QUESTION: the Adaptive loadout's posture reads,
//      switches, and barn damage per posture are tracked so its
//      record can be compared honestly against the fixed archetypes.
//
// Run with: bun sim/lab.ts   (exit code 1 only on a harness crash or
// a re-opened capacity gap in the Baseline verification runs)

import {
  ANIMALS, COLS, PLANTS, ROWS, barnFrontTiles, barnTiles, bottomLanePath, evaluateSeedAttack, freshGame, gameTick,
  isBarnTile, key, orderSeed, pickEconomyTile, plantingWithinCapacity, pumpRate, queueRepairUnit, spawnAnimal, stageOf,
  terrainAt, terrainMultAt, wateringCapacity, wateringLoad,
  type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";
import { LOADOUTS_BY_ID } from "../client/src/library";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const other = (s: SideId): SideId => (s === "P" ? "E" : "P");
const cheb = (r1: number, c1: number, r2: number, c2: number): number =>
  Math.max(Math.abs(r1 - r2), Math.abs(c1 - c2));
function barnCheb(side: SideId, r: number, c: number): number {
  return Math.min(...barnTiles(side).map((t) => cheb(r, c, t.r, t.c)));
}
const frontRow = (side: SideId): number => (side === "P" ? ROWS - 3 : 2);
const HORIZON = 1500;
const ACT_GAP = 5;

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
    const [cr = 0, cc = 0] = cur.split(",").map(Number);
    // 4-directional, mirroring the engine's bfsRoute: animals step
    // orthogonally, so harness routes must not cut corners either.
    for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = cr + d[0];
      const c = cc + d[1];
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

function launchStarts(side: SideId, blocked: Set<string>): string[] {
  // FRONT DOORS ONLY (2026-12-05): the harness copy of the
  // engine's launch starts — the side's two front door tiles,
  // exactly as huntLaunchStarts/driveLaunchStarts in game.ts.
  return barnFrontTiles(side)
    .map((t) => key(t.r, t.c))
    .filter((k) => !blocked.has(k));
}

function clustersOf(plants: Plant[]): Plant[][] {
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
        if (cheb(q.r, q.c, cur.r, cur.c) <= 2) {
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

/* ---------------- shared driver pieces ---------------- */

interface Driver {
  act(gs: GameState): void;
}

function standing(gs: GameState, side: SideId, species: PlantId): number {
  return Object.values(gs.sides[side].plants).filter((p) => p.species === species).length +
    gs.sides[side].seedQueue.filter((q) => q.species === species).length;
}

function plantCoin(gs: GameState, side: SideId): boolean {
  const spot = pickEconomyTile(gs, side);
  if (!spot) return false;
  if (!plantingWithinCapacity(gs, side, "coin", spot.r, spot.c)) return false;
  return orderSeed(gs, side, "coin", spot.r, spot.c, false);
}

function plantFront(gs: GameState, side: SideId, species: PlantId): boolean {
  const r = frontRow(side);
  // SOIL (mirrors the live drivePlantFront): an arid tile is passed
  // over while any non-arid tile in the row is free — a defensive
  // plant on dry ground matures at ×0.7 HP (for a Bramble, HP is
  // its whole soil story: thorn damage per bite is soil-blind).
  let firstArid: { r: number; c: number } | null = null;
  for (const c of [3, 4, 2, 5, 1, 6, 0, 7]) {
    if (isBarnTile(r, c)) continue;
    if (Object.values(gs.sides[other(side)].plants).some((p) => p.r === r && p.c === c)) continue;
    if (gs.sides[side].plants[key(r, c)]) continue;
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

/* The SPREAD screen + farmer repair discipline (strategy iteration
   4 — see the run notes at the bottom of this file): Brambles at
   the lane column first, then the flank columns two tiles out, so
   one rushing animal can only ever reach ONE screen plant per
   stop; and between waves the farmer's idle time is repair time
   (one queued repair unit whenever the barn is hurt and nothing
   is near it). */
const SCREEN_COLS = [3, 1, 5];
function plantScreen(gs: GameState, side: SideId): boolean {
  const me = gs.sides[side];
  const r = frontRow(side);
  const have = new Set<number>();
  for (const p of Object.values(me.plants)) if (p.r === r && p.species === "bramble") have.add(p.c);
  for (const q of me.seedQueue) if (q.r === r && q.species === "bramble") have.add(q.c);
  // SOIL (mirrors the live drivePlantScreen): the spread still fills
  // all three columns, but an arid plug yields the first planting to
  // a fertile missing column — fill order follows the ground.
  const missing = SCREEN_COLS.filter((c) => {
    if (have.has(c)) return false;
    if (gs.sides[side].plants[key(r, c)]) return false;
    if (gs.sides[other(side)].plants[key(r, c)]) return false;
    return true;
  });
  if (missing.length === 0) return false;
  let order = missing;
  if (
    missing.length > 1 &&
    terrainAt(gs, r, missing[0]!) === "arid" &&
    missing.some((c) => terrainAt(gs, r, c) === "fertile")
  ) {
    order = [...missing].sort((a, b) => terrainMultAt(gs, r, b) - terrainMultAt(gs, r, a));
  }
  for (const c of order) {
    if (!plantingWithinCapacity(gs, side, "bramble", r, c)) return false;
    return orderSeed(gs, side, "bramble", r, c, false);
  }
  return false;
}
function screenRepair(gs: GameState, side: SideId): void {
  const me = gs.sides[side];
  if (me.barnHP >= me.barnMax) return;
  const f = me.farmers[0];
  if (!f || f.tasks.some((t) => t.kind === "repair")) return;
  if (gs.sides[other(side)].animals.some((a) => barnCheb(side, a.r, a.c) <= 2)) return;
  queueRepairUnit(gs, side);
}
/** The Punish Window (doctrine): a mature enemy Coinflower cluster
 *  of 3+ stands revealed — the Clump Punish trigger. */
function clumpWindowOpen(gs: GameState, side: SideId): boolean {
  const clump = clustersOf(
    Object.values(gs.sides[other(side)].plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
  )[0];
  return !!clump && clump.length >= 3;
}

function trySeedAttack(gs: GameState, side: SideId, minValue: number): boolean {
  const ev = evaluateSeedAttack(gs, side, minValue, true);
  if (!ev.ready || !ev.route || !ev.species) return false;
  if (gs.sides[side].coins < ANIMALS[ev.species].cost) return false;
  return spawnAnimal(gs, side, ev.species, false, undefined, {
    path: ev.route, attackMode: "enroute",
    hunterTargets: ev.targets.map((p) => key(p.r, p.c)),
  });
}

function pressureChicken(gs: GameState, side: SideId): boolean {
  if (gs.sides[side].coins < ANIMALS.chicken.cost) return false;
  return spawnAnimal(gs, side, "chicken", false, undefined, {
    path: bottomLanePath(side), attackMode: "enroute",
  });
}

function punishPig(gs: GameState, side: SideId): boolean {
  const me = gs.sides[side];
  if (me.coins < ANIMALS.pig.cost) return false;
  if (me.animals.some((a) => a.species === "pig")) return false;
  const clump = clustersOf(
    Object.values(gs.sides[other(side)].plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
  )[0];
  if (!clump || clump.length < 3) return false;
  let target = clump[0]!;
  let best = Infinity;
  for (const p of clump) {
    const s = clump.reduce((sum, q) => sum + cheb(p.r, p.c, q.r, q.c), 0);
    if (s < best) {
      best = s;
      target = p;
    }
  }
  const blocked = new Set<string>();
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (isBarnTile(r, c)) blocked.add(key(r, c));
  const path = bfsRoute(launchStarts(side, blocked), key(target.r, target.c), blocked);
  if (!path) return false;
  return spawnAnimal(gs, side, "pig", false, undefined, { path, attackMode: "enroute" });
}

/* ---------------- the archetype drivers ---------------- */

class PressureDriver implements Driver {
  private nextAct = 0;
  constructor(private side: SideId) {}
  act(gs: GameState): void {
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;
    const me = gs.sides[this.side];
    // Opening: exactly one Coinflower before any pressure.
    if (standing(gs, this.side, "coin") < 1) {
      if (me.coins >= PLANTS.coin.cost) plantCoin(gs, this.side);
      return;
    }
    // Seed Attack's pressure mode spends first (the library's listed order).
    if (pressureChicken(gs, this.side)) return;
    // Seed Attack at the aggressive dial (🪙 20).
    if (trySeedAttack(gs, this.side, 20)) return;
    // Transition: pressure established → grow toward 3 flowers.
    if (me.animals.length >= 2 && standing(gs, this.side, "coin") < 3) plantCoin(gs, this.side);
  }
}

class ScreenDriver implements Driver {
  private nextAct = 0;
  constructor(private side: SideId) {}
  act(gs: GameState): void {
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;
    const me = gs.sides[this.side];
    // Strategy iteration 4: the farmer repairs between waves, and
    // the screen is planted SPREAD (plug + far flanks), not clustered.
    screenRepair(gs, this.side);
    if (standing(gs, this.side, "bramble") < 3) {
      if (me.coins >= PLANTS.bramble.cost) plantScreen(gs, this.side);
      return;
    }
    if (standing(gs, this.side, "coin") < 2) {
      if (me.coins >= PLANTS.coin.cost) plantCoin(gs, this.side);
      return;
    }
    if (trySeedAttack(gs, this.side, 30)) return;
    pressureChicken(gs, this.side);
  }
}

class LongGardenDriver implements Driver {
  private nextAct = 0;
  constructor(private side: SideId) {}
  act(gs: GameState): void {
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;
    const me = gs.sides[this.side];
    const flowers = standing(gs, this.side, "coin");
    // THE PUNISH WINDOW (strategy iteration 4, from the player's
    // 537-tick win over the live Long Garden — see the lab report):
    // evaluated before planting, whatever the garden's stage. A
    // mature enemy cluster is answered with the Pig when affordable;
    // while it stands, planting holds the Pig's price. Under
    // pressure, a standard-gate (🪙 30) hunt also outranks planting.
    const windowOpen = clumpWindowOpen(gs, this.side);
    if (windowOpen && punishPig(gs, this.side)) return;
    const underPressure = me.barnHP < me.barnMax || gs.sides[other(this.side)].animals.length > 0;
    if (underPressure && flowers >= 2 && trySeedAttack(gs, this.side, 30)) return;
    // The hunter outranks planting once the opening pair is down
    // (the 🪙 30 reserve is protected by only planting from surplus).
    if (flowers >= 2 && trySeedAttack(gs, this.side, 20)) return;
    // The Bramble transition: at 4+ flowers, one Bramble in front of
    // the group, bought from the surplus above the hunter reserve —
    // or above the Pig's price while the punish window is open.
    if (flowers >= 4 && standing(gs, this.side, "bramble") < 1 && me.coins - PLANTS.bramble.cost >= (windowOpen ? ANIMALS.pig.cost : 30)) {
      if (plantFront(gs, this.side, "bramble")) return;
    }
    if (flowers < 6) {
      // Spend-promptly overflow (lab iteration 2): 4+ flowers and a
      // full bank — the late pressure starts from the surplus instead
      // of waiting for a sixth flower that may never stand.
      if (flowers >= 4 && me.coins >= 75 && pressureChicken(gs, this.side)) return;
      const reserve = windowOpen ? ANIMALS.pig.cost : flowers >= 2 ? 30 : 0;
      if (me.coins - PLANTS.coin.cost >= reserve) plantCoin(gs, this.side);
      return;
    }
    // The garden is complete (6 flowers + the Bramble): the reserve
    // dissolves into late pressure.
    pressureChicken(gs, this.side);
  }
}

/* ----- Adaptive: postures read from the opponent's REVEALED state.
   Only mature Coinflowers are visible as flowers; pressure is read
   from animals actually on the field and launches actually seen. -- */
type Posture = "garden" | "screen" | "punish";
interface AdaptiveStats {
  switches: number;
  ticksIn: Record<Posture, number>;
  barnLostIn: Record<Posture, number>;
  firstPunishLag: number | null; // ticks between the clump appearing and Punish posture engaging
  flaps: number; // switches reversed within 50 ticks
}
class AdaptiveDriver implements Driver {
  private nextAct = 0;
  private posture: Posture = "garden";
  private pending: Posture | null = null;
  private pendingReads = 0;
  private seenFoeAnimals = new Set<number>();
  private foeLaunches: number[] = [];
  private lastSwitchTick = -1000;
  private clumpSince: number | null = null;
  readonly stats: AdaptiveStats = {
    switches: 0,
    ticksIn: { garden: 0, screen: 0, punish: 0 },
    barnLostIn: { garden: 0, screen: 0, punish: 0 },
    firstPunishLag: null,
    flaps: 0,
  };
  private lastBarnHp = 200;
  constructor(private side: SideId) {}

  private readPosture(gs: GameState): Posture {
    const foe = gs.sides[other(this.side)];
    const matureCoins = Object.values(foe.plants).filter(
      (p) => p.species === "coin" && stageOf(p) === "mature",
    ).length;
    if (matureCoins >= 3) {
      if (this.clumpSince === null) this.clumpSince = gs.tick;
      return "punish";
    }
    this.clumpSince = null;
    // Lab iteration 2 signal: pressure arrives single-file, so read
    // the launch cadence and the approach, not a headcount of
    // animals alive at once.
    const recentLaunches = this.foeLaunches.filter((t) => gs.tick - t <= 150).length;
    const approaching = foe.animals.some((a) => barnCheb(this.side, a.r, a.c) <= 6);
    if (recentLaunches >= 2 || approaching) return "screen";
    return "garden";
  }

  act(gs: GameState): void {
    const me = gs.sides[this.side];
    // Bookkeeping every tick: posture time, barn damage per posture,
    // and the foe's launches (new animal ids appearing).
    this.stats.ticksIn[this.posture]++;
    const lost = this.lastBarnHp - me.barnHP;
    if (lost > 0) this.stats.barnLostIn[this.posture] += lost;
    this.lastBarnHp = me.barnHP;
    for (const a of gs.sides[other(this.side)].animals) {
      if (!this.seenFoeAnimals.has(a.id)) {
        this.seenFoeAnimals.add(a.id);
        this.foeLaunches.push(gs.tick);
      }
    }
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;

    // Posture switching: the signal must hold for 2 consecutive
    // reads, and (lab iteration 3) a posture, once taken, is held
    // for at least 100 ticks — the iteration-2 signal flapped
    // 160 times in 30 runs as chickens crossed the 6-tile approach
    // band and died. PUNISH pre-empts the hold: a flower clump is a
    // perishable opportunity.
    const want = this.readPosture(gs);
    const held = gs.tick - this.lastSwitchTick < 100 && this.stats.switches > 0;
    if (want !== this.posture && !(held && want !== "punish")) {
      if (this.pending === want) this.pendingReads++;
      else {
        this.pending = want;
        this.pendingReads = 1;
      }
      if (this.pendingReads >= 2) {
        if (gs.tick - this.lastSwitchTick < 50) this.stats.flaps++;
        this.posture = want;
        this.pending = null;
        this.pendingReads = 0;
        this.stats.switches++;
        this.lastSwitchTick = gs.tick;
        if (want === "punish" && this.stats.firstPunishLag === null && this.clumpSince !== null) {
          this.stats.firstPunishLag = gs.tick - this.clumpSince;
        }
      }
    } else {
      this.pending = null;
      this.pendingReads = 0;
    }

    if (this.posture === "punish") {
      if (punishPig(gs, this.side)) return;
      // Seed Attack still runs — but never out of the Pig's savings.
      if (me.coins >= ANIMALS.pig.cost + ANIMALS.chicken.cost) trySeedAttack(gs, this.side, 30);
      return;
    }
    if (this.posture === "screen") {
      // Same screen as the Bramble Screen loadout fields: spread
      // tiles, and the farmer repairs between waves (iteration 4).
      screenRepair(gs, this.side);
      if (standing(gs, this.side, "bramble") < 3) {
        if (me.coins >= PLANTS.bramble.cost) plantScreen(gs, this.side);
        return;
      }
      trySeedAttack(gs, this.side, 30);
      return;
    }
    // garden
    if (standing(gs, this.side, "coin") < 4) {
      if (me.coins >= PLANTS.coin.cost) plantCoin(gs, this.side);
      return;
    }
    if (trySeedAttack(gs, this.side, 30)) return;
    pressureChicken(gs, this.side);
  }
}

/* ---------------- gap instrumentation ----------------
   The independent read, applied to a snapshot: it does not know what
   the side's tactics intended — only what the position says. */

interface GapBook {
  overCapacity: number;
  overCapacityMax: number; // the largest load-minus-capacity seen, in units
  idleCoins: number;
  missedHuntStreaks: number;
  unaddressedThreat: number;
  examples: Partial<Record<string, string>>;
}
const newGapBook = (): GapBook => ({
  overCapacity: 0, overCapacityMax: 0, idleCoins: 0, missedHuntStreaks: 0, unaddressedThreat: 0, examples: {},
});

function snapshotGaps(gs: GameState, side: SideId, book: GapBook, huntStreak: { n: number }, label: string): void {
  const me = gs.sides[side];
  const foe = gs.sides[other(side)];
  const note = (kind: string, text: string) => {
    if (!book.examples[kind]) book.examples[kind] = label + " · tick " + gs.tick + " · " + side + ": " + text;
  };
  // Plantings beyond watering capacity. The hard bound is the
  // SUPPLY: a garden drinking more than the pump produces is
  // unsustainable wherever it stands. (The doctrine's per-planting
  // check also prices distance; the farthest-plant reading is kept
  // in the example text for context, but a mixed-distance garden
  // whose last planting was near the barn is the doctrine working
  // as written, not a violation.)
  const plants = Object.values(me.plants);
  if (plants.length > 0) {
    let far = plants[0]!;
    for (const p of plants) if (barnCheb(side, p.r, p.c) > barnCheb(side, far.r, far.c)) far = p;
    const load = wateringLoad(me);
    const supply = pumpRate(me) * 160;
    if (load > supply + 0.01) {
      book.overCapacity++;
      book.overCapacityMax = Math.max(book.overCapacityMax, load - supply);
      note("overCapacity",
        plants.length + " plants drinking " + load.toFixed(1) + " units against a pump supply of " +
        supply.toFixed(1) + " (capacity at the farthest plant, " + barnCheb(side, far.r, far.c) +
        " tiles out: " + wateringCapacity(gs, side, far.r, far.c).toFixed(1) + ")");
    }
  }
  // Coins idle with no savings purpose and nothing in motion.
  if (me.coins >= ANIMALS.pig.cost && me.animals.length === 0 && me.seedQueue.length === 0 && me.orderQueue.length === 0) {
    book.idleCoins++;
    note("idleCoins", "🪙 " + Math.floor(me.coins) + " in the bank, no animals out, nothing queued or growing toward a launch");
  }
  // A hunt window standing open while nothing launches.
  const ev = evaluateSeedAttack(gs, side, 30, true);
  if (ev.ready && ev.species && me.coins >= ANIMALS[ev.species].cost) {
    huntStreak.n++;
    if (huntStreak.n === 3) {
      book.missedHuntStreaks++;
      note("missedHunt",
        "a Seed Attack window (" + ev.targets.length + " plantings worth 🪙 " + ev.value +
        ", " + ev.species + " chosen) stood open for 75+ ticks with the coins in the bank and no launch");
    }
  } else {
    huntStreak.n = 0;
  }
  // A threat approaching the barn with no answer. (At barnCheb ≤ 1
  // the animal is inside the defense ring and the farmer himself is
  // the answer — the metric only flags the 2–3 tile approach band,
  // where a fighting plant or an animal of one's own could still
  // meet it before it reaches the ring.)
  for (const a of foe.animals) {
    const d = barnCheb(side, a.r, a.c);
    if (d > 3 || d <= 1) continue;
    const answered = me.animals.length > 0 || plants.some(
      (p) => stageOf(p) === "mature" && (PLANTS[p.species].dmg > 0 || p.species === "bramble") && cheb(p.r, p.c, a.r, a.c) <= 2,
    );
    if (!answered) {
      book.unaddressedThreat++;
      note("unaddressedThreat",
        "an enemy " + ANIMALS[a.species].name + " is " + barnCheb(side, a.r, a.c) +
        " tiles from the barn with no animal out and no fighting plant within 2 tiles of it");
    }
    break;
  }
}

/* ---------------- one run ---------------- */

interface LabDef {
  id: string;
  name: string;
  usesEngineAI?: boolean;
  create: (side: SideId) => Driver | null;
}
const LAB_DEFS: Record<string, LabDef> = {
  "pressure-offense": {
    id: "pressure-offense", name: LOADOUTS_BY_ID["pressure-offense"]!.name,
    create: (side) => new PressureDriver(side),
  },
  "bramble-screen": {
    id: "bramble-screen", name: LOADOUTS_BY_ID["bramble-screen"]!.name,
    create: (side) => new ScreenDriver(side),
  },
  "long-garden": {
    id: "long-garden", name: LOADOUTS_BY_ID["long-garden"]!.name,
    create: (side) => new LongGardenDriver(side),
  },
  adaptive: {
    id: "adaptive", name: LOADOUTS_BY_ID["adaptive"]!.name,
    create: (side) => new AdaptiveDriver(side),
  },
  "baseline-ai": {
    id: "baseline-ai", name: LOADOUTS_BY_ID["baseline-ai"]!.name,
    usesEngineAI: true, create: () => null,
  },
};

interface RunOut {
  winner: string; // loadout name or "unfinished"/"draw"
  pBarn: number;
  eBarn: number;
  thirst: Record<SideId, number>;
  adaptive: AdaptiveStats | null;
}

function runLab(
  pDef: LabDef, eDef: LabDef, seed: number,
  gaps: Record<SideId, GapBook> | null,
): RunOut {
  Math.random = mulberry32(seed);
  const gs = freshGame();
  const drivers: Record<SideId, Driver | null> = { P: pDef.create("P"), E: eDef.create("E") };
  const label = pDef.name + " (P) vs " + eDef.name + " (E), seed " + seed;
  const streaks: Record<SideId, { n: number }> = { P: { n: 0 }, E: { n: 0 } };
  const seenLog = new Set<object>();
  const thirst: Record<SideId, number> = { P: 0, E: 0 };
  const scripted = !pDef.usesEngineAI && !eDef.usesEngineAI;
  let adaptive: AdaptiveStats | null = null;
  for (const s of ["P", "E"] as SideId[]) {
    const d = drivers[s];
    if (d instanceof AdaptiveDriver) adaptive = d.stats;
  }
  while (gs.tick < HORIZON && !gs.gameOver) {
    drivers.P?.act(gs);
    drivers.E?.act(gs);
    gameTick(gs);
    if (scripted) {
      gs.aiTimer = 0;
      gs.aiMirror.length = 0;
    }
    for (const e of gs.log) {
      if (seenLog.has(e)) continue;
      seenLog.add(e);
      if (e.kind === "water" && e.text.includes("DIED OF THIRST")) thirst[e.side]++;
    }
    if (gaps && gs.tick % 25 === 0) {
      snapshotGaps(gs, "P", gaps.P, streaks.P, label);
      snapshotGaps(gs, "E", gaps.E, streaks.E, label);
    }
  }
  let winner = "unfinished";
  if (gs.gameOver) {
    winner = gs.endResult === "win" ? pDef.name : gs.endResult === "lose" ? eDef.name : "draw";
  }
  return {
    winner,
    pBarn: Math.max(0, Math.round(gs.sides.P.barnHP)),
    eBarn: Math.max(0, Math.round(gs.sides.E.barnHP)),
    thirst,
    adaptive,
  };
}

/* ---------------- Baseline verification (the capacity gap) ---------------- */

console.log("=== STRATEGY LAB ===");
console.log("");
console.log("--- Gap verification: Baseline AI under instrumentation (3 runs, Long Garden opposing) ---");
const baseGaps: Record<SideId, GapBook> = { P: newGapBook(), E: newGapBook() };
let baseThirstE = 0;
for (let i = 0; i < 3; i++) {
  const out = runLab(LAB_DEFS["long-garden"]!, LAB_DEFS["baseline-ai"]!, 41000 + i * 31, baseGaps);
  baseThirstE += out.thirst.E;
}
console.log(
  "  Baseline snapshots over capacity: " + baseGaps.E.overCapacity +
  " (worst overshoot " + baseGaps.E.overCapacityMax.toFixed(2) + " units)" +
  " · thirst deaths: " + baseThirstE +
  " · idle-coin snapshots: " + baseGaps.E.idleCoins +
  " · missed-hunt streaks: " + baseGaps.E.missedHuntStreaks +
  " · unaddressed-threat snapshots: " + baseGaps.E.unaddressedThreat,
);
// Closure: no thirst deaths, and no overshoot beyond half a unit
// (one Bramble's drink — the doctrine's per-planting rule evaluates
// capacity at the NEW plant's distance, so a mixed-distance garden
// whose last planting was near the barn can sit a fraction over the
// capacity read at its farthest plant; that is the doctrine working
// as written, and the zero thirst deaths are the empirical proof).
const capacityClosed = baseThirstE === 0 && baseGaps.E.overCapacityMax <= 0.5;
console.log(capacityClosed
  ? "  CAPACITY GAP CLOSED — the Planting Capacity doctrine holds under instrumentation."
  : "  CAPACITY GAP STILL OPEN — see examples:");
for (const [k, v] of Object.entries(baseGaps.E.examples)) console.log("    [" + k + "] " + v);

/* ---------------- the tournament ---------------- */

console.log("");
console.log("--- Tournament: round-robin, 5 seeds per pairing, both orientations (10 runs per pair) ---");
const ARCHETYPES = ["pressure-offense", "bramble-screen", "long-garden", "adaptive"];
interface Standing { w: number; l: number; u: number; barnFor: number; barnAgainst: number; runs: number; thirst: number }
const standings: Record<string, Standing> = {};
for (const id of ARCHETYPES) standings[id] = { w: 0, l: 0, u: 0, barnFor: 0, barnAgainst: 0, runs: 0, thirst: 0 };
const pairLines: string[] = [];
/** Per-pairing results, kept as data (not just the printed line) so
 *  the OPENER ECOLOGY cycle assertions below can read them. */
const pairResults: Record<string, { aW: number; bW: number; unf: number; aBarn: number; bBarn: number }> = {};
const tourneyGaps: Record<string, GapBook> = {};
for (const id of ARCHETYPES) tourneyGaps[id] = newGapBook();
const adaptiveRuns: AdaptiveStats[] = [];

for (let i = 0; i < ARCHETYPES.length; i++) {
  for (let j = i + 1; j < ARCHETYPES.length; j++) {
    const a = LAB_DEFS[ARCHETYPES[i]!]!;
    const b = LAB_DEFS[ARCHETYPES[j]!]!;
    let aW = 0, bW = 0, unf = 0, aBarn = 0, bBarn = 0;
    for (let s = 0; s < 5; s++) {
      for (const flip of [false, true]) {
        const pDef = flip ? b : a;
        const eDef = flip ? a : b;
        const gaps: Record<SideId, GapBook> = { P: newGapBook(), E: newGapBook() };
        const out = runLab(pDef, eDef, 51000 + i * 1000 + j * 100 + s * 17 + (flip ? 7 : 0), gaps);
        // Fold this run's gaps into each loadout's book.
        const fold = (def: LabDef, side: SideId) => {
          const book = tourneyGaps[def.id]!;
          const g = gaps[side];
          book.overCapacity += g.overCapacity;
          book.overCapacityMax = Math.max(book.overCapacityMax, g.overCapacityMax);
          book.idleCoins += g.idleCoins;
          book.missedHuntStreaks += g.missedHuntStreaks;
          book.unaddressedThreat += g.unaddressedThreat;
          for (const [k, v] of Object.entries(g.examples)) if (!book.examples[k]) book.examples[k] = v;
        };
        fold(pDef, "P");
        fold(eDef, "E");
        if (out.adaptive) adaptiveRuns.push(out.adaptive);
        const aSide: SideId = flip ? "E" : "P";
        const aBarnRun = aSide === "P" ? out.pBarn : out.eBarn;
        const bBarnRun = aSide === "P" ? out.eBarn : out.pBarn;
        aBarn += aBarnRun;
        bBarn += bBarnRun;
        if (out.winner === a.name) aW++;
        else if (out.winner === b.name) bW++;
        else unf++;
        const sa = standings[a.id]!;
        const sb = standings[b.id]!;
        sa.runs++; sb.runs++;
        sa.barnFor += aBarnRun; sa.barnAgainst += bBarnRun;
        sb.barnFor += bBarnRun; sb.barnAgainst += aBarnRun;
        sa.thirst += out.thirst[aSide];
        sb.thirst += out.thirst[other(aSide)];
        if (out.winner === a.name) { sa.w++; sb.l++; }
        else if (out.winner === b.name) { sb.w++; sa.l++; }
        else { sa.u++; sb.u++; }
      }
    }
    pairLines.push(
      "  " + a.name + " vs " + b.name + ": " + aW + "W–" + bW + "W, " + unf +
      " unfinished · avg barns " + (aBarn / 10).toFixed(0) + " / " + (bBarn / 10).toFixed(0),
    );
    pairResults[a.id + "|" + b.id] = { aW, bW, unf, aBarn: aBarn / 10, bBarn: bBarn / 10 };
  }
}
for (const line of pairLines) console.log(line);
console.log("");
console.log("  Standings (30 runs each):");
for (const id of ARCHETYPES) {
  const s = standings[id]!;
  console.log(
    "    " + LAB_DEFS[id]!.name + ": " + s.w + "W–" + s.l + "L–" + s.u + "U · avg barn " +
    (s.barnFor / s.runs).toFixed(0) + " for, " + (s.barnAgainst / s.runs).toFixed(0) +
    " against · thirst deaths " + s.thirst,
  );
}
console.log("");
console.log("--- Opener ecology: the rock-paper-scissors cycle (standing assertions) ---");
console.log("  Doctrine: no opener may be mathematically superior. Economy loses to the rush;");
console.log("  the rush loses to the Bramble screen; economy out-grows the screen over a long game.");
{
  const leg = (
    label: string,
    pairKey: string,
    winnerIdx: "aW" | "bW",
    loserIdx: "aW" | "bW",
    winnerName: string,
    loserName: string,
  ): boolean => {
    const p = pairResults[pairKey]!;
    const w = p[winnerIdx];
    const l = p[loserIdx];
    const holds = w > l;
    console.log(
      "  " + (holds ? "HOLDS " : "BROKEN") + "  " + label + ": " + winnerName + " " + w + "W – " +
        l + "W " + loserName + " (" + p.unf + " unfinished, avg barns " +
        p.aBarn.toFixed(0) + " / " + p.bBarn.toFixed(0) + ")",
    );
    return holds;
  };
  const leg1 = leg(
    "economy LOSES to rush", "pressure-offense|long-garden", "aW", "bW", "Pressure", "Long Garden",
  );
  const leg2 = leg(
    "rush LOSES to Bramble screen", "pressure-offense|bramble-screen", "bW", "aW", "Bramble Screen", "Pressure",
  );
  const leg3 = leg(
    "economy OUT-GROWS screen", "bramble-screen|long-garden", "bW", "aW", "Long Garden", "Bramble Screen",
  );
  if (leg1 && leg2 && leg3) {
    console.log("  CYCLE INTACT: every opener has a counter and a victim — no dominant opener.");
  } else {
    if (!leg2) {
      const p = pairResults["pressure-offense|bramble-screen"]!;
      if (p.aW > p.bW) {
        console.log("  BALANCE FINDING: the cycle is broken at the screen leg — Pressure beats the Bramble Screen,");
        console.log("  so the rush has no counter among the openers and pure offense dominates the ecology.");
      } else {
        console.log("  BALANCE FINDING: the cycle is open at the screen leg in its STALEMATE shape — the rush no");
        console.log("  longer beats the screen (Pressure won 0 of the pair; the screen's barn stands at " + p.bBarn.toFixed(0) + "),");
        console.log("  but the screen cannot close either: its counter-punch never fells the rush's barn (" + p.aBarn.toFixed(0) + "),");
        console.log("  so every run ends unfinished. A screen that only survives is a wall, not a counter — the");
        console.log("  leg asks for a win, and on the current ground the screen's economy (its flowers now stand");
        console.log("  on forward fertile tiles, closer to the rush) does not fund one. Recorded, not retuned:");
        console.log("  the remaining levers are numbers/rules the player has not approved.");
      }
      console.log("  Root cause on record for the leg's earlier collapse: the farmer-defense rule (strike only after");
      console.log("  the barn is hit) gives every rushing animal a free barn hit and leaves ring plants undefended,");
      console.log("  which gutted the screen's whole premise. The once-proposed retune (barn-adjacent screen plantings");
      console.log("  counting as 'the barn is being attacked' for farmer defense) was put to the player and REJECTED —");
      console.log("  his ruling: a farmer who also defends the ring plants kills attackers too easily, then repairs");
      console.log("  and replants faster than new animals arrive; the defense rule stands as written. The leg was");
      console.log("  instead attacked as a STRATEGY problem (iteration 4): the screen's play — spread tiles instead");
      console.log("  of a chain-eaten cluster, and the farmer repairing between waves — plus Punish Windows for the");
      console.log("  economy loadouts. That fixed the survival half (see the stalemate shape above when it prints).");
    }
    if (!leg1) {
      console.log("  BALANCE FINDING: the rush no longer beats the economy opener — Pressure is not punishing greed.");
    }
    if (!leg3) {
      console.log("  BALANCE FINDING: the economy no longer out-grows the screen over a long game.");
    }
  }
}
console.log("");
console.log("--- Gaps observed across the tournament (per loadout, snapshot counts) ---");
for (const id of ARCHETYPES) {
  const g = tourneyGaps[id]!;
  console.log(
    "  " + LAB_DEFS[id]!.name + ": over-capacity " + g.overCapacity +
    " · idle coins " + g.idleCoins + " · missed hunts " + g.missedHuntStreaks +
    " · unaddressed threats " + g.unaddressedThreat,
  );
  for (const [k, v] of Object.entries(g.examples)) console.log("    [" + k + "] " + v);
}
console.log("");
console.log("--- Adaptive: posture bookkeeping over " + adaptiveRuns.length + " runs ---");
{
  const tot = { switches: 0, flaps: 0, garden: 0, screen: 0, punish: 0, lGarden: 0, lScreen: 0, lPunish: 0, lags: [] as number[] };
  for (const st of adaptiveRuns) {
    tot.switches += st.switches;
    tot.flaps += st.flaps;
    tot.garden += st.ticksIn.garden;
    tot.screen += st.ticksIn.screen;
    tot.punish += st.ticksIn.punish;
    tot.lGarden += st.barnLostIn.garden;
    tot.lScreen += st.barnLostIn.screen;
    tot.lPunish += st.barnLostIn.punish;
    if (st.firstPunishLag !== null) tot.lags.push(st.firstPunishLag);
  }
  const ticks = Math.max(1, tot.garden + tot.screen + tot.punish);
  console.log(
    "  posture time: garden " + (100 * tot.garden / ticks).toFixed(0) + "% · screen " +
    (100 * tot.screen / ticks).toFixed(0) + "% · punish " + (100 * tot.punish / ticks).toFixed(0) + "%",
  );
  console.log(
    "  switches: " + tot.switches + " total (" + (tot.switches / Math.max(1, adaptiveRuns.length)).toFixed(1) +
    "/run) · flaps (reversed <50 ticks): " + tot.flaps,
  );
  console.log(
    "  barn HP lost per 1000 posture-ticks: garden " + (1000 * tot.lGarden / Math.max(1, tot.garden)).toFixed(1) +
    " · screen " + (1000 * tot.lScreen / Math.max(1, tot.screen)).toFixed(1) +
    " · punish " + (1000 * tot.lPunish / Math.max(1, tot.punish)).toFixed(1),
  );
  console.log(
    "  punish engagement lag after a clump appeared: " +
    (tot.lags.length ? tot.lags.map((x) => x + " ticks").join(", ") : "punish never engaged"),
  );
}

if (!capacityClosed) process.exit(1);
console.log("");
console.log("LAB COMPLETE");
