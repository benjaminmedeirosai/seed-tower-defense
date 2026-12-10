import { MATCH_MAPS, COLS, ROWS, WORLDS, applyFreePlay, freshGame, gateTiles, gateLayout, gateHpAt, gateBlockedTiles, isBarnTile, isGateTile, resolveWorldGrants, parseTileKey, ANIMALS, parseGame, serializeGame, queueFenceRepair, gameTick } from '../client/src/game';
import { freshVersus, applyMatchAction } from '../client/src/versus';
let checks = 0;
function check(ok: boolean, label: string) { if (!ok) throw new Error(label); checks++; }
check(!applyFreePlay(freshGame(), "constructor", ""), "unknown map IDs are rejected");
check(new Set(MATCH_MAPS.map(map => map.id)).size === MATCH_MAPS.length, 'map IDs are unique');
for (const map of MATCH_MAPS) {
  check(map.terrain.length === ROWS * COLS && /^[nfa]+$/.test(map.terrain), `${map.id}: standard dimensions and valid soil`);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    check(map.terrain[r * COLS + c] === map.terrain[(ROWS - 1 - r) * COLS + c], `${map.id}: player-end soil symmetry`);
    if (isBarnTile(r,c)) check(map.terrain[r * COLS + c] === 'n', `${map.id}: barn tiles are not fertile plots`);
  }
  const fences = gateTiles(map.gate);
  const keys = new Set(fences.map(tile => `${tile.r},${tile.c}`));
  check(keys.size === fences.length, `${map.id}: unique fence sections`);
  for (const tile of fences) {
    check(tile.r>=0 && tile.r<ROWS && tile.c>=0 && tile.c<COLS && !isBarnTile(tile.r,tile.c), `${map.id}: valid fence tile`);
    check(keys.has(`${ROWS-1-tile.r},${tile.c}`), `${map.id}: player-end fence symmetry`);
  }
  const versus = freshVersus(300, map.id);
  check(versus.mapId === map.id && versus.terrain === map.terrain && versus.baseTerrain === map.terrain, `${map.id}: multiplayer applies selected map`);
  check(versus.sides.P.barnMax === 300 && versus.sides.E.barnMax === 300, `${map.id}: equal starting barns`);
  check(versus.gateHp.length === fences.length && gateBlockedTiles(versus).size === fences.length, `${map.id}: pathing blocks all fences`);
  const saved = parseGame(serializeGame(versus))!;
  check(saved.mapId === map.id && saved.terrain === map.terrain && JSON.stringify(saved.gateHp) === JSON.stringify(versus.gateHp), `${map.id}: reload retains layout`);
  for (const head of [undefined,...WORLDS]) {
    const game = freshGame('pressure-offense');
    check(applyFreePlay(game,map.id,head?.id ?? ''), `${map.id}: valid solo setup`);
    check(Object.keys(game.sides.E.plants).length === (head?.enemyPlants.length ?? 0), `${map.id}: preserves head start count`);
    check(Object.values(game.sides.E.plants).every(plant => !isGateTile(game,plant.r,plant.c) && !isBarnTile(plant.r,plant.c)), `${map.id}: grants avoid fences/barns`);
    const preview = resolveWorldGrants(map, head);
    const positions = (units: { species: string; r: number; c: number }[]) => units.map(({ species, r, c }) => ({ species, r, c }));
    check(JSON.stringify(positions(Object.values(game.sides.E.plants))) === JSON.stringify(preview.enemyPlants), `${map.id}: preview plants match actual placements`);
    check(JSON.stringify(positions(game.sides.E.animals)) === JSON.stringify(positions(preview.enemyAnimals)), `${map.id}: preview animals match actual placements`);
    check(game.sides.P.coins === 45 && game.sides.E.coins === 45, `${map.id}: both purses remain equal`);
    const occupied = new Set(Object.values(game.sides.E.plants).map(p => `${p.r},${p.c}`));
    for (const animal of game.sides.E.animals) {
      check(animal.r <= 2 && !isBarnTile(animal.r,animal.c) && !isGateTile(game,animal.r,animal.c), `${map.id}: animals start near their barn on open ground`);
      const tile = `${animal.r},${animal.c}`;
      check(!occupied.has(tile), `${map.id}: animals have distinct tiles clear of starting plants`);
      occupied.add(tile);
      check(animal.path.length > 0 && animal.path.length <= ANIMALS[animal.species].pathCap, `${map.id}: animals have a route within their allowance`);
      let from = animal;
      for (const waypoint of animal.path) {
        const step = parseTileKey(waypoint);
        check(Math.abs(step.r-from.r)+Math.abs(step.c-from.c) === 1, `${map.id}: preset route takes orthogonal single steps`);
        const penned = head?.enemyAnimals.some(g => g.penned && g.species === animal.species);
        check((penned || !isGateTile(game,step.r,step.c)) && !isBarnTile(step.r,step.c), `${map.id}: routes avoid barns; only penned animals intentionally break fences`);
        from = { ...animal, ...step };
      }
    }
    for(let tick=0;tick<10;tick++) gameTick(game);
  }
}
// Sections at the same column on opposite ends have independent HP and repairs.
{
  const game=freshVersus(200,'garden-keeps'); const layout=gateLayout(game)!;
  const tiles=gateTiles(layout), top=tiles.findIndex(t=>t.r===3&&t.c===3), bottom=tiles.findIndex(t=>t.r===7&&t.c===3);
  check(top>=0&&bottom>=0&&top!==bottom,'keeps have separate opposing front sections');
  game.gateHp[top]=400; game.gateHp[bottom]=300;
  for(const [side,r] of [['E',2],['P',8]] as const){const farmer=game.sides[side].farmers[0]!;farmer.r=r;farmer.c=3;check(queueFenceRepair(game,side,farmer.id,r===2?3:7,3),'repair queues on each side');farmer.state='fence-repair';}
  gameTick(game);
  check(gateHpAt(game,3,3)===410&&gateHpAt(game,7,3)===310,'each repair updates only its target section');
  check(parseGame(serializeGame(game))?.gateHp[top]===410,'damaged multirow fence survives reload');
}
{
  const game=freshVersus(200,'garden-keeps');const tiles=gateTiles(gateLayout(game));
  const top=tiles.findIndex(t=>t.r===3&&t.c===3),bottom=tiles.findIndex(t=>t.r===7&&t.c===3);
  game.gateHp[top]=30;game.gateHp[bottom]=30;
  check(!applyMatchAction(game,'E',{kind:'animal',species:'chicken',path:['2,3','3,3']})?.startsWith('Invalid'),'enemy route through own fence is valid');
  check(!applyMatchAction(game,'P',{kind:'animal',species:'chicken',path:['8,3','7,3']})?.startsWith('Invalid'),'player route through own fence is valid');
  for(let tick=0;tick<30;tick++)gameTick(game);
  check(game.gateHp[top]<30&&game.gateHp[bottom]<30,'animals chew through fences at both barns');
}
// East Orchard has exactly one traversable entrance through its fence.
{
  const game = freshVersus(200, 'east-orchard');
  const fences = gateBlockedTiles(game);
  check(fences.size === 10, 'orchard has ten fence sections');
  check(!fences.has('5,5') && fences.has('4,5') && fences.has('6,5'), 'F6 is the single central opening');
  const reachable = (sealEntrance: boolean) => {
    const seen = new Set<string>(['5,4']), queue = [{r:5,c:4}];
    for (let i=0;i<queue.length;i++) {
      const tile = queue[i]!;
      for (let dr=-1;dr<=1;dr++) for(let dc=-1;dc<=1;dc++) {
        const r=tile.r+dr,c=tile.c+dc,key=`${r},${c}`;
        if (r<0||r>=ROWS||c<0||c>=COLS||seen.has(key)||fences.has(key)||(sealEntrance&&key==='5,5')) continue;
        seen.add(key);queue.push({r,c});
      }
    }
    return seen;
  };
  check(reachable(false).has('5,6'),'the middle entrance reaches the fertile orchard');
  check(!reachable(true).has('5,6'),'no alternate entrance exists around the fence, including diagonal approaches');
  const mapSave=parseGame(serializeGame(game))!;
  check(gateBlockedTiles(mapSave).size===10&&!isGateTile(mapSave,5,5),'orchard fence and gap survive reload');
}
console.log(`Maps: ${checks} checks passed`);
