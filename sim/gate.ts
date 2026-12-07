// The White Picket Gate — standing checks (2026-12-05).
//
// The gate (the player's addition): the middle four tiles of the
// midline row (C6 D6 E6 F6) start occupied by a neutral fence.
// While a section stands, NO ONE can plant on its tile; animals
// are the only thing that can damage it, and only by trying to
// pass; farmers path around it and never attack it; plants never
// attack it (exactly as plants never attack the barn). A destroyed
// section's tile becomes ordinary plantable fertile ground.
// Section HP is 500.
//
// Run with: bun sim/gate.ts   (exit code 1 if any check fails)

import {
  GATE_MAX_HP, parseGame, serializeGame, PLANTS, coordLabel, enqueueSeedOrder, freshGame, gameTick,
  gateHpAt, gateStandingAt, key, orderSeed, plotCandidates, spawnAnimal,
  type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

/** Take the enemy AI out of a fixture: no farmer, no purse, no animals. */
function neutralizeE(gs: GameState): void {
  gs.sides.E.farmers = [];
  gs.sides.E.coins = 0;
  gs.sides.E.animals = [];
  gs.sides.E.seedQueue = [];
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

/* ---------- 1. the fresh board: four sections standing ---------- */
{
  const gs = freshGame();
  const standing = [2, 3, 4, 5].every((c) => gateStandingAt(gs, 5, c) && gateHpAt(gs, 5, c) === GATE_MAX_HP);
  check("fresh board: gate sections stand on C6 D6 E6 F6 at full HP",
    standing && !gateStandingAt(gs, 5, 1) && !gateStandingAt(gs, 5, 6),
    "labels " + [2, 3, 4, 5].map((c) => coordLabel(5, c)).join(" ") + " · HP " + gs.gateHp.join("/") + " · flanks open: " + !gateStandingAt(gs, 5, 1) + "/" + !gateStandingAt(gs, 5, 6));
}

/* ---------- 2. no planting order can target a standing section ---------- */
{
  const gs = freshGame();
  gs.sides.P.coins = 100;
  gs.sides.E.coins = 100;
  const playerRefused = !orderSeed(gs, "P", "pod", 5, 3, true);
  const aiRefused = !orderSeed(gs, "E", "pod", 5, 4, false);
  const queueRefused = !enqueueSeedOrder(gs, "P", "snapper", 5, 2);
  const offered = plotCandidates(gs, "P").some((t) => t.r === 5 && t.c >= 2 && t.c <= 5);
  check("planting ban: player order, AI order, order queue and plot selection all refuse a standing gate tile",
    playerRefused && aiRefused && queueRefused && !offered,
    "player refused: " + playerRefused + " · AI refused: " + aiRefused + " · queue refused: " + queueRefused + " · plot candidates offer one: " + offered);
}

/* ---------- 3. the farmer routes around, never attacks ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  gs.sides.P.coins = 100;
  // A seed ordered BEYOND the fence (row 4, the far side from the
  // player's barn): the farmer must detour through a flank column.
  const ordered = orderSeed(gs, "P", "coin", 4, 3, true);
  let farmerOnGate = 0;
  let planted = false;
  for (let t = 0; t < 400 && !planted; t++) {
    gameTick(gs);
    neutralizeE(gs);
    const f = gs.sides.P.farmers[0];
    if (f && gateStandingAt(gs, f.r, f.c)) farmerOnGate++;
    planted = !!gs.sides.P.plants[key(4, 3)];
  }
  const gateUntouched = gs.gateHp.every((hp) => hp === GATE_MAX_HP);
  check("farmer: a seed beyond the fence is delivered around it — he never stands on or damages the gate",
    ordered && planted && farmerOnGate === 0 && gateUntouched,
    "ordered: " + ordered + " · planted at (4,3): " + planted + " · ticks on a gate tile: " + farmerOnGate + " · gate HP after: " + gs.gateHp.join("/"));
}

/* ---------- 4. plants never attack the gate ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  // An enemy Pod across the fence from a player Coinflower: the
  // Pod snipes the FLOWER over the fence line (plant-vs-plant fire
  // crosses freely) — the fence between them is never a target.
  addPlant(gs, "E", "pod", 6, 3);
  const flower = addPlant(gs, "P", "coin", 4, 3);
  let flowerHurt = false;
  for (let t = 0; t < 150; t++) {
    gameTick(gs);
    neutralizeE(gs);
    const cur = gs.sides.P.plants[key(4, 3)];
    if (!cur || cur.hp < flower.maxHp) flowerHurt = true;
  }
  const gateUntouched = gs.gateHp.every((hp) => hp === GATE_MAX_HP);
  const gateLog = gs.log.some((e) => e.kind === "gate");
  check("plants: a Pod snipes the flower across the fence but the gate itself is never attacked",
    flowerHurt && gateUntouched && !gateLog,
    "flower hurt/killed by cross-fence fire: " + flowerHurt + " · gate HP after 150 ticks: " + gs.gateHp.join("/") + " · gate log entries: " + gateLog);
}

/* ---------- 5. an animal routed through chews its section down and passes ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  gs.sides.P.coins = 100;
  spawnAnimal(gs, "P", "chicken", true, undefined, {
    path: [key(3, 3), key(4, 3), key(5, 3), key(6, 3), key(7, 3)],
  });
  let maxR = 0;
  for (let t = 0; t < 700; t++) {
    gameTick(gs);
    neutralizeE(gs);
    const a = gs.sides.P.animals[0];
    if (a) maxR = Math.max(maxR, a.r);
    if (gateHpAt(gs, 5, 3) === 0 && maxR >= 6) break;
  }
  const sectionDown = gateHpAt(gs, 5, 3) === 0;
  const gateLog = gs.log.some((e) => e.kind === "gate");
  const plantableNow = orderSeed(gs, "P", "pod", 5, 3, true);
  check("animal: a Chicken routed through D6 chews the section down (500 HP), crosses, and the tile opens for planting",
    sectionDown && maxR >= 6 && gateLog && plantableNow,
    "section destroyed: " + sectionDown + " · deepest row reached: " + maxR + " · destruction logged: " + gateLog + " · plantable afterward: " + plantableNow);
}

/* ---------- 6. the Pig slams the fence frontally ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  gs.sides.P.coins = 100;
  spawnAnimal(gs, "P", "pig", true, undefined, {
    path: [key(4, 3), key(5, 3), key(6, 3)],
  });
  for (let t = 0; t < 700; t++) {
    gameTick(gs);
    neutralizeE(gs);
    if (gs.gateHp[0] === 0 && gs.gateHp[1] === 0 && gs.gateHp[2] === 0) break;
  }
  check("pig: a Pig facing the fence slams the three sections in its frontal row (C6 D6 E6) and leaves F6 standing",
    gs.gateHp[0] === 0 && gs.gateHp[1] === 0 && gs.gateHp[2] === 0 && gs.gateHp[3] === GATE_MAX_HP,
    "gate HP after: " + gs.gateHp.join("/") + " (C6/D6/E6/F6)");
}

/* ---------- 7. a plant slam that catches a section damages it (the live defect) ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  gs.sides.P.coins = 100;
  // The shape from live play: an enemy Snapper stands beside the
  // fence line; the player's Pig engages the PLANT — its slam was
  // never aimed at the fence — but the frontal row crosses the
  // section at (5,4), and one slam is one event: the section must
  // take the hit too. (Before the fix, animalBitePlants damaged
  // plants and the barn in its row but never gate sections, so a
  // Pig could slam beside the fence all game and the fence's HP
  // bar never moved.)
  addPlant(gs, "E", "snapper", 4, 4);
  spawnAnimal(gs, "P", "pig", true);
  // The pig spawns at its barn; walk it to (4,3), beside the plant
  // and one tile above the fence.
  const pig = gs.sides.P.animals[0]!;
  pig.r = 4;
  pig.c = 3;
  for (let t = 0; t < 60; t++) {
    gameTick(gs);
    neutralizeE(gs);
    if (!gs.sides.E.plants[key(4, 4)]) break;
  }
  const inRow = gateHpAt(gs, 5, 4);
  const outOfRow = gateHpAt(gs, 5, 2);
  check("pig: a slam aimed at a plant beside the fence still damages the section inside its frontal row",
    inRow <= GATE_MAX_HP - 24 && outOfRow === GATE_MAX_HP,
    "section in the slam row (5,4): " + inRow + "/" + GATE_MAX_HP + " · section outside the row (5,2): " + outOfRow + "/" + GATE_MAX_HP);
}

{
  const legacy = freshGame();
  delete legacy.gateMaxHp;
  legacy.gateHp = [100, 88, 0, 100];
  const migrated = parseGame(serializeGame(legacy));
  check("legacy intact gates gain 500 HP while damage and destruction remain",
    migrated?.gateHp.join() === "500,88,0,500", migrated?.gateHp.join("/") ?? "invalid save");
  const current = freshGame();
  current.gateHp = [100, 88, 0, 500];
  const restored = parseGame(serializeGame(current));
  check("current damaged gates are not mistaken for old intact gates",
    restored?.gateHp.join() === "100,88,0,500", restored?.gateHp.join("/") ?? "invalid save");
}

console.log(failures === 0 ? "\nALL GATE CHECKS PASSED" : "\n" + failures + " GATE CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
