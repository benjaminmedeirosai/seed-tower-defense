// Barn-aggro verification for Seed Tower Defense.
//
// The player's barn-defense model, pinned end to end:
//
//  A. SLAM MARKS: a Pig whose slam catches the barn (the slam is
//     aimed at a plant beside the barn; the barn is inside the same
//     trample radius) is MARKED by that hit — hitBarn is set by the
//     slam's barn half — and the defending farmer engages it.
//  B. MARKED IS MARKED: an animal that has hit the barn stays the
//     farmer's target until it dies. B1: a Chicken bites the barn
//     once, then moves off to chew a plant OUTSIDE the defense ring
//     — the farmer follows it out of the ring and kills it there.
//     B2 (control): a Chicken that never bit the barn chews the
//     same plant in peace — the farmer never fights it.
//  C. THE PASSING BITE: an animal routed PAST the enemy barn has a
//     real chance of stopping to bite it instead of walking on.
//     C1: with the roll forced low, a Chicken routed along the
//     barn's side stops and bites (and is marked). C2: with the
//     roll forced high, the same Chicken walks the whole route and
//     the barn is never touched. C3: over 120 seeded passes the
//     bite happens a real fraction of the time — neither never nor
//     always.
//
// Run with: bun sim/barn-aggro.ts   (exit code 1 if any check fails)

import {
  ANIMALS, PLANTS, dist, freshGame, gameTick, key,
  type Animal, type AnimalId, type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One engine tick with the Baseline AI kept out of the fixture:
 *  its timer is pinned and its mirror queue cleared, as in the lab's
 *  scripted runs. (The fixture animals are hand-placed; anything the
 *  AI improvised is pruned on the side it plays.) */
function tick(gs: GameState, pruneSide?: SideId): void {
  gameTick(gs);
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
  if (pruneSide) gs.sides[pruneSide].animals = [];
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number, hp?: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: hp ?? def.hp, maxHp: hp ?? def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function addAnimal(gs: GameState, side: SideId, species: AnimalId, r: number, c: number, path: string[] = []): Animal {
  const def = ANIMALS[species];
  const a: Animal = {
    id: gs.uid++, side, species,
    hp: def.hp, maxHp: def.hp,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: path.slice(), pathFull: path.slice(),
    attackMode: "enroute", barnTold: false,
  };
  gs.sides[side].animals.push(a);
  return a;
}

/** A tile-by-tile route through the given waypoints (row first). */
function routeThrough(start: [number, number], waypoints: [number, number][]): string[] {
  const out: string[] = [];
  let [r, c] = start;
  for (const [tr, tc] of waypoints) {
    while (r !== tr) { r += Math.sign(tr - r); out.push(key(r, c)); }
    while (c !== tc) { c += Math.sign(tc - c); out.push(key(r, c)); }
  }
  return out;
}

/* ---------------- A. A slam that hits the barn marks the Pig -------- */
{
  Math.random = () => 0.99;
  const gs = freshGame();
  gs.sides.E.coins = 0;
  gs.sides.P.coins = 0;
  // Frontal-slam geometry (the radius slam is gone): a Coinflower
  // EAST of the Pig, the barn's lower-left tile in the same frontal
  // row — the Pig at (8,2) faces the flower, and its frontal row
  // (7,3)/(8,3)/(9,3) covers the flower AND the barn tile together.
  // (The old fixture stood the Pig ON a barn tile at (9,3) and let
  // a radius do the work; neither survives the current rules.)
  addPlant(gs, "P", "coin", 8, 3);
  const pig = addAnimal(gs, "E", "pig", 8, 2);
  let slamTick = -1;
  for (let i = 0; i < 10 && slamTick < 0; i++) {
    tick(gs);
    if (gs.sides.P.barnHP < 200) slamTick = gs.tick;
  }
  check("A1 the slam lands on the barn", slamTick > 0 && gs.sides.P.barnHP === 188,
    "barn HP " + Math.round(gs.sides.P.barnHP) + " after the Pig's first slam (200 − 12)");
  check("A2 the slam marks the Pig", pig.hitBarn === true,
    "hitBarn is set by the slam's barn half, exactly as a plain bite sets it");
  // The farmer engages the marked Pig: it is the only damage source
  // in the fixture that can kill it (the flower cannot fight), so
  // its death is the farmer's work.
  let sawDefend = false;
  for (let i = 0; i < 200 && gs.sides.E.animals.includes(pig) && pig.hp > 0; i++) {
    tick(gs);
    if (gs.sides.P.farmers[0]?.state === "defend") sawDefend = true;
  }
  check("A3 the farmer engages and kills the marked Pig", pig.hp <= 0 && sawDefend,
    "pig HP " + Math.round(pig.hp) + ", farmer seen in defend state: " + sawDefend +
    ", barn ended at " + Math.round(gs.sides.P.barnHP));
}

/* ---------------- B. Marked is marked — even outside the ring ------- */
function markedFixture(withBite: boolean): { gs: GameState; chicken: Animal; flower: Plant } {
  Math.random = () => 0.99;
  const gs = freshGame();
  gs.sides.E.coins = 0;
  gs.sides.P.coins = 0;
  // A long-lived flower OUTSIDE the P defense ring (Chebyshev 3
  // from the nearest barn tile) for the chicken to chew in phase 2.
  const flower = addPlant(gs, "P", "coin", 7, 3, 999);
  const chicken = addAnimal(gs, "E", "chicken", 9, 3);
  if (withBite) {
    // Phase 1: standing beside the barn with its route spent, the
    // chicken bites the barn — the mark is earned the ordinary way.
    for (let i = 0; i < 10 && gs.sides.P.barnHP >= 200; i++) tick(gs);
  }
  // Phase 2: the chicken moves off to eat the flower outside the
  // ring (the fixture relocates it, as an animal that broke off
  // after its bite would).
  chicken.r = 7;
  chicken.c = 2;
  chicken.atkCd = 0;
  chicken.path = [];
  return { gs, chicken, flower };
}
{
  const { gs, chicken } = markedFixture(true);
  check("B1 setup: the bite landed and marked the chicken",
    chicken.hitBarn === true && gs.sides.P.barnHP === 188,
    "barn HP " + Math.round(gs.sides.P.barnHP) + ", hitBarn " + chicken.hitBarn);
  const barnBefore = gs.sides.P.barnHP;
  let farmerAdjacentOutside = false;
  let defendWhileMarked = false;
  for (let i = 0; i < 160 && chicken.hp > 0; i++) {
    tick(gs);
    const f = gs.sides.P.farmers[0]!;
    if (f.state === "defend") defendWhileMarked = true;
    if (dist(f, chicken) <= 1) farmerAdjacentOutside = true;
  }
  check("B1 the farmer follows the marked chicken out of the ring and kills it there",
    chicken.hp <= 0 && farmerAdjacentOutside && defendWhileMarked,
    "chicken HP " + Math.round(chicken.hp) + " (died at " + chicken.r + "," + chicken.c +
    ", outside the ring), farmer reached it: " + farmerAdjacentOutside);
  check("B1 the barn takes no further damage while the farmer hunts the mark",
    gs.sides.P.barnHP === barnBefore,
    "barn HP steady at " + Math.round(gs.sides.P.barnHP) + " through phase 2");
}
{
  const { gs, chicken, flower } = markedFixture(false);
  let sawDefend = false;
  for (let i = 0; i < 150; i++) {
    tick(gs);
    if (gs.sides.P.farmers[0]?.state === "defend") sawDefend = true;
  }
  check("B2 control: an UNMARKED chicken chewing the same plant is never fought",
    chicken.hp === chicken.maxHp && !sawDefend && flower.hp < 999,
    "chicken HP " + Math.round(chicken.hp) + "/" + chicken.maxHp + " (untouched), flower chewed to " +
    Math.round(flower.hp) + ", farmer never defended: " + !sawDefend);
}

/* ---------------- C. The passing bite ----------------
   The forced-roll pair rides a GOAT under a constant RNG stream,
   so the stream speaks only to the passing-bite roll. (Nothing
   wanders anymore — routes are deterministic — so no species can
   drift or ping-pong under a constant stream.) The statistical
   check rides Chickens, the common case. */
function passFixture(species: AnimalId): { gs: GameState; animal: Animal } {
  const gs = freshGame();
  gs.sides.E.coins = 0;
  gs.sides.P.coins = 0;
  // A P animal routed along row 2 — the row beside the E barn
  // (rows 0–1) — from one end of the board to the other: its route
  // passes the barn's long side and continues well past it.
  const path = routeThrough([2, 0], [[2, 7]]);
  const animal = addAnimal(gs, "P", species, 2, 0, path);
  return { gs, animal };
}
{
  Math.random = () => 0; // every roll fires
  const { gs, animal } = passFixture("goat");
  for (let i = 0; i < 80 && gs.sides.E.barnHP >= 200; i++) tick(gs, "E");
  check("C1 forced roll: the passing animal stops and bites the barn",
    gs.sides.E.barnHP < 200 && animal.hitBarn === true && animal.path.length === 0,
    "barn HP " + Math.round(gs.sides.E.barnHP) + ", hitBarn " + animal.hitBarn +
    ", goat stopped at " + animal.r + "," + animal.c + " with its route spent");
}
{
  Math.random = () => 0.99; // no roll ever fires
  const { gs, animal } = passFixture("goat");
  // RECALIBRATED for the destination cleanup (2026-12-05): this
  // fixture used to assert the barn stayed untouched for the full
  // 80 ticks because the goat then HELD at its route's end (2,7)
  // under the old "stops at destination" mode. That mode is
  // deleted — after its route, every animal continues to the barn
  // (sim/path-end.ts A/A2 pin the continuation) — so the walk-on
  // contract is now measured over the pass itself: while the
  // route lasts, a missed roll means the animal walks the whole
  // way past the barn and the barn is never touched.
  let dippedDuringPass = false;
  for (let i = 0; i < 80 && animal.path.length > 0; i++) {
    tick(gs, "E");
    if (gs.sides.E.barnHP < 200) dippedDuringPass = true;
  }
  check("C2 forced miss: the passing animal walks on past the barn — untouched for the whole pass, route completed",
    !dippedDuringPass && animal.c === 7 && animal.hitBarn !== true,
    "barn dipped during the pass: " + dippedDuringPass + ", goat reached " + animal.r + "," + animal.c +
    " with its route spent (after which it comes back for the barn, by the new universal rule)");
}
{
  let bites = 0;
  const N = 120;
  for (let s = 0; s < N; s++) {
    Math.random = mulberry32(77000 + s * 13);
    const { gs, animal } = passFixture("chicken");
    // A PASSING bite is counted only while the route lasts: the
    // roll fires (or doesn't) on the steps beside the barn, and a
    // fired roll spends the route on the spot. What the animal
    // does after a completed route — come back for the barn —
    // is the universal continuation, not this roll, so the trial
    // ends when the route does. (The pre-cleanup version counted
    // dips over a fixed 80 ticks, when the route's end was a
    // hold; the destination cleanup is the reason for the change.)
    let dipped = false;
    for (let i = 0; i < 80 && animal.path.length > 0; i++) {
      const hadPath = animal.path.length > 0;
      tick(gs, "E");
      if (hadPath && gs.sides.E.barnHP < 200) dipped = true;
    }
    if (dipped) bites++;
  }
  const frac = bites / N;
  check("C3 the passing bite is a real probability, not a certainty or a rarity",
    frac >= 0.2 && frac <= 0.85,
    bites + "/" + N + " passes ended in a barn bite (" + (100 * frac).toFixed(0) + "%)");
}

console.log(failures === 0 ? "\nALL BARN-AGGRO CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
