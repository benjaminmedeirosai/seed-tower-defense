import assert from "node:assert/strict";
import { gameTick, key, parseGame, serializeGame, buyWaterDrop, plantDrain, pumpRate, waterSummary, injectPlantTask } from "../client/src/game";
import { tutorialGameAt } from "../client/src/tutorial-scenarios";
import { playerView } from "../client/src/versus";
function setup() {
 const g=tutorialGameAt(12);const s=g.sides.P;s.farmers=[];g.sides.E.farmers=[];
 const p=s.plants[key(6,3)]!;p.drops=3;p.drainT=0;
 return {g,s,p};
}
{
 const {g,s,p}=setup();
 for(let i=0;i<10;i++)gameTick(g);
 assert.equal(s.coinflowerStats!.earned,1);
 assert.equal(s.coinflowerStats!.waterTicks[2],10);
 p.drops=2;for(let i=0;i<5;i++)gameTick(g);
 p.drops=1;for(let i=0;i<5;i++)gameTick(g);
 assert.deepEqual(s.coinflowerStats!.waterTicks,[5,5,10]);
 const earned=s.coinflowerStats!.earned;delete s.plants[key(p.r,p.c)];gameTick(g);
 assert.equal(s.coinflowerStats!.earned,earned,"income from lost plants stays recorded");
 const copy=parseGame(serializeGame(g))!;
 assert.deepEqual(copy.sides.P.coinflowerStats,s.coinflowerStats);
 const old=JSON.parse(serializeGame(g));delete old.sides.P.coinflowerStats;delete old.sides.P.waterStats;
 const migrated=parseGame(JSON.stringify(old))!;
 assert.equal(migrated.sides.P.coinflowerStats!.since,g.tick);
 assert.equal(migrated.sides.P.coinflowerStats!.earned,0,"old saves do not invent earnings history");
 assert.equal(migrated.sides.P.waterStats!.since,g.tick);
 const enemyView=playerView(g,"E");
 assert.equal(enemyView.sides.P.coinflowerStats,undefined);
 assert.equal(enemyView.sides.P.waterStats,undefined);
}
{
 const {g,s}=setup();s.plants={};s.water=s.tankCap;
 for(let i=0;i<12;i++)gameTick(g);
 assert(Math.abs(s.waterStats!.wasted-pumpRate(s)*12)<1e-8,"full-tank pump overflow counts fractional drops accurately");
 s.water=0;s.coins=100;assert(buyWaterDrop(g,"P",true));assert.equal(s.waterStats!.bought,1);
 s.water=s.tankCap;assert(!buyWaterDrop(g,"P",true));assert.equal(s.waterStats!.bought,1);
 const restored=parseGame(serializeGame(g))!;assert.deepEqual(restored.sides.P.waterStats,s.waterStats);
}
for(const off of [false,true]){
 const {g,s,p}=setup();p.drops=1;p.drainT=plantDrain(p)-1;p.wateringOff=off;
 gameTick(g);assert(!s.plants[key(p.r,p.c)]);
 assert.equal(s.waterStats!.thirstDeaths,off?0:1,"intentional watering stops are excluded from thirst losses");
 assert.equal(s.waterStats!.waterTicks[0],off?0:1);
}
for(const directed of [false,true]){
 const g=tutorialGameAt(12),s=g.sides.P,p=s.plants[key(6,3)]!,f=s.farmers[0]!;
 p.drops=1;p.drainT=0;f.r=7;f.c=3;f.bucketDrops=2;f.state="water";s.water=0;
 if(directed)assert(injectPlantTask(g,"P",f.id,p.r,p.c));
 gameTick(g);assert.equal(s.waterStats!.delivered,1,"each poured drop counts once");
 gameTick(g);assert.equal(s.waterStats!.delivered,2);
}
{
 const {g,s,p}=setup();p.drops=1;s.water=s.tankCap;
 for(let i=0;i<11;i++)gameTick(g);
 assert.equal(waterSummary(s).label,"Delivery backlog");
 s.water=0;s.waterStats!.deliveryStreak=0;
 assert.equal(waterSummary(s).label,"Waiting for tank refill");
 p.wateringOff=true;assert.equal(waterSummary(s).label,"No watering demand");
 p.wateringOff=false;s.plants={};
 for(let i=0;i<6;i++)s.plants[key(7,i)]={...p,r:7,c:i,drops:3,drainT:0};
 assert.equal(waterSummary(s).label,"Pump below demand");
 assert.equal(waterSummary(s).net,-1);
}
console.log("PASS: income and water-level history, bought/wasted/delivered drops, thirst losses, save migration, opponent privacy, and supply versus delivery pressure.");
