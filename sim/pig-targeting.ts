import assert from "node:assert/strict";
import { ANIMALS, PLANTS, freshGame, gameTick, key, plantThornDamage, type GameState, type PlantId, type Animal } from "../client/src/game";
function setup() { const g=freshGame(); g.tutorial=true; g.gateHp=g.gateHp.map(()=>0); g.sides.P.farmers=[];g.sides.E.farmers=[];return g; }
function plant(g:GameState,r:number,c:number,species:PlantId="coin",drops=3){const d=PLANTS[species];const p={side:"E" as const,species,r,c,hp:d.hp,maxHp:d.hp,drops,age:100,drainT:0,atkCd:0,kills:0,coinT:0,healT:0,coinsGen:0,lastHit:-99,flash:0,fxTiles:[],fxT:0};g.sides.E.plants[key(r,c)]=p;return p;}
function pig(g:GameState){const a:Animal={id:g.uid++,side:"P",species:"pig",hp:ANIMALS.pig.hp,maxHp:ANIMALS.pig.hp,r:5,c:4,moveCd:0,atkCd:0,flash:0,fxTiles:[],fxT:0,thornT:0,path:[key(4,4)],pathFull:[key(4,4)],face:{dr:-1,dc:0},attackMode:"enroute",barnTold:false};g.sides.P.animals.push(a);return a;}
{
 const g=setup(),a=pig(g),left=plant(g,4,3),right=plant(g,4,5);
 gameTick(g);assert.equal(left.hp,30);assert.equal(right.hp,30);assert.equal(a.r,4);assert.equal(a.c,4,"pig must enter the empty middle instead of slamming it");
 for(let i=0;i<10 && left.hp===30&&right.hp===30;i++)gameTick(g);
 assert.equal([left,right].filter(p=>p.hp<30).length,1,"separated plants must not share the initial slam");
 for(let i=0;i<100 && g.sides.E.plants[key(4,3)]&&g.sides.E.plants[key(4,5)];i++)gameTick(g);
 assert(Object.keys(g.sides.E.plants).length<2,"pig can attack a real target after entering the gap");
}
for(const count of [2,3])for(const drops of [1,2,3]){
 const g=setup(),a=pig(g);plant(g,4,4,"bramble",drops);plant(g,4,3,"bramble",drops);if(count===3)plant(g,4,5,"bramble",drops);
 gameTick(g);assert.equal(a.hp,200-count*plantThornDamage({drops}),`${count} Brambles each retaliate at ${drops} drops`);
}
{
 const g=setup(),a=pig(g);for(const c of [3,4,5])plant(g,4,c,"bramble");
 for(let i=0;i<10 && g.sides.P.animals.length;i++)gameTick(g);
 assert(a.hp<=0,"three watered Brambles kill the pig within five slams");
 assert.equal(g.log.filter(e=>e.kind==="death-animal").length,1,"multi-thorn death is recorded once");
 assert.equal(Object.values(g.sides.E.plants).reduce((n,p)=>n+p.kills,0),1,"only one Bramble receives kill credit");
}
{
 const g=setup(),a=pig(g),under=plant(g,5,4);under.age=0;
 gameTick(g);assert.equal(under.hp,30,"Pig does not deal special underfoot damage to immature plants");
 assert.equal(a.r,4,"Pig continues its route rather than stopping to trample");
}
console.log("PASS: empty-center spacing, direct targeting, independent 2/3 Bramble retaliation at every water level, and fast three-Bramble defense.");
