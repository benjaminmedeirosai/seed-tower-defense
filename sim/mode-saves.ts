import { browserStorage } from '../client/src/game-storage';
import { freshGame, applyWorld, WORLDS, serializeGame, parseGame } from '../client/src/game';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
} });
let checks = 0;
function check(ok: boolean, label: string) { if (!ok) throw new Error(label); checks++; }
const free = freshGame('pressure-offense', 7); free.tick = 30;
values.set('seed-tower-defense:save', serializeGame(free));
let loaded = await browserStorage.loadGame({});
check(loaded.slots?.['free-play'] === serializeGame(free), 'legacy active Free Play save remains resumable');
check(Object.keys(loaded.slots ?? {}).length === 1, 'one active resume slot');
const campaign = freshGame('baseline-ai', 8); applyWorld(campaign, WORLDS[0]!.id); campaign.tick = 60;
await browserStorage.saveGame({ state: serializeGame(campaign) });
loaded = await browserStorage.loadGame({});
check(!loaded.slots?.['free-play'], 'Campaign replaces Free Play in the shared slot');
check(loaded.slots?.campaign === serializeGame(campaign), 'Campaign is the active save');
free.tick = 100;
await browserStorage.saveGame({ state: serializeGame(free) });
check((await browserStorage.loadGame({})).state === serializeGame(campaign), 'late write from a superseded mode cannot replace the current match');
campaign.tick = 70;
await browserStorage.saveGame({ state: serializeGame(campaign) });
campaign.tick = 65;
await browserStorage.saveGame({ state: serializeGame(campaign) });
check(parseGame((await browserStorage.loadGame({})).state ?? '')?.tick === 70, 'stale write within the same match is refused');
const tutorial = freshGame('baseline-ai', 9); tutorial.tutorial = true;
await browserStorage.saveGame({ state: serializeGame(tutorial) });
check(parseGame((await browserStorage.loadGame({})).state ?? '')?.gameNumber === 8, 'tutorial never replaces solo save');
await browserStorage.recordWorldResult({ worldId: WORLDS[0]!.id, result: 'win', gameNumber: 8 });
const replacement = freshGame('sunflower-opener', 10);
await browserStorage.saveGame({ state: serializeGame(replacement) });
loaded = await browserStorage.loadGame({});
check(loaded.slots?.['free-play'] === serializeGame(replacement) && !loaded.slots.campaign, 'new Free Play replaces Campaign');
check((await browserStorage.getWorldResults({})).results[WORLDS[0]!.id]?.w === 1, 'Campaign progress survives replacement');
values.clear();
values.set('seed-tower-defense:save:campaign', serializeGame(campaign));
values.set('seed-tower-defense:save:free-play', serializeGame(free));
loaded = await browserStorage.loadGame({});
check(loaded.state === serializeGame(campaign) && Object.keys(loaded.slots ?? {}).length === 1, 'missing active save migrates the newest old mode slot');
values.set('seed-tower-defense:save', serializeGame(free));
check((await browserStorage.loadGame({})).state === serializeGame(free), 'legacy active save takes precedence over inactive mode slots');
values.clear();
check((await browserStorage.loadGame({})).state === null, 'fresh browser has no resume slot');
console.log(`Solo save: ${checks} checks passed`);
