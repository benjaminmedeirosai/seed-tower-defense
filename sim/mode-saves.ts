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
check(loaded.slots?.['free-play'] === serializeGame(free), 'legacy Free Play save remains resumable');
check(!loaded.slots?.campaign, 'migration does not invent Campaign save');
const campaign = freshGame('baseline-ai', 8); applyWorld(campaign, WORLDS[0]!.id); campaign.tick = 60;
await browserStorage.saveGame({ state: serializeGame(campaign) });
loaded = await browserStorage.loadGame({});
check(loaded.slots?.['free-play'] === serializeGame(free), 'starting Campaign preserves legacy Free Play');
check(loaded.slots?.campaign === serializeGame(campaign), 'Campaign saved independently');
free.tick = 50;
await browserStorage.saveGame({ state: serializeGame(free) });
loaded = await browserStorage.loadGame({});
check(parseGame(loaded.slots?.['free-play'] ?? '')?.tick === 50, 'older game number resumes and advances within its own mode');
check(loaded.slots?.campaign === serializeGame(campaign), 'resuming Free Play preserves Campaign');
free.tick = 40;
await browserStorage.saveGame({ state: serializeGame(free) });
check(parseGame((await browserStorage.loadGame({})).slots?.['free-play'] ?? '')?.tick === 50, 'stale same-mode write refused');
const tutorial = freshGame('baseline-ai', 9); tutorial.tutorial = true;
await browserStorage.saveGame({ state: serializeGame(tutorial) });
check((await browserStorage.loadGame({})).slots?.campaign === serializeGame(campaign), 'tutorial never overwrites saves');
const replacement = freshGame('sunflower-opener', 10);
await browserStorage.saveGame({ state: serializeGame(replacement) });
loaded = await browserStorage.loadGame({});
check(loaded.slots?.['free-play'] === serializeGame(replacement), 'new match replaces only its mode');
check(loaded.slots?.campaign === serializeGame(campaign), 'other mode survives replacement');
values.clear();
values.set('seed-tower-defense:save', serializeGame(campaign));
check((await browserStorage.loadGame({})).slots?.campaign === serializeGame(campaign), 'legacy Campaign save migrates');
console.log(`Mode saves: ${checks} checks passed`);
