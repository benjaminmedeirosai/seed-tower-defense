import assert from "node:assert/strict";
import { freshGame, beginGameRecording, logEvent, serializeGame } from "../client/src/game";
import { browserStorage } from "../client/src/game-storage";
import { readActiveRecording, writeActiveRecording } from "../client/src/active-recording-store";

// A tiny asynchronous IndexedDB double exercises the real storage adapter
// without requiring a new package. Transactions commit after request handlers.
const saved = new Map<string, string>();
const db = {
  createObjectStore() {},
  transaction() {
    const pending = new Map<string, string>();
    const tx: any = { objectStore: () => ({
      get(key: string) {
        const request: any = {};
        queueMicrotask(() => {
          request.result = saved.get(key);
          request.onsuccess?.();
          queueMicrotask(() => { for (const [k, v] of pending) saved.set(k, v); tx.oncomplete?.(); });
        });
        return request;
      },
      put(value: string, key: string) { pending.set(key, value); },
    }) };
    return tx;
  },
};
Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
  open() {
    const request: any = {};
    queueMicrotask(() => { request.result = db; request.onupgradeneeded?.(); request.onsuccess?.(); });
    return request;
  },
} });
const local = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => local.get(key) ?? null,
  setItem: (key: string, value: string) => { assert(value.length < 140_000, "full history must not be written into localStorage"); local.set(key, value); },
} });
const game = freshGame("baseline-ai", 50); beginGameRecording(game);
for (let i = 0; i < 700; i++) logEvent(game, "P", "queue", "Long event " + i + "x".repeat(200));
game.tick = 20;
await browserStorage.saveGame({ state: serializeGame(game) });
assert(!JSON.parse(local.get("seed-tower-defense:save")!).recording);
assert.deepEqual(JSON.parse((await browserStorage.loadGame({})).state!).recording, game.recording);
const old = serializeGame(game);
logEvent(game, "P", "queue", "Later action at the same game second");
const newest = serializeGame(game);
await writeActiveRecording(newest);
await writeActiveRecording(old);
assert((await readActiveRecording()) === newest, "same-tick older saves cannot truncate the archive");
const replacement = freshGame("long-garden", 51);
await browserStorage.saveGame({ state: serializeGame(replacement) });
assert.equal(JSON.parse((await browserStorage.loadGame({})).state!).gameNumber, 51, "old IndexedDB recording cannot replace a newer match");
console.log("PASS: large active recordings persist in IndexedDB, small resume markers, same-tick stale-write protection, full reload, and newer-match precedence.");
