import { applyFreePlay, freshGame, gateLayout, gameTick, parseGame, plantMatureHp, terrainMultAt, WORLDS } from '../client/src/game';

let checks = 0;
function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
  checks++;
}
for (const terrain of WORLDS) {
  for (const head of [undefined, ...WORLDS]) {
    const gs = freshGame('pressure-offense');
    check(applyFreePlay(gs, terrain.id, head?.id ?? ''), 'valid configuration applies');
    check(gs.worldId === '' && gs.oppLoadout === 'pressure-offense', 'Free Play preserves AI and stays outside campaign');
    check(JSON.stringify(gateLayout(gs)) === JSON.stringify(terrain.gate), 'selected fence layout');
    check(Object.keys(gs.sides.E.plants).length === (head?.enemyPlants.length ?? 0), 'selected enemy plants');
    check(gs.sides.E.animals.length === (head?.enemyAnimals.length ?? 0), 'selected enemy animals');
    for (const plant of Object.values(gs.sides.E.plants)) {
      check(plant.maxHp === plantMatureHp(plant.species, terrainMultAt(gs, plant.r, plant.c)), 'grants use chosen soil');
    }
    const restored = parseGame(JSON.stringify(gs));
    check(!!restored && JSON.stringify(gateLayout(restored)) === JSON.stringify(terrain.gate), 'fence survives reload');
    check(restored?.terrain === gs.terrain, 'terrain survives reload');
    gameTick(gs);
  }
}
console.log(`Free Play: ${checks} checks passed`);
