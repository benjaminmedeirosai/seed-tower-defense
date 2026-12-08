// Challenge Hub worlds — standing checks (2026-12-05).
//
// Worlds are DATA (game.ts WORLDS): each is a permutation of the
// standard game — gate layout, dealt terrain, granted starting
// assets, a named defending loadout, a difficulty. This suite pins
// the seeded set: the six worlds apply cleanly to a fresh match,
// the permutations land exactly as their hub detail describes,
// and a world match ticks without breaking. The same definitions
// load here that the hub renders, so an AI-vs-AI handicap matrix
// can run on them later.
//
// DIFFICULTY = FIELD PRESENCE (the player's redesign, 2026-12-05):
// a world's difficulty is the FIELD DEFICIT it deals — enemy
// plants already mature in forward positions, an economy already
// growing, animals already advanced. Perks are BANNED: no coin
// grants and no free upgrades — every world starts
// both purses at the standard 🪙 45, and the worlds are graded
// easy→hard by worldGrantValue (what the standing enemy assets
// would have cost). This suite pins all of that: the purse rule,
// the grading order, and each world's deficit priced exactly. Enemy barn
// health is an independent stage setting, covered by sim/barn-health.ts.
//
// Run with: bun sim/worlds.ts   (exit code 1 if any check fails)

import {
  WORLDS, WORLDS_BY_ID, applyWorld, freshGame, gameTick, gateLayout,
  gateStandingAt, plantAt, stageOf, terrainAt, worldGrantValue,
  type GameState,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function startWorld(id: string): GameState {
  const w = WORLDS_BY_ID[id]!;
  const gs = freshGame(w.oppLoadout);
  applyWorld(gs, id);
  return gs;
}

/* ---------- the seeded set, graded by field deficit ---------- */
{
  const ids = WORLDS.map((w) => w.id);
  const values = WORLDS.map((w) => worldGrantValue(w, "E"));
  const graded = values.every((v, i) => i === 0 || v >= values[i - 1]!);
  check("hub: six worlds, numbered 1–6 in order, ids unique, graded easy→hard by field deficit",
    WORLDS.length === 6 && new Set(ids).size === 6 && WORLDS.every((w, i) => w.n === i + 1) && graded,
    WORLDS.map((w) => w.n + ". " + w.name + " (" + w.difficulty + ", deficit 🪙 " + worldGrantValue(w, "E") + ")").join(" · "));
}

/* ---------- no perks: every world starts both purses at 🪙 45 ---------- */
{
  const bad: string[] = [];
  for (const w of WORLDS) {
    const gs = startWorld(w.id);
    if (gs.sides.P.coins !== 45 || gs.sides.E.coins !== 45) {
      bad.push(w.name + " P " + gs.sides.P.coins + " / E " + gs.sides.E.coins);
    }
    if (Object.keys(gs.sides.P.plants).length !== 0 || gs.sides.P.animals.length !== 0) {
      bad.push(w.name + " deals the PLAYER standing assets");
    }
  }
  check("equal starting purses: all six worlds start both purses at the standard 🪙 45, and the player always starts with an empty field",
    bad.length === 0,
    bad.length ? bad.join(" · ") : "purses 45/45 in all six worlds; every deficit is enemy field presence");
}

/* ---------- World 4: the Pod Line head start (the player's ask) ---------- */
{
  const gs = startWorld("pod-line-head-start");
  const tiles = [[4, 2], [4, 3], [4, 4], [4, 5]];
  const podsOk = tiles.every(([r, c]) => {
    const p = plantAt(gs, r!, c!);
    return p !== null && p.side === "E" && p.species === "pod" && stageOf(p) === "mature" && p.hp === 25 && p.drops === 3;
  });
  const coinsOk = [[3, 3], [3, 4]].every(([r, c]) => {
    const p = plantAt(gs, r!, c!);
    return p !== null && p.side === "E" && p.species === "coin" && stageOf(p) === "mature" && p.drops === 3;
  });
  check("pod line: four MATURE enemy Pods stand on fertile C5–F5 at full HP (25) and full water, 2 Coinflowers already producing behind them; the player starts completely fresh",
    podsOk && coinsOk && Object.keys(gs.sides.P.plants).length === 0 &&
      worldGrantValue(WORLDS_BY_ID["pod-line-head-start"]!, "E") === 60,
    "pods mature/full: " + podsOk + " · flowers standing: " + coinsOk +
      " · player plants: " + Object.keys(gs.sides.P.plants).length +
      " · field deficit 🪙 " + worldGrantValue(WORLDS_BY_ID["pod-line-head-start"]!, "E"));
}

/* ---------- the permutation axes ---------- */
{
  const open = startWorld("open-field");
  check("open field: no gate at all, and the fertile band runs five rows wide (mirrored)",
    gateLayout(open) === null && open.gateHp.length === 0 &&
      terrainAt(open, 3, 3) === "fertile" && terrainAt(open, 7, 3) === "fertile" && terrainAt(open, 2, 3) === "normal",
    "gate: " + gateLayout(open) + " · row 3: " + terrainAt(open, 3, 3) + " · row 7 (mirror): " + terrainAt(open, 7, 3) + " · row 2: " + terrainAt(open, 2, 3));

  const wave = startWorld("rich-enemy");
  const chick = wave.sides.E.animals.find((a) => a.species === "chicken");
  const wavePlants =
    plantAt(wave, 2, 3)?.species === "coin" && plantAt(wave, 2, 4)?.species === "coin" &&
    plantAt(wave, 4, 3)?.species === "pod" && plantAt(wave, 4, 4)?.species === "pod";
  check("first wave: the old purse perk is CONVERTED to field presence — 2 Coinflowers producing, 2 mature Pods forward, and a Chicken already past the midline marching south; Pressure defending",
    wavePlants && chick !== undefined && chick.r === 6 && chick.c === 4 && chick.hp === chick.maxHp &&
      chick.path[0] === "7,4" &&
      wave.oppLoadout === "pressure-offense" &&
      worldGrantValue(WORLDS_BY_ID["rich-enemy"]!, "E") === 70,
    "plants standing: " + wavePlants + " · chicken at " + (chick ? chick.r + "," + chick.c + " path→" + chick.path.join("→") : "none") +
      " · deficit 🪙 " + worldGrantValue(WORLDS_BY_ID["rich-enemy"]!, "E") + " · defender: " + wave.oppLoadout);

  const fence = startWorld("the-long-fence");
  const fb1 = plantAt(fence, 3, 3);
  const fb2 = plantAt(fence, 3, 4);
  check("long fence: six gate sections (B6–G6), fertile shrunk to the midline row alone, and 2 mature Brambles (60 HP, grass) already standing mid-field",
    gateLayout(fence)?.cols.length === 6 && gateStandingAt(fence, 5, 1) && gateStandingAt(fence, 5, 6) &&
      terrainAt(fence, 5, 3) === "fertile" && terrainAt(fence, 4, 3) === "normal" && terrainAt(fence, 6, 3) === "normal" &&
      fb1?.species === "bramble" && fb2?.species === "bramble" && fb1.hp === 60 && stageOf(fb1) === "mature" &&
      worldGrantValue(WORLDS_BY_ID["the-long-fence"]!, "E") === 20,
    "sections: " + gateLayout(fence)?.cols.length + " · brambles: " + (fb1?.species ?? "none") + "/" + (fb2?.species ?? "none") +
      " · deficit 🪙 " + worldGrantValue(WORLDS_BY_ID["the-long-fence"]!, "E"));

  const fort = startWorld("fortress");
  const b1 = plantAt(fort, 2, 3);
  const b2 = plantAt(fort, 2, 4);
  const c1 = plantAt(fort, 2, 2);
  const c2 = plantAt(fort, 2, 5);
  const snap = plantAt(fort, 4, 2);
  const pod1 = plantAt(fort, 4, 3);
  const pod2 = plantAt(fort, 4, 4);
  const pig = fort.sides.E.animals.find((a) => a.species === "pig");
  check("fortress: a defended barn (2 Brambles 60 HP + 2 Coinflowers 30 HP), a held band (Snapper 50 HP fertile + 2 Pods 25), and a Pig already past the midline",
    b1?.species === "bramble" && b2?.species === "bramble" && b1.hp === 60 &&
      c1?.species === "coin" && c2?.species === "coin" && c1.hp === 30 &&
      snap?.species === "snapper" && snap.hp === 50 &&
      pod1?.species === "pod" && pod1.hp === 25 && pod2?.species === "pod" && pod2.hp === 25 &&
      pig !== undefined && pig.r === 6 && pig.c === 3 && pig.path[0] === "7,3" &&
      worldGrantValue(WORLDS_BY_ID["fortress"]!, "E") === 120 && fort.oppLoadout === "long-garden",
    "barn group: " + (b1?.hp === 60 && b2?.hp === 60) + "/" + (c1?.hp === 30 && c2?.hp === 30) +
      " · band: snapper " + (snap?.hp ?? "none") + ", pods " + (pod1?.hp ?? "none") + "/" + (pod2?.hp ?? "none") +
      " · pig at " + (pig ? pig.r + "," + pig.c : "none") +
      " · deficit 🪙 " + worldGrantValue(WORLDS_BY_ID["fortress"]!, "E") + " · defender: " + fort.oppLoadout);
}

/* ---------- every world ticks ---------- */
{
  // The player side sits passive in this fixture, so a world MAY
  // legitimately end early (the First Wave's advanced Chicken and
  // the Fortress's Pig reach a barn that never defends itself —
  // the worlds working, not breaking). The check is that ticks
  // run clean: no crash, time advances, and any ending is a real
  // barn fall.
  let ok = true;
  const details: string[] = [];
  for (const w of WORLDS) {
    const gs = startWorld(w.id);
    for (let t = 0; t < 300 && !gs.gameOver; t++) gameTick(gs);
    details.push(w.name + " tick " + gs.tick + (gs.gameOver ? " (barn fell — passive side)" : ""));
    if (gs.tick === 0) ok = false;
    if (gs.gameOver && gs.sides.P.barnHP > 0 && gs.sides.E.barnHP > 0) ok = false;
  }
  check("every world plays: ticks run clean in all six worlds (an early barn fall against the passive fixture side is a result, not a break)",
    ok, details.join(" · "));
}

console.log(failures === 0 ? "\nALL WORLD CHECKS PASSED" : "\n" + failures + " WORLD CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
