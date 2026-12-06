// Seed Attack verification for Seed Tower Defense.
//
// RE-PURPOSED (2026-12-05): this suite was built when Seed Attack
// was a keeper-set PLAYER strategy that queued hunters for the
// player automatically. Player-side autoplay is RETIRED now — the
// tactic never queues or launches for the player; on his side it
// only ADVISES (seedAttackProgress). The tactic itself lives on as
// the shared evaluation (evaluateSeedAttack) plus the opponent's
// driver (driveSeedAttack), and that is what this suite pins: the
// scenarios are mirrored — side E hunts side P's plantings, driven
// by hand each tick with the Baseline driver held dormant — and §10
// pins the retirement itself (a perfect hunt available to the
// PLAYER launches nothing, ever). §6's intent-strip assertion and
// §2/§8's pressure assertions belonged to the retired player-side
// composition; pressure composition for loadouts is pinned by the
// opponents/lab suites, and §8 keeps the driver-level facts.
//
// The tactic: when the enemy plants seeds/sprouts/buds, ONE hunter
// is launched at a cluster only if ALL gates pass — ROI (reachable
// plantings worth at least 🪙 30), TIMING (the hunter arrives while
// they are still growing — before maturity at 75; buds are targets,
// per the player's "before they grow up"), and ROUTE (a path exists
// that never enters a mature enemy plant's attack footprint nor
// steps next to an enemy animal). The CHOOSER picks the species:
// clustered → Pig, far → Goat, spread → Chicken, with a budget gate
// (save for the chosen hunter when gold is near its price; settle
// for a Chicken when gold is low). Scenarios:
//
//  1. Three fresh plantings in one tight patch, a mature Pod
//     covering the direct lane → the safe detour prices the slow
//     Pig out of the window, so a Chicken launches, routed around
//     the Pod's footprint, and eats all three. 1b is the same patch
//     without the Pod: CLUSTERED, and the Pig tramples it.
//  2. Only two plantings → ROI gate: no hunter launches (eval says
//     "roi").
//  3. Three plantings fully inside the Pod's footprint → no safe
//     route: no hunter launches (eval says "route").
//  4. Three plantings strung out in a chain (spread) → a Chicken.
//  5. Three plantings far off, nearly grown → only the Goat's speed
//     arrives inside the window: a Goat.
//  6. Budget gate: a clustered job with 🪙 43 in the bank (within
//     🪙 10 of the Pig's 🪙 50 price) → nothing launches; the eval
//     holds on "saving" with the Pig as its pick. With 🪙 30 (more
//     than 🪙 10 short) → a Chicken settles the job.
//  7. Pig APPROACH GEOMETRY (frontal slam): a clustered pair of
//     buds beside the enemy barn → the Pig's route ends on a STANCE
//     tile whose frontal slam row covers both plantings AND touches
//     the barn; the plantings fall and the barn takes slam damage.
//  8. DRIVER FACTS: with a live hunt, driveSeedAttack fires exactly
//     the hunter and nothing else; with no hunt passing its gates,
//     drivePressureChicken sends the plain bottom-lane Chicken.
//  9. SOIL no longer closes the window (2026-12-05: fertile
//     growth speed removed — growth is uniform): the far hunt
//     stands identically on grass and fertile.
// 10. THE RETIREMENT: the same perfect hunt offered to the PLAYER's
//     side — seedHunter enabled, gates passing — launches nothing
//     across ticks; his queue stays empty and the progress line
//     reads as advice only.
//
// Run with: bun sim/hunter.ts   (exit code 1 if any check fails)

import {
  COLS, IMMATURE_HP, PLANTS, ROWS, drivePressureChicken, driveSeedAttack,
  evaluateSeedAttack, freshGame, gameTick, key, plantRangeTiles,
  seedAttackProgress, setBarnRules,
  type GameState, type Plant, type PlantId,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function addPlant(gs: GameState, side: "P" | "E", species: PlantId, r: number, c: number, age: number): Plant {
  const def = PLANTS[species];
  const mature = age >= 75;
  const p: Plant = {
    side, species, r, c,
    hp: mature ? def.hp : IMMATURE_HP, maxHp: mature ? def.hp : IMMATURE_HP,
    drops: 3, age, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[key(r, c)] = p;
  return p;
}

/** Stage a hunt: side E is the hunter (the opponent driver), side P
 *  holds the plantings. Coordinates are the mirror (r → 11 − r on
 *  the old 12-row axis) of the suite's original player-side
 *  fixtures, so every travel distance and window is unchanged. */
function setup(coins = 100): GameState {
  const gs = freshGame();
  // The chooser checks (§1–8) price travel against the hunt window on
  // PLAIN GRASS — the window arithmetic they pin down (ages, detours,
  // move speeds) is soil-free. Soil's effect on the window (fertile
  // plantings mature in ~50 ticks, so the window closes sooner) is
  // measured separately in §9, on ground set tile by tile.
  gs.terrain = "n".repeat(ROWS * COLS);
  gs.sides.E.farmers = []; // neither farmer is part of these checks
  gs.sides.P.farmers = [];
  gs.sides.P.seedQueue = [];
  gs.sides.P.coins = 0;
  gs.sides.E.seedQueue = [];
  gs.sides.E.coins = coins;
  setBarnRules(gs, "E", { seedHunter: { enabled: true } }, false);
  return gs;
}

function tick(gs: GameState): void {
  // Hold the fielded Baseline driver dormant — this suite drives
  // Seed Attack by hand — then advance the world.
  gs.aiTimer = 0; // the Baseline's improv counts UP to its period — 0 keeps it dormant
  gs.aiMirror.length = 0;
  if (gs.aiDrive) gs.aiDrive.nextAct = gs.tick + 100000;
  gameTick(gs);
  // The driver's one act per tick, as a loadout would fire it.
  driveSeedAttack(gs, "E", 30);
}

function hunterAnimal(gs: GameState) {
  return gs.sides.E.animals.find((a) => (a.hunterTargets ?? []).length > 0);
}

/* ---------- 1. the Pod detour prices the Pig out: a Chicken, routed safe ---------- */
{
  const gs = setup();
  // RECALIBRATED for the FRONT DOORS (2026-12-05: animals exit
  // only through the barn's two front door tiles). The original
  // fixture put the Pod ON E's west door (2,3) and routed the hunt
  // out of the barn's side ring — under the doors rule that Pod
  // covers BOTH doors (its footprint reaches (2,4)), so that hunt
  // has no safe route at all and belongs to §3's shape. The same
  // intent survives one column west: the Pod at (2,1) covers the
  // WEST door (2,3) and the whole west lane, the hunt exits the
  // EAST door (2,4), and the cluster stands down column 7 — at
  // age 50 the window is 25 ticks: the far planting is 5 steps
  // out, the Chicken's trip costs 20, the Pig's 30, and the Pig's
  // in-window value (the two nearer plantings, 🪙 20) fails the
  // 🪙 30 gate besides. The Chicken is picked, flies the route
  // (6 tiles — its cap, to the tile), never enters the footprint,
  // and eats all three.
  const pod = addPlant(gs, "P", "pod", 2, 1, 100); // mature — covers E's west door and the west lane
  addPlant(gs, "P", "coin", 2, 7, 50);
  addPlant(gs, "P", "coin", 3, 7, 50);
  addPlant(gs, "P", "coin", 4, 7, 50);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: the safe detour around the Pod makes the slow Pig miss the window — a Chicken is picked",
    ev.species === "chicken",
    "species " + ev.species + ", situation " + ev.situation);
  tick(gs);
  const hunter = hunterAnimal(gs);
  check("seed attack: the hunter is launched at the cluster",
    !!hunter,
    hunter ? "launched a " + hunter.species : "no hunter found");
  const pathTiles = hunter ? hunter.pathFull : [];
  const footprint = new Set([...plantRangeTiles(pod), key(pod.r, pod.c)]);
  const inFootprint = pathTiles.filter((k) => footprint.has(k));
  check("seed attack: the route never enters the Pod's footprint",
    pathTiles.length > 0 && inFootprint.length === 0,
    "route " + pathTiles.length + " tiles, " + inFootprint.length + " inside the footprint");
  for (let i = 0; i < 160; i++) {
    tick(gs);
    if (["2,7", "3,7", "4,7"].every((k) => !gs.sides.P.plants[k])) break;
  }
  const left = ["2,7", "3,7", "4,7"].filter((k) => gs.sides.P.plants[k]);
  const hunterAlive = gs.sides.E.animals.some((a) => (a.hunterTargets ?? []).length > 0);
  check("seed attack: all three plantings are eaten and the hunter survives",
    left.length === 0 && hunterAlive,
    "plantings left: " + (left.join(" ") || "none") + ", hunter alive: " + hunterAlive);
}

/* ---------- 1b. clustered and close: the Pig tramples the patch ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "coin", 4, 0, 0);
  addPlant(gs, "P", "coin", 4, 1, 0);
  addPlant(gs, "P", "coin", 5, 1, 0);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: a tight patch within the Pig's window picks the Pig",
    ev.species === "pig" && ev.situation === "clustered",
    "species " + ev.species + ", situation " + ev.situation);
  tick(gs);
  const hunter = hunterAnimal(gs);
  check("seed attack: the Pig is launched at the patch",
    hunter?.species === "pig",
    hunter ? "launched" : "no hunter found");
  for (let i = 0; i < 200; i++) {
    tick(gs);
    if (["4,0", "4,1", "5,1"].every((k) => !gs.sides.P.plants[k])) break;
  }
  const left = ["4,0", "4,1", "5,1"].filter((k) => gs.sides.P.plants[k]);
  const hunterAlive = gs.sides.E.animals.some((a) => (a.hunterTargets ?? []).length > 0);
  check("seed attack: the Pig tramples all three plantings and survives",
    left.length === 0 && hunterAlive,
    "plantings left: " + (left.join(" ") || "none") + ", hunter alive: " + hunterAlive);
}

/* ---------- 2. only two plantings: the ROI gate holds ---------- */
{
  const gs = setup();
  // (Front-door recalibration, 2026-12-05: the Pod stood on E's
  // west door (2,3), covering both doors — the eval then held on
  // "route", not ROI, and this section stopped testing its gate.
  // At (2,1) it still covers the west door; the hunt routes out
  // the east door and around, so ROI is the gate that holds.)
  addPlant(gs, "P", "pod", 2, 1, 100);
  addPlant(gs, "P", "coin", 5, 0, 5);
  addPlant(gs, "P", "coin", 5, 1, 5);
  for (let i = 0; i < 8; i++) tick(gs);
  const hunterLaunched = !!hunterAnimal(gs);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: 2 plantings (worth 20 < 30) — no hunter launches, the eval holds on ROI",
    !hunterLaunched && ev.holdReason === "roi",
    "hunter launched: " + hunterLaunched + ", holdReason: " + ev.holdReason);
}

/* ---------- 3. plantings fully inside Pod coverage: no safe route ---------- */
{
  const gs = setup();
  addPlant(gs, "P", "pod", 5, 1, 100); // footprint rows 3–7, cols 0–3 (corners snipped)
  addPlant(gs, "P", "coin", 6, 1, 5);
  addPlant(gs, "P", "coin", 5, 2, 5);
  addPlant(gs, "P", "coin", 6, 2, 5);
  for (let i = 0; i < 8; i++) tick(gs);
  const hunterLaunched = !!hunterAnimal(gs);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: 3 plantings inside the Pod's footprint — no hunter launches, the eval holds on route",
    !hunterLaunched && ev.holdReason === "route",
    "hunter launched: " + hunterLaunched + ", holdReason: " + ev.holdReason);
}

/* ---------- 4. spread chain: a Chicken does the sweep ---------- */
{
  const gs = setup();
  // (Route-cap recalibration, 2026-12-05: the original chain —
  // (5,0), (5,2), (5,4) — chained to ~10 drawn tiles, past the
  // Chicken's cap of 6; the evaluation trims over-cap hunts below
  // their gate rather than promise them, so that chain is no
  // longer a Chicken job at all. This chain keeps the intent —
  // spread, not clustered (diameter 3) — inside the cap: 5 chained
  // steps, 6 tiles.)
  addPlant(gs, "P", "coin", 3, 2, 5);
  addPlant(gs, "P", "coin", 3, 3, 5);
  addPlant(gs, "P", "coin", 3, 5, 5);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: a spread-out chain picks the Chicken",
    ev.species === "chicken" && ev.situation === "spread",
    "species " + ev.species + ", situation " + ev.situation);
  tick(gs);
  const hunter = hunterAnimal(gs);
  check("seed attack: the Chicken is launched",
    hunter?.species === "chicken",
    hunter ? "launched" : "no hunter found");
}

/* ---------- 5. far and nearly grown: only the Goat arrives in time ---------- */
{
  const gs = setup();
  // Age 50 (buds, 25 ticks left in the widened window): the longest
  // honest trip (8 Manhattan steps to the far planting) costs the
  // Goat 24 ticks — it lands; the Chicken needs 28+ for the same
  // leg and doesn't. (This fixture used age 55 / a 20-tick window
  // when the route planner cut corners: the diagonal legs priced
  // the Goat's trip at 18 ticks. Priced honestly it is 24, so the
  // window widened to 25 to keep the intent: only the Goat
  // arrives. The Goat's 16 bite makes the far hunt deadlier too.)
  // (Route-cap recalibration, 2026-12-05: the original plantings
  // — (8,0), (8,2), (8,4) — chained to a 12-tile route, past the
  // Goat's cap of 9, so the hunt trimmed itself under the gate.
  // The plantings below run down one column so the chain stays
  // short. Front-door recalibration, same day: steps are now
  // counted from E's front doors (2,3)/(2,4), not the old barn
  // ring — the plantings sit 6, 7, and 8 steps out. The far one
  // is the discriminator — the Goat's 24 ticks lands inside the
  // 25 window, the Chicken's 32 does not — and the Chicken
  // reaches only the nearest planting in the window (🪙 10), so
  // it alone never passes the gate. Chained Goat route: 9 tiles,
  // exactly its 9 cap.)
  addPlant(gs, "P", "coin", 6, 6, 50);
  addPlant(gs, "P", "coin", 7, 6, 50);
  addPlant(gs, "P", "coin", 8, 6, 50);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: far, nearly-grown plantings pick the Goat",
    ev.species === "goat" && ev.situation === "far",
    "species " + ev.species + ", situation " + ev.situation + ", ready " + ev.ready);
  // The window is exactly the Goat's trip (24 ticks against 25
  // left): the driver fires at the evaluated age, before a tick of
  // growth closes it — the same moment a loadout's driver acts.
  driveSeedAttack(gs, "E", 30);
  const hunter = hunterAnimal(gs);
  check("seed attack: the Goat is launched",
    hunter?.species === "goat",
    hunter ? "launched" : "no hunter found");
}

/* ---------- 6. the budget gate: save near the price, settle when low ---------- */
{
  const gs = setup(43);
  // (Route-cap recalibration, 2026-12-05: the cluster sat at
  // (4,0),(4,1),(5,1) — a 7-tile Chicken chain, one past the cap,
  // so the settle below could not fly it. One row nearer: 6.
  // Front-door recalibration, same day: the chain is now counted
  // from E's front doors — from (2,3) the (3,0) cluster chains to
  // 7 tiles again, so the cluster moves one column east, where
  // the chain from the door is exactly 6.)
  addPlant(gs, "P", "coin", 3, 1, 0);
  addPlant(gs, "P", "coin", 3, 2, 0);
  addPlant(gs, "P", "coin", 4, 2, 0);
  let fired = false;
  for (let i = 0; i < 4; i++) { tick(gs); if (gs.sides.E.animals.length > 0) fired = true; }
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: 🪙 43 toward a Pig (🪙 50) — nothing launches; the eval holds on saving, the Pig its pick",
    !fired && ev.species === "pig" && ev.holdReason === "saving",
    "fired: " + fired + ", species: " + ev.species + ", holdReason: " + ev.holdReason);
}
{
  const gs = setup(30);
  addPlant(gs, "P", "coin", 3, 1, 0);
  addPlant(gs, "P", "coin", 3, 2, 0);
  addPlant(gs, "P", "coin", 4, 2, 0);
  tick(gs);
  const hunter = hunterAnimal(gs);
  check("seed attack: 🪙 30 (more than 🪙 10 short of the Pig) — a Chicken settles the job",
    hunter?.species === "chicken",
    hunter ? "launched a " + hunter.species : "no hunter found");
}

/* ---------- 7. pig approach geometry: a stance + facing covering cluster + barn ---------- */
{
  const gs = setup();
  // Two buds clustered beside the PLAYER barn (barn tiles: rows
  // 9–10, cols 3–4), plus a third nearby so the ROI gate passes.
  // The play: approach so the Pig's FRONTAL SLAM ROW covers both
  // buds from its stance, then it is standing at the barn.
  addPlant(gs, "P", "coin", 8, 1, 10);
  addPlant(gs, "P", "coin", 8, 2, 10);
  addPlant(gs, "P", "coin", 7, 2, 10);
  const ev = evaluateSeedAttack(gs, "E", 30, true);
  check("seed attack: buds clustered by the barn pick the Pig",
    ev.species === "pig" && ev.situation === "clustered" && ev.ready && !!ev.route,
    "species " + ev.species + ", situation " + ev.situation + ", ready " + ev.ready);
  // The stance: a tile ON the route (not itself a target tile —
  // the route walks onto the plantings it eats) from which a
  // frontal row (one step in SOME facing) covers both buds — the
  // geometry the frontal slam asks for (position AND facing
  // chosen together). The OLD radius-era version of this check
  // also required the stance to touch the barn (one 3×3 slam
  // covering buds and barn together); a 3-tile frontal row cannot
  // do both for this cluster from any tile — that narrowing is
  // the frontal redesign working as specified, so the barn half
  // of the claim moves to the follow-up check below (the Pig
  // kills the buds, THEN goes on to slam the barn).
  const route = ev.route ?? [];
  const covers = (stanceKey: string): boolean => {
    const s = { r: Number(stanceKey.split(",")[0]), c: Number(stanceKey.split(",")[1]) };
    for (const f of [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }]) {
      const row = [0, 1, 2].map((i) => {
        const perp = f.dr !== 0 ? { dr: 0, dc: 1 } : { dr: 1, dc: 0 };
        return key(s.r + f.dr + perp.dr * (i - 1), s.c + f.dc + perp.dc * (i - 1));
      });
      if (row.includes("8,1") && row.includes("8,2")) return true;
    }
    return false;
  };
  const stance = route.find((k) => k !== "8,1" && k !== "8,2" && covers(k));
  check("seed attack: the Pig's route takes a stance whose frontal row covers both buds",
    !!stance,
    stance ? "stance tile " + stance : "route: " + route.join(" "));
  tick(gs);
  for (let i = 0; i < 400 && gs.sides.P.barnHP >= 200; i++) tick(gs);
  const budsGone = !gs.sides.P.plants["8,1"] && !gs.sides.P.plants["8,2"];
  check("seed attack: the stance Pig kills both buds and goes on to slam the barn",
    budsGone && gs.sides.P.barnHP < 200,
    "buds gone: " + budsGone + ", player barn HP " + gs.sides.P.barnHP + "/200");
}

/* ---------- 8. driver facts: the hunt fires alone; pressure is the fallback ---------- */
{
  const gs = setup(100);
  addPlant(gs, "P", "coin", 4, 0, 0);
  addPlant(gs, "P", "coin", 4, 1, 0);
  addPlant(gs, "P", "coin", 5, 1, 0);
  const fired = driveSeedAttack(gs, "E", 30);
  const animals = gs.sides.E.animals;
  check("driver: with a live hunt, driveSeedAttack fires exactly the Pig hunter and nothing else",
    fired && animals.length === 1 && animals[0]!.species === "pig",
    "fired: " + fired + ", animals: " + animals.map((a) => a.species).join(","));
}
{
  const gs = setup(100);
  addPlant(gs, "P", "coin", 4, 5, 10);
  addPlant(gs, "P", "coin", 5, 5, 10);
  // Two growing plantings (worth 🪙 20 — under the ROI gate, so no
  // hunt fires): the pressure fallback sends its plain Chicken.
  const huntFired = driveSeedAttack(gs, "E", 30);
  const pressureFired = drivePressureChicken(gs, "E");
  const a = gs.sides.E.animals[0];
  check("driver: no hunt passing its gates — the pressure fallback launches a plain Chicken",
    !huntFired && pressureFired && a?.species === "chicken" && !(a.hunterTargets ?? []).length,
    "hunt: " + huntFired + ", pressure: " + pressureFired + ", animal: " + (a?.species ?? "none"));
}

/* ---------- 9. SOIL no longer closes the window: growth is uniform ---------- */
{
  // RECALIBRATED 2026-12-05 (fertile growth speed REMOVED at the
  // player's call): seeds now mature in the same 75 ticks on every
  // soil — fertile's only edge is ×1.3 power AFTER maturity. The
  // old version of this section pinned the fertile race (window
  // (75 − 50) / 1.5 ≈ 17 ticks on fertile, hunt impossible); that
  // race no longer exists, so the same §5 plantings at the same age
  // must produce the SAME hunt verdict on both soils — the Goat
  // arrives in the same 25-tick window on fertile as on grass.
  // (Fixture columns also moved 5 → 6 with §5: column 5's crossing
  // is a gate tile now, and the fence detour — not soil — is what
  // prices a hunter out on that lane.)
  const setSoil = (gs: GameState, r: number, c: number, ch: string): void => {
    const a = gs.terrain.split("");
    a[r * COLS + c] = ch;
    gs.terrain = a.join("");
  };
  const grass = setup();
  addPlant(grass, "P", "coin", 6, 6, 50);
  addPlant(grass, "P", "coin", 7, 6, 50);
  addPlant(grass, "P", "coin", 8, 6, 50);
  const evGrass = evaluateSeedAttack(grass, "E", 30, true);
  const rich = setup();
  addPlant(rich, "P", "coin", 6, 6, 50);
  addPlant(rich, "P", "coin", 7, 6, 50);
  addPlant(rich, "P", "coin", 8, 6, 50);
  setSoil(rich, 6, 6, "f");
  setSoil(rich, 7, 6, "f");
  setSoil(rich, 8, 6, "f");
  const evRich = evaluateSeedAttack(rich, "E", 30, true);
  check("soil: on grass the far hunt still stands (the Goat arrives in the 25-tick window)",
    evGrass.species === "goat" && evGrass.ready,
    "species " + evGrass.species + ", ready " + evGrass.ready);
  check("soil: on fertile ground the SAME hunt stands — equal growth means the identical 25-tick window",
    evRich.ready && evRich.species === "goat" && evRich.maturesIn === evGrass.maturesIn,
    "species " + evRich.species + ", ready " + evRich.ready + ", maturesIn " + evRich.maturesIn + " (grass: " + evGrass.maturesIn + ")");
}

/* ---------- 10. THE RETIREMENT: the player's side never auto-launches ---------- */
{
  const gs = freshGame();
  gs.terrain = "n".repeat(ROWS * COLS);
  gs.sides.E.farmers = [];
  gs.sides.P.farmers = [];
  gs.sides.E.coins = 0;
  gs.sides.P.coins = 100;
  setBarnRules(gs, "P", { seedHunter: { enabled: true } }, false);
  // A perfect hunt, offered to the PLAYER: a clustered patch of
  // fresh enemy plantings inside every gate.
  addPlant(gs, "E", "coin", 7, 0, 0);
  addPlant(gs, "E", "coin", 7, 1, 0);
  addPlant(gs, "E", "coin", 6, 1, 0);
  const ev = evaluateSeedAttack(gs, "P", 30, true);
  for (let i = 0; i < 10; i++) {
    gs.aiTimer = 0;
    gs.aiMirror.length = 0;
    if (gs.aiDrive) gs.aiDrive.nextAct = gs.tick + 100000;
    gameTick(gs);
  }
  check("retirement: the evaluation sees the hunt (it would pick the Pig) — and the game launches NOTHING for the player",
    ev.species === "pig" && gs.sides.P.animals.length === 0 && gs.sides.P.orderQueue.length === 0 && gs.sides.P.coins >= 100,
    "eval species: " + ev.species + ", P animals: " + gs.sides.P.animals.length +
      ", P queue: " + gs.sides.P.orderQueue.length + ", P coins: " + gs.sides.P.coins + " (≥ the 100 it started with — passive income only, nothing spent)");
  check("retirement: the progress line is advice only",
    seedAttackProgress(gs).includes("advice only"),
    seedAttackProgress(gs));
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
