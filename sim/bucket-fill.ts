import assert from "node:assert/strict";
import { freshGame, gameTick, key, serializeGame, parseGame, callFarmerHome, setAutoBuyWater, enqueueSeedOrder, spawnAnimal, bucketCap } from "../client/src/game";
import { tutorialGameAt } from "../client/src/tutorial-scenarios";
for(const drops of [1,2,3]){
 let g=tutorialGameAt(31);g.sides.P.water=drops;const f=g.sides.P.farmers[0]!;
 gameTick(g);assert.equal(f.state,"fill");assert.equal(f.bucketDrops,0);
 for(let second=1;second<=drops;second++){const r=f.r,c=f.c;gameTick(g);assert.equal(f.bucketDrops,second);assert.equal(f.r,r);assert.equal(f.c,c);assert.equal(f.state,second===drops?"idle":"fill");}
 if(drops===3){g=parseGame(serializeGame(g))!;assert.equal(g.sides.P.farmers[0]!.bucketDrops,3);}
}
{
 const g=tutorialGameAt(31);gameTick(g);gameTick(g);const saved=parseGame(serializeGame(g))!;const f=saved.sides.P.farmers[0]!;assert.equal(f.state,"fill");assert.equal(f.bucketDrops,1);gameTick(saved);assert.equal(f.bucketDrops,2);gameTick(saved);assert.equal(f.bucketDrops,3);assert.equal(f.state,"idle");gameTick(saved);assert.equal(f.state,"water");
}
{
 const g=freshGame();g.tutorial=true;const side=g.sides.P;side.autoRepair=false;side.water=3;const f=side.farmers[0]!;callFarmerHome(g,"P",f.id);for(let i=0;i<4;i++)gameTick(g);assert.equal(f.state,"fill");for(let i=0;i<2;i++)gameTick(g);assert.equal(f.bucketDrops,2);gameTick(g);assert.equal(f.bucketDrops,2,"called-home full bucket stays full rather than endlessly refilling");
 setAutoBuyWater(g,"P",true);side.water=0;side.autoBuyWater=true;for(let i=0;i<30;i++)gameTick(g);assert(!g.log.some(e=>e.kind==="water"&&e.text.includes("Auto")));assert.equal(side.coinSpending?.water??0,0);
}
{
 const g=freshGame();g.tutorial=true;const side=g.sides.P;side.autoRepair=false;
 const f=side.farmers[0]!;f.bucketDrops=1;f.state="home";side.water=2;
 gameTick(g);assert.equal(f.state,"fill");assert.equal(f.bucketDrops,1,"keeps carried water on return");
 gameTick(g);assert.equal(f.bucketDrops,2);assert.equal(Math.floor(side.water),1,"only the missing drop is transferred");
 gameTick(g);assert.equal(f.bucketDrops,2,"idle full bucket stays full without a job");
}
{
 const g=freshGame();g.tutorial=true;const side=g.sides.P;side.autoRepair=false;side.water=0;
 const f=side.farmers[0]!;gameTick(g);assert.equal(f.bucketDrops,0);assert.notEqual(f.state,"fill","no water means no fill job");
 side.water=2;gameTick(g);assert.equal(f.state,"fill","idle farmer tops up when tank water becomes available");
 gameTick(g);gameTick(g);assert.equal(f.bucketDrops,bucketCap(side));
}
{
 const g=freshGame();g.tutorial=true;const side=g.sides.P;side.autoRepair=false;side.water=3;
 const f=side.farmers[0]!;enqueueSeedOrder(g,"P","coin",7,1);
 for(let t=0;t<3;t++){gameTick(g);assert.equal(f.r,9,"fills before leaving on a seed job");}
 assert.equal(f.bucketDrops,2);gameTick(g);assert.equal(f.state,"seed");
}
{
 const g=freshGame();g.tutorial=true;const side=g.sides.P;side.water=3;
 const f=side.farmers[0]!;f.state="fill";f.fillRemaining=2;f.fillResume="idle";
 g.sides.E.coins=100;spawnAnimal(g,"E","pig",true);const enemy=g.sides.E.animals[0]!;enemy.r=8;enemy.c=3;enemy.path=[];enemy.hitBarn=true;
 gameTick(g);assert.equal(f.state,"defend","active fight interrupts filling");assert.equal(f.bucketDrops,0,"no drop loaded during combat");
 assert(enemy.hp<enemy.maxHp,"farmer fights before filling");
}
void key;
console.log("PASS: one second per drop, stationary loading, save/resume mid-fill, bell refill, and manual-only water spending.");
