// FX RENDER REPLICATION — the second half of the origin-flight hunt.
//
// sim/fx-origin.ts proved the tick loop's emitted effect list is clean.
// This script replicates the FxLayer's per-frame render math from
// App.tsx (basePos glide rebase onto lastPos, slot offsets, lunges, pea
// homing via unitPos, burst placement) over a mixed garden fight, and
// tracks every drawn element's tile-space position frame by frame. Any
// element rendered at the layer-origin tile (0,0) — while nothing in
// the fight is anywhere near that corner — is the bug, caught in the
// act, with the element key and frame history to identify the path.
//
// Run: bun sim/fx-render.ts

import {
  ANIMALS, PLANTS, TICK_MS, freshGame, gameTick, key, other, parseTileKey, plantAt,
  type Animal, type AnimalId, type GameState, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

interface Glide { fromR: number; fromC: number; toR: number; toC: number; t0: number; dur: number }
interface Projectile { id: number; fromR: number; fromC: number; toR: number; toC: number; t0: number; dur: number; targetKey?: string }
interface Burst { id: number; r: number; c: number; t0: number; dur: number; kind: string }
interface Lunge { toR: number; toC: number; t0: number; dur: number }
interface AnimState { glides: Map<string, Glide>; projectiles: Projectile[]; bursts: Burst[]; lunges: Map<string, Lunge>; nextId: number }
const freshAnim = (): AnimState => ({ glides: new Map(), projectiles: [], bursts: [], lunges: new Map(), nextId: 1 });

const anim = freshAnim();
const lastPos = new Map<string, { r: number; c: number }>();
const firstSeen = new Map<string, number>();
const REDUCED_MOTION = false;

/** The tick loop's effect collection, replicated from App.tsx. */
function tickCollect(gs: GameState, before: Map<string, { r: number; c: number }>, now: number, speed: number): void {
  const tickMs = TICK_MS / speed;
  const okTile = (r: number, c: number) =>
    Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < 14 && c >= 0 && c < 8;
  for (const sideId of ["P", "E"] as SideId[]) {
    const s = gs.sides[sideId];
    for (const a of s.animals) {
      const prev = before.get("a" + sideId + a.id);
      if (prev && (prev.r !== a.r || prev.c !== a.c)) {
        anim.glides.set("a" + sideId + a.id, { fromR: prev.r, fromC: prev.c, toR: a.r, toC: a.c, t0: now, dur: tickMs * 0.92 });
      }
      if ((a.fxT ?? 0) >= 2) {
        for (const tk of a.fxTiles ?? []) {
          const t = parseTileKey(tk);
          if (!okTile(t.r, t.c)) continue;
          anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: a.species === "pig" ? 650 : 480, kind: a.species === "pig" ? "trample" : "bite" });
        }
        const firstTile = (a.fxTiles ?? [])[0];
        if (firstTile) {
          const t = parseTileKey(firstTile);
          if (okTile(t.r, t.c)) anim.lunges.set("a" + sideId + a.id, { toR: t.r, toC: t.c, t0: now, dur: 380 });
        }
      }
      if (a.flash > 0) anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: 450, kind: "hit" });
      if ((a.thornT ?? 0) >= 2) anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: 480, kind: "thorns" });
    }
    for (const f of s.farmers) {
      const prev = before.get("f" + sideId + f.id);
      if (prev && (prev.r !== f.r || prev.c !== f.c)) {
        anim.glides.set("f" + sideId + f.id, { fromR: prev.r, fromC: prev.c, toR: f.r, toC: f.c, t0: now, dur: tickMs * 0.92 });
      }
      if ((f.fxT ?? 0) >= 2) {
        for (const tk of f.fxTiles ?? []) {
          const t = parseTileKey(tk);
          if (!okTile(t.r, t.c)) continue;
          anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: 480, kind: "bite" });
        }
        const firstTile = (f.fxTiles ?? [])[0];
        if (firstTile) {
          const t = parseTileKey(firstTile);
          if (okTile(t.r, t.c)) anim.lunges.set("f" + sideId + f.id, { toR: t.r, toC: t.c, t0: now, dur: 380 });
        }
      }
    }
    for (const k of Object.keys(s.plants)) {
      const p = s.plants[k]!;
      if ((p.fxT ?? 0) >= 2) {
        for (const tk of p.fxTiles ?? []) {
          const t = parseTileKey(tk);
          if (!okTile(t.r, t.c) || !okTile(p.r, p.c)) continue;
          if (p.species === "pod") {
            const victim = gs.sides[other(sideId)].animals.find((x) => x.r === t.r && x.c === t.c);
            anim.projectiles.push({
              id: anim.nextId++, fromR: p.r, fromC: p.c, toR: t.r, toC: t.c,
              t0: now, dur: Math.min(1500, Math.max(300, 1300 / speed)),
              targetKey: victim ? "a" + other(sideId) + victim.id : undefined,
            });
          } else {
            anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: 480, kind: "bite" });
          }
        }
      }
    }
  }
}

/** One FxLayer frame, replicated from App.tsx: returns element key → tile-space position. */
function renderFrame(gs: GameState, now: number): Map<string, { r: number; c: number }> {
  const placed = new Map<string, { r: number; c: number }>();
  const seen = new Set<string>();
  const unitPos = new Map<string, { r: number; c: number }>();
  const basePos = (k: string, r0: number, c0: number): { r: number; c: number } => {
    let r = r0;
    let c = c0;
    const gl = anim.glides.get(k);
    const last = lastPos.get(k);
    if (gl) {
      const endsHere =
        Number.isFinite(gl.toR) && Number.isFinite(gl.toC) &&
        Math.abs(gl.toR - r0) < 0.01 && Math.abs(gl.toC - c0) < 0.01;
      if (last && endsHere && !REDUCED_MOTION && gl.dur > 0) {
        const t = Math.min(1, Math.max(0, (now - gl.t0) / gl.dur));
        r = last.r + (gl.toR - last.r) * t;
        c = last.c + (gl.toC - last.c) * t;
        if (t >= 1) anim.glides.delete(k);
      } else {
        anim.glides.delete(k);
      }
    }
    return { r, c };
  };
  interface UnitDraw { k: string; r: number; c: number; engaged: boolean }
  const draws: UnitDraw[] = [];
  for (const sideId of ["P", "E"] as SideId[]) {
    const s = gs.sides[sideId];
    for (const a of s.animals) {
      const k = "a" + sideId + a.id;
      const pos = basePos(k, a.r, a.c);
      if (!Number.isFinite(pos.r) || !Number.isFinite(pos.c)) continue;
      draws.push({ k, r: pos.r, c: pos.c, engaged: (a.fxT ?? 0) > 0 || !!plantAt(gs, a.r, a.c) });
    }
    for (const f of s.farmers) {
      const k = "f" + sideId + f.id;
      const pos = basePos(k, f.r, f.c);
      if (!Number.isFinite(pos.r) || !Number.isFinite(pos.c)) continue;
      draws.push({ k, r: pos.r, c: pos.c, engaged: f.state === "repair" || !!plantAt(gs, f.r, f.c) });
    }
  }
  const SLOTS: [number, number][] = [[0.26, -0.26], [-0.26, 0.26], [-0.26, -0.26], [0.26, 0.26], [0, 0]];
  const groups = new Map<string, UnitDraw[]>();
  for (const d of draws) {
    const gk = Math.round(d.r) + "," + Math.round(d.c);
    const arr = groups.get(gk);
    if (arr) arr.push(d);
    else groups.set(gk, [d]);
  }
  for (const group of groups.values()) {
    group.sort((x, y) => Number(y.engaged) - Number(x.engaged));
    group.forEach((d, i) => {
      const [oc, orr] = group.length === 1 && !d.engaged ? [0, 0] : SLOTS[Math.min(i, SLOTS.length - 1)]!;
      const fr = d.r + orr;
      const fc = d.c + oc;
      let lr = fr;
      let lc = fc;
      const lg = anim.lunges.get(d.k);
      if (lg) {
        if (REDUCED_MOTION || now - lg.t0 >= lg.dur) {
          anim.lunges.delete(d.k);
        } else {
          const t = Math.max(0, (now - lg.t0) / lg.dur);
          const s = Math.sin(Math.PI * t) * 0.34;
          const dr = lg.toR - d.r;
          const dc = lg.toC - d.c;
          const m = Math.max(Math.abs(dr), Math.abs(dc));
          if (m > 0.01) {
            lr = fr + (dr / m) * s;
            lc = fc + (dc / m) * s;
          }
        }
      }
      unitPos.set(d.k, { r: lr, c: lc });
      seen.add(d.k);
      lastPos.set(d.k, { r: d.r, c: d.c });
      if (!firstSeen.has(d.k)) firstSeen.set(d.k, now);
      placed.set(d.k, { r: lr, c: lc });
    });
  }
  for (const k of [...lastPos.keys()]) {
    if (!unitPos.has(k)) {
      lastPos.delete(k);
      firstSeen.delete(k);
    }
  }
  anim.projectiles = anim.projectiles.filter((p) => now - p.t0 < p.dur);
  for (const p of anim.projectiles) {
    const k = "p" + p.id;
    seen.add(k);
    const t = Math.min(1, (now - p.t0) / p.dur);
    const tgt = p.targetKey ? unitPos.get(p.targetKey) : undefined;
    const endR = tgt ? tgt.r : p.toR;
    const endC = tgt ? tgt.c : p.toC;
    placed.set(k, { r: p.fromR + (endR - p.fromR) * t, c: p.fromC + (endC - p.fromC) * t });
  }
  anim.bursts = anim.bursts.filter((b) => now - b.t0 < b.dur);
  for (const b of anim.bursts) {
    const k = "b" + b.id;
    seen.add(k);
    placed.set(k, { r: b.r, c: b.c });
  }
  void seen;
  return placed;
}

/* ---------- scenario: a busy mid-board garden fight ---------- */
function addPlant(gs: GameState, species: PlantId, r: number, c: number): void {
  const def = PLANTS[species];
  gs.sides.P.plants[key(r, c)] = {
    side: "P", species, r, c,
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

const gs = freshGame();
gs.sides.E.farmers = [];
gs.sides.P.seedQueue = [];
gs.sides.E.seedQueue = [];
addPlant(gs, "bramble", 7, 3);
addPlant(gs, "snapper", 6, 4);
addPlant(gs, "pod", 7, 5);
addPlant(gs, "pod", 9, 2);
const chicken = addAnimal(gs, "chicken", 7, 2);
const pig = addAnimal(gs, "pig", 9, 4);
const mine: Animal[] = [chicken, pig];

const SPEED = 1;
const FRAME_MS = 40;
let now = 0;
let nextTick = 0;
const badFrames: string[] = [];
let frames = 0;
let elementsSeen = new Set<string>();
for (let step = 0; step < 400 * (TICK_MS / FRAME_MS); step++) {
  now = step * FRAME_MS;
  if (now >= nextTick) {
    nextTick = now + TICK_MS / SPEED;
    const before = new Map<string, { r: number; c: number }>();
    for (const sideId of ["P", "E"] as SideId[]) {
      for (const a of gs.sides[sideId].animals) before.set("a" + sideId + a.id, { r: a.r, c: a.c });
      for (const f of gs.sides[sideId].farmers) before.set("f" + sideId + f.id, { r: f.r, c: f.c });
    }
    gameTick(gs);
    gs.sides.E.plants = {};
    gs.sides.E.animals = gs.sides.E.animals.filter((x) => mine.includes(x));
    tickCollect(gs, before, now, SPEED);
  }
  const placed = renderFrame(gs, now);
  frames++;
  for (const [k, pos] of placed) {
    elementsSeen.add(k);
    if (pos.r < 0.6 && pos.c < 0.6) {
      badFrames.push("t=" + now + "ms tick " + gs.tick + ": element " + k + " rendered at (" + pos.r.toFixed(2) + "," + pos.c.toFixed(2) + ")");
    }
  }
}

console.log("frames rendered: " + frames + ", distinct elements: " + elementsSeen.size);
if (badFrames.length === 0) {
  console.log("PASS  no element ever rendered at the origin tile");
} else {
  console.log("FAIL  " + badFrames.length + " origin render(s):");
  for (const b of badFrames.slice(0, 10)) console.log("  " + b);
  process.exit(1);
}
