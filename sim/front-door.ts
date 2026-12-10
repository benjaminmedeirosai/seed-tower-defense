// Front doors only for Seed Tower Defense.
//
// The player's rule (2026-12-05): animals come out of the barn
// ONLY through its two front doors — the two tiles in front of
// the 2x2 barn's front face, facing midfield. Never out a side,
// never off a diagonal corner. Before this pass, a no-route launch
// spawned on a RANDOM spawn-row column (1–6), route drawing could
// start on ANY tile touching the barn (sides and diagonal corners
// included), and the AI's hunt/punish route planners started
// their routes from that same ring of touching tiles — so animals
// routinely materialized beside the barn.
//
// The fix: barnFrontTiles names the two door tiles; spawnAnimal —
// the one gate every launch passes through — re-bases every route
// so its first tile is a door (frontDoorPath: a shortest orthogonal
// connector from the nearer door to the route's original first
// tile, added after the route cap so it costs no drawn tiles);
// the hunt/drive launch planners start their routes at the doors;
// and route drawing (App.tsx drawStartTiles) starts only on the
// doors. Challenge/playbook preset animals are placed on the
// field by applyWorld, near their barn — they never exit
// a barn and are exempt (§4 pins that they are untouched).
//
// This suite is the STANDING ASSERTION the fix ships with:
//  §1 no-route launches spawn on a door tile, both sides, both
//     doors seen;
//  §2 routes drawn/launched from side tiles and diagonal corners
//     are re-based: spawn tile and pathFull[0] are a door, the
//     original route's tiles all survive in order, every leg is
//     a single orthogonal step;
//  §3 a route starting on the barn itself is legal only when it
//     steps off through a door;
//  §4 world preset animals stay exactly where the world dealt
//     them (the exemption);
//  §5 across full games (every loadout, seeded RNG, scripted
//     player launching both no-route animals and routes that
//     deliberately start on a side tile), EVERY animal's spawn
//     tile (pathFull[0]) is a door tile of its own side, its first
//     observed position is within one orthogonal step of that
//     door, and no animal's first tile is ever a side or corner
//     tile touching its barn.
//
// Run with: bun sim/front-door.ts   (exit code 1 if any check fails)

import {
  ANIMALS, applyWorld, barnFrontTiles, barnTiles, freshGame, gameTick, isBarnFrontTile, isBarnTile, key, parseTileKey, spawnAnimal,
  WORLDS_BY_ID, resolveWorldGrants, mapForWorld,
  type GameState, type SideId,
} from "../client/src/game";
import { LOADOUTS } from "../client/src/library";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

/** The OLD legal start ring: every non-barn tile touching the
 *  side's barn. The front doors are the only legal members now;
 *  every other member is a forbidden first tile. */
function forbiddenFirstTiles(side: SideId): Set<string> {
  const out = new Set<string>();
  for (const t of barnTiles(side)) {
    for (let r = t.r - 1; r <= t.r + 1; r++) {
      for (let c = t.c - 1; c <= t.c + 1; c++) {
        if (isBarnTile(r, c)) continue;
        if (isBarnFrontTile(side, r, c)) continue;
        out.add(key(r, c));
      }
    }
  }
  return out;
}

function legsOrthogonal(path: string[]): boolean {
  for (let i = 1; i < path.length; i++) {
    const p0 = parseTileKey(path[i - 1]!);
    const p1 = parseTileKey(path[i]!);
    if (Math.abs(p1.r - p0.r) + Math.abs(p1.c - p0.c) !== 1) return false;
  }
  return true;
}

function isSubsequence(needle: string[], hay: string[]): boolean {
  let i = 0;
  for (const k of hay) if (k === needle[i]) i++;
  return i >= needle.length;
}

/* ---------- §1 no-route launches spawn on a door ---------- */
{
  Math.random = mulberry32(23);
  const seen: Record<SideId, Set<string>> = { P: new Set(), E: new Set() };
  let allDoors = true;
  for (const side of ["P", "E"] as SideId[]) {
    for (let i = 0; i < 40; i++) {
      const gs = freshGame();
      gs.sides[side].coins = 500;
      spawnAnimal(gs, side, "chicken", side === "P");
      const a = gs.sides[side].animals[0]!;
      if (!isBarnFrontTile(side, a.r, a.c)) allDoors = false;
      if (a.pathFull.length !== 1 || a.pathFull[0] !== key(a.r, a.c)) allDoors = false;
      seen[side].add(key(a.r, a.c));
    }
  }
  check("no-route launches: every animal spawns on a front door tile",
    allDoors,
    "80 launches across both sides, all on " +
      barnFrontTiles("P").map((t) => key(t.r, t.c)).join("/") + " / " +
      barnFrontTiles("E").map((t) => key(t.r, t.c)).join("/"));
  check("no-route launches: deterministic first clear door on each side",
    seen.P.size === 1 && seen.E.size === 1 && seen.P.has("8,3") && seen.E.has("2,3"),
    "P doors seen: " + [...seen.P].join(", ") + " · E doors seen: " + [...seen.E].join(", "));
}

// The second door is used when the preferred door is occupied.
for (const side of ["P", "E"] as SideId[]) {
  const game = freshGame(); game.sides[side].coins = 500;
  spawnAnimal(game, side, "chicken", side === "P");
  spawnAnimal(game, side, "chicken", side === "P");
  check("blocked first door: launch uses the second clear door on " + side,
    game.sides[side].animals[1]?.c === 4,
    game.sides[side].animals.map(a => key(a.r, a.c)).join(", "));
}

/* ---------- §2 side / corner starts are re-based at the doors ---------- */
{
  Math.random = mulberry32(31);
  const cases: { side: SideId; label: string; path: string[] }[] = [
    // P: front-row diagonal corner (8,2), side tile (9,2), back-corner side (10,2), east mirror (8,5)/(9,5)
    { side: "P", label: "P diagonal corner (8,2)", path: [key(8, 2), key(7, 2), key(6, 2)] },
    { side: "P", label: "P side tile (9,2)", path: [key(9, 2), key(8, 2), key(7, 2)] },
    { side: "P", label: "P back side (10,2)", path: [key(10, 2), key(9, 2), key(8, 2)] },
    { side: "P", label: "P diagonal corner (8,5)", path: [key(8, 5), key(7, 5), key(6, 5)] },
    // E mirrors
    { side: "E", label: "E diagonal corner (2,5)", path: [key(2, 5), key(3, 5), key(4, 5)] },
    { side: "E", label: "E side tile (1,5)", path: [key(1, 5), key(2, 5), key(3, 5)] },
    { side: "E", label: "E back side (0,2)", path: [key(0, 2), key(1, 2), key(2, 2)] },
    // a far mid-field start (the orthogonal suite's shape)
    { side: "P", label: "P far start (7,5)", path: [key(7, 5), key(7, 4)] },
  ];
  let bad = "";
  for (const cs of cases) {
    const gs = freshGame();
    gs.sides[cs.side].coins = 500;
    spawnAnimal(gs, cs.side, "goat", cs.side === "P", undefined, { path: cs.path });
    const a = gs.sides[cs.side].animals[0]!;
    if (!isBarnFrontTile(cs.side, a.r, a.c)) bad = cs.label + ": spawned at " + key(a.r, a.c);
    else if (a.pathFull[0] !== key(a.r, a.c)) bad = cs.label + ": pathFull starts " + a.pathFull[0];
    else if (!isSubsequence(cs.path, a.pathFull)) bad = cs.label + ": original route tiles lost — " + a.pathFull.join(" → ");
    else if (!legsOrthogonal(a.pathFull)) bad = cs.label + ": non-orthogonal leg in " + a.pathFull.join(" → ");
    if (bad) break;
  }
  check("side/corner/far starts: re-based at a door, original route preserved, legs orthogonal",
    bad === "",
    bad || cases.length + " cases: spawn tile and pathFull[0] are front doors, drawn tiles survive in order");
  // The far-start case keeps its loose direction (the route's final leg).
  const gs = freshGame();
  gs.sides.P.coins = 500;
  spawnAnimal(gs, "P", "goat", true, undefined, { path: [key(7, 5), key(7, 4)] });
  const a = gs.sides.P.animals[0]!;
  check("far start: loose direction still derives from the route's final leg (west)",
    a.looseDir?.dr === 0 && a.looseDir?.dc === -1,
    "pathFull " + a.pathFull.join(" → ") + " · looseDir " + JSON.stringify(a.looseDir));
}

/* ---------- §3 a route starting on the barn steps off through a door ---------- */
{
  Math.random = mulberry32(47);
  const gs = freshGame();
  gs.sides.P.coins = 500;
  const drawn = [key(9, 3), key(8, 3), key(8, 4), key(8, 5), key(7, 5)];
  spawnAnimal(gs, "P", "chicken", true, undefined, { path: drawn });
  const a = gs.sides.P.animals[0]!;
  check("barn-head route stepping off through a door is untouched",
    JSON.stringify(a.pathFull) === JSON.stringify(drawn),
    "pathFull " + a.pathFull.join(" → "));
  const gs2 = freshGame();
  gs2.sides.P.coins = 500;
  // Barn head, but the first step off is a SIDE tile (9,2): illegal —
  // the barn head drops and the route re-bases at the doors.
  spawnAnimal(gs2, "P", "chicken", true, undefined, { path: [key(9, 3), key(9, 2), key(8, 2)] });
  const a2 = gs2.sides.P.animals[0]!;
  check("barn-head route stepping off through a side is re-based at a door",
    isBarnFrontTile("P", a2.r, a2.c) && isSubsequence([key(9, 2), key(8, 2)], a2.pathFull),
    "spawned " + key(a2.r, a2.c) + " · pathFull " + a2.pathFull.join(" → "));
}

/* ---------- §4 world presets are placed, not launched — untouched ---------- */
{
  Math.random = mulberry32(53);
  let bad = "";
  let placed = 0;
  for (const w of Object.values(WORLDS_BY_ID)) {
    if (!w.enemyAnimals.length) continue;
    const gs: GameState = freshGame(w.oppLoadout);
    applyWorld(gs, w.id);
    for (const g of resolveWorldGrants(mapForWorld(w.id), w).enemyAnimals) {
      placed++;
      const a = gs.sides.E.animals.find((x) => x.species === g.species && x.r === g.r && x.c === g.c);
      if (!a) bad = w.id + ": preset " + g.species + " not at " + key(g.r, g.c);
    }
  }
  check("world presets: granted animals match resolved starting positions",
    bad === "" && placed > 0,
    bad || placed + " preset animals across the worlds, positions match the preview (near their barn)");
}

/* ---------- §5 full games: every exit crosses a front door ---------- */
{
  const forbidden: Record<SideId, Set<string>> = { P: forbiddenFirstTiles("P"), E: forbiddenFirstTiles("E") };
  let animalsSeen = 0;
  let perSide: Record<SideId, number> = { P: 0, E: 0 };
  let badSpawn = "";
  let badFirstStep = "";
  let games = 0;
  for (const lo of LOADOUTS) {
    for (const seed of [3, 17, 42]) {
      Math.random = mulberry32(seed * 1000 + lo.id.length);
      const gs: GameState = freshGame(lo.id);
      games++;
      const firstSeen = new Set<string>();
      for (let t = 0; t < 1500 && !gs.gameOver; t++) {
        // The scripted player alternates launch shapes: a no-route
        // Chicken, and a Goat whose drawn route DELIBERATELY starts
        // on the side tile (8,2) — the shape the old drawing rules
        // allowed and the doors now forbid.
        if (t % 5 === 0 && gs.sides.P.animals.length === 0) {
          if ((t / 5) % 2 === 0 && gs.sides.P.coins >= ANIMALS.chicken.cost) {
            spawnAnimal(gs, "P", "chicken", true, undefined, {});
          } else if (gs.sides.P.coins >= ANIMALS.goat.cost) {
            spawnAnimal(gs, "P", "goat", true, undefined, {
              path: [key(8, 2), key(7, 2), key(6, 2), key(5, 2), key(4, 2), key(3, 2)],
            });
          }
          // A launch between ticks: its spawn tile is observable NOW.
          const fresh = gs.sides.P.animals[gs.sides.P.animals.length - 1];
          if (fresh && !isBarnFrontTile("P", fresh.r, fresh.c) && !badSpawn) {
            badSpawn = lo.id + " seed " + seed + ": scripted launch spawned at " + key(fresh.r, fresh.c);
          }
        }
        gameTick(gs);
        for (const sideId of ["P", "E"] as SideId[]) {
          for (const a of gs.sides[sideId].animals) {
            const uk = sideId + a.id;
            if (firstSeen.has(uk)) continue;
            firstSeen.add(uk);
            animalsSeen++;
            perSide[sideId]++;
            const spawnKey = a.pathFull[0];
            if (!spawnKey) continue; // a pathless record can't be judged — none should exist
            const spawnTile = parseTileKey(spawnKey);
            if (!isBarnFrontTile(sideId, spawnTile.r, spawnTile.c) && !badSpawn) {
              badSpawn = lo.id + " seed " + seed + " tick " + gs.tick + ": " + a.species +
                " (" + sideId + ") spawn tile " + spawnKey + " is not a front door" +
                (forbidden[sideId].has(spawnKey) ? " (it is a side/corner tile)" : "");
            }
            // First observed position: the spawn tile itself, or one
            // orthogonal step from it (an animal spawned mid-tick by
            // the AI may already have taken its first step).
            const d = Math.abs(a.r - spawnTile.r) + Math.abs(a.c - spawnTile.c);
            if (d > 1 && !badFirstStep) {
              badFirstStep = lo.id + " seed " + seed + " tick " + gs.tick + ": " + a.species +
                " (" + sideId + ") first seen at " + key(a.r, a.c) + ", " + d + " steps from its door " + spawnKey;
            }
          }
        }
      }
    }
  }
  check("full games: every animal's spawn tile (pathFull[0]) is a front door of its own barn",
    badSpawn === "",
    badSpawn || games + " games, " + animalsSeen + " animals (P " + perSide.P + " / E " + perSide.E + "), zero side/corner first tiles");
  check("full games: every animal is first seen on its door or one orthogonal step from it",
    badFirstStep === "",
    badFirstStep || animalsSeen + " animals tracked from their first tick");
  check("full games: the check is not vacuous — both sides launched in numbers",
    perSide.P >= 50 && perSide.E >= 50,
    "P " + perSide.P + " animals, E " + perSide.E + " animals across " + games + " games");
}

console.log(failures === 0 ? "\nALL FRONT-DOOR CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
