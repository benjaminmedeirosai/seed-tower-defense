// Pig SLAM verification for Seed Tower Defense — FRONTAL geometry.
//
// The Pig's attack is its SLAM, redesigned by the player on
// 2026-12-05: it is NOT a radius any more. The Pig slams the THREE
// TILES IN FRONT of it — front-left, front-center, front-right of
// its FACING (its last step direction; when stationary and
// fighting, it turns to face its target first). Everything on those
// three tiles takes slam damage in the same event: plants, and the
// barn when a barn tile is among them. Plants BESIDE or BEHIND the
// Pig take nothing — orientation is a real tactical input, which is
// why the stance solvers choose position AND facing.
//
// (The suite's previous form pinned the 3×3 radius slam. The radius
// is retired; the scenarios below pin the frontal row instead, with
// beside/behind controls in every setup.)
//
//  A.  Stationary Pig, three plants on its frontal row, one plant
//      beside it and one behind it as controls: one slam damages
//      the three frontal plants; the controls take nothing.
//  B.  Pig at the enemy barn: the frontal row overlaps two barn
//      tiles and a plant tile — one slam damages the plant AND the
//      barn together; a plant behind the Pig takes nothing.
//  C.  A wounded Pig slamming two mature Brambles and a Coinflower
//      on its frontal row: the Brambles' thorns kill it, but the
//      slam is ONE event — all three plants take damage from it.
//  D.  Facing from the last step: a Pig that just stepped EAST
//      slams the row to its east when a plant there engages it —
//      the plant it walked past to the north takes nothing.
//
// The defending farmer is removed in these fixtures: his defense
// is covered by the balance/leash suites; here it would only add
// noise to the per-slam damage attribution.
//
// Run with: bun sim/slam.ts   (exit code 1 if any check fails)

import {
  ANIMALS, PLANTS, freshGame, gameTick, key, slamTilesFor,
  type Animal, type GameState, type Plant, type PlantId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.E.farmers = []; // no defender noise (see header)
  gs.sides.E.coins = 0;
  gs.sides.P.coins = 0;
  return gs;
}

function tick(gs: GameState): void {
  gameTick(gs);
  gs.sides.E.animals = []; // prune anything the Baseline improvised
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

function addPlant(gs: GameState, side: "P" | "E", species: PlantId, r: number, c: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function addPig(gs: GameState, r: number, c: number, opts: { hp?: number; face?: { dr: number; dc: number } } = {}): Animal {
  const a: Animal = {
    id: 900 + gs.sides.P.animals.length,
    side: "P", species: "pig",
    hp: opts.hp ?? ANIMALS.pig.hp, maxHp: ANIMALS.pig.hp,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: [], pathFull: [],
    // (No destination flag exists any more: after any route, every
    // animal continues to the enemy barn — the mode this fixture
    // used to switch off is deleted.)
    face: opts.face,
    attackMode: "enroute",
    barnTold: false,
  };
  gs.sides.P.animals.push(a);
  return a;
}

/** HP of every plant on the board plus both barns, by label. */
function snapshot(gs: GameState): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of ["P", "E"] as const) {
    for (const p of Object.values(gs.sides[s].plants)) {
      m.set(s + " plant " + key(p.r, p.c) + " (" + p.species + ")", p.hp);
    }
    m.set(s + " barn", gs.sides[s].barnHP);
  }
  return m;
}

interface SlamResult {
  tick: number;
  events: string[];
  hit: Set<string>; // labels that took damage in the slam tick
}

/** Run ticks until the first tick in which anything takes damage;
 *  report that tick's full damage-event list (the first slam). */
function firstSlam(gs: GameState, maxTicks = 30): SlamResult | null {
  for (let i = 0; i < maxTicks; i++) {
    const before = snapshot(gs);
    tick(gs);
    const after = snapshot(gs);
    const events: string[] = [];
    const hit = new Set<string>();
    for (const [label, hp] of after) {
      const was = before.get(label);
      if (was !== undefined && hp < was) {
        events.push(label + " " + was + "→" + hp + " (−" + (was - hp) + ")");
        hit.add(label);
      }
    }
    if (events.length > 0) return { tick: gs.tick, events, hit };
  }
  return null;
}

function report(slam: SlamResult | null): string {
  if (!slam) return "no damage event in 30 ticks";
  return "tick " + slam.tick + " slam events: " + slam.events.join(" · ");
}

/* ---------- A. the frontal row; beside and behind take nothing ---------- */
{
  const gs = setup();
  const pig = addPig(gs, 5, 4, { face: { dr: -1, dc: 0 } });
  // The frontal row (facing north): all three must take the slam.
  // The dead-ahead plant is added first so it is the primary the
  // Pig turns to — the turn keeps the same facing.
  addPlant(gs, "E", "coin", 4, 4);
  addPlant(gs, "E", "coin", 4, 3);
  addPlant(gs, "E", "coin", 4, 5);
  // Controls: beside the Pig and behind it — inside the OLD radius,
  // outside the frontal row. They must take nothing.
  addPlant(gs, "E", "coin", 5, 3);
  addPlant(gs, "E", "coin", 6, 4);
  const slam = firstSlam(gs);
  const want = ["4,4", "4,3", "4,5"].map((k) => "E plant " + k + " (coin)");
  check("A: one slam damages all three plants on the frontal row",
    !!slam && want.every((w) => slam!.hit.has(w)),
    report(slam));
  check("A: the plants beside and behind the Pig take nothing",
    !!slam && !slam!.hit.has("E plant 5,3 (coin)") && !slam!.hit.has("E plant 6,4 (coin)"),
    report(slam));
  check("A: the slam's board highlight covers exactly the frontal row it hit",
    want.every((w) => pig.fxTiles.includes(w.replace("E plant ", "").replace(" (coin)", ""))) &&
      !pig.fxTiles.includes("5,3") && !pig.fxTiles.includes("6,4"),
    "fxTiles: " + pig.fxTiles.join(" "));
  check("A: slamTilesFor agrees — the row is (4,3) (4,4) (4,5) for a north-facing Pig at (5,4)",
    JSON.stringify(slamTilesFor(pig).map((t) => key(t.r, t.c)).sort()) === JSON.stringify(["4,3", "4,4", "4,5"]),
    slamTilesFor(pig).map((t) => key(t.r, t.c)).join(" "));
}

/* ---------- B. at the barn: plant + barn together in one frontal slam ---------- */
{
  const gs = setup();
  const pig = addPig(gs, 2, 4, { face: { dr: -1, dc: 0 } });
  // Frontal row facing north from (2,4): (1,3) barn, (1,4) barn,
  // (1,5) plant — one slam must damage the plant AND the barn.
  addPlant(gs, "E", "coin", 1, 5);
  addPlant(gs, "E", "coin", 3, 5); // diagonal control, outside direct bite reach
  const slam = firstSlam(gs);
  check("B: one frontal slam damages the plant and the barn together",
    !!slam && slam!.hit.has("E plant 1,5 (coin)") && slam!.hit.has("E barn"),
    report(slam));
  check("B: the plant behind the Pig takes nothing",
    !!slam && !slam!.hit.has("E plant 3,5 (coin)"),
    report(slam));
  check("B: the slam's board highlight shows a barn tile among the hits",
    pig.fxTiles.some((k) => k === "1,3" || k === "1,4"),
    "fxTiles: " + pig.fxTiles.join(" "));
  // THE OVERLAP RULE (the player's call, 2026-12-05): the barn
  // takes the per-tile slam damage once per barn tile the frontal
  // row covers. This row covers BOTH of the barn's front tiles
  // (1,3) and (1,4), so the slam deals 12 × 2 = 24 — not the flat
  // 12 it dealt before, which had made the Goat's 16-damage bite
  // the stronger anti-barn hit. The match log's barn-slam line
  // states the multiplied damage.
  check("B: the barn takes the slam ×2 — its row covers both barn tiles (200 → 176, −24)",
    gs.sides.E.barnHP === 176,
    "E barn HP " + gs.sides.E.barnHP + " after one slam (was −12 flat before the overlap rule)");
  check("B: the match log's barn-slam line states the multiplied damage (−24 HP a slam)",
    gs.log.some((e) => e.kind === "barn" && e.text.includes("slamming (−24 HP a slam)")),
    "barn log lines: " + gs.log.filter((e) => e.kind === "barn").map((e) => e.text).join(" | "));
}

/* ---------- C. thorns kill the Pig mid-slam: the slam still lands whole ---------- */
{
  const gs = setup();
  addPig(gs, 5, 4, { hp: 20, face: { dr: -1, dc: 0 } }); // two Brambles' thorns (15 each) are lethal
  addPlant(gs, "E", "coin", 4, 4); // dead ahead — the primary, added first
  addPlant(gs, "E", "bramble", 4, 3);
  addPlant(gs, "E", "bramble", 4, 5);
  const slam = firstSlam(gs);
  const want = ["E plant 4,4 (coin)", "E plant 4,3 (bramble)", "E plant 4,5 (bramble)"];
  check("C: a Pig killed by thorns mid-slam still damages every plant on its frontal row with that slam",
    !!slam && want.every((w) => slam!.hit.has(w)),
    report(slam) + "; pig on field: " + gs.sides.P.animals.length);
}

/* ---------- D. facing from the last step ---------- */
{
  const gs = setup();
  // The Pig stands where a step EAST just landed it; a plant ahead
  // (east) engages it, a plant it passed (north) must take nothing.
  const pig = addPig(gs, 5, 4, { face: { dr: 0, dc: 1 } });
  addPlant(gs, "E", "coin", 5, 5); // dead ahead (east) — the primary
  addPlant(gs, "E", "coin", 4, 5); // front-right of the eastward facing
  addPlant(gs, "E", "coin", 4, 4); // north — beside/behind the facing, control
  const slam = firstSlam(gs);
  check("D: an east-facing Pig slams its eastern row — the northern plant takes nothing",
    !!slam && slam!.hit.has("E plant 5,5 (coin)") && slam!.hit.has("E plant 4,5 (coin)") &&
      !slam!.hit.has("E plant 4,4 (coin)"),
    report(slam) + "; facing now " + JSON.stringify(pig.face));
}

/* ---------- E. the AUDIT footprint: the whole frontal row flashes ----------
   The player's audit visual (2026-12-05): on every slam the board
   flashes ALL THREE frontal tiles — empty ground included — so
   the slam's geometry can be checked against the damage it dealt.
   The engine records that row in slamTiles; fxTiles stays the
   damage footprint. The two must never disagree about geometry:
   fxTiles ⊆ slamTiles = slamTilesFor, on every slam. */
{
  const gs = setup();
  const pig = addPig(gs, 5, 4, { face: { dr: -1, dc: 0 } });
  addPlant(gs, "E", "coin", 4, 4); // ONE plant on the row; (4,3) and (4,5) are empty ground
  const slam = firstSlam(gs);
  const row = ["4,3", "4,4", "4,5"];
  check("E: a slam with one plant on its row still flashes all three frontal tiles (slamTiles), while fxTiles names only the tile that took damage",
    !!slam && slam!.hit.has("E plant 4,4 (coin)") &&
      JSON.stringify((pig.slamTiles ?? []).slice().sort()) === JSON.stringify(row) &&
      JSON.stringify(pig.fxTiles.slice().sort()) === JSON.stringify(["4,4"]),
    "slamTiles: " + (pig.slamTiles ?? []).join(" ") + " · fxTiles: " + pig.fxTiles.join(" "));
}
{
  const gs = setup();
  const pig = addPig(gs, 4, 0, { face: { dr: -1, dc: 0 } });
  addPlant(gs, "E", "coin", 3, 0); // direct primary, required before the side splash
  addPlant(gs, "E", "coin", 3, 1);
  const slam = firstSlam(gs);
  check("E: at the board's edge the flash row clips to the in-board tiles — (3,0) and (3,1), nothing invented off-board",
    !!slam && slam!.hit.has("E plant 3,1 (coin)") &&
      JSON.stringify((pig.slamTiles ?? []).slice().sort()) === JSON.stringify(["3,0", "3,1"]),
    "slamTiles: " + (pig.slamTiles ?? []).join(" "));
}
{
  const gs = setup();
  // A Pig crossing at the fence's edge: it paths east then north
  // onto the (5,2) section. Facing north from (6,2), its frontal
  // row is (5,1) open ground, (5,2) and (5,3) fence — a gate slam
  // must flash all three, while only the two sections take damage.
  const pig = addPig(gs, 6, 1, { face: { dr: 0, dc: 1 } });
  pig.path = ["6,2", "5,2", "4,2"];
  pig.pathFull = pig.path.slice();
  let flashed: string[] = [];
  for (let i = 0; i < 60 && flashed.length === 0; i++) {
    tick(gs);
    if (pig.slamTiles && pig.slamTiles.length) flashed = pig.slamTiles.slice();
  }
  check("E: a gate slam flashes the whole frontal row — the open tile beside the fence included — while fxTiles names only the sections chewed",
    JSON.stringify(flashed.slice().sort()) === JSON.stringify(["5,1", "5,2", "5,3"]) &&
      JSON.stringify(pig.fxTiles.slice().sort()) === JSON.stringify(["5,2", "5,3"]),
    "slamTiles: " + flashed.join(" ") + " · fxTiles: " + pig.fxTiles.join(" "));
}

console.log(failures === 0 ? "\nALL SLAM CHECKS PASSED" : "\n" + failures + " SLAM CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
