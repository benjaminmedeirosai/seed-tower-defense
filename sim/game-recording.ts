import assert from "node:assert/strict";
import { applyWorld, beginGameRecording, buyWaterDrop, enqueueAnimalOrder, enqueueSeedOrder, enqueueUpgradeOrder, freshGame, gameTick, logEvent, LOG_CAP, parseGame, serializeGame, WORLDS_BY_ID } from "../client/src/game";
import { recordAction, validRecording } from "../client/src/game-recording";
import { deserializeRun, soloRun, type MatchRun } from "../client/src/match-history";
import { historySync, HISTORY_CHUNK_SIZE } from "../client/src/history-sync";
import { playerView } from "../client/src/versus";

const g = freshGame("long-garden", 9001);
applyWorld(g, "chicken-king"); beginGameRecording(g);
assert.equal(g.recording!.initialState.worldId, "chicken-king");
assert.equal((g.recording!.initialState.sides as typeof g.sides).E.barnHP, 300);
assert.equal(g.recording!.complete, true);
assert.equal(WORLDS_BY_ID["chicken-king"]!.n, 9);
assert.equal(WORLDS_BY_ID["royal-roost"]!.oppLoadout, "pressure-offense");
g.sides.P.coins = 0;
assert(enqueueUpgradeOrder(g, "P", "pump"));
const queued = g.recording!.actions.find(a => a.kind === "queue-order")!;
assert.equal(queued.tick, 0); assert.equal(queued.context.coins, 0);
assert(!g.recording!.actions.some(a => a.kind === "upgrade-installed"));
for (let tick = 0; tick < 50; tick++) gameTick(g);
const upgraded = g.recording!.actions.find(a => a.side === "P" && a.kind === "upgrade-installed")!;
assert(upgraded && upgraded.tick > queued.tick, "upgrade intent and actual purchase have separate timestamps");
assert.deepEqual(upgraded.data, { id: "pump", level: 2, cost: 10 });
assert.equal(queued.context.upgrades.pump, 0, "historical context is immutable");
g.sides.P.coins = 100;
const path = ["8,3", "7,3", "6,3"];
assert(enqueueAnimalOrder(g, "P", "goat", { path }));
path[1] = "7,2";
const launch = g.recording!.actions.find(a => a.side === "P" && a.kind === "animal-launched")!;
assert.deepEqual(launch.data.drawnPath, ["8,3", "7,3", "6,3"]);
assert.deepEqual(launch.data.path, ["8,3", "7,3", "6,3"]);
const actionsBefore = g.recording!.actions.length;
g.sides.P.coins = 0; assert(!buyWaterDrop(g, "P", true));
assert.equal(g.recording!.actions.length, actionsBefore, "rejected commands are not recorded as actions");
for (let i = 0; i < 1200; i++) logEvent(g, "P", "queue", "Full event " + i + " " + "🌱".repeat(150));
assert.equal(g.log.length, LOG_CAP, "live UI tail remains bounded");
assert(g.recording!.events.length > 1200, "full event archive preserves the opening");
assert.equal(g.recording!.events[0]!.tick, 0);
g.gameOver = true; g.endResult = "win";
const run = soloRun(g)!;
assert(run.log.length > 1200 && run.recording!.actions.length > 0);
const json = JSON.stringify(run);
assert(new TextEncoder().encode(json).length > 256 * 1024, "fixture exceeds the old transfer cap");
assert.deepEqual(deserializeRun(json, run.id), run, "full archive survives transport validation");
assert.equal(playerView(g, "P").recording, undefined, "live peer snapshots do not expose the private training archive");
assert(validRecording(g.recording));
const corrupt = structuredClone(g.recording!); corrupt.actions[0]!.sequence = 44;
assert(!validRecording(corrupt));
const legacy = { ...run, recording: undefined, log: run.log.slice(-400) };
assert(deserializeRun(JSON.stringify(legacy), run.id), "legacy histories stay readable");
const resumedLegacy = freshGame(); resumedLegacy.tick = 75; beginGameRecording(resumedLegacy);
assert.equal(resumedLegacy.recording!.complete, false);
assert.equal(resumedLegacy.recording!.startedAtTick, 75);

// Changing ambient luck cannot affect engine outcomes. Compare a continuous
// run with one resumed mid-game, including Row Sweep and Pod Rush driver state.
const nativeRandom = Math.random;
Math.random = () => { throw new Error("The deterministic game engine requested randomness"); };
try {
  for (const ai of ["baseline-ai", "row-sweep", "play-rush"]) {
    const a = parseGame(serializeGame(freshGame(ai)))!;
    beginGameRecording(a);
    a.sides.P.coins = 500;
    enqueueSeedOrder(a, "P", "pod", 6, 3);
    enqueueAnimalOrder(a, "P", "goat", { path: ["8,4", "7,4", "6,4"] });
    for (let i = 0; i < 120; i++) gameTick(a);
    const b = parseGame(serializeGame(a))!;
    for (let i = 0; i < 200; i++) { gameTick(a); gameTick(b); }
    assert.deepEqual(parseGame(serializeGame(a)), parseGame(serializeGame(b)), `${ai}: save/resume keeps deterministic outcomes and recording`);
  }
} finally { Math.random = nativeRandom; }

// Two real history protocol instances with isolated stores exercise chunked
// transfer, backward compatibility, malformed chunks, and full action payloads.
const outboundA: Record<string, unknown>[] = [], outboundB: Record<string, unknown>[] = [];
const received: MatchRun[] = [], errors: string[] = [];
const a = historySync(m => outboundA.push(m), { read: async () => [run], profile: () => ({ id: run.playerId, name: run.playerName }), store: async () => {}, error: s => errors.push(s) });
const b = historySync(m => outboundB.push(m), { read: async () => received, profile: () => ({ id: "1-2-3-4", name: "Receiver" }), store: async r => { received.push(r); }, error: s => errors.push(s) });
for (let rounds = 0; rounds < 100; rounds++) {
  await Promise.resolve();
  while (outboundA.length) await b.receive(outboundA.shift()!);
  while (outboundB.length) await a.receive(outboundB.shift()!);
}
assert.deepEqual(received, [run], "large recording sync preserves every action, route, and event");
assert.equal(errors.length, 0);
const badId = "solo:5-6-7-8:1";
await b.receive({ type: "history-index", ids: [badId] }); await Promise.resolve();
await b.receive({ type: "history-part", id: badId, index: 1, count: 2, payload: "invalid" });
assert(errors.some(e => e.includes("incomplete")));
assert.equal(received.length, 1, "malformed transfers cannot corrupt known histories");
await a.receive({ type: "history-request", id: run.id });
assert(outboundA.some(m => m.type === "history-error"), "old peers receive an explicit update requirement for oversized histories");
a.close(); b.close();
assert(HISTORY_CHUNK_SIZE <= 16 * 1024);
console.log("PASS: full logs, structured commands, upgrade timing, exact routes, context snapshots, legacy compatibility, deterministic save/resume, hidden live recordings, and large chunked history sync.");
