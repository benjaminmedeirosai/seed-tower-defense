import assert from "node:assert/strict";
import { BARN_BASE_HP, UPGRADES, WORLDS, applyFreePlay, applyWorld, buyUpgrade, freshGame, parseGame, serializeGame, setStartingBarnHealth } from "../client/src/game";
import { freshVersus, playerView } from "../client/src/versus";
import { BARN_HEALTH_OPTIONS, DEFAULT_MATCH_SETTINGS } from "../client/src/match-settings";
assert.equal(DEFAULT_MATCH_SETTINGS.barnHealth, 200);
assert.equal(UPGRADES.length, 5);
assert(!UPGRADES.some(u => u.id === "barnhealth"));
for (const hp of BARN_HEALTH_OPTIONS) {
  const g = freshVersus(hp);
  for (const id of ["P", "E"] as const) {
    assert.equal(g.sides[id].barnHP, hp);
    assert.equal(g.sides[id].barnMax, hp);
  }
  g.sides.P.barnHP -= 25;
  const saved = parseGame(serializeGame(g))!;
  assert.equal(saved.sides.P.barnMax, hp, "resume preserves configured maximum");
  assert.equal(saved.sides.P.barnHP, hp - 25, "resume preserves damage");
  assert.equal(parseGame(serializeGame(playerView(g, "E")))!.sides.E.barnMax, hp, "opponent snapshots retain configured health");
}
for (const [i, world] of WORLDS.entries()) {
  const g = freshGame();
  assert(applyWorld(g, world.id));
  assert.equal(g.sides.P.barnHP, 200);
  assert.equal(g.sides.P.barnMax, 200);
  const expected = [100, 100, 200, 200, 200, 200, 300, 300, 300, 300, 300, 300][i];
  assert.equal(g.sides.E.barnHP, expected);
  assert.equal(g.sides.E.barnMax, expected);
  assert.equal(parseGame(serializeGame(g))!.sides.E.barnMax, expected);
}
{
  const g = freshGame();
  assert(applyFreePlay(g, "fortress", "fortress", 500));
  assert.equal(g.sides.P.barnMax, 500);
  assert.equal(g.sides.E.barnMax, 500, "campaign head starts do not override Free Play HP");
  assert.equal(g.sides.P.barnHP, 500); assert.equal(g.sides.E.barnHP, 500);
  assert(applyFreePlay(g, WORLDS[0]!.id, ""));
  assert.equal(g.sides.P.barnMax, BARN_BASE_HP);
  assert.equal(g.sides.E.barnMax, BARN_BASE_HP);
  setStartingBarnHealth(g, NaN);
  assert.equal(g.sides.P.barnMax, 200);
}
{
  const g = freshGame(); g.sides.P.coins = 100;
  assert(!buyUpgrade(g, "P", "barnhealth", true)); assert.equal(g.sides.P.coins, 100);
  const legacy = JSON.parse(serializeGame(g));
  legacy.sides.P.upg.barnhealth = 1;
  legacy.sides.P.barnMax = 225; legacy.sides.P.barnHP = 175;
  legacy.sides.P.orderQueue = [{ kind: "upgrade", upgrade: "barnhealth" }];
  const restored = parseGame(JSON.stringify(legacy))!;
  assert.equal(restored.sides.P.barnMax, 225, "legacy match retains its maximum");
  assert.equal(restored.sides.P.barnHP, 175);
  assert(!("barnhealth" in restored.sides.P.upg));
  assert.equal(restored.sides.P.orderQueue.length, 0, "retired upgrade orders are removed");
}
console.log("PASS: configurable starting HP, multiplayer snapshots, campaign HP progression, Free Play independence, resume, retired upgrade removal, and legacy saves.");
