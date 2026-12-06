// Balance sim for Seed Tower Defense.
//
// Runs the REAL engine (client/src/game.ts) headlessly on small controlled
// setups and checks the standard matchups the design calls for:
//
//  - Gold equivalence: every seed costs 10. An animal should beat somewhat
//    less than its own cost in plants encountered one at a time (sequential),
//    lose to ~its cost in plants when they can all focus-fire it from a
//    good formation, and beat a tight cluster anyway if it has an area
//    attack (the Pig's trample) — spacing is the counter to the trample.
//  - The 1v1 floor: even the weakest animal beats any single plant,
//    approach damage included.
//  - Brambles are the exception: an animal may lose to its cost in brambles.
//  - Barn threshold: no separate barn-damage stat (a barn bite deals the
//    animal's ordinary attack damage). Against the ONE starting farmer
//    defending (base pitchfork damage retuned 20 → 40 for the
//    one-farmer model — the same total DPS the old pair dealt), 1 pig
//    fails comfortably, 2 simultaneous pigs still fail, and 3
//    simultaneous pigs destroy the barn.
//  - Plant-vs-plant ordering by range: at 1 tile Bramble > Snapper > Pod;
//    the Pod only wins fights it can shoot from outside the other's reach.
//
// Run with: bun sim/balance.ts   (exit code 1 if any check fails)

import {
  ANIMALS, ATTACK_PERIOD, COLS, PLANTS, ROWS, dist, freshGame, gameTick, key, plantRangeContains, queueRepairUnit, setBarnRules,
  type Animal, type AnimalId, type Family, type GameState, type PlantId, type SideId,
} from "../client/src/game";

// Deterministic: 0.99 keeps the AI's random branch on its harmless
// policy-change path; AI spawns are pruned after every tick regardless.
// (Movement needs no pinning anymore — routes are deterministic.)
Math.random = () => 0.99;

/** Unit stats are measured on PLAIN GRASS. Soil is a match-level
 *  feature (the lifecycle suites measure it on the real layout); a
 *  duel's numbers must be the PLANTS/ANIMALS numbers themselves, not
 *  those numbers bent by whatever soil a fixture tile happened to
 *  draw — an arid Pod deals half damage and a fertile Bramble has
 *  half-again the HP, which would silently rewrite every matchup
 *  this suite exists to pin down. */
function plainGround(gs: GameState): GameState {
  gs.terrain = "n".repeat(ROWS * COLS);
  return gs;
}

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = plainGround(freshGame());
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  return gs;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number): void {
  const def = PLANTS[species];
  gs.sides[side].plants[key(r, c)] = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
}

function addAnimal(gs: GameState, species: AnimalId, r: number, c: number): Animal {
  const def = ANIMALS[species];
  const a: Animal = {
    id: gs.uid++, side: "E", species,
    hp: def.hp, maxHp: def.hp,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: [], pathFull: [], attackMode: "enroute", barnTold: false,
  };
  gs.sides.E.animals.push(a);
  return a;
}

interface Outcome {
  animalAlive: boolean;
  animalHp: number;
  plantsLeft: number;
  barnBitten: boolean;
  ticks: number;
}

/** Enemy (E) animal vs player (P) plants. Runs until the animal dies, all
 *  plants die, the animal bites the P barn, or maxTicks elapse. */
function runMatch(gs: GameState, animal: Animal, maxTicks = 900): Outcome {
  let ticks = 0;
  while (ticks < maxTicks) {
    gameTick(gs);
    ticks++;
    // Prune anything the AI added — the test owns the board.
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x === animal);
    if (!gs.sides.E.animals.includes(animal)) break;
    if (Object.keys(gs.sides.P.plants).length === 0) break;
    if (gs.sides.P.barnHP < 200) break;
  }
  return {
    animalAlive: gs.sides.E.animals.includes(animal),
    animalHp: Math.max(0, Math.ceil(animal.hp)),
    plantsLeft: Object.keys(gs.sides.P.plants).length,
    barnBitten: gs.sides.P.barnHP < 200,
    ticks,
  };
}

/* ---------- 0. uniform seed cost ---------- */
{
  const costs = Object.values(PLANTS).map((p) => p.cost);
  check("all seeds cost 10", costs.every((c) => c === 10), "costs: " + costs.join("/"));
}

/* ---------- 1. the 1v1 floor: weakest animal beats any single plant ---------- */
for (const sp of ["snapper", "pod", "bramble", "coin"] as PlantId[]) {
  const gs = setup();
  addPlant(gs, "P", sp, 8, 3);
  const a = addAnimal(gs, "chicken", 6, 3);
  const o = runMatch(gs, a);
  check("chicken 1v1 " + sp, o.animalAlive && o.plantsLeft === 0,
    "chicken HP left " + o.animalHp + ", plants left " + o.plantsLeft + ", " + o.ticks + " ticks");
}
for (const sp of ["snapper", "pod", "bramble"] as PlantId[]) {
  const gs = setup();
  addPlant(gs, "P", sp, 8, 3);
  const a = addAnimal(gs, "pig", 6, 3);
  const o = runMatch(gs, a);
  check("pig 1v1 " + sp, o.animalAlive && o.plantsLeft === 0,
    "pig HP left " + o.animalHp + ", plants left " + o.plantsLeft);
  const gs2 = setup();
  addPlant(gs2, "P", sp, 8, 3);
  const g = addAnimal(gs2, "goat", 6, 3);
  const o2 = runMatch(gs2, g);
  check("goat 1v1 " + sp, o2.animalAlive && o2.plantsLeft === 0,
    "goat HP left " + o2.animalHp + ", plants left " + o2.plantsLeft);
}

/* ---------- 2. two focusing plants are a real fight for the chicken ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "bramble", 7, 3);
  addPlant(gs, "P", "snapper", 8, 3);
  const a = addAnimal(gs, "chicken", 5, 3);
  const o = runMatch(gs, a);
  check("chicken dies to bramble+snapper", !o.animalAlive && o.plantsLeft >= 1,
    "chicken alive=" + o.animalAlive + ", plants left " + o.plantsLeft);
}
{
  const gs = setup();
  addPlant(gs, "P", "snapper", 7, 3);
  addPlant(gs, "P", "snapper", 9, 3);
  const a = addAnimal(gs, "chicken", 5, 3);
  const o = runMatch(gs, a);
  check("chicken survives two snappers, mauled", o.animalAlive && o.plantsLeft === 0 && o.animalHp <= 60,
    "chicken HP left " + o.animalHp + ", plants left " + o.plantsLeft);
}
{
  const gs = setup();
  addPlant(gs, "P", "pod", 5, 3);
  addPlant(gs, "P", "pod", 9, 3);
  const a = addAnimal(gs, "chicken", 4, 3);
  const o = runMatch(gs, a);
  check("chicken beats two sequential pods (20g < its 30g)", o.animalAlive && o.plantsLeft === 0,
    "chicken HP left " + o.animalHp + ", plants left " + o.plantsLeft);
}
{
  const gs = setup();
  addPlant(gs, "P", "pod", 4, 3);
  addPlant(gs, "P", "pod", 8, 3);
  addPlant(gs, "P", "pod", 9, 3);
  const a = addAnimal(gs, "chicken", 3, 3);
  const o = runMatch(gs, a);
  // RECALIBRATED 2026-12-05 (the player's glass-cannon call: Pod HP
  // 35 → 30, the Coinflower's frailty, once plant-vs-plant sniping
  // landed): this check used to assert the chicken does NOT clear
  // three sequential pods. At 30 HP it now does — barely, walking
  // away at 5 HP. The flip is the requested trade working as priced,
  // recorded here rather than retuned away.
  // RE-PINNED again 2026-12-05 (pea damage 7 → 6): the same clear
  // now costs the chicken 90 HP instead of 105 — it walks away at
  // 20 HP. Still a Pyrrhic clear (it dies to any further contact),
  // but measurably less glassy from the attacker's side; recorded,
  // not retuned.
  check("chicken beats three sequential pods (30g = its cost) and is left badly mauled (glass-cannon pods, 30 HP, pea 6)", o.animalAlive && o.plantsLeft === 0 && o.animalHp <= 20,
    "chicken alive=" + o.animalAlive + " HP " + o.animalHp + ", plants left " + o.plantsLeft);
}

/* ---------- 3. pig gold equivalence (pig = 50g, plants = 10g each) ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 4, 3);
  addPlant(gs, "P", "pod", 6, 3);
  addPlant(gs, "P", "pod", 8, 3);
  const a = addAnimal(gs, "pig", 3, 3);
  const o = runMatch(gs, a);
  check("pig beats 3 sequential pods (30g)", o.animalAlive && o.plantsLeft === 0,
    "pig HP left " + o.animalHp + ", plants left " + o.plantsLeft + ", " + o.ticks + " ticks");
}
{
  const gs = setup();
  addPlant(gs, "P", "snapper", 4, 3);
  addPlant(gs, "P", "snapper", 6, 3);
  addPlant(gs, "P", "snapper", 8, 3);
  const a = addAnimal(gs, "pig", 3, 3);
  const o = runMatch(gs, a);
  check("pig beats 3 sequential snappers (30g)", o.animalAlive && o.plantsLeft === 0,
    "pig HP left " + o.animalHp + ", plants left " + o.plantsLeft);
}
{
  // Formation (40g): the canonical anti-pig layout — a Bramble in front
  // taxing every bite with thorns, Pod Shooters behind it OUTSIDE the
  // trample's reach, firing over it while the pig chews. (Under the old
  // radius-5 pod this was four pods spaced in the lane; at the 5×5-block
  // reach a spaced line can no longer focus-fire — the bramble-front
  // formation is what "good formation" means now.) Focus fire + thorns
  // wins; the same gold as a tight cluster (next check) does not.
  const gs = setup();
  addPlant(gs, "P", "bramble", 6, 3);
  addPlant(gs, "P", "pod", 7, 2);
  addPlant(gs, "P", "pod", 7, 4);
  addPlant(gs, "P", "pod", 8, 3);
  const a = addAnimal(gs, "pig", 3, 3);
  const o = runMatch(gs, a);
  check("pig LOSES to bramble-front formation (40g, thorns + focus fire)", !o.animalAlive && o.plantsLeft >= 1,
    "pig alive=" + o.animalAlive + " HP " + o.animalHp + ", plants left " + o.plantsLeft);
}
{
  // The same 40g in a tight 2x2 cluster: the trample hits several at once.
  const gs = setup();
  addPlant(gs, "P", "pod", 7, 3);
  addPlant(gs, "P", "pod", 7, 4);
  addPlant(gs, "P", "pod", 8, 3);
  addPlant(gs, "P", "pod", 8, 4);
  const a = addAnimal(gs, "pig", 5, 3);
  const o = runMatch(gs, a);
  check("pig beats 4 clustered pods (40g, trample AoE)", o.animalAlive && o.plantsLeft === 0,
    "pig HP left " + o.animalHp + ", plants left " + o.plantsLeft);
}
{
  // Brambles are the exception: thorns make the pig pay per bite.
  const gs = setup();
  addPlant(gs, "P", "bramble", 5, 3);
  addPlant(gs, "P", "bramble", 7, 3);
  addPlant(gs, "P", "bramble", 8, 3);
  const a = addAnimal(gs, "pig", 4, 3);
  const o = runMatch(gs, a);
  check("pig LOSES to 3 brambles (30g, thorns exception)", !o.animalAlive && o.plantsLeft >= 1,
    "pig alive=" + o.animalAlive + " HP " + o.animalHp + ", brambles left " + o.plantsLeft);
}
{
  // Spread across the map, the same 30g of pods can't focus: the pig
  // crosses the whole board and reaches the barn.
  const gs = setup();
  addPlant(gs, "P", "pod", 4, 1);
  addPlant(gs, "P", "pod", 7, 6);
  addPlant(gs, "P", "pod", 10, 1);
  const a = addAnimal(gs, "pig", 2, 3);
  const o = runMatch(gs, a, 600);
  check("pig crosses the map vs 3 spread pods (30g) and bites the barn", o.barnBitten,
    "barn bitten=" + o.barnBitten + ", pig HP " + o.animalHp + ", " + o.ticks + " ticks");
}

/* ---------- 4. goat gold equivalence (goat = 40g, the fast animal) ----------
   The redesigned Goat: no family targeting — speed is its identity
   (a step every 3 ticks), 150 HP, a Pig-weight bite. Sequential pods
   are the crossing test: it spends less time in each footprint than
   a Chicken does, so it should clear the same 30g line healthier. */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 4, 3);
  addPlant(gs, "P", "pod", 8, 3);
  addPlant(gs, "P", "pod", 9, 3);
  const a = addAnimal(gs, "goat", 3, 3);
  const o = runMatch(gs, a);
  check("goat beats 3 sequential pods (30g)", o.animalAlive && o.plantsLeft === 0,
    "goat HP left " + o.animalHp + ", plants left " + o.plantsLeft);
}

/* ---------- 5. plant-vs-plant duels (analytic, same stat table) ----------
   HISTORY: this model was written when plants never fought plants
   in the live engine (they shot animals only) — the RPS existed
   here and nowhere else, which the player caught in live play on
   2026-12-05 (his Pod stood in range of a Bramble, not shooting).
   The live engine fights plants now (sim/plant-combat.ts pins it
   through gameTick); this analytic replay stays as the cheap
   cross-check, with its rules matched to the live ones: both
   plants strike on the ONE shared beat (ATTACK_PERIOD) whenever
   the other is inside their range footprint, and Bramble thorns
   are CONTACT-ONLY — they answer a hit only from an adjacent tile
   (distance ≤ 1); a Pod plinking from range 2 takes zero thorns.
   (The pre-fix model dealt thorns at any range.) The two plants
   sit `distanceTiles` apart on the same row, so the footprint
   check is plantRangeContains at offset (distance, 0). Both at
   full water (eff 1). */
function duel(aId: PlantId, bId: PlantId, distanceTiles: number): PlantId | "draw" {
  const A = PLANTS[aId];
  const B = PLANTS[bId];
  let hpA = A.hp;
  let hpB = B.hp;
  let cdA = 0;
  let cdB = 0;
  for (let t = 0; t < 2000; t++) {
    let toB = 0;
    let toA = 0;
    if (cdA <= 0 && A.dmg > 0 && plantRangeContains(A, distanceTiles, 0)) { toB = A.dmg; cdA = ATTACK_PERIOD; }
    if (cdB <= 0 && B.dmg > 0 && plantRangeContains(B, distanceTiles, 0)) { toA = B.dmg; cdB = ATTACK_PERIOD; }
    if (toB > 0 && bId === "bramble" && distanceTiles <= 1) toA += PLANTS.bramble.thorns;
    if (toA > 0 && aId === "bramble" && distanceTiles <= 1) toB += PLANTS.bramble.thorns;
    hpA -= toA;
    hpB -= toB;
    cdA--;
    cdB--;
    if (hpA <= 0 && hpB <= 0) return "draw";
    if (hpB <= 0) return aId;
    if (hpA <= 0) return bId;
  }
  return "draw";
}
check("duel @1 tile: bramble > snapper", duel("bramble", "snapper", 1) === "bramble", "winner " + duel("bramble", "snapper", 1));
check("duel @1 tile: snapper > pod", duel("snapper", "pod", 1) === "snapper", "winner " + duel("snapper", "pod", 1));
check("duel @1 tile: bramble > pod", duel("bramble", "pod", 1) === "bramble", "winner " + duel("bramble", "pod", 1));
check("duel @2 tiles: pod > snapper (outside the snapper's 3×3, inside the pod's 5×5)", duel("pod", "snapper", 2) === "pod", "winner " + duel("pod", "snapper", 2));
check("duel @2 tiles: pod > bramble (thorns are contact-only — the Pod plinks free)", duel("pod", "bramble", 2) === "pod", "winner " + duel("pod", "bramble", 2));

/* ---------- 6. attack-area highlight data ----------
   Every attack must record the tiles it hit so the board can flash them:
   the pig's trample records the whole area, a plant's shot its target. */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 8, 3);
  addPlant(gs, "P", "pod", 8, 4);
  addPlant(gs, "P", "pod", 9, 3);
  addPlant(gs, "P", "pod", 9, 4);
  const a = addAnimal(gs, "pig", 6, 3);
  let pigFx = 0;
  let plantFx = 0;
  for (let i = 0; i < 200 && gs.sides.E.animals.includes(a); i++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x === a);
    if ((a.fxT ?? 0) > 0) pigFx = Math.max(pigFx, (a.fxTiles ?? []).length);
    for (const k of Object.keys(gs.sides.P.plants)) {
      const p = gs.sides.P.plants[k]!;
      if ((p.fxT ?? 0) > 0 && (p.fxTiles ?? []).length > 0) plantFx = 1;
    }
  }
  check("pig trample highlight covers the area (≥2 tiles)", pigFx >= 2, "max fx tiles on one slam: " + pigFx);
  check("plant shot highlight records its target tile", plantFx === 1, "plant fx seen: " + (plantFx === 1));
}

/* ---------- 7. barn threshold: pigs vs the one starting farmer ----------
   There is no separate barn-damage stat — a barn bite deals the animal's
   ordinary attack damage, and a Pig SLAM deals its 12 per barn tile its
   frontal row overlaps (the OVERLAP RULE, the player's call 2026-12-05:
   per-tile damage × barn tiles covered — the siege pigs stand square
   in front of the 2-wide barn, so their slams connect on both tiles
   for 24). On the shared beat — one slam every ATTACK_PERIOD ticks,
   like every attack. With the ONE starting farmer defending (and no
   plants), the threshold RE-MEASURED under the overlap rule (the
   reason for this recalibration — the old line was 140 / 20 /
   destroyed-in-11 under the flat 12): 1 pig still fails (the farmer
   kills it) but the barn takes 120 doing it; 2 simultaneous pigs now
   DESTROY the barn before the farmer can kill either; 3 pigs do it
   in 6 ticks. Pigs start in front of the barn (row 11), all at once. */
function pigSiege(nPigs: number): { barnHP: number; pigsLeft: number; ticks: number } {
  const gs = plainGround(freshGame()); // keeps P's one starting farmer
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  const spots = [
    { r: 11, c: 3 },
    { r: 11, c: 4 },
    { r: 11, c: 2 },
  ];
  for (let i = 0; i < nPigs; i++) {
    const a = addAnimal(gs, "pig", spots[i]!.r, spots[i]!.c);
    a.id = 900 + i;
  }
  let ticks = 0;
  while (ticks < 900) {
    gameTick(gs);
    ticks++;
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x.id >= 900);
    if (gs.sides.P.barnHP <= 0) break;
    if (gs.sides.E.animals.length === 0) break;
  }
  return { barnHP: Math.max(0, gs.sides.P.barnHP), pigsLeft: gs.sides.E.animals.length, ticks };
}
{
  const o = pigSiege(1);
  check("1 pig vs the one defending farmer: still fails — the farmer kills it — but connecting slams (×2) leave the barn at 80", o.pigsLeft === 0 && o.barnHP === 80,
    "barn HP " + o.barnHP + "/200, pigs left " + o.pigsLeft + ", " + o.ticks + " ticks (was 140 under the flat 12)");
}
{
  const o = pigSiege(2);
  check("2 simultaneous pigs vs the one defending farmer: NOW DESTROY the barn (the overlap rule's headline move)", o.barnHP <= 0 && o.pigsLeft === 2,
    "barn HP " + o.barnHP + "/200, pigs left " + o.pigsLeft + ", " + o.ticks + " ticks (was: both died, barn at 20)");
}
{
  const o = pigSiege(3);
  check("3 simultaneous pigs vs the one defending farmer: barn destroyed, in 6 ticks", o.barnHP <= 0 && o.ticks <= 8,
    "barn HP " + o.barnHP + "/200, pigs left " + o.pigsLeft + ", " + o.ticks + " ticks (was ~11 under the flat 12)");
}

/* ---------- 8. Repair is a QUEUED MANUAL UNIT — never automatic ----------
   Repair was removed from the farmer's automatic jobs entirely: with
   a damaged barn and a thirsty plant and NO queued units, he waters
   and the barn HP never climbs on its own. Auto-repair exists only
   as a posted rule (autoRepairPct): below the threshold he queues
   units himself; at/above it, nothing happens. */
function departScenario(): GameState {
  const gs = plainGround(freshGame());
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  gs.sides.P.barnHP = 150;
  addPlant(gs, "P", "snapper", 8, 3);
  gs.sides.P.plants[key(8, 3)]!.drops = 1; // thirsty
  gs.sides.P.water = 10;
  return gs;
}
{
  const gs = departScenario();
  const f = gs.sides.P.farmers[0]!;
  let sawWater = false;
  for (let i = 0; i < 30; i++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    if (f.state === "water") sawWater = true;
  }
  check("no queued units: the farmer waters and NEVER auto-repairs",
    sawWater && gs.sides.P.barnHP === 150,
    "farmer watered: " + sawWater + ", barn HP still " + gs.sides.P.barnHP + " after 30 ticks");
}
{
  // Posted auto-repair rule at 50%: barn at 90/200 (below) → he queues
  // units himself and HP climbs in 10s; barn at 150/200 (above) → the
  // rule stays quiet and nothing is queued.
  const gs = departScenario();
  gs.sides.P.barnHP = 90;
  setBarnRules(gs, "P", { autoRepairPct: 50 }, false);
  gs.sides.P.coins = 45;
  for (let i = 0; i < 40; i++) {
    gameTick(gs);
    gs.sides.E.plants = {};
  }
  check("auto-repair rule (below 50%): units queue themselves, HP climbs by 10s",
    gs.sides.P.barnHP > 90 && (gs.sides.P.barnHP - 90) % 10 === 0,
    "barn HP 90 → " + gs.sides.P.barnHP + " after 40 ticks");
}
{
  const gs = departScenario();
  gs.sides.P.barnHP = 150; // 75% — above the 50% threshold
  setBarnRules(gs, "P", { autoRepairPct: 50 }, false);
  for (let i = 0; i < 20; i++) {
    gameTick(gs);
    gs.sides.E.plants = {};
  }
  const f = gs.sides.P.farmers[0]!;
  check("auto-repair rule (above threshold): nothing queued, HP unchanged",
    gs.sides.P.barnHP === 150 && !f.tasks.some((t) => t.kind === "repair"),
    "barn HP " + gs.sides.P.barnHP + ", repair tasks: " + f.tasks.filter((t) => t.kind === "repair").length);
}

/* ---------- 10. Barn Rules: partial bucket, stay-home, bell + defense response ----------
   The remaining deterministic rules, each checked against the engine. */
{
  // Partial-bucket rule OFF: 2 drops in the tank (< bucket cap 3) and a
  // thirsty plant — nobody leaves. ON: a farmer leaves with the 2 drops.
  const mk = (partialBucket: boolean): GameState => {
    const gs = plainGround(freshGame());
    gs.sides.E.farmers = [];
    gs.sides.E.seedQueue = [];
    gs.sides.P.seedQueue = [];
    setBarnRules(gs, "P", { partialBucket }, false);
    addPlant(gs, "P", "snapper", 6, 3);
    gs.sides.P.plants[key(6, 3)]!.drops = 1;
    gs.sides.P.water = 2;
    return gs;
  };
  const off = mk(false);
  gameTick(off);
  const offStates = off.sides.P.farmers.map((f) => f.state);
  const on = mk(true);
  gameTick(on);
  const onFarmer = on.sides.P.farmers.find((f) => f.state === "water");
  check("partial-bucket OFF: no departure on 2 drops; ON: farmer leaves with them",
    offStates.every((s) => s !== "water") && !!onFarmer && onFarmer.bucketDrops === 2,
    "off states: " + offStates.join("/") + " · on: " + (onFarmer ? "watering with " + onFarmer.bucketDrops + " drops" : "nobody left"));
}
{
  // Stay-home rule (one-farmer model): THE farmer never takes a field
  // job — with the rule on, a thirsty plant and a full tank still don't
  // send him out; with it off, the same setup sends him watering.
  const mk = (stayHome: boolean): GameState => {
    const gs = plainGround(freshGame());
    gs.sides.E.farmers = [];
    gs.sides.E.seedQueue = [];
    gs.sides.P.seedQueue = [];
    setBarnRules(gs, "P", { stayHome }, false);
    addPlant(gs, "P", "snapper", 6, 3);
    gs.sides.P.plants[key(6, 3)]!.drops = 1;
    gs.sides.P.water = 10;
    for (let i = 0; i < 3; i++) {
      gameTick(gs);
      gs.sides.E.plants = {};
    }
    return gs;
  };
  const on = mk(true);
  const off = mk(false);
  const onState = on.sides.P.farmers[0]!.state;
  const offState = off.sides.P.farmers[0]!.state;
  check("stay-home ON: the farmer stays at the barn (no field job); OFF: he goes watering",
    onState !== "water" && onState !== "seed" && offState === "water",
    "on: " + onState + " · off: " + offState);
}
{
  // Bell rule: a farmer out watering when a threat enters the ring.
  // "finish": he keeps watering. "drop": he abandons the route at once.
  const mk = (bell: "drop" | "finish"): GameState => {
    const gs = plainGround(freshGame());
    gs.sides.E.farmers = [];
    gs.sides.E.seedQueue = [];
    gs.sides.P.seedQueue = [];
    setBarnRules(gs, "P", { bell }, false);
    addPlant(gs, "P", "snapper", 6, 3);
    gs.sides.P.plants[key(6, 3)]!.drops = 1;
    gs.sides.P.water = 10;
    gameTick(gs); // farmers depart on water routes
    gs.sides.E.plants = {};
    // Park an enemy animal inside the defense ring (next to the barn).
    const a = addAnimal(gs, "chicken", 9, 2);
    a.side = "E";
    return gs;
  };
  const fin = mk("finish");
  gameTick(fin);
  const finStates = fin.sides.P.farmers.map((f) => f.state);
  const drop = mk("drop");
  gameTick(drop);
  const dropStates = drop.sides.P.farmers.map((f) => f.state);
  check("bell FINISH: watering farmer keeps watering; bell DROP: he defends at once",
    finStates.includes("water") && dropStates.includes("defend") && !dropStates.includes("water"),
    "finish: " + finStates.join("/") + " · drop: " + dropStates.join("/"));
}
{
  // No pitchfork swap: the farmer always carries his fork, so when the
  // bell rings (drop) a farmer caught out watering goes STRAIGHT to the
  // threat — the chicken takes pitchfork damage without the farmer ever
  // having to reach the barn first.
  const gs = plainGround(freshGame());
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  setBarnRules(gs, "P", { bell: "drop" }, false);
  addPlant(gs, "P", "snapper", 6, 3);
  gs.sides.P.plants[key(6, 3)]!.drops = 1;
  gs.sides.P.water = 10;
  gameTick(gs); // farmer heads out watering
  gs.sides.E.plants = {};
  const a = addAnimal(gs, "chicken", 9, 2);
  a.side = "E";
  const chicken = gs.sides.E.animals[0]!;
  let defended = false;
  for (let t = 0; t < 60 && chicken.hp >= ANIMALS.chicken.hp; t++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    if (gs.sides.P.farmers.some((f) => f.state === "defend")) defended = true;
  }
  check("no swap trip: field farmer goes straight to the ring threat and hits it",
    defended && chicken.hp < ANIMALS.chicken.hp,
    "defended: " + defended + ", chicken HP " + chicken.hp + "/" + ANIMALS.chicken.hp);
}
{
  // Peaceful in the field: an animal OUTSIDE the defense ring is never
  // fought, even while it marches past the working farmer — no defend
  // state, no pitchfork damage. He fights only in the ring.
  const gs = plainGround(freshGame());
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  addPlant(gs, "P", "snapper", 8, 3);
  gs.sides.P.plants[key(8, 3)]!.drops = 1;
  gs.sides.P.plants[key(8, 3)]!.age = 0; // a seed — it can't bite back, so any chicken damage could only be the farmer's
  gs.sides.P.water = 10;
  const a = addAnimal(gs, "chicken", 7, 3);
  a.side = "E";
  const chicken = gs.sides.E.animals[0]!;
  let defended = false;
  for (let t = 0; t < 8; t++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    if (gs.sides.P.farmers.some((f) => f.state === "defend")) defended = true;
  }
  check("peaceful in the field: animal outside the ring is never fought",
    !defended && chicken.hp === ANIMALS.chicken.hp,
    "defended: " + defended + ", chicken HP " + chicken.hp + "/" + ANIMALS.chicken.hp);
}

/* ---------- 9. one farmer, one route: his trip is sized by his bucket ----------
   (The old two-farmer claiming check is retired with the second
   farmer: with one farmer there is nobody to collide with. What
   remains worth pinning is that his single water route is planned up
   to his bucket — thirsty plants at 1 drop need 2 drops each, and a
   3-drop bucket means a 2-plant route, nearest first.) */
{
  const gs = plainGround(freshGame());
  gs.sides.E.farmers = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.seedQueue = [];
  for (const [r, c] of [[7, 1], [7, 6], [10, 1], [10, 6], [8, 3]] as [number, number][]) {
    addPlant(gs, "P", "snapper", r, c);
    gs.sides.P.plants[key(r, c)]!.drops = 1;
  }
  gs.sides.P.water = 10;
  gameTick(gs);
  gs.sides.E.plants = {};
  const watering = gs.sides.P.farmers.filter((f) => f.state === "water");
  const route = watering[0]?.route ?? [];
  check("one farmer departs with a bucket-sized route (2 of 5 thirsty plants)",
    gs.sides.P.farmers.length === 1 && watering.length === 1 && route.length === 2,
    "farmers: " + gs.sides.P.farmers.length + ", route: [" + route.join(" ") + "]");
}

/* ---------- 11. en-route adjacency attacks ----------
   The one behavior model engages plants BESIDE the route, not just
   on it: a chicken whose drawn route passes adjacent to (not over)
   a freshly planted seed stops, kills it, and resumes its route.
   The retired attack-mode toggle changes nothing: an animal still
   carrying the old "onarrival" flag from a pre-retirement save
   behaves identically — there is no second behavior anymore. */
function adjacencyRun(attackMode: "enroute" | "onarrival"): { plantAlive: boolean; plantHp: number; pathLeft: number } {
  const gs = setup();
  addPlant(gs, "P", "snapper", 7, 3);
  gs.sides.P.plants[key(7, 3)]!.age = 0; // a seed, just planted
  const a = addAnimal(gs, "chicken", 8, 1);
  a.attackMode = attackMode;
  a.path = ["8,2", "8,3", "8,4", "8,5", "8,6"];
  a.pathFull = a.path.slice();
  for (let t = 0; t < 160; t++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x === a);
    if (!gs.sides.E.animals.includes(a)) break;
  }
  const plant = gs.sides.P.plants[key(7, 3)];
  return { plantAlive: !!plant, plantHp: plant ? plant.hp : 0, pathLeft: a.path.length };
}
{
  const o = adjacencyRun("enroute");
  check("adjacency: chicken stops for a seed BESIDE its route, kills it, resumes",
    !o.plantAlive && o.pathLeft <= 2,
    "plant alive: " + o.plantAlive + ", route tiles left after the kill: " + o.pathLeft);
}
{
  const o = adjacencyRun("onarrival");
  check("retired toggle: an animal flagged 'onarrival' by an old save behaves the same — it stops for the seed too",
    !o.plantAlive && o.pathLeft <= 2,
    "plant alive: " + o.plantAlive + ", route tiles left after the kill: " + o.pathLeft);
}

/* ---------- 12. repair UNITS: queued by hand, 10 HP + 1 coin charged on completion ----------
   Repair is a queued manual unit in the farmer's immediate queue:
   each press of the Repair button queues one unit = 10 ticks of his
   work at the barn, restoring 10 HP and charging 1 coin WHEN THE
   WORK IS DONE (never up front). With no coins he finishes the unit
   and HOLDS it — HP frozen, still on the job — until a coin lands;
   the next queued unit then proceeds the same way. */
{
  const mk = (coins: number): GameState => {
    const gs = plainGround(freshGame());
    gs.sides.E.farmers = [];
    gs.sides.E.seedQueue = [];
    gs.sides.P.seedQueue = [];
    gs.sides.P.barnHP = 100;
    gs.sides.P.coins = coins;
    gs.sides.P.coinFrac = 0;
    return gs;
  };
  // Rich: queue 10 units against 100 HP of damage. Side economy also
  // drips coins in during the run (0.25/tick), so measure the SPEND
  // as the shortfall vs an identical no-repair control run.
  const rich = mk(45);
  const control = mk(45);
  control.sides.P.barnHP = 200; // nothing to repair
  const rf = rich.sides.P.farmers[0]!;
  for (let i = 0; i < 10; i++) queueRepairUnit(rich, "P", rf.id);
  for (let i = 0; i < 400 && rich.sides.P.barnHP < 200; i++) {
    gameTick(rich);
    gameTick(control);
    rich.sides.E.plants = {};
    control.sides.E.plants = {};
  }
  const spent = Math.round(control.sides.P.coins - rich.sides.P.coins);
  check("repair units: 10 queued units restore exactly 100 HP for exactly 10 coins (charged on completion)",
    rich.sides.P.barnHP === 200 && spent === 10,
    "barn HP 100 → " + rich.sides.P.barnHP + ", coins spent on repair: " + spent);
  // Broke: queue 2 units with 0 coins. He works the first unit and
  // HOLDS it finished — HP frozen at 100, still in state "repair" —
  // until 1 coin lands; that coin completes exactly one unit (+10),
  // then the second unit is worked and held the same way. (The
  // passive coin drip is zeroed after every tick so "broke" stays
  // broke — otherwise 0.25 coins/tick would pay a unit every 4 ticks.)
  const broke = mk(0);
  const bf = broke.sides.P.farmers[0]!;
  queueRepairUnit(broke, "P", bf.id);
  queueRepairUnit(broke, "P", bf.id);
  const tickBroke = (holdBroke: boolean): void => {
    gameTick(broke);
    broke.sides.E.plants = {};
    broke.sides.P.coinFrac = 0;
    if (holdBroke) broke.sides.P.coins = 0;
  };
  for (let i = 0; i < 30; i++) tickBroke(true);
  const frozenHP = broke.sides.P.barnHP;
  const heldState = bf.state;
  broke.sides.P.coins = 1;
  for (let i = 0; i < 30; i++) tickBroke(false);
  check("repair units broke: a finished unit is HELD unpaid (HP frozen, on the job); 1 coin lands exactly one unit (+10 HP)",
    frozenHP === 100 && heldState === "repair" && broke.sides.P.barnHP === 110 && bf.state === "repair",
    "HP while broke: " + frozenHP + " (farmer state " + heldState + "), after 1 coin: " + broke.sides.P.barnHP +
      " (state now " + bf.state + " — the second unit is worked and held)");
}

/* ---------- info: economy ---------- */
{
  const coin = PLANTS.coin;
  console.log("INFO  coinflower: cost " + coin.cost + ", +1 coin / 14 ticks at 100% → payback ~" +
    (coin.cost * 14) + " ticks at full water");
  console.log("INFO  pig trample: aoe radius " + ANIMALS.pig.aoe + " (Chebyshev), " +
    ANIMALS.pig.plantDmg + " dmg to every plant in it per slam");
}
{
  // Range-footprint coverage picture (NEW shapes: the Pod Shooter's
  // 5×5 block with the corners snipped; the Snapper's 3×3 block): how
  // much of the 14-row board one plant covers from typical spots, and
  // how much of an approach lane sits inside its footprint.
  const cover = (def: (typeof PLANTS)["pod"], r0: number, c0: number): number => {
    let n = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (plantRangeContains(def, r - r0, c - c0)) n++;
      }
    }
    return n;
  };
  const total = ROWS * COLS;
  const laneTiles: number[] = [];
  for (let r = 2; r <= ROWS - 3; r++) {
    if (plantRangeContains(PLANTS.pod, r - 9, 3 - 3)) laneTiles.push(r);
  }
  console.log("INFO  pod coverage (5×5 block, corners snipped): frontline pod at (9,3) covers " +
    cover(PLANTS.pod, 9, 3) + "/" + total + " tiles (" + Math.round((cover(PLANTS.pod, 9, 3) / total) * 100) + "% of the board); " +
    "centre pod at (7,3) covers " + cover(PLANTS.pod, 7, 3) + "/" + total + " (" + Math.round((cover(PLANTS.pod, 7, 3) / total) * 100) + "%); " +
    "a column-3 walker is inside the (9,3) pod's footprint on approach rows " +
    (laneTiles[0] ?? "-") + "-" + (laneTiles[laneTiles.length - 1] ?? "-") + " of rows 2-" + (ROWS - 3) +
    "; snapper at (9,3) covers " + cover(PLANTS.snapper, 9, 3) + "/" + total + " tiles (its 3×3 block)");
  void dist;
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
