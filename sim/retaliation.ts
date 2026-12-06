// Retaliation verification for Seed Tower Defense.
//
// The ONE animal behavior model (the spawn-time attack-mode toggle
// is retired): an animal follows its route, attacks plantings on its
// path, and turns on whatever SHOOTS it — with discipline. These
// checks drive the real engine headlessly:
//
//  R0. Bramble thorns are NOT "being shot": biting a Bramble never
//      marks an attacker and never triggers a beeline.
//  R1. THE BRAMBLE TEST, cheap detour: a Pod Shooter behind a
//      Bramble shoots a passing Chicken — the Chicken IGNORES the
//      Bramble, goes around (detour ≤ budget), and kills the Pod
//      with the Bramble untouched.
//  R2. THE BRAMBLE TEST, expensive detour: the same Pod behind a
//      five-wide Bramble wall — going around costs more than the
//      budget, so the Goat never beelines; it eats the Bramble in
//      front of it, and the Pod takes no damage until that Bramble
//      is down.
//  R3. THE LURE: a Pod beside a Chicken's route shoots it; the
//      Chicken diverts off its route, kills the Pod, then resumes
//      its route.
//  R4. FOCUS LOCK: a Chicken already fighting a Snapper does NOT
//      re-aggro when a second plant (a Pod maturing mid-fight)
//      starts shooting it — the Snapper dies first, the Pod is
//      untouched meanwhile.
//  R5. NO CROSS-MAP CHASES: (a) continuous fresh shots from a Pod
//      walled off beyond the detour budget never produce a beeline;
//      (b) a fresh attacker mark pointing across the map (fixture-
//      set) is never adopted — the path is far beyond budget.
//
// Run with: bun sim/retaliation.ts   (exit code 1 if any check fails)

import {
  PLANTS, freshGame, gameTick, key,
  type Animal, type AnimalId, type GameState, type PlantId, type SideId,
} from "../client/src/game";

// Deterministic, same convention as the other suites: the RNG is
// pinned (routes themselves are deterministic now — nothing
// wanders), and the opponent AI's spawns are pruned after every tick.
Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  return gs;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number, age = 100): void {
  const def = PLANTS[species];
  const mature = age >= 75;
  gs.sides[side].plants[key(r, c)] = {
    side, species, r, c,
    hp: mature ? def.hp : 30, maxHp: mature ? def.hp : 30,
    drops: 3, age, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
}

function addAnimal(gs: GameState, species: AnimalId, r: number, c: number, path: string[]): Animal {
  const def = { chicken: 110, goat: 150, pig: 200 }[species];
  const a: Animal = {
    id: gs.uid++, side: "E", species,
    hp: def, maxHp: def,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: path.slice(), pathFull: path.slice(), attackMode: "enroute", barnTold: false,
  };
  gs.sides.E.animals.push(a);
  return a;
}

/** Tick the fixture: prune whatever the opponent AI added, and keep
 *  the fixture plants watered (thirst is not what is being tested). */
function run(gs: GameState, animal: Animal, ticks: number, observe?: (gs: GameState) => void): void {
  for (let i = 0; i < ticks; i++) {
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x === animal);
    for (const k of Object.keys(gs.sides.P.plants)) {
      const p = gs.sides.P.plants[k]!;
      p.drops = 3;
      p.drainT = 0;
    }
    if (observe) observe(gs);
    if (!gs.sides.E.animals.includes(animal)) break;
  }
}

/* ---------- R0. thorns never mark an attacker ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "bramble", 8, 3);
  const a = addAnimal(gs, "chicken", 7, 3, ["8,3", "9,3"]);
  run(gs, a, 8);
  const bramble = gs.sides.P.plants[key(8, 3)];
  check("R0 thorns: biting a Bramble marks no attacker and starts no beeline",
    !!bramble && bramble.hp < PLANTS.bramble.hp && a.lastAttackerKey === undefined && a.retaliateKey === undefined,
    "bramble HP " + (bramble?.hp ?? "dead") + "/" + PLANTS.bramble.hp +
      ", lastAttacker: " + a.lastAttackerKey + ", retaliate: " + a.retaliateKey);
}

/* ---------- R1. the Bramble test — cheap detour: ignore the bush, kill the Pod ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 9, 3);
  addPlant(gs, "P", "bramble", 8, 3);
  const a = addAnimal(gs, "chicken", 6, 2, ["7,2", "8,2", "9,2", "10,2"]);
  let sawRetaliate = "";
  let brambleHpAtPodDeath = -1;
  run(gs, a, 140, (g) => {
    if (a.retaliateKey) sawRetaliate = a.retaliateKey;
    if (!g.sides.P.plants[key(9, 3)] && brambleHpAtPodDeath < 0) {
      brambleHpAtPodDeath = g.sides.P.plants[key(8, 3)]?.hp ?? 0;
    }
  });
  const podDead = !gs.sides.P.plants[key(9, 3)];
  check("R1 cheap detour: the Chicken beelines AROUND the Bramble and kills the Pod behind it",
    podDead && sawRetaliate === "9,3" && brambleHpAtPodDeath === PLANTS.bramble.hp,
    "pod dead: " + podDead + ", retaliate target seen: " + (sawRetaliate || "none") +
      ", bramble HP when the Pod fell: " + brambleHpAtPodDeath + "/" + PLANTS.bramble.hp);
}

/* ---------- R2. the Bramble test — expensive detour: eat what's in front ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 9, 3);
  for (const c of [1, 2, 3, 4, 5]) addPlant(gs, "P", "bramble", 8, c);
  const a = addAnimal(gs, "goat", 6, 3, ["7,3", "8,3", "9,3", "10,3"]);
  let beelinedWhileWalled = false;
  let podHpAtBlockerDeath = -1;
  run(gs, a, 160, (g) => {
    // A beeline only counts against the rule while the wall stands:
    // once the Goat has eaten through, the Pod IS cheap to reach
    // and turning on it is the model working, not breaking.
    if (a.retaliateKey === "9,3" && g.sides.P.plants[key(8, 3)]) beelinedWhileWalled = true;
    if (!g.sides.P.plants[key(8, 3)] && podHpAtBlockerDeath < 0) {
      podHpAtBlockerDeath = g.sides.P.plants[key(9, 3)]?.hp ?? 0;
    }
  });
  const blockerDead = !gs.sides.P.plants[key(8, 3)];
  check("R2 expensive detour: no beeline while walled — the Goat eats the Bramble in front of it, Pod untouched until then",
    blockerDead && !beelinedWhileWalled && podHpAtBlockerDeath === PLANTS.pod.hp,
    "blocker bramble dead: " + blockerDead + ", beelined while walled: " + beelinedWhileWalled +
      ", pod HP when the blocker fell: " + podHpAtBlockerDeath + "/" + PLANTS.pod.hp);
}

/* ---------- R3. the lure: diverted off-route, then resumes ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 8, 3);
  const a = addAnimal(gs, "chicken", 6, 5, ["7,5", "8,5", "9,5", "10,5"]);
  let sawRetaliate = "";
  let diverted = false;
  let podDeathTick = -1;
  let backOnColumn = false;
  run(gs, a, 220, (g) => {
    if (a.retaliateKey) sawRetaliate = a.retaliateKey;
    if (a.c < 5) diverted = true;
    if (!g.sides.P.plants[key(8, 3)] && podDeathTick < 0) podDeathTick = g.tick;
    if (podDeathTick >= 0 && a.c === 5) backOnColumn = true;
  });
  const podDead = !gs.sides.P.plants[key(8, 3)];
  check("R3 lure: the Pod's shots pull the Chicken off its route; it kills the Pod and resumes",
    podDead && sawRetaliate === "8,3" && diverted && backOnColumn,
    "pod dead: " + podDead + ", retaliate target: " + (sawRetaliate || "none") +
      ", left its route column: " + diverted + ", back on column 5 after: " + backOnColumn);
}

/* ---------- R4. focus lock: no re-aggro mid-fight ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "snapper", 8, 3);
  addPlant(gs, "P", "pod", 6, 4, 70); // still growing — matures ~5 ticks in, mid-fight
  const a = addAnimal(gs, "chicken", 7, 3, ["8,3", "9,3"]);
  let podDamagedDuringFight = false;
  let beelinedDuringFight = false;
  let stayedPut = true;
  run(gs, a, 60, (g) => {
    const snapperAlive = !!g.sides.P.plants[key(8, 3)];
    const pod = g.sides.P.plants[key(6, 4)];
    if (snapperAlive) {
      if (pod && pod.age >= 75 && pod.hp < PLANTS.pod.hp) podDamagedDuringFight = true;
      if (a.retaliateKey === "6,4") beelinedDuringFight = true;
      if (a.r !== 7 || a.c !== 3) stayedPut = false;
    }
  });
  const snapperDead = !gs.sides.P.plants[key(8, 3)];
  check("R4 focus lock: the Snapper dies first; the maturing Pod is never engaged mid-fight",
    snapperDead && !podDamagedDuringFight && !beelinedDuringFight && stayedPut,
    "snapper dead: " + snapperDead + ", pod damaged mid-fight: " + podDamagedDuringFight +
      ", beelined mid-fight: " + beelinedDuringFight + ", chicken held its tile: " + stayedPut);
}

/* ---------- R5a. walled-off shooter, continuous shots: never a beeline ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "snapper", 7, 4);
  addPlant(gs, "P", "pod", 9, 3);
  for (const c of [1, 2, 3, 4, 5]) addPlant(gs, "P", "bramble", 8, c);
  const a = addAnimal(gs, "chicken", 7, 3, ["8,3", "9,3"]);
  let beelined = false;
  let leftTile = false;
  run(gs, a, 40, () => {
    if (a.retaliateKey === "9,3") beelined = true;
    if (a.r !== 7 || a.c !== 3) leftTile = true;
  });
  check("R5a no chase: fresh shots from behind a 5-wide wall never trigger a beeline",
    !beelined && !leftTile,
    "beelined: " + beelined + ", left its tile: " + leftTile +
      ", attacker mark: " + (a.lastAttackerKey ?? "none"));
}

/* ---------- R5b. a fresh mark across the map is never adopted ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 11, 6);
  const a = addAnimal(gs, "chicken", 2, 0, ["3,0", "4,0", "5,0"]);
  a.lastAttackerKey = "11,6";
  a.lastAttackerTick = gs.tick;
  let beelined = false;
  run(gs, a, 10, () => {
    if (a.retaliateKey) beelined = true;
  });
  check("R5b no cross-map chase: a fresh mark 15 steps away is beyond the detour budget",
    !beelined,
    "beelined: " + beelined + ", chicken at " + a.r + "," + a.c);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
