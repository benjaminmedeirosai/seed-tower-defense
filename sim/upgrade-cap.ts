import assert from "node:assert/strict";
import { UPGRADES, MAX_UPGRADE_LEVEL, buyUpgrade, enqueueUpgradeOrder, freshGame, farmerDefenseDmg, parseGame, serializeGame, upgCost, bucketCap, farmerSpeedAt, farmerTicksPerTile } from "../client/src/game";
for(const def of UPGRADES){const g=freshGame();g.tutorial=true;const p=g.sides.P;p.coins=1000;const farmerState=p.farmers[0]!.state;
 for(let n=0;n<MAX_UPGRADE_LEVEL;n++){assert.equal(upgCost(def,n),10*(n+1));assert(buyUpgrade(g,"P",def.id,true));assert.equal(p.upg[def.id as keyof typeof p.upg],n+1);assert.equal(p.farmers[0]!.tasks.length,0);assert.equal(p.farmers[0]!.state,farmerState);}
 assert.equal(p.coinSpending?.upgrades,150);assert(!buyUpgrade(g,"P",def.id,true));assert(!enqueueUpgradeOrder(g,"P",def.id));}
const g=freshGame();g.sides.P.coins=100;g.sides.P.farmers=[];
assert(!buyUpgrade(g,"P","barnhealth",true));assert.equal(g.sides.P.barnMax,200);assert.equal(g.sides.P.barnHP,200);assert.equal(UPGRADES.length,5);
assert(buyUpgrade(g,"P","pitchfork",true));assert.equal(farmerDefenseDmg(g.sides.P),45);
assert(buyUpgrade(g,"P","bucket",true));assert.equal(bucketCap(g.sides.P),3);
const legacy=freshGame();legacy.sides.P.autoBuyWater=true;legacy.sides.P.farmers[0]!.tasks=[{kind:"upgrade",upgrade:"pump",progress:5,paidCost:20}];legacy.sides.P.farmers[0]!.state="upgrade";
const restored=parseGame(serializeGame(legacy))!;assert(restored);assert.equal(restored.sides.P.upg.pump,1);assert.equal(restored.sides.P.coins,legacy.sides.P.coins);assert.equal(restored.sides.P.farmers[0]!.tasks.length,0);assert.equal(restored.sides.P.autoBuyWater,false);
console.log("PASS: uniform 10×(n+1) prices, five-level caps, instant effects without farmer work, removed Barn HP upgrade, +5 pitchfork, paid-job migration, and disabled legacy auto-buy.");

for(let level=0;level<=5;level++){g.sides.P.upg.speed=level;assert.equal(farmerSpeedAt(level),(7+level)/10);assert(Math.abs(farmerTicksPerTile(g.sides.P)-1/((7+level)/10))<1e-10);}
