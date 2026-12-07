import assert from "node:assert/strict";
import { freshGame, gameTick, queueRepairUnit, setAutoRepair, buyWaterDrop, enqueueUpgradeOrder, bucketCap, pumpRate } from "../client/src/game";
import { prepareTutorialScenario, tutorialScenarioProgress } from "../client/src/tutorial-scenarios";

const game = freshGame(); game.tutorial = true;
prepareTutorialScenario(game, 23);
let step = 23;
function advanceUntil(expected: number, limit = 300) {
  for(let i = 0; i < limit && step !== expected; i++) {
    gameTick(game);
    const next = tutorialScenarioProgress(game, step);
    if(next !== null) { step = next; prepareTutorialScenario(game, step); }
  }
  assert.equal(step, expected, `lesson should reach ${expected}`);
}
advanceUntil(24);
assert(game.sides.P.barnHP <= game.sides.P.barnMax - 48);
assert.equal(game.sides.E.animals.length, 0);
assert.equal(game.sides.P.autoRepair, false);
assert(queueRepairUnit(game, "P", game.sides.P.farmers[0]!.id));
game.tutorialScenario!.repairOrdered = true;
assert.equal(tutorialScenarioProgress(game, 24), 25); step = 25;
advanceUntil(26);
assert(game.sides.P.barnHP < game.sides.P.barnMax);
setAutoRepair(game, "P", true);
assert.equal(tutorialScenarioProgress(game, 26), 27); step = 27;
advanceUntil(28);
assert.equal(game.sides.P.water, 0);
assert.equal(game.sides.P.farmers[0]!.state, "idle");
assert.equal(game.sides.P.farmers[0]!.bucketDrops, 0);
assert(Object.values(game.sides.P.plants).every(p => p.drops === 1));
const coins = game.sides.P.coins;
assert(buyWaterDrop(game, "P", true));
assert.equal(game.sides.P.coins, coins - 5);
game.tutorialScenario!.waterBought = true;
assert.equal(tutorialScenarioProgress(game, 29), 30); step = 30;
advanceUntil(31);
assert(Object.values(game.sides.P.plants).some(p=>p.drops >= 2));
console.log("PASS: pig damage, manual repair, automatic repair, empty tank setup, paid drop, and real water delivery.");

assert.equal(game.sides.P.farmers[0]!.bucketDrops, 0, "one-drop trip exhausts the bucket");
assert.equal(bucketCap(game.sides.P), 2, "base bucket remains two drops before purchase");
assert.equal(tutorialScenarioProgress(game, 31), null, "lesson waits for a real purchase");
const beforeBucket = game.sides.P.coins;
assert(enqueueUpgradeOrder(game, "P", "bucket"));
assert.equal(game.sides.P.coins, beforeBucket - 10, "player pays for the Bucket upgrade");
assert.equal(tutorialScenarioProgress(game, 31), 32);
prepareTutorialScenario(game, 32); step = 32;
assert.equal(bucketCap(game.sides.P), 3);
for (let drops = 1; drops <= 3; drops++) {
  assert(buyWaterDrop(game, "P", true));
  game.tutorialScenario!.dropsBought = drops;
  assert.equal(tutorialScenarioProgress(game, 32), drops === 3 ? 33 : null);
}
step = 33;
let departed = false;
let refilled = false;
for(let i = 0; i < 100 && step === 33; i++) {
  const farmer = game.sides.P.farmers[0]!;
  if (departed && farmer.state === "idle") refilled = true;
  gameTick(game);
  if (farmer.state === "water") {
    if (!departed) assert.equal(farmer.bucketDrops, 3, "full bucket at departure");
    departed = true;
  }
  const next = tutorialScenarioProgress(game, step);
  if(next !== null) step = next;
}
assert.equal(step, 34);
assert.deepEqual(Object.values(game.sides.P.plants).map(p => p.drops).sort(), [2, 3], "two drops to one Coinflower and one to the other");
assert.equal(refilled, false, "both plants watered without a barn refill");
prepareTutorialScenario(game, 35); step = 35;
const priorRate = pumpRate(game.sides.P);
assert(enqueueUpgradeOrder(game, "P", "pump"));
assert.equal(tutorialScenarioProgress(game, step), 36); step = 36;
assert.equal(game.sides.P.upg.pump, 1);
assert(pumpRate(game.sides.P) > priorRate, "completed Pump upgrade increases free water supply");
console.log("PASS: paid Bucket upgrade, three paid drops, full bucket departure, two plants watered in one trip, instant Pump purchase.");

prepareTutorialScenario(game,31);assert.equal(bucketCap(game.sides.P),2,"replaying the purchase lesson restores base capacity");assert.equal(tutorialScenarioProgress(game,31),null,"replay requires purchase again");
