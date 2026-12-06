// Path-End verification for Seed Tower Defense.
//
// Born from the player's live report of 2026-12-05: his Chicken
// "disappeared" at the end of its drawn path, with nothing present
// that could have killed it. The match-log diagnosis of that game
// found the chicken's death recorded (killed by a defending farmer
// at tick 173 — a different animal than the one he was watching),
// and a full read of the engine found NO silent removal path:
// damageAnimal is the only way an animal leaves the board, and it
// always logs its cause. This suite pins the guarantee so it can
// never quietly regress:
//
//  A. PATH-END CONTINUATION: an animal whose drawn path runs out
//     mid-board does NOT despawn — it transitions to loose
//     movement (its final arrow's direction, homing on the barn)
//     and keeps going until it is fighting the barn or dead with
//     a recorded cause.
//  B. NO SILENT REMOVALS, FULL GAME: in a live match with waves
//     of path-limited animals, every animal that ever launched is
//     accounted for at the end: still alive, or in the match log
//     as a death WITH its cause. Launches == deaths + alive.
//
// Run with: bun sim/path-end.ts   (exit code 1 on failure)

import {
  ANIMALS, freshGame, gameTick, key, spawnAnimal,
  type Animal, type GameState,
} from "../client/src/game";

Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

/* ---------- A. path-end continuation ---------- */
{
  const gs = freshGame();
  gs.sides.E.farmers = []; // no defender — nothing may remove the animal at all
  gs.sides.P.coins = 100;
  // A Chicken launched with a SHORT drawn path (3 tiles east,
  // ending mid-board at (8,6)) — the path-end case: when the
  // arrows run out it must go LOOSE and keep going toward the
  // barn, not vanish and not freeze.
  const ok = spawnAnimal(gs, "P", "chicken", false, undefined, {
    path: ["8,4", "8,5", "8,6"],
  });
  const chicken = gs.sides.P.animals[0]!;
  let pathSpentTick = -1;
  let movedAfterSpend = false;
  let lastR = chicken.r;
  let lastC = chicken.c;
  let engagedBarn = false;
  for (let i = 0; i < 400 && gs.sides.P.animals.includes(chicken); i++) {
    gameTick(gs);
    gs.aiTimer = 0;
    if (pathSpentTick < 0 && chicken.path.length === 0) pathSpentTick = gs.tick;
    if (pathSpentTick > 0 && (chicken.r !== lastR || chicken.c !== lastC)) movedAfterSpend = true;
    lastR = chicken.r;
    lastC = chicken.c;
    if (chicken.hitBarn || gs.sides.E.barnHP < 200) engagedBarn = true;
  }
  const stillAlive = gs.sides.P.animals.includes(chicken);
  check("A: the launched Chicken exists and its path runs out mid-board",
    ok && !!chicken && pathSpentTick > 0,
    "launched: " + ok + ", path spent at tick " + pathSpentTick);
  check("A: after the path ends the animal KEEPS MOVING (loose) — it never despawns",
    stillAlive && movedAfterSpend,
    "alive after 400 ticks: " + stillAlive + ", moved after the path end: " + movedAfterSpend +
      ", ended at " + chicken.r + "," + chicken.c);
  check("A: the loose animal homes on the barn and engages it",
    engagedBarn,
    "hitBarn or barn damage observed: " + engagedBarn + ", E barn HP " + Math.round(gs.sides.E.barnHP));
}

/* ---------- A2. there is no destination mode any more ---------- */
{
  // The spawn-time destination choice is DELETED (the player's
  // cleanup, 2026-12-05): the old toggle's other half — "stops at
  // destination" — held the animal at its drawn end forever. That
  // behavior no longer exists: the same launch shape as A (a
  // route ending mid-board, nothing else specified) now ALSO
  // continues loose to the barn and engages it. Pinned so the
  // hold can never quietly come back.
  const gs = freshGame();
  gs.sides.E.farmers = [];
  gs.sides.P.coins = 100;
  spawnAnimal(gs, "P", "chicken", false, undefined, {
    path: ["8,4", "8,5", "8,6"],
  });
  const chicken = gs.sides.P.animals[0]!;
  let engagedBarn = false;
  for (let i = 0; i < 400 && gs.sides.P.animals.includes(chicken); i++) {
    gameTick(gs);
    gs.aiTimer = 0;
    if (chicken.hitBarn || gs.sides.E.barnHP < 200) engagedBarn = true;
  }
  check("A2: a route ending mid-board does NOT hold there — the animal continues to the barn and engages it",
    engagedBarn,
    "engaged the barn: " + engagedBarn + ", ended at " + chicken.r + "," + chicken.c +
    " (the old destination hold would have parked it at 8,6), E barn HP " + Math.round(gs.sides.E.barnHP));
}

/* ---------- B. no silent removals across a live match ---------- */
{
  const gs = freshGame("bramble-screen");
  let waves = 0;
  for (let i = 0; i < 1500 && !gs.gameOver; i++) {
    // Scripted pressure: a path-limited Chicken or Goat every ~70
    // ticks, routes ending mid-board (the path-end shape), so the
    // loose continuation is exercised under live fire.
    if (gs.tick % 70 === 0 && gs.sides.P.coins >= ANIMALS.chicken.cost) {
      const sp = waves % 3 === 2 ? "goat" : "chicken";
      if (spawnAnimal(gs, "P", sp, false, undefined, { path: ["8,4", "7,4", "6,4"] })) waves++;
    }
    gameTick(gs);
  }
  const launched = gs.log.filter((e) => e.kind === "animal" && e.side === "P").length;
  const deaths = gs.log.filter((e) => e.kind === "death-animal" && e.side === "P");
  const alive = gs.sides.P.animals.length;
  const causeless = deaths.filter((e) => !/killed by|thorns|pitchfork|Snapper|Pod|farmer/i.test(e.text));
  check("B: every launched animal is accounted for — alive, or dead with a recorded cause",
    launched === deaths.length + alive && causeless.length === 0,
    "launched " + launched + " = deaths " + deaths.length + " + alive " + alive +
      "; deaths without a named cause: " + causeless.length +
      (deaths[0] ? "; e.g. \"" + deaths[0].text + "\"" : ""));
}

console.log(failures === 0 ? "\nALL PATH-END CHECKS PASSED" : "\n" + failures + " PATH-END CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
