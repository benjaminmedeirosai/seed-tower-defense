import assert from "node:assert/strict";
import { freshGame, gameTick, queueRepairUnit, parseGame, serializeGame } from "../client/src/game";
for (const id of ["P", "E"] as const) {
 const g=freshGame();g.tutorial=true;g.versus=true;
 const side=g.sides[id];side.barnHP=140;side.coins=1000;side.rules.autoRepairPct=100;
 (side as unknown as {autoRepair:boolean}).autoRepair=true;
 for(let t=0;t<90;t++)gameTick(g);
 assert.equal(side.barnHP,140,"legacy toggle and threshold cannot schedule player repairs");
 assert.equal(side.coinSpending?.repairs,0);
 const f=side.farmers[0]!;
 assert(queueRepairUnit(g,id,f.id));assert(queueRepairUnit(g,id,f.id));
 for(let t=0;t<90;t++)gameTick(g);
 assert.equal(side.barnHP,160,"two clicks repair exactly two units");
 assert.equal(side.coinSpending?.repairs,2);
 assert.equal(f.tasks.length,0);
 const restored=parseGame(serializeGame(g))!;
 assert(!("autoRepair" in restored.sides[id]),"retired toggle is removed on resume");
 for(let t=0;t<30;t++)gameTick(restored);
 assert.equal(restored.sides[id].barnHP,160,"resume does not restart automatic repairs");
}
console.log("PASS: both player seats repair only queued units, ignore retired automation, charge one coin per unit, and stay manual after save/resume.");
