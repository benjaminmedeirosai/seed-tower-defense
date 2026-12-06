// FX ORIGIN GUARD — headless reproduction for the recurring "attack
// animation flies in from the top-left corner" bug.
//
// The client's tick loop turns the engine's per-tick fx state (fxTiles /
// fxT / flash / thornT) into the AnimState effect list (bursts,
// projectiles, glides, lunges) that the FxLayer draws. This script
// replicates that collector EXACTLY (same code as App.tsx) over forced
// melee fights placed AWAY from the corner — chicken vs bramble first
// (the reported case), then pig trample + thorns, pod peas into a thorn
// fight, snapper bites, and farmer pitchfork defense — and asserts that
// no emitted effect carries the layer-origin tile (0,0): no burst lands
// there, no pea starts or ends there, no glide or lunge touches it.
// Combat in these setups never involves tile (0,0), so any effect
// resolving there is a resolution failure, not a real position.
//
// Run: bun sim/fx-origin.ts

import {
  ANIMALS, COLS, PLANTS, ROWS, freshGame, gameTick, key, other, parseTileKeyStrict,
  type Animal, type AnimalId, type GameState, type PlantId, type SideId,
} from "../client/src/game";

// Deterministic AI (same convention as sim/balance.ts); AI additions are
// pruned after every tick regardless — the test owns the board.
Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS  " : "FAIL  ") + name + " — " + detail);
  if (!ok) failures++;
}

/* ---------- the collector, replicated from App.tsx's tick loop ---------- */
interface Fx {
  kind: "burst" | "pea" | "glide" | "lunge";
  label: string;
  r: number; c: number;         // burst tile / pea start / glide from / lunge source (unit pos)
  r2?: number; c2?: number;     // pea end / glide to / lunge target
}
function collectEffects(gs: GameState, before: Map<string, { r: number; c: number }>): Fx[] {
  const out: Fx[] = [];
  const okTile = (r: number, c: number) =>
    Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < ROWS && c >= 0 && c < COLS;
  // THE HARDENED GUARD (mirrors App.tsx): strict key parsing — a
  // malformed key resolves to NOTHING, never to a default tile — and
  // the origin rule: (0,0) is a legal effect position ONLY when combat
  // genuinely involves that tile in the post-tick state (a plant
  // stands there, or a unit stands there).
  const parseKey = parseTileKeyStrict;
  const originLive =
    !!gs.sides.P.plants["0,0"] || !!gs.sides.E.plants["0,0"] ||
    gs.sides.P.animals.some((a) => a.r === 0 && a.c === 0) ||
    gs.sides.E.animals.some((a) => a.r === 0 && a.c === 0) ||
    gs.sides.P.farmers.some((f) => f.r === 0 && f.c === 0) ||
    gs.sides.E.farmers.some((f) => f.r === 0 && f.c === 0);
  const okFx = (r: number, c: number) => okTile(r, c) && ((r !== 0 || c !== 0) || originLive);
  for (const sideId of ["P", "E"] as SideId[]) {
    const s = gs.sides[sideId];
    for (const a of s.animals) {
      const prev = before.get("a" + sideId + a.id);
      if (prev && (prev.r !== a.r || prev.c !== a.c)) {
        out.push({ kind: "glide", label: a.species + " glide", r: prev.r, c: prev.c, r2: a.r, c2: a.c });
      }
      if ((a.fxT ?? 0) >= 2) {
        for (const tk of a.fxTiles ?? []) {
          const t = parseKey(tk);
          if (!t || !okFx(t.r, t.c)) continue;
          out.push({ kind: "burst", label: a.species + " bite burst", r: t.r, c: t.c });
        }
        const firstTile = (a.fxTiles ?? [])[0];
        if (firstTile) {
          const t = parseKey(firstTile);
          if (t && okFx(t.r, t.c)) out.push({ kind: "lunge", label: a.species + " lunge", r: a.r, c: a.c, r2: t.r, c2: t.c });
        }
      }
      if (a.flash > 0 && okFx(a.r, a.c)) out.push({ kind: "burst", label: a.species + " hit burst", r: a.r, c: a.c });
      if ((a.thornT ?? 0) >= 2 && okFx(a.r, a.c)) out.push({ kind: "burst", label: a.species + " thorn burst", r: a.r, c: a.c });
    }
    for (const f of s.farmers) {
      const prev = before.get("f" + sideId + f.id);
      if (prev && (prev.r !== f.r || prev.c !== f.c)) {
        out.push({ kind: "glide", label: "farmer glide", r: prev.r, c: prev.c, r2: f.r, c2: f.c });
      }
      if ((f.fxT ?? 0) >= 2) {
        for (const tk of f.fxTiles ?? []) {
          const t = parseKey(tk);
          if (!t || !okFx(t.r, t.c)) continue;
          out.push({ kind: "burst", label: "farmer pitchfork burst", r: t.r, c: t.c });
        }
        const firstTile = (f.fxTiles ?? [])[0];
        if (firstTile) {
          const t = parseKey(firstTile);
          if (t && okFx(t.r, t.c)) out.push({ kind: "lunge", label: "farmer lunge", r: f.r, c: f.c, r2: t.r, c2: t.c });
        }
      }
    }
    for (const k of Object.keys(s.plants)) {
      const p = s.plants[k]!;
      if ((p.fxT ?? 0) >= 2) {
        for (const tk of p.fxTiles ?? []) {
          const t = parseKey(tk);
          if (!t || !okFx(t.r, t.c) || !okFx(p.r, p.c)) continue;
          if (p.species === "pod") {
            const victim = gs.sides[other(sideId)].animals.find((x) => x.r === t.r && x.c === t.c);
            out.push({
              kind: "pea", label: "pod pea" + (victim ? " (homing " + victim.species + ")" : " (tile fallback)"),
              r: p.r, c: p.c, r2: victim ? victim.r : t.r, c2: victim ? victim.c : t.c,
            });
          } else {
            out.push({ kind: "burst", label: p.species + " bite burst", r: t.r, c: t.c });
          }
        }
      }
    }
  }
  return out;
}

function snapshot(gs: GameState): Map<string, { r: number; c: number }> {
  const before = new Map<string, { r: number; c: number }>();
  for (const sideId of ["P", "E"] as SideId[]) {
    for (const a of gs.sides[sideId].animals) before.set("a" + sideId + a.id, { r: a.r, c: a.c });
    for (const f of gs.sides[sideId].farmers) before.set("f" + sideId + f.id, { r: f.r, c: f.c });
  }
  return before;
}

/* ---------- scenario plumbing (mirrors sim/balance.ts helpers) ---------- */
function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number): void {
  const def = PLANTS[species];
  gs.sides[side].plants[key(r, c)] = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
}
function addAnimal(gs: GameState, species: AnimalId, r: number, c: number): Animal {
  const def = ANIMALS[species];
  const a: Animal = {
    id: gs.uid++, side: "E", species,
    hp: def.hp, maxHp: def.hp,
    r, c, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
    path: [], pathFull: [], attackMode: "enroute", barnTold: false,
  };
  gs.sides.E.animals.push(a);
  return a;
}

function runFight(name: string, keepFarmer: boolean, setup: (gs: GameState) => Animal[], ticks: number): void {
  const gs = freshGame();
  if (!keepFarmer) gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  const mine = setup(gs);
  const bad: string[] = [];
  let total = 0;
  for (let t = 0; t < ticks; t++) {
    const before = snapshot(gs);
    gameTick(gs);
    // Prune anything the AI added — the test owns the board.
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => mine.includes(x));
    const fx = collectEffects(gs, before);
    total += fx.length;
    for (const e of fx) {
      const atOrigin = (e.r === 0 && e.c === 0) || (e.r2 === 0 && e.c2 === 0);
      if (atOrigin) {
        bad.push("tick " + gs.tick + ": " + e.label + " (" + e.kind + ") at (" + e.r + "," + e.c + ")→(" + (e.r2 ?? "-") + "," + (e.c2 ?? "-") + ")");
      }
    }
  }
  check(name, bad.length === 0 && total > 0,
    total + " effects emitted, " + bad.length + " at origin" + (bad.length ? " — " + bad.slice(0, 4).join(" · ") : ""));
}

/* ---------- 1. THE reported case: chicken vs bramble, mid-board ---------- */
runFight("chicken vs bramble (7,3): no effect at origin", false, (gs) => {
  addPlant(gs, "P", "bramble", 7, 3);
  return [addAnimal(gs, "chicken", 7, 2)];
}, 200);

/* ---------- 2. pig trample + thorns in a bramble cluster ---------- */
runFight("pig vs bramble cluster (8,3): no effect at origin", false, (gs) => {
  addPlant(gs, "P", "bramble", 8, 3);
  addPlant(gs, "P", "bramble", 8, 4);
  addPlant(gs, "P", "bramble", 7, 3);
  return [addAnimal(gs, "pig", 8, 2)];
}, 300);

/* ---------- 3. pod peas into a chicken fighting a bramble ---------- */
runFight("pod + chicken vs bramble (7,5)/(7,3): no effect at origin", false, (gs) => {
  addPlant(gs, "P", "bramble", 7, 3);
  addPlant(gs, "P", "pod", 7, 5);
  return [addAnimal(gs, "chicken", 7, 2)];
}, 200);

/* ---------- 4. snapper bites a chicken ---------- */
runFight("snapper vs chicken (6,4): no effect at origin", false, (gs) => {
  addPlant(gs, "P", "snapper", 6, 4);
  return [addAnimal(gs, "chicken", 6, 3)];
}, 200);

/* ---------- 5. farmer pitchfork defense at the player barn ---------- */
runFight("farmer defense vs chicken at the barn: no effect at origin", true, (gs) => {
  return [addAnimal(gs, "chicken", 11, 3)];
}, 200);

/* ---------- 6. corrupted fx state: the guard drops it all ----------
   Hand-corrupt a live state the way the bug report implies: a chicken
   mid-board whose fxTiles hold garbage ("", "7") and a stale "0,0",
   plus a Pod whose only fx tile is "0,0" — with NOTHING at (0,0).
   The old lenient parser defaulted bad keys to (0,0), which passed
   the bounds check (the corner is a legal tile) and drew at origin.
   The hardened collector must emit the chicken's legitimate hit and
   thorn bursts at its real tile and NOTHING at the origin. */
{
  const gs = freshGame();
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  const chick = addAnimal(gs, "chicken", 7, 2);
  chick.fxT = 2;
  chick.fxTiles = ["", "7", "0,0"];
  chick.thornT = 2;
  chick.flash = 1;
  addPlant(gs, "P", "pod", 7, 5);
  const pod = gs.sides.P.plants[key(7, 5)]!;
  pod.fxT = 2;
  pod.fxTiles = ["0,0"];
  const fx = collectEffects(gs, snapshot(gs));
  const atOrigin = fx.filter((e) => (e.r === 0 && e.c === 0) || (e.r2 === 0 && e.c2 === 0));
  const legit = fx.filter((e) => e.r === 7 && e.c === 2);
  check("corrupted fxTiles (\"\", \"7\", stale \"0,0\"): every origin effect dropped, real ones kept",
    atOrigin.length === 0 && legit.length === 2 && fx.length === 2,
    fx.length + " effects emitted (" + fx.map((e) => e.label + "@" + e.r + "," + e.c).join(" · ") + "), " +
      atOrigin.length + " at origin");
}

/* ---------- 7. control: GENUINE corner combat still renders ----------
   A bramble planted AT (0,0), bitten by a chicken at (0,1): combat
   really does involve the corner tile, so origin effects MUST be
   emitted — the guard may not over-block the one legal case. */
{
  const gs = freshGame();
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  addPlant(gs, "P", "bramble", 0, 0);
  const chick = addAnimal(gs, "chicken", 0, 1);
  let originFx = 0;
  for (let t = 0; t < 80; t++) {
    const before = snapshot(gs);
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => x === chick);
    for (const e of collectEffects(gs, before)) {
      if ((e.r === 0 && e.c === 0) || (e.r2 === 0 && e.c2 === 0)) originFx++;
    }
  }
  check("genuine (0,0) combat (bramble in the corner): origin effects ARE emitted",
    originFx > 0,
    originFx + " origin effects over the fight");
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
