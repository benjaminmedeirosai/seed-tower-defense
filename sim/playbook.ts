// The Playbook — standing checks + the Pod Rush measurement (2026-12-05).
//
// Plays are formations as a first-class strategy kind (library.ts
// PLAYS): the Pod Front Line (the player's own rush — two Pods
// sprinted to the far edge of the fertile band, a Snapper
// reinforcing the line, two Coinflowers behind it) and the
// Triangle (his earlier pyramid). A play can be run at any point
// in a match: the player runs one from the Strategies view (its
// seed orders join his order queue in formation order), and the
// Pod Rush (play) loadout opens by running the Pod Front Line
// against him.
//
// PART A pins the mechanics: formation order in the queue, the
// gate step held while its section stands and filled once it
// falls. PART B measures the rush itself — Pod Rush at the
// player's seat against the Baseline — WITH and WITHOUT the white
// picket gate, so the gate's cost to the rush is a number, and so
// is the rush's strength with the Pod Shooter at pea damage 6.
//
// Run with: bun sim/playbook.ts   (exit code 1 if a Part A check fails)

import {
  freshGame, gameTick, drivePlayRush, plantAt, runPlay,
  type GameState, type PlayRushState,
} from "../client/src/game";
import { PLAYS_BY_ID } from "../client/src/library";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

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

/* ---------- Part A: play mechanics ---------- */
{
  const gs = freshGame();
  gs.sides.P.coins = 100;
  const res = runPlay(gs, "P", "pod-front-line");
  const queue = gs.sides.P.seedQueue.map((q) => q.species + "@" + q.r + "," + q.c).join(" ");
  check("play: Pod Front Line queues its open steps in formation order — the Snapper step is held by the gate",
    res.queued === 4 && res.gateBlocked === 1 && res.alreadyStanding === 0 &&
      queue === "pod@4,3 pod@4,4 coin@6,4 coin@6,3",
    "queued " + res.queued + " · gate-held " + res.gateBlocked + " · seed queue: " + queue);

  // The section falls (an animal chewed it through): re-running
  // the play fills the Snapper step in and queues nothing else.
  gs.gateHp[1] = 0;
  const res2 = runPlay(gs, "P", "pod-front-line");
  const snapperQueued = gs.sides.P.seedQueue.some((q) => q.species === "snapper" && q.r === 5 && q.c === 3);
  check("play: once the gate section falls, re-running the play fills the held Snapper step",
    res2.queued === 1 && res2.gateBlocked === 0 && res2.alreadyStanding === 4 && snapperQueued,
    "queued " + res2.queued + " · already standing/queued " + res2.alreadyStanding + " · snapper queued at (5,3): " + snapperQueued);
}
{
  const gs = freshGame();
  gs.sides.P.coins = 100;
  const res = runPlay(gs, "P", "triangle");
  check("play: the Triangle queues 4 steps and holds both of its gate-row steps (Snapper and Bramble)",
    res.queued === 4 && res.gateBlocked === 2,
    "queued " + res.queued + " · gate-held " + res.gateBlocked + " of " + (PLAYS_BY_ID["triangle"]?.steps.length ?? 0) + " steps");
}

/* ---------- Part B: the rush, measured — gate vs no gate ---------- */

interface RushRun {
  result: string;
  eBarn: number;
  firstBarnDmg: number;
  playDoneTick: number;
  gateSectionsDown: number;
  ticks: number;
}

function runRush(seed: number, gateOn: boolean): RushRun {
  Math.random = mulberry32(seed);
  const gs: GameState = freshGame("baseline-ai");
  if (!gateOn) gs.gateHp = [0, 0, 0, 0];
  const st: PlayRushState = { nextAct: 0, phase: 0, doneSteps: [], gateSkipped: [] };
  const play = PLAYS_BY_ID["pod-front-line"]!;
  const lineIdx = [0, 1, 3, 4]; // the four non-gate steps
  let firstBarnDmg = -1;
  let playDoneTick = -1;
  let sectionsDown = 0;
  const seenDown = new Set<number>();
  while (gs.tick < 1500 && !gs.gameOver) {
    drivePlayRush(gs, "P", st);
    gameTick(gs);
    if (firstBarnDmg < 0 && gs.sides.E.barnHP < 200) firstBarnDmg = gs.tick;
    if (playDoneTick < 0 && lineIdx.every((i) => {
      const step = play.steps[i]!;
      const p = plantAt(gs, step.r, step.c);
      return p !== null && p.side === "P" && p.species === step.species;
    })) playDoneTick = gs.tick;
    gs.gateHp.forEach((hp, i) => {
      if (hp === 0 && !seenDown.has(i)) {
        seenDown.add(i);
        sectionsDown++;
      }
    });
  }
  return {
    result: gs.gameOver ? (gs.endResult ?? "draw") : "unfinished",
    eBarn: gs.sides.E.barnHP,
    firstBarnDmg,
    playDoneTick,
    gateSectionsDown: gateOn ? sectionsDown : 0,
    ticks: gs.tick,
  };
}

const SEEDS = [11, 23, 37, 41, 53];
function summarize(label: string, runs: RushRun[]): void {
  const w = runs.filter((r) => r.result === "win").length;
  const l = runs.filter((r) => r.result === "lose").length;
  const u = runs.length - w - l;
  const avg = (f: (r: RushRun) => number): string => {
    const vals = runs.map(f).filter((v) => v >= 0);
    return vals.length ? (vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(0) : "—";
  };
  console.log(
    label + ": " + w + "W–" + l + "L–" + u + "U" +
    " · avg enemy barn HP " + (runs.reduce((s, r) => s + r.eBarn, 0) / runs.length).toFixed(0) +
    " · first enemy-barn damage ~tick " + avg((r) => r.firstBarnDmg) +
    " · front line standing ~tick " + avg((r) => r.playDoneTick) +
    " · gate sections destroyed (total) " + runs.reduce((s, r) => s + r.gateSectionsDown, 0),
  );
}

console.log("\n--- Part B: Pod Rush (player seat) vs Baseline, 5 seeds, horizon 1500 ---");
summarize("gate ON ", SEEDS.map((s) => runRush(s, true)));
summarize("gate OFF", SEEDS.map((s) => runRush(s, false)));
console.log("(The gate delta is the fence's measured cost to the rush; pea damage is 6 in both arms.)");

console.log(failures === 0 ? "\nALL PLAYBOOK CHECKS PASSED" : "\n" + failures + " PLAYBOOK CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
