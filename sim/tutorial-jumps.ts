import assert from "node:assert/strict";
import { TUTORIAL_STEPS } from "../client/src/Tutorial";
import { tutorialGameAt, tutorialScenarioProgress } from "../client/src/tutorial-scenarios";
import { gameTick, key, bucketCap, enqueueUpgradeOrder } from "../client/src/game";
for(let step=0;step<TUTORIAL_STEPS.length;step++){
 const g=tutorialGameAt(step);assert(g.tutorial);assert(!g.gameOver);
 if([24,25].includes(step))assert(g.sides.P.barnHP<g.sides.P.barnMax);
 if([26,27,30].includes(step)){assert.equal(g.sides.P.water,0);assert.equal(g.sides.P.farmers[0]!.state,"idle");}
 if(step===29){assert.equal(bucketCap(g.sides.P),2);assert.equal(tutorialScenarioProgress(g,step),null);assert(enqueueUpgradeOrder(g,"P","bucket"));assert.equal(tutorialScenarioProgress(g,step),30);}
 if(step>=30)assert.equal(bucketCap(g.sides.P),3);
 if(step===31){assert.equal(g.sides.P.water,3);assert.equal(g.sides.P.farmers[0]!.bucketDrops,0);}
 if(step===33){assert.equal(g.sides.P.upg.pump,0);assert(g.sides.P.coins>=10);}
 if(step===34)assert.equal(g.sides.P.upg.pump,1);
 if([5,7,9,11,23,25,28,31].includes(step)){
   let progressed=false;
   for(let i=0;i<120;i++){gameTick(g);if(step===5&&g.sides.P.plants[key(6,3)])progressed=true;if([7,9,11].includes(step)&&g.sides.P.plants[key(6,3)]!.age>=(step===7?20:step===9?45:75))progressed=true;if(tutorialScenarioProgress(g,step)!==null)progressed=true;if(progressed)break;}
   assert(progressed,`chapter ${step} can progress from its prepared setup`);
 }
}
assert(!TUTORIAL_STEPS.some(([title,body])=>/auto.buy|auto.repair|automatic repair|installing|must install/i.test(title+body)));
console.log(`PASS: all ${TUTORIAL_STEPS.length} chapter setups, waiting lessons can progress, and removed features are absent.`);
