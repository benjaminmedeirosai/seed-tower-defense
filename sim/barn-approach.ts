import assert from "node:assert/strict";
import { ANIMAL_IDS, barnTiles, freshGame, gameTick, key, other, spawnAnimal } from "../client/src/game";

const originalRandom = Math.random;
let cases = 0;
try {
  for (const side of ["P", "E"] as const) for (const species of ANIMAL_IDS) {
    for (const roll of [0, 0.35, 0.65, 0.999]) {
      Math.random = () => roll;
      const g = freshGame(); g.tutorial = true; g.versus = true;
      g.sides.P.farmers = []; g.sides.E.farmers = [];
      g.sides[side].coins = 100;
      assert(spawnAnimal(g, side, species, true));
      const a = g.sides[side].animals[0]!;
      a.r = side === "P" ? 4 : 6; a.c = 0;
      // An exhausted route with a stale final arrow pointing away from
      // the barn must still home directly, including in legacy saves.
      a.path = [key(a.r, a.c)]; a.looseDir = { dr: 0, dc: -1 }; a.moveCd = 0;
      const distance = () => Math.min(...barnTiles(other(side)).map(t => Math.abs(t.r - a.r) + Math.abs(t.c - a.c)));
      const start = distance(); let moves = 0;
      for (let tick = 0; tick < 100 && g.sides[other(side)].barnHP === 200; tick++) {
        const before = { r: a.r, c: a.c, d: distance() };
        gameTick(g);
        const step = Math.abs(a.r - before.r) + Math.abs(a.c - before.c);
        assert(step <= 1, "every move remains orthogonal");
        if (step) { moves++; assert.equal(distance(), before.d - 1, "every move approaches the barn"); }
        if (tick === 0) {
          assert.equal(a.c, 0, "fixed row-first tie-break ignores ambient randomness");
          if (roll === 0.999) assert.equal(a.c, 0, "row-first variation");
        }
      }
      assert(g.sides[other(side)].barnHP < 200, "reaches and attacks the barn");
      assert.equal(moves, start - 1, "takes a shortest path into bite range");
      cases++;
    }
  }
} finally { Math.random = originalRandom; }
console.log(`${cases} barn approaches passed: all animals, both sides, deterministic shortest orthogonal paths.`);
