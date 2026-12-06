// Order-queue verification for Seed Tower Defense.
//
// The player's order queue is ONE strict FIFO queue mixing seed orders
// and animal launches. These checks drive the real engine headlessly:
//
//  1. Broke FIFO drip: seed + chicken + seed enqueued with 0 coins;
//     coins are granted in exact amounts and each order executes only
//     when it reaches the head AND is affordable — never early, never
//     out of order, charged at execution only.
//  2. Reorder: moving an entry to the top changes the execution order.
//  3. Occupied tile: a seed whose tile became occupied by execution
//     time blocks at the head — everything behind it waits too, even
//     when affordable — until the player removes the blocked order.
//  4. Persistence: the queue survives a serialize/parse round-trip.
//  5. Retired player-side automation: nothing is ever appended to
//     the player's queue by a tactic — and the settings migration
//     still folds a legacy auto-queue setting into Seed Attack on
//     read.
//  6. Queued upgrades: execution-time pricing, and the savings
//     target (the intent strip pools for a queued upgrade; nothing
//     auto-spends against it, permanently).
//  7. Autoplay retired: ready tactics + a rich bank + live targets
//     produce zero auto-spends, and a legacy save carrying the old
//     autoControl blob loads with the blob ignored.
//
// Run with: bun sim/queue.ts   (exit code 1 if any check fails)

import {
  PLANTS, currentIntent, describeOrder, enqueueAnimalOrder, enqueueSeedOrder, enqueueUpgradeOrder, freshGame, gameTick,
  key, moveQueuedOrder, orderBlockReason, parseGame, removeQueuedOrder, seedAttackProgress, serializeGame, setBarnRules,
  type GameState, type Plant, type PlantId,
} from "../client/src/game";

// Deterministic, same convention as sim/balance.ts.
Math.random = () => 0.99;

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + " — " + detail);
  if (!ok) failures++;
}

function setup(coins: number): GameState {
  const gs = freshGame();
  gs.sides.P.coins = coins;
  gs.sides.P.coinFrac = 0;
  gs.sides.E.coins = 0;
  return gs;
}

/** One tick with the AI neutralised (both sides' additions pruned). */
function tick(gs: GameState): void {
  gameTick(gs);
  gs.aiTimer = 0;
  gs.aiMirror.length = 0;
  gs.sides.E.animals = [];
  gs.sides.E.seedQueue = [];
}

/** The queue executions so far, in order, from the match log. */
function executions(gs: GameState): string[] {
  return gs.log
    .filter((e) => e.kind === "queue" && e.text.startsWith("▶"))
    .map((e) => e.text.replace("▶ Queue order executed: ", "").replace(/ \(🪙 \d+\)$/, ""));
}

function addPlant(gs: GameState, side: "P" | "E", species: PlantId, r: number, c: number): void {
  const def = PLANTS[species];
  const p: Plant = {
    side, species, r, c,
    hp: def.hp, maxHp: def.hp,
    drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0, coinT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
  };
  gs.sides[side].plants[r + "," + c] = p;
}

/* ---------- 1. broke FIFO drip: strict order, charged at execution ---------- */
{
  const gs = setup(0);
  enqueueSeedOrder(gs, "P", "snapper", 8, 3);
  enqueueAnimalOrder(gs, "P", "chicken", {});
  enqueueSeedOrder(gs, "P", "pod", 8, 5);
  const q0 = gs.sides.P.orderQueue.length;
  check("broke: all three orders queue, nothing executes, nothing charged",
    q0 === 3 && executions(gs).length === 0 && gs.sides.P.coins === 0 && gs.sides.P.animals.length === 0,
    "queue " + q0 + ", executions " + executions(gs).length + ", coins " + gs.sides.P.coins);

  gs.sides.P.coins = 10; // exactly the head seed's cost
  tick(gs);
  const ex1 = executions(gs);
  check("10 coins: the head seed executes, the chicken behind it does NOT",
    ex1.length === 1 && ex1[0]!.includes("Snapper") && gs.sides.P.animals.length === 0 &&
      gs.sides.P.orderQueue.length === 2 && gs.sides.P.coins < 10,
    "executions: [" + ex1.join(" | ") + "], queue left " + gs.sides.P.orderQueue.length);

  gs.sides.P.coins = 29; // one short of the chicken
  tick(gs);
  check("29 coins: the chicken (30) still waits at the head",
    executions(gs).length === 1 && gs.sides.P.animals.length === 0 && gs.sides.P.orderQueue.length === 2,
    "executions " + executions(gs).length + ", animals " + gs.sides.P.animals.length);

  gs.sides.P.coins = 30;
  tick(gs);
  const ex2 = executions(gs);
  check("30 coins: the chicken launches; the pod seed behind it waits for its own coins",
    ex2.length === 2 && ex2[1]!.includes("Chicken") && gs.sides.P.animals.length === 1 &&
      gs.sides.P.orderQueue.length === 1,
    "executions: [" + ex2.join(" | ") + "]");

  gs.sides.P.coins = 10;
  tick(gs);
  const ex3 = executions(gs);
  check("10 more: the pod seed executes last — strict FIFO order held end to end",
    ex3.length === 3 && ex3[2]!.includes("Pod Shooter") && gs.sides.P.orderQueue.length === 0,
    "executions: [" + ex3.join(" | ") + "]");
}

/* ---------- 2. reorder changes execution order ---------- */
{
  const gs = setup(0);
  enqueueAnimalOrder(gs, "P", "chicken", {});
  enqueueSeedOrder(gs, "P", "snapper", 8, 3);
  moveQueuedOrder(gs, "P", 1, -1); // seed to the top
  const head = gs.sides.P.orderQueue[0]!;
  gs.sides.P.coins = 10;
  tick(gs);
  const ex = executions(gs);
  check("reorder: seed moved above the chicken executes first on 10 coins",
    head.kind === "seed" && ex.length === 1 && ex[0]!.includes("Snapper") && gs.sides.P.animals.length === 0,
    "head after move: " + describeOrder(head) + ", executions: [" + ex.join(" | ") + "]");
}

/* ---------- 3. an occupied tile blocks the head — and everything behind it ---------- */
{
  const gs = setup(0);
  enqueueSeedOrder(gs, "P", "snapper", 7, 3);
  enqueueAnimalOrder(gs, "P", "chicken", {});
  // By execution time the tile is occupied (an enemy plant landed
  // there). The tile is row 7, two rows clear of the barn: on the
  // 11-row board the old row-8 tile sits inside the farmer's
  // barn-defense radius, and he simply kills the occupying plant
  // and unblocks the queue — correct behavior, wrong fixture.
  addPlant(gs, "E", "pod", 7, 3);
  gs.sides.P.coins = 100; // rich — affordability is not the blocker
  for (let i = 0; i < 5; i++) tick(gs);
  const reason = orderBlockReason(gs, "P", gs.sides.P.orderQueue[0]!);
  check("occupied head tile: nothing executes despite 100 coins — the chicken waits too",
    executions(gs).length === 0 && gs.sides.P.orderQueue.length === 2 && gs.sides.P.animals.length === 0 &&
      !!reason && reason.includes("occupied"),
    "executions " + executions(gs).length + ", queue " + gs.sides.P.orderQueue.length + ", head waits: " + reason);
  removeQueuedOrder(gs, "P", 0);
  tick(gs);
  check("blocked order removed: the chicken behind it executes at once",
    executions(gs).length === 1 && gs.sides.P.animals.length === 1 && gs.sides.P.orderQueue.length === 0,
    "executions: [" + executions(gs).join(" | ") + "]");
}

/* ---------- 4. the queue persists in the saved game ---------- */
{
  const gs = setup(0);
  enqueueSeedOrder(gs, "P", "bramble", 9, 2);
  enqueueAnimalOrder(gs, "P", "goat", { path: ["9,3", "8,3"], attackMode: "onarrival" });
  const back = parseGame(serializeGame(gs));
  const q = back?.sides.P.orderQueue ?? [];
  // NO DESTINATION FLAG ANY MORE (the player's cleanup, 2026-12-05):
  // the spawn-time destination choice is deleted — after its route
  // every animal continues to the enemy barn — so a queued animal
  // order carries route + behavior only, and a pre-cleanup save's
  // stored flag is dropped by the sanitizer, never resurrected.
  check("persistence: queue survives serialize/parse with order and routes intact — and no destination flag on the animal order",
    q.length === 2 && q[0]!.kind === "seed" &&
      q[1]!.kind === "animal" && q[1].species === "goat" && q[1].path.length === 2 &&
      q[1].attackMode === "onarrival" && !("goToBarn" in q[1]),
    "round-tripped queue: " + q.map(describeOrder).join(" | "));
}

/* ---------- 5. RETIRED: player-side automation never appends ---------- */
{
  // Seed Attack enabled, rich bank, empty queue: the retired
  // automation used to append a pressure chicken here. Now NOTHING
  // is ever appended — the queue is exclusively the player's, and
  // the tactic's progress line reads as advice only. (The tactic
  // still plays for the OPPONENT through its driver — sim/hunter.ts
  // pins that; this section pins the player's side of the line.)
  const gs = setup(100);
  setBarnRules(gs, "P", { seedHunter: { enabled: true } }, false);
  for (let i = 0; i < 6; i++) tick(gs);
  check("retired automation: Seed Attack ON + 100 coins + 6 ticks — the queue stays empty, nothing launches, nothing is spent by anyone but the player",
    gs.sides.P.orderQueue.length === 0 && gs.sides.P.animals.length === 0 &&
      !gs.log.some((e) => e.text.includes("Seed Attack pressure")) &&
      seedAttackProgress(gs).includes("advice only"),
    "queue " + gs.sides.P.orderQueue.length + ", animals " + gs.sides.P.animals.length +
      ", progress: " + seedAttackProgress(gs));
}
{
  // THE SETTINGS FOLD survives the retirement: pre-retirement
  // settings with the old Chicken Spam auto-queue switched ON (and
  // Seed Attack off) still fold into Seed Attack on read — the
  // tactic ends up enabled, the legacy flag cleared — so a stored
  // "spam chickens" intent is read as Seed Attack from now on.
  // What changed is only WHO acts on it: the opponent's drivers,
  // never the player's queue.
  const gs = setup(45);
  setBarnRules(gs, "P", {
    autoQueue: { enabled: true, species: "chicken", routePreset: "bottom", behavior: "enroute" },
    seedHunter: { enabled: false },
  }, false);
  const folded = gs.sides.P.rules.seedHunter.enabled && !gs.sides.P.rules.autoQueue.enabled;
  tick(gs);
  check("migration: a legacy auto-queue setting folds into Seed Attack on read — and still nothing auto-launches for the player",
    folded && gs.sides.P.animals.length === 0 && gs.sides.P.orderQueue.length === 0,
    "seedHunter enabled: " + gs.sides.P.rules.seedHunter.enabled +
      ", autoQueue enabled: " + gs.sides.P.rules.autoQueue.enabled);
}

/* ---------- 6. queued upgrades: a purchase is an order — and a savings target ---------- */
{
  // The player's exact scenario: [seed, Pump upgrade, chicken] with
  // insufficient coins. The seed executes; the upgrade waits at the
  // head pooling coins while the chicken behind it does NOT execute;
  // the upgrade fires the tick the coins suffice.
  const gs = setup(0);
  enqueueSeedOrder(gs, "P", "snapper", 8, 3);
  enqueueUpgradeOrder(gs, "P", "pump");
  enqueueAnimalOrder(gs, "P", "chicken", {});
  check("upgrade queues like any order: [seed, Pump Lv+1, chicken] all wait at 0 coins",
    gs.sides.P.orderQueue.length === 3 && gs.sides.P.orderQueue[1]!.kind === "upgrade" &&
      describeOrder(gs.sides.P.orderQueue[1]!, gs.sides.P).includes("Pump Lv+1"),
    "queue: " + gs.sides.P.orderQueue.map((o) => describeOrder(o, gs.sides.P)).join(" | "));

  gs.sides.P.coins = 10; // the seed's price exactly
  tick(gs);
  check("10 coins: the seed executes; the Pump upgrade becomes the head and waits",
    executions(gs).length === 1 && gs.sides.P.orderQueue.length === 2 &&
      gs.sides.P.orderQueue[0]!.kind === "upgrade" && gs.sides.P.upg.pump === 0,
    "executions: [" + executions(gs).join(" | ") + "], pump Lv " + gs.sides.P.upg.pump);

  gs.sides.P.coins = 39; // one short of the Pump (🪙 40)
  tick(gs);
  check("39 coins: the upgrade still waits at the head — and the chicken behind it does NOT execute",
    executions(gs).length === 1 && gs.sides.P.animals.length === 0 && gs.sides.P.upg.pump === 0 &&
      gs.sides.P.orderQueue.length === 2,
    "executions " + executions(gs).length + ", animals " + gs.sides.P.animals.length + ", pump Lv " + gs.sides.P.upg.pump);

  gs.sides.P.coins = 40; // the Pump's price, exactly
  tick(gs);
  check("40 coins: the upgrade fires the tick the coins suffice (Pump Lv 1 bought, 🪙 40 charged)",
    gs.sides.P.upg.pump === 1 && executions(gs).some((t) => t.includes("Pump")) &&
      gs.sides.P.orderQueue.length === 1 && gs.sides.P.animals.length === 0,
    "pump Lv " + gs.sides.P.upg.pump + ", executions: [" + executions(gs).join(" | ") + "]");

  gs.sides.P.coins = 30;
  tick(gs);
  check("30 more: the chicken behind the upgrade finally executes — FIFO held end to end",
    gs.sides.P.animals.length === 1 && gs.sides.P.orderQueue.length === 0,
    "animals " + gs.sides.P.animals.length + ", queue " + gs.sides.P.orderQueue.length);
}
{
  // Execution-time pricing: two queued Pumps buy Lv+1 at 🪙 40 and
  // then Lv+2 at its own (higher) price — never the queue-time one.
  const gs = setup(0);
  enqueueUpgradeOrder(gs, "P", "pump");
  enqueueUpgradeOrder(gs, "P", "pump");
  gs.sides.P.coins = 40;
  tick(gs);
  const afterFirst = gs.sides.P.upg.pump === 1 && gs.sides.P.orderQueue.length === 1;
  gs.sides.P.coins = 65; // Lv+2 costs 🪙 65 (40 × 1.67, rounded) — 40 would NOT cover it
  tick(gs);
  check("execution-time pricing: the second queued Pump buys Lv+1→2 at 🪙 65, not the queue-time 🪙 40",
    afterFirst && gs.sides.P.upg.pump === 2 && gs.sides.P.orderQueue.length === 0,
    "pump Lv " + gs.sides.P.upg.pump + ", queue " + gs.sides.P.orderQueue.length);
}
{
  // THE SAVINGS TARGET: with a Pump upgrade queued and unaffordable,
  // the intent strip pools for the Pump — and that is ALL that
  // happens automatically. Under the retired automation this check
  // also proved Seed Attack held its spends for the target; now
  // there are no auto-spends to hold, and the check pins the
  // stronger permanent form: 12 ticks under the target, zero
  // animals, zero tactic log lines, the upgrade still queued.
  const gs = setup(0);
  enqueueUpgradeOrder(gs, "P", "pump");
  setBarnRules(gs, "P", { seedHunter: { enabled: true } }, false);
  for (let i = 0; i < 12; i++) {
    gs.sides.P.coins = 25; // drip: the pool hovers below the 🪙 40 target
    tick(gs);
  }
  const intent = currentIntent(gs);
  check("savings target: 12 ticks under the target — the intent pools for the Pump and nothing auto-spends, ever",
    gs.sides.P.animals.length === 0 && gs.sides.P.upg.pump === 0 &&
      !gs.log.some((e) => e.text.includes("Seed Attack")) &&
      intent?.label === "Pump upgrade (queued)" && intent?.target === 40,
    "animals " + gs.sides.P.animals.length + ", intent: " + JSON.stringify(intent));
  gs.sides.P.coins = 40;
  tick(gs);
  check("target covered: the Pump buys the tick the coins suffice — and the pool's freedom changes nothing (no tactic spends)",
    gs.sides.P.upg.pump === 1 && gs.sides.P.animals.length === 0 && gs.sides.P.orderQueue.length === 0,
    "pump Lv " + gs.sides.P.upg.pump + ", animals: " + gs.sides.P.animals.length);
}
/* ---------- 7. AUTOPLAY RETIRED: the permanent form of the old toggle checks ---------- */
{
  // Every tactic READY (Seed Attack switched on by the keeper), a
  // rich bank, and hunt-worthy enemy plantings standing: 30 ticks
  // produce ZERO auto-spends — no orders, no animals, no coins
  // spent. The queue is exclusively the player's. The tactic still
  // advises: its progress line says what it WOULD do. (This is the
  // old "autoplay OFF (default)" check with the toggle deleted —
  // there is no ON state left to flip to.)
  const gs = setup(100);
  setBarnRules(gs, "P", { seedHunter: { enabled: true } }, false);
  // Three clustered GROWING plantings — a live Pig hunt if anything
  // were allowed to act. They stand on the grass rows (7–8): on the
  // canonical 11-row map rows 4–6 are the fertile band, where the
  // same plantings mature in ~50 ticks and Seed Attack correctly
  // answers with a Chicken instead (nothing slow arrives in time) —
  // the retirement is what this check is about, so the fixture
  // keeps the plantings on normal-growth ground.
  for (const [r, c] of [[7, 0], [7, 1], [8, 1]] as const) {
    addPlant(gs, "E", "coin", r, c);
    const p = gs.sides.E.plants[key(r, c)]!;
    p.age = 0;
    p.hp = 30;
    p.maxHp = 30;
  }
  const coinsBefore = gs.sides.P.coins;
  for (let i = 0; i < 30; i++) tick(gs);
  const progress = seedAttackProgress(gs);
  check("retired: ready tactics + rich bank + live targets — zero auto-spends in 30 ticks, permanently",
    gs.sides.P.orderQueue.length === 0 && gs.sides.P.animals.length === 0 &&
      gs.sides.P.coins >= coinsBefore && currentIntent(gs) === null &&
      progress.includes("advice only"),
    "queue " + gs.sides.P.orderQueue.length + ", animals " + gs.sides.P.animals.length +
      ", coins " + Math.floor(gs.sides.P.coins) + ", intent: " + JSON.stringify(currentIntent(gs)) +
      ", progress: " + progress);
}
{
  // A save carrying the retired autoControl blob (even with
  // autoplay switched ON in it) parses cleanly and the blob is
  // ignored: the loaded match auto-spends nothing.
  const gs = setup(50);
  const raw = JSON.parse(serializeGame(gs)) as Record<string, unknown>;
  raw.autoControl = { autoplay: true, holdAll: false, seedAttackPaused: false };
  const loaded = parseGame(JSON.stringify(raw));
  let ok = !!loaded;
  if (loaded) {
    setBarnRules(loaded, "P", { seedHunter: { enabled: true } }, false);
    loaded.sides.P.coins = 100;
    for (let i = 0; i < 6; i++) tick(loaded);
    ok = loaded.sides.P.animals.length === 0 && loaded.sides.P.orderQueue.length === 0;
  }
  check("retired: a legacy save with autoplay ON in its blob loads — and auto-spends nothing",
    ok,
    loaded ? "animals " + loaded.sides.P.animals.length + ", queue " + loaded.sides.P.orderQueue.length : "parse failed");
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
