import assert from "node:assert/strict";
import { ANIMAL_IDS, ANIMALS, PLANTS, freshGame, gameTick, key, other, spawnAnimal, type Plant, type PlantId, type SideId } from "../client/src/game";
function plant(side: SideId, species: PlantId, r: number, c: number): Plant {
 return { side,species,r,c,hp:PLANTS[species].hp,maxHp:PLANTS[species].hp,drops:3,age:100,drainT:0,atkCd:0,kills:0,coinT:0,healT:0,coinsGen:0,lastHit:-99,flash:0,fxTiles:[],fxT:0 };
}
function setup(id: SideId, species: (typeof ANIMAL_IDS)[number]) {
 const g=freshGame();g.tutorial=true;g.versus=true;
 g.sides.P.farmers=[];g.sides.E.farmers=[];g.sides[id].coins=100;
 assert(spawnAnimal(g,id,species,true));const a=g.sides[id].animals[0]!;
 a.r=2;a.c=1;a.path=[key(3,1),key(4,1)];a.pathFull=[...a.path];a.moveCd=0;a.atkCd=0;
 return {g,a,foe:g.sides[other(id)],foeId:other(id)};
}
let cases=0;
for(const id of ["P","E"] as const)for(const species of ANIMAL_IDS){
 {
  const {g,a,foe,foeId}=setup(id,species);
  const flower=plant(foeId,"coin",3,1),pod=plant(foeId,"pod",4,1);
  foe.plants[key(3,1)]=flower;foe.plants[key(4,1)]=pod;
  a.lastAttackerKey=key(4,1);a.lastAttackerTick=0;
  gameTick(g);
  assert.equal(a.fightingKey,key(3,1),"Coinflower blocks retaliation against the Pod behind it");
  assert(flower.hp<flower.maxHp);assert.equal(pod.hp,pod.maxHp);
  assert.deepEqual({r:a.r,c:a.c},{r:2,c:1});
  for(let t=0;t<80 && foe.plants[key(4,1)];t++)gameTick(g);
  assert(!foe.plants[key(3,1)] && !foe.plants[key(4,1)],"breaks the screen and then reaches its shooter");cases++;
 }
 {
  const {g,a,foe,foeId}=setup(id,species);
  const bramble=plant(foeId,"bramble",3,1),snapper=plant(foeId,"snapper",3,2);
  foe.plants[key(3,1)]=bramble;foe.plants[key(3,2)]=snapper;
  a.lastAttackerKey=key(3,2);a.lastAttackerTick=0;
  gameTick(g);
  assert.equal(a.fightingKey,key(3,1),"a route blocker takes priority over an adjacent firing lane");
  assert(bramble.hp<bramble.maxHp);assert(a.hp<ANIMALS[species].hp,"contact with Bramble still retaliates");
  assert.deepEqual({r:a.r,c:a.c},{r:2,c:1});cases++;
 }
 {
  const {g,a,foe,foeId}=setup(id,species);
  for(let c=0;c<8;c++)foe.plants[key(3,c)]=plant(foeId,"coin",3,c);
  foe.plants[key(4,1)]=plant(foeId,"pod",4,1);
  a.retaliateKey=key(4,1); // Also covers a chase loaded from an older save.
  gameTick(g);
  assert.equal(a.fightingKey,key(3,1));assert.equal(a.retaliateKey,undefined);
  assert.deepEqual({r:a.r,c:a.c},{r:2,c:1},"a plant wall is attacked, not circled");cases++;
 }
 {
  const {g,a,foe,foeId}=setup(id,species);
  foe.plants[key(2,3)]=plant(foeId,"pod",2,3);a.lastAttackerKey=key(2,3);a.lastAttackerTick=0;
  gameTick(g);assert.deepEqual({r:a.r,c:a.c},{r:2,c:2},"one clear step toward a shooter is allowed");
  a.atkCd=0;gameTick(g);assert.equal(a.fightingKey,key(2,3));cases++;
 }
 {
  const {g,a,foe,foeId}=setup(id,species);
  foe.plants[key(2,2)]=plant(foeId,"pod",2,2);
  a.face={dr:0,dc:1};a.lastAttackerKey=key(2,2);a.lastAttackerTick=0;
  gameTick(g);assert.equal(a.fightingKey,key(2,2),"a shooter already in reach is attacked directly");
  assert.deepEqual({r:a.r,c:a.c},{r:2,c:1});cases++;
 }
 {
  const {g,a,foe,foeId}=setup(id,species);
  foe.plants[key(2,4)]=plant(foeId,"pod",2,4);a.lastAttackerKey=key(2,4);a.lastAttackerTick=0;
  gameTick(g);assert.equal(a.retaliateKey,undefined);
  assert.deepEqual({r:a.r,c:a.c},{r:3,c:1},"a two-step diversion does not override the route");cases++;
 }
}
console.log(`PASS: ${cases} scenarios across all animals and both sides cover Coinflower screens, Bramble contact, full walls, old chases, one-step retaliation, and longer detours.`);
