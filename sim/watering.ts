// Watering-capacity sim for Seed Tower Defense.
//
// Compare the pump's analytic supply cap with the farmer's measured
// delivery cap for mature Snappers at three distances. Delivery must
// sustain the garden without thirst deaths while using at most 75% of
// the farmer's time for watering, leaving time for his other jobs.
// Run with: bun sim/watering.ts   (exit code 1 if any check fails)

import {
  COLS, PLANTS, ROWS, barnDoor, bucketCap, farmerTicksPerTile, freshGame, gameTick,
  gateStandingAt, isBarnTile, key, pumpRate,
  type GameState, type Plant,
} from "../client/src/game";

// Deterministic, same convention as the other suites.
Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

const HORIZON = 3600; // 30 full Snapper drain cycles
const WARMUP = 240; // busy fraction is measured after the garden settles
/** The farmer's time budget for watering: at most three-quarters. The
 *  remaining quarter is reserved for seed delivery, barn repair, and
 *  barn defense — episodic duties that borrow his legs the same way. */
const WATER_SHARE = 3 / 4;
const DOOR = barnDoor("P");

/* ---------------- supply cap (analytic) ---------------- */

function supplyCap(pumpLvl: number): number {
  const probe = freshGame().sides.P;
  probe.upg.pump = pumpLvl;
  return pumpRate(probe) * PLANTS.snapper.drain; // rate ÷ (1/drain)
}

/* ---------------- delivery runs (simulated) ---------------- */

function clusterTiles(n: number, centerR: number, centerC: number): { r: number; c: number }[] {
  const all: { r: number; c: number; dC: number; dD: number }[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      // A standing gate tile can never hold a plant (2026-12-05, the
      // white picket gate) — the fixture must not stage one there.
      if (gateStandingAt(freshGame(), r, c)) continue;
      all.push({
        r, c,
        dC: Math.abs(r - centerR) + Math.abs(c - centerC),
        dD: Math.abs(r - DOOR.r) + Math.abs(c - DOOR.c),
      });
    }
  }
  all.sort((a, b) => a.dC - b.dC || a.dD - b.dD);
  return all.slice(0, n).map(({ r, c }) => ({ r, c }));
}

interface Levels { pump: number; speed: number; bucket: number; tank: number }

interface RunResult { deaths: number; busy: number }

/** One garden run: N mature Snappers clustered ~`dist` tiles from the
 *  barn door, one farmer at the given upgrade levels, full tank to
 *  start. Returns thirst deaths (plants can only die of thirst here)
 *  and the farmer's watering-busy fraction after warmup — in this sim
 *  his "water" and "home" states are watering trips and the returns
 *  from them; there is nothing else for him to do. */
function runGarden(n: number, dist: number, lv: Levels): RunResult {
  const gs: GameState = freshGame();
  const P = gs.sides.P;
  P.upg.pump = lv.pump;
  P.upg.speed = lv.speed;
  P.upg.bucket = lv.bucket;
  P.upg.tank = lv.tank;
  P.tankCap = 3 + lv.tank;
  P.water = P.tankCap;
  gs.sides.E.farmers = [];
  const centerR = DOOR.r - dist;
  for (const t of clusterTiles(n, centerR, DOOR.c)) {
    const p: Plant = {
      side: "P", species: "snapper", r: t.r, c: t.c,
      hp: PLANTS.snapper.hp, maxHp: PLANTS.snapper.hp,
      drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
      lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
    };
    P.plants[key(t.r, t.c)] = p;
  }
  let busyTicks = 0;
  let countedTicks = 0;
  let deaths = 0;
  for (let t = 0; t < HORIZON; t++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = [];
    gs.sides.E.seedQueue = [];
    gs.aiTimer = 0;
    gs.aiMirror.length = 0;
    const alive = Object.keys(P.plants).length;
    if (alive < n) deaths = n - alive;
    if (t >= WARMUP) {
      countedTicks++;
      const f = P.farmers[0];
      if (f && (f.state === "water" || f.state === "home")) busyTicks++;
    }
    if (deaths > 0 && t >= WARMUP) break; // failed on deaths; busy already measured
  }
  return { deaths, busy: countedTicks > 0 ? busyTicks / countedTicks : 0 };
}

/** Sustainable Snappers at this distance/levels: zero thirst
 *  deaths AND watering inside its share of the farmer's time. */
function deliveryCap(dist: number, lv: Levels): number {
  for (let n = 1; n <= 30; n++) {
    const r = runGarden(n, dist, lv);
    if (r.deaths > 0 || r.busy > WATER_SHARE) return n - 1;
  }
  return 30;
}

const BASE: Levels = { pump: 0, speed: 0, bucket: 0, tank: 0 };
const eq = (l: number): Levels => ({ pump: l, speed: l, bucket: l, tank: l });
const pumpOnly = (l: number): Levels => ({ pump: l, speed: 0, bucket: 0, tank: 0 });
const pairOnly = (l: number): Levels => ({ pump: 0, speed: l, bucket: l, tank: 0 });

/* ---------------- base caps ---------------- */
const supply0 = supplyCap(0);
console.log("Watering capacity — Snappers (1 drop / " +
  PLANTS.snapper.drain + " ticks). Base pump " + pumpRate(freshGame().sides.P) + " drops/tick, " +
  "base bucket " + bucketCap(freshGame().sides.P) + " drops, base farmer " +
  farmerTicksPerTile(freshGame().sides.P) + " ticks/tile." +
  "\nDelivery caps include the time reserve: watering may use at most " +
  Math.round(WATER_SHARE * 100) + "% of the farmer's time (the rest is seed delivery, repair, defense).\n");
console.log("SUPPLY CAP (production alone, location-free): " + supply0.toFixed(1) + " Snappers" +
  " · bramble-equivalents " + (pumpRate(freshGame().sides.P) * PLANTS.bramble.drain).toFixed(1) +
  " · coinflower-equivalents " + (pumpRate(freshGame().sides.P) * PLANTS.coin.drain).toFixed(1));

const capTight = deliveryCap(3, BASE);
const capMid = deliveryCap(5, BASE);
const capFar = deliveryCap(7, BASE);
console.log("DELIVERY CAP (one base farmer, reserve included, zero thirst deaths over " + HORIZON + " ticks):" +
  " ~3 tiles out: " + capTight + " · ~5 tiles: " + capMid + " · ~7 tiles: " + capFar + "\n");

check("base production supplies 10 Snappers", Math.abs(supply0 - 10) < 1e-9,
  "5 drops / 60s ÷ (1 drop / 120s) = " + supply0.toFixed(2));
check("delivery capacity falls with distance at base", capTight > capFar && capMid >= capFar,
  "tight " + capTight + " · mid " + capMid + " · far " + capFar);
check("timed bucket fills still sustain six mid-range Snappers with other-job time reserved",
  capMid >= 6, "delivery@5 at base: " + capMid + " Snappers");
check("mid delivery is the practical limit at base (at or under supply, same band)",
  capMid <= supply0 && supply0 - capMid <= 5,
  "supply " + supply0.toFixed(1) + " vs delivery@5 " + capMid);

/* ---------------- upgrade progression grid ---------------- */
console.log("\nUpgrade grid — sustainable Snappers (delivery, reserve incl.) vs supply cap:");
console.log("layout  config            delivery  supply  binds");
const grid: Record<string, { delivery: number; supply: number }> = {};
function gridRow(layout: string, dist: number, label: string, lv: Levels): { delivery: number; supply: number } {
  const delivery = deliveryCap(dist, lv);
  const supply = supplyCap(lv.pump);
  const binds = delivery < supply ? "delivery" : "production";
  console.log(
    layout.padEnd(7) + " " + label.padEnd(17) + " " + String(delivery).padStart(8) + "  " +
    supply.toFixed(1).padStart(6) + "  " + binds,
  );
  const row = { delivery, supply };
  grid[layout + "|" + label] = row;
  return row;
}

const LAYOUTS: [string, number][] = [["TIGHT", 3], ["MID", 5], ["FAR", 7]];
for (const [name, dist] of LAYOUTS) {
  for (let l = 0; l <= 3; l++) gridRow(name, dist, "equal Lv" + l, eq(l));
  for (let l = 1; l <= 3; l++) gridRow(name, dist, "pump-only Lv" + l, pumpOnly(l));
  for (let l = 1; l <= 3; l++) gridRow(name, dist, "pair-only Lv" + l, pairOnly(l));
}

console.log("");
for (let l = 1; l <= 3; l++) {
  const row = grid["MID|equal Lv" + l]!;
  check("MID equal Lv" + l + ": delivery binds at distance (one-bucket tank — the pump's refill latency is the constraint)",
    row.delivery < row.supply,
    "delivery " + row.delivery + " vs supply " + row.supply.toFixed(1));
}
for (let l = 2; l <= 3; l++) {
  const row = grid["FAR|equal Lv" + l]!;
  // Replanning from the field can now bring delivery within one plant
  // of supply. Pin the real limits rather than a mandatory two-plant gap.
  check("FAR equal Lv" + l + ": below supply and no better than the mid-range garden",
    row.delivery < row.supply && row.delivery <= grid["MID|equal Lv" + l]!.delivery,
    "delivery " + row.delivery + " vs supply " + row.supply.toFixed(1));
}
// At close range the slower Speed upgrade keeps delivery close to
// supply, but the base farmer cannot necessarily use all pump output.
for (let l = 0; l <= 3; l++) {
  const row = grid["TIGHT|equal Lv" + l]!;
  const mid = grid["MID|equal Lv" + l]!;
  check("TIGHT equal Lv" + l + ": supports at least as many plants as MID and stays within two of supply",
    row.delivery >= mid.delivery && row.delivery >= row.supply - 2,
    "delivery " + row.delivery + " vs supply " + row.supply.toFixed(1));
}
// TIGHT + pump-only, honestly encoded: a base farmer's legs have a
// physical ceiling, so a high-level pump alone out-produces ANY single
// unupgraded farmer — no tuning can change that without breaking the
// reserve. What "production-bound in the farmer's favor" means at
// tight range, and what these checks pin: (a) in every INVESTED line
// at TIGHT (equal levels, pair-only) production is the binding
// constraint — the checks above; (b) pump-only at TIGHT still
// delivers the full base-supply garden and clearly more than the FAR
// line — pump is never wasted at tight range the way it is far out.
// (Rescale note: halving plant thirst halved the trips per plant too,
// so the radius falloff is flatter than in the old 7-drop economy —
// the tight-vs-far pump-only gap is +2..+4 now, not +5..+6. The
// property pinned is the same: tight delivers the full base garden
// and beats the far line at every pump level, while FAR pump-only
// stays delivery-bound — checked below.)
// (Adjacency note, 2026-12-05: the farmer now serves every plant
// from the adjacent tile instead of standing on it, which shortens
// FAR trips proportionally more than TIGHT ones — the falloff
// flattened again. Measured pump-only gaps: +2/+2/+1 at Lv1/2/3.
// The pinned margin drops to +1: the property that matters — tight
// always delivers at least the full base garden and always beats
// the far line — is unchanged.)
for (let l = 1; l <= 3; l++) {
  const tight = grid["TIGHT|pump-only Lv" + l]!;
  const far = grid["FAR|pump-only Lv" + l]!;
  check("TIGHT pump-only Lv" + l + ": the farmer's favor — full base garden, above the FAR line",
    tight.delivery >= Math.floor(supply0) && tight.delivery >= far.delivery + 1,
    "tight " + tight.delivery + " vs far " + far.delivery + " (supply " + tight.supply.toFixed(1) + ")");
}
for (let l = 1; l <= 3; l++) {
  const row = grid["FAR|pump-only Lv" + l]!;
  check("FAR pump-only Lv" + l + ": delivery-bound (Pump outran both delivery lines)",
    row.delivery < row.supply - 1,
    "delivery " + row.delivery + " vs supply " + row.supply.toFixed(1));
}
{
  const m0 = grid["MID|equal Lv0"]!.delivery;
  const m1 = grid["MID|equal Lv1"]!.delivery;
  const m2 = grid["MID|equal Lv2"]!.delivery;
  check("capacity growth per level is meaningful but not runaway (MID, equal levels)",
    m1 > m0 && m2 > m1 && m1 <= m0 * 1.8 && m2 <= m1 * 1.8,
    "Lv0 " + m0 + " → Lv1 " + m1 + " → Lv2 " + m2);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
