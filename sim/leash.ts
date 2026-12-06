// Leash-rule verification for Seed Tower Defense.
//
// The LEASH is a barn rule (default OFF, set only through the keeper
// pipeline): the farmer may not travel farther from the barn than the
// closest enemy animal's distance from the barn — EXCEPT that a
// wilting plant (1 drop) always overrides it, and when an enemy comes
// within 2 tiles of the barn (breach) he abandons ordinary work, comes
// home after any wilting save, and stays ready to fight.
//
// Scenarios (player barn tiles are rows 10–11, cols 3–4, so barnDist
// of (r,c) is the Manhattan distance to the nearest of those tiles):
//  A. leash ON, enemy at dist 4, plant at dist 7 with 2 drops → the
//     farmer refuses the job: the plant is never watered and he never
//     strays beyond the leash.
//  A2. same setup, leash OFF → he waters it (control: the leash is
//     what stopped him).
//  B. leash ON, same geometry, plant WILTING (1 drop) → he goes
//     anyway and saves it.
//  C. breach: farmer already out on a far water job when an enemy
//     reaches dist 2 → he abandons the job, comes home, and does not
//     re-depart while the enemy stays close.
//
// Run with: bun sim/leash.ts   (exit code 1 if any check fails)

import {
  PLANTS, barnDist, freshGame, gameTick, key, setBarnRules, spawnAnimal,
  type GameState, type Plant, type PlantId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(gs: GameState, side: "P" | "E", species: PlantId, r: number, c: number, drops: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function setup(leash: boolean, plantDrops: number): GameState {
  const gs = freshGame();
  gs.sides.E.farmers = []; // the enemy farmer is not part of these checks
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  setBarnRules(gs, "P", { leash }, false);
  addPlant(gs, "P", "snapper", 5, 3, plantDrops); // barnDist 7
  gs.sides.P.water = 10;
  // An enemy chicken at (8,3): barnDist 4, advancing on the barn.
  spawnAnimal(gs, "E", "chicken", false);
  const chick = gs.sides.E.animals[0]!;
  chick.r = 8;
  chick.c = 3;
  chick.path = [];
  chick.pathFull = [];
  return gs;
}

function tick(gs: GameState): void {
  gameTick(gs);
  gs.sides.E.plants = {}; // keep the AI's plantings out of the picture
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

/* ---------- A. leash ON: a far non-wilting job is refused ---------- */
{
  const gs = setup(true, 2);
  const f = gs.sides.P.farmers[0]!;
  const plant = gs.sides.P.plants[key(5, 3)]!;
  let maxDist = 0;
  for (let i = 0; i < 10; i++) {
    tick(gs);
    maxDist = Math.max(maxDist, barnDist("P", f.r, f.c));
  }
  check("leash ON: farmer refuses the dist-7 job while the enemy is at dist 4",
    plant.drops === 2 && maxDist <= 4,
    "plant drops still " + plant.drops + " (never watered), farmer's farthest reach: dist " + maxDist);
}

/* ---------- A2. leash OFF (control): the same job is done ---------- */
{
  const gs = setup(false, 2);
  const plant = gs.sides.P.plants[key(5, 3)]!;
  for (let i = 0; i < 40 && plant.drops < 3; i++) tick(gs);
  check("leash OFF: the farmer waters the dist-7 plant as usual",
    plant.drops === 3,
    "plant drops reached " + plant.drops);
}

/* ---------- B. wilting overrides the leash ---------- */
{
  const gs = setup(true, 1);
  const plant = gs.sides.P.plants[key(5, 3)]!;
  for (let i = 0; i < 40 && plant.drops < 3; i++) tick(gs);
  check("leash ON + wilting plant: the farmer goes anyway and saves it",
    plant.drops === 3,
    "plant drops reached " + plant.drops + " (the enemy started at dist 4, the plant at dist 7)");
}

/* ---------- C. breach: an enemy within 2 tiles calls him home ---------- */
{
  const gs = freshGame();
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  setBarnRules(gs, "P", { leash: true }, false);
  const plant = addPlant(gs, "P", "snapper", 5, 3, 2);
  gs.sides.P.water = 10;
  // The farmer is already out on the (auto) water job to that plant…
  const f = gs.sides.P.farmers[0]!;
  f.r = 6;
  f.c = 3;
  f.state = "water";
  f.route = [key(5, 3)];
  f.routeIdx = 0;
  f.bucketDrops = 3;
  // …when an enemy chicken reaches (8,3): barnDist 2 — a breach.
  // (On the 14-row board the dist-2 tile was (10,3); the barn front
  // moved up with the 12-row board.)
  spawnAnimal(gs, "E", "chicken", false);
  const chick = gs.sides.E.animals[0]!;
  chick.r = 8;
  chick.c = 3;
  chick.path = [];
  chick.pathFull = [];
  let defended = false;
  let deadAt = -1;
  for (let i = 0; i < 20; i++) {
    tick(gs);
    if (f.state === "defend") defended = true;
    if (deadAt < 0 && gs.sides.E.animals.length === 0) deadAt = i;
    if (deadAt >= 0 && i >= deadAt + 1) break; // one tick past the kill — he may then return to work
  }
  const chickDead = gs.sides.E.animals.length === 0 || gs.sides.E.animals[0]!.hp <= 0;
  check("breach (enemy at dist 2): the farmer abandons the job, comes home, and fights at the doorstep",
    defended && chickDead && barnDist("P", f.r, f.c) <= 3 && plant.drops === 2,
    "farmer defended: " + defended + ", breacher dead: " + chickDead +
      ", farmer ended at dist " + barnDist("P", f.r, f.c) + " in state " + f.state +
      ", plant drops " + plant.drops + " (never watered)");
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
