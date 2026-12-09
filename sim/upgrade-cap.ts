import assert from "node:assert/strict";
import { UPGRADES, MAX_UPGRADE_LEVEL, buyUpgrade, enqueueUpgradeOrder, freshGame, farmerDefenseDmg, parseGame, serializeGame, upgCost, bucketCap, farmerSpeedAt, farmerTicksPerTile, pumpRate } from "../client/src/game";
for(const def of UPGRADES){const g=freshGame();g.tutorial=true;const p=g.sides.P;p.coins=1000;const farmerState=p.farmers[0]!.state;
 for(let n=0;n<MAX_UPGRADE_LEVEL;n++){assert.equal(upgCost(def,n),10*(n+1));assert(buyUpgrade(g,"P",def.id,true));assert.equal(p.upg[def.id as keyof typeof p.upg],n+1);assert.equal(p.farmers[0]!.tasks.length,0);assert.equal(p.farmers[0]!.state,farmerState);}
 assert.equal(p.coinSpending?.upgrades,100);assert(!buyUpgrade(g,"P",def.id,true));assert(!enqueueUpgradeOrder(g,"P",def.id));}
const g=freshGame();g.sides.P.coins=100;g.sides.P.farmers=[];
assert(!buyUpgrade(g,"P","barnhealth",true));assert.equal(g.sides.P.barnMax,200);assert.equal(g.sides.P.barnHP,200);assert.equal(UPGRADES.length,5);
assert(buyUpgrade(g,"P","pitchfork",true));assert.equal(farmerDefenseDmg(g.sides.P),45);
assert(buyUpgrade(g,"P","bucket",true));assert.equal(bucketCap(g.sides.P),3);
const legacy=freshGame();legacy.sides.P.autoBuyWater=true;legacy.sides.P.farmers[0]!.tasks=[{kind:"upgrade",upgrade:"pump",progress:5,paidCost:20}];legacy.sides.P.farmers[0]!.state="upgrade";
const restored=parseGame(serializeGame(legacy))!;assert(restored);assert.equal(restored.sides.P.upg.pump,1);assert.equal(restored.sides.P.coins,legacy.sides.P.coins);assert.equal(restored.sides.P.farmers[0]!.tasks.length,0);assert.equal(restored.sides.P.autoBuyWater,false);
console.log("PASS: four purchases from displayed Level 1 to 5, unchanged starting stats, instant effects without farmer work, removed Barn HP upgrade, +5 pitchfork, paid-job migration, and disabled legacy auto-buy.");

for(let level=0;level<=MAX_UPGRADE_LEVEL;level++){g.sides.P.upg.speed=level;assert.equal(farmerSpeedAt(level),(7+level)/10);assert(Math.abs(farmerTicksPerTile(g.sides.P)-1/((7+level)/10))<1e-10);}

const capped = freshGame();
for (const def of UPGRADES) capped.sides.P.upg[def.id as keyof typeof capped.sides.P.upg] = 5;
const migrated = parseGame(serializeGame(capped))!;
assert(migrated);
for (const def of UPGRADES) assert.equal(migrated.sides.P.upg[def.id as keyof typeof migrated.sides.P.upg], 4);
assert.equal(farmerDefenseDmg(migrated.sides.P), 60);
assert.equal(bucketCap(migrated.sides.P), 6);
assert.equal(migrated.sides.P.tankCap, 7);
assert.equal(farmerSpeedAt(migrated.sides.P.upg.speed), 1.1);

assert.equal(pumpRate(migrated.sides.P) * 60, 9);
const base = freshGame().sides.P;
assert.equal(farmerDefenseDmg(base), 40);
assert.equal(bucketCap(base), 2);
assert.equal(base.tankCap, 3);
assert.equal(pumpRate(base) * 60, 5);
assert.equal(farmerSpeedAt(base.upg.speed), 0.7);

const duplicate = freshGame(); duplicate.sides.P.coins = 0;
duplicate.sides.P.orderQueue = [{kind:"upgrade", upgrade:"tank"}, {kind:"upgrade", upgrade:"tank"}, {kind:"upgrade", upgrade:"pump"}];
const deduplicated = parseGame(serializeGame(duplicate))!;
assert.equal(deduplicated.sides.P.orderQueue.length, 2);
assert.equal(deduplicated.sides.P.orderQueue.filter(o => o.kind === "upgrade" && o.upgrade === "tank").length, 1);
