// Loadout matchups for Seed Tower Defense.
//
// Where sim/strategy.ts runs ONE fixed queue against itself, this sim
// runs named LOADOUTS against each other: each loadout is a small
// stateful driver that reads the live board every few ticks and acts
// through the same engine entry points a player uses (orderSeed /
// spawnAnimal). Matchups are labeled by loadout name and reported as
// a DISTRIBUTION over several RNG seeds, never a single game.
//
// THE REGISTRY — the loadouts are the SHARED LIBRARY's objects
// (client/src/library.ts): the same Doctrine / Tactics / Loadouts the
// live game fields and the in-game Strategies view displays. This
// file only attaches a DRIVER to each loadout; the definitions are
// not copied here. Add a start approach by adding the loadout to the
// library, writing a driver, and registering it in STRATEGIES below;
// it can then be run against every loadout already here:
//
//   "sunflower-opener" — Ben's opener: 2 Coinflowers first, planted
//     through the Economy Placement doctrine (barn flanks first, then
//     the back rows — the engine's shared pickEconomyTile), ALL
//     plantings within the farmer's comfortable watering range
//     (≤5 tiles from the barn — the Watering Range doctrine); then
//     the Seed Hunter tactic is held for enemy plantings, its gate
//     dial lowered to 2 plantings (🪙 20) by the loadout, routed with
//     the Safe Routing modifier; if the threshold is not met,
//     Coinflowers keep going into the back row (holding a 30-coin
//     chicken reserve); once ≥4 Coinflowers stand, one Bramble goes
//     directly in front of the group — 2 tiles from the barn, so
//     animals chewing it step into the barn's defense ring and the
//     farmer joins the fight (the loadout's transition).
//   "pig-punish" — the counter: 2 Snappers of token defense in front
//     of its own barn (its opening), then the Clump Punish tactic: a
//     Pig at the enemy's Coinflower clump whenever ≥3 are grouped
//     (route to the clump's middle flower; the trample does the
//     rest), repeating as affordable.
//   "baseline-ai" — the opponent's own loadout (Mirror Opponent +
//     Improvisation), fielded by gameTick itself (control). Its
//     driver is a no-op and the harness must NOT neutralise the
//     opponent loadout for that matchup.
//
// Metrics per run: winner / final barn HPs, game length in ticks,
// every Coinflower's lifetime generation (Plant.coinsGen, finalized
// at death or the horizon), hunter chickens launched and the value
// they destroyed vs their cost, Pig trample kills and value
// destroyed vs cost, and thirst deaths per side (from the match
// log's DIED OF THIRST entries — the watering-range constraint is
// part of what the opener is being tested on).
//
// Run with: bun sim/matchups.ts

import {
  ANIMALS, COLS, IMMATURE_HP, PLANTS, ROWS, barnFrontTiles, barnTiles, coordLabel, evaluateSeedAttack, freshGame, gameTick,
  isBarnTile, isEconomyTile, key, orderSeed, pickEconomyTile, plantEmoji, plantLogName, spawnAnimal, stageOf,
  type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";
import {
  DOCTRINE_BY_ID, LOADOUTS, LOADOUTS_BY_ID, TACTICS_BY_ID,
  type LoadoutDef,
} from "../client/src/library";

/* ---------------- seeded RNG (samples differ, runs reproducible) ------- */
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

/** Chebyshev distance from a tile to the side's nearest barn tile. */
function barnCheb(side: SideId, r: number, c: number): number {
  return Math.min(...barnTiles(side).map((t) => cheb(r, c, t.r, t.c)));
}
/** The row right in front of the side's barn — its "back row". */
const backRow = (side: SideId): number => (side === "P" ? ROWS - 3 : 2);
/** One row further out — where a Bramble guards the back row. */
const guardRow = (side: SideId): number => (side === "P" ? ROWS - 4 : 3);

/** 4-directional (Manhattan) BFS from any of `starts` to `goal`,
 *  never entering a blocked tile. Returns tile keys start→goal
 *  inclusive, or null. (Same routing core as the engine's
 *  seed-hunter evaluation — it was 8-directional in both places
 *  until the movement overhaul; animals step orthogonally, so
 *  routes must too.) */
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

/** The side's two FRONT DOOR tiles — where animals launch
 *  (front doors only, 2026-12-05; the harness copy of the
 *  engine's huntLaunchStarts/driveLaunchStarts). */
function launchStarts(side: SideId, blocked: Set<string>): string[] {
  return barnFrontTiles(side)
    .map((t) => key(t.r, t.c))
    .filter((k) => !blocked.has(k));
}

/** Group plants into clusters linked by Chebyshev distance ≤ 2 (one
 *  animal can sweep a cluster in a single trip). Largest first. */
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

/* ---------------- per-side match statistics ---------------- */
interface SideStats {
  huntersLaunched: number;
  hunterKillValue: number;
  hunterKills: number;
  pigsLaunched: number;
  pigKillValue: number;
  pigKills: number;
  thirstDeaths: number;
  /** Lifetime coins generated by each of this side's Coinflowers. */
  coinGens: number[];
  /** Farthest any planting of this side sits from its barn. */
  maxPlantBarnDist: number;
}
const freshStats = (): SideStats => ({
  huntersLaunched: 0, hunterKillValue: 0, hunterKills: 0,
  pigsLaunched: 0, pigKillValue: 0, pigKills: 0,
  thirstDeaths: 0, coinGens: [], maxPlantBarnDist: 0,
});

/* ---------------- strategy drivers ---------------- */
interface Driver {
  act(gs: GameState, stats: SideStats): void;
}

interface StrategyDef {
  /** The shared library's loadout object — the same object the live
   *  game fields and the Strategies view displays. */
  loadout: LoadoutDef;
  /** True when gameTick itself fields this loadout (the opponent's
   *  Baseline loadout, side E only). */
  usesEngineAI?: boolean;
  create(side: SideId, rot: number): Driver;
}

const ACT_GAP = 5; // ticks between a driver's decisions
const COL_ORDER = [3, 4, 2, 5, 1, 6, 0, 7];

/* ----- Sunflower Opener ----- */
const OPENER_RANGE = 5;      // the Watering Range doctrine: never plant farther than this from the barn
const OPENER_COIN_CAP = 6;   // back-row Coinflowers before just saving
/** The loadout's own Seed Attack gate dial, read from the library
 *  loadout (2 plantings = 🪙 20) — NOT a private constant. */
const OPENER_HUNTER_MIN_VALUE =
  LOADOUTS_BY_ID["sunflower-opener"]!.tactics.find((t) => t.tactic === "seed-attack")?.dials?.minValue ?? 20;

class OpenerDriver implements Driver {
  private nextAct = 0;
  constructor(private side: SideId, private rot: number) {}

  private plant(gs: GameState, stats: SideStats, species: PlantId, r: number, c: number): boolean {
    const d = barnCheb(this.side, r, c);
    if (d > OPENER_RANGE) return false; // the watering-range constraint
    if (!orderSeed(gs, this.side, species, r, c, false)) return false;
    stats.maxPlantBarnDist = Math.max(stats.maxPlantBarnDist, d);
    return true;
  }

  private plantCoinflower(gs: GameState, stats: SideStats): boolean {
    // Economy Placement doctrine (shared library): the flower goes to
    // the first free doctrine spot — barn flank first, then back rows —
    // via the engine's shared pickEconomyTile. Zones full → hold (the
    // caller simply tries again on a later decision tick); a
    // Coinflower is never scattered mid-field.
    const spot = pickEconomyTile(gs, this.side);
    if (!spot) return false;
    return this.plant(gs, stats, "coin", spot.r, spot.c);
  }

  /** The Seed Attack tactic, evaluated by the ENGINE's shared
   *  evaluation (evaluateSeedAttack) for this driver's side, with
   *  the loadout's gate dial (2 plantings) and the Safe Routing
   *  modifier built into that evaluation's route. The chooser picks
   *  the species; there is no private copy of the hunter logic here.
   *  Returns the species + spawn options or null. */
  private hunterPlan(gs: GameState): { species: "chicken" | "goat" | "pig"; path: string[]; targets: string[] } | null {
    const ev = evaluateSeedAttack(gs, this.side, OPENER_HUNTER_MIN_VALUE, true);
    if (!ev.ready || !ev.route || !ev.species) return null;
    return { species: ev.species, path: ev.route, targets: ev.targets.map((p) => key(p.r, p.c)) };
  }

  act(gs: GameState, stats: SideStats): void {
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;
    const me = gs.sides[this.side];
    const standing = Object.values(me.plants);
    const coinStanding = standing.filter((p) => p.species === "coin").length;
    const coinQueued = me.seedQueue.filter((q) => q.species === "coin").length;

    // 1) The opening: two Coinflowers in the back row, no reserve yet.
    if (coinStanding + coinQueued < 2) {
      this.plantCoinflower(gs, stats);
      return;
    }
    // 1b) THE PUNISH WINDOW (doctrine — library.ts): past the
    //     opening pair, a mature enemy Coinflower cluster (the
    //     Clump Punish trigger, mature only — hidden information is
    //     not counted) is answered with a Pig before the hunt and
    //     before any planting; while the cluster stands, steps 3–4
    //     hold the Pig's price and spend only the surplus.
    const clumpSize = TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3;
    const clump = clustersOf(
      Object.values(gs.sides[other(this.side)].plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
    )[0];
    const windowOpen = !!clump && clump.length >= clumpSize;
    if (windowOpen && me.coins >= ANIMALS.pig.cost && !me.animals.some((a) => a.species === "pig")) {
      let target = clump[0]!;
      let best = Infinity;
      for (const p of clump) {
        const s = clump.reduce((sum, q) => sum + cheb(p.r, p.c, q.r, q.c), 0);
        if (s < best) { best = s; target = p; }
      }
      const blocked = new Set<string>();
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (isBarnTile(r, c)) blocked.add(key(r, c));
      const path = bfsRoute(launchStarts(this.side, blocked), key(target.r, target.c), blocked);
      if (path && spawnAnimal(gs, this.side, "pig", false, undefined, { path, attackMode: "enroute" })) {
        stats.pigsLaunched++;
        return;
      }
    }
    // 2) The hunter: time-sensitive, so it outranks further planting.
    const plan = this.hunterPlan(gs);
    if (plan) {
      if (
        spawnAnimal(gs, this.side, plan.species, false, undefined, {
          path: plan.path, attackMode: "enroute", hunterTargets: plan.targets,
        })
      ) {
        stats.huntersLaunched++;
      }
      return;
    }
    // 3) At 4+ standing Coinflowers, a Bramble directly in front of
    //    the group — animals chewing it step into the defense ring.
    const brambleUp =
      standing.some((p) => p.species === "bramble") || me.seedQueue.some((q) => q.species === "bramble");
    if (
      coinStanding >= 4 && !brambleUp && me.coins >= ANIMALS.chicken.cost + PLANTS.bramble.cost &&
      (!windowOpen || me.coins - PLANTS.bramble.cost >= ANIMALS.pig.cost)
    ) {
      const cols = standing.filter((p) => p.species === "coin").map((p) => p.c).sort((a, b) => a - b);
      const mid = cols[Math.floor(cols.length / 2)] ?? 3;
      if (this.plant(gs, stats, "bramble", guardRow(this.side), mid)) return;
    }
    // 4) Threshold not met: keep filling the back row, but hold the
    //    30-coin chicken reserve once the opening pair is down — and
    //    the Pig's price instead while the punish window is open.
    const reserve = windowOpen ? ANIMALS.pig.cost : ANIMALS.chicken.cost;
    if (coinStanding + coinQueued < OPENER_COIN_CAP && me.coins >= reserve + PLANTS.coin.cost) {
      this.plantCoinflower(gs, stats);
    }
  }
}

/* ----- Pig Punish ----- */
class PigPunishDriver implements Driver {
  private nextAct = 0;
  constructor(private side: SideId) {}

  act(gs: GameState, stats: SideStats): void {
    if (gs.gameOver || gs.tick < this.nextAct) return;
    this.nextAct = gs.tick + ACT_GAP;
    const me = gs.sides[this.side];
    const foe = gs.sides[other(this.side)];

    // 1) Token defense: two Snappers in front of the barn, then stop.
    const snappers =
      Object.values(me.plants).filter((p) => p.species === "snapper").length +
      me.seedQueue.filter((q) => q.species === "snapper").length;
    if (snappers < 2) {
      for (const c of [3, 4]) {
        if (orderSeed(gs, this.side, "snapper", backRow(this.side), c, false)) {
          stats.maxPlantBarnDist = Math.max(stats.maxPlantBarnDist, barnCheb(this.side, backRow(this.side), c));
          return;
        }
      }
      return;
    }
    // 2) The Clump Punish tactic (its clump-size dial read from the
    //    library): a Pig at the biggest Coinflower clump, repeated as
    //    affordable, one Pig on the field at a time.
    if (me.coins < ANIMALS.pig.cost) return;
    if (me.animals.some((a) => a.species === "pig")) return;
    const clumpSize = TACTICS_BY_ID["clump-punish"]!.params.clumpSize ?? 3;
    // MATURE Coinflowers only: a growing plant's species is hidden
    // information — the punish may not count (or target) a flower it
    // cannot yet know is a flower.
    const clump = clustersOf(
      Object.values(foe.plants).filter((p) => p.species === "coin" && stageOf(p) === "mature"),
    )[0];
    if (!clump || clump.length < clumpSize) return;
    // Aim at the clump's middle flower (the medoid) — the trample
    // covers everything within a tile of wherever the Pig stands.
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
    const starts = launchStarts(this.side, blocked);
    const path = bfsRoute(starts, key(target.r, target.c), blocked);
    if (!path) return;
    if (
      spawnAnimal(gs, this.side, "pig", false, undefined, {
        path, attackMode: "enroute",
      })
    ) {
      stats.pigsLaunched++;
    }
  }
}

/* ----- the registry: library loadouts + their drivers ----- */
export const STRATEGIES: Record<string, StrategyDef> = {
  "sunflower-opener": {
    loadout: LOADOUTS_BY_ID["sunflower-opener"]!,
    create: (side, rot) => new OpenerDriver(side, rot),
  },
  "pig-punish": {
    loadout: LOADOUTS_BY_ID["pig-punish"]!,
    create: (side) => new PigPunishDriver(side),
  },
  "baseline-ai": {
    loadout: LOADOUTS_BY_ID["baseline-ai"]!,
    usesEngineAI: true,
    create: () => ({ act: () => undefined }),
  },
};

/* ---------------- Economy Placement assertion ----------------
   Every Coinflower planted by ANY side in ANY run below — loadout
   driver or the engine-fielded Baseline AI alike — must sit in an
   Economy Placement zone for its side (barn flank or back rows, inside
   watering range). The watcher records violations as new Coinflowers
   appear; the suite reports them all at the end and fails if any
   exist. */
const coinViolations: string[] = [];
let coinPlantingsChecked = 0;
let currentRunLabel = "";

/* ---------------- Mystery assertion ----------------
   NO information about a growing plant may leak before maturity, in
   any channel. Across every run below, the watcher scans the match
   log — the player's view: an entry about the OPPONENT's (side E's)
   plants may name a species only once that plant is mature. (The
   per-strategy activity feed, the other text channel, was removed
   from the game entirely.) The decision-input half — Pig Punish
   counting only MATURE Coinflowers — is asserted directly by the
   synthetic checks before the matchups. */
const mysteryViolations: string[] = [];
let mysteryEntriesChecked = 0;

/** "D9" (a log line's coordinate) → the tile key the snapshots use. */
function keyFromLabel(label: string): string | null {
  const m = /^([A-H])([0-9]+)$/.exec(label);
  if (!m) return null;
  return key(parseInt(m[2]!, 10) - 1, m[1]!.charCodeAt(0) - 65);
}

/* ---------------- the watcher: deaths, thirst, credit ---------------- */
interface Watcher {
  afterTick(gs: GameState): void;
  finish(gs: GameState): void;
}

function makeWatcher(stats: Record<SideId, SideStats>): Watcher {
  let prev = new Map<string, Plant>(); // "side|tile" -> last seen plant
  const hunterTargets = new Map<string, SideId>(); // tile -> hunter's side
  const seenLog = new Set<object>();
  const seenMystery = new Set<object>();

  const snapshot = (gs: GameState): Map<string, Plant> => {
    const m = new Map<string, Plant>();
    for (const s of ["P", "E"] as SideId[]) {
      for (const p of Object.values(gs.sides[s].plants)) m.set(s + "|" + key(p.r, p.c), p);
    }
    return m;
  };

  return {
    afterTick(gs: GameState): void {
      for (const s of ["P", "E"] as SideId[]) {
        for (const a of gs.sides[s].animals) {
          if (a.hunterTargets) for (const k of a.hunterTargets) hunterTargets.set(k, s);
        }
      }
      // Thirst deaths are read from the log itself (kind "water").
      const thirstTiles = new Set<string>(); // "side|coordLabel"
      for (const e of gs.log) {
        if (seenLog.has(e)) continue;
        seenLog.add(e);
        if (e.kind === "water" && e.text.includes("DIED OF THIRST")) {
          stats[e.side].thirstDeaths++;
          const m = /at ([A-H][0-9]+) DIED OF THIRST/.exec(e.text);
          if (m) thirstTiles.add(e.side + "|" + m[1]);
        }
      }
      const cur = snapshot(gs);
      // MYSTERY SCAN: every new log entry that names a plant species
      // (name or icon) AND points at a tile must not resolve to an
      // IMMATURE plant owned by the OPPONENT (side E — the engine
      // log is the player's view, and the mystery binds only the
      // opponent's plants; the owner's own plants may always be
      // named). The tile is resolved in the current snapshot
      // (plantings) or the previous one (deaths — the plant is
      // already gone), on either side: an animal-death entry carries
      // the ANIMAL's side, while the plant it names belongs to the
      // other side. A species named at a tile where no plant stands
      // or stood is unresolvable and also flagged. (Species words
      // with no tile — a watering behavior's blurb, say — describe
      // no plant and are not attributable.)
      for (const e of gs.log) {
        if (seenMystery.has(e)) continue;
        seenMystery.add(e);
        const named = Object.values(PLANTS).find(
          (d) => e.text.includes(d.name) || e.text.includes(d.icon),
        );
        if (!named) continue;
        // A line can carry several coordinates (an animal-death line
        // names the animal's tile AND the plant's), so every
        // coordinate is resolved, on both sides, in the current
        // snapshot or the previous one.
        const coords = [...e.text.matchAll(/(?:at|→) ([A-H][0-9]+)/g)].map((x) => keyFromLabel(x[1]!));
        if (coords.length === 0) continue;
        mysteryEntriesChecked++;
        let anyResolved = false;
        let immatureEnemy = false;
        for (const tileKey of coords) {
          if (!tileKey) continue;
          const ePlant = cur.get("E|" + tileKey) ?? prev.get("E|" + tileKey);
          const pPlant = cur.get("P|" + tileKey) ?? prev.get("P|" + tileKey);
          if (ePlant || pPlant) anyResolved = true;
          if (ePlant && stageOf(ePlant) !== "mature") immatureEnemy = true;
        }
        // A violation: some coordinate resolves to an immature ENEMY
        // plant, or an enemy-side entry names a species while no
        // coordinate resolves to any plant at all (the enemy's
        // orders, plantings and plant deaths must all be generic —
        // a seed-order entry precedes its plant, so it can never
        // resolve; the player's own orders, which precede their
        // plants the same way, are the owner's business and always
        // allowed, and a death line that resolves to the player's
        // own plant names the owner's plant, not the enemy's).
        if (immatureEnemy || (e.side === "E" && !anyResolved)) {
          mysteryViolations.push(
            currentRunLabel + " · tick " + e.tick + ": log names " + named.name +
            " for an immature (or unresolvable) enemy plant — \"" + e.text + "\"",
          );
        }
      }
      // New plantings (any side, scripted or AI) feed the range stat.
      for (const [pk, p] of cur) {
        if (!prev.has(pk)) {
          const d = barnCheb(p.side, p.r, p.c);
          if (d > stats[p.side].maxPlantBarnDist) stats[p.side].maxPlantBarnDist = d;
          // Economy Placement assertion (see above): a Coinflower
          // outside its side's doctrine zones is a violation, whoever
          // planted it.
          if (p.species === "coin") {
            coinPlantingsChecked++;
            if (!isEconomyTile(gs, p.side, p.r, p.c)) {
              coinViolations.push(
                currentRunLabel + " · tick " + gs.tick + ": " + p.side +
                " Coinflower at " + coordLabel(p.r, p.c) +
                " is outside the Economy Placement spots (barn flanks / back rows / fertile soil in watering range)",
              );
            }
          }
        }
      }
      for (const [pk, old] of prev) {
        if (cur.has(pk)) continue;
        // `old` died this tick.
        if (old.species === "coin") stats[old.side].coinGens.push(old.coinsGen ?? 0);
        const tile = key(old.r, old.c);
        if (thirstTiles.has(old.side + "|" + coordLabel(old.r, old.c))) continue; // thirst, not combat
        const foe = other(old.side);
        if (hunterTargets.get(tile) === foe) {
          stats[foe].hunterKills++;
          stats[foe].hunterKillValue += PLANTS[old.species].cost;
        } else {
          const pig = gs.sides[foe].animals.find(
            (a) => a.species === "pig" && cheb(a.r, a.c, old.r, old.c) <= 1,
          );
          if (pig) {
            stats[foe].pigKills++;
            stats[foe].pigKillValue += PLANTS[old.species].cost;
          }
        }
      }
      prev = cur;
    },
    finish(gs: GameState): void {
      for (const s of ["P", "E"] as SideId[]) {
        for (const p of Object.values(gs.sides[s].plants)) {
          if (p.species === "coin") stats[s].coinGens.push(p.coinsGen ?? 0);
        }
      }
    },
  };
}

/* ---------------- one run ---------------- */
const HORIZON = 1500; // ticks — a full match's worth; barns usually fall first

interface RunResult {
  winner: string; // winning loadout name, or "unfinished"
  endTick: number;
  pBarn: number;
  eBarn: number;
  stats: Record<SideId, SideStats>;
}

function runOnce(pDef: StrategyDef, eDef: StrategyDef, seed: number): RunResult {
  currentRunLabel = pDef.loadout.name + " (P) vs " + eDef.loadout.name + " (E), seed " + seed;
  Math.random = mulberry32(seed);
  const gs = freshGame();
  const rot = seed % COL_ORDER.length;
  const drivers: Record<SideId, Driver> = { P: pDef.create("P", rot), E: eDef.create("E", rot) };
  const stats: Record<SideId, SideStats> = { P: freshStats(), E: freshStats() };
  const watcher = makeWatcher(stats);
  const scripted = !pDef.usesEngineAI && !eDef.usesEngineAI;

  while (gs.tick < HORIZON && !gs.gameOver) {
    drivers.P.act(gs, stats.P);
    drivers.E.act(gs, stats.E);
    gameTick(gs);
    if (scripted) {
      // Both sides are loadout drivers here — the opponent's Baseline
      // loadout (gameTick fields it for side E) must never add actions
      // of its own, so its tactic state is cleared every tick.
      gs.aiTimer = 0;
      gs.aiMirror.length = 0;
    }
    watcher.afterTick(gs);
  }
  watcher.finish(gs);
  const P = gs.sides.P;
  const E = gs.sides.E;
  let winner = "unfinished";
  if (gs.gameOver) {
    winner = gs.endResult === "win" ? pDef.loadout.name : gs.endResult === "lose" ? eDef.loadout.name : "draw";
  }
  return {
    winner,
    endTick: gs.tick,
    pBarn: Math.max(0, Math.round(P.barnHP)),
    eBarn: Math.max(0, Math.round(E.barnHP)),
    stats,
  };
}

/* ---------------- synthetic mystery checks ----------------
   The decision-input and profile halves of the no-leak rule,
   asserted directly (the log half is the watcher's scan above):
   (i) the engine plants EVERY species with the one shared immature
       profile, and the opponent-facing name/emoji of a growing plant
       never varies by species;
   (ii) a plant matures carrying the damage it took while growing;
   (iii) Pig Punish counts only MATURE Coinflowers — a clump of
       immature plantings (which might not even be flowers) launches
       nothing, and the same clump launches a Pig once mature. */
const synthFailures: string[] = [];
function synthCheck(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  [mystery] " + name + " — " + detail);
  if (!ok) synthFailures.push(name + " — " + detail);
}
function barePlant(side: SideId, species: PlantId, r: number, c: number, age: number): Plant {
  const def = PLANTS[species];
  const mature = age >= 75;
  return {
    side, species, r, c,
    hp: mature ? def.hp : IMMATURE_HP, maxHp: mature ? def.hp : IMMATURE_HP,
    drops: 3, age, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
}
{
  Math.random = () => 0.99;
  const gs = freshGame();
  gs.sides.P.coins = 500;
  const spots: [PlantId, number, number][] = [
    ["snapper", 8, 1], ["pod", 8, 3], ["bramble", 8, 5], ["coin", 7, 6],
  ];
  for (const [sp, r, c] of spots) orderSeed(gs, "P", sp, r, c, false);
  for (let i = 0; i < 400 && Object.keys(gs.sides.P.plants).length < 4; i++) gameTick(gs);
  const planted = Object.values(gs.sides.P.plants);
  synthCheck(
    "engine plants every species at the shared immature profile (" + IMMATURE_HP + " HP)",
    planted.length === 4 && planted.every((p) => p.hp === IMMATURE_HP && p.maxHp === IMMATURE_HP),
    planted.map((p) => p.species + " " + p.hp + "/" + p.maxHp).join(", ") || "nothing planted",
  );
  // (i-b) opponent-facing naming/rendering: for each growing stage,
  // every species shows the SAME emoji and a species-free log name.
  let namingOk = true;
  const namingDetail: string[] = [];
  for (const age of [5, 30, 60]) {
    const emojis = new Set<string>();
    for (const sp of ["snapper", "pod", "bramble", "coin"] as PlantId[]) {
      const p = barePlant("E", sp, 5, 3, age);
      emojis.add(plantEmoji(p));
      const nm = plantLogName(p);
      if (nm.includes(PLANTS[sp].name) || nm.includes(PLANTS[sp].icon)) {
        namingOk = false;
        namingDetail.push(sp + "@" + age + " named \"" + nm + "\"");
      }
    }
    if (emojis.size !== 1) {
      namingOk = false;
      namingDetail.push("age " + age + " emojis differ: " + [...emojis].join(" "));
    }
  }
  synthCheck("opponent sees one emoji per stage and no species name before maturity",
    namingOk, namingDetail.join("; ") || "seed 🫘 / sprout 🌱 / bud 🌷 for every species");
  // (ii) maturity carries growing damage over.
  const snap = planted.find((p) => p.species === "snapper");
  if (snap) {
    snap.age = 74;
    snap.hp = 10;
    snap.drops = 0; // no healing during the single transition tick
    gameTick(gs);
    synthCheck("a plant matures carrying its growing damage (10/30 → 20/40)",
      snap.maxHp === PLANTS.snapper.hp && snap.hp === PLANTS.snapper.hp - (IMMATURE_HP - 10),
      "after maturity: " + snap.hp + "/" + snap.maxHp);
  } else {
    synthCheck("a plant matures carrying its growing damage", false, "no snapper was planted");
  }
}
{
  Math.random = () => 0.99;
  const gs = freshGame();
  const stats = freshStats();
  const driver = STRATEGIES["pig-punish"]!.create("P", 0);
  gs.sides.P.coins = 100;
  gs.sides.P.plants[key(12, 3)] = barePlant("P", "snapper", 12, 3, 100);
  gs.sides.P.plants[key(12, 4)] = barePlant("P", "snapper", 12, 4, 100);
  const flowers = [
    barePlant("E", "coin", 3, 3, 30),
    barePlant("E", "coin", 3, 4, 30),
    barePlant("E", "coin", 4, 3, 30),
  ];
  for (const f of flowers) gs.sides.E.plants[key(f.r, f.c)] = f;
  driver.act(gs, stats);
  synthCheck("Pig Punish ignores a clump of IMMATURE plantings",
    stats.pigsLaunched === 0,
    "pigs launched: " + stats.pigsLaunched);
  for (const f of flowers) {
    f.age = 100;
    f.hp = PLANTS.coin.hp;
    f.maxHp = PLANTS.coin.hp;
  }
  gs.tick += 10; // past the driver's decision gap
  driver.act(gs, stats);
  synthCheck("Pig Punish launches once the same clump is MATURE",
    stats.pigsLaunched === 1,
    "pigs launched: " + stats.pigsLaunched);
}

/* ---------------- the matchups ---------------- */
const SAMPLES = 5;
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

const MATCHUPS: { p: string; e: string }[] = [
  { p: "sunflower-opener", e: "pig-punish" },
  { p: "sunflower-opener", e: "sunflower-opener" }, // mirror
  { p: "sunflower-opener", e: "baseline-ai" },      // control
];

console.log("Loadout matchups — " + SAMPLES + " samples per matchup, horizon " + HORIZON + " ticks");
console.log("The loadouts below are the shared library's own objects (client/src/library.ts):");
for (const lo of LOADOUTS) {
  const tacticNames = lo.tactics
    .map((ref) => {
      const t = TACTICS_BY_ID[ref.tactic];
      return (t ? t.name : ref.tactic) + (ref.note ? " (" + ref.note + ")" : "");
    })
    .join(" + ");
  const doctrineNames = lo.doctrine
    .map((d) => DOCTRINE_BY_ID[d]?.name ?? d)
    .join(", ");
  console.log("  Loadout: " + lo.name + " — " + lo.line);
  console.log("    opening: " + lo.opening.join(" "));
  console.log("    tactics: " + (tacticNames || "none"));
  if (lo.transitions.length) console.log("    transitions: " + lo.transitions.join(" "));
  if (doctrineNames) console.log("    doctrine: " + doctrineNames);
}
console.log("");

MATCHUPS.forEach((m, mi) => {
  const pDef = STRATEGIES[m.p]!;
  const eDef = STRATEGIES[m.e]!;
  const runs = Array.from({ length: SAMPLES }, (_, i) => runOnce(pDef, eDef, 31000 + mi * 1000 + i * 17));
  console.log("=== Loadout: " + pDef.loadout.name + " (P) vs Opponent loadout: " + eDef.loadout.name + " (E) ===");
  runs.forEach((r, i) => {
    console.log(
      "  sample " + (i + 1) + ": " +
      (r.winner === "unfinished"
        ? "unfinished at horizon — barns P " + r.pBarn + " / E " + r.eBarn
        : r.winner + " wins") +
      " · " + r.endTick + " ticks · barns P " + r.pBarn + " / E " + r.eBarn +
      " · thirst deaths P " + r.stats.P.thirstDeaths + " / E " + r.stats.E.thirstDeaths,
    );
  });
  const pWins = runs.filter((r) => r.winner === pDef.loadout.name).length;
  const eWins = runs.filter((r) => r.winner === eDef.loadout.name).length;
  const draws = runs.filter((r) => r.winner === "draw").length;
  const openRuns = runs.filter((r) => r.winner === "unfinished").length;
  console.log(
    "  RESULT: " + pDef.loadout.name + " " + pWins + "W · " + eDef.loadout.name + " " + eWins + "W" +
    (draws ? " · " + draws + " draws" : "") + (openRuns ? " · " + openRuns + " unfinished" : "") +
    " | avg length " + mean(runs.map((r) => r.endTick)).toFixed(0) + " ticks" +
    " | avg final barns P " + mean(runs.map((r) => r.pBarn)).toFixed(0) + " / E " + mean(runs.map((r) => r.eBarn)).toFixed(0),
  );
  for (const [label, side] of [[pDef.loadout.name + " (P)", "P"], [eDef.loadout.name + " (E)", "E"]] as const) {
    const ss = runs.map((r) => r.stats[side]);
    const gens = ss.flatMap((s) => s.coinGens);
    const hunters = sum(ss.map((s) => s.huntersLaunched));
    const hValue = sum(ss.map((s) => s.hunterKillValue));
    const pigs = sum(ss.map((s) => s.pigsLaunched));
    const pValue = sum(ss.map((s) => s.pigKillValue));
    const hardFail = gens.filter((g) => g < PLANTS.coin.cost).length;
    const good = gens.filter((g) => g > 2 * PLANTS.coin.cost).length;
    console.log(
      "  " + label + ": Coinflowers " + gens.length + " planted, lifetime generation avg " +
      (gens.length ? mean(gens).toFixed(1) : "—") + " (cost " + PLANTS.coin.cost + "; best " +
      (gens.length ? Math.max(...gens).toFixed(1) : "—") + ") — grades: " + hardFail + " hard fail (<1x), " +
      (gens.length - hardFail - good) + " okay (1-2x), " + good + " good (>2x)" +
      " | thirst deaths " + sum(ss.map((s) => s.thirstDeaths)) +
      " | farthest planting " + Math.max(0, ...ss.map((s) => s.maxPlantBarnDist)) + " tiles from barn",
    );
    if (hunters > 0) {
      console.log(
        "    hunters: " + hunters + " launched (🪙 " + hunters * ANIMALS.chicken.cost + "), " +
        sum(ss.map((s) => s.hunterKills)) + " plantings eaten worth 🪙 " + hValue +
        " → ROI " + (hValue / (hunters * ANIMALS.chicken.cost)).toFixed(2) + "x",
      );
    }
    if (pigs > 0) {
      console.log(
        "    pigs: " + pigs + " launched (🪙 " + pigs * ANIMALS.pig.cost + "), trample credited with " +
        sum(ss.map((s) => s.pigKills)) + " plant kills worth 🪙 " + pValue +
        " → value/cost " + (pValue / (pigs * ANIMALS.pig.cost)).toFixed(2) + "x (barn damage not counted)",
      );
    }
  }
  console.log("");
});

/* ---------------- Economy Placement verdict ---------------- */
console.log("=== Economy Placement doctrine — assertion over all runs ===");
console.log(
  "  Coinflower plantings checked: " + coinPlantingsChecked +
  " · violations: " + coinViolations.length,
);
for (const v of coinViolations) console.log("  VIOLATION: " + v);
console.log(
  coinViolations.length === 0
    ? "  ALL COINFLOWERS IN DOCTRINE SPOTS — inside watering range, on the plot the Plot Selection formula (Soil First, adopted) ranked best at planting time."
    : "  ECONOMY PLACEMENT FAILED — " + coinViolations.length + " Coinflower(s) outside the doctrine zones.",
);
if (coinViolations.length > 0) process.exit(1);

/* ---------------- Mystery verdict ---------------- */
console.log("");
console.log("=== Mystery — no information leaks before maturity, in any channel ===");
console.log(
  "  Opponent-facing log entries naming a species at a tile, checked: " + mysteryEntriesChecked +
  " · violations: " + mysteryViolations.length +
  " · synthetic checks failed: " + synthFailures.length,
);
for (const v of mysteryViolations) console.log("  VIOLATION: " + v);
for (const v of synthFailures) console.log("  VIOLATION: " + v);
console.log(
  mysteryViolations.length === 0 && synthFailures.length === 0
    ? "  NO LEAKS — growing plants are identical in stats, timing, rendering, text, and AI inputs."
    : "  MYSTERY FAILED — immature plant information leaked.",
);
if (mysteryViolations.length > 0 || synthFailures.length > 0) process.exit(1);
