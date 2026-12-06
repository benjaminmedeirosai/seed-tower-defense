// Strategy sim for Seed Tower Defense — fixed action queues, swap test.
//
// Where sim/balance.ts checks duels, this checks STRATEGY: both sides run
// the same fixed queue of actions (plant a set of seeds, launch a set of
// animals, repeat) against each other for a long fixed horizon, and the
// net final state is measured — the game is NOT played to completion.
//
// The centerpiece is the swap test for the Coinflower (~140-tick payback
// target): run the base queue against its identical self, then run it
// again with seed #3 swapped to a Coinflower and compare. Every Coinflower
// tracks its lifetime coins generated (Plant.coinsGen in the engine) and
// is graded on death or at the horizon:
//   generated < 1x cost (10)  -> HARD FAIL
//   1x .. 2x                  -> OKAY
//   > 2x                      -> GOOD
//
// Run with: bun sim/strategy.ts

import {
  PLANTS, ROWS, freshGame, gameTick, key, orderSeed, pickEconomyTile, spawnAnimal,
  type AnimalId, type GameState, type PlantId, type SideId,
} from "../client/src/game";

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

/* ---------------- fixed queues ---------------- */
type QSeed = { kind: "seed"; species: PlantId };
type QAnimal = { kind: "animal"; species: AnimalId };
type QAction = QSeed | QAnimal;

/** Seed set of size n: first third Brambles, second third Snappers, last
 *  third Pod Shooters (n=6 is Ben's example: 2 thorns, 2 snappers, 2 pods).
 *  After every 3 seeds an animal launches: chicken, then pig, then goat. */
function buildQueue(seedCount: number, swapCoinAt: number | null): QAction[] {
  const third = Math.floor(seedCount / 3);
  const seeds: PlantId[] = [
    ...Array<PlantId>(third).fill("bramble"),
    ...Array<PlantId>(third).fill("snapper"),
    ...Array<PlantId>(seedCount - 2 * third).fill("pod"),
  ];
  if (swapCoinAt !== null && seeds[swapCoinAt]) seeds[swapCoinAt] = "coin";
  const animals: AnimalId[] = ["chicken", "pig", "goat"];
  const q: QAction[] = [];
  seeds.forEach((species, i) => {
    q.push({ kind: "seed", species });
    if ((i + 1) % 3 === 0) {
      const a = animals[Math.floor(i / 3)];
      if (a) q.push({ kind: "animal", species: a });
    }
  });
  return q;
}

/** Planting zones (player rows; mirrored for the enemy). A queue step says
 *  "a bramble, front-ish" and the sim picks the first free tile in the
 *  zone — plants can die, so exact tiles are never pre-committed.
 *  (The coin entry is retained only as documentation of the old zone:
 *  Coinflowers no longer use it — they route through the Economy
 *  Placement doctrine in tryStep, like every other loadout.) */
const ZONES: Record<PlantId, number[]> = {
  bramble: [7, 8],
  snapper: [8, 9],
  pod: [9, 10],
  coin: [10, 11],
};
const COL_ORDER = [3, 4, 2, 5, 1, 6, 0, 7];

interface Executor {
  queue: QAction[];
  idx: number;
  nextTry: number;
  /** Tile of the swapped-in Coinflower seed job (player swap runs only). */
  coinKey: string | null;
  coinPlanted: boolean;
  coinGen: number;
  coinAlive: boolean;
}

const ACTION_GAP = 12; // ticks between queue steps — a deliberate pace

function tryStep(gs: GameState, side: SideId, ex: Executor, rot: number): void {
  const action = ex.queue[ex.idx];
  if (!action) return;
  if (action.kind === "animal") {
    if (spawnAnimal(gs, side, action.species, false)) {
      ex.idx++;
      ex.nextTry = gs.tick + ACTION_GAP;
    }
    return;
  }
  // Coinflowers route through the Economy Placement doctrine (the
  // shared pickEconomyTile: barn flanks first, then back rows) — the
  // same placement every AI/loadout uses, never the generic zone scan.
  // Zones full → hold and retry after the gap, like any blocked step.
  if (action.species === "coin") {
    const spot = pickEconomyTile(gs, side);
    if (spot && orderSeed(gs, side, "coin", spot.r, spot.c, false)) {
      if (side === "P" && ex.coinKey === null) ex.coinKey = key(spot.r, spot.c);
      ex.idx++;
    }
    ex.nextTry = gs.tick + ACTION_GAP;
    return;
  }
  // seed: scan the species' zone (rows mirrored for E), columns rotated
  // per run so samples place slightly differently.
  const rows = ZONES[action.species].map((r) => (side === "P" ? r : ROWS - 1 - r));
  const cols = COL_ORDER.map((_, i) => COL_ORDER[(i + rot) % COL_ORDER.length]!);
  for (const r of rows) {
    for (const c of cols) {
      if (orderSeed(gs, side, action.species, r, c, false)) {
        if (side === "P" && action.species === "coin" && ex.coinKey === null) {
          ex.coinKey = key(r, c);
        }
        ex.idx++;
        ex.nextTry = gs.tick + ACTION_GAP;
        return;
      }
    }
  }
  // zone full or unaffordable: retry after the gap
  ex.nextTry = gs.tick + ACTION_GAP;
}

/* ---------------- one run ---------------- */
const HORIZON = 600; // ticks — long enough for a
                     // Coinflower to pay back 2-3x if it survives

interface RunResult {
  endTick: number;
  gameOver: boolean;
  pBarn: number; eBarn: number;
  pCoins: number; eCoins: number;
  pPlants: number; ePlants: number;
  pAnimals: number; eAnimals: number;
  pScore: number; eScore: number;
  coinGen: number | null;   // swapped Coinflower's lifetime generation
  coinAlive: boolean | null;
  pActions: number;         // queue steps the player side actually executed
  queueLen: number;
}

function netScore(barn: number, coins: number, plants: number): number {
  return Math.round(barn) + Math.floor(coins) + plants * PLANTS.bramble.cost;
}

function runOnce(seedCount: number, swap: boolean, seed: number): RunResult {
  Math.random = mulberry32(seed);
  const gs = freshGame();
  const mk = (swapSide: boolean): Executor => ({
    queue: buildQueue(seedCount, swapSide ? 2 : null),
    idx: 0, nextTry: 0, coinKey: null, coinPlanted: false, coinGen: 0, coinAlive: false,
  });
  const exP = mk(swap);
  const exE = mk(false);
  const rot = seed % COL_ORDER.length;

  while (gs.tick < HORIZON && !gs.gameOver) {
    if (gs.tick >= exP.nextTry) tryStep(gs, "P", exP, rot);
    if (gs.tick >= exE.nextTry) tryStep(gs, "E", exE, rot);
    gameTick(gs);
    // Neutralise the built-in mimic/random AI: both sides are scripted
    // here, so the AI must never add actions of its own.
    gs.aiTimer = 0;
    gs.aiMirror.length = 0;
    // Track the swapped Coinflower's lifetime generation, even past death.
    if (exP.coinKey) {
      const p = gs.sides.P.plants[exP.coinKey];
      if (p) {
        exP.coinPlanted = true;
        exP.coinGen = p.coinsGen ?? 0;
        exP.coinAlive = true;
      } else if (exP.coinPlanted) {
        exP.coinAlive = false;
      }
    }
  }
  const P = gs.sides.P;
  const E = gs.sides.E;
  const pPlants = Object.keys(P.plants).length;
  const ePlants = Object.keys(E.plants).length;
  return {
    endTick: gs.tick,
    gameOver: gs.gameOver,
    pBarn: Math.max(0, Math.round(P.barnHP)),
    eBarn: Math.max(0, Math.round(E.barnHP)),
    pCoins: Math.floor(P.coins),
    eCoins: Math.floor(E.coins),
    pPlants, ePlants,
    pAnimals: P.animals.length,
    eAnimals: E.animals.length,
    pScore: netScore(P.barnHP, P.coins, pPlants),
    eScore: netScore(E.barnHP, E.coins, ePlants),
    coinGen: swap ? exP.coinGen : null,
    coinAlive: swap ? exP.coinPlanted && exP.coinAlive : null,
    pActions: exP.idx,
    queueLen: exP.queue.length,
  };
}

/* ---------------- grading ---------------- */
export type CoinGrade = "HARD FAIL" | "OKAY" | "GOOD";
export function gradeCoin(generated: number, cost: number = PLANTS.coin.cost): CoinGrade {
  if (generated < cost) return "HARD FAIL";
  if (generated <= 2 * cost) return "OKAY";
  return "GOOD";
}

/* ---------------- experiment ---------------- */
const SAMPLES = 5;
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

console.log("Strategy sim — fixed queues, mirror match, horizon " + HORIZON + " ticks, " + SAMPLES + " samples per configuration");
console.log("Net score = barn HP + coins + 10 per living plant. Coinflower cost " + PLANTS.coin.cost +
  " — grades: <" + PLANTS.coin.cost + " generated HARD FAIL, " + PLANTS.coin.cost + "-" + 2 * PLANTS.coin.cost + " OKAY, >" + 2 * PLANTS.coin.cost + " GOOD\n");

for (const seedCount of [3, 6, 9]) {
  // Paired samples: baseline and swap share each sample's RNG seed, so the
  // only difference within a pair is the swapped seed itself.
  const base = Array.from({ length: SAMPLES }, (_, i) => runOnce(seedCount, false, 10000 + seedCount * 100 + i));
  const swap = Array.from({ length: SAMPLES }, (_, i) => runOnce(seedCount, true, 10000 + seedCount * 100 + i));

  console.log("=== " + seedCount + "-seed sets (queue: " +
    buildQueue(seedCount, null).map((a) => (a.kind === "seed" ? PLANTS[a.species].name : a.species)).join(", ") + ") ===");
  console.log("  BASELINE (mirror vs itself): P score avg " + mean(base.map((r) => r.pScore)).toFixed(0) +
    " vs E " + mean(base.map((r) => r.eScore)).toFixed(0) +
    " | barn P " + mean(base.map((r) => r.pBarn)).toFixed(0) + "/E " + mean(base.map((r) => r.eBarn)).toFixed(0) +
    " | plants P " + mean(base.map((r) => r.pPlants)).toFixed(1) + "/E " + mean(base.map((r) => r.ePlants)).toFixed(1) +
    " | coins P " + mean(base.map((r) => r.pCoins)).toFixed(0) + "/E " + mean(base.map((r) => r.eCoins)).toFixed(0));
  console.log("  SWAP (P seed #3 -> Coinflower): P score avg " + mean(swap.map((r) => r.pScore)).toFixed(0) +
    " vs E " + mean(swap.map((r) => r.eScore)).toFixed(0) +
    " | barn P " + mean(swap.map((r) => r.pBarn)).toFixed(0) + "/E " + mean(swap.map((r) => r.eBarn)).toFixed(0) +
    " | plants P " + mean(swap.map((r) => r.pPlants)).toFixed(1) + "/E " + mean(swap.map((r) => r.ePlants)).toFixed(1) +
    " | coins P " + mean(swap.map((r) => r.pCoins)).toFixed(0) + "/E " + mean(swap.map((r) => r.eCoins)).toFixed(0));
  const gens = swap.map((r) => r.coinGen ?? 0);
  const grades = gens.map((g) => gradeCoin(g));
  console.log("  COINFLOWER per sample: " + swap.map((r, i) =>
    (gens[i] ?? 0).toFixed(1) + " coins (" + (r.coinAlive ? "alive" : "died") + ", " + grades[i] + ")").join(" · "));
  console.log("  COINFLOWER avg generated " + mean(gens).toFixed(1) + " = " + (mean(gens) / PLANTS.coin.cost).toFixed(2) +
    "x cost | grades: " + grades.filter((g) => g === "HARD FAIL").length + " hard fail, " +
    grades.filter((g) => g === "OKAY").length + " okay, " + grades.filter((g) => g === "GOOD").length + " good" +
    " | survived " + swap.filter((r) => r.coinAlive).length + "/" + SAMPLES);
  console.log("  NET EFFECT of swap on P score: " +
    (mean(swap.map((r) => r.pScore)) - mean(base.map((r) => r.pScore))).toFixed(0) + " points vs baseline" +
    " | queue executed: baseline " + mean(base.map((r) => r.pActions)).toFixed(1) + "/" + (base[0]?.queueLen ?? 0) +
    " steps, swap " + mean(swap.map((r) => r.pActions)).toFixed(1) + "/" + (swap[0]?.queueLen ?? 0) + "\n");
}
