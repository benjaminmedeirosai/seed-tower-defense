import { WORLDS } from "./game";
import { LOADOUTS } from "./library";
import type { MatchRun, SoloRun } from "./match-history";

export type Results = {
  attempts: number; wins: number; losses: number; draws: number; stopped: number;
  decided: number; playerWinRate: number | null; medianWinSeconds: number | null;
};
export function resultsFor(runs: readonly SoloRun[]): Results {
  const wins = runs.filter(run => run.result === "win"), losses = runs.filter(run => run.result === "lose").length;
  const times = wins.map(run => run.seconds).sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  return { attempts: runs.length, wins: wins.length, losses,
    draws: runs.filter(run => run.result === "draw").length, stopped: runs.filter(run => run.result === "abandoned").length,
    decided: wins.length + losses, playerWinRate: wins.length + losses ? wins.length / (wins.length + losses) : null,
    medianWinSeconds: !times.length ? null : times.length % 2 ? times[middle]! : (times[middle - 1]! + times[middle]!) / 2,
  };
}
export function rulesCohort(run: MatchRun): string {
  if (!run.recording) return "legacy";
  if (run.recording.actions.some(action => action.kind === "rules-version-change")) return "mixed";
  return run.recording.rulesVersion;
}
export function historyStats(runs: readonly MatchRun[], cohort = "all") {
  // Sync may present the same run through several peers. Count its stable ID once.
  const unique = [...new Map(runs.map(run => [run.id, run])).values()];
  const solo = unique.filter((run): run is SoloRun => run.mode === "solo" && (cohort === "all" || rulesCohort(run) === cohort));
  const stages = WORLDS.map(world => ({ id: world.id, name: `${world.n}. ${world.name}`, n: world.n,
    ...resultsFor(solo.filter(run => run.stageId === world.id)) }));
  stages.sort((a, b) => (a.playerWinRate ?? 2) - (b.playerWinRate ?? 2) || b.decided - a.decided || a.n - b.n);
  const ais = LOADOUTS.map(ai => {
    const matches = solo.filter(run => run.opponent === ai.id);
    const results = resultsFor(matches);
    return { id: ai.id, name: ai.name, ...results,
      enemyWinRate: results.decided ? results.losses / results.decided : null,
      setups: new Set(matches.filter(run => run.result === "win" || run.result === "lose").map(run => `${run.stageId || "free-play"}:${rulesCohort(run)}`)).size,
    };
  }).sort((a, b) => (b.enemyWinRate ?? -1) - (a.enemyWinRate ?? -1) || b.decided - a.decided || a.name.localeCompare(b.name));
  return { total: resultsFor(solo), stages, ais };
}
