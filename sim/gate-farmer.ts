// THE FARMER AND THE DESTROYED GATE — standing verification for
// Seed Tower Defense.
//
// Born from the player's live report (2026-12-05): his farmer was
// glitching — pacing back and forth through the spot where a
// gate section had been destroyed, never getting his work done.
//
// PART 1 — A DESTROYED SECTION IS OPEN GROUND. With the (5,3)
// section destroyed, a farmer with a watering job across the
// line paths THROUGH the gap (not around the standing sections),
// serves the plant, and comes home — and the same for a seed job
// planted across the line. No back-and-forth step anywhere in
// either trip (no sustained two-tile alternation while en route).
//
// PART 3 — THE SECOND LIVE CAUSE (the memoryless gate detour).
// Game 15, tick 931: three sections chewed through, only (5,5)
// standing; the farmer at (5,4) on a water route whose live
// target was the Bramble at (5,6), two drops — the standing
// section sat exactly between him and the plant. farmerStepOnce
// handled the blocked greedy step by reverting it and taking ONE
// BFS detour step (south to (6,4)) — but kept no memory of the
// detour, so the next tick's greedy row-first step walked him
// straight back to (5,4), the detour fired again, and he paced
// (5,4) ↔ (6,4) forever: the Bramble unwatered, the Pod beside
// him dead of thirst, the queued seed job behind the water job
// never served. The fix commits him to the BFS detour
// (f.detour, keyed to the target) until he's around the fence.
// This part rebuilds that exact shape and asserts the job
// completes with no two-tile alternation anywhere.
//
// PART 2 — THE ACTUAL CAUSE (job arrival logic, not pathing).
// The pathing was innocent: gateBlockedTiles already excludes
// destroyed sections. The loop was the LEASH meeting a moving
// enemy: the farmer's posted leash abandons a policy job whose
// target sits beyond the closest enemy animal's distance from
// the barn, and that limit is re-evaluated EVERY tick, before
// service. A goat chewing his row-4 plants tightens the limit
// the moment it steps beside the very plant he crossed the field
// to water — so the recall fired on his ARRIVAL tick, he turned
// around at the plant and crossed back through the gap
// unwatered, and farmerDepart re-issued the same job the next
// time the goat stepped away. Pacing through the destroyed
// section, forever. The fix is arrival-beats-recall: a farmer
// standing beside his job's target serves it first; the leash
// re-evaluates next tick against the next target. This part
// replays the live shape (his rules: leash on, bell finish,
// wilt-first watering; a goat hunting his row-4 plants; the
// thirsty plant across the line behind the destroyed section)
// and asserts ZERO wasted arrivals: every time the farmer
// reaches the plant's side on a watering job, he leaves it
// watered — and the plant is alive at the horizon.
//
// Run with: bun sim/gate-farmer.ts   (exit code 1 on failure)

import {
  PLANTS, freshGame, gameTick, key, orderSeed, spawnAnimal,
  type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(
  gs: GameState, side: SideId, species: PlantId, r: number, c: number, drops = 3,
): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp, drops, age: 100, drainT: 0, atkCd: 0, kills: 0,
    coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  } as Plant;
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

/** Sustained two-tile alternation (A B A B A B…) in a position
 *  sequence — the visible signature of the glitch. */
function hasSustainedOscillation(seq: string[]): boolean {
  let run = 0;
  for (let i = 2; i < seq.length; i++) {
    if (seq[i] === seq[i - 2] && seq[i] !== seq[i - 1]) {
      run++;
      if (run >= 5) return true;
    } else run = 0;
  }
  return false;
}

/* ---------- Part 1: a destroyed section is open ground ---------- */
{
  const gs = freshGame("fortress");
  gs.tutorial = true; // Isolate farmer pathing from autonomous AI decisions.
  gs.aiTimer = 0;
  gs.gateHp[1] = 0; // the (5,3) section is destroyed; (5,2), (5,4), (5,5) stand
  gs.sides.P.water = 10;
  gs.sides.E.farmers = [];
  addPlant(gs, "P", "coin", 4, 3, 1); // thirsty, across the line, behind the gap
  const f = gs.sides.P.farmers[0]!;
  const seq: string[] = [];
  let maxDrops = 1;
  for (let t = 0; t < 160; t++) {
    gameTick(gs);
    seq.push(f.r + "," + f.c);
    const d = gs.sides.P.plants[key(4, 3)]?.drops;
    if (typeof d === "number" && d > maxDrops) maxDrops = d;
  }
  const watered = maxDrops === 3;
  check("1: the farmer paths THROUGH the destroyed section to water across the line",
    seq.includes("5,3") && watered,
    "crossed the gap tile (5,3): " + seq.includes("5,3") + ", plant watered to full: " + watered);
  check("1: no back-and-forth step anywhere in the watering trip",
    !hasSustainedOscillation(seq),
    "sustained two-tile alternation present: " + hasSustainedOscillation(seq));
}
{
  const gs = freshGame("fortress");
  gs.tutorial = true; // Isolate farmer pathing from autonomous AI decisions.
  gs.aiTimer = 0;
  gs.gateHp[1] = 0;
  gs.sides.P.coins = 50;
  gs.sides.E.farmers = [];
  orderSeed(gs, "P", "coin", 4, 4, true); // a seed ordered across the line
  const f = gs.sides.P.farmers[0]!;
  const seq: string[] = [];
  for (let t = 0; t < 160; t++) {
    gameTick(gs);
    seq.push(f.r + "," + f.c);
  }
  const planted = !!gs.sides.P.plants[key(4, 4)];
  check("1: a seed job across the line is planted, the farmer crossing through the gap",
    planted && seq.includes("5,3") && !hasSustainedOscillation(seq),
    "planted at (4,4): " + planted + ", crossed the gap: " + seq.includes("5,3") +
    ", oscillation: " + hasSustainedOscillation(seq));
}

/* ---------- Part 2: arrival beats recall (the live glitch) ---------- */
{
  const gs = freshGame("fortress");
  gs.tutorial = true; // Isolate farmer pathing from autonomous AI decisions.
  gs.aiTimer = 0;
  gs.gateHp[1] = 0; // (5,3) destroyed — his route to row 4 runs through it
  // His posted rules, as played: leash on, bell finish, wilt-first.
  gs.sides.P.rules = { ...gs.sides.P.rules, leash: true, bell: "finish", watering: "wilt" };
  gs.sides.P.water = 10;
  gs.sides.P.coins = 100;
  gs.sides.E.coins = 100;
  gs.sides.E.farmers = [];
  addPlant(gs, "P", "coin", 4, 2, 3);
  addPlant(gs, "P", "coin", 4, 4, 2); // the thirsty plant across the line
  addPlant(gs, "P", "pod", 6, 3, 3);
  // The goat hunting his row-4 plants: every step it takes beside
  // them moves the leash limit in and out around his job target.
  spawnAnimal(gs, "E", "goat", false, undefined, {
    path: [key(2, 3), key(5, 3)],
    hunterTargets: [key(4, 2), key(4, 4)],
  });
  const f = gs.sides.P.farmers[0]!;
  const target = { r: 4, c: 4 };
  let wasted = 0;
  let served = 0;
  let wasAtWork = false;
  let dropsAtArrival = 0;
  const seq: string[] = [];
  for (let t = 0; t < 600 && !gs.gameOver; t++) {
    const before = gs.sides.P.plants[key(4, 4)]?.drops ?? -1;
    gameTick(gs);
    seq.push(f.r + "," + f.c);
    const p = gs.sides.P.plants[key(4, 4)];
    const atWork =
      f.state === "water" &&
      Math.abs(f.r - target.r) + Math.abs(f.c - target.c) <= 1;
    if (atWork && !wasAtWork) dropsAtArrival = before;
    if (wasAtWork && !atWork) {
      if (p && p.drops > dropsAtArrival) served++;
      else wasted++;
    }
    wasAtWork = atWork;
  }
  check("2: every arrival at the plant ends in service — zero wasted trips under a moving leash",
    wasted === 0 && served >= 2,
    "arrivals served: " + served + ", arrivals wasted (recalled at the plant, unwatered): " + wasted);
  check("2: the plant across the line survives the horizon, and the farmer never paces in place",
    !!gs.sides.P.plants[key(4, 4)] && !hasSustainedOscillation(seq),
    "plant alive at tick " + gs.tick + ": " + !!gs.sides.P.plants[key(4, 4)] +
    ", sustained oscillation: " + hasSustainedOscillation(seq));
}

/* ---------- Part 3: the memoryless detour (Game 15's shape) ---------- */
{
  const gs = freshGame();
  gs.tutorial = true; // The test supplies its own enemy units.
  gs.aiTimer = 0;
  gs.gateHp = [0, 0, 0, 100]; // only the (5,5) section stands — his save exactly
  gs.sides.E.farmers = [];
  gs.sides.E.coins = 0;
  gs.sides.P.water = 3;
  // His garden around the spot: the full Coinflower the route
  // skips, the Pod he paced on top of, and the target Bramble
  // behind the standing section.
  addPlant(gs, "P", "pod", 6, 3, 3);
  addPlant(gs, "P", "pod", 6, 4, 3);
  addPlant(gs, "P", "coin", 6, 5, 3);
  addPlant(gs, "P", "pod", 6, 6, 3);
  addPlant(gs, "P", "bramble", 5, 6, 2);
  // His farmer, exactly as saved: mid water-route at (5,4), one
  // drop in the bucket, the route's live entry the Bramble.
  const f = gs.sides.P.farmers[0]!;
  f.r = 5;
  f.c = 4;
  f.state = "water";
  f.bucketDrops = 1;
  f.route = ["6,5", "5,6"];
  f.routeIdx = 1;
  f.policyUsed = "closest";
  f.moveAcc = 0;
  const seq: string[] = [];
  let wateredTick = -1;
  for (let t = 0; t < 60; t++) {
    gameTick(gs);
    gs.aiTimer = 0;
    seq.push(f.r + "," + f.c);
    if (wateredTick < 0 && gs.sides.P.plants[key(5, 6)]?.drops === 3) wateredTick = gs.tick;
  }
  check("3: with the last section standing between him and his plant, the water job COMPLETES — the Bramble is watered around the fence",
    wateredTick > 0,
    "Bramble reached 3 drops at tick " + wateredTick + " (window 60) — pre-fix he paced (5,4) ↔ (6,4) forever and it never happened");
  check("3: no two-tile alternation anywhere in the trip, and he never stands on the standing section",
    !hasSustainedOscillation(seq) && !seq.includes("5,5"),
    "sustained oscillation: " + hasSustainedOscillation(seq) + ", stepped on (5,5): " + seq.includes("5,5") +
    ", path: " + seq.filter((v, i) => i === 0 || v !== seq[i - 1]).join(" → "));
}

console.log(failures === 0 ? "\nALL GATE-FARMER CHECKS PASSED" : "\n" + failures + " GATE-FARMER CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
