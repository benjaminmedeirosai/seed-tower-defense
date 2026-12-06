// Orthogonal movement + deterministic routes for Seed Tower Defense.
//
// The player caught an animal moving DIAGONALLY — in a game whose
// every distance rule (the retaliation detour budget, hunt windows,
// watering ranges) is Manhattan math, a diagonal step is a unit
// moving at √2 speed through a system balanced for 1. The hunt found
// three diagonal sources, all fixed:
//
//  1. THE WANDER DRIFT (engine): a wandering animal advanced one row
//     AND slid one column in the same step — a true diagonal. Fixed
//     by removing wandering entirely: animals walk their drawn route
//     deterministically, and deviation happens only through the
//     retaliation rules.
//  2. THE ROUTE PLANNER (engine): bfsRoute was an 8-directional BFS,
//     so hunt/pressure/punish routes contained diagonal legs — and
//     the Seed Attack timing gate priced travel as route steps ×
//     cadence, under-counting every diagonal leg (1 BFS step = 2
//     real steps). bfsRoute is 4-directional now.
//  3. THE GLIDE (rendering, App.tsx): unit glides interpolated in a
//     straight line between tiles, so any two-axis displacement in
//     one tick (a fast farmer banking two steps) DREW as a diagonal.
//     Glides now walk a Manhattan L, rows first, like the engine.
//
// This suite is the STANDING ASSERTION the fix ships with:
//  §1 across full games (every loadout, seeded RNG), no animal ever
//     changes both axes in one tick, no animal ever moves more than
//     one tile in a tick, and every route the engine hands an animal
//     (pathFull) is made of single orthogonal legs. Farmers — who
//     may bank more than one step in a tick at high Speed levels —
//     must never displace farther than their speed allows, and a
//     both-axes farmer displacement is only legal on a tick where
//     their speed banked ≥ 2 whole steps (each step single-axis by
//     construction in stepToward).
//  §2 a drawn route is followed EXACTLY, tile for tile, under
//     different RNG seeds (determinism: the trajectory is identical).
//  §3 LOOSE: when the drawn tiles run out, a barn-bound animal keeps
//     stepping in the final arrow's direction while that doesn't
//     take it farther from the barn, then homes and bites the barn.
//  §4 the price/order/cap pins this change ships: Chicken 🪙 30 /
//     Goat 🪙 40 / Pig 🪙 50, spawn order Chicken, Goat, Pig, route
//     caps 8 / 12 / 16, and spawn derives the loose direction from
//     the route's final leg (orthogonalized row-first).
//
// Run with: bun sim/orthogonal.ts   (exit code 1 if any check fails)

import {
  ANIMALS, ANIMAL_IDS, farmerTilesPerTick, freshGame, gameTick, key, parseTileKey, setBarnRules, spawnAnimal,
  type GameState, type SideId,
} from "../client/src/game";
import { LOADOUTS } from "../client/src/library";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

/* ---------- §4 pins (cheap first, so a broken constant fails fast) ---------- */
check("prices: Chicken 🪙 30, Goat 🪙 40, Pig 🪙 50",
  ANIMALS.chicken.cost === 30 && ANIMALS.goat.cost === 40 && ANIMALS.pig.cost === 50,
  "chicken " + ANIMALS.chicken.cost + ", goat " + ANIMALS.goat.cost + ", pig " + ANIMALS.pig.cost);
check("spawn order: Chicken, Goat, Pig",
  ANIMAL_IDS.join(",") === "chicken,goat,pig",
  ANIMAL_IDS.join(", "));
check("route caps: Chicken 8, Goat 12, Pig 16 tiles",
  ANIMALS.chicken.pathCap === 6 && ANIMALS.goat.pathCap === 9 && ANIMALS.pig.pathCap === 12,
  "chicken " + ANIMALS.chicken.pathCap + ", goat " + ANIMALS.goat.pathCap + ", pig " + ANIMALS.pig.pathCap + " (the player's tightened caps, 2026-12-05 — 6/9/12, down from 8/12/16)");
{
  Math.random = mulberry32(5);
  const gs = freshGame();
  gs.sides.P.coins = 500;
  spawnAnimal(gs, "P", "goat", true, undefined, { path: [key(7, 5), key(7, 4)] });
  const a = gs.sides.P.animals[0]!;
  check("loose direction: derived from the route's final leg (west)",
    a.looseDir?.dr === 0 && a.looseDir?.dc === -1,
    "looseDir " + JSON.stringify(a.looseDir));
  const gs2 = freshGame();
  gs2.sides.P.coins = 500;
  spawnAnimal(gs2, "P", "goat", true, undefined, { path: [key(5, 5), key(4, 4)] });
  const a2 = gs2.sides.P.animals[0]!;
  check("loose direction: a diagonal final leg (old-save drawing) orthogonalizes row-first",
    a2.looseDir?.dr === -1 && a2.looseDir?.dc === 0,
    "looseDir " + JSON.stringify(a2.looseDir));
}

/* ---------- §2 determinism: the drawn route is walked tile for tile ---------- */
function walkFixture(seed: number): { visited: string[]; barnHP: number } {
  Math.random = mulberry32(seed);
  const gs = freshGame();
  gs.sides.P.coins = 500;
  gs.sides.E.coins = 0;
  const path = [key(9, 3), key(8, 3), key(8, 4), key(8, 5), key(7, 5)];
  spawnAnimal(gs, "P", "chicken", true, undefined, { path });
  const visited: string[] = [path[0]!];
  let last = path[0]!;
  for (let i = 0; i < 300 && !gs.gameOver; i++) {
    gs.sides.E.plants = {};
    gs.sides.E.animals = [];
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = [];
    const a = gs.sides.P.animals[0];
    if (!a) break;
    const k = key(a.r, a.c);
    if (k !== last) {
      visited.push(k);
      last = k;
    }
    if (gs.sides.E.barnHP < 200) break;
  }
  return { visited, barnHP: gs.sides.E.barnHP };
}
{
  const runA = walkFixture(11);
  const runB = walkFixture(999);
  const drawn = [key(9, 3), key(8, 3), key(8, 4), key(8, 5), key(7, 5)];
  const prefix = runA.visited.slice(0, drawn.length);
  check("determinism: the chicken walks the drawn route tile for tile, in order",
    JSON.stringify(prefix) === JSON.stringify(drawn),
    "visited " + runA.visited.slice(0, 8).join(" → "));
  check("determinism: the whole trajectory is identical under a different RNG seed",
    JSON.stringify(runA.visited) === JSON.stringify(runB.visited),
    "seed 11: " + runA.visited.length + " tiles, seed 999: " + runB.visited.length + " tiles");
  check("determinism: after the route, loose + homing still reaches and bites the barn",
    runA.barnHP < 200,
    "enemy barn HP " + runA.barnHP + " after the walk");
}

/* ---------- §3 loose: the final arrow's direction, then home ---------- */
{
  Math.random = mulberry32(7);
  const gs = freshGame();
  gs.sides.P.coins = 500;
  gs.sides.E.coins = 0;
  // Route: four tiles out of the barn's front door, ending heading
  // WEST at (7,4). (Front-door recalibration, 2026-12-05: the
  // original two-tile route started mid-field at (7,5) — launches
  // now exit through the front doors, so the route starts at the
  // door (8,4) and reaches the same westward ending.) Loose should
  // carry it one more tile west to (7,3) — same distance to the
  // barn — and no farther (west of the barn's columns only gets
  // farther away), then it homes up column 3 and bites the barn.
  spawnAnimal(gs, "P", "goat", true, undefined, { path: [key(8, 4), key(8, 5), key(7, 5), key(7, 4)] });
  const visited: string[] = [key(8, 4)];
  let last = key(8, 4);
  for (let i = 0; i < 300 && !gs.gameOver; i++) {
    gs.sides.E.plants = {};
    gs.sides.E.animals = [];
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = [];
    const a = gs.sides.P.animals[0];
    if (!a) break;
    const k = key(a.r, a.c);
    if (k !== last) {
      visited.push(k);
      last = k;
    }
    if (gs.sides.E.barnHP < 200) break;
  }
  const i4 = visited.indexOf(key(7, 4));
  const i3 = visited.indexOf(key(7, 3));
  check("loose: after the route ends heading west, the animal steps west once more (7,4 → 7,3)",
    i4 >= 0 && i3 === i4 + 1,
    "visited " + visited.slice(0, 8).join(" → "));
  check("loose: it does NOT keep walking west away from the barn (no 7,2 / 7,1 on the way)",
    !visited.slice(0, Math.max(i3, 0) + 3).includes(key(7, 2)),
    "visited " + visited.slice(0, 8).join(" → "));
  check("loose: then it homes and bites the barn",
    gs.sides.E.barnHP < 200,
    "enemy barn HP " + gs.sides.E.barnHP);
}

/* ---------- §1 full games: no diagonal step, ever ---------- */
{
  let animalSteps = 0;
  let farmerSteps = 0;
  let diagAnimal = "";
  let diagFarmer = "";
  let overAnimal = "";
  let overFarmer = "";
  let badLeg = "";
  let games = 0;
  let ticksTotal = 0;
  for (const lo of LOADOUTS) {
    for (const seed of [3, 17, 42]) {
      Math.random = mulberry32(seed * 1000 + lo.id.length);
      const gs: GameState = freshGame(lo.id);
      // The player's side fields animals too — hand-launched by a
      // scripted spammer in the tick loop below (player-side
      // autoplay is retired; it used to do this job) — so both
      // sides' movement is exercised.
      const pos = new Map<string, { r: number; c: number }>();
      const seenAnimals = new Set<string>();
      games++;
      for (let t = 0; t < 1500 && !gs.gameOver; t++) {
        // The scripted player: a Chicken down the bottom lane
        // whenever one is affordable and none is out.
        if (t % 5 === 0 && gs.sides.P.coins >= ANIMALS.chicken.cost && gs.sides.P.animals.length === 0) {
          spawnAnimal(gs, "P", "chicken", true, undefined, {});
        }
        gameTick(gs);
        ticksTotal++;
        for (const sideId of ["P", "E"] as SideId[]) {
          const s = gs.sides[sideId];
          for (const a of s.animals) {
            const uk = "a" + sideId + a.id;
            if (!seenAnimals.has(uk)) {
              seenAnimals.add(uk);
              // The route it was handed: every leg a single
              // orthogonal step (bfsRoute / lane / drawn routes).
              for (let i = 1; i < a.pathFull.length; i++) {
                const p0 = parseTileKey(a.pathFull[i - 1]!);
                const p1 = parseTileKey(a.pathFull[i]!);
                if (Math.abs(p1.r - p0.r) + Math.abs(p1.c - p0.c) !== 1 && !badLeg) {
                  badLeg = lo.id + " seed " + seed + ": route leg " + a.pathFull[i - 1] + " → " + a.pathFull[i];
                }
              }
            }
            const prev = pos.get(uk);
            if (prev) {
              const dr = a.r - prev.r;
              const dc = a.c - prev.c;
              if (dr !== 0 || dc !== 0) animalSteps++;
              if (dr !== 0 && dc !== 0 && !diagAnimal) {
                diagAnimal = lo.id + " seed " + seed + " tick " + gs.tick + ": " + a.species +
                  " (" + prev.r + "," + prev.c + ") → (" + a.r + "," + a.c + ")";
              }
              if (Math.abs(dr) + Math.abs(dc) > 1 && !overAnimal) {
                overAnimal = lo.id + " seed " + seed + " tick " + gs.tick + ": " + a.species +
                  " moved " + (Math.abs(dr) + Math.abs(dc)) + " tiles in one tick";
              }
            }
            pos.set(uk, { r: a.r, c: a.c });
          }
          for (const f of s.farmers) {
            const uk = "f" + sideId + f.id;
            const prev = pos.get(uk);
            if (prev) {
              const dr = f.r - prev.r;
              const dc = f.c - prev.c;
              if (dr !== 0 || dc !== 0) farmerSteps++;
              const maxSteps = Math.max(1, Math.ceil(farmerTilesPerTick(s)));
              if (Math.abs(dr) + Math.abs(dc) > maxSteps && !overFarmer) {
                overFarmer = lo.id + " seed " + seed + " tick " + gs.tick + ": farmer displaced " +
                  (Math.abs(dr) + Math.abs(dc)) + " tiles with speed for " + maxSteps;
              }
              if (dr !== 0 && dc !== 0 && maxSteps < 2 && !diagFarmer) {
                diagFarmer = lo.id + " seed " + seed + " tick " + gs.tick + ": farmer (" +
                  prev.r + "," + prev.c + ") → (" + f.r + "," + f.c + ") on a single-step tick";
              }
            }
            pos.set(uk, { r: f.r, c: f.c });
          }
        }
      }
    }
  }
  check("full games: no animal ever changes both axes in one tick (no diagonal step)",
    diagAnimal === "",
    diagAnimal || games + " games, " + ticksTotal + " ticks, " + animalSteps + " animal steps observed");
  check("full games: no animal ever moves more than one tile in a tick",
    overAnimal === "",
    overAnimal || animalSteps + " animal steps observed");
  check("full games: every engine route is made of single orthogonal legs",
    badLeg === "",
    badLeg || "all pathFull legs checked at spawn");
  check("full games: farmers never displace farther than their speed allows",
    overFarmer === "",
    overFarmer || farmerSteps + " farmer steps observed");
  check("full games: a farmer changes both axes only on a tick that banked ≥ 2 steps",
    diagFarmer === "",
    diagFarmer || farmerSteps + " farmer steps observed");
}

console.log(failures === 0 ? "\nALL ORTHOGONAL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
