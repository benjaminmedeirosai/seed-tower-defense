import assert from "node:assert/strict";
import { freshGame, spawnAnimal, gameTick, barnTiles, defenseRingTiles, parseTileKeyStrict, dist, isOwnBarn, other, farmerDefenseDmg } from "../client/src/game";
let cases=0;
for(const id of ["P","E"] as const){
 for(const tileKey of defenseRingTiles(id)){
  const tile=parseTileKeyStrict(tileKey)!;
  const g=freshGame();g.tutorial=true;g.versus=true;
  const side=g.sides[id],foe=g.sides[other(id)];side.water=0;foe.coins=100;foe.farmers=[];
  assert(spawnAnimal(g,other(id),"chicken",true));
  const a=foe.animals[0]!;a.r=tile.r;a.c=tile.c;a.path=[];a.pathFull=[];a.moveCd=10_000;a.atkCd=10_000;a.hitBarn=false;
  const f=side.farmers[0]!;const start=barnTiles(id)[3]!;f.r=start.r;f.c=start.c;f.bucketDrops=0;f.state="idle";
  const guard=barnTiles(id).sort((x,y)=>dist(x,tile)-dist(y,tile))[0]!;
  for(let i=0;i<12;i++){
   gameTick(g);assert(isOwnBarn(id,f.r,f.c),"preparation stays inside the barn");
  }
  assert.deepEqual({r:f.r,c:f.c},guard,`nearest barn slot for ${id} versus ${tileKey}`);
  assert.equal(a.hp,a.maxHp,"unmarked animal is not attacked");
  a.hitBarn=true;f.defCd=0;
  gameTick(g);
  assert.equal(a.hp,a.maxHp-farmerDefenseDmg(side),"prepared farmer attacks on the next tick, including diagonal corners");
  assert.deepEqual({r:f.r,c:f.c},guard,"no repositioning after the barn hit");
  cases++;
 }
}
console.log(`PASS: ${cases} barn approaches across both sides prepare inside, wait for provocation, and strike from the prepared slot without an extra step.`);
