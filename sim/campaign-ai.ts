// Run the live AI drivers in the player's seat against every campaign stage.
// bun sim/campaign-ai.ts [stage numbers...]
// CAMPAIGN_SAMPLES=1 CAMPAIGN_HORIZON=3600 CAMPAIGN_OUTPUT=/tmp/results.json
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { WORLDS, applyWorld, freshGame, gameTick, runOpponentLoadout, type GameState, type PlayerAction, type Side, type AiDriveState } from "../client/src/game";
import { LOADOUTS, LOADOUTS_BY_ID, TACTICS_BY_ID } from "../client/src/library";

const samples = Number(process.env.CAMPAIGN_SAMPLES ?? 1);
const horizon = Number(process.env.CAMPAIGN_HORIZON ?? 3600);
assert(Number.isInteger(samples) && samples > 0);
assert(Number.isInteger(horizon) && horizon > 0);
const selected = process.argv.slice(2).map(Number);
const worlds = WORLDS.filter(w => !selected.length || selected.includes(w.n));
const output = process.env.CAMPAIGN_OUTPUT ?? "/private/tmp/seed-campaign-ai-results.json";
type Brain = { drive: AiDriveState; timer: number; mirror: GameState["aiMirror"]; decision: number; seen: number };
function visible(side: Side) {
  return { plants: { ...side.plants }, animals: new Set(side.animals.map(a => a.id)), upg: { ...side.upg }, policy: side.rules.watering };
}
// Observe only completed, visible actions. Seeds queued in a farmer's hands
// are never exposed to Mirror Opponent. Copy cadence and delay use the live dials.
function note(brain: Brain, loadout: string, tick: number, action: PlayerAction) {
  if (!LOADOUTS_BY_ID[loadout]!.tactics.some(t => t.tactic === "mirror-opponent")) return;
  const params = TACTICS_BY_ID["mirror-opponent"]!.params;
  brain.seen++;
  if (brain.seen % Math.max(1, Math.round(1 / (params.chance ?? 0.5))) === 0) brain.mirror.push({ at: tick + (params.delayBase ?? 4), action });
}
function observe(before: ReturnType<typeof visible>, side: Side, brain: Brain, loadout: string, tick: number, plants: boolean) {
  if (plants) for (const [tile, plant] of Object.entries(side.plants)) {
    if (before.plants[tile] !== plant) note(brain, loadout, tick, { type: "plant", species: plant.species, r: plant.r, c: plant.c });
  }
  for (const a of side.animals) if (!before.animals.has(a.id)) note(brain, loadout, tick, { type: "animal", species: a.species });
  for (const id of Object.keys(side.upg) as (keyof Side["upg"])[]) {
    if (side.upg[id] > before.upg[id]) note(brain, loadout, tick, { type: "upgrade", id });
  }
  if (side.rules.watering !== before.policy) note(brain, loadout, tick, { type: "policy", id: side.rules.watering });
}

type Run = { stage: number; player: string; enemy: string; trial: number; result: "win" | "lose" | "draw" | "timeout"; ticks: number; playerHP: number; enemyHP: number };
const runs: Run[] = [];
const started = Date.now();
console.log(`Campaign AI test: ${worlds.length} stages × ${LOADOUTS.length} AIs × ${samples} deterministic trials; ${horizon} game seconds maximum.`);
{
  for (const world of worlds) {
    const summary: string[] = [];
    for (const loadout of LOADOUTS) {
      const outcomes: Run[] = [];
      for (let sample = 0; sample < samples; sample++) {
        const gs = freshGame(world.oppLoadout);
        applyWorld(gs, world.id);
        const player: Brain = { drive: freshGame().aiDrive, timer: 0, mirror: [], decision: 0, seen: 0 };
        assert.equal(gs.sides.P.coins, 45); assert.equal(gs.sides.E.coins, 45);
        assert.equal(gs.sides.P.barnMax, 200); assert.equal(gs.sides.E.barnMax, world.enemyBarnHP);
        while (!gs.gameOver && gs.tick < horizon) {
          const enemy: Brain = { drive: gs.aiDrive, timer: gs.aiTimer, mirror: gs.aiMirror, decision: gs.aiDecision ?? 0, seen: gs.aiMirrorSeen ?? 0 };
          const beforePlayer = visible(gs.sides.P);
          gs.aiDrive = player.drive; gs.aiTimer = player.timer; gs.aiMirror = player.mirror; gs.aiDecision = player.decision; gs.aiMirrorSeen = player.seen;
          // Driver calls use false for human-action notifications. Suppress the
          // enemy's mirror ear while its AI state is swapped out, then observe
          // these completed actions explicitly into the correct enemy brain.
          gs.oppLoadout = "long-garden";
          runOpponentLoadout(gs, "P", loadout.id);
          player.drive = gs.aiDrive; player.timer = gs.aiTimer; player.mirror = gs.aiMirror; player.decision = gs.aiDecision ?? 0; player.seen = gs.aiMirrorSeen ?? 0;
          gs.aiDrive = enemy.drive; gs.aiTimer = enemy.timer; gs.aiMirror = enemy.mirror; gs.aiDecision = enemy.decision; gs.aiMirrorSeen = enemy.seen;
          gs.oppLoadout = world.oppLoadout;
          observe(beforePlayer, gs.sides.P, enemy, world.oppLoadout, gs.tick, false);
          gs.aiMirrorSeen = enemy.seen;
          const beforeEnemy = visible(gs.sides.E);
          gameTick(gs); // Actual campaign physics, player farmer rules, and assigned enemy AI.
          observe(beforeEnemy, gs.sides.E, player, loadout.id, gs.tick, true);
          // Player seed plantings are already noted by the live engine.
        }
        const run: Run = { stage: world.n, player: loadout.id, enemy: world.oppLoadout, trial: sample + 1,
          result: gs.endResult ?? "timeout", ticks: gs.tick,
          playerHP: Math.max(0, gs.sides.P.barnHP), enemyHP: Math.max(0, gs.sides.E.barnHP) };
        assert(Number.isFinite(run.playerHP) && Number.isFinite(run.enemyHP));
        outcomes.push(run); runs.push(run);
      }
      const count = (result: Run["result"]) => outcomes.filter(r => r.result === result).length;
      summary.push(`${loadout.name}: ${count("win")}W/${count("lose")}L/${count("timeout")}T/${count("draw")}D`);
    }
    writeFileSync(output, JSON.stringify({ decisionModel: "deterministic-v1", stages: worlds.map(w => ({ id: w.id, n: w.n, map: w.mapId, hp: w.enemyBarnHP, enemy: w.oppLoadout })), samples, horizon, elapsedSeconds: (Date.now() - started) / 1000, runs }, null, 2));
    console.log(`${world.n}. ${world.name} [enemy: ${LOADOUTS_BY_ID[world.oppLoadout]!.name}]: ${summary.join("; ")}`);
  }
}
console.log(`Completed ${runs.length} games in ${((Date.now() - started) / 1000).toFixed(1)}s. Results: ${output}`);
