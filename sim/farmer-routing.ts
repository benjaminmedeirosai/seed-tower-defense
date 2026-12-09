import assert from "node:assert/strict";
import { playerView } from "../client/src/versus";
import { freshGame, gameTick, key, plantDrain, plantMatureHp, callFarmerHome, serializeGame, parseGame, type Plant, type SideId } from "../client/src/game";

function setup(sideId: SideId = "P") {
  const gs = freshGame();
  gs.tutorial = true;
  const side = gs.sides[sideId];
  side.autoRepair = false;
  side.water = 0;
  side.coins = 100;
  gs.sides[sideId === "P" ? "E" : "P"].farmers = [];
  const f = side.farmers[0]!;
  f.r = sideId === "P" ? 7 : 3;
  f.c = 1;
  f.state = "home";
  f.bucketDrops = 2;
  return { gs, side, f };
}
function flower(side: SideId, r: number, c: number, drops: number): Plant {
  const hp = plantMatureHp("coin", "normal");
  return { side, species: "coin", r, c, hp, maxHp: hp, drops, age: 100, drainT: 0, atkCd: 0,
    kills: 0, coinT: 0, healT: 0, coinsGen: 0, lastHit: -99, flash: 0, fxTiles: [], fxT: 0 };
}
for (const id of ["P", "E"] as const) {
  {
    const { gs, side, f } = setup(id);
    side.seedQueue = [{ species: "coin", r: f.r, c: 0 }, { species: "coin", r: f.r, c: 2 }];
    const row = f.r;
    gameTick(gs); gameTick(gs);
    assert(side.plants[key(row, 0)] && side.plants[key(row, 2)], "plants consecutive seeds from the field");
    assert.equal(f.r, row); assert.equal(f.c, 1);
    assert.equal(f.bucketDrops, 2, "planting keeps carried water");
  }
  {
    const { gs, side, f } = setup(id);
    const optional = flower(id, f.r, 0, 2), urgent = flower(id, f.r, 2, 1);
    side.plants[key(optional.r, optional.c)] = optional;
    side.plants[key(urgent.r, urgent.c)] = urgent;
    f.state = "water"; f.route = [key(optional.r, optional.c)]; f.routeIdx = 0; f.bucketDrops = 1;
    gameTick(gs);
    assert.equal(urgent.drops, 2, "last drop saves the one-drop plant before an optional top-up");
    assert.equal(optional.drops, 2);
    assert.match(f.priorityChange?.reason ?? "", /Thirsty plant first/);
  }
  {
    const { gs, side, f } = setup(id);
    const a = flower(id, f.r, 0, 1), b = flower(id, f.r, 2, 1);
    a.drainT = plantDrain(a) - 5; b.drainT = plantDrain(b) - 3;
    side.plants[key(a.r, a.c)] = a; side.plants[key(b.r, b.c)] = b;
    gameTick(gs);
    assert.equal(b.drops, 2, "earlier thirst deadline wins");
    gameTick(gs);
    assert.equal(a.drops, 2, "splits two drops across endangered plants");
    assert.equal(b.drops, 2, "does not spend both drops topping up the first plant");
  }
}
{
  const { gs, side, f } = setup();
  f.c = 0;
  const urgent = flower("P", 7, 5, 1);
  side.plants[key(7, 5)] = urgent;
  side.seedQueue = [{ species: "coin", r: 7, c: 1 }];
  gameTick(gs);
  assert(side.plants[key(7, 1)], "plants an adjacent seed en route when the watering deadline allows it");
  gameTick(gs);
  assert.equal(f.state, "water");
  assert.equal(f.bucketDrops, 2);
}
{
  const { gs, side, f } = setup();
  f.bucketDrops = 0;
  side.water = 2;
  const urgent = flower("P", 7, 2, 1);
  side.plants[key(7, 2)] = urgent;
  f.seedJob = { species: "coin", r: 7, c: 6 };
  f.state = "seed";
  gameTick(gs); gameTick(gs);
  assert.equal(f.state, "home", "returns for available water rather than taking a distant seed job");
  assert.equal(side.seedQueue.length, 1, "interrupted planting stays queued exactly once");
  assert.equal(f.seedJob, null);
}
{
  const { gs, side, f } = setup();
  side.seedQueue = [{ species: "coin", r: 6, c: 7 }, { species: "coin", r: 7, c: 0 }];
  gameTick(gs);
  assert(side.plants[key(7, 0)], "nearest seed can be planted before a distant queued seed");
  assert.match(f.priorityChange?.reason ?? "", /Nearby planting first/);
  assert.equal(playerView(gs, "E").sides.P.farmers[0]!.priorityChange, undefined, "enemy views do not expose private priority targets");
  const saved = parseGame(serializeGame(gs))!;
  assert.equal(saved.sides.P.farmers[0]!.bucketDrops, 2);
  assert.equal(saved.sides.P.seedQueue.length, 1, "unplanted work survives saving");
  assert.deepEqual(saved.sides.P.farmers[0]!.priorityChange, f.priorityChange, "priority explanations survive save/resume");
  callFarmerHome(gs, "P", f.id);
  gameTick(gs);
  assert.equal(f.state, "home", "the bell still overrides nearby work");
}
console.log("PASS: seeds carried in the field, retained water, urgent watering, shared scarce drops, nearby planting, both sides, save/resume, and bell priority.");
