// FORECAST-VS-ACTUAL AUDIT — the lab's standing hunt for
// foreseeably-negative AI actions (the player's process point,
// 2026-12-05: a loadout action whose 20-tick outcome was
// foreseeably negative is a lab finding, hunted continuously —
// not something he should have to watch happen live in Game 13
// before anyone knows).
//
// HOW IT HUNTS: two full matches are played with the real engine
// while every AI action is observed — a planting is seen the
// tick its order enters the seed queue, a launch the tick the
// animal appears. For each observed action the audit replays
// the Forecast Gate's own evaluation (forecastAction, the exact
// machinery orderSeed consults) against the state at the end of
// the previous tick — the closest reconstructible decision
// state — and scores what actually happened 20 ticks later with
// the gate's own ledger (forecastScore), so forecast and actual
// are priced in the same arithmetic.
//
// THE FINDINGS RULE:
//  - A PLANTING taken with a foreseeably-negative forecast
//    (delta ≤ FORECAST_REJECT_AT) is a BYPASS: the gate enforces
//    plantings, so one landing anyway means a path around it
//    exists. Any bypass FAILS this suite.
//  - A LAUNCH with a foreseeably-negative forecast is reported
//    as a finding (count + examples) but does not fail: the gate
//    is shaped to extend to launches and does not enforce them
//    yet — the audit is how their cost stays visible until it
//    does.
//
// Run with: bun sim/forecast-audit.ts   (exit code 1 on failure)

import {
  FORECAST_REJECT_AT, FORECAST_TICKS, PLANTS, forecastAction, forecastScore,
  freshGame, gameTick, key, orderSeed,
  type ForecastAction, type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

// A varying deterministic RNG (LCG), NOT a pinned constant: the
// constant stub the other suites use (0.99) makes Improvisation's
// weighted roll land on the same kind every check — under it the
// Baseline literally never plants or launches, and this audit
// would price nothing. The Forecast Gate's own evaluations pin
// their own internal seed, so pricing stays deterministic here.
let lcgState = 0x5eed1234;
Math.random = () => {
  lcgState = (lcgState * 1664525 + 1013904223) >>> 0;
  return lcgState / 4294967296;
};

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(
  gs: GameState, side: SideId, species: PlantId, r: number, c: number,
  opts: { age?: number; hp?: number } = {},
): Plant {
  const def = PLANTS[species];
  const mature = (opts.age ?? 100) >= 75;
  const maxHp = mature ? def.hp : 30;
  const p: Plant = {
    side, species, r, c,
    hp: opts.hp ?? maxHp, maxHp,
    drops: 3, age: opts.age ?? 100, drainT: 0, atkCd: 0, kills: 0,
    coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  } as Plant;
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

interface Observed {
  tick: number;
  action: ForecastAction;
  forecastDelta: number;
  realizedDelta: number | null;
  snapshot: string;
  scoreAtDecision: number;
}

/** Play a match, observing side E's actions and pricing each one
 *  by forecast (at decision time) and by realization (+20 ticks). */
function auditMatch(label: string, gs: GameState, ticks: number, script?: (gs: GameState) => void): Observed[] {
  const observed: Observed[] = [];
  let prevSnapshot = JSON.stringify(gs);
  let prevScore = forecastScore(gs, "E");
  const activeQueue = new Set<string>();
  for (const q of gs.sides.E.seedQueue) activeQueue.add(key(q.r, q.c) + ":" + q.species);
  const seenAnimals = new Set<number>(gs.sides.E.animals.map((a) => a.id));
  const pendingRealize: { obs: Observed; atTick: number }[] = [];

  for (let t = 0; t < ticks && !gs.gameOver; t++) {
    if (script) script(gs);
    gameTick(gs);
    // Realizations due this tick.
    for (let i = pendingRealize.length - 1; i >= 0; i--) {
      if (gs.tick >= pendingRealize[i]!.atTick) {
        pendingRealize[i]!.obs.realizedDelta = forecastScore(gs, "E") - pendingRealize[i]!.obs.scoreAtDecision;
        pendingRealize.splice(i, 1);
      }
    }
    // New plantings: orders that entered E's seed queue this tick.
    const nowQueue = new Set<string>();
    for (const q of gs.sides.E.seedQueue) {
      const id = key(q.r, q.c) + ":" + q.species;
      nowQueue.add(id);
      if (!activeQueue.has(id)) {
        const snap = JSON.parse(prevSnapshot) as GameState;
        const { delta } = forecastAction(snap, "E", { kind: "plant", species: q.species, r: q.r, c: q.c });
        const obs: Observed = {
          tick: gs.tick,
          action: { kind: "plant", species: q.species, r: q.r, c: q.c },
          forecastDelta: delta,
          realizedDelta: null,
          snapshot: prevSnapshot,
          scoreAtDecision: prevScore,
        };
        observed.push(obs);
        pendingRealize.push({ obs, atTick: gs.tick + FORECAST_TICKS });
      }
    }
    activeQueue.clear();
    for (const id of nowQueue) activeQueue.add(id);
    // New launches: animals that appeared this tick.
    for (const a of gs.sides.E.animals) {
      if (!seenAnimals.has(a.id)) {
        seenAnimals.add(a.id);
        const snap = JSON.parse(prevSnapshot) as GameState;
        const action: ForecastAction = {
          kind: "launch",
          species: a.species,
          path: (a.pathFull && a.pathFull.length > 0 ? a.pathFull : a.path).slice(),
          hunterTargets: a.hunterTargets ? a.hunterTargets.slice() : undefined,
        };
        const { delta } = forecastAction(snap, "E", action);
        const obs: Observed = {
          tick: gs.tick, action, forecastDelta: delta, realizedDelta: null,
          snapshot: prevSnapshot, scoreAtDecision: prevScore,
        };
        observed.push(obs);
        pendingRealize.push({ obs, atTick: gs.tick + FORECAST_TICKS });
      }
    }
    prevSnapshot = JSON.stringify(gs);
    prevScore = forecastScore(gs, "E");
  }
  console.log(
    "  [" + label + "] observed " + observed.length + " AI actions over " + gs.tick + " ticks" +
    " (gameOver: " + gs.gameOver + ")",
  );
  return observed;
}

function report(label: string, observed: Observed[]): void {
  const plantings = observed.filter((o) => o.action.kind === "plant");
  const launches = observed.filter((o) => o.action.kind === "launch");
  const badPlantings = plantings.filter((o) => o.forecastDelta <= FORECAST_REJECT_AT);
  const badLaunches = launches.filter((o) => o.forecastDelta <= FORECAST_REJECT_AT);
  for (const o of badLaunches) {
    const a = o.action;
    console.log(
      "  FINDING [" + label + "] tick " + o.tick + ": launch " +
      (a.kind === "launch" ? a.species : "") + " forecast " + o.forecastDelta.toFixed(2) +
      (o.realizedDelta !== null ? ", realized " + o.realizedDelta.toFixed(2) : ""),
    );
  }
  check(label + ": no planting was taken with a foreseeably-negative forecast (no gate bypass)",
    badPlantings.length === 0,
    plantings.length + " plantings priced, " + badPlantings.length + " foreseeably negative" +
    (badPlantings.length > 0
      ? " — first at tick " + badPlantings[0]!.tick + " (" + JSON.stringify(badPlantings[0]!.action) + ", forecast " + badPlantings[0]!.forecastDelta.toFixed(2) + ")"
      : ""));
  console.log(
    "  [" + label + "] launches priced: " + launches.length + ", foreseeably negative: " + badLaunches.length +
    " (reported as findings — the gate does not enforce launches yet)",
  );
}

/* ---------- Match 1: Long Garden against the Game 13 Pod line ---------- */
{
  const gs = freshGame("long-garden");
  gs.aiTimer = 0;
  addPlant(gs, "P", "pod", 6, 2, { hp: 39 });
  addPlant(gs, "P", "pod", 6, 3, { hp: 39 });
  addPlant(gs, "P", "pod", 6, 5, { hp: 39 });
  addPlant(gs, "E", "coin", 4, 2, { age: 20 });
  addPlant(gs, "E", "coin", 4, 4, { age: 20 });
  gs.sides.E.coins = 60;
  const observed = auditMatch("long-garden vs the pod line", gs, 900);
  report("long-garden vs the pod line", observed);
  check("long-garden vs the pod line: the audit actually priced the loadout's plantings",
    observed.filter((o) => o.action.kind === "plant").length >= 5,
    observed.filter((o) => o.action.kind === "plant").length + " plantings observed");
}

/* ---------- Match 2: the Baseline, mirrored plantings under fire ----------
   The player side plants Pods on its fertile row through the
   real order path (which also feeds the Mirror its copies), so
   the Baseline's own planting paths — mirror copies and
   improvisation — make their decisions with enemy fire on the
   board. */
{
  const gs = freshGame();
  gs.aiTimer = 0;
  gs.sides.P.coins = 200;
  gs.sides.E.coins = 60;
  let planted = 0;
  const script = (g: GameState): void => {
    if (g.tick === 2 && planted === 0) { if (orderSeed(g, "P", "pod", 6, 3, true)) planted++; }
    if (g.tick === 4 && planted === 1) { if (orderSeed(g, "P", "pod", 6, 5, true)) planted++; }
    if (g.tick === 6 && planted === 2) { if (orderSeed(g, "P", "coin", 7, 3, true)) planted++; }
  };
  const observed = auditMatch("baseline vs a planting player", gs, 700, script);
  report("baseline vs a planting player", observed);
}

console.log(failures === 0 ? "\nFORECAST AUDIT CLEAN" : "\n" + failures + " FORECAST-AUDIT CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
