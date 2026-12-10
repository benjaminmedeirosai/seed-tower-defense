import assert from "node:assert/strict";
import { freshGame, beginGameRecording } from "../client/src/game";
import { historyProfile, setDisplayName, soloRun, storeRun, readArchive, type SoloRun } from "../client/src/match-history";
import { historyStats, rulesCohort, resultsFor } from "../client/src/history-stats";
import { historySync } from "../client/src/history-sync";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
} });
const profile = historyProfile();
assert.equal(setDisplayName("  Ben   Medeiros  "), "Ben Medeiros");
assert.equal(historyProfile().name, "Ben Medeiros");
assert.equal(historyProfile().id, profile.id, "changing a name preserves identity");
assert.equal(setDisplayName("   "), null);
assert.equal(historyProfile().name, "Ben Medeiros", "blank names cannot replace the existing name");
assert.equal(setDisplayName("a".repeat(30))!.length, 24);
setDisplayName("Ben");
function run(n: number, stageId: string, opponent: string, result: SoloRun["result"], seconds: number, cohort?: string): SoloRun {
  const game = freshGame(opponent, n);
  game.worldId = stageId;
  if (cohort) beginGameRecording(game);
  game.tick = seconds; game.gameOver = true; game.endResult = result === "abandoned" ? null : result;
  const out = soloRun(game, result === "abandoned")!;
  if (out.recording) out.recording.rulesVersion = cohort!;
  return out;
}
const win1 = run(1, "first-steps", "baseline-ai", "win", 100, "build-a");
const win2 = run(2, "first-steps", "baseline-ai", "win", 300, "build-a");
const loss = run(3, "first-steps", "baseline-ai", "lose", 20, "build-a");
const draw = run(4, "first-steps", "baseline-ai", "draw", 500, "build-a");
const stopped = run(5, "first-steps", "baseline-ai", "abandoned", 5, "build-a");
const harder = run(6, "open-field", "sunflower-opener", "lose", 200, "build-a");
const legacy = run(7, "first-steps", "baseline-ai", "win", 50);
const newer = run(8, "first-steps", "baseline-ai", "lose", 50, "build-b");
const all = [win1, win2, loss, draw, stopped, harder, legacy, newer, win1];
const filtered = historyStats(all, "build-a");
assert.equal(filtered.total.attempts, 6, "deduplicate synced runs by stable ID");
const first = filtered.stages.find(row => row.id === "first-steps")!;
assert.equal(first.playerWinRate, 2 / 3, "draws and stopped games do not inflate losses");
assert.equal(first.decided, 3); assert.equal(first.draws, 1); assert.equal(first.stopped, 1);
assert.equal(first.medianWinSeconds, 200, "median uses winning times only");
assert.equal(filtered.stages[0]!.id, "open-field", "lowest observed player win rate sorts first");
assert.equal(filtered.stages.at(-1)!.decided, 0, "unplayed stages cannot be ranked as easiest or hardest");
assert.equal(filtered.ais.find(row => row.id === "baseline-ai")!.enemyWinRate, 1 / 3, "enemy AI wins are player losses");
assert.equal(filtered.ais[0]!.id, "sunflower-opener");
assert.equal(historyStats(all, "legacy").total.attempts, 1);
assert.equal(historyStats(all, "build-b").total.attempts, 1);
assert.equal(historyStats(all).total.attempts, 8);
assert.equal(resultsFor([]).playerWinRate, null, "no data is distinct from zero percent");
assert.equal(rulesCohort(legacy), "legacy");

await storeRun(win1);
setDisplayName("Benjamin");
const renamed = (await readArchive()).find(r => r.id === win1.id)!;
assert.equal(renamed.mode === "solo" && renamed.playerName, "Benjamin");
assert.equal(renamed.seconds, 100); assert.equal(renamed.id, win1.id);
assert.equal(historyProfile().id, profile.id);

const metadata: [string, string][] = [];
const link = historySync(() => {}, { read: async () => [win1], store: async () => {}, profile: () => profile,
  rename: async (id, name) => { metadata.push([id, name]); }, error: message => { throw new Error(message); } });
await link.receive({ type: "history-profile", playerId: profile.id, playerName: "New display name" });
assert.deepEqual(metadata, [[profile.id, "New display name"]], "name metadata can update already-synced records");
await link.receive({ type: "history-profile", playerId: profile.id, playerName: "x".repeat(25) });
assert.equal(metadata.length, 1, "invalid incoming names are rejected");
link.close();
console.log("PASS: display-name validation and identity preservation, historical names, peer metadata, version-filtered level/AI results, deduplication, medians, and correct win-rate denominators.");
