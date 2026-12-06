// Plant-vs-plant combat verification for Seed Tower Defense — the
// LIVE ENGINE, through gameTick (not an analytic replay).
//
// Born from the player's live-play check of 2026-12-05: he watched
// an enemy Pod Shooter in range of his Bramble NOT shooting it.
// He was right, and the split was the finding: the range RPS
// existed only as an analytic model in sim/balance.ts §5 — whose
// own comment admitted "Plants never fight plants in the live
// engine" — while the live engine's plants targeted animals only.
// The engine fights plants now, under the established doctrine:
//
//  (1) Plants attack enemy plants inside their range footprint
//      (Pod's 5×5 snipped block, Snapper's 3×3), on the shared
//      beat. Target selection: nearest attackable enemy in the
//      footprint, ANIMALS BEFORE PLANTS ON TIES (animals are the
//      barn threat). A plant shot by an enemy plant it can reach
//      fires back under the same rule.
//  (2) THORNS ARE CONTACT-ONLY: Bramble thorn retaliation triggers
//      only when the attacker is in contact — an animal biting it,
//      or a plant attacking from an adjacent tile. A Pod plinking
//      a Bramble from range 2 takes ZERO thorn damage.
//  (3) THE EXCHANGE TEST (the player's refinement, 2026-12-05): a
//      plant fires on an enemy plant only if it WINS the exchange
//      — kills before the target's retaliation kills it, thorns
//      counted per bite for a melee attacker. The Snapper beside a
//      FRESH Bramble holds fire (no free suicide); beside a
//      WEAKENED one it finishes the job. Plants stay dumb about
//      placement — a Snapper planted beside a Bramble is wasted
//      either way; it just stands there useless instead of dying.
//
// Standing checks (the range RPS, live):
//  A. Pod at range 2 vs Bramble → the Bramble takes damage, the
//     Pod takes none, and the Bramble eventually falls.
//  B. Snapper adjacent to a FRESH Bramble → the Snapper HOLDS:
//     no suicide, no damage either way (the exchange is a loss).
//  B2. Snapper adjacent to a WEAKENED Bramble → the exchange now
//     favors it: it fires, finishes the Bramble, and survives the
//     thorns it eats on the way.
//  C. Pod vs Snapper at range 2 → the Snapper takes damage and
//     cannot reply: Pod wins by reach.
//  D. Pod vs Snapper adjacent → the Snapper wins the trade.
//  E. Target priority: an animal and a plant at EQUAL distance in
//     one footprint → the shot goes to the animal.
//
// Run with: bun sim/plant-combat.ts   (exit code 1 if any check fails)

import {
  PLANTS, freshGame, gameTick, key,
  type GameState, type Plant, type PlantId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.farmers = []; // no farmer noise — plants only
  gs.sides.E.farmers = [];
  gs.sides.P.coins = 0;
  gs.sides.E.coins = 0;
  return gs;
}

function tick(gs: GameState): void {
  gameTick(gs);
  gs.sides.E.animals = [];
  gs.sides.P.animals = gs.sides.P.animals.filter((a) => a.species === "chicken" && a.path.length === 0 && a.r === 5);
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

function addPlant(gs: GameState, side: "P" | "E", species: PlantId, r: number, c: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function run(gs: GameState, ticks: number): void {
  for (let i = 0; i < ticks; i++) tick(gs);
}

/* ---------- A. Pod at range 2 vs Bramble: free plinks, zero thorns ---------- */
{
  const gs = setup();
  const pod = addPlant(gs, "P", "pod", 5, 2);
  const bramble = addPlant(gs, "E", "bramble", 5, 4);
  run(gs, 10);
  check("A: the Pod shoots the Bramble at range 2 — the Bramble is worn down",
    bramble.hp < PLANTS.bramble.hp && pod.hp === PLANTS.pod.hp,
    "bramble " + bramble.hp + "/" + PLANTS.bramble.hp + ", pod " + pod.hp + "/" + PLANTS.pod.hp + " (untouched — no thorns at range)");
  run(gs, 200);
  check("A: the Bramble falls to the Pod, which never took a point of thorn damage",
    !gs.sides.E.plants[key(5, 4)] && pod.hp === PLANTS.pod.hp && pod.kills >= 1,
    "bramble standing: " + !!gs.sides.E.plants[key(5, 4)] + ", pod " + pod.hp + " HP, pod kills " + pod.kills);
}

/* ---------- B. Snapper adjacent to a FRESH Bramble: it holds (the exchange test) ---------- */
{
  const gs = setup();
  const snapper = addPlant(gs, "P", "snapper", 5, 3);
  const bramble = addPlant(gs, "E", "bramble", 5, 4);
  run(gs, 60);
  // The old check had the Snapper bite and die on thorns (15 a shot
  // against its 40 HP, needing 5 bites to kill a 60-HP Bramble) —
  // that free suicide is exactly what the exchange test removes.
  // The duel itself is unchanged: an ANIMAL biting the same Bramble
  // still eats the same thorns (balance §5 and the animal suites).
  check("B: the Snapper HOLDS against a fresh Bramble — no suicide, no damage either way",
    !!gs.sides.P.plants[key(5, 3)] && !!gs.sides.E.plants[key(5, 4)] &&
      snapper.hp === PLANTS.snapper.hp && bramble.hp === PLANTS.bramble.hp,
    "snapper " + snapper.hp + "/" + PLANTS.snapper.hp + " (standing, holding), bramble " +
      bramble.hp + "/" + PLANTS.bramble.hp + " (untouched)");
}

/* ---------- B2. Snapper adjacent to a WEAKENED Bramble: the exchange favors it ---------- */
{
  const gs = setup();
  const snapper = addPlant(gs, "P", "snapper", 5, 3);
  const bramble = addPlant(gs, "E", "bramble", 5, 4);
  bramble.hp = 20; // worn down: 2 Snapper bites kill it; 2 thorn answers (30) don't kill the Snapper
  run(gs, 60);
  check("B2: the Snapper fires on the weakened Bramble, finishes it, and survives the thorns",
    !gs.sides.E.plants[key(5, 4)] && !!gs.sides.P.plants[key(5, 3)] && snapper.hp > 0 && snapper.hp < PLANTS.snapper.hp,
    "bramble standing: " + !!gs.sides.E.plants[key(5, 4)] + ", snapper " + snapper.hp + "/" + PLANTS.snapper.hp +
      " (paid thorns for the kill, lived)");
}

/* ---------- C. Pod vs Snapper at range 2: reach wins ---------- */
{
  const gs = setup();
  const pod = addPlant(gs, "P", "pod", 5, 2);
  addPlant(gs, "E", "snapper", 5, 4);
  run(gs, 60);
  check("C: the Snapper at range 2 takes damage and cannot reply — it falls, the Pod is untouched",
    !gs.sides.E.plants[key(5, 4)] && pod.hp === PLANTS.pod.hp,
    "snapper standing: " + !!gs.sides.E.plants[key(5, 4)] + ", pod " + pod.hp + "/" + PLANTS.pod.hp);
}

/* ---------- D. Pod vs Snapper adjacent: the Snapper wins the trade ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 5, 3);
  const snapper = addPlant(gs, "E", "snapper", 5, 4);
  run(gs, 60);
  check("D: adjacent, the Snapper's heavier bite wins the trade — the Pod falls, the Snapper stands",
    !gs.sides.P.plants[key(5, 3)] && !!gs.sides.E.plants[key(5, 4)] && snapper.hp > 0,
    "pod standing: " + !!gs.sides.P.plants[key(5, 3)] + ", snapper " + snapper.hp + "/" + PLANTS.snapper.hp);
}

/* ---------- E. target priority: animal before plant on a tie ---------- */
{
  const gs = setup();
  const pod = addPlant(gs, "P", "pod", 5, 4);
  const snapper = addPlant(gs, "E", "snapper", 5, 6); // dist 2 east
  // An enemy Chicken at dist 2 west (no route — it will start
  // hunting the Pod, but plants fire before animals move in a
  // tick, so tick 1 reads the pure targeting decision).
  gs.sides.E.animals.push({
    id: 777, side: "E", species: "chicken",
    hp: 110, maxHp: 110, r: 5, c: 2, moveCd: 0, atkCd: 0, flash: 0,
    fxTiles: [], fxT: 0, thornT: 0, path: [], pathFull: [],
    attackMode: "enroute", barnTold: false,
  });
  gameTick(gs);
  const chicken = gs.sides.E.animals[0];
  check("E: with an animal and a plant at equal distance in the footprint, the shot goes to the ANIMAL",
    !!chicken && chicken.hp < 110 && snapper.hp === PLANTS.snapper.hp && pod.atkCd > 0,
    "chicken " + (chicken?.hp ?? "gone") + "/110, snapper " + snapper.hp + "/" + PLANTS.snapper.hp);
}

console.log(failures === 0 ? "\nALL PLANT-COMBAT CHECKS PASSED" : "\n" + failures + " PLANT-COMBAT CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
