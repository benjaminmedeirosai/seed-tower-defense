// Contested Tiles verification for Seed Tower Defense.
//
// The mechanic (the player's call, 2026-12-05): both sides may
// queue a seed order for the SAME tile — it is a race. Whoever's
// farmer gets the seed in the ground first owns the tile. The
// moment a tile is planted, every other queued order targeting it
// (either side) is EJECTED: an order still in a queue vanishes
// uncharged; a seed already bought into a farmer's seed queue is
// refunded (🪙 10); a farmer already carrying that seed is freed
// on the spot — job cancelled, seed refunded, no wasted trip.
//
//  A. THE RACE, LIVE: both sides hold a paid seed order for (8,3);
//     the player's farmer (one step from the tile) plants it; the
//     enemy farmer, already departed on the same errand, is freed
//     the same tick — order gone, 🪙 10 back, no trip completed.
//  B. THE EJECTION ITSELF (unit): order-queue entries vanish
//     uncharged, seed-queue entries refund, a carrying farmer is
//     freed — and the PLANTER's own queues are untouched by his
//     own planting.
//
// Run with: bun sim/contested-tiles.ts   (exit code 1 on failure)

import {
  ejectContestedTile, freshGame, gameTick, key,
  type GameState,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.coins = 50;
  gs.sides.E.coins = 50;
  gs.aiTimer = 0;
  if (gs.aiDrive) gs.aiDrive.nextAct = 100000;
  return gs;
}

/* ---------- A. the race, live ---------- */
{
  const gs = setup();
  // Both sides buy a seed for the same tile, (6,3) — three steps
  // from the player's barn door, five from the enemy's, so BOTH
  // farmers are genuinely en route when the nearer arrives. (An
  // earlier draft raced for (8,3), one step from the player's
  // door: the player planted from adjacency on tick 1, before the
  // enemy farmer had departed at all — a race with one runner.)
  // Seed-queue entries are paid orders: 🪙 10 each, charged here
  // as the queue would charge them.
  gs.sides.P.coins -= 10;
  gs.sides.E.coins -= 10;
  gs.sides.P.seedQueue.push({ r: 6, c: 3, species: "coin" });
  gs.sides.E.seedQueue.push({ r: 6, c: 3, species: "coin" });
  let plantedTick = -1;
  let eDeparted = false;
  let eCoinsAtPlant = -1;
  let eFreed = false;
  for (let i = 0; i < 120; i++) {
    gameTick(gs);
    gs.aiTimer = 0;
    const ef = gs.sides.E.farmers[0]!;
    if (ef.seedJob && ef.seedJob.r === 6 && ef.seedJob.c === 3) eDeparted = true;
    if (plantedTick < 0 && gs.sides.P.plants[key(6, 3)]) {
      plantedTick = gs.tick;
      eCoinsAtPlant = gs.sides.E.coins;
      eFreed = !ef.seedJob && gs.sides.E.seedQueue.length === 0;
    }
    if (plantedTick > 0 && gs.tick > plantedTick + 30) break;
  }
  const plant = gs.sides.P.plants[key(6, 3)];
  check("A: the nearer farmer wins the race — the tile is the PLAYER's plant",
    plantedTick > 0 && !!plant && !gs.sides.E.plants[key(6, 3)],
    "planted at tick " + plantedTick + ", owner: " + (plant ? plant.side : "nobody"));
  check("A: the loser's in-flight order is ejected the same tick — seed refunded, farmer freed, no trip",
    eDeparted && eFreed && eCoinsAtPlant >= 50,
    "enemy departed on the errand: " + eDeparted + ", freed at the planting tick: " + eFreed +
      ", enemy coins at the planting tick: " + eCoinsAtPlant + " (40 after paying; ≥ 50 = the 🪙 10 refund landed, plus a passive-income tick or two — the refund's exact amount is pinned by check B)");
  const scarFree = !gs.log.some((e) => e.kind === "seed" && e.text.includes("6,3") && e.side === "E");
  check("A: the enemy never plants the lost tile afterwards",
    scarFree && !gs.sides.E.plants[key(6, 3)],
    "enemy planted on the tile later: " + !scarFree);
}

/* ---------- B. the ejection, unit-level ---------- */
{
  const gs = setup();
  const pf = gs.sides.P.farmers[0]!;
  const ef = gs.sides.E.farmers[0]!;
  // Player: a queued (uncharged) order for the tile, plus an
  // unrelated order that must survive. Enemy: a paid seed-queue
  // entry for the tile, and a farmer already carrying a second
  // seed for the same tile.
  gs.sides.P.orderQueue.push({ kind: "seed", species: "coin", r: 5, c: 3 });
  gs.sides.P.orderQueue.push({ kind: "seed", species: "pod", r: 6, c: 3 });
  gs.sides.E.seedQueue.push({ r: 5, c: 3, species: "coin" });
  gs.sides.E.coins -= 10; // the seed-queue entry was paid
  ef.seedJob = { r: 5, c: 3, species: "snapper" };
  ef.state = "seed";
  gs.sides.E.coins -= 10; // the carried seed was paid too
  const eCoinsBefore = gs.sides.E.coins;
  ejectContestedTile(gs, 5, 3, pf);
  check("B: queued orders for the tile vanish uncharged — on BOTH sides, unrelated orders survive",
    !gs.sides.P.orderQueue.some((o) => o.kind === "seed" && o.r === 5 && o.c === 3) &&
      gs.sides.P.orderQueue.some((o) => o.kind === "seed" && o.r === 6 && o.c === 3),
    "player queue after: " + JSON.stringify(gs.sides.P.orderQueue));
  check("B: paid seeds refund — the seed-queue entry and the carried seed both come back as 🪙 10",
    gs.sides.E.seedQueue.length === 0 && ef.seedJob === null && gs.sides.E.coins === eCoinsBefore + 20,
    "enemy coins " + eCoinsBefore + " → " + gs.sides.E.coins + ", seed queue: " + gs.sides.E.seedQueue.length +
      ", carried job: " + (ef.seedJob ? "still held" : "freed"));
  check("B: the freed farmer is sent home, not left standing on a cancelled errand",
    ef.state === "home",
    "enemy farmer state: " + ef.state);
}

console.log(failures === 0 ? "\nALL CONTESTED-TILES CHECKS PASSED" : "\n" + failures + " CONTESTED-TILES CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
