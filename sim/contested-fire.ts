// Contested Ground, SECOND CLAUSE — the firing solution, the
// Forecast Gate, and the anti-line answer. Standing verification
// for Seed Tower Defense.
//
// Born from Game 9's review, confirmed live in Game 13 (Fortress
// world, Long Garden): from tick 114 to 266 the AI planted seeds
// at E5/C5/B5 more than ten times; his three Pods (F7/C7/D7) shot
// EVERY one down within a few ticks, most before sprouting, and
// the AI launched zero animals after the preset Pig died. The
// contested-ground floor only watched animals; a static plant
// line farming a planting row was invisible to it.
//
//  A. THE STATIC RULE: a flower ordered into a mature Pod line's
//     footprint, with nothing screening it, is refused at order
//     time — no coins spent, nothing queued.
//  B. THE FORECAST GATE EVALUATES (it does not blanket-refuse):
//     a lone Bramble ordered beside a Pod — the old clause's
//     exception species — is REJECTED by its forecast (it dies
//     as a seed inside the window, 🪙 10 gone, nothing back),
//     while the same Bramble at the line's edge, screening a
//     flower the Pod is killing, is ACCEPTED: its forecast
//     prices the screen (the flower lives and pays out; the
//     delta is not clearly negative).
//  C. THE GAME 13 REPLAY: a mature three-Pod line at C7/D7/F7,
//     two of Long Garden's seeds already growing inside the
//     footprint when the line stands (they are the losses that
//     teach it). Assert: after the second loss, ZERO new enemy
//     plantings appear on footprint tiles; an animal strike with
//     the line as its hunt targets launches within 250 ticks of
//     the second loss; and the report states how many seeds the
//     AI lost before it adapted and whether the line fell.
//
// Run with: bun sim/contested-fire.ts   (exit code 1 on failure)

import {
  COIN_TICKS, FORECAST_REJECT_AT, PLANTS, forecastPlanting, freshGame, gameTick, key,
  orderSeed, plantingRefusedByFire, plantRangeTiles,
  type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(
  gs: GameState, side: SideId, species: PlantId, r: number, c: number,
  opts: { age?: number; hp?: number; coinT?: number } = {},
): Plant {
  const def = PLANTS[species];
  const mature = (opts.age ?? 100) >= 75;
  const maxHp = mature ? def.hp : 30;
  const p: Plant = {
    side, species, r, c,
    hp: opts.hp ?? maxHp, maxHp,
    drops: 3, age: opts.age ?? 100, drainT: 0, atkCd: 0, kills: 0,
    coinT: opts.coinT ?? 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  } as Plant;
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function bareSetup(): GameState {
  const gs = freshGame("long-garden");
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.coins = 0;
  gs.sides.E.coins = 100;
  gs.aiTimer = 0;
  return gs;
}

/* ---------- A. the static rule: no planting into a firing solution ---------- */
{
  const gs = bareSetup();
  // His Pod line: C7/D7/F7 — (6,2), (6,3), (6,5), mature, fertile.
  addPlant(gs, "P", "pod", 6, 2, { hp: 39 });
  addPlant(gs, "P", "pod", 6, 3, { hp: 39 });
  addPlant(gs, "P", "pod", 6, 5, { hp: 39 });
  const coinsBefore = gs.sides.E.coins;
  const refused = plantingRefusedByFire(gs, "E", "coin", 4, 4);
  const ordered = orderSeed(gs, "E", "coin", 4, 4, false);
  check("A: a flower ordered into the Pod line's footprint is refused at order time",
    refused && !ordered && gs.sides.E.seedQueue.length === 0 && gs.sides.E.coins === coinsBefore,
    "guard refuses: " + refused + ", orderSeed landed: " + ordered + ", coins unspent: " + (gs.sides.E.coins === coinsBefore));
  // Away from the line, the same order lands normally.
  const farOk = orderSeed(gs, "E", "coin", 2, 6, false);
  check("A: away from the line, the same AI order lands normally",
    farOk && gs.sides.E.seedQueue.some((q) => q.r === 2 && q.c === 6),
    "far order landed: " + farOk);
}

/* ---------- B. the Forecast Gate evaluates: one rejection, one acceptance ---------- */
{
  // REJECTION: a lone Bramble beside a Pod, nothing to screen,
  // nothing coming to bite it — the forecast watches it die as a
  // seed inside the window and refuses the order.
  const gs = bareSetup();
  addPlant(gs, "P", "pod", 6, 4, { hp: 39 });
  const fc = forecastPlanting(gs, "E", "bramble", 6, 3);
  const coinsBefore = gs.sides.E.coins;
  const ordered = orderSeed(gs, "E", "bramble", 6, 3, false);
  check("B: a lone Bramble at a Pod is forecast-REJECTED (dies a seed, 🪙 10 gone, nothing back)",
    fc.delta <= FORECAST_REJECT_AT && !ordered && gs.sides.E.coins === coinsBefore,
    "forecast delta: " + fc.delta.toFixed(2) + " (reject at ≤ " + FORECAST_REJECT_AT + "), orderSeed landed: " + ordered);
}
{
  // ACCEPTANCE: the same Bramble at the line's edge, planted
  // beside the Pod while the Pod is killing E's flower at (4,4).
  // The Bramble draws the fire (it is the nearer target), the
  // flower lives and pays out inside the window — the forecast
  // prices the screen and keeps the order a blanket rule refuses.
  // The Pod stands on ARID ground (a 🪙 4 pea, staged through the
  // terrain string): against a fertile Pod the screen only buys
  // the flower a few ticks and the forecast correctly prices
  // THAT trade negative too — the gate is evaluating, and this
  // fixture is the case where the trade is genuinely good.
  const gs = bareSetup();
  const tiles = gs.terrain.split("");
  tiles[6 * 8 + 4] = "a";
  gs.terrain = tiles.join("");
  gs.baseTerrain = gs.terrain;
  addPlant(gs, "P", "pod", 6, 4, { hp: 21 });
  addPlant(gs, "E", "coin", 4, 4, { hp: 9, coinT: COIN_TICKS - 8 });
  const fc = forecastPlanting(gs, "E", "bramble", 6, 3);
  const ordered = orderSeed(gs, "E", "bramble", 6, 3, false);
  check("B: a Bramble screening a dying flower at the line's edge is forecast-ACCEPTED",
    fc.delta > FORECAST_REJECT_AT && ordered,
    "forecast delta: " + fc.delta.toFixed(2) + " (reject at ≤ " + FORECAST_REJECT_AT + "), orderSeed landed: " + ordered);
}

/* ---------- C. the Game 13 replay ---------- */
{
  const gs = freshGame("long-garden");
  gs.aiTimer = 0;
  // His line, mature from the first tick (the world's premise):
  // C7/D7/F7 at full fertile HP.
  const podTiles = [key(6, 2), key(6, 3), key(6, 5)];
  for (const t of podTiles) {
    const [r = 6, c = 0] = t.split(",").map(Number);
    addPlant(gs, "P", "pod", r, c, { hp: 39 });
  }
  // The footprint the line farms — the union of the Pods' ranges.
  const footprint = new Set<string>();
  for (const t of podTiles) {
    const p = gs.sides.P.plants[t]!;
    for (const k of plantRangeTiles(p)) footprint.add(k);
  }
  // Long Garden's garden, already growing inside the footprint
  // when the line stands: C5 and E5, sprouts. These are the
  // losses that teach it — Game 13's seeds, caught mid-climb.
  addPlant(gs, "E", "coin", 4, 2, { age: 20 });
  addPlant(gs, "E", "coin", 4, 4, { age: 20 });
  gs.sides.E.coins = 60;

  const HORIZON = 900;
  let loss2Tick = -1;
  let strikeTick = -1;
  let strikeSpecies = "";
  let footprintPlantingsAfterLoss2 = 0;
  const seenEPlants = new Set<string>(Object.keys(gs.sides.E.plants));
  let prevLosses = 0;
  for (let t = 0; t < HORIZON && !gs.gameOver; t++) {
    gameTick(gs);
    const losses = gs.sides.E.fireLosses.length;
    if (losses >= 2 && loss2Tick < 0) loss2Tick = gs.tick;
    prevLosses = losses;
    // New enemy plants appearing on footprint tiles after the
    // second loss WHILE A COVERING POD STILL STANDS = feeding
    // that should never happen again. (Once the strike has killed
    // the covering Pod, the tile is clear ground and replanting
    // it is the correct play — the check prices coverage live,
    // from the Pods still standing, not from the opening shape.)
    for (const k of Object.keys(gs.sides.E.plants)) {
      if (!seenEPlants.has(k)) {
        seenEPlants.add(k);
        if (loss2Tick >= 0 && footprint.has(k)) {
          const covered = podTiles.some((pt) => {
            const pod = gs.sides.P.plants[pt];
            return pod && plantRangeTiles(pod).includes(k);
          });
          if (covered) footprintPlantingsAfterLoss2++;
        }
      }
    }
    if (strikeTick < 0) {
      for (const a of gs.sides.E.animals) {
        if (a.hunterTargets?.some((k) => podTiles.includes(k))) {
          strikeTick = gs.tick;
          strikeSpecies = a.species;
          break;
        }
      }
    }
  }
  const podsAlive = podTiles.filter((t) => gs.sides.P.plants[t]).length;
  const totalLosses = gs.sides.E.fireLosses.length;
  console.log(
    "  [replay] seeds lost to the line before the AI adapted: " + totalLosses +
    " (second loss at tick " + loss2Tick + ")" +
    " · strike: " + (strikeTick >= 0 ? strikeSpecies + " at tick " + strikeTick : "NEVER LAUNCHED") +
    " · the line: " + (3 - podsAlive) + " of 3 Pods fell, " + podsAlive + " standing at tick " + gs.tick,
  );
  check("C: the staged seeds are lost to the line (the lesson lands — two fire losses recorded)",
    loss2Tick > 0 && totalLosses >= 2,
    "fire losses: " + totalLosses + ", second at tick " + loss2Tick);
  check("C: after the second loss, ZERO new plantings appear on footprint tiles",
    loss2Tick > 0 && footprintPlantingsAfterLoss2 === 0,
    "footprint plantings after the second loss: " + footprintPlantingsAfterLoss2);
  check("C: an animal strike at the line launches within 250 ticks of the second loss",
    strikeTick > 0 && loss2Tick > 0 && strikeTick - loss2Tick <= 250,
    strikeTick > 0 ? "struck at tick " + strikeTick + " (" + (strikeTick - loss2Tick) + " ticks after the second loss)" : "no strike launched");
  check("C: the line falls — at least one of the three Pods is dead by the horizon",
    podsAlive < 3,
    "pods standing at tick " + gs.tick + ": " + podsAlive + " of 3");
}

console.log(failures === 0 ? "\nALL CONTESTED-FIRE CHECKS PASSED" : "\n" + failures + " CONTESTED-FIRE CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
