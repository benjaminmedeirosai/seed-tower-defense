import assert from "node:assert/strict";
import { BELL_GUARD_SECONDS, freshGame, gameTick, callFarmerHome, serializeGame, parseGame, enqueueSeedOrder, spawnAnimal } from "../client/src/game";
const setup = () => { const g = freshGame(); g.tutorial = true; g.sides.P.farmers[0]!.bucketDrops = 2; return g; };
{
 const g=setup(), f=g.sides.P.farmers[0]!;
 g.sides.P.coins=100; enqueueSeedOrder(g,"P","coin",7,0);
 assert(callFarmerHome(g,"P",f.id)); gameTick(g);
 const end=f.bellGuardUntil!; assert.equal(end,g.tick+BELL_GUARD_SECONDS); assert.equal(f.state,"defend");
 const pos=[f.r,f.c];
 while(g.tick<end-1){gameTick(g);assert.equal(f.state,"defend");assert.deepEqual([f.r,f.c],pos);assert.equal(f.seedJob,null);}
 const saved=parseGame(serializeGame(g))!;assert.equal(saved.sides.P.farmers[0]!.bellGuardUntil,end);
 gameTick(g);assert.equal(f.bellGuardUntil,undefined);assert.notEqual(f.state,"defend");
 assert(g.sides.P.seedQueue.length||f.seedJob,"queued planting survives the guard period");
}
{
 const g=setup(),f=g.sides.P.farmers[0]!;f.r=7;f.c=3;f.state="water";
 assert(callFarmerHome(g,"P",f.id));
 for(let i=0;i<30&&f.bellGuardUntil===undefined;i++)gameTick(g);
 assert.equal(f.state,"defend");assert(f.r>=9&&f.c>=3&&f.c<=4,"guard starts inside the barn");assert.equal(f.bellGuardUntil,g.tick+BELL_GUARD_SECONDS);
}
{
 const g=setup(),f=g.sides.P.farmers[0]!;f.bucketDrops=0;g.sides.P.water=3;callFarmerHome(g,"P",f.id);
 gameTick(g);const end=f.bellGuardUntil!;while(g.tick<end)gameTick(g);
 assert.equal(f.state,"fill","bucket top-up follows the guard");gameTick(g);gameTick(g);assert.equal(f.bucketDrops,2);
}
{
 const g=setup(),f=g.sides.P.farmers[0]!;g.sides.E.coins=100;callFarmerHome(g,"P",f.id);gameTick(g);
 spawnAnimal(g,"E","chicken",false);const a=g.sides.E.animals[0]!;a.r=f.r-1;a.c=f.c;a.hitBarn=true;a.hp=100;a.maxHp=100;
 gameTick(g);assert(a.hp<100,"guard still attacks active barn threats");assert.equal(f.state,"defend");
}
console.log("PASS: recall arrival, three-second guard, work preservation, save/resume, later refill, and active combat.");
