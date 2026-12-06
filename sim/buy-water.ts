// Buy Water — standing checks (2026-12-05).
//
// The feature (the player's addition): a manual Buy Water button
// in the water overlay (ONE drop per press, 🪙 5 — he taps through
// as many drops as he wants; the original one-press full-tank fill
// was replaced at his word, 2026-12-05) and an AUTO-BUY toggle
// (default OFF) that buys the shortfall when the farmer comes to
// fill his bucket and the tank can't cover it. It exists for
// buffer moments — a slightly negative balance and a plant needs
// a drop now — not as a production substitute.
//
// THE PRICE, and the conflict in his constraints, stated plainly:
// a Pump level costs 🪙 40 and adds +0.015 drops/tick forever.
// His yardstick (a Pump level pays for itself within ~50 ticks
// with its extra production valued at the buy price) solves to
// 40 / (0.015 × 50) = 🪙 53.3 per drop — at which a 3-drop fill
// costs 🪙 160 and the button is dead on arrival. "Cheap per use"
// and the 50-tick yardstick cannot both hold at current Pump
// numbers. The shipped price is 🪙 5/drop (raised from 🪙 3 at
// the player's word, 2026-12-05; a full tank from empty is
// 🪙 15): at that price a Pump level's extra production is worth
// 0.075 coins/tick and the level pays for itself in ~533 ticks —
// inside one match, not inside 50 ticks — and bought water stays
// structurally buffer-only (capped by the 3-drop tank, one-shot,
// while production is forever). Both candidate prices are pinned
// below so the trade is on record, not buried.
//
// Run with: bun sim/buy-water.ts   (exit code 1 if any check fails)

import {
  PLANTS, WATER_BUY_PRICE, buyWaterDrop, bucketCap, freshGame, gameTick, key,
  setAutoBuyWater, upgCost, upgDef, type GameState, type Plant, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function neutralizeE(gs: GameState): void {
  gs.sides.E.farmers = [];
  gs.sides.E.coins = 0;
  gs.sides.E.animals = [];
  gs.sides.E.seedQueue = [];
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

function addPlant(gs: GameState, side: SideId, species: "snapper", r: number, c: number, drops: number): Plant {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

const waterEntries = (gs: GameState, side: SideId) =>
  gs.log.filter((e) => e.side === side && e.kind === "water");

/* ---------- 1. the price and the payback math, on record ---------- */
{
  const pumpCost = upgCost(upgDef("pump"), 0);
  const extraPerTick = 0.015;
  const paybackTicks = pumpCost / (extraPerTick * WATER_BUY_PRICE);
  const yardstickPrice = pumpCost / (extraPerTick * 50);
  check("price: 🪙 5/drop (cheap per use) — and the 50-tick yardstick's 🪙 53/drop is the rejected candidate, both on record",
    WATER_BUY_PRICE === 5 && pumpCost === 40 && yardstickPrice > 53 && paybackTicks > 500 && paybackTicks < 600,
    "Pump Lv 1 🪙 " + pumpCost + " · +0.015 drops/tick · at 🪙 " + WATER_BUY_PRICE + "/drop the level pays back in ~" +
      Math.round(paybackTicks) + " ticks · the 50-tick yardstick would need 🪙 " + yardstickPrice.toFixed(1) +
      "/drop (a 🪙 " + Math.round(yardstickPrice * 3) + " fill) — the two constraints cannot both hold");
}

/* ---------- 2. manual buy: ONE drop per press, exact charge, logged ---------- */
{
  const gs = freshGame();
  const P = gs.sides.P;
  P.water = 0.4;
  P.coins = 45;
  const ok = buyWaterDrop(gs, "P", true);
  const entries = waterEntries(gs, "P");
  check("manual buy: one press buys exactly one drop (0.4 → 1.4, 🪙 5), logged per drop",
    ok && P.water === 1.4 && P.coins === 40 && entries.length === 1 &&
      entries[0]!.text.includes("+1 drop") && entries[0]!.text.includes("🪙 5"),
    "water " + P.water + "/" + P.tankCap + " · coins 45 → " + P.coins + " · log: " + (entries[0]?.text ?? "none"));
}

/* ---------- 2b. tapping through: repeated presses add drops one at a
   time until the tank is full, then presses stop landing ---------- */
{
  const gs = freshGame();
  const P = gs.sides.P;
  P.water = 0;
  P.coins = 45;
  const presses = [buyWaterDrop(gs, "P", true), buyWaterDrop(gs, "P", true), buyWaterDrop(gs, "P", true)];
  const extra = buyWaterDrop(gs, "P", true); // tank full — must do nothing
  const entries = waterEntries(gs, "P");
  check("manual buy taps through drop by drop: 3 presses fill the 3-drop tank (🪙 15 total), a 4th press at full does nothing",
    presses.every(Boolean) && !extra && P.water === P.tankCap && P.coins === 30 && entries.length === 3,
    "water " + P.water + "/" + P.tankCap + " · coins 45 → " + P.coins + " · purchases logged: " + entries.length);
}

/* ---------- 3. a full tank does nothing ---------- */
{
  const gs = freshGame();
  const P = gs.sides.P;
  P.water = P.tankCap;
  P.coins = 45;
  const ok = buyWaterDrop(gs, "P", true);
  check("manual buy at a full tank: no purchase, no charge, no log",
    !ok && P.coins === 45 && waterEntries(gs, "P").length === 0,
    "bought: " + ok + " · coins " + P.coins);
}

/* ---------- 4. per-drop, never a fill: 🪙 5 buys exactly one drop,
   and a purse under the price buys nothing ---------- */
{
  const gs = freshGame();
  const P = gs.sides.P;
  P.water = 0;
  P.coins = 5; // exactly one drop's price — the old fill would have refused (a fill cost 🪙 15)
  const ok = buyWaterDrop(gs, "P", true);
  const broke = freshGame();
  broke.sides.P.water = 0;
  broke.sides.P.coins = 4;
  const okBroke = buyWaterDrop(broke, "P", true);
  check("manual buy is per-drop: 🪙 5 buys exactly one drop (not a fill), and 🪙 4 buys nothing",
    ok && P.water === 1 && P.coins === 0 && waterEntries(gs, "P").length === 1 &&
      !okBroke && broke.sides.P.water === 0 && broke.sides.P.coins === 4 && waterEntries(broke, "P").length === 0,
    "one press at 🪙 5 → water " + P.water + ", coins " + P.coins + " · at 🪙 4 → bought: " + okBroke);
}

/* ---------- 5. auto-buy OFF (the default): the farmer waits for the pump ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  const P = gs.sides.P;
  addPlant(gs, "P", "snapper", 7, 3, 1); // a wilting plant, waiting
  P.water = 0;
  let firstLoad = -1;
  for (let t = 0; t < 90 && firstLoad < 0; t++) {
    gameTick(gs);
    neutralizeE(gs);
    const f = P.farmers[0];
    if (f && f.state === "water") firstLoad = f.bucketDrops;
  }
  check("auto-buy OFF: no purchase ever — the farmer's first trip carries only what the pump made (a part bucket)",
    waterEntries(gs, "P").length === 0 && firstLoad >= 1 && firstLoad < bucketCap(P),
    "purchases: " + waterEntries(gs, "P").length + " · first trip's load: " + firstLoad + " of " + bucketCap(P));
}

/* ---------- 6. auto-buy ON: the shortfall is bought at the bucket fill ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  const P = gs.sides.P;
  addPlant(gs, "P", "snapper", 7, 3, 1);
  P.water = 0;
  setAutoBuyWater(gs, "P", true);
  let firstLoad = -1;
  for (let t = 0; t < 90 && firstLoad < 0; t++) {
    gameTick(gs);
    neutralizeE(gs);
    const f = P.farmers[0];
    if (f && f.state === "water") firstLoad = f.bucketDrops;
  }
  const entries = waterEntries(gs, "P");
  check("auto-buy ON: the bucket's shortfall is bought at the fill (logged), and the farmer leaves with more than the pump had made",
    entries.length >= 1 && entries[0]!.text.includes("Auto-bought") && firstLoad >= 2,
    "purchases: " + entries.length + " (" + (entries[0]?.text ?? "none") + ") · first trip's load: " + firstLoad);
}

/* ---------- 7. the AI never buys water ---------- */
{
  const gs = freshGame(); // the Baseline opponent plays its full game
  for (let t = 0; t < 600; t++) gameTick(gs);
  check("no loadout buys water: 600 ticks of Baseline play produce zero enemy purchases (the toggle is the player's alone)",
    waterEntries(gs, "E").length === 0 && gs.sides.E.autoBuyWater === false,
    "E purchases: " + waterEntries(gs, "E").length + " · E toggle: " + gs.sides.E.autoBuyWater);
}

/* ---------- 8. the aggregate, measured honestly: buying a standing
   deficit is a running cost, not an economy line ---------- */
{
  const gs = freshGame();
  neutralizeE(gs);
  const P = gs.sides.P;
  // An over-supply garden: 16 attack plants (supply cap is 12) —
  // the deficit case auto-buy exists for. Rich purse, toggle ON.
  const spots: [number, number][] = [
    [7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6],
    [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 6],
    [6, 2], [6, 3], [6, 4], [6, 5],
  ];
  for (const [r, c] of spots) addPlant(gs, "P", "snapper", r, c, 3);
  P.coins = 500;
  setAutoBuyWater(gs, "P", true);
  for (let t = 0; t < 1200; t++) {
    gameTick(gs);
    neutralizeE(gs);
    P.coins = Math.max(P.coins, 0);
  }
  const entries = waterEntries(gs, "P");
  const spent = entries.reduce((s, e) => {
    const m = /🪙 (\d+)/.exec(e.text);
    return s + (m ? Number(m[1]) : 0);
  }, 0);
  const maxPerBuy = entries.reduce((mx, e) => {
    const m = /\+(\d+) drop/.exec(e.text);
    return Math.max(mx, m ? Number(m[1]) : 0);
  }, 0);
  // The honest aggregate (an earlier draft of this check asserted
  // the spend would stay under the pump benchmark — it does not,
  // and the suite now pins the truth): each purchase is capped at
  // one bucket load, but left ON with a deep purse, auto-buy funds
  // a standing deficit at ~🪙 0.29/tick — 🪙 350 over this run.
  // The pump levels that would ERASE this garden's deficit cost
  // 🪙 105 ONCE (Lv 1+2, +0.03/tick ≥ the 0.025 deficit): buying
  // breaks even against them at ~360 ticks and loses money every
  // tick after. That is what "not a production substitute" means
  // in numbers: a substitute that out-costs production within a
  // fifth of a match is an emergency line, not an economy line.
  check("auto-buy aggregate: per-purchase cap holds (≤ one bucket load), and running a deficit on bought water out-costs the Pump levels that erase it within ~360 ticks",
    entries.length >= 1 && maxPerBuy <= P.tankCap && spent > 300 && spent < 400,
    "purchases: " + entries.length + " · largest single buy: " + maxPerBuy + " drops · total spent 🪙 " + spent +
      " over 1200 ticks vs Pump Lv 1+2 = 🪙 105 once, forever — break-even ≈ " +
      Math.round(105 / (spent / 1200)) + " ticks");
}

console.log(failures === 0 ? "\nALL BUY-WATER CHECKS PASSED" : "\n" + failures + " BUY-WATER CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
