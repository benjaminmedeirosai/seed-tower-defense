import assert from "node:assert/strict";
import { stageLeaderboard, historyProfile, linkHistoryPlayer, isHistoryPlayer, soloRun, deserializeRun, type SoloRun, type MatchRun } from "../client/src/match-history";
import { freshGame, applyWorld, beginGameRecording, gameTick } from "../client/src/game";
import { historySync } from "../client/src/history-sync";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
} });
const profile = historyProfile();
function attempt(n: number, result: SoloRun["result"], seconds: number): SoloRun {
  return { id: `solo:${profile.id}:${n}`, mode: "solo", playerId: profile.id, playerName: "Ben", stageId: "open-field", opponent: "sunflower-opener", result, seconds, finishedAt: 1000 + n, log: [] };
}
const runs = [attempt(1, "win", 300), attempt(2, "win", 150), attempt(3, "lose", 60), attempt(4, "draw", 200), attempt(5, "abandoned", 80), attempt(6, "win", 150)];
const board = stageLeaderboard(runs, "open-field");
assert.equal(board.length, 6, "every attempt stays in the stage leaderboard");
assert.deepEqual(board.filter(r => r.rank !== null).map(r => [r.rank, r.run.seconds]), [[1, 150], [1, 150], [3, 300]], "all wins are ranked, including multiple times for one player");
assert(board.filter(r => r.run.result !== "win").every(r => r.rank === null), "losses, draws, and stopped runs cannot outrank a win");
assert.equal(new Set(board.map(r => r.run.id)).size, 6, "run IDs are unique list keys");
const phoneId = "7-7-7-7";
assert(!isHistoryPlayer(phoneId, profile.id));
linkHistoryPlayer(phoneId);
assert(isHistoryPlayer(phoneId, profile.id), "phone profile can contribute to personal-best times without merging other players");
const unfinished = freshGame("long-garden", 20); applyWorld(unfinished, "open-field"); beginGameRecording(unfinished); gameTick(unfinished);
const stopped = soloRun(unfinished, true)!;
assert.equal(stopped.result, "abandoned");
assert(deserializeRun(JSON.stringify(stopped), stopped.id), "stopped recording syncs like completed attempts");
assert.equal(soloRun(unfinished), null, "unfinished live games aren't falsely recorded as wins or losses");

// A game finished AFTER the channel opens must be advertised without a reconnect.
const fakeWindow = new EventTarget();
Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
const source: MatchRun[] = [], received: MatchRun[] = [];
const outA: Record<string, unknown>[] = [], outB: Record<string, unknown>[] = [];
const errors: string[] = [];
const a = historySync(m => outA.push(m), { read: async () => source, store: async () => {}, profile: () => profile, error: e => errors.push(e) });
const b = historySync(m => outB.push(m), { read: async () => received, store: async r => { received.push(r); }, profile: () => ({ id: phoneId, name: "Phone" }), error: e => errors.push(e) });
await Promise.resolve(); await Promise.resolve();
assert(!outA.some(message => message.type === "history-index"), "initial archive is empty; profile metadata may be announced");
source.push(runs[0]!); fakeWindow.dispatchEvent(new Event("match-history-saved"));
for (let round = 0; round < 40; round++) {
  await Promise.resolve();
  while (outA.length) await b.receive(outA.shift()!);
  while (outB.length) await a.receive(outB.shift()!);
}
assert.deepEqual(received.map(r => r.id), [runs[0]!.id], "new solo win auto-syncs over the existing connection");
assert.equal(errors.length, 0);
a.close(); b.close();
delete (globalThis as Record<string, unknown>).window;
console.log("PASS: every leaderboard attempt, multiple ranked wins, stopped-run archives, linked phone identity, and immediate sync after a solo game finishes.");
