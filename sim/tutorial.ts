import assert from "node:assert/strict";
import { freshGame, gameTick, enqueueSeedOrder, stageOf, key } from "../client/src/game";

const practice = freshGame();
practice.tutorial = true;
practice.sides.P.coins = 120;
assert(enqueueSeedOrder(practice, "P", "coin", 6, 3));
const stages = new Set<string>();
for (let tick = 0; tick < 400; tick++) {
  gameTick(practice);
  const plant = practice.sides.P.plants[key(6, 3)];
  if (plant) stages.add(stageOf(plant));
  assert.equal(Object.keys(practice.sides.E.plants).length, 0, "tutorial AI must not plant");
  assert.equal(practice.sides.E.animals.length, 0, "tutorial AI must not send animals");
}
assert.deepEqual([...stages], ["seed", "sprout", "bud", "mature"]);
practice.sides.P.barnHP = 0;
practice.sides.E.barnHP = 0;
gameTick(practice);
assert.equal(practice.gameOver, false, "practice must stay available for the remaining lessons");
const solo = freshGame();
for (let tick = 0; tick < 400; tick++) gameTick(solo);
assert(solo.log.some(event => event.side === "E" && ["animal", "planted"].includes(event.kind)), "normal solo AI must still act");
console.log("Tutorial isolation, full growth cycle, practice survival, and normal solo AI passed.");
