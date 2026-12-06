// Contested Ground verification for Seed Tower Defense.
//
// Born from the player's live game of 2026-12-05: the enemy AI
// replanted a seed on the exact spot his Chicken had just cleared,
// with the Chicken still standing there — the seed was fed straight
// to the attacker. The lesson is a doctrine floor plus a named
// tactic (library: doctrine + tactic "contested-ground"): never
// plant into an active attacker unless the planting changes the
// outcome. The engine's gate is plantingRefusedByContestedGround,
// enforced at orderSeed — the one door every AI planting path
// (Baseline mirror copies, improvisation, loadout drivers) walks
// through — for AI orders only (byPlayer === false). The player's
// own orders are his hands and are never refused.
//
//  A. THE SCENARIO: a Chicken standing on the tile it just cleared,
//     still engaged with the flower beside it — replanting that
//     tile (or any tile of the cluster it is working over) with a
//     flower or a shooter is refused; the coins stay in hand.
//  B. THE BRAMBLE EXCEPTION: behind a deep enough cluster (the
//     attacker has real eating to do first), a Bramble that will
//     mature before contact and whose thorns change the fight IS
//     a legal plant into trouble.
//  C. UNCONTESTED GROUND IS UNAFFECTED: the same orders land
//     normally away from the fight, and the PLAYER's order onto
//     contested ground is never refused (the floor binds AI only).
//
// Run with: bun sim/contested-ground.ts   (exit code 1 on failure)

import {
  PLANTS, freshGame, gameTick, key, orderSeed,
  plantingRefusedByContestedGround,
  type Animal, type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.coins = 0;
  gs.sides.E.coins = 100;
  gs.aiTimer = 0;
  return gs;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number, hp?: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: hp ?? def.hp, maxHp: hp ?? def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  } as Plant;
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function addChicken(gs: GameState, r: number, c: number, fightingKey: string | null): Animal {
  const a: Animal = {
    id: gs.uid++, side: "P", species: "chicken",
    hp: 110, maxHp: 110,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: [], pathFull: [], attackMode: "enroute", barnTold: false,
    fightingKey,
  } as Animal;
  gs.sides.P.animals.push(a);
  return a;
}

/* ---------- A. the scenario: replanting into the rampage is refused ---------- */
{
  const gs = setup();
  // (Fixture row moved 5 → 4 on 2026-12-05: row 5's middle four
  // tiles are the white picket gate now — unplantable for everyone,
  // which would mask the contested-ground floor this suite tests.
  // Row 4 is the same fertile flower row, one step back.)
  // E's flower row: one flower still standing at (4,2); its neighbor
  // at (4,3) has JUST been eaten — the Chicken stands on the cleared
  // tile, engaged with the survivor (in bite reach of it).
  addPlant(gs, "E", "coin", 4, 2);
  addChicken(gs, 4, 3, key(4, 2));
  const coinsBefore = gs.sides.E.coins;
  const refusedCleared = plantingRefusedByContestedGround(gs, "E", "coin", 4, 3);
  const refusedCluster = plantingRefusedByContestedGround(gs, "E", "snapper", 4, 4);
  const ordered = orderSeed(gs, "E", "coin", 4, 3, false);
  check("A: the just-cleared tile is contested — a flower replant there is refused",
    refusedCleared && !ordered && gs.sides.E.seedQueue.length === 0 && gs.sides.E.coins === coinsBefore,
    "guard refuses: " + refusedCleared + ", orderSeed landed: " + ordered + ", E coins unspent: " + (gs.sides.E.coins === coinsBefore));
  check("A: the cluster the attacker is working over is contested ground too — a shooter is refused there",
    refusedCluster && !orderSeed(gs, "E", "snapper", 4, 4, false),
    "guard refuses the cluster tile (4,4): " + refusedCluster);
  // And in the live engine the refusal holds for the whole
  // rampage: while the surviving flower still stands (the Chicken
  // is engaged on the cluster), repeated AI replant attempts never
  // land. (Once the Chicken has eaten the cluster and moved on,
  // the ground is no longer contested and replanting is legal
  // again — the loop is bounded by the flower's life, not a fixed
  // tick count.)
  let landed = 0;
  let guard = 0;
  while (gs.sides.E.plants[key(4, 2)] && guard++ < 60) {
    // Attempts come FIRST in the iteration, while the flower
    // unquestionably still stands and the Chicken is engaged on
    // it — attempts after the killing tick would be legal
    // replanting on uncontested ground, not feedings.
    if (orderSeed(gs, "E", "coin", 4, 3, false)) landed++;
    if (orderSeed(gs, "E", "coin", 4, 4, false)) landed++;
    gameTick(gs);
    gs.aiTimer = 0;
  }
  check("A: for the whole rampage (until the cluster falls), no AI replant lands on the contested ground",
    landed === 0 && guard > 2,
    "replants landed during the rampage: " + landed + ", rampage ticks observed: " + guard);
}

/* ---------- B. the Bramble exception: deep cluster, thorns that change the fight ---------- */
{
  const gs = setup();
  // A deep cluster: two long-lived plants the Chicken must eat
  // through first (fixture HP — the eating time is what the guard
  // prices), so a Bramble planted behind them matures long before
  // contact, and its lifetime thorns (5 bites × 15 = 75) far exceed
  // a quarter of the Chicken's HP.
  addPlant(gs, "E", "snapper", 4, 2, 999);
  addPlant(gs, "E", "snapper", 4, 3, 999);
  addChicken(gs, 4, 4, key(4, 3));
  const brambleOk = orderSeed(gs, "E", "bramble", 4, 4, false);
  check("B: the Bramble answer is permitted — it matures behind the cluster and its thorns change the fight",
    brambleOk && gs.sides.E.seedQueue.some((q) => q.r === 4 && q.c === 4 && q.species === "bramble"),
    "bramble order landed: " + brambleOk);
}

/* ---------- C. uncontested ground, and the player's own hands ---------- */
{
  const gs = setup();
  addPlant(gs, "E", "coin", 4, 2);
  addChicken(gs, 4, 3, key(4, 2));
  const farOk = orderSeed(gs, "E", "coin", 2, 6, false);
  check("C: away from the fight, the same AI order lands normally",
    farOk && gs.sides.E.seedQueue.some((q) => q.r === 2 && q.c === 6),
    "far order landed: " + farOk);
  const playerOk = orderSeed(gs, "E", "coin", 4, 3, true);
  check("C: the PLAYER's order onto contested ground is never refused — the floor binds AI planting only",
    playerOk,
    "player order landed on the contested tile: " + playerOk);
}

console.log(failures === 0 ? "\nALL CONTESTED-GROUND CHECKS PASSED" : "\n" + failures + " CONTESTED-GROUND CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
