// AI barn-repair discipline verification for Seed Tower Defense.
//
// Born from the player's live-play gap of 2026-12-05: the enemy AI
// was not prioritizing BARN REPAIR — its barn sat damaged while
// cheap repair (🪙 1 per 10 HP, farmer time) went unused. The fix
// is a plain discipline in the shared AI farmer policy (engine:
// farmerDepart), stated in the library as the AI farmer-policy
// default: "If the barn is hurt and no plant is wilting, the farmer
// repairs the barn" — repair ranks just below a wilting save and
// above discretionary trips. It binds AI sides (seat E) only; the
// player's farmer is never automated (his side of the rule is his
// posted autoRepairPct threshold).
//
//  A. A damaged AI barn with no wilting pressure: repair work
//     begins promptly and the barn returns toward full.
//  B. A wilting plant (1 drop) preempts: the farmer waters FIRST;
//     repair begins only once the wilting save is done.
//  C. The player's side is NOT automated: a damaged player barn
//     with the default rules (no auto-repair threshold posted) is
//     never repaired on its own.
//
// Run with: bun sim/repair-discipline.ts   (exit code 1 on failure)

import {
  AI_EMERGENCY_HP, PLANTS, bottomLanePath, freshGame, gameTick, key, spawnAnimal,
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

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.coins = 0; // the player is passive scenery here
  gs.sides.P.farmers = [];
  gs.sides.E.coins = 30; // repair is 🪙 1 a unit — funds are not the constraint
  return gs;
}

/* ---------- A. damaged barn, no wilting pressure: repair begins and climbs ---------- */
{
  const gs = setup();
  addPlant(gs, "E", "coin", 5, 2, 3); // a healthy plant — no wilting pressure
  gs.sides.E.barnHP = 120;
  let firstRepairTick = -1;
  let hpAt60 = 0;
  for (let t = 0; t < 300 && gs.sides.E.barnHP < 200; t++) {
    gameTick(gs);
    const f = gs.sides.E.farmers[0]!;
    if (firstRepairTick < 0 && (f.state === "repair" || f.tasks.some((x) => x.kind === "repair"))) firstRepairTick = gs.tick;
    if (gs.tick === 60) hpAt60 = gs.sides.E.barnHP;
  }
  check("A: repair work begins promptly on a hurt barn (no wilting pressure)",
    firstRepairTick > 0 && firstRepairTick <= 15,
    "first repair queued/started at tick " + firstRepairTick);
  check("A: the barn returns toward full — full 200 within 300 ticks, climbing in 10-HP units",
    gs.sides.E.barnHP === 200 && hpAt60 > 120,
    "barn HP at tick 60: " + hpAt60 + ", final: " + gs.sides.E.barnHP + "/200");
}

/* ---------- B. a wilting plant preempts repair ---------- */
{
  const gs = setup();
  const thirsty = addPlant(gs, "E", "coin", 6, 6, 1); // wilting — 1 drop, far from the barn
  gs.sides.E.barnHP = 120;
  gs.sides.E.water = 10;
  let wateredTick = -1;
  let repairBeforeWater = false;
  for (let t = 0; t < 120; t++) {
    gameTick(gs);
    const f = gs.sides.E.farmers[0]!;
    if (wateredTick < 0 && thirsty.drops >= 2) wateredTick = gs.tick;
    if (wateredTick < 0 && (f.state === "repair" || f.tasks.some((x) => x.kind === "repair"))) repairBeforeWater = true;
    if (wateredTick > 0 && gs.sides.E.barnHP > 120) break;
  }
  check("B: the wilting save goes first — the plant is watered before any repair work starts",
    wateredTick > 0 && !repairBeforeWater,
    "plant watered at tick " + wateredTick + ", repair started before the save: " + repairBeforeWater);
  check("B: once the save is done, repair begins and the barn starts climbing",
    gs.sides.E.barnHP > 120,
    "barn HP " + gs.sides.E.barnHP + "/200 after the save");
}

/* ---------- C. the player's farmer is never automated ---------- */
{
  const gs = freshGame();
  gs.sides.E.coins = 0;
  gs.sides.E.farmers = [];
  gs.sides.P.barnHP = 120;
  let repaired = false;
  for (let t = 0; t < 120; t++) {
    gameTick(gs);
    const f = gs.sides.P.farmers[0]!;
    if (f.state === "repair" || f.tasks.some((x) => x.kind === "repair")) repaired = true;
  }
  check("C: the player's barn is never auto-repaired (default rules, no threshold posted)",
    !repaired && gs.sides.P.barnHP === 120,
    "player barn HP " + gs.sides.P.barnHP + "/200, repair observed: " + repaired);
}


/* ---------- D. EMERGENCY: barn under 50 — everything else stops ---------- */
{
  const gs = setup();
  addPlant(gs, "E", "coin", 6, 6, 2); // a thirsty (not wilting) plant — ignored in the emergency
  gs.sides.E.water = 10;
  // Send the farmer out on a seed run first.
  gs.sides.E.seedQueue.push({ r: 6, c: 1, species: "coin" });
  let departed = false;
  for (let t = 0; t < 30; t++) {
    gameTick(gs);
    const f = gs.sides.E.farmers[0]!;
    if (f.state === "seed" || f.state === "water") { departed = true; break; }
  }
  // Mid-game: the barn is spammed under 25%.
  gs.sides.E.barnHP = 45;
  let returnedHome = false;
  let repairedAbove50 = false;
  let fieldJobDuringEmergency = false;
  for (let t = 0; t < 200 && gs.sides.E.barnHP < 200; t++) {
    gameTick(gs);
    // Keep the field plant out of the wilting zone for the whole
    // run: this check is about the EMERGENCY and the plain
    // discipline, and a plant sliding to 1 drop would legitimately
    // preempt the plain discipline (check B's rule) and stall the
    // climb for a reason that has nothing to do with this check.
    const field = gs.sides.E.plants[key(6, 6)];
    if (field && field.drops < 2) field.drops = 2;
    const f = gs.sides.E.farmers[0]!;
    if (gs.sides.E.barnHP < AI_EMERGENCY_HP) {
      if (f.state === "seed" || f.state === "water") fieldJobDuringEmergency = true;
      if (f.r <= 2) returnedHome = true;
    }
    if (gs.sides.E.barnHP >= AI_EMERGENCY_HP) repairedAbove50 = true;
  }
  check("D: emergency — the farmer abandons his field job, comes home, and repairs out of the zone",
    departed && returnedHome && repairedAbove50 && !fieldJobDuringEmergency,
    "departed before the emergency: " + departed + ", home during it: " + returnedHome +
      ", field job held during it: " + fieldJobDuringEmergency + ", barn climbed past 50: " + repairedAbove50 +
      ", final barn HP " + gs.sides.E.barnHP);
  check("D: the emergency outlasts the zone — the plain discipline then carries the barn to full",
    gs.sides.E.barnHP === 200,
    "final barn HP " + gs.sides.E.barnHP + "/200 (seed queue still holding the dropped order: " + gs.sides.E.seedQueue.length + ")");
}

/* ---------- E. DEFENSIVE RECALL: a wave inbound brings him home, repairing ---------- */
{
  const gs = setup();
  addPlant(gs, "E", "coin", 5, 2, 3);
  gs.sides.E.barnHP = 150; // hurt, so the waiting is visibly repair work
  gs.sides.E.water = 10;
  // Send the farmer out watering a thirsty plant deep in the field.
  const thirsty = addPlant(gs, "E", "snapper", 7, 6, 1);
  thirsty.drops = 1;
  let midField = false;
  for (let t = 0; t < 40; t++) {
    gameTick(gs);
    const f = gs.sides.E.farmers[0]!;
    if (f.state === "water" && f.r >= 4) { midField = true; break; }
  }
  // The wave: two Chickens launched at the AI barn. (P is scenery,
  // but spawnAnimal charges the launching side — fund the wave.)
  gs.sides.P.coins = 100;
  spawnAnimal(gs, "P", "chicken", false, undefined, { path: bottomLanePath("P") });
  spawnAnimal(gs, "P", "chicken", false, undefined, { path: bottomLanePath("P") });
  const hpAtLaunch = gs.sides.E.barnHP;
  let homeBeforeArrival = false;
  let repairingWhileWaiting = false;
  let engagedBiter = false;
  for (let t = 0; t < 400 && !gs.gameOver; t++) {
    gameTick(gs);
    const f = gs.sides.E.farmers[0]!;
    const wave = gs.sides.P.animals;
    const arrived = wave.some((a) => a.hitBarn);
    if (!arrived && wave.length > 0) {
      if (f.r <= 2) homeBeforeArrival = true;
      // Under the Barn Threat Evaluation he is home by the return
      // DEADLINE (ETA minus kill time), which can leave less than
      // one 10-tick repair unit before the wave lands — so repair
      // work BEGUN while waiting counts, not only HP banked.
      if (gs.sides.E.barnHP > hpAtLaunch || f.state === "repair") repairingWhileWaiting = true;
    }
    if (arrived && f.state === "defend") { engagedBiter = true; break; }
    if (wave.length === 0) break;
  }
  check("E: recall — mid-field when the wave launches, he is home before it arrives",
    midField && homeBeforeArrival,
    "was mid-field: " + midField + ", home before arrival: " + homeBeforeArrival);
  check("E: he repairs while he waits — the barn rises before the wave lands",
    repairingWhileWaiting,
    "barn HP at launch " + hpAtLaunch + ", rose while waiting: " + repairingWhileWaiting);
  check("E: when the first animal hits the barn, he is fighting it",
    engagedBiter,
    "farmer engaged the marked biter: " + engagedBiter);
}

console.log(failures === 0 ? "\nALL REPAIR-DISCIPLINE CHECKS PASSED" : "\n" + failures + " REPAIR-DISCIPLINE CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
