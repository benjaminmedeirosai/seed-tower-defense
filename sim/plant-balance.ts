import assert from 'node:assert/strict';
import { freshGame, gameTick, key, plantAttackDamage, plantCoinInterval, plantMatureHp, plantThornDamage, parseGame, serializeGame, soilPowerApprox } from '../client/src/game';
import { tutorialGameAt } from '../client/src/tutorial-scenarios';
const soils=['fertile','normal','arid'] as const;
const health={snapper:[50,40,30],pod:[25,20,15],bramble:[75,60,45],coin:[40,30,20]};
const damage={snapper:[[15,12,9],[12,10,8],[7,6,5]],pod:[[6,5,4],[5,4,3],[4,3,2]]};
const intervals=[[10,15,20],[15,20,25],[20,25,30]];
let checks=0;
for(const species of ['snapper','pod','bramble','coin'] as const)for(let i=0;i<soils.length;i++){
 const soil=soils[i]!;assert.equal(plantMatureHp(species,soil),health[species][i]);checks++;
 const gs=tutorialGameAt(12);gs.sides.P.farmers=[];gs.sides.E.farmers=[];
 gs.terrain=({fertile:'f',normal:'n',arid:'a'}[soil]).repeat(gs.terrain.length);
 const p=gs.sides.P.plants[key(6,3)]!;p.species=species;p.age=74;p.hp=30;p.maxHp=30;
 gameTick(gs);assert.equal(p.maxHp,health[species][i]);assert.equal(p.hp,health[species][i]);checks++;
}
for(let row=0;row<3;row++)for(let i=0;i<soils.length;i++){
 const drops=3-row,soil=soils[i]!;
 for(const species of ['snapper','pod'] as const){assert.equal(plantAttackDamage({species,drops},soil),damage[species][row]![i]);checks++;}
 assert.equal(plantCoinInterval({drops},soil),intervals[row]![i]);checks++;
 assert.equal(plantThornDamage({drops}),[15,12,9][row]);checks++;
}
assert.equal(soilPowerApprox('fertile'),1.3);assert.equal(soilPowerApprox('normal'),1);assert.equal(soilPowerApprox('arid'),.8);
for(const [species,oldHp,newHp] of [['snapper',52,50],['pod',33,25],['bramble',78,75],['coin',39,40]] as const){
 const gs=tutorialGameAt(12);delete gs.plantBalanceVersion;
 const p=gs.sides.P.plants[key(6,3)]!;p.species=species;p.maxHp=oldHp;p.hp=oldHp-4;
 gs.terrain='n'.repeat(gs.terrain.length); // Soil scar must not erase original health provenance.
 const once=parseGame(serializeGame(gs))!,twice=parseGame(serializeGame(once))!;
 assert.equal(twice.sides.P.plants[key(6,3)]!.maxHp,newHp);assert.equal(twice.sides.P.plants[key(6,3)]!.hp,newHp-4);checks++;
}
void freshGame;
console.log(`Explicit plant balance: ${checks} checks passed`);
