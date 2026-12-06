// Punish Window verification for Seed Tower Defense.
//
// THE GAME THIS REPLAYS (the player's last match, pulled from the
// match log): the player faced 🌾 Long Garden and won at tick 537
// with his own barn untouched — because the hoarder NEVER attacked.
// In 537 ticks Long Garden launched ZERO animals, while the
// player's six launches ate ~15 of its plantings. The gates, from
// the log:
//   - BUILD ORDER: economy-first planting runs whenever flowers
//     < 6 — and the player's chickens kept eating the garden back
//     below 6 (19 seed orders), so the hunt step below planting
//     almost never got an act.
//   - THE RESERVE: the live driver's planting spends at ≥ 🪙 10;
//     the 🪙 30 hunter reserve its own library text promises was
//     never actually held, so coins never pooled to a hunter.
//   - THE WINDOW: Seed Attack hunts only IMMATURE plantings. The
//     player's flowers (planted ticks 7–22 at his far end) matured
//     from ~tick 82; Long Garden fielded no clump-punish, so a
//     mature cluster was a target for nothing it owned.
//   - THE VALUE LEFT ON THE TABLE: from tick ~219 a mature cluster
//     of 3+ Coinflowers stood continuously, growing to two 4-flower
//     flank clusters (8 mature flowers ≈ 🪙 80 of plants plus their
//     income), defended by zero fighting plants until his first
//     Snapper at tick 167. One Pig (🪙 45) per flank was the play,
//     for 300+ ticks. It never came.
//
// THE FIX (the Punish Window doctrine, library.ts): economy
// loadouts evaluate the punish window BEFORE planting, whatever
// their build stage — a mature cluster is answered with the Pig
// when affordable and its price is held in reserve while it
// stands; under pressure, a standard-gate hunt also outranks
// planting. This sim replays the player's line (clustered flank
// flowers + continuous pressure) against the LIVE Long Garden
// driver and asserts the punish now launches and lands.
//
// Run with: bun sim/punish-window.ts   (exit code 1 if any check fails)

import {
  PLANTS, freshGame, gameTick, key, orderSeed, spawnAnimal, stageOf,
  type GameState,
} from "../client/src/game";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
Math.random = mulberry32(4242);

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

/** A tile-by-tile route through the given waypoints (row first). */
function routeThrough(start: [number, number], waypoints: [number, number][]): string[] {
  const out: string[] = [];
  let [r, c] = start;
  for (const [tr, tc] of waypoints) {
    while (r !== tr) { r += Math.sign(tr - r); out.push(key(r, c)); }
    while (c !== tc) { c += Math.sign(tc - c); out.push(key(r, c)); }
  }
  return out;
}

/* The player's line, from the log: six Coinflowers clustered on the
   barn flanks / back rows (F12, C12, B12, G12, C11, F11 in his
   coordinates), replanted as they are eaten; continuous pressure —
   a Chicken routed over the enemy garden whenever the bank covers
   one and none is out (his launches: ticks 60, 299, 416, 526, plus
   a Pig at 369 and a Goat at 513 — Chickens carry the replay).
   (Board remap, 2026-12-05: the game dropped to 11 rows — his
   back row is row 10 now, the row in front of it row 9; the spots
   below are the same six tiles relative to the barn. The pressure
   route likewise starts on the spawn row, 8, not the barn tile
   (9,3) the 12-row geometry had it launch from.) */
const GARDEN_SPOTS: [number, number][] = [[10, 5], [10, 2], [10, 1], [10, 6], [9, 2], [9, 5]];
let pNext = 0;
function playerAct(gs: GameState): void {
  if (gs.gameOver || gs.tick < pNext) return;
  pNext = gs.tick + 5;
  const me = gs.sides.P;
  // Pressure first once the opening flowers are down (his first
  // launch was tick 60, with three flowers standing).
  const standingFlowers = GARDEN_SPOTS.filter(([r, c]) => gs.sides.P.plants[key(r, c)]?.species === "coin").length;
  if (standingFlowers >= 3 && me.animals.length === 0 && me.coins >= 30) {
    const targets = Object.values(gs.sides.E.plants)
      .sort((a, b) => (Math.abs(a.r - 2) + Math.abs(a.c - 3)) - (Math.abs(b.r - 2) + Math.abs(b.c - 3)))
      .slice(0, 3)
      .map((p) => [p.r, p.c] as [number, number]);
    const path = routeThrough([8, 3], [...targets, [2, 3]]);
    if (spawnAnimal(gs, "P", "chicken", false, undefined, { path, attackMode: "enroute" })) return;
  }
  // Economy: (re)plant the clustered garden.
  for (const [r, c] of GARDEN_SPOTS) {
    if (gs.sides.P.plants[key(r, c)]) continue;
    if (me.seedQueue.some((q) => q.r === r && q.c === c)) continue;
    if (me.coins >= PLANTS.coin.cost) {
      orderSeed(gs, "P", "coin", r, c, false);
      return;
    }
  }
}

const gs = freshGame("long-garden");
const seenLog = new Set<object>();
let firstLaunch: { tick: number; text: string } | null = null;
let pigLaunchTick = -1;
let pigLaunchCoins = -1;
let clusterFirstSeen = -1;
let pigFlowerKills = 0;
while (gs.tick < 1000 && !gs.gameOver) {
  playerAct(gs);
  gameTick(gs);
  // Is a mature cluster of 3+ standing on the player's side?
  const mature = Object.values(gs.sides.P.plants).filter((p) => p.species === "coin" && stageOf(p) === "mature");
  if (clusterFirstSeen < 0 && mature.length >= 3) clusterFirstSeen = gs.tick;
  for (const e of gs.log) {
    if (seenLog.has(e)) continue;
    seenLog.add(e);
    if (e.side === "E" && e.kind === "animal") {
      if (!firstLaunch) firstLaunch = { tick: e.tick, text: e.text };
      if (e.text.includes("Pig") && pigLaunchTick < 0) {
        pigLaunchTick = e.tick;
        pigLaunchCoins = Math.floor(gs.sides.E.coins);
      }
    }
    if (e.side === "P" && e.kind === "death-plant" && e.text.includes("Pig")) pigFlowerKills++;
  }
}
console.log(
  "  replay: cluster of 3+ mature flowers first stood at tick " + clusterFirstSeen +
  " · Long Garden's first launch: " + (firstLaunch ? "tick " + firstLaunch.tick + " — " + firstLaunch.text : "NEVER") +
  " · Pig launched at tick " + pigLaunchTick + " · game ended tick " + gs.tick +
  " (P barn " + Math.round(gs.sides.P.barnHP) + ", E barn " + Math.round(gs.sides.E.barnHP) + ")",
);
check("the punish window is seen: a mature cluster stands during the game", clusterFirstSeen > 0,
  "cluster first stood at tick " + clusterFirstSeen + " (in the real game: ~tick 219)");
check("Long Garden launches at all (the real game: zero launches in 537 ticks)",
  firstLaunch !== null && firstLaunch.tick < 537,
  firstLaunch ? "first launch at tick " + firstLaunch.tick : "no launch in the whole replay");
check("the Pig punish fires at the mature cluster",
  pigLaunchTick > 0 && pigLaunchTick > clusterFirstSeen,
  pigLaunchTick > 0
    ? "pig launched at tick " + pigLaunchTick + ", " + (pigLaunchTick - clusterFirstSeen) + " ticks after the cluster stood"
    : "no pig was ever launched");
check("the Pig lands: it kills at least two of the clustered flowers",
  pigFlowerKills >= 2,
  pigFlowerKills + " player flowers trampled by the Pig");

console.log(failures === 0 ? "\nALL PUNISH-WINDOW CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
