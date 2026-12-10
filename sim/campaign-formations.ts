import assert from "node:assert/strict";
import { COLS, ROWS, WORLDS_BY_ID, applyWorld, freshGame, gameTick, gateHpAt, gateTiles, isBarnTile, key, mapForWorld, parseGame, serializeGame } from "../client/src/game";

for (const id of ["garden-watch", "keep-siege"]) {
  const world = WORLDS_BY_ID[id]!;
  for (const plant of world.enemyPlants) {
    assert(world.enemyPlants.some(p => p.species === plant.species && p.r === plant.r && p.c === COLS - 1 - plant.c), `${id}: mirrored plant species`);
  }
  for (const animal of world.enemyAnimals) {
    assert(world.enemyAnimals.some(a => a.species === animal.species && a.r === animal.r && a.c === COLS - 1 - animal.c), `${id}: mirrored animal species`);
  }
}
assert.notDeepEqual(WORLDS_BY_ID["garden-watch"]!.enemyPlants, WORLDS_BY_ID["keep-siege"]!.enemyPlants, "keep stages have distinct formations");
assert.deepEqual(WORLDS_BY_ID["keep-siege"]!.enemyAnimals.map(a => a.species), ["goat", "goat"]);
assert.deepEqual(WORLDS_BY_ID["eastern-crown"]!.enemyAnimals.map(a => a.species), ["chicken", "goat", "pig"]);
const crown = freshGame();
applyWorld(crown, "eastern-crown");
assert(Object.values(crown.sides.E.plants).filter(p => p.species === "pod").every(p => p.c >= 6), "remaining Crown Pods stay inside the orchard; no relocated middle shooter");

const orchard = freshGame();
applyWorld(orchard, "orchard-barrage");
for (let r = 3; r <= 7; r++) for (let c = 6; c <= 7; c++) {
  assert.equal(orchard.sides.E.plants[key(r, c)]?.species, "pod", "entire orchard stays filled, including beyond midfield");
}
assert.equal(orchard.sides.E.animals.length, 0);

for (const [id, count] of [["chicken-king", 6], ["royal-roost", 12]] as const) {
  const game = freshGame();
  applyWorld(game, id);
  const map = mapForWorld(id);
  const walls = new Set(gateTiles(map.gate).map(t => key(t.r, t.c)));
  assert.equal(walls.size, 12, "four single-row fence screens");
  for (const t of gateTiles(map.gate)) {
    assert(walls.has(key(ROWS - 1 - t.r, t.c)), "end-to-end fence symmetry");
    assert(walls.has(key(t.r, COLS - 1 - t.c)), "left-to-right fence symmetry");
  }
  const animals = game.sides.E.animals;
  assert.equal(animals.length, count);
  assert.equal(new Set(animals.map(a => key(a.r, a.c))).size, count, "one chicken per pen tile");
  for (const a of animals) {
    assert(a.r < 2 && (a.c < 3 || a.c > 4), "all chickens inside rear pens");
    assert(a.path.includes(key(2, a.c)), "route passes through the fence screen");
    // Flood fill confirms the pen has no escape around its fence screen.
    const queue = [{ r: a.r, c: a.c }], seen = new Set([key(a.r, a.c)]);
    for (let i = 0; i < queue.length; i++) for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = queue[i]!.r + dr, c = queue[i]!.c + dc, k = key(r, c);
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS || walls.has(k) || isBarnTile(r, c) || seen.has(k)) continue;
      seen.add(k); queue.push({ r, c });
    }
    assert.equal(seen.size, 6, "pen is exactly six enclosed tiles");
  }
  const saved = parseGame(serializeGame(game))!.sides.E.animals;
  assert.deepEqual(saved.map(a => [a.id, a.species, a.r, a.c, a.path, a.pathFull]),
    animals.map(a => [a.id, a.species, a.r, a.c, a.path, a.pathFull]), "saved penned units retain placement and routes");
  // Isolate preset animals from AI launches, defending farmers, and repairs.
  game.tutorial = true;
  game.sides.E.farmers = []; game.sides.P.farmers = [];
  let escapedAt = 0;
  for (let tick = 0; tick < 1000; tick++) {
    gameTick(game);
    const escaped = animals.find(a => a.r >= 3);
    if (escaped) {
      escapedAt = game.tick;
      assert.equal(gateHpAt(game, 2, escaped.c), 0, "fence must fall before release");
      break;
    }
  }
  assert(escapedAt > 30 && escapedAt < 1000, "fences provide preparation time, then release the threat");
  assert.equal(game.sides.P.barnHP, 200, "no barn damage before pen release");
  console.log(`PASS: ${id}: ${count} penned chickens; first release after ${escapedAt} game ticks, through one broken fence row.`);
}
console.log("PASS: distinct symmetric keep formations, mixed Eastern Crown trio, full orchard, mirrored six-tile pens, saved routes, and timed release.");
