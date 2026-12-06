// Hidden information — standing checks (2026-12-05).
//
// THE MODEL (the player's report): he could see the enemy's seed
// intentions BEFORE the seed was in the ground — the Match Log
// named the target tile at order time, and the board put a 🫘
// marker on it — so he could pre-plant the tile to sabotage the
// AI. The fix, pinned here:
//   * An enemy seed order is secret until the moment of planting.
//     orderSeed for E makes NO log entry; the planting itself is
//     the reveal, logged at planting time, by stage only.
//   * The board's pending-seed markers are built from the PLAYER's
//     queue and farmers only (App.tsx — the client half of this
//     contract; this suite pins the engine half: everything the
//     client could render from the log and the mirror state).
//   * What the player MAY see: the enemy farmer walking out with
//     a seed bag (generic — no species, no destination marker).
//   * SYMMETRY: the AI never reads the player's queued targets
//     either. The Mirror's ear notes his PLANTINGS at planting
//     time, never his orders; AI drivers read their own queues
//     only (their `me.seedQueue` reads), never his.
//   * Contested tiles stay legal: either side may order any tile;
//     you learn the enemy's target only when his farmer plants.
//
// Run with: bun sim/hidden-info.ts   (exit code 1 if any check fails)

import {
  PLANTS, PLANT_IDS, freshGame, gameTick, orderSeed,
  type GameState,
} from "../client/src/game";

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 1. an enemy order is silent; the player's own order logs ---------- */
{
  Math.random = () => 0.99;
  const gs = freshGame("baseline-ai");
  const before = gs.log.length;
  const okE = orderSeed(gs, "E", "snapper", 4, 3, false);
  const eEntries = gs.log.slice(before);
  const okP = orderSeed(gs, "P", "coin", 8, 3, true);
  const pEntries = gs.log.slice(before + eEntries.length);
  check("an enemy seed order makes NO log entry at order time — no tile, no species, nothing",
    okE && eEntries.length === 0,
    "ordered: " + okE + " · log entries produced: " + eEntries.length +
      (eEntries.length ? " — " + eEntries.map((e) => e.text).join(" | ") : ""));
  check("the player's own seed order still logs in full (his own information)",
    okP && pEntries.some((e) => e.kind === "seed" && e.text.includes("Coinflower") && e.text.includes("D9")),
    "ordered: " + okP + " · entries: " + pEntries.map((e) => e.text).join(" | "));
}

/* ---------- 2. contested tiles stay legal — for both sides ---------- */
{
  Math.random = () => 0.99;
  const gs = freshGame("baseline-ai");
  orderSeed(gs, "E", "pod", 4, 3, false); // the enemy wants F4 (band tile)
  const pOk = orderSeed(gs, "P", "coin", 4, 3, true); // the player contests the same tile
  check("contested tiles stay legal: the player may order the very tile the enemy is heading for — he just can't KNOW it from any game surface",
    pOk && gs.sides.P.seedQueue.some((q) => q.r === 4 && q.c === 3) && gs.sides.E.seedQueue.some((q) => q.r === 4 && q.c === 3),
    "player order accepted: " + pOk + " · both queues hold the tile (engine state, not a UI surface)");
}

/* ---------- 3. full games: the log never leaks an enemy intention ---------- */
{
  const speciesMarks: string[] = [];
  for (const sp of PLANT_IDS) speciesMarks.push(PLANTS[sp].name, PLANTS[sp].icon);
  for (const loadout of ["baseline-ai", "play-rush"]) {
    Math.random = mulberry32(loadout === "baseline-ai" ? 5150 : 6160);
    const gs: GameState = freshGame(loadout);
    for (let t = 0; t < 600 && !gs.gameOver; t++) gameTick(gs);
    const eSeed = gs.log.filter((e) => e.side === "E" && e.kind === "seed");
    const eQueue = gs.log.filter((e) => e.side === "E" && e.kind === "queue");
    const ePlanted = gs.log.filter((e) => e.side === "E" && e.kind === "planted");
    const leakyPlanted = ePlanted.filter((e) => speciesMarks.some((m) => e.text.includes(m)));
    const eCarried = Object.keys(gs.sides.E.plants).length + gs.sides.E.seedQueue.length > 0 || ePlanted.length > 0;
    check("vs " + loadout + ": 600 ticks — zero enemy 'seed'/'queue' log entries, and every enemy planting is logged stage-only at planting time",
      eSeed.length === 0 && eQueue.length === 0 && leakyPlanted.length === 0 && eCarried,
      "E seed entries: " + eSeed.length + " · E queue entries: " + eQueue.length +
        " · E plantings logged: " + ePlanted.length + " · plantings naming a species: " + leakyPlanted.length +
        (leakyPlanted.length ? " — " + leakyPlanted.map((e) => e.text).join(" | ") : ""));
  }
}

/* ---------- 4. symmetry: the Mirror hears plantings, never orders ---------- */
{
  // Noting guaranteed and immediate-delay: every roll is 0, so the
  // copy chance always fires and the delay is the bare base.
  Math.random = () => 0;
  const gs = freshGame("baseline-ai");
  orderSeed(gs, "P", "coin", 8, 3, true);
  const noteFor = (): boolean =>
    gs.aiMirror.some((n) => n.action.type === "plant" && n.action.r === 8 && n.action.c === 3);
  let notedEarly = noteFor();
  let ticks = 0;
  while (!Object.values(gs.sides.P.plants).some((p) => p.r === 8 && p.c === 3) && ticks < 60) {
    if (noteFor()) notedEarly = true;
    gameTick(gs);
    ticks++;
  }
  const planted = Object.values(gs.sides.P.plants).some((p) => p.r === 8 && p.c === 3);
  check("the Mirror notes NOTHING while the player's seed is queued or carried — the note exists only once the seed is in the ground",
    planted && !notedEarly && noteFor(),
    "planted after " + ticks + " ticks · noted before planting: " + notedEarly + " · noted at planting: " + noteFor());
}

console.log(failures === 0 ? "\nALL HIDDEN-INFORMATION CHECKS PASSED" : "\n" + failures + " HIDDEN-INFORMATION CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
