// Strategy Hunt — the lab's standing gap-hunt, first run.
//
// The lab's job is not only to react to the player's reports: it
// reads actual games, transcribes the strongest line it finds
// into the library, and plays that line against every loadout —
// then develops a strategy-only counter (numbers frozen) or says
// plainly that none exists. This suite is that hunt's first quarry:
//
//   THE PLAYER'S OWN LINE, from his live game vs Long Garden
//   (2026-12-05, read via getMatchLog + loadGame): the screened
//   2×2 block, the tick-90 Chicken that swept the garden row and
//   ate seven plantings, the Pig perimeter wave behind it. It is
//   in the library as the Row Sweep loadout (driveRowSweep), and
//   this suite plays it (seat P) against every library loadout
//   (seat E, fielded by the live engine driver) across seeded
//   games, and reports the record honestly.
//
// Run with: bun sim/strategy-hunt.ts   (report only — no checks;
// the numbers ARE the deliverable)

import {
  driveRowSweep, freshGame, gameTick, type GameState, type RowSweepState,
} from "../client/src/game";
import { LOADOUTS } from "../client/src/library";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HORIZON = 1500;
const SEEDS = [11, 23, 37, 41, 53, 67];

function runOnce(oppId: string, seed: number): { result: string; tick: number; pBarn: number; eBarn: number; sweeps: number } {
  Math.random = mulberry32(seed);
  const gs: GameState = freshGame(oppId);
  const st: RowSweepState = { nextAct: 0, phase: 0, count: 0 };
  while (gs.tick < HORIZON && !gs.gameOver) {
    driveRowSweep(gs, "P", st);
    gameTick(gs);
  }
  return {
    result: gs.gameOver ? (gs.endResult === "win" ? "W" : gs.endResult === "lose" ? "L" : "D") : "U",
    tick: gs.tick,
    pBarn: Math.max(0, Math.round(gs.sides.P.barnHP)),
    eBarn: Math.max(0, Math.round(gs.sides.E.barnHP)),
    sweeps: st.count,
  };
}

console.log("ROW SWEEP (the player's line) vs the library — " + SEEDS.length + " seeded games each, horizon " + HORIZON);
let tw = 0, tl = 0, tu = 0, td = 0;
for (const lo of LOADOUTS) {
  if (lo.id === "row-sweep") continue;
  let w = 0, l = 0, u = 0, d = 0, sweeps = 0, eBarnSum = 0;
  const lines: string[] = [];
  for (const seed of SEEDS) {
    const r = runOnce(lo.id, seed);
    if (r.result === "W") w++;
    else if (r.result === "L") l++;
    else if (r.result === "D") d++;
    else u++;
    sweeps += r.sweeps;
    eBarnSum += r.eBarn;
    lines.push(r.result + "@" + r.tick + "(E" + r.eBarn + ")");
  }
  tw += w; tl += l; tu += u; td += d;
  console.log(
    "  vs " + lo.name.padEnd(18) + " " + w + "W–" + l + "L–" + u + "U" + (d ? "–" + d + "D" : "") +
    "  · waves flown " + sweeps + " · E barn avg " + Math.round(eBarnSum / SEEDS.length) +
    "  · " + lines.join(" "),
  );
}
console.log("  TOTAL: " + tw + "W–" + tl + "L–" + tu + "U" + (td ? "–" + td + "D" : "") + " across " + (tw + tl + tu + td) + " games");
