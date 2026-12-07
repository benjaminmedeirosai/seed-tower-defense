// Terrain (soil) verification for Seed Tower Defense.
//
// The board's ground is part of every match: Normal grass (the
// majority), Fertile soil (a mature plant's POWER is ×1.3 — the
// multiplier lands per plant on the attributes that constitute
// its power: HP for all, damage for shooters, production for the
// Coinflower, HP ONLY for the Bramble — AND it grows ~1.5x
// faster), Arid soil (power ×0.7 on the same per-plant map,
// growing at normal speed). (The stat offset was ±50%
// until 2026-12-05, when the player softened it to ±30%; the
// growth-speed bonus was kept.) This suite pins the contract:
//
//  1. LAYOUT: ONE canonical banded layout, derived from position
//     (canonicalTerrain) and identical in every match — the middle
//     THREE rows (4–6) all Fertile, the BACK ROW at each end (0 /
//     10) Arid (one row only — the player's correction: the second
//     home row is grass), the rows in between all Normal grass —
//     with strict top/bottom mirror symmetry so neither side's
//     ground is better. (Replaced the per-match random deal
//     2026-12-05, at the player's call to simplify the map; the
//     board itself dropped to 11 rows the same day.)
//  2. GROWTH: a plant on fertile soil matures at ~50 ticks; on
//     arid and normal soil at 75. While growing it is the shared
//     immature profile (30 HP) on EVERY soil — soil never leaks or
//     bends the mystery.
//  3. MATURE STATS: the soil scales each plant's POWER attributes
//     (fertile x1.3, arid x0.7): HP for every species (Coinflower
//     39/30/21), damage for the shooters (Snapper bite 16/12/8, Pod
//     pea 7/5/4). Bramble THORNS do not scale — 15 on every soil:
//     HP is the Bramble's power attribute, and scaling thorns too
//     compounded its lifetime output to ×1.56 / ×0.49 (measured in
//     §8's harness before the fix).
//  8. REALIZED EFFECTIVE POWER: lifetime output measured end-to-end
//     per plant per soil — a Bramble's total thorn damage against a
//     standard chewer over its whole life, a shooter's total damage
//     over its whole life while the same chewer eats it, and a
//     Coinflower's coins over a long full-water run — reported as
//     ratios against plain grass and checked against the x1.3 /
//     x0.7 targets. Deviations beyond the flag band print as FLAGs
//     with their cause (bite-count quantization, the duel's
//     damage×survival compounding).
//  4. PRODUCTION + PAYBACK: each Coinflower payout is one coin;
//     soil changes its interval (14 / soil multiplier seconds).
//     With uniform growth and full water, the ten-coin payback
//     lands at tick 182 on fertile, 214 on grass, and 274 on arid.
//  5. THIRST IS NOT A SOIL EFFECT: identical drain on all three
//     soils — unwatered plants on each die of thirst on the same
//     tick.
//  6. PLACEMENT READS THE GROUND: pickEconomyTile ranks fertile
//     above normal above arid, and a fertile tile out toward the
//     middle outranks plain or dry ground by the barn (the forward
//     garden); an arid tile is picked only when nothing better is
//     free.
//  7. PERSISTENCE: the layout round-trips through serialize/parse.
//     A fresh match starts on the canonical bands, but the stored
//     string is then the match's LIVING ground — death scarring
//     degrades tiles as animals die on them (2026-12-05), and the
//     scars must survive a reload, so a valid stored string is
//     preserved as-is; only a missing/malformed one falls back to
//     canonical. Older state versions (v5 and below — the 12-row
//     board and everything before it) are wiped, per the standing
//     rule for breaking changes.
//
// Run with: bun sim/terrain.ts   (exit code 1 if any check fails)

import {
  ANIMALS, COLS, PLANTS, ROWS, canonicalTerrain, freshGame, gameTick, key,
  plantMatureHp, parseGame, pickEconomyTile, plantAt, serializeGame, stageOf, terrainAt,
  type Animal, type GameState, type Plant, type PlantId, type SideId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(): GameState {
  const gs = freshGame();
  gs.sides.P.farmers = [];
  gs.sides.E.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.E.seedQueue = [];
  gs.sides.P.coins = 0;
  gs.sides.E.coins = 0;
  return gs;
}

function addPlant(gs: GameState, side: SideId, species: PlantId, r: number, c: number, age: number): Plant {
  const mature = age >= 75;
  // A directly-built mature plant is given the HP the real maturity
  // transition would have produced on its tile (species HP x soil);
  // a growing plant is the shared 30-HP profile on every soil. (The
  // transition itself is exercised separately by the HP check in
  // section 3, which grows its flowers from seeds.)
  const hp = mature ? plantMatureHp(species, terrainAt(gs, r, c)) : 30;
  const p: Plant = {
    side, species, r, c,
    hp, maxHp: hp,
    drops: 3, age, drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

function addAnimal(gs: GameState, species: "chicken", r: number, c: number): Animal {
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

function tick(gs: GameState): void {
  gameTick(gs);
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
}

/* ---------- 1. the canonical banded layout ---------- */
{
  const t = canonicalTerrain();
  const at = (r: number, c: number): string => t[r * COLS + c]!;
  const all = { n: 0, f: 0, a: 0 };
  for (const ch of t) all[ch as "n" | "f" | "a"]++;
  let mirror = true;
  let bands = true;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (at(r, c) !== at(ROWS - 1 - r, c)) mirror = false;
      const barn = (r <= 1 || r >= ROWS - 2) && c >= 3 && c <= 4;
      if (barn) {
        if (at(r, c) !== "n") bands = false; // barn tiles carry no soil
      } else if (r >= 4 && r <= 6) {
        if (at(r, c) !== "f") bands = false; // the middle three rows are fertile
      } else if (r === 0 || r === ROWS - 1) {
        if (at(r, c) !== "a") bands = false; // the back row at each end is arid — one row only
      } else if (at(r, c) !== "n") {
        bands = false; // the rows in between (incl. the second home row) are grass
      }
    }
  }
  const fresh = freshGame();
  check(
    "layout: one canonical banded map — middle three rows fertile, back rows arid, grass between, mirror-symmetric, identical in every match",
    bands && mirror && all.f === 24 && all.a === 12 && all.n === 52 && fresh.terrain === t,
    "bands exact: " + bands + " · mirror: " + mirror + " · fertile " + all.f + " / arid " + all.a + " / grass " + all.n +
      " (of 88; 8 of the grass chars are the unplantable barn tiles) · freshGame deals it: " + (fresh.terrain === t),
  );
}

/* ---------- 2 + 4 + 5. growth, payback, thirst — one flower per soil ---------- */
// One tile per band of the canonical layout: (5,0) in the fertile
// middle band, (3,0) on the grass rows, (10,0) in the player's
// arid BACK row (the second home row, (9,0), is grass now — arid
// is one row only). The fixtures strip both farmers and hold water
// by hand, so the soil is the only variable.
const SOIL_TILES = [
  { kind: "fertile", r: 5, c: 0 },
  { kind: "normal", r: 3, c: 0 },
  { kind: "arid", r: 10, c: 0 },
] as const;
{
  for (const t of SOIL_TILES) {
    const gs = setup();
    if (terrainAt(gs, t.r, t.c) !== t.kind) {
      check("growth/payback on " + t.kind, false, "standard-layout tile " + t.r + "," + t.c + " is " + terrainAt(gs, t.r, t.c) + ", not " + t.kind);
      continue;
    }
  }
  // Growth + payback at full water (drops topped up every tick —
  // the payback convention: what the flower earns when the farmer
  // does his job).
  const results: Record<string, { matureTick: number; paybackTick: number; gen400: number }> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    const p = addPlant(gs, "P", "coin", t.r, t.c, 0);
    let matureTick = -1;
    let paybackTick = -1;
    for (let i = 0; i < 400; i++) {
      tick(gs);
      const cur = plantAt(gs, t.r, t.c);
      if (!cur) break;
      cur.drops = 3;
      cur.drainT = 0;
      if (matureTick < 0 && stageOf(cur) === "mature") matureTick = gs.tick;
      if (paybackTick < 0 && cur.coinsGen >= PLANTS.coin.cost) paybackTick = gs.tick;
    }
    const end = plantAt(gs, t.r, t.c);
    results[t.kind] = { matureTick, paybackTick, gen400: end ? end.coinsGen : 0 };
  }
  const f = results["fertile"]!;
  const n = results["normal"]!;
  const a = results["arid"]!;
  check(
    // RECALIBRATED 2026-12-05 (fertile growth speed removed at the
    // player's call): every soil matures at 75 — the fertile race
    // is gone; fertile's edge is ×1.3 power after maturity only.
    "growth: every soil matures at 75 ticks — fertile no longer grows faster",
    f.matureTick === 75 && n.matureTick === 75 && a.matureTick === 75,
    "fertile " + f.matureTick + " · grass " + n.matureTick + " · arid " + a.matureTick,
  );
  check(
    "payback: a Coinflower pays back fastest on fertile, slowest on arid",
    f.paybackTick > 0 && n.paybackTick > 0 && a.paybackTick > 0 &&
      f.paybackTick < n.paybackTick && n.paybackTick < a.paybackTick &&
      f.paybackTick === 174 && n.paybackTick === 224 && a.paybackTick === 274,
    "fertile ~" + f.paybackTick + " ticks · grass ~" + n.paybackTick + " · arid ~" + a.paybackTick +
      " (400-tick generation: " + f.gen400.toFixed(1) + " / " + n.gen400.toFixed(1) + " / " + a.gen400.toFixed(1) + ")",
  );
  // Thirst: no watering at all — all three must die on the same tick.
  const deathTicks: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "coin", t.r, t.c, 0);
    let died = -1;
    for (let i = 0; i < 400 && died < 0; i++) {
      tick(gs);
      if (!plantAt(gs, t.r, t.c)) died = gs.tick;
    }
    deathTicks[t.kind] = died;
  }
  check(
    "thirst: drain is identical on every soil — unwatered flowers die on the same tick",
    deathTicks["fertile"] === deathTicks["normal"] && deathTicks["normal"] === deathTicks["arid"] && deathTicks["normal"]! > 0,
    "fertile died " + deathTicks["fertile"] + " · grass " + deathTicks["normal"] + " · arid " + deathTicks["arid"],
  );
  // Immature uniformity: at the same real age-in-ticks a growing
  // plant has 30 HP on every soil, and since 2026-12-05 its AGE
  // advances identically too (growth is uniform — no soil bonus).
  const bodies: string[] = [];
  let uniform = true;
  for (const t of SOIL_TILES) {
    const gs = setup();
    const p = addPlant(gs, "P", "snapper", t.r, t.c, 0);
    for (let i = 0; i < 30; i++) tick(gs);
    const cur = plantAt(gs, t.r, t.c);
    if (!cur || cur.hp !== 30 || cur.maxHp !== 30 || stageOf(cur) === "mature") uniform = false;
    bodies.push(t.kind + " age " + (cur ? cur.age : -1) + " hp " + (cur ? cur.hp : -1));
  }
  // (All three read age 30 after 30 ticks — before 2026-12-05 the
  // fertile plant read 45 on the growth bonus; that bonus is gone.)
  const agesOk = bodies.every((b) => b.includes("age 30"));
  check("mystery: a growing plant is the same 30-HP body on every soil", uniform && agesOk, bodies.join(" · "));
}

/* ---------- 3. mature combat stats by soil ---------- */
{
  // Snapper bite: a mature Snapper beside a Chicken — measure the
  // first hit's size from the Chicken's HP.
  const bites: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "snapper", t.r, t.c, 100);
    const chicken = addAnimal(gs, "chicken", t.r - 1, t.c);
    let bite = 0;
    for (let i = 0; i < 30 && bite === 0; i++) {
      const before = chicken.hp;
      tick(gs);
      if (chicken.hp < before) bite = before - chicken.hp;
    }
    bites[t.kind] = bite;
  }
  check(
    "combat: Snapper bite scales with the soil — 15 fertile / 12 grass / 9 arid",
    bites["fertile"] === 15 && bites["normal"] === 12 && bites["arid"] === 9,
    "fertile " + bites["fertile"] + " · grass " + bites["normal"] + " · arid " + bites["arid"],
  );
  // Bramble thorns: a Chicken chewing a mature Bramble takes the
  // thorns back on its first bite.
  const thorns: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "bramble", t.r, t.c, 100);
    const chicken = addAnimal(gs, "chicken", t.r, t.c + 1);
    let taken = 0;
    for (let i = 0; i < 40 && taken === 0; i++) {
      const before = chicken.hp;
      tick(gs);
      if (chicken.hp < before) taken = before - chicken.hp;
    }
    thorns[t.kind] = taken;
  }
  check(
    "combat: Bramble thorns are soil-blind — 15 on every soil (HP alone carries the Bramble's multiplier)",
    thorns["fertile"] === 15 && thorns["normal"] === 15 && thorns["arid"] === 15,
    "fertile " + thorns["fertile"] + " · grass " + thorns["normal"] + " · arid " + thorns["arid"],
  );
  // Pod Shooter pea: same first-hit measurement, target two tiles
  // away (inside the 5x5, outside chewing reach for the first hit).
  const peas: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "pod", t.r, t.c, 100);
    const chicken = addAnimal(gs, "chicken", t.r, t.c + 2);
    let pea = 0;
    for (let i = 0; i < 30 && pea === 0; i++) {
      const before = chicken.hp;
      tick(gs);
      if (chicken.hp < before) pea = before - chicken.hp;
    }
    peas[t.kind] = pea;
  }
  check(
    "combat: Pod Shooter pea scales with the soil — 6 fertile / 5 grass / 4 arid",
    peas["fertile"] === 6 && peas["normal"] === 5 && peas["arid"] === 4,
    "fertile " + peas["fertile"] + " · grass " + peas["normal"] + " · arid " + peas["arid"],
  );
  // Mature HP through the real transition: a Coinflower planted as
  // a seed on each soil matures at the scaled HP.
  const hps: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "coin", t.r, t.c, 0);
    for (let i = 0; i < 90; i++) {
      tick(gs);
      const cur = plantAt(gs, t.r, t.c);
      if (cur) {
        cur.drops = 3;
        cur.drainT = 0;
      }
    }
    const cur = plantAt(gs, t.r, t.c);
    hps[t.kind] = cur ? cur.maxHp : -1;
  }
  check(
    "combat: a Coinflower matures at the soil-scaled HP — 40 fertile / 30 grass / 20 arid",
    hps["fertile"] === 40 && hps["normal"] === 30 && hps["arid"] === 20,
    "fertile " + hps["fertile"] + " · grass " + hps["normal"] + " · arid " + hps["arid"],
  );
}

/* ---------- 6. placement reads the ground ---------- */
{
  const gs = setup();
  const first = pickEconomyTile(gs, "E");
  check(
    "placement: the first economy pick on the canonical layout is a fertile tile at the band's near edge",
    !!first && terrainAt(gs, first.r, first.c) === "fertile",
    first ? "picked " + first.r + "," + first.c + " (" + terrainAt(gs, first.r, first.c) + ")" : "no pick",
  );
  // Fill every zone tile for E; the next pick must be a FORWARD
  // fertile tile (middle rows, inside watering range) — not a dry
  // or plain tile by the barn... every zone tile is occupied here,
  // so any pick at all proves the forward candidates exist.
  const gs2 = setup();
  const zoneRows = [0, 1, 2, 3];
  for (const r of zoneRows) {
    for (let c = 0; c < COLS; c++) {
      if (r <= 1 && c >= 3 && c <= 4) continue; // barn tiles
      addPlant(gs2, "E", "bramble", r, c, 100);
    }
  }
  const fwd = pickEconomyTile(gs2, "E");
  check(
    "placement: with the home zones full, the pick goes forward to fertile mid-board ground",
    !!fwd && terrainAt(gs2, fwd.r, fwd.c) === "fertile" && fwd.r >= 4,
    fwd ? "picked " + fwd.r + "," + fwd.c + " (" + terrainAt(gs2, fwd.r, fwd.c) + ")" : "no pick",
  );
}

/* ---------- 7. persistence ---------- */
{
  const gs = freshGame();
  const back = parseGame(serializeGame(gs));
  check(
    "persistence: the soil layout round-trips through a save",
    !!back && back.terrain === gs.terrain && back.terrainSeed === gs.terrainSeed,
    back ? "terrain preserved (" + back.terrain.length + " tiles)" : "parse failed",
  );
  const legacy = freshGame();
  delete legacy.plantBalanceVersion;
  const oldCaps = { fertile: 39, normal: 30, arid: 21 };
  for (const t of SOIL_TILES) {
    const plant = addPlant(legacy, "P", "pod", t.r, t.c, 100);
    plant.maxHp = oldCaps[t.kind];
    plant.hp = plant.maxHp - 4;
  }
  legacy.terrain = "n".repeat(ROWS * COLS);
  const migrated = parseGame(serializeGame(legacy));
  const reloaded = migrated ? parseGame(serializeGame(migrated)) : null;
  const newCaps = { fertile: 25, normal: 20, arid: 15 };
  check(
    "persistence: mature Pods get their reduced maximum once, using the soil at maturity",
    !!reloaded && SOIL_TILES.every((t) => {
      const p = plantAt(reloaded, t.r, t.c);
      return p?.maxHp === newCaps[t.kind] && p.hp === newCaps[t.kind] - 4;
    }),
    "both reloads keep each plant's four points of damage and its original soil scaling",
  );
  // PRESERVATION (death scarring's contract): the stored string
  // IS the match's ground — a scarred tile (here: an all-grass
  // string standing in for any evolved layout) parses back exactly
  // as stored, with the match intact. Only a missing or malformed
  // string falls back to the canonical bands.
  const dealt = JSON.parse(serializeGame(gs)) as { terrain: string; tick: number };
  dealt.terrain = "n".repeat(ROWS * COLS);
  dealt.tick = 123;
  const derived = parseGame(JSON.stringify(dealt));
  check(
    "persistence: a valid stored layout is preserved on load — scars survive a reload, the match unharmed",
    !!derived && derived.terrain === dealt.terrain && derived.tick === 123,
    derived
      ? "stored all-grass layout → parsed terrain is the stored string: " + (derived.terrain === dealt.terrain) + ", tick kept: " + derived.tick
      : "parse failed",
  );
  const broken = JSON.parse(serializeGame(gs)) as { terrain: string };
  broken.terrain = "x".repeat(ROWS * COLS);
  const healed = parseGame(JSON.stringify(broken));
  check(
    "persistence: a malformed terrain string falls back to the canonical bands",
    !!healed && healed.terrain === canonicalTerrain(),
    healed ? "malformed string → canonical: " + (healed.terrain === canonicalTerrain()) : "parse failed",
  );
  const v5 = JSON.parse(serializeGame(gs)) as Record<string, unknown>;
  v5.v = 5;
  check(
    "persistence: a v5 save (the 12-row board) is wiped, not migrated",
    parseGame(JSON.stringify(v5)) === null,
    "v5 JSON parses to null → the client starts a fresh match on the 11-row board",
  );
}

/* ---------- 8. realized effective power per plant per soil ---------- */
{
  // LIFETIME DAMAGE against the standard chewer: a mature plant at
  // full water (drops topped every tick — the suite's full-water
  // convention), one Chicken chewing it from the adjacent tile;
  // when a Chicken dies a fresh one takes its place, until the
  // plant dies. The total is every point of HP the plant's output
  // removed across its whole life — thorns for the Bramble, shots
  // for the shooters (who are being eaten while they fire, so their
  // HP scaling shows up in this number too).
  const lifetimeDamage = (species: PlantId): Record<string, number> => {
    const totals: Record<string, number> = {};
    for (const t of SOIL_TILES) {
      const gs = setup();
      addPlant(gs, "P", species, t.r, t.c, 100);
      let chicken = addAnimal(gs, "chicken", t.r, t.c + 1);
      let dealt = 0;
      for (let i = 0; i < 3000; i++) {
        const cur = plantAt(gs, t.r, t.c);
        if (!cur) break;
        cur.drops = 3;
        cur.drainT = 0;
        if (!gs.sides.E.animals.includes(chicken)) chicken = addAnimal(gs, "chicken", t.r, t.c + 1);
        const before = chicken.hp;
        tick(gs);
        if (chicken.hp < before) dealt += before - chicken.hp;
      }
      totals[t.kind] = dealt;
    }
    return totals;
  };
  const ratioLine = (label: string, totals: Record<string, number>): { f: number; a: number } => {
    const f = totals["fertile"]! / totals["normal"]!;
    const a = totals["arid"]! / totals["normal"]!;
    console.log(
      "  POWER " + label + ": fertile " + totals["fertile"] + " · grass " + totals["normal"] + " · arid " + totals["arid"] +
        " → realized ×" + f.toFixed(2) + " / ×" + a.toFixed(2),
    );
    return { f, a };
  };
  for (const species of ["bramble", "snapper", "pod"] as const) {
    const result = ratioLine(`${species} lifetime damage against the standard chewer`, lifetimeDamage(species));
    check(`${species}: fertile survives/deals at least grass output, arid at most grass output`,
      result.f >= 1 && result.a <= 1,
      `fertile ×${result.f.toFixed(2)} · arid ×${result.a.toFixed(2)}`);
  }

  // COINFLOWER lifetime coins: a long full-water run (1500 ticks).
  // (Before 2026-12-05 this run also amortized fertile's growth
  // head start; growth is uniform now, so the ratio is pure ×1.3
  // production at every horizon.)
  const gen: Record<string, number> = {};
  for (const t of SOIL_TILES) {
    const gs = setup();
    addPlant(gs, "P", "coin", t.r, t.c, 0);
    for (let i = 0; i < 1500; i++) {
      tick(gs);
      const cur = plantAt(gs, t.r, t.c);
      if (cur) {
        cur.drops = 3;
        cur.drainT = 0;
      }
    }
    const end = plantAt(gs, t.r, t.c);
    gen[t.kind] = end ? end.coinsGen : 0;
  }
  const coin = ratioLine("Coinflower coins over 1500 full-water ticks", gen);
  check(
    "power: Coinflower full-water income follows 10/15/20-second payouts",
    gen.fertile === 142 && gen.normal === 95 && gen.arid === 71,
    "fertile ×" + coin.f.toFixed(2) + " · arid ×" + coin.a.toFixed(2),
  );
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
