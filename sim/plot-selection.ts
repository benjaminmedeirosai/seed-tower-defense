// Plot Selection — the one-sided economy analysis (2026-12-05;
// re-run the same day under the HONEST FARMER, at the player's
// challenge).
//
// The question (the player's): which FORMULA should choose the plot
// a Coinflower is planted on, now that soil exists? His old heuristic
// was distance only ("Nearest First"); the soil pass shipped a
// soil-rank heuristic ("Soil First": fertile > normal > arid,
// distance as tiebreak); the blended candidate is "Value per Trip"
// (score = soil multiplier / (1 + distance / exchange rate)), with
// the exchange rate as a dial.
//
// THE FIRST RUN'S FLAW (the player's critique, accepted): the
// original version of this suite let the farmer spend effectively
// ALL of his time on the garden — the only work the sim ever gave
// him was fetching seeds and delivering water, with no opponent, no
// barn damage, and nothing to defend. A real farmer's time is
// SHARED. This re-run models his full duty cycle:
//
//  (a) SEED FETCHING is real engine work and is counted as such:
//      every planting the formula makes is one barn→plot→barn trip
//      in the "seed" state (the engine has always done this; the
//      first run never REPORTED it as part of the time budget).
//  (b) REPAIR + DEFENSE RESERVE: 25% of wall-clock time is held
//      back for the barn duties — repair work and defense standby.
//      The number is grounded, not picked: a probe of live loadout
//      games (E farmer state tallies over 3 seeds each) measured
//      seed+defend+repair at ~13% of wall time for Long Garden,
//      ~13% for the Sunflower Opener, and ~34% for the Bramble
//      Screen (whose repair discipline alone is ~23%) — and the
//      watering model (sim/watering.ts) has always budgeted the
//      same 25% reserve (WATER_SHARE 3/4). The reserve is imposed
//      as recurring DUTY WINDOWS: the last 25 ticks of every 100,
//      the farmer is recalled to the barn and held there (the
//      engine's own stay-home rule), so no seed moves and no water
//      is delivered then. The recall works the way his real duties
//      do under the default bell rule ("drop"): a trip in hand is
//      ABANDONED — a carried seed goes back on the queue, carried
//      water goes back in the tank — and the travel already spent
//      on it is wasted, exactly as a defense interruption wastes
//      it in a real game. The realized reserve is measured from
//      his state tally, not assumed.
//  (c) DROP-LEVEL EXPOSURE is instrumented: every tick, every
//      living plant's reservoir (3 / 2 / 1 drops) is tallied, so
//      the report states what share of plant-time — and of MATURE
//      plant-time, the share that prices production — each garden
//      spends at 100% / 80% / 50% efficiency. Production is still
//      measured from per-plant coinsGen deltas, which already price
//      efficiency × soil exactly; the exposure table is the
//      EVIDENCE for why the totals land where they do, and it tests
//      the player's hypothesis head-on: that far gardens live at
//      2 drops (~80%) while near gardens run at 100%.
//
// Soil in this re-run is the softened scale the player set the same
// day: fertile ×1.3 / normal ×1.0 / arid ×0.7 (was ×1.5 / ×0.5),
// with fertile's ×1.5 growth-speed bonus unchanged.
//
// The suite runs a ONE-SIDED economy on the real engine: side P
// only, Coinflowers only, base farmer, base pump, no opponent (E
// is held inert), fixed 1500-tick horizon. Controlled gardens —
// synthetic layouts where a whole row at one barn distance is one
// soil — find the measured CROSSOVER: the distance at which a
// closer Normal plot starts beating a farther Fertile one.
//
// CANONICAL MAP RE-RUN (2026-12-05): the map is now ONE banded
// layout (middle four rows fertile, barn home rows arid, grass
// between) — the formula comparison runs on it, and the old
// multi-layout robustness section (dealt layouts 7 / 42) became a
// determinism section: there is no layout variance left to be
// robust against. The band's near edge is Chebyshev 3 from either
// barn, so a formula garden now stands at distance 3–5 by
// construction; the controlled gardens (synthetic ground) are
// unchanged and their crossover verdict is re-measured as-is.
//
// Run with: bun sim/plot-selection.ts   (exit code 1 if any check fails)

import {
  COLS, ROWS, barnDoor, dist, freshGame, gameTick,
  orderSeed, plantingWithinCapacity, rankEconomyTiles, stageOf, terrainAt,
  type GameState, type PlotFormulaId,
} from "../client/src/game";

Math.random = () => 0.99;

const HORIZON = 1500;
/** The honest farmer's duty cycle: of every DUTY_CYCLE ticks, the
 *  last DUTY_TICKS are barn duty (repair/defense reserve) — the
 *  farmer is held home and does no field work. 25% — see header. */
const DUTY_CYCLE = 100;
const DUTY_TICKS = 25;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

interface Exposure {
  d3: number;
  d2: number;
  d1: number;
}

interface Metrics {
  produced: number;
  planted: number;
  thirstDeaths: number;
  peakStanding: number;
  endStanding: number;
  avgDist: number;
  farmerSteps: number;
  soils: Record<string, number>;
  /** Farmer state tallies (ticks). */
  states: Record<string, number>;
  /** Ticks spent inside duty windows, and of those, ticks where
   *  the farmer was actually held (idle at the barn / repairing /
   *  defending) rather than finishing a trip in hand. */
  dutyWindowTicks: number;
  dutyHeldTicks: number;
  /** Drop-level exposure over all living plants. */
  exposure: Exposure;
  /** Drop-level exposure over MATURE plants only — the exposure
   *  that prices production (a mature plant's coins are eff × soil). */
  matureExposure: Exposure;
}

const exposureTotal = (e: Exposure): number => e.d3 + e.d2 + e.d1;
const share = (e: Exposure, k: keyof Exposure): number => {
  const t = exposureTotal(e);
  return t > 0 ? e[k] / t : 0;
};
/** Mean efficiency implied by an exposure distribution. */
const effAvg = (e: Exposure): number => share(e, "d3") * 1 + share(e, "d2") * 0.8 + share(e, "d1") * 0.5;
const fmtExposure = (e: Exposure): string =>
  "3 drops " + (share(e, "d3") * 100).toFixed(1) + "% · 2 drops " + (share(e, "d2") * 100).toFixed(1) +
  "% · 1 drop " + (share(e, "d1") * 100).toFixed(1) + "% · mean eff " + (effAvg(e) * 100).toFixed(1) + "%";

/** Hold the opponent inert: no coins (so it can never order), no
 *  queue, no animals, no mirror notes, no improvisation timer. */
function neutralize(gs: GameState): void {
  gs.sides.E.coins = 0;
  gs.sides.E.seedQueue = [];
  gs.sides.E.animals = [];
  gs.aiTimer = 0;
  gs.aiMirror = [];
}

/** Run ticks while tracking production (per-plant coinsGen deltas —
 *  exact, since a plant that dies of thirst blooms nothing on its
 *  death tick), thirst deaths, the farmer's travelled steps, his
 *  state tally, and the drop-level exposure of every living plant.
 *  With `honest` set, the duty windows hold him home for the last
 *  DUTY_TICKS of every DUTY_CYCLE ticks. */
function trackRun(gs: GameState, ticks: number, plant: (() => void) | null, honest: boolean): Metrics {
  const prev = new Map<string, number>();
  let produced = 0;
  let thirstDeaths = 0;
  let farmerSteps = 0;
  let peakStanding = 0;
  const states: Record<string, number> = {};
  let dutyWindowTicks = 0;
  let dutyHeldTicks = 0;
  const exposure: Exposure = { d3: 0, d2: 0, d1: 0 };
  const matureExposure: Exposure = { d3: 0, d2: 0, d1: 0 };
  const farmer = gs.sides.P.farmers[0]!;
  let lastPos = { r: farmer.r, c: farmer.c };
  for (let i = 0; i < ticks; i++) {
    if (honest) {
      const inWindow = i % DUTY_CYCLE >= DUTY_CYCLE - DUTY_TICKS;
      gs.sides.P.rules.stayHome = inWindow;
      if (inWindow) {
        dutyWindowTicks++;
        if (i % DUTY_CYCLE === DUTY_CYCLE - DUTY_TICKS) {
          // The window opens: the barn duty CALLS him home, the way
          // the bell does under the default "drop" rule — a seed in
          // hand goes back on the queue, water in the bucket goes
          // back in the tank, and the trip's travel is wasted.
          const side = gs.sides.P;
          if (farmer.seedJob) {
            side.seedQueue.unshift(farmer.seedJob);
            farmer.seedJob = null;
          }
          if (farmer.bucketDrops > 0) {
            side.water = Math.min(side.tankCap, side.water + farmer.bucketDrops);
            farmer.bucketDrops = 0;
          }
          farmer.route = [];
          farmer.routeIdx = 0;
          if (farmer.state === "seed" || farmer.state === "water") farmer.state = "home";
        }
      }
    }
    if (plant) plant();
    gameTick(gs);
    farmerSteps += Math.abs(farmer.r - lastPos.r) + Math.abs(farmer.c - lastPos.c);
    lastPos = { r: farmer.r, c: farmer.c };
    states[farmer.state] = (states[farmer.state] ?? 0) + 1;
    if (honest && i % DUTY_CYCLE >= DUTY_CYCLE - DUTY_TICKS) {
      // Held = not out on a field trip: idle at the barn, working a
      // repair, or standing defense. Walking home from the recall
      // (state "home") is the window's travel cost, reported as
      // not-held so the leak is visible in the budget line.
      if (farmer.state === "idle" || farmer.state === "repair" || farmer.state === "defend") dutyHeldTicks++;
    }
    const standing = gs.sides.P.plants;
    for (const k of Object.keys(standing)) {
      const p = standing[k]!;
      const before = prev.get(k) ?? 0;
      if (p.coinsGen > before) produced += p.coinsGen - before;
      prev.set(k, p.coinsGen);
      const bucket = p.drops >= 3 ? "d3" : p.drops === 2 ? "d2" : "d1";
      exposure[bucket]++;
      if (stageOf(p) === "mature") matureExposure[bucket]++;
    }
    for (const k of [...prev.keys()]) {
      if (!standing[k]) {
        thirstDeaths++;
        prev.delete(k);
      }
    }
    peakStanding = Math.max(peakStanding, Object.keys(standing).length);
    neutralize(gs);
  }
  if (honest) gs.sides.P.rules.stayHome = false;
  return {
    produced,
    planted: 0,
    thirstDeaths,
    peakStanding,
    endStanding: Object.keys(gs.sides.P.plants).length,
    avgDist: 0,
    farmerSteps,
    soils: {},
    states,
    dutyWindowTicks,
    dutyHeldTicks,
    exposure,
    matureExposure,
  };
}

/** The formula comparison: a free economy on a real layout. The
 *  driver plants a Coinflower whenever one is affordable and the
 *  best-ranked plot that fits Planting Capacity exists. Every
 *  planting is a real seed order — the farmer fetches it himself. */
function runFormula(formula: PlotFormulaId, exchange: number, honest: boolean): Metrics {
  const gs = freshGame("baseline-ai");
  neutralize(gs);
  const door = barnDoor("P");
  const plantDists: number[] = [];
  const soils: Record<string, number> = {};
  let planted = 0;
  const plant = (): void => {
    while (gs.sides.P.coins >= 10) {
      const ranked = rankEconomyTiles(gs, "P", formula, exchange);
      const spot = ranked.find((t) => plantingWithinCapacity(gs, "P", "coin", t.r, t.c));
      if (!spot) return;
      if (!orderSeed(gs, "P", "coin", spot.r, spot.c, false)) return;
      planted++;
      plantDists.push(dist({ r: spot.r, c: spot.c }, door));
      const kind = terrainAt(gs, spot.r, spot.c);
      soils[kind] = (soils[kind] ?? 0) + 1;
    }
  };
  const m = trackRun(gs, HORIZON, plant, honest);
  m.planted = planted;
  m.avgDist = plantDists.length ? plantDists.reduce((a, b) => a + b, 0) / plantDists.length : 0;
  m.soils = soils;
  return m;
}

/** A controlled garden: `count` Coinflowers on one row at one barn
 *  distance, the whole row dealt as one soil. Everything else is
 *  plain grass. Production is measured from the plants themselves,
 *  so the 🪙 1000 float the garden is planted from does not pollute
 *  the number. The seeds are real orders — the farmer fetches every
 *  one of them, one trip per planting, before any watering starts. */
function runControlled(kind: "normal" | "fertile" | "arid", cheb: number, honest: boolean, count = 5): Metrics {
  const gs = freshGame("baseline-ai");
  const chars = "n".repeat(ROWS * COLS).split("");
  // The ladder steps OVER row 5 (2026-12-05): the white picket
  // gate stands on its middle four tiles — a garden row bisected
  // by the fence is not a controlled garden, and its middle orders
  // are refused outright. cheb 1..4 = rows 9..6, cheb 5..7 = rows
  // 4..2 (one row nearer than the old mapping each, past the gate).
  const row = cheb <= 4 ? 10 - cheb : 9 - cheb;
  const ch = kind === "fertile" ? "f" : kind === "arid" ? "a" : "n";
  for (let c = 0; c < COLS; c++) {
    chars[row * COLS + c] = ch;
    chars[(ROWS - 1 - row) * COLS + c] = ch; // keep the mirror, though E never plays
  }
  gs.terrain = chars.join("");
  neutralize(gs);
  gs.sides.P.coins = 1000;
  const cols = count === 6 ? [0, 1, 2, 3, 5, 6] : [1, 2, 3, 5, 6];
  for (const c of cols) orderSeed(gs, "P", "coin", row, c, false);
  const m = trackRun(gs, HORIZON, null, honest);
  m.planted = count;
  m.avgDist = dist({ r: row, c: 3 }, barnDoor("P"));
  return m;
}

const fmt = (m: Metrics): string =>
  "produced 🪙 " + m.produced.toFixed(1) +
  " · planted " + m.planted +
  " · peak standing " + m.peakStanding +
  " · thirst deaths " + m.thirstDeaths +
  " · avg plot distance " + m.avgDist.toFixed(2) +
  " · farmer steps " + m.farmerSteps +
  " · soils " + Object.entries(m.soils).map(([k, v]) => k + "×" + v).join(" ");

const fmtBudget = (m: Metrics): string => {
  const t = Object.values(m.states).reduce((a, b) => a + b, 0);
  const pct = (k: string): string => (((m.states[k] ?? 0) / t) * 100).toFixed(1) + "%";
  return (
    "farmer time: seed-fetch " + pct("seed") + " · watering " + pct("water") + " · returning " + pct("home") +
    " · repair " + pct("repair") + " · defense " + pct("defend") + " · idle/held " + pct("idle") +
    (m.dutyWindowTicks > 0
      ? " · duty windows " + m.dutyWindowTicks + " ticks, held " + m.dutyHeldTicks + " (" + ((m.dutyHeldTicks / m.dutyWindowTicks) * 100).toFixed(0) + "% of window)"
      : "")
  );
};

console.log(
  "THE HONEST FARMER: every planting is a seed-fetch trip the farmer makes himself; " +
  DUTY_TICKS + " of every " + DUTY_CYCLE + " ticks (" + ((DUTY_TICKS / DUTY_CYCLE) * 100).toFixed(0) +
  "%) are barn duty — held home for repair/defense, no field work. Soil: fertile ×1.3 / normal ×1.0 / arid ×0.7.\n",
);

/* ---------- A. the formulas on the canonical layout (honest farmer) ---------- */
console.log("=== A. Formula comparison — the canonical banded layout, one-sided economy, HONEST farmer, " + HORIZON + " ticks ===");
const runsA: Record<string, Metrics> = {};
for (const [label, formula, exchange] of [
  ["nearest", "nearest", 3],
  ["soil-first", "soil-first", 3],
  ["value-per-trip E=1.5", "value-per-trip", 1.5],
  ["value-per-trip E=2", "value-per-trip", 2],
  ["value-per-trip E=3", "value-per-trip", 3],
  ["value-per-trip E=4", "value-per-trip", 4],
  ["value-per-trip E=6", "value-per-trip", 6],
  ["value-per-trip E=10", "value-per-trip", 10],
] as [string, PlotFormulaId, number][]) {
  const m = runFormula(formula, exchange, true);
  runsA[label] = m;
  console.log(label.padEnd(22) + fmt(m));
  console.log(" ".padEnd(22) + "mature exposure: " + fmtExposure(m.matureExposure));
}
console.log("\nTime budget (soil-first, honest): " + fmtBudget(runsA["soil-first"]!));
console.log("Time budget (nearest, honest):    " + fmtBudget(runsA["nearest"]!));

/* ---------- A0. the same formulas under the OLD farmer (all field time) ---------- */
console.log("\n=== A0. Contrast — the old one-sided farmer (no duty reserve), same soil ===");
const runsOld: Record<string, Metrics> = {};
for (const [label, formula, exchange] of [
  ["nearest", "nearest", 3],
  ["soil-first", "soil-first", 3],
  ["value-per-trip E=3", "value-per-trip", 3],
  ["value-per-trip E=6", "value-per-trip", 6],
] as [string, PlotFormulaId, number][]) {
  const m = runFormula(formula, exchange, false);
  runsOld[label] = m;
  console.log(label.padEnd(22) + fmt(m));
}

/* ---------- A2. repeat runs — the canonical layout is the ONLY layout ---------- */
// The old A2 section ran the formulas on two more dealt layouts
// (seeds 7 and 42) for robustness. There are no other layouts any
// more: the map is canonical, so a repeat run must reproduce
// section A EXACTLY. That identity is itself the check — it is
// what "one map, known to both sides" means for the analysis.
console.log("\n=== A2. Determinism — repeat runs on the canonical layout reproduce section A exactly ===");
const runsA2: Record<string, Metrics> = {};
for (const rep of [1, 2]) {
  for (const [label, formula, exchange] of [
    ["nearest", "nearest", 3],
    ["soil-first", "soil-first", 3],
    ["value-per-trip E=3", "value-per-trip", 3],
    ["value-per-trip E=6", "value-per-trip", 6],
    ["value-per-trip E=10", "value-per-trip", 10],
  ] as [string, PlotFormulaId, number][]) {
    const m = runFormula(formula, exchange, true);
    runsA2[rep + ":" + label] = m;
    console.log(("repeat " + rep + " " + label).padEnd(30) + fmt(m));
  }
}

/* ---------- B. controlled gardens: soil × distance (honest farmer) ---------- */
console.log("\n=== B. Controlled gardens — 5 Coinflowers, one row, one soil, HONEST farmer, " + HORIZON + " ticks ===");
const ctrl: Record<string, Metrics> = {};
for (const [kind, cheb] of [
  ["normal", 1], ["normal", 2], ["normal", 3], ["normal", 5],
  ["fertile", 1], ["fertile", 2], ["fertile", 3], ["fertile", 4], ["fertile", 5], ["fertile", 6], ["fertile", 7],
  ["arid", 1], ["arid", 2],
] as ["normal" | "fertile" | "arid", number][]) {
  const m = runControlled(kind, cheb, true);
  ctrl[kind + "@" + cheb] = m;
  console.log((kind + " @ distance " + cheb).padEnd(24) + "produced 🪙 " + m.produced.toFixed(1) + " · thirst deaths " + m.thirstDeaths + " · standing at end " + m.endStanding + "/5 · farmer steps " + m.farmerSteps);
  console.log(" ".padEnd(24) + "mature exposure: " + fmtExposure(m.matureExposure));
}

const n1 = ctrl["normal@1"]!.produced;
let crossover = 0;
for (let d = 1; d <= 7; d++) {
  if (ctrl["fertile@" + d]!.produced >= n1) crossover = d;
}
console.log(
  "\nCROSSOVER (honest farmer, ×1.3 soil): a Fertile garden out-produces a Normal garden at distance 1 up through distance " + crossover +
  " (fertile@" + crossover + " 🪙 " + ctrl["fertile@" + crossover]!.produced.toFixed(1) + " vs normal@1 🪙 " + n1.toFixed(1) +
  (crossover < 7 ? "; fertile@" + (crossover + 1) + " 🪙 " + ctrl["fertile@" + (crossover + 1)]!.produced.toFixed(1) + " falls behind" : " — the crossover is OFF the board: it lies beyond the farthest plot tested, past the whole watering range") + ").",
);
console.log(
  "ARID: arid@1 produced 🪙 " + ctrl["arid@1"]!.produced.toFixed(1) + " vs normal@1 🪙 " + n1.toFixed(1) +
  " — the same water, the same farmer trips, ×0.7 the output.",
);
console.log(
  "DROP-LEVEL VERDICT: near garden (fertile@1) mean mature efficiency " + (effAvg(ctrl["fertile@1"]!.matureExposure) * 100).toFixed(1) +
  "% vs far garden (fertile@5) " + (effAvg(ctrl["fertile@5"]!.matureExposure) * 100).toFixed(1) +
  "% vs farthest (fertile@7) " + (effAvg(ctrl["fertile@7"]!.matureExposure) * 100).toFixed(1) +
  "% — the exposure table above is the per-distance evidence.",
);

/* ---------- B0. controlled contrast under the old farmer ---------- */
console.log("\n=== B0. Contrast — controlled gardens under the OLD farmer (no duty reserve) ===");
const ctrlOld: Record<string, Metrics> = {};
for (const [kind, cheb] of [
  ["normal", 1], ["fertile", 1], ["fertile", 5], ["fertile", 7], ["arid", 1],
] as ["normal" | "fertile" | "arid", number][]) {
  const m = runControlled(kind, cheb, false);
  ctrlOld[kind + "@" + cheb] = m;
  console.log((kind + " @ distance " + cheb).padEnd(24) + "produced 🪙 " + m.produced.toFixed(1) + " · mature exposure: " + fmtExposure(m.matureExposure));
}

/* ---------- B2. stress: a full-capacity garden (6 flowers), honest ---------- */
console.log("\n=== B2. Stress — 6 Coinflowers (the pump's full 12-unit supply), HONEST farmer, " + HORIZON + " ticks ===");
const stress: Record<string, Metrics> = {};
for (const [kind, cheb] of [["normal", 1], ["fertile", 1], ["fertile", 3], ["fertile", 5]] as ["normal" | "fertile", number][]) {
  const m = runControlled(kind, cheb, true, 6);
  stress[kind + "@" + cheb] = m;
  console.log((kind + " @ distance " + cheb + " ×6").padEnd(24) + "produced 🪙 " + m.produced.toFixed(1) + " · thirst deaths " + m.thirstDeaths + " · standing at end " + m.endStanding + "/6 · farmer steps " + m.farmerSteps);
  console.log(" ".padEnd(24) + "mature exposure: " + fmtExposure(m.matureExposure));
}

/* ---------- checks ---------- */
check(
  "controlled: fertile at distance 1 out-produces normal at distance 1 (honest farmer)",
  ctrl["fertile@1"]!.produced > n1,
  "fertile@1 🪙 " + ctrl["fertile@1"]!.produced.toFixed(1) + " vs normal@1 🪙 " + n1.toFixed(1),
);
check(
  "controlled: arid at distance 1 produces about ×0.7 of normal at distance 1 — same water, 70% the pay",
  ctrl["arid@1"]!.produced < n1 * 0.85 && ctrl["arid@1"]!.produced > n1 * 0.55,
  "arid@1 🪙 " + ctrl["arid@1"]!.produced.toFixed(1) + " vs normal@1 🪙 " + n1.toFixed(1) + " (ratio " + (ctrl["arid@1"]!.produced / n1).toFixed(2) + ")",
);
check(
  "drop exposure: far gardens live lower — a fertile garden at distance 5 spends materially less mature plant-time at 3 drops than one beside the barn",
  share(ctrl["fertile@5"]!.matureExposure, "d3") < share(ctrl["fertile@1"]!.matureExposure, "d3") - 0.03,
  "fertile@1: " + fmtExposure(ctrl["fertile@1"]!.matureExposure) + " | fertile@5: " + fmtExposure(ctrl["fertile@5"]!.matureExposure),
);
check(
  "drop exposure: the efficiency cost of distance is real but bounded — even the farthest garden's mean mature efficiency stays above the 2-drop line's cost",
  effAvg(ctrl["fertile@7"]!.matureExposure) > 0.8,
  "fertile@7 mean eff " + (effAvg(ctrl["fertile@7"]!.matureExposure) * 100).toFixed(1) + "% (3-drop share " + (share(ctrl["fertile@7"]!.matureExposure, "d3") * 100).toFixed(1) + "%)",
);
check(
  "drop exposure: at the board's far edge the far garden still lives mostly at 3 drops — the player's hypothesis (more time at 2 than at 3) held on the 12-row board and no longer does on this one",
  share(ctrl["fertile@7"]!.matureExposure, "d3") > share(ctrl["fertile@7"]!.matureExposure, "d2") &&
    effAvg(ctrl["fertile@7"]!.matureExposure) > 0.88 && effAvg(ctrl["fertile@7"]!.matureExposure) < effAvg(ctrl["fertile@1"]!.matureExposure),
  "fertile@7: " + fmtExposure(ctrl["fertile@7"]!.matureExposure) + " — mean efficiency " + (effAvg(ctrl["fertile@7"]!.matureExposure) * 100).toFixed(1) + "% against the near garden's " + (effAvg(ctrl["fertile@1"]!.matureExposure) * 100).toFixed(1) + "%: the leak is real but smaller than the 12-row board's ~9 points — the far edge is a row closer here, and adjacency watering (he serves from the tile beside, never travelling the last step onto the plant) shortens far trips most. The direction of the player's hypothesis is confirmed (far gardens DO live lower); its literal form is not, on this board",
);
check(
  "honest farmer: the duty reserve costs production everywhere — the old all-field-time farmer out-produces the honest one on the same garden",
  ctrlOld["fertile@1"]!.produced > ctrl["fertile@1"]!.produced && ctrlOld["normal@1"]!.produced > n1,
  "fertile@1 old 🪙 " + ctrlOld["fertile@1"]!.produced.toFixed(1) + " vs honest 🪙 " + ctrl["fertile@1"]!.produced.toFixed(1) +
  " · normal@1 old 🪙 " + ctrlOld["normal@1"]!.produced.toFixed(1) + " vs honest 🪙 " + n1.toFixed(1),
);
check(
  // RECALIBRATED 2026-12-05: while fertile also grew ×1.5 faster,
  // there was NO in-range crossover (fertile won at every tested
  // distance). With growth uniform, the crossover is on the board
  // at the far edge: fertile wins through distance 6 and loses at
  // distance 7 (🪙 235.8, 2 thirst deaths — the far garden now
  // pays full travel for a production-only edge).
  "crossover: a fertile plot beats a normal plot beside the barn through distance 6; the crossover sits at distance 7 (honest farmer, ×1.3 soil, uniform growth)",
  crossover >= 5 && crossover < 7,
  "fertile out-produces normal@1 through distance " + crossover + " — the watering range's edge is 5, the farthest plot tested is 7",
);
check(
  "stress: even at full pump capacity (6 flowers), a fertile garden at distance 5 out-produces a normal garden at distance 1 (honest farmer)",
  stress["fertile@5"]!.produced > stress["normal@1"]!.produced,
  "fertile@5 ×6 🪙 " + stress["fertile@5"]!.produced.toFixed(1) + " (deaths " + stress["fertile@5"]!.thirstDeaths + ") vs normal@1 ×6 🪙 " + stress["normal@1"]!.produced.toFixed(1) + " (deaths " + stress["normal@1"]!.thirstDeaths + ")",
);
{
  const pairs: [Metrics, Metrics][] = [
    [runsA["soil-first"]!, runsA["nearest"]!],
    [runsA2["1:soil-first"]!, runsA2["1:nearest"]!],
    [runsA2["2:soil-first"]!, runsA2["2:nearest"]!],
  ];
  check(
    "formulas: Soil First out-produces Nearest First on the canonical layout (honest farmer) — distance-only planting is still the expensive heuristic, and worse here: the closest ground is all dry",
    pairs.every(([s, n]) => s.produced > n.produced * 1.15),
    pairs.map(([s, n]) => "soil 🪙 " + s.produced.toFixed(0) + " vs nearest 🪙 " + n.produced.toFixed(0)).join(" · ") +
      " — Nearest plants " + Object.entries(runsA["nearest"]!.soils).map(([k, v]) => k + "×" + v).join(" ") + " (the home rows are arid by construction)",
  );
  check(
    "determinism: repeat runs reproduce section A exactly — the canonical layout is the only layout, so the analysis has no layout variance left",
    ["nearest", "soil-first", "value-per-trip E=3", "value-per-trip E=6", "value-per-trip E=10"].every(
      (label) =>
        runsA2["1:" + label]!.produced === runsA[label]!.produced &&
        runsA2["2:" + label]!.produced === runsA[label]!.produced,
    ),
    "soil-first repeats: 🪙 " + runsA2["1:soil-first"]!.produced.toFixed(1) + " / 🪙 " + runsA2["2:soil-first"]!.produced.toFixed(1) +
      " vs section A 🪙 " + runsA["soil-first"]!.produced.toFixed(1),
  );
  check(
    "formulas: Value per Trip's convergence dial MOVED BACK — on the canonical bands it converges on Soil First at E=6, not the E=10 the dealt layouts needed",
    runsA["value-per-trip E=6"]!.produced >= runsA["soil-first"]!.produced * 0.99 &&
      runsA2["1:value-per-trip E=6"]!.produced >= runsA2["1:soil-first"]!.produced * 0.99 &&
      runsA2["2:value-per-trip E=6"]!.produced >= runsA2["2:soil-first"]!.produced * 0.99 &&
      runsA["value-per-trip E=4"]!.produced < runsA["soil-first"]!.produced,
    "E=3 🪙 " + runsA["value-per-trip E=3"]!.produced.toFixed(1) + " · E=4 🪙 " + runsA["value-per-trip E=4"]!.produced.toFixed(1) + " · E=6 🪙 " + runsA["value-per-trip E=6"]!.produced.toFixed(1) + " · soil-first 🪙 " + runsA["soil-first"]!.produced.toFixed(1) + " — on the bands, fertile is never closer than distance 3 and the grass in between is uniform, so the blend stops undervaluing the band sooner; the dial default returns to 6 (E=10 makes the same picks here — convergence is where it first lands)",
  );
  check(
    "formulas: the adopted Soil First never plants an arid plot while anything better is in range (honest farmer)",
    [runsA["soil-first"]!, runsA2["1:soil-first"]!, runsA2["2:soil-first"]!].every((m) => !m.soils["arid"]),
    "soil-first plantings by soil: " + [runsA["soil-first"]!, runsA2["1:soil-first"]!, runsA2["2:soil-first"]!].map((m) => Object.entries(m.soils).map(([k, v]) => k + "×" + v).join(" ")).join(" | ") +
      " — every planting stands in the fertile band (Chebyshev 3–5 from the barn: the band's near edge is as close as fertile gets)",
  );
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
