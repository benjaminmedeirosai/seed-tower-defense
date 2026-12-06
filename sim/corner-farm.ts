// Corner Flower Farm verification for Seed Tower Defense.
//
// The canonical punish-the-greed scenario: the defender's opening is
// Coinflowers on the BARN-FLANK spots (Economy Placement doctrine) —
// the pair variant (one each side: (1,2) and (1,5)) and the 4-spot
// variant (two left, two right: (0,2),(1,2),(0,5),(1,5)). On the
// canonical banded map the row-0 spots are ARID and the row-1 spots
// are GRASS (arid is the back row only, per the player's call) —
// the pair fights and pays at full strength; only the back-row
// spots of the 4-spot variant are dry. The scenario exists to prove early flower greed
// is PUNISHABLE, so "spam sunflowers immediately" is never the
// unconditionally optimal opening:
//
//  1. RUSH vs FLOWERS — an immediate Chicken rush (the cheapest
//     counter) at the flank plantings kills BOTH flowers before
//     they pay back (they die having generated nothing), deals real
//     barn damage on the same trip, and the total trade (value
//     destroyed + barn damage) is clearly good vs the 🪙 30 cost.
//  2. RUSH vs WEAPONS — the same flank spots as mature Snappers.
//     On the old dealt layouts the pair stood on grass and the
//     defense won the trade (one Snapper always stood). On the
//     CANONICAL map the flank tiles are ARID by construction —
//     ×0.7 weapons (42 HP, 8-damage bites) — and the pair FALLS:
//     the rush eats both, bites the barn, and dies to the farmer
//     only once marked. Dry home ground is a flower spot (see the
//     control), not a weapon spot; weapons belong on the grass
//     front row or the fertile band, at full strength. Measured
//     and pinned below, NOT retuned.
//  3. CONTROL — the flower farm left alone pays back its cost: the
//     farm is viable when unpunished; the counter is the rush, not
//     the flower being bad.
//  4. COUNTER — the 4-spot farm, answered by hand: the hunt
//     evaluation holds on ROI (two clusters of two are 🪙 20 each,
//     under the 🪙 30 gate), so the counter is a pressure launch —
//     one Chicken the player routes over the flank plantings,
//     which eats them on its way to the barn. (This section ran on
//     player-side autoplay before autoplay was retired.)
//
// Run with: bun sim/corner-farm.ts   (exit code 1 if any check fails)

import {
  ANIMALS, PLANTS, evaluateSeedAttack, freshGame, gameTick, key, setBarnRules, terrainAt,
  type Animal, type GameState, type PlantId, type SideId,
} from "../client/src/game";

// Deterministic, same convention as the other suites.
Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

const FLANK_PAIR: [number, number][] = [[1, 2], [1, 5]];
const FLANK_FOUR: [number, number][] = [[0, 2], [1, 2], [0, 5], [1, 5]];

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.farmers = []; // the player is the scripted attacker here
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  gs.sides.E.coins = 0;
  return gs;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number, age: number): void {
  const def = PLANTS[species];
  const mature = age >= 75;
  // A directly-built mature plant carries the HP the real maturity
  // transition would have produced on its tile (species HP × soil)
  // — on the canonical map the flank tiles are ARID, so a mature
  // flank Snapper stands at 42 HP, not 60. A growing plant is the
  // shared 30-HP profile on every soil. (Same convention as
  // sim/terrain.ts's addPlant; before the canonical map the flank
  // pair stood on grass, where the two conventions agreed.)
  const mult = terrainAt(gs, r, c) === "fertile" ? 1.3 : terrainAt(gs, r, c) === "arid" ? 0.7 : 1;
  const hp = mature ? Math.max(1, Math.round(def.hp * mult)) : 30;
  gs.sides[side].plants[key(r, c)] = {
    side, species, r, c,
    hp, maxHp: hp,
    drops: 3, age, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0, healT: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
}

/** A tile-by-tile route through the given waypoints (row first,
 *  like the engine's own stepping). */
function routeThrough(start: [number, number], waypoints: [number, number][]): string[] {
  const out: string[] = [];
  let [r, c] = start;
  for (const [tr, tc] of waypoints) {
    while (r !== tr) { r += Math.sign(tr - r); out.push(key(r, c)); }
    while (c !== tc) { c += Math.sign(tc - c); out.push(key(r, c)); }
  }
  return out;
}

function addChicken(gs: GameState, r: number, c: number, path: string[]): Animal {
  const def = ANIMALS.chicken;
  const a: Animal = {
    id: gs.uid++, side: "P", species: "chicken",
    hp: def.hp, maxHp: def.hp,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: path.slice(), pathFull: path.slice(), attackMode: "enroute", barnTold: false,
  };
  gs.sides.P.animals.push(a);
  return a;
}

/** Tick the fixture: the defender keeps ONLY its farmer and the
 *  fixture plants — anything the opponent loadout driver added
 *  (plants, animals, queued seeds) is pruned after every tick. */
function run(gs: GameState, ticks: number, fixtureTiles: Set<string>, observe?: (gs: GameState) => void): void {
  for (let i = 0; i < ticks; i++) {
    gameTick(gs);
    gs.sides.E.animals = [];
    gs.sides.E.seedQueue = [];
    gs.sides.E.coins = 0;
    gs.aiTimer = 0;
    gs.aiMirror.length = 0;
    for (const k of Object.keys(gs.sides.E.plants)) {
      if (!fixtureTiles.has(k)) delete gs.sides.E.plants[k];
    }
    if (observe) observe(gs);
    if (gs.gameOver) break;
  }
}

/* ---------- 1. RUSH vs FLOWERS: the pair dies broke, the barn is bitten ---------- */
{
  const gs = setup();
  for (const [r, c] of FLANK_PAIR) addPlant(gs, "E", "coin", r, c, 0);
  const fixture = new Set(FLANK_PAIR.map(([r, c]) => key(r, c)));
  const path = routeThrough([9, 2], [[2, 2], [2, 5]]);
  addChicken(gs, 9, 2, path);
  let bothDeadTick = -1;
  // Barn damage is measured at its PEAK (the lowest HP the barn
  // reaches), not the end state: since the AI repair discipline
  // landed, the defender's farmer mends the barn back toward full
  // over the rest of the run, and an end-state read reports 0 for
  // a rush that actually landed three bites (36 damage, mended by
  // tick ~90). The trade the check prices is damage DEALT; the
  // repairs it forced are a further cost on top, not an undo.
  let minBarnHP = 200;
  run(gs, 200, fixture, (g) => {
    const alive = FLANK_PAIR.filter(([r, c]) => g.sides.E.plants[key(r, c)]);
    if (alive.length === 0 && bothDeadTick < 0) bothDeadTick = g.tick;
    if (g.sides.E.barnHP < minBarnHP) minBarnHP = g.sides.E.barnHP;
  });
  const barnDmg = 200 - minBarnHP;
  const trade = FLANK_PAIR.length * PLANTS.coin.cost + barnDmg;
  const ratio = trade / ANIMALS.chicken.cost;
  check("RUSH vs FLOWERS: both flank flowers die young, the barn takes real damage, the trade is clearly good",
    bothDeadTick > 0 && bothDeadTick < 75 && barnDmg >= 12 && ratio >= 1.5,
    "both dead by tick " + bothDeadTick + " — before maturity (75), so they generated 🪙 0; payback on the flanks' grass " +
      "ground would need ~250 ticks at full water (the §3 control generated 🪙 45.8 from the pair over 400 ticks). Barn damage " + barnDmg + ", value destroyed 🪙 " +
      FLANK_PAIR.length * PLANTS.coin.cost + " + barn " + barnDmg + " = " + trade +
      " vs 🪙 " + ANIMALS.chicken.cost + " cost (" + ratio.toFixed(2) + "×)");
}

/* ---------- 2. RUSH vs WEAPONS: the same spots as Snappers — the rush dies ---------- */
{
  const gs = setup();
  for (const [r, c] of FLANK_PAIR) addPlant(gs, "E", "snapper", r, c, 100);
  const fixture = new Set(FLANK_PAIR.map(([r, c]) => key(r, c)));
  const path = routeThrough([9, 2], [[2, 2], [2, 5]]);
  const chicken = addChicken(gs, 9, 2, path);
  run(gs, 200, fixture);
  const chickenGone = !gs.sides.P.animals.includes(chicken);
  const survivors = FLANK_PAIR.filter(([r, c]) => gs.sides.E.plants[key(r, c)]);
  const barnDmg = 200 - gs.sides.E.barnHP;
  // BALANCE FINDING, RE-MEASURED TWICE (2026-12-05): on the dealt
  // layouts (grass flanks) the defended-flank contract held — the
  // rush died, a Snapper stood, the barn was untouched. On the
  // first canonical bands (BOTH home rows arid) it flipped: the
  // ×0.7 pair fell and the barn took 24. NOW, with arid cut back
  // to the back row only (the player's call), the pair stands on
  // GRASS again and the contract is BACK: the Chicken duels the
  // full-strength Snappers (60 HP, 12-damage bites) one at a time,
  // kills the first, and dies to the second (standing at 40 HP)
  // without ever reaching the barn. The rusher's trade is BAD
  // (🪙 30 for 🪙 10 of plants and no barn damage). The back-row
  // spots of the 4-spot variant remain arid — a flower spot, per
  // the earlier finding — but the row-1 flank pair is a weapon
  // spot again. Recorded, NOT retuned.
  console.log("FINDING  RUSH vs WEAPONS: with arid back to the back row only, the grass flank pair HOLDS — one Snapper stands at 40 HP, the barn is untouched, the rush dies for a bad trade");
  check("RUSH vs WEAPONS (back-row-only arid): one grass Snapper stands, the barn is untouched, the rusher dies — the flanks are a weapon spot again",
    chickenGone && survivors.length === 1 && barnDmg === 0,
    "chicken dead: " + chickenGone + ", snappers standing: " + survivors.length + "/2 (" +
      FLANK_PAIR.map(([r, c]) => {
        const p = gs.sides.E.plants[key(r, c)];
        return p ? Math.ceil(p.hp) + " HP" : "dead";
      }).join(", ") + "), barn damage: " + barnDmg +
      " — rusher spent 🪙 " + ANIMALS.chicken.cost + " to destroy 🪙 " +
      (FLANK_PAIR.length - survivors.length) * PLANTS.snapper.cost + " of plants and deal " + barnDmg + " barn damage");
}

/* ---------- 3. CONTROL: the farm left alone pays back ---------- */
{
  const gs = setup();
  for (const [r, c] of FLANK_PAIR) addPlant(gs, "E", "coin", r, c, 0);
  const fixture = new Set(FLANK_PAIR.map(([r, c]) => key(r, c)));
  run(gs, 400, fixture);
  const generated = FLANK_PAIR.reduce((s, [r, c]) => s + (gs.sides.E.plants[key(r, c)]?.coinsGen ?? 0), 0);
  const alive = FLANK_PAIR.filter(([r, c]) => gs.sides.E.plants[key(r, c)]).length;
  check("CONTROL: the unpunished pair pays back its 🪙 20 cost",
    generated >= 20 && alive === 2,
    "generated 🪙 " + generated.toFixed(1) + " over 400 ticks, flowers standing: " + alive + "/2");
}

/* ---------- 4. COUNTER: a hand-launched pressure Chicken answers the 4-spot farm ---------- */
{
  // RE-PURPOSED (2026-12-05): this section ran on player-side
  // autoplay — Seed Attack's pressure mode auto-launched the
  // counter. Autoplay is retired; the counter is now the player's
  // own hand: ONE Chicken launched down a route drawn over the
  // flank plantings. The tactic's evaluation still reads the farm
  // the same way (the hunt holds on ROI — two clusters of two are
  // 🪙 20 each, under the 🪙 30 gate), which is exactly why the
  // answer is a pressure launch and not a hunt.
  const gs = setup();
  for (const [r, c] of FLANK_FOUR) addPlant(gs, "E", "coin", r, c, 10);
  const fixture = new Set(FLANK_FOUR.map(([r, c]) => key(r, c)));
  setBarnRules(gs, "P", { seedHunter: { enabled: true } }, false); // the advice-side evaluation reads the tactic as enabled
  const ev0 = evaluateSeedAttack(gs);
  const path = routeThrough([9, 2], [[1, 2], [1, 5]]);
  addChicken(gs, 9, 2, path);
  run(gs, 250, fixture);
  const dead = FLANK_FOUR.filter(([r, c]) => !gs.sides.E.plants[key(r, c)]).length;
  const barnDmg = 200 - gs.sides.E.barnHP;
  check("COUNTER: a hand-launched Chicken routed over the flank plantings eats the farm",
    ev0.holdReason === "roi" && dead >= 2,
    "eval at open: holdReason " + ev0.holdReason + " (two clusters of two = 🪙 20 each, under the 🪙 30 gate), " +
      "flowers eaten: " + dead + "/4, barn damage: " + barnDmg + " (the farmer killed the rusher at the barn after its meal — the farm is the counter's prize, the barn bite is gravy)");
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
