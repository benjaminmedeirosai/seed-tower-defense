import assert from "node:assert/strict";
import {
  ANIMALS, barnFrontTiles, enqueueAnimalOrder, gameTick, key,
  orderBlockReason, parseGame, processOrderQueue, serializeGame, spawnAnimal,
} from "../client/src/game";
import { freshVersus } from "../client/src/versus";

{
  const game = freshVersus();
  const player = game.sides.P;
  player.coins = 100;
  const [left, right] = barnFrontTiles("P");
  const path = [key(left!.r, left!.c)];
  assert(spawnAnimal(game, "P", "chicken", true, undefined, { path }));

  enqueueAnimalOrder(game, "P", "chicken", { path });
  assert.equal(player.animals.length, 1);
  assert.equal(player.coins, 100 - ANIMALS.chicken.cost);
  assert.equal(orderBlockReason(game, "P", player.orderQueue[0]!), "waiting for a clear launch tile");

  assert(spawnAnimal(game, "P", "chicken", false));
  assert.equal(player.animals[1]!.c, right!.c);
  assert.equal(spawnAnimal(game, "P", "chicken", false), false);
  assert.equal(player.coins, 100 - 2 * ANIMALS.chicken.cost);

  player.animals[0]!.r--;
  processOrderQueue(game, "P");
  assert.equal(player.orderQueue.length, 0);
  assert.equal(player.animals.length, 3);
  assert.equal(player.coins, 100 - 3 * ANIMALS.chicken.cost);
}

{
  const game = freshVersus();
  game.sides.P.coins = 100;
  assert(spawnAnimal(game, "P", "chicken", true, undefined, { path: ["8,3"] }));
  assert(spawnAnimal(game, "P", "chicken", true, undefined, { path: ["8,4"] }));
  assert(spawnAnimal(game, "E", "chicken", true));
  const [first, teammate] = game.sides.P.animals;
  const opponent = game.sides.E.animals[0]!;
  assert(first && teammate);
  Object.assign(first, { r: 7, c: 1, path: ["7,2"], looseDir: undefined });
  Object.assign(teammate, { r: 7, c: 2, path: ["7,1"], looseDir: undefined });
  Object.assign(opponent, { r: 6, c: 2, path: ["7,2"], looseDir: undefined });

  gameTick(game);
  assert.deepEqual([first, teammate, opponent].map(({ r, c }) => key(r, c)), ["7,1", "7,2", "7,2"]);

  const restored = parseGame(serializeGame(game));
  assert(restored);
  assert.equal(restored.sides.P.animals[1]!.r, restored.sides.E.animals[0]!.r);
  assert.equal(restored.sides.P.animals[1]!.c, restored.sides.E.animals[0]!.c);

  teammate.path = ["8,2"];
  gameTick(game);
  gameTick(game);
  assert.deepEqual([first, teammate, opponent].map(({ r, c }) => key(r, c)), ["7,2", "8,2", "7,2"]);

  // A legacy stack is split by team only, keeping both opponents on the shared tile.
  teammate.r = first.r;
  teammate.c = first.c;
  const repaired = parseGame(serializeGame(game));
  assert(repaired);
  assert.deepEqual(repaired.sides.P.animals.map(({ id }) => id), [first.id, teammate.id]);
  assert.equal(new Set(repaired.sides.P.animals.map(({ r, c }) => key(r, c))).size, 2);
  assert.deepEqual([repaired.sides.P.animals[0]!.r, repaired.sides.P.animals[0]!.c], [opponent.r, opponent.c]);
  assert.deepEqual([repaired.sides.E.animals[0]!.r, repaired.sides.E.animals[0]!.c], [opponent.r, opponent.c]);
}

{
  const game = freshVersus();
  assert(spawnAnimal(game, "E", "chicken", true));
  const opponent = game.sides.E.animals[0]!;
  const [door] = barnFrontTiles("P");
  Object.assign(opponent, door);
  assert(spawnAnimal(game, "P", "chicken", true, undefined, { path: [key(door!.r, door!.c)] }));
}

console.log("Allied launch blocking and movement, opposing overlap, and legacy saves passed.");
