import assert from 'node:assert/strict';
import {  gameTick, key, parseGame, plantCoinInterval, serializeGame } from '../client/src/game';
import { tutorialGameAt } from '../client/src/tutorial-scenarios';
let checks=0;
for(const [soil,code] of [['fertile','f'],['normal','n'],['arid','a']] as const)for(const drops of [3,2,1]){
 const gs=tutorialGameAt(12);gs.sides.P.farmers=[];gs.sides.E.farmers=[];
 gs.terrain=code.repeat(gs.terrain.length);gs.baseTerrain=gs.terrain;
 const p=gs.sides.P.plants[key(6,3)]!;p.drops=drops;p.coinT=0;p.coinsGen=0;
 const expected={fertile:[Infinity,20,15,10],normal:[Infinity,25,20,15],arid:[Infinity,30,25,20]}[soil][drops]!;
 const interval=plantCoinInterval(p,soil);
 const rate=1/expected;
 assert.equal(interval,expected);
 const firstTick=Math.ceil(interval-1e-9);
 for(let t=1;t<=280;t++){
  p.drops=drops;p.drainT=0;gameTick(gs);
  assert.equal(p.coinsGen,Math.floor(t*rate+1e-9),`${soil}, ${drops} drops, tick ${t}`);
  assert(Number.isInteger(p.coinsGen),'payouts are whole coins');
  if(t<firstTick)assert.equal(p.coinsGen,0,'no early fractional payout');
  if(t===firstTick)assert.equal(p.coinsGen,1,'first payout is exactly one coin');
 }
 checks++;
}
{
 let gs=tutorialGameAt(12);gs.terrain='n'.repeat(gs.terrain.length);gs.baseTerrain=gs.terrain;gs.sides.P.farmers=[];gs.sides.E.farmers=[];
 const p=gs.sides.P.plants[key(6,3)]!;
 for(let t=0;t<6;t++)gameTick(gs);
 p.drops=1;p.drainT=0;
 for(let t=0;t<14;t++)gameTick(gs);
 assert.equal(p.coinsGen,0,'losing water slows the remaining interval');
 gs=parseGame(serializeGame(gs))!;gameTick(gs);
 assert.equal(gs.sides.P.plants[key(6,3)]!.coinsGen,1,'weighted progress survives save/resume');
 checks++;
}
console.log(`Coinflower timing: ${checks} scenarios passed`);
