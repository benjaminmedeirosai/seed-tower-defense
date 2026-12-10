import assert from 'node:assert/strict';
import { WORLDS, applyWorld, freshGame, gameTick, gateLayout, gateTiles, isGateTile, isBarnTile, mapForWorld, parseGame, serializeGame, plantMatureHp, stageOf, terrainAt, worldGrantValue } from '../client/src/game';
const expectedMaps = ['crossroads','crossroads','narrow-divide','narrow-divide','clover-basin','clover-basin','garden-keeps','garden-keeps','double-pens','double-pens','east-orchard','east-orchard'];
const expectedHealth = [100,100,200,200,200,200,300,300,300,300,300,300];
assert.equal(WORLDS.length,12,'campaign contains twelve stages');
assert.deepEqual(WORLDS.slice(0,6).map(w=>w.id),['first-steps','open-field','the-long-fence','pod-line-head-start','rich-enemy','fortress'],'original stage IDs preserve records');
assert.equal(new Set(WORLDS.map(w=>w.id)).size,12,'stage IDs are unique');
assert.deepEqual(WORLDS.map(w=>w.n),[1,2,3,4,5,6,7,8,9,10,11,12]);
assert.deepEqual(WORLDS.map(w=>mapForWorld(w.id).id),expectedMaps,'map changes after each two-stage stretch');
const deficits=WORLDS.map(w=>worldGrantValue(w,'E'));
assert.deepEqual(deficits,[0,10,20,60,70,120,140,160,180,360,200,130],'head starts reflect the revised formations; positional threats are separate');
for(const [index,world] of WORLDS.entries()){
 const game=freshGame();assert(applyWorld(game,world.id));
 const map=mapForWorld(world.id);
 assert.equal(game.mapId,map.id);assert.equal(game.terrain,map.terrain,'campaign uses the advertised soil');
 assert.equal(game.baseTerrain,map.terrain);assert.deepEqual(gateLayout(game),map.gate,'campaign uses the advertised fence');
 assert.equal(game.gateHp.length,gateTiles(map.gate).length);
 assert.equal(game.sides.P.barnHP,200);assert.equal(game.sides.E.barnHP,expectedHealth[index]);
 assert.equal(game.sides.P.coins,45);assert.equal(game.sides.E.coins,45,'difficulty never grants bonus coins');
 assert.equal(Object.keys(game.sides.P.plants).length,0,'player starts with an empty garden');
 assert.equal(Object.keys(game.sides.E.plants).length,world.enemyPlants.length);
 assert.equal(game.sides.E.animals.length,world.enemyAnimals.length);
 for(const plant of Object.values(game.sides.E.plants)){
  assert(!isGateTile(game,plant.r,plant.c)&&!isBarnTile(plant.r,plant.c),'head start never overlaps fences or barns');
  assert.equal(stageOf(plant),'mature');assert.equal(plant.drops,3);
  assert.equal(plant.hp,plantMatureHp(plant.species,terrainAt(game,plant.r,plant.c)),'grants use the chosen map balance');
 }
 const restored=parseGame(serializeGame(game))!;
 assert.equal(restored.worldId,world.id);assert.equal(restored.mapId,map.id);assert.equal(restored.terrain,map.terrain);
 assert.deepEqual(restored.gateHp,game.gateHp,'campaign fence state survives reload');
 for(let tick=0;tick<300&&!game.gameOver;tick++)gameTick(game);
 assert(game.tick>0);if(game.gameOver)assert(game.sides.P.barnHP<=0||game.sides.E.barnHP<=0,'only a barn fall ends the passive fixture');
}
console.log('PASS: twelve campaign stages, stable progress IDs, paired maps, rebalanced head starts, grants, starting HP, persistence, and 300-tick gameplay checks.');
