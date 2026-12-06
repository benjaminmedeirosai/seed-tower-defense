// The shared STRATEGY LIBRARY for Seed Tower Defense.
//
// Everything in the game that "plays itself" is composed from this one
// library — there is no invisible, hardcoded AI anywhere:
//
//   DOCTRINE — always-on laws every loadout obeys. Not actions; they
//     are never swapped out mid-game. (Farmer policy has its own post —
//     the Barn Rules; doctrine here governs deploys and launches.)
//   TACTICS — small, reusable, condition-gated behaviors. A TRIGGER
//     tactic decides whether to act (trigger → action); a MODIFIER
//     tactic changes how other tactics act. Each tactic carries DIALS:
//     the display values shown in the Strategies view, plus the
//     machine-readable `params` the engine actually reads — the words
//     and the behavior cannot drift apart. Each tactic also sits in an
//     ASPECT group (what part of the game it plays — Spawning, nested
//     by purpose; Opponent play) with a subgroup, and declares its
//     SPEND: what one activation costs and any RESERVE it holds back,
//     so what competes for the same coin pool is visible, not implied.
//   LOADOUTS — what you field: an OPENING (a literal build order), a
//     loadout of tactics BY REFERENCE with their dials set, and
//     TRANSITIONS between phases. A loadout never copies a tactic;
//     improve the tactic once and every loadout fielding it improves.
//
// The same objects serve all three consumers:
//   - the live game: the opponent fields the loadout picked for the
//     match at start (the Baseline by default — see
//     OPPONENT_LOADOUT_ID; the match state stores the pick), and the
//     player's own automation IS the Seed Attack tactic (hunts plus
//     its pressure mode), switched through the barn-keeper settings;
//   - the in-game Strategies view (Doctrine / Tactics / Loadouts);
//   - the sim harness (sim/matchups.ts), whose registry entries ARE
//     these loadout objects with a driver attached.
//
// This module is pure data — it imports nothing — so the engine, the
// UI, and the sims can all read it without a cycle.

export type TacticKind = "trigger" | "modifier";

/** The aspect groups tactics nest under in the Strategies view — what
 *  part of the game the tactic plays. Spawning nests further, by
 *  purpose (pressure / hunting / punishment / routing). */
export type AspectId = "spawning" | "opponent" | "planting" | "defense";

export interface AspectDef {
  id: AspectId;
  icon: string;
  name: string;
  /** One line: what this aspect covers. */
  line: string;
}

export const ASPECTS: AspectDef[] = [
  {
    id: "spawning",
    icon: "🥚",
    name: "Spawning",
    line: "Animals sent out, grouped by what they're for — pressure, hunting, punishment — plus the routing that shapes every trip.",
  },
  {
    id: "opponent",
    icon: "🤖",
    name: "Opponent play",
    line: "How the other side decides its moves — the tactics the opponent's loadout fields.",
  },
  {
    id: "planting",
    icon: "🌻",
    name: "Planting",
    line: "Where plantings go — the formula that chooses the plot, weighing the soil against the farmer's travel.",
  },
  {
    id: "defense",
    icon: "🛡️",
    name: "Defense",
    line: "Planting and answering while under attack — what may be planted into contested ground, and what must be held instead.",
  },
];

export const ASPECTS_BY_ID: Record<string, AspectDef> = Object.fromEntries(
  ASPECTS.map((a) => [a.id, a]),
);

/** What one activation of a tactic spends, and what it holds back.
 *  Declared here so the Strategies view shows the real competition
 *  for the coin pool: the engine's evaluation order and the reserves
 *  it keeps are these numbers, not private constants. */
export interface TacticSpend {
  /** Coins one activation spends, when the price is a single fixed
   *  number; null when the price varies (a copied action, a keeper-set
   *  species) — `costLabel` then carries the prices in words. 0 means
   *  the tactic spends nothing itself. */
  cost: number | null;
  /** What one activation spends, in words, prices included. */
  costLabel: string;
  /** Coins this tactic deliberately holds back while it is active
   *  (0 = it holds nothing back). */
  reserve: number;
  /** Why the reserve is held. Present whenever `reserve` > 0. */
  reserveWhy?: string;
}

export interface TacticDial {
  label: string;
  value: string;
}

export interface TacticDef {
  id: string;
  icon: string;
  name: string;
  kind: TacticKind;
  /** The aspect group this tactic nests under. */
  aspect: AspectId;
  /** The subgroup inside the aspect (under Spawning: the purpose). */
  subgroup: string;
  /** One sentence: what it does, in the player's words. */
  line: string;
  /** PROVENANCE: for an entry born from one of the player's
   *  live-play scenario reports — what happened in his game, what
   *  he said needed to happen, dated, in his plain English. Shown
   *  in the Strategies view on the entry's detail. */
  bornFrom?: string;
  /** What one activation costs, and any reserve it maintains. */
  spend: TacticSpend;
  /** The dials, as displayed. `params` below is the same information
   *  in the form the engine reads. */
  dials: TacticDial[];
  /** Machine-readable dial values. The engine reads its numbers from
   *  here, never from a private constant, so the library IS the
   *  behavior. */
  params: Record<string, number>;
}

export interface DoctrineEntry {
  id: string;
  icon: string;
  name: string;
  /** The law, stated once, in one sentence. */
  line: string;
  /** PROVENANCE: for an entry born from one of the player's
   *  live-play scenario reports — what happened in his game, what
   *  he said needed to happen, dated, in his plain English. Shown
   *  in the Strategies view on the entry's detail. */
  bornFrom?: string;
}

export interface LoadoutTacticRef {
  /** A tactic id from TACTICS — by reference, never a copy. */
  tactic: string;
  /** How this loadout sets the tactic's dials differently, in words. */
  note?: string;
  /** Machine-readable dial overrides (the sim harness reads these). */
  dials?: Record<string, number>;
  /** A reserve this loadout holds back FOR this tactic, beyond the
   *  tactic's own declared reserve — coins kept in the bank so the
   *  tactic can fire the moment its trigger lands, and what the
   *  loadout therefore buys only out of the coins above it. */
  reserve?: { coins: number; why: string };
}

/** The aspect a loadout as a whole plays — its identity at a glance. */
export type LoadoutAspectId = "economy" | "spawning" | "opponent";

export const LOADOUT_ASPECTS: Record<LoadoutAspectId, { icon: string; name: string }> = {
  economy: { icon: "🌻", name: "Economy" },
  spawning: { icon: "🥚", name: "Spawning" },
  opponent: { icon: "🤖", name: "Opponent play" },
};

export interface LoadoutDef {
  id: string;
  icon: string;
  name: string;
  /** The aspect this loadout as a whole plays. */
  aspect: LoadoutAspectId;
  /** One sentence: what fielding this loadout means. */
  line: string;
  /** The literal build order the loadout opens with. */
  opening: string[];
  /** The tactic loadout, by reference. The ORDER is the spend order:
   *  tactics are evaluated — and get to spend from the one coin pool —
   *  in the order they are listed here. */
  tactics: LoadoutTacticRef[];
  /** Phase changes inside the loadout, in words. */
  transitions: string[];
  /** Doctrine entries (by id) this loadout explicitly plays under. */
  doctrine: string[];
  /** How this loadout's spenders compete for the one coin pool, in
   *  one or two plain sentences — who spends first, what any reserve
   *  protects, and what can therefore starve. */
  spendNote: string;
  /** This loadout's measured strength in the LAB TOURNAMENT — its
   *  W–L–U record across the round-robin and a plain strength
   *  read — transcribed from the latest sim/lab.ts run, the same
   *  numbers the LAB REPORT below narrates (kept current whenever
   *  the lab re-runs). The new-match opponent picker shows it so
   *  the player can deliberately pick a strong or a weak opponent
   *  to probe what's happening. */
  lab: { w: number; l: number; u: number; strength: string };
}

/* ============================== DOCTRINE ============================== */

export const DOCTRINE: DoctrineEntry[] = [
  {
    id: "watering-range",
    icon: "🌱",
    name: "Watering range",
    line: "Never plant beyond the farmer's watering range — nothing goes down farther from the barn than he can keep watered (5 tiles), because a plant he can't reach in time is already lost.",
  },
  {
    id: "roi-gate",
    icon: "💰",
    name: "ROI gate",
    line: "No animal launches unless what it can reach is worth at least what the animal costs — a launch that can't pay for itself is money thrown away.",
  },
  {
    id: "spend-promptly",
    icon: "🪙",
    name: "Spend promptly",
    line: "Spend promptly — idle coins earn nothing — unless a tactic's reserve is active.",
  },
  {
    id: "economy-placement",
    icon: "🌻",
    name: "Economy placement",
    bornFrom: "Born from his scenario of 2026-12-05: a sunflower farm tucked in the back corner — the spots flanking the barn — must be counterable, or corner-farming becomes the automatic opener. He set the terms: a chicken rush should close those flowers out before they pay back; if the same spots held weapons instead, the rushers should die. The corner farm is now a standing lab scenario (sim/corner-farm.ts), and what a flank plot is worth is measured there, not assumed.",
    line: "Coinflowers are planted on the plot the Plot Selection tactic's adopted formula chooses — Soil First: fertile plots before normal grass before arid, nearest first inside a soil, anywhere inside watering range. Measured (sim/plot-selection.ts, one-sided economy under an honest farmer — seed-fetch trips counted, 25% of his time reserved for repair/defense, drop-level exposure instrumented): no distance inside watering range makes a plain plot beat a fertile one — far gardens do live at lower drop levels (the farthest spends more mature time at 2 drops than at 3, mean efficiency 88% vs 97% beside the barn), but that costs about a third of the ×1.3 soil bonus, not all of it, because the pump's water supply binds before the farmer's legs do — and an arid plot (same water, ×0.7 the coins) is planted only when nothing better in range is free. If no spot qualifies, the planting side chooses a different plant or holds.",
  },
  {
    id: "planting-capacity",
    icon: "💧",
    name: "Planting capacity",
    line: "Never plant more than the farmer can water: a garden's steady drink — living plants plus queued seeds, counted at mature rates (a Coinflower drinks 2 attack-plant units, a Snapper or Pod 1, a Bramble ½) — stays under the watering capacity at the new plant's distance, which is the pump's supply (12 units at base) or what one farmer can deliver that far out (12 at ~3 tiles, 11 at ~5, 10 at ~7), whichever is smaller. A planting that would exceed it is held, not planted.",
  },
  {
    id: "punish-window",
    icon: "🎯",
    name: "Punish window",
    bornFrom: "Born from his game of 2026-12-05: he faced the money-hoarder loadout and wrecked it — in 537 ticks it launched ZERO animals, because its gates all looked at its own state (build order unfinished, reserve never held, hunt window blind to mature plants) while his clustered flowers stood exposed from about tick 219. His verdict: an economy that can't counter-punch isn't playing the long game. So the window is now checked before planting at any build stage.",
    line: "Every loadout — economy builds included — checks the punish window before it plants, whatever stage its own build is at. When the opponent's revealed board offers a target worth more than the animal — a cluster of 3+ mature Coinflowers for a Pig, or a hunt window of growing plantings worth the standard gate — the coins pool for that animal first: planting never spends the animal's price while a window stands open (it plants only from the surplus above it), and a side under pressure with the price in hand answers with the animal, not another replant. Unspent coins while a punish window is open are waste, and 'not ready yet' is not a defense.",
  },
  {
    id: "contested-ground",
    icon: "🚫",
    name: "Contested ground",
    line: "Never plant what will be eaten before it matures and has no defensive value — every planting path obeys this floor, against animals chewing a row (the first clause) and against a static plant line farming one (the second clause: no planting into a firing solution it cannot survive, and a line that farms two plantings is answered by an animal strike at the line itself). The Contested Ground tactic (Defense) works out the one legitimate exception to the first clause: a Bramble that matures before the attacker reaches it and whose thorns change the fight.",
  },
  {
    id: "forecast-gate",
    icon: "🔮",
    name: "Forecast Gate",
    bornFrom: "Born from Game 13 (2026-12-05): Long Garden fed a three-Pod line more than ten plantings in 150 ticks because the contested-ground floor only watched animals. His generalization, which this doctrine is: don't hand-code the prohibition — price the decision. Any planting a static check can't clear is forecast before it is committed, and a clearly losing forecast is refused whoever proposed it.",
    line: "Every AI planting that static checks cannot clear outright is priced before it is committed: the match is cloned twice, the action is applied in one clone and nothing in the other, both are stepped 20 ticks with pinned luck, and the delta — coins spent, own assets lost or gained, damage dealt to the enemy — decides. A clearly net-negative forecast (a seed dead inside the window, its price gone, nothing dealt back) is rejected and the coins are held for the next-best action: relocate the planting, or save toward an animal. The static rules stay underneath as the fast path — the union of mature enemy footprints marks the coverage, the survival computation refuses what plainly cannot live — and the forecast is the arbiter at the boundary: a seed that matures just in time, a screen drawing fire, a Bramble at the line's edge whose trade is positive. The mechanism is shaped for every AI action, launches included; today it enforces plantings, and the lab's forecast-vs-actual audit prices the rest continuously.",
  },
];

export const DOCTRINE_BY_ID: Record<string, DoctrineEntry> = Object.fromEntries(
  DOCTRINE.map((d) => [d.id, d]),
);

/* ============================== TACTICS ============================== */

export const TACTICS: TacticDef[] = [
  {
    id: "mirror-opponent",
    icon: "🪞",
    name: "Mirror Opponent",
    kind: "trigger",
    aspect: "opponent",
    subgroup: "Response — answers the other side's moves",
    line: "Copies about half of the other side's recent actions — plantings, launches, upgrades, even its bell rule — flipped to its own side of the board, a few ticks later.",
    bornFrom: "Born from his game of 2026-12-05, reported as 'the AI is not even playing': against the Baseline his log showed the opponent took exactly TWO actions in 104 ticks — an improvised Pump upgrade at tick 7 ate 🪙 40 of its 45 starting coins, and one seed at tick 26. One of the silence's three causes lived here: a mirror copy that came due while the side was broke was discarded permanently instead of waiting for the refill. Copies are now held up to 60 ticks until affordable.",
    spend: {
      cost: null,
      costLabel: "the copied action's price (🪙 10 a seed · 🪙 30–50 an animal · the upgrade's price)",
      reserve: 0,
    },
    dials: [
      { label: "Copy chance", value: "50% of the opponent's actions" },
      { label: "Delay", value: "4–8 ticks after the original" },
      { label: "Can't afford a copy yet", value: "the copy is held and retried for up to 60 ticks until the coins are there — never silently dropped for poverty; only a copy the board itself refuses (zones full, past planting capacity) is spent" },
      { label: "Coinflowers", value: "a copied Coinflower lands on the Plot Selection formula's best free plot by its own barn (Soil First — fertile before grass before arid, anywhere inside watering range) — never on the raw mirrored tile when that tile is not an economy spot; if no spot is free, the copy is held" },
    ],
    params: { chance: 0.5, delayBase: 4, delaySpan: 5, holdTicks: 60 },
  },
  {
    id: "improvisation",
    icon: "🎲",
    name: "Improvisation",
    kind: "trigger",
    aspect: "opponent",
    subgroup: "Own initiative — acts without being asked",
    line: "Every few ticks, takes a random legal action of its own — plant in its own half, launch an animal, buy an upgrade, or change its watering policy.",
    bornFrom: "Born from his game of 2026-12-05, reported as 'the AI is not even playing': the Baseline took two actions in 104 ticks and then went silent. Two of the three causes lived here: it bought a 🪙 40 Pump upgrade out of a 🪙 45 purse before planting a single seed (no surplus guard), and once poor it kept rolling its action mix over animals and upgrades it could not pay for, burning its checks on nothing. The mix now rolls only over actions it can currently pay for, and upgrades come from surplus only — a seed's 🪙 10 always stays in hand.",
    spend: {
      cost: null,
      costLabel: "one action's price (🪙 10 a seed · 🪙 30–50 an animal · an upgrade's price)",
      reserve: 0,
    },
    dials: [
      { label: "Checks", value: "every 7 ticks" },
      { label: "Acts on", value: "50% of checks" },
      { label: "Mix", value: "plant 42% · animal 36% · upgrade 12% · policy 10% — rolled over the kinds it can currently pay for, so a check is never burned on a price outside the purse (policy is always payable, so a check can always act)" },
      { label: "Upgrades", value: "bought from surplus only — the price must leave a seed's 🪙 10 in hand, so an upgrade can never starve the planting and launching that come after it" },
      { label: "Coinflowers", value: "planted only in Economy Placement spots, on the plot the Plot Selection formula chooses (Soil First); if no spot is free it plants a different plant instead" },
    ],
    params: { period: 7, chance: 0.5, plantCut: 0.42, animalCut: 0.78, upgradeCut: 0.9 },
  },
  {
    id: "seed-attack",
    icon: "🎯",
    name: "Seed Attack",
    kind: "trigger",
    aspect: "spawning",
    subgroup: "Hunting — eats new plantings · Pressure — the standing stream",
    line: "When new enemy plantings can be reached before they grow up, sends ONE hunter at them — the species is chosen for the job — held back unless the ROI gate, the timing, and a safe route all pass. And when no hunt claims the coins, its pressure mode keeps a Chicken flowing at the enemy barn instead — the pressure the retired Chicken Spam used to provide, inside the tactic that strictly dominates it.",
    bornFrom: "Born from a live game reviewed on 2026-12-05: at tick 307 a barn-bound pressure Chicken launched with coins a live hunt was about to need — the launch ate the savings the hunt was pooling, and the hunt never fired. His ruling became the spend ranking this tactic now obeys: a queued upgrade outranks the tactic, a live hunt (or pooling for its hunter) outranks pressure, and pressure spends only what neither claims.",
    spend: {
      cost: null,
      costLabel: "one launch: a hunter picked by the chooser (🪙 30 chicken · 🪙 40 goat · 🪙 50 pig), or a 🪙 30 Chicken in pressure mode",
      reserve: 0,
    },
    dials: [
      { label: "Chooser", value: "spread-out plantings → 🐔 Chicken · clustered (one frontal slam row covers two or more) → 🐖 Pig, decided early because the Pig is slow · far off or nearly grown → 🐐 Goat, the fastest animal" },
      { label: "Pig approach", value: "for a cluster the Pig takes a stance, not a plant-by-plant walk: a reachable tile AND a facing whose frontal slam row (the three tiles in front of it) covers the most plantings at once, preferring a row that also overlaps the enemy barn — so one slam takes the cluster together and the Pig is already facing the barn when they fall" },
      { label: "Budget", value: "if the chosen hunter isn't affordable, gold is saved for it (the evaluation reports it as the savings target) — unless gold is more than 🪙 10 short and a Chicken can do a passing job now, in which case the Chicken goes and settles" },
      { label: "Gate", value: "reachable plantings worth at least 🪙 30 (the ROI gate)" },
      { label: "Window", value: "the hunter must arrive while targets are still growing — seeds, sprouts or buds; nothing is hunted once it matures" },
      { label: "Pressure", value: "when no hunt is live and none is being saved for, a Chicken launches whenever one is affordable and none is already waiting — down the bottom lane, or routed over growing enemy plantings where a safe route allows. THIS is where 'spam chickens' lives now: Chicken Spam was retired as a separate tactic because Seed Attack already chooses the Chicken when the Chicken is right, and its pressure mode covers what the spam was for" },
      { label: "Priority", value: "inside the tactic, the hunt outranks pressure: while a hunt is live or pooling for its hunter, pressure holds its coins. A queued upgrade's savings target outranks the whole tactic in turn" },
    ],
    // The gate as a number: reachable plantings must be worth at least
    // this much. The default IS the ROI gate (🪙 30); a loadout may
    // set the dial lower on purpose.
    params: { minValue: 30 },
  },
  {
    id: "garden-sweep",
    icon: "🧹",
    name: "Garden Sweep",
    kind: "trigger",
    aspect: "spawning",
    subgroup: "Sweeping — one animal, the whole garden row",
    line: "When the enemy's plantings line up in a row, one animal walks the row and eats the line — not a barn rush and not a seed hunt: a garden-clearing pass, flown early, while the garden is still the enemy's whole economy.",
    bornFrom: "Born from the player's own live game against Long Garden (2026-12-05), read from its match log and state by the lab: his Chicken launched at tick 90 on a long route through the garden's planting row and ate SEVEN plantings in one trip — sprouts, buds, two mature flowers, and two replants the AI fed it mid-rampage — then bit the barn before the defending farmer finally killed it at the barn door (tick 173). 🪙 30 spent, 🪙 70 of plantings destroyed, and his own garden expanded behind its screen the whole time. A Pig on a perimeter route (west edge, across the garden row, in to the barn) was already in the air as the second wave when the log ends.",
    spend: {
      cost: null,
      costLabel: "one launch at a time: a 🪙 30 Chicken for the sweep, a 🪙 50 Pig for the perimeter wave",
      reserve: 0,
    },
    dials: [
      { label: "Trigger", value: "the enemy's densest planting row holds at least 3 plantings (any age — the sweep is age-blind; plantings in a row are observable even while their species are still mystery) and no animal of mine is out" },
      { label: "The route", value: "approach the row, then traverse its densest three columns from the row beside it, barn-bound afterwards — en-route engagement and the loose continuation carry the animal down the rest of the line, as his did" },
      { label: "Second wave", value: "once a sweep has flown, the Pig takes the perimeter: up the west edge, across the garden row (trampling the line), and in to the barn — then the cycle repeats, one animal out at a time" },
      { label: "The discipline", value: "the economy never pauses for the attack: the garden block is built first, expansion continues between waves, and a wave launches only from a purse that already holds its price" },
    ],
    params: { rowSize: 3 },
  },
  {
    id: "safe-routing",
    icon: "🧭",
    name: "Safe Routing",
    kind: "modifier",
    aspect: "spawning",
    subgroup: "Routing — shapes every trip",
    line: "Shapes how animals travel: their path runs over the seedlings they are hunting and skirts every mature enemy plant's range and every enemy animal.",
    bornFrom: "Born from his sighting of 2026-12-05: he watched an animal move DIAGONALLY and called it what it is — cheating, in a game whose every distance rule is Manhattan (a diagonal step is √2 speed through a system balanced for 1). The hunt found three diagonal sources (the wander drift, the 8-directional route planner under-pricing travel, and straight-line render glides); movement is now orthogonal everywhere, routes are 4-directional, and a standing suite (sim/orthogonal.ts) asserts no unit ever changes both axes in one step.",
    spend: {
      cost: 0,
      costLabel: "nothing — it only shapes routes that other tactics pay for",
      reserve: 0,
    },
    dials: [{ label: "Applies to", value: "every routed launch in the loadout" }],
    params: {},
  },
  {
    id: "clump-punish",
    icon: "🐷",
    name: "Clump Punish",
    kind: "trigger",
    aspect: "spawning",
    subgroup: "Punishment — answers a grouped garden",
    line: "When enemy Coinflowers stand grouped together, sends a Pig to a stance facing the clump so its frontal slam row takes them together.",
    bornFrom: "Born from his report of 2026-12-05 — 'make sure the pig is actually doing a proper area of effect attack, because I don't think it is': he was right; the slam damaged either the plants or the barn, never both, and thorns killing the Pig mid-slam spared the rest. The slam was unified into one event, and later the same day he redesigned it outright: no radius — the Pig slams the three tiles IN FRONT of its facing, so orientation is a decision and this tactic's stance chooses position and facing together.",
    spend: {
      cost: 50,
      costLabel: "one Pig",
      reserve: 0,
    },
    dials: [
      { label: "Clump size", value: "3 or more grouped Coinflowers" },
      { label: "Animal", value: "Pig (🪙 50), one at a time" },
      { label: "Aim", value: "a stance in a clump flower's ring, facing it, whose frontal row covers the most of the clump (the barn in the row breaks ties); a strung-out clump with no two-for-one stance is worked from its middle flower" },
    ],
    params: { clumpSize: 3 },
  },
  {
    id: "plot-selection",
    icon: "🗺️",
    name: "Plot Selection",
    kind: "modifier",
    aspect: "planting",
    subgroup: "Economy planting — choosing the plot",
    line: "Chooses which plot a Coinflower takes, from every free plot inside watering range, by a FORMULA that weighs the tile's soil against the farmer's travel to reach it. The formulas were measured against each other in a one-sided economy sim (sim/plot-selection.ts) under an HONEST farmer — seed-fetch trips counted, a quarter of his time reserved for repair and defense, and every garden's drop-level exposure (how long its plants actually sit at 3 / 2 / 1 drops) instrumented; the adopted one is Soil First.",
    spend: {
      cost: 0,
      costLabel: "nothing — it only chooses the plot that other tactics' plantings pay for",
      reserve: 0,
    },
    dials: [
      { label: "Adopted formula", value: "SOIL FIRST — fertile plots before normal grass before arid; inside a soil, the nearest plot first. It won the measurement on the canonical layout (the only layout there is now — the map is one fixed set of bands), under both the old farmer and the honest one, so it is the formula every loadout's economy planting runs" },
      { label: "Nearest First (not adopted)", value: "distance only, soil breaks ties — the old hand heuristic. Measured over a 1500-tick one-sided economy under the honest farmer (Coinflowers only, base farmer, base pump), re-run 2026-12-05 on the gate board with uniform growth: 🪙 590 produced on the canonical layout against Soil First's 🪙 742 (−20%), planting 6 plain-grass plots — short trips cannot pay for plain soil when the band is in range" },
      { label: "Soil First (adopted)", value: "🪙 742 produced on the canonical layout under the honest farmer (re-measured 2026-12-05) — all 7 plantings fertile, standing in the middle band at Chebyshev 3–5 from the barn (the band's near edge is as close as fertile gets), average plot distance 4.6 tiles, zero thirst deaths. Its honest costs, both measured: the farmer walks ~3.6× farther than under Nearest First (648 vs 180 steps — the picket gate's detours are in that number now), and its garden lives LOWER — 80.6% of mature plant-time at a full 3 drops against Nearest First's 90.1% — and it wins by ~26% anyway, because the ×1.3 soil pays more than the lost efficiency costs" },
      { label: "The honest farmer", value: "the re-run's farmer does the whole job, not just watering: every planting is a seed-fetch trip he makes himself (1.9% of his time in the Soil First run), watering takes 34.1% and the returns from it 32.9%, and 25% of wall-clock time is barn duty — he is recalled home (a trip in hand is dropped, like the bell's drop rule) and held for repair/defense, realizing 31.0% idle/held in the Soil First run (88% of the duty windows fully held). The reserve is grounded in live loadout games, where seed+defend+repair measured 13–34% of a farmer's wall time, and it is the same 25% the watering model has always budgeted. Against the old all-field-time farmer on the same soil, honesty costs ~1.5% of production beside the barn and ~5% at the board's far edge — real, and nowhere near decisive" },
      { label: "Value per Trip (not adopted)", value: "the blend: score = soil multiplier ÷ (1 + distance ÷ exchange rate). Measured across the dial sweep under the honest farmer on the canonical bands (2026-12-05): at exchange 1.5–4 it produces 🪙 590 — Nearest First's number, all grass picks; the blend undervalues the band at low dial settings — and at exchange 6 it reaches 🪙 742, Soil First's number, by making exactly Soil First's picks (exchange 10 makes the same picks; 6 is where it first lands). A blend whose winning setting is 'act like Soil First' is not a better rule than Soil First" },
      { label: "Exchange rate dial", value: "6 — the measured convergence point, and it MOVED BACK: the dealt layouts needed 10 at this soil strength. On the canonical bands fertile is never closer than distance 3 and the grass in between is uniform, so distance overrules soil later in the blend and a lower rate already stops undervaluing the band. The guessed setting was ~2 (the 'fertile at distance 2 ≈ normal at distance 1' hypothesis); at 2 the blend produces 🪙 590, about a fifth less than Soil First" },
      { label: "The fertile threshold", value: "THERE IS ONE NOW — at the board's far edge, and it appeared the day fertile lost its growth-speed bonus (2026-12-05). Controlled gardens under the honest farmer (5 Coinflowers, one soil, one distance, 1500 ticks; the ladder steps over the gate row): fertile at distance 1 produces 🪙 514, at distance 5 🪙 581, at distance 6 🪙 487, and at distance 7 — past the watering range entirely — 🪙 236 with 2 thirst deaths, against a normal garden beside the barn at 🪙 395. Fertile wins through distance 6 (+23%) and loses at 7: with no 25-tick head start, the far garden pays full travel for a production-only edge, and delivery finally binds harder than the pump. The exposure table still says distance is paid in drop levels (fertile@1 lives at 89.4% full-reservoir time; fertile@5 at 71.0%) — the payment is real, and at the far edge it now exceeds the bonus. On the canonical map the question stays narrow in practice: fertile exists only at distances 3–5 inside watering range, all safely on the winning side, and the adopted formula's garden standing exactly there produces 🪙 742" },
      { label: "The growth bonus — REMOVED", value: "fertile's ×1.5 growth-speed bonus was removed at the player's call on 2026-12-05: seeds now mature in the same 75 ticks on every soil, and fertile's edge is the ×1.3 multiplier alone. The re-measurement shows what the bonus had been carrying: beside the barn, where both gardens run at identical efficiency, fertile now out-produces normal by exactly ×1.300 (🪙 514 vs 🪙 395) — the earlier ×1.325 reading's extra was the head start. Coinflower payback at full water moved ~161 → ~186 ticks on fertile (grass ~214 and arid ~284 unmoved). And the far garden lost its shield: the crossover the bonus kept off the board is at distance 7 now (see The fertile threshold). The flag this dial used to carry — 'the head start is distance-independent, so it props up far gardens most' — turned out to be load-bearing" },
      { label: "Arid — ever?", value: "Only when nothing better in range is free. An arid Coinflower drinks exactly the same water and eats exactly the same watering capacity as any other, for ×0.7 the coins: 🪙 277 against normal grass's 🪙 395 at the same distance 1 — the measured ratio is 0.70, the soil's own number. It is a strictly worse use of the resource that actually binds. (On the canonical map the arid tiles are exactly the two barn back rows.)" },
      { label: "Stress check", value: "at the pump's full capacity (6 Coinflowers = 12 units), a fertile garden at distance 5 still out-produces a normal garden at distance 1, 🪙 692 to 🪙 489, with zero thirst deaths (re-measured 2026-12-05) — and its exposure is the worst in the table (59.8% of mature time at 3 drops, mean efficiency 92.0%), which is exactly the point: even living that low, the ×1.3 soil out-earns plain grass beside the barn" },
    ],
    // formulaCode: 0 = Nearest First, 1 = Soil First (ADOPTED),
    // 2 = Value per Trip. exchangeRate is Value per Trip's dial —
    // its measured convergence point: 6 under the ±50% soil, 10 on
    // the dealt layouts at ×1.3, and 6 again on the canonical
    // bands (re-measured 2026-12-05 — see the dials above). At 6
    // and at 10 the blend makes Soil First's picks on this map;
    // the default records where convergence first lands.
    params: { formulaCode: 1, exchangeRate: 6 },
  },
  {
    id: "contested-ground",
    icon: "🛡️",
    name: "Contested Ground",
    kind: "trigger",
    aspect: "defense",
    subgroup: "Planting under attack — answer or hold",
    line: "When an enemy animal is actively wrecking a side's ground, that side's planting answers with a Bramble if the Bramble changes the fight — otherwise it holds its coins rather than reinforcing a lost row.",
    bornFrom: "Born from his live game of 2026-12-05: the enemy AI replanted a seed on the exact spot his Chicken had just cleared, with the Chicken still standing there — the seed was fed straight to the attacker. His sharper point came with it: two doomed flowers and a fresh seed in front of an unstoppable chicken is a lost-cause cluster, and delaying that chicken in the field can be actively bad, because the barn and the farmer are often the only things that will ever kill it — every seed it stops to eat postpones that kill.",
    spend: {
      cost: null,
      costLabel: "a Bramble seed (🪙 10) when the answer is planted; nothing when it holds",
      reserve: 0,
    },
    dials: [
      { label: "Trigger", value: "an enemy animal is actively working over the side's ground — it is eating a plant, or stands in bite reach of one — and a planting is proposed on the ground it is wrecking: that plant's cluster and the tiles around the fight" },
      { label: "The Bramble answer", value: "the one permitted plant into trouble: a Bramble that will MATURE before the attacker reaches its tile (the attacker still has the cluster's nearer plants to eat first) and whose thorns change the fight — over the bites the attacker needs to kill it, its thorns take at least a quarter of the attacker's current HP. A Bramble planted where it is eaten as a 30-HP seed is not an answer; its thorns never exist" },
      { label: "Everything else holds", value: "a planting that cannot survive to maturity under the attacker's attention is refused — flowers, shooters, anything without defensive value. The coins are saved or spent where they can matter; a lost-cause cluster is not reinforced" },
      { label: "The yardstick", value: "why delay is not value: letting the attacker through to the barn costs roughly 🪙 4 of repair by the time the farmer kills it (its bites land ~40 HP of barn damage at 🪙 1 per 10 HP), while feeding it a seed costs 🪙 10 AND delays that kill — so 'let it go' is usually the cheapest correct answer, and a planting that only delays is refused unless it beats that arithmetic, which a 🪙 10 seed buying time against a ~🪙 4 repair bill does not" },
      { label: "The floor", value: "the bare prohibition is also a doctrine (Contested Ground, in Doctrine above): never plant what will be eaten before it matures and has no defensive value. Tactic-less planting paths — the Baseline's mirror copies and improvisation — obey the floor even though they field no tactics; this tactic is the worked-out form, with the Bramble exception and the yardstick" },
      { label: "Second clause — the firing solution", value: "the same floor against a STATIC line (Game 13: a three-Pod line farmed Long Garden's planting row, ten-plus seeds shot down in 150 ticks): never plant on a tile inside a mature enemy shooter's footprint when the seed cannot survive to maturity under that fire — 30 HP against the covering plants' damage over the maturation climb, priced exactly, growing shooters included by the race (a seed planted now faces a growing shooter's fire for the shooter's current age in ticks). A tile where a plant just died to fire is refused until the firing plant is gone. Boundary cases the arithmetic can't price — a screen drawing the fire, a Bramble's trade — go to the Forecast Gate (Doctrine), which arbitrates by simulation, not by blanket rule" },
      { label: "The anti-line answer", value: "two seed losses to one standing line and the side stops feeding it: every coin pools for a coordinated animal strike at the LINE, not the barn — a Pig through a packed line, a Goat routed around the perimeter to eat along a strung-out one, paired Goats from both ends when the purse affords them; species and route by the Seed Attack chooser's logic. While the strike is being saved for, the loadout spends on nothing else" },
    ],
    // thornShare: the fraction of the attacker's current HP the
    // Bramble's lifetime thorn output must reach for the answer to
    // "change the fight". letThroughRepair: the ~🪙 cost of letting
    // an attacker through to the barn (the repair bill for the
    // bites it lands before the farmer kills it) — the yardstick
    // delay-buying plantings are priced against.
    params: { thornShare: 0.25, letThroughRepair: 4 },
  },
  {
    id: "barn-threat-evaluation",
    icon: "🧮",
    name: "Barn Threat Evaluation",
    kind: "trigger",
    aspect: "defense",
    subgroup: "The AI farmer — when to be home",
    line: "The AI farmer prices every field job against the barn: he goes only if the trip fits inside the return deadline and its value beats the damage the absence would absorb — and below 50 barn HP, nothing trades at all.",
    bornFrom: "Born from his live game of 2026-12-05: he spammed the enemy barn under 25% and the AI farmer kept planting seeds in the field. His formalization followed the same day: the farmer's comings and goings should be one evaluation — a threat score, a return deadline, and a trade priced at repair cost — not a pile of fixed thresholds.",
    spend: {
      cost: null,
      costLabel: "no coins of its own — it spends the farmer's TIME, and prices barn damage at repair cost (🪙 1 per 10 HP)",
      reserve: 0,
    },
    dials: [
      { label: "Threat score", value: "for each incoming enemy animal, an ETA to the barn: straight-line tiles to a biting position at its species' pace (routes are unknown, so the score assumes it is coming). The farmer's RETURN DEADLINE is the earliest ETA minus the time he needs to kill that animal — miss the deadline and the barn eats free hits while he is still travelling or still fighting" },
      { label: "The trade", value: "a field job is worth taking only if its value exceeds the barn damage absorbed while he is away, priced at repair cost — and he must still make the return deadline. Job values are the game's discrete prices: a wilting save is the plant's replacement (🪙 10, plus a Coinflower's production over the saved window), a top-up ~🪙 2 of restored efficiency, a seed run its species' expected value (Coinflower 8, Bramble 6, shooters 5). If value > damage-cost AND the trip fits the deadline, he goes; otherwise he stays — or, if he is already out when the deadline stops fitting, he is recalled" },
      { label: "Emergency — the limiting case", value: "below 50 barn HP the price of damage is effectively infinite, so nothing trades: repair is the farmer's only job besides fighting a marked barn-hitter. He drops everything, comes home, and repairs until the barn is out of the emergency zone" },
      { label: "Tier 2 (the dial)", value: "with the refinement on, an attacker's ETA is adjusted for the time it will spend fighting the plant it is currently chewing, and each deadline is weighted by that attacker's own kill time at the farmer's pitchfork rate. With it off, ETAs are raw distance and the kill time is a flat allowance" },
      { label: "Whom it binds", value: "AI farmers only — every loadout and the Baseline run this evaluation for their departures, their mid-job recalls, and the repair discipline's wilting exception. The player's farmer is never evaluated or moved by it; his barn rules are the ones he posts" },
    ],
    // emergencyHp: the barn HP below which the trade closes
    // entirely (the limiting case). repairPer10: the repair price
    // the trade values barn damage at — 🪙 1 per 10 HP. tier2: the
    // refinement dial (fight-adjusted ETAs, per-attacker kill
    // times) — on in the live engine.
    params: { emergencyHp: 50, repairPer10: 1, tier2: 1 },
  },
];

export const TACTICS_BY_ID: Record<string, TacticDef> = Object.fromEntries(
  TACTICS.map((t) => [t.id, t]),
);

/* ============================== PLAYS — THE PLAYBOOK ==============================
   A PLAY is a basketball play, not an opening (the player's
   framing, 2026-12-05): a named FORMATION — an ordered list of
   plantings on named tiles — that can be executed at ANY point
   in a match, and re-executed after the garden is wrecked and
   the ground is retaken. Running a play orders the steps that
   aren't already standing, in formation order: for the player
   they join his order queue (Strategies view → ▶ Run play); a
   loadout built on a play (Pod Rush, below) runs it through its
   driver. Steps are written in the PLAYER's orientation (row,
   column on the 11×8 board); the opponent's executor mirrors
   them. Formations are fixed shapes — the tiles are the play —
   so a step whose tile is held by the white picket gate is
   skipped while the fence stands and filled in on a later run,
   and a step whose tile another plant already holds is simply
   already done. */

export interface PlayStepDef {
  /** A plant id from game.ts PLANTS ("pod", "snapper", …). */
  species: string;
  r: number;
  c: number;
  /** What this step is, in one short line. */
  note: string;
}

export interface PlayDef {
  id: string;
  icon: string;
  name: string;
  /** Plays are their own kind of strategy-library entry. */
  kind: "play";
  /** One sentence: what the play does, in the player's words. */
  line: string;
  /** PROVENANCE: the game this play was transcribed from. */
  bornFrom?: string;
  /** The formation, in the order it is planted. */
  steps: PlayStepDef[];
  /** How the play plays out — counters, limits, the gate. */
  note: string;
}

export const PLAYS: PlayDef[] = [
  {
    id: "pod-front-line",
    icon: "🫛",
    name: "Pod Front Line",
    kind: "play",
    line: "The rush: two Pod Shooters sprint for the far edge of the fertile band and hold the line there, a Snapper reinforces behind them, and Coinflowers go in behind the line — a front built in the first minutes, before the other side has an answer standing.",
    bornFrom:
      "The player's last game before numbering (2026-12-05, vs the Baseline AI — read from its match log): Pod Shooters ordered to D5 and E5 on ticks 4–5, a Snapper to D6 on tick 8, Coinflowers to E7 and D7 behind them. His read, in his words: he 'rushed forward with pea shooters and just wrecked them… it's a sprint off the line to get to those positions,' and the opponent 'could have spawned an animal to just wipe out all my pea shooters whenever he wanted, but he chose not to' — the rush was fair, the counter simply never came. He asked for the play in a playbook, and for an AI that runs it against him from the beginning.",
    steps: [
      { species: "pod", r: 4, c: 3, note: "D5 — the first Pod, on the band's far edge" },
      { species: "pod", r: 4, c: 4, note: "E5 — the second Pod; the line is two wide" },
      { species: "snapper", r: 5, c: 3, note: "D6 — the reinforcement, one row behind the line (a gate tile since the fence went up: this step waits on the 🚧 gate)" },
      { species: "coin", r: 6, c: 4, note: "E7 — the first flower, behind the line" },
      { species: "coin", r: 6, c: 3, note: "D7 — the second flower" },
    ],
    note: "The line's strength is the sprint: both Pods are down and growing before an answer can be organized, and Pod Shooters at range snipe what comes for them. Its known counter is the one the source game never faced — an animal launched into the line while the Pods are still sprouts (Seed Attack's whole job). Since the white picket gate went up, the Snapper step (D6) sits on a fence tile: the play plants around it and fills the step in on a re-run once an animal has chewed that section down.",
  },
  {
    id: "triangle",
    icon: "🔺",
    name: "Triangle",
    kind: "play",
    line: "The triangular pyramid: a Pod Shooter at the apex, a Snapper and a Bramble as the mid row's shoulders, and a three-wide Coinflower base behind them — each row wider than the one in front, the economy sheltered at the back of the shape.",
    bornFrom:
      "The player's previous game before the Pod Front Line (2026-12-05, in his words: 'last strategy I did or previous game was like a triangular pyramid'). Reconstructed as a formation from that description: apex forward, widening rows behind, flowers at the base.",
    steps: [
      { species: "pod", r: 4, c: 4, note: "E5 — the apex Pod, on the band's far edge" },
      { species: "snapper", r: 5, c: 3, note: "D6 — the left shoulder (a gate tile: waits on the 🚧 gate)" },
      { species: "bramble", r: 5, c: 5, note: "F6 — the right shoulder (a gate tile: waits on the 🚧 gate)" },
      { species: "coin", r: 6, c: 3, note: "D7 — the base, left" },
      { species: "coin", r: 6, c: 4, note: "E7 — the base, middle" },
      { species: "coin", r: 6, c: 5, note: "F7 — the base, right" },
    ],
    note: "Slower and sturdier than the Front Line: the apex snipes, the shoulders are the two contact answers (bite and thorns), and the base is pure economy in the shape's shelter. The gate crosses its mid row — both shoulders stand on fence tiles (D6, F6), so a fresh run plants the apex and the base first and the shoulders wait for the fence to fall; re-run the play to complete the pyramid.",
  },
];

export const PLAYS_BY_ID: Record<string, PlayDef> = Object.fromEntries(
  PLAYS.map((p) => [p.id, p]),
);

/* ============================== LOADOUTS ============================== */

export const LOADOUTS: LoadoutDef[] = [
  {
    id: "baseline-ai",
    icon: "🤖",
    name: "Baseline AI",
    aspect: "opponent",
    line: "The opponent's loadout: it answers about half of what you do by doing the same thing back at you, flipped, and improvises the rest.",
    opening: [
      "No fixed opening — it reacts and improvises from the first tick.",
      "Its farmer runs the AI farmer-policy default every AI side shares: if the barn is hurt and no plant is wilting, the farmer repairs the barn — repair ranks just below a wilting save and above discretionary trips, because barn HP is the win condition and repair is the cheapest HP in the game (🪙 1 per 10 HP, plus his time). Two escalations bind him harder: below 50 barn HP, repair is his ONLY job besides fighting — he drops everything, comes home, and repairs until the barn is out of the emergency zone; and when enemy animals are inbound on his barn he is recalled home and holds, repairing while he waits, so he is already home when the attackers arrive. (The player's farmer is never automated this way; his side of the rule exists only as his posted auto-repair threshold.)",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      { tactic: "mirror-opponent" },
      { tactic: "improvisation" },
      { tactic: "plot-selection", note: "both planting paths take their Coinflower plots from the adopted formula (Soil First)" },
      { tactic: "contested-ground", note: "the floor binds even here: mirror copies and improvisation never plant into an active attacker's ground — no tactics are fielded, but the prohibition is doctrine" },
    ],
    transitions: [],
    doctrine: ["economy-placement", "planting-capacity", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool, spent in tactic order: Mirror Opponent spends first each tick (whatever its copies cost — a copy it cannot yet afford is held up to 60 ticks, not dropped), Improvisation spends what is left. No reserve is held against the other tactic — a copied Pig (🪙 50) can eat the coins an improvised planting was about to use; Improvisation's one guard is internal: its upgrades are bought from surplus only.",
    lab: { w: 7, l: 0, u: 4, strength: "strong" },
  },
  {
    id: "sunflower-opener",
    icon: "🌻",
    name: "Sunflower Opener",
    aspect: "economy",
    line: "A pure economy opener: Coinflowers on the best soil the Plot Selection formula can reach — the fertile middle band (each barn's back row is dry on this map), inside watering range, a hunter held for enemy plantings, and a Bramble screen once the garden is worth defending.",
    opening: [
      "A Coinflower on the formula's best plot, then a second one — two before anything else.",
      "Keep planting Coinflowers on the plots the Plot Selection formula chooses (Soil First — the fertile band at Chebyshev 3–5; the back row is arid and is never chosen while band plots are free), up to 6, holding a 🪙 30 hunter reserve.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "seed-attack",
        note: "threshold lowered to 2 plantings (🪙 20) — below the ROI gate on purpose: it hunts on pressure, not profit",
        dials: { minValue: 20 },
        reserve: {
          coins: 30,
          why: "while the garden is still being planted, a hunter's price (🪙 30 — the Chicken, the cheapest hunter) stays in the bank so a seed attack can launch the moment enemy plantings appear — extra Coinflowers and the Bramble are bought only out of the coins above it",
        },
      },
      {
        tactic: "clump-punish",
        note: "the Punish Window: past the opening pair, a mature enemy cluster of 3+ is answered with a Pig BEFORE the hunt and before any planting — and while the cluster stands, the reserve becomes the Pig's 🪙 50 and everything else spends only the surplus above it",
      },
      { tactic: "safe-routing" },
      { tactic: "plot-selection", note: "every Coinflower takes the adopted formula's plot (Soil First)" },
      { tactic: "contested-ground", note: "its replanting obeys the floor: a cleared flower is not replanted into the animal that cleared it — the Bramble answer or nothing" },
    ],
    transitions: [
      "At 4+ standing Coinflowers: one Bramble directly in front of the group, close enough to the barn that anything chewing it steps into the defense ring and the farmer joins the fight.",
      "Punish Window (doctrine): the moment the opponent shows 3+ mature Coinflowers clustered, the Pig outranks the garden — an economy build is not exempt from punishing greed.",
    ],
    doctrine: ["watering-range", "economy-placement", "punish-window", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool, and the hunter outranks planting: once the opening pair is down, 🪙 30 stays in the bank as the Seed Attack's reserve, and Coinflowers (🪙 10) and the Bramble (🪙 10) are bought only from coins above it. While a punish window stands open the reserve is the Pig's 🪙 50 instead. Safe Routing spends nothing.",
    lab: { w: 6, l: 10, u: 0, strength: "even" },
  },
  {
    id: "pig-punish",
    icon: "🐷",
    name: "Pig Punish",
    aspect: "spawning",
    line: "The counter to a flower garden: token defense in front of its own barn, then a Pig into every Coinflower clump, repeated as affordable.",
    opening: ["Two Snappers in front of the barn — token defense — then stop planting and save."],
    tactics: [{ tactic: "clump-punish" }, { tactic: "barn-threat-evaluation" }],
    transitions: ["Repeat the punish every time a Pig is affordable and a clump stands."],
    doctrine: [],
    spendNote:
      "One coin pool with one spender: after the two-Snapper opening (🪙 20), nothing else is bought — every coin accumulates toward the next Pig (🪙 50), so the punish fires the moment a clump stands and a Pig is affordable.",
    lab: { w: 5, l: 0, u: 6, strength: "strong" },
  },
  /* ----- Strategy Lab archetypes (built 2026-12-05 for the lab
     tournament; their drivers live in sim/lab.ts — and, since the
     opponent picker, in the live engine too (game.ts) — their
     results in the LAB REPORT below) ----- */
  {
    id: "pressure-offense",
    icon: "⚔️",
    name: "Pressure Offense",
    aspect: "spawning",
    line: "Lab archetype — offense: pressure from the first minute. One Coinflower for income, then Seed Attack's pressure mode streams a Chicken down the lane every time one is affordable, and the same tactic hunts with its gate dial turned aggressive.",
    opening: [
      "One Coinflower in an Economy Placement spot — the only planting the opening buys.",
      "Then pressure: a Chicken down the bottom lane whenever 🪙 30 is in the bank and none is waiting.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "seed-attack",
        note: "the primary spender, both halves: its pressure mode streams Chickens first (pressure before economy), and it hunts at an aggressive gate dial — 🪙 20 of reachable plantings, not 30",
        dials: { minValue: 20 },
      },
      { tactic: "safe-routing" },
      { tactic: "plot-selection", note: "its single income flower takes the adopted formula's plot (Soil First)" },
    ],
    transitions: ["Once two Chickens are on the field at once, plant toward 3 Coinflowers behind the pressure — the pressure has bought the time."],
    doctrine: ["economy-placement", "planting-capacity", "roi-gate", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool with one spender: Seed Attack — its pressure launches (🪙 30 a Chicken) fire before its hunts (the chosen hunter's price), so pressure can starve a hunt, which is the archetype's bet: constant pressure is worth more than saved hunts.",
    lab: { w: 10, l: 5, u: 15, strength: "strong" },
  },
  {
    id: "bramble-screen",
    icon: "🛡️",
    name: "Bramble Screen",
    aspect: "spawning",
    line: "Lab archetype — defense: a SPREAD Bramble screen in front of the barn before anything else, two Coinflowers behind it, a farmer who repairs the barn between waves, and a counter-punch Seed Attack once the screen stands.",
    opening: [
      "Three Brambles in the front row, SPREAD: the plug on the lane column first, then one two columns out on each side — never clustered. (The clustered screen was chain-eaten as fragile seeds by a single Chicken in one stop; spread, a rusher can only reach the plug, which is replanted at once and stands mature — thorns up — by the next wave, while the flanks mature untouched and guard the flowers.)",
      "Two Coinflowers in Economy Placement spots behind the screen.",
      "The farmer's idle time is repair time: whenever the barn is hurt and no enemy animal is near it, he is queued a repair unit (10 HP for 🪙 1) — a wave's bites are undone for a few coins in the lull before the next one.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "seed-attack",
        note: "the counter-punch: standard gate (🪙 30), fired from behind the screen — and once the screen and both flowers stand, its pressure mode switches on as the counter-punch's escort (one Chicken at a time)",
      },
      { tactic: "safe-routing" },
      { tactic: "plot-selection", note: "the two flowers behind the screen take the adopted formula's plots (Soil First)" },
      { tactic: "contested-ground", note: "its screen IS the Bramble answer, played in advance — and a plug eaten mid-rampage is only replanted when the Bramble rule passes (matures before contact, thorns change the fight)" },
    ],
    transitions: ["Screen complete + both flowers standing → Seed Attack's pressure mode switches on as the counter-punch's escort."],
    doctrine: ["economy-placement", "planting-capacity", "roi-gate", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool, spent in tactic order — but the opening outranks both tactics: Brambles (🪙 10 each) and flowers are bought before any animal, so the counter-punch can starve in the first minutes. Repairs ride along for 🪙 1 a unit out of whatever the bank holds. That is the archetype's bet: nothing gets through early, and what gets bitten gets mended.",
    lab: { w: 15, l: 0, u: 15, strength: "dominant" },
  },
  {
    id: "long-garden",
    icon: "🌾",
    name: "Long Garden",
    aspect: "economy",
    line: "Lab archetype — the long game: the Sunflower Opener's economy grown to the watering cap, patience through the middle, and pressure only once the garden is at full strength.",
    opening: [
      "Coinflowers in Economy Placement spots up to the garden the farmer can water (6 flowers), holding a 🪙 30 hunter reserve once the opening pair is down.",
      "A Bramble in front of the group at 4+ flowers, as in the Opener.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "seed-attack",
        note: "threshold lowered to 2 plantings (🪙 20), as in the Opener — and its pressure mode is the loadout's LATE pressure: it switches on only when the garden is complete (6 flowers), one Chicken at a time from the surplus",
        dials: { minValue: 20 },
        reserve: {
          coins: 30,
          why: "a hunter's price stays in the bank while the garden is planted — extra flowers and the Bramble are bought only out of the coins above it",
        },
      },
      {
        tactic: "clump-punish",
        note: "the Punish Window: a mature enemy cluster of 3+ is answered with a Pig BEFORE any planting, whatever stage the garden is at — and while the cluster stands, planting holds the Pig's 🪙 50 (a replant never eats the punish). Under pressure, a standard-gate (🪙 30) Seed Attack hunt also outranks planting",
      },
      { tactic: "safe-routing" },
      { tactic: "plot-selection", note: "the whole garden takes the adopted formula's plots (Soil First) — which is what sends it out to the fertile middle rows" },
      { tactic: "contested-ground", note: "a forward fertile garden under attack is not drip-fed replacements: the floor refuses replanting into the rampage, and the coins wait for ground that can hold" },
    ],
    transitions: [
      "Garden complete (6 Coinflowers standing) → Seed Attack's pressure mode switches on; the economy stops growing and starts spending. Spend-promptly overflow (lab iteration 2): at 4+ flowers with 🪙 75 banked, pressure also switches on — a garden that keeps losing flowers must not sit on a full bank replanting forever.",
      "Punish Window (doctrine): the moment the opponent shows 3+ mature Coinflowers clustered, the Pig outranks the garden at ANY stage — 'not ready yet' is not a defense. (Added after the player's 537-tick win over this loadout, in which it launched zero animals: its build order never completed under fire, its reserve was never held, and his mature clusters were a target for nothing it fielded.)",
    ],
    doctrine: ["watering-range", "economy-placement", "planting-capacity", "punish-window", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool in three eras: the hunter reserve (🪙 30) is protected while planting; flowers and the Bramble spend only the surplus above it; once the garden is complete the reserve dissolves into Seed Attack's pressure launches.",
    lab: { w: 5, l: 10, u: 15, strength: "weak" },
  },
  {
    id: "adaptive",
    icon: "🧭",
    name: "Adaptive",
    aspect: "spawning",
    line: "Lab archetype — the adaptive question: one loadout that reads the opponent's REVEALED state and switches posture — garden against quiet, screen against a rush, punish against a flower-heavy opponent.",
    opening: ["Open in Garden posture: two Coinflowers in Economy Placement spots, Seed Attack at its standard gate."],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      { tactic: "seed-attack", note: "runs in every posture, at the standard gate — and in GARDEN posture, once 4 flowers stand, its pressure mode streams Chickens from the surplus" },
      { tactic: "safe-routing" },
      { tactic: "clump-punish", note: "PUNISH posture only: enabled when the opponent shows 3+ mature Coinflowers" },
      { tactic: "plot-selection", note: "its garden flowers take the adopted formula's plots (Soil First)" },
      { tactic: "contested-ground", note: "in every posture, planting into an active attacker's ground is refused unless the Bramble answer changes the fight" },
    ],
    transitions: [
      "Opponent shows 3+ MATURE Coinflowers → PUNISH posture: stop planting, save for a Pig, punish the clump (repeat as affordable).",
      "Opponent pressure — 2+ of their launches in the last 150 ticks, or any of their animals within 6 tiles of the barn → SCREEN posture: Brambles in front of the barn until 3 stand, no new flowers — planted SPREAD (lane plug, then the far flanks), with the farmer repairing between waves, exactly as the Bramble Screen loadout fields its screen. (Lab iteration 2: the original signal — 2+ enemy animals alive at once, or 3+ launches — never fired in 30 lab runs, because pressure arrives single-file; the signal now reads launches and approach, not a headcount.)",
      "Neither signal → GARDEN posture: plant toward 4 Coinflowers, then Seed Attack's pressure mode spends the surplus on Chickens.",
      "Posture is re-read every decision; a posture must hold its signal for 2 consecutive reads before a switch, and a posture once taken is held at least 100 ticks (Punish pre-empts the hold — a clump is perishable). Lab iteration 3 added the hold: without it, the approach signal flapped 160 times in 30 runs.",
    ],
    doctrine: ["economy-placement", "planting-capacity", "roi-gate", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool whose priority order IS the posture: Garden spends on flowers then Chickens; Screen spends on Brambles before anything; Punish holds every coin for the Pig (🪙 50) until the clump is punished. Switching posture mid-save is the archetype's known cost — coins pooled for one purpose get re-aimed, not refunded.",
    lab: { w: 0, l: 15, u: 15, strength: "weak" },
  },
  {
    id: "row-sweep",
    icon: "🧹",
    name: "Row Sweep",
    aspect: "spawning",
    line: "PLAYER-DERIVED — the line the player himself beat Long Garden with, transcribed from his live game by the lab: a screened 2×2 garden, one early Chicken sweeping the enemy's garden row, a Pig around the perimeter as the second wave. (The lab's completions — defenders planted first, plantings staggered, a Seed Attack counter-punch — are marked as such in the driver; his moves are the block, the sweep, and the Pig.)",
    opening: [
      "The block on the fertile front row: Bramble front-left and Snapper front-right first (the lab's completion — his live order interleaved the flowers because nothing hunted him; against a hunting opponent the screen must mature before the garden goes in), then the Coinflowers behind them, staggered so at most one young planting stands at a time.",
      "Expansion between waves: more Coinflowers behind the screen, up to six standing; a broken block is rebuilt before the garden grows.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "garden-sweep",
        note: "the loadout's whole attack: the Chicken sweep of the enemy's densest planting row as soon as it holds 3 plantings, then the Pig's perimeter wave, one animal out at a time, repeating",
      },
      { tactic: "safe-routing" },
      { tactic: "plot-selection", note: "the block stands on the fertile front row by construction — his garden sat on fertile ground with the defense on the row nearer the enemy" },
      { tactic: "contested-ground", note: "his own replants are not the tactic's business — but the two replants the AI fed his Chicken in the source game are exactly what this floor now refuses on the other side" },
    ],
    transitions: [
      "Block complete → the first sweep flies as soon as the enemy's densest row holds 3 plantings and a Chicken is in hand.",
      "First sweep flown → the Pig's perimeter wave becomes the cycle's heavy half; Chickens sweep again whenever the row refills and the purse is short of a Pig.",
    ],
    doctrine: ["economy-placement", "planting-capacity", "roi-gate", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool, his order: the block first (🪙 50 of seeds), then waves from a purse that already holds the animal's price — 🪙 30 for the sweep, 🪙 50 for the Pig — with expansion planted only out of what the next wave doesn't need. Nothing is launched on credit, and only one animal is ever out.",
    lab: { w: 0, l: 32, u: 10, strength: "weak" },
  },
  {
    id: "play-rush",
    icon: "🏃",
    name: "Pod Rush (play)",
    aspect: "spawning",
    line: "PLAYBOOK LOADOUT — it fields a play, not an opening: the Pod Front Line (the player's own rush) from the first tick, then a plain follow-through. Pick it to face the rush he wrecked the Baseline with, run at you from the beginning.",
    opening: [
      "The Pod Front Line play, in formation order: Pod Shooter to the mirrored D5, Pod Shooter to the mirrored E5 — the sprint for the far edge of the fertile band, exactly as he ran it.",
      "The Coinflowers behind the line — and the Snapper step waits: its tile (mirrored D6) is a white picket gate tile, so the play skips it and comes back for it once an animal has chewed that gate section down.",
    ],
    tactics: [
      { tactic: "barn-threat-evaluation" },
      {
        tactic: "seed-attack",
        note: "the follow-through's teeth: once the play stands, the standard gate (🪙 30) hunts the opponent's plantings — the rush defends itself by attacking the other garden's sprouts",
      },
      { tactic: "plot-selection", note: "the follow-through's extra Coinflowers (up to four standing) take the adopted formula's plots (Soil First)" },
      { tactic: "contested-ground", note: "the play's own steps are formation tiles, not improvisation — but the follow-through's plantings obey the floor like everyone's" },
    ],
    transitions: [
      "Play complete → the follow-through: the gate-skipped Snapper step the moment its section falls, Coinflowers to four standing, Seed Attack at the standard gate, and Seed Attack's pressure mode (a Chicken down the lane) from a deep purse (🪙 60).",
    ],
    doctrine: ["watering-range", "contested-ground", "forecast-gate"],
    spendNote:
      "One coin pool, the play first: the formation's five seeds (🪙 50) are bought in order before anything else spends — a step waits for its 🪙 10 rather than letting a later step jump it. After the play, the follow-through spends in its listed order: the recovered Snapper, flowers, hunts, pressure.",
    lab: { w: 1, l: 1, u: 3, strength: "measured in sim/playbook.ts — 5 seeded runs of the rush against the Baseline on the gated board: 1W–1L–3U, the enemy barn averaging 88 HP at the horizon, first barn damage ~tick 295, the front line standing ~tick 63. The gate's tax on it is measured too: with the fence removed the same runs go 2W–1L–2U with the line standing ~tick 49 — the fence delays the line by ~14 ticks and holds its Snapper step hostage, but does not stop the rush. Pea damage is 6 in both arms" },
  },
];

export const LOADOUTS_BY_ID: Record<string, LoadoutDef> = Object.fromEntries(
  LOADOUTS.map((l) => [l.id, l]),
);

/* ============================== THE STRATEGY LAB REPORT ==============================
   The written deliverable of the Strategy Lab (2026-12-05), rendered
   in the Strategies view. Every number below is from sim/lab.ts and
   sim/matchups.ts runs of the library and engine exactly as shipped;
   re-running the lab regenerates the evidence, not this text. */

export interface LabGap {
  title: string;
  /** The board state that exposed the gap. */
  state: string;
  /** What changed in the library/engine. */
  fix: string;
  /** What the change did to the numbers. */
  effect: string;
}

export interface LabReport {
  when: string;
  method: string;
  gaps: LabGap[];
  tournamentNote: string;
  pairings: { a: string; b: string; line: string }[];
  standings: { name: string; line: string }[];
  adaptiveVerdict: string;
  adaptiveLines: string[];
  changeLog: string[];
}

export const LAB_REPORT: LabReport = {
  when: "Strategy Lab — run 2026-12-05 (sim/lab.ts, sim/matchups.ts)",
  method:
    "Loadout-vs-loadout runs were snapshotted every 25 ticks and each snapshot was read independently — watering load against capacity, coins idle with no savings purpose, hunt windows standing open, threats approaching the barn unanswered — and compared with what the side's tactics actually did. Disagreements are the gaps below. Fixes landed only in this shared library and the engine paths that read it; the full matchup matrix re-ran after every fold-in.",
  gaps: [
    {
      title: "The Baseline planted past its farmer's watering capacity",
      state:
        "The exposing state, from the matchup runs before the fix: the Baseline AI planted 58 Coinflowers in 5 games (lifetime generation averaging 🪙 28.6) and lost 66 plants to thirst — gardens drinking more than the pump produces, planted one legal-looking seed at a time by Mirror copies and Improvisation rolls.",
      fix:
        "A new doctrine — Planting Capacity (above): a garden's steady drink, in attack-plant units, must fit the watering capacity at the new plant's distance. The engine grew wateringLoad / wateringCapacity / plantingWithinCapacity from the watering model, and both of the Baseline's planting paths now hold a planting that would exceed it. The lab then caught a hole in its own fix: a seed in the farmer's hands left the queue uncounted, opening a one-plant window in every check — wateringLoad now counts carried seeds too.",
      effect:
        "Baseline thirst deaths 66 → 0 across the same 5 runs. Its flowers: 14 planted instead of 58, lifetime generation averaging 🪙 79.8, every one graded good — a smaller garden, fully watered. Under the lab's instrumentation: 0 over-capacity snapshots, and zero thirst deaths in all 60 tournament runs.",
    },
    {
      title: "Long Garden sat on a full bank — a Spend Promptly violation",
      state:
        "Iteration 1 of the tournament: Long Garden finished 0W–0L–30U and never damaged an opposing barn (opposing barns averaged a perfect 200). The independent read caught 1,481 snapshots of it holding 🪙 45+ with nothing in motion: its Chicken Spam transition required 6 flowers standing, and every flower a hunter or Pig ate reset the count — so it replanted forever and spent almost nothing.",
      fix:
        "Iteration 2 folded the Spend Promptly doctrine into the loadout as an overflow transition (see Long Garden's transitions): at 4+ flowers with 🪙 75 banked, Chicken Spam switches on from the surplus instead of waiting for a sixth flower.",
      effect:
        "Long Garden: 0W–0L–30U → 20W–0L–10U, the tournament's best win count. Idle-coin snapshots 1,481 → 529 (the rest is its hunter reserve doing its declared job).",
    },
    {
      title: "Adaptive's screen signal could never fire",
      state:
        "Iteration 1: across 30 runs the Adaptive spent 0% of its ticks in Screen posture while chickens walked at its barn — its pressure signal counted 2+ enemy animals alive at once (or 3+ launches in 150 ticks), and real pressure arrives single-file: one chicken crosses, dies, the next launches. The headcount was almost never true at any snapshot.",
      fix:
        "Iteration 2 rewrote the signal in the loadout's transitions: pressure is a launch cadence (2+ launches in 150 ticks) or an approach (any enemy animal within 6 tiles of the barn) — things that are actually true while a rush is happening.",
      effect:
        "Screen posture: 0% → ~33% of ticks. Adaptive: 0W–20L–10U → 10W–10L–10U, including a 10–0 sweep of Pressure Offense, the pure rusher it was built to read.",
    },
    {
      title: "Adaptive flapped between postures",
      state:
        "Iteration 2's new signal overshot: 425 posture switches in 30 runs, 160 of them reversed within 50 ticks, as chickens crossed the 6-tile approach band and died. The loadout was spending its decisions on switching, not playing.",
      fix: "Iteration 3 added a 100-tick minimum posture hold (Punish pre-empts it — a flower clump is perishable), written into the loadout's transitions.",
      effect: "Flaps 160 → 0; switches 14.2 → 5.2 per run. The record did not move (10W–10L–10U before and after) — the flapping was wasted motion, not lost games, which is itself a finding: posture churn is cosmetic until it delays a launch.",
    },
    {
      title: "Punish posture misreads a dual-threat opponent (observed, not fixed)",
      state:
        "Adaptive lost to Long Garden 0–10 in every iteration. Its read is correct — Long Garden does show 3+ mature Coinflowers — but the flowers are not the weapon: the overflow spam is. While Adaptive saved for Pigs (barn HP lost at 314 per 1000 punish-ticks, the worst rate of any posture), Long Garden's chickens, not its flowers, did the killing.",
      fix: "None — reported, not patched. A posture that reads two signals (flowers AND launch cadence) and answers the worse one is a different, larger design, and the lab's verdict below argues against growing it.",
      effect: "Stands as the clearest misread in the lab: a correct observation, a wrong conclusion. It is the main evidence that one-signal postures are not enough for adaptation to beat a good fixed loadout.",
    },
    {
      title: "Pressure Offense has no answer to a screen (observed, not fixed)",
      state:
        "Pressure Offense fields zero defensive plants, and the independent read flagged 25–40 snapshots per tournament of enemy chickens approaching its barn with nothing to meet them. It lost 0–10 to Bramble Screen in all three iterations and finished iteration 3 at 0W–30L with its barn at 0 in every single run.",
      fix: "None — the archetype is the lab's control for what pure pressure is worth. Its one win column (iteration 1, vs the pre-fix Adaptive) vanished the moment its opponents could defend.",
      effect: "The meta the lab actually found: in this game, a screen is not a style, it is a prerequisite. Every loadout that finished with a winning record fields Brambles; the one that fields none lost to everything.",
    },
    {
      title: "Long Garden never attacked — the hoarder's gates (found in the player's own match, fixed)",
      state:
        "From the player's last match log (he faced Long Garden and won at tick 537, his barn untouched at 200): the hoarder launched ZERO animals in 537 ticks while his six launches ate ~15 of its plantings. Four gates held it back the whole game. (1) BUILD ORDER: its economy-first planting runs whenever flowers < 6 — and his chickens kept eating the garden back below 6 (19 seed orders), so the hunt step below planting almost never got an act. (2) THE RESERVE: the live driver's planting spends at ≥ 🪙 10 — the 🪙 30 hunter reserve its own library text promised was never actually held, so coins never pooled to a hunter's price. (3) THE WINDOW: Seed Attack hunts only immature plantings; his flowers (planted ticks 7–22 at his far end) matured from ~tick 82, and the loadout fielded no clump-punish, so a mature cluster was a target for nothing it owned. (4) NO PRESSURE ANSWER: from tick 167 its barn was bitten repeatedly and it had no rule that answered pressure with anything but another replant. The value left on the table: from ~tick 219 a mature cluster of 3+ Coinflowers stood continuously, growing to two 4-flower flank clusters — 8 mature flowers, ≈ 🪙 80 of plants plus ~0.57 coins/tick of income — defended by zero fighting plants until his first Snapper at tick 167. One Pig (🪙 45) per flank was the play, for 300+ ticks.",
      fix:
        "A new doctrine — Punish Window (above) — and the economy loadouts now field it: Long Garden and the Sunflower Opener both carry Clump Punish, and their drivers evaluate the window BEFORE planting at any build stage: a mature cluster is answered with the Pig when affordable, its 🪙 45 price is held in reserve while the cluster stands (planting spends only the surplus), and under pressure a standard-gate (🪙 30) hunt outranks planting too. No numbers changed — the gates were strategy, not stats.",
      effect:
        "Verified by replay (sim/punish-window.ts): the player's own line — clustered flank flowers plus continuous chicken pressure — scripted against the live Long Garden. The hoarder's first launch now comes at tick 156 (a hunt under pressure), the Pig pools under fire and fires at tick 236, 135 ticks after the cluster stands, and tramples 8 of the clustered flowers; the scripted player's barn falls at tick 583 with the hoarder's barn untouched. In the matchup matrix the Opener now fields punish Pigs of its own (9 launched across its mirror runs) and beats Pig Punish 4W–0W–1U; its Baseline pairing is unchanged (0–5 — the Baseline was never the hoarder in that story).",
    },
    {
      title: "Plot selection was an unnamed heuristic — measured, it was already the right one (and the distance-first instinct was the expensive one)",
      state:
        "The player asked whether planting had strategies: his own play prioritized plot DISTANCE from the barn (travel path first), and with soil he expected fertile ground to take over — guessing a fertile plot at distance ~2 trades even with a normal plot at distance 1, a ~2:1 exchange, because on a tight farm the base pump's water, not travel, is the binding constraint. Nothing in the library named a plot rule: the engine quietly ranked soil first (fertile > normal > arid) with zone order as the tiebreak.",
      fix:
        "Plot Selection is now a named tactic family in this library (Planting aspect) with three formulas — Nearest First (distance only), Soil First (soil rank, distance as tiebreak), and Value per Trip (score = soil ÷ (1 + distance ÷ exchange rate), the exchange rate as its dial) — and a standing one-sided economy sim (sim/plot-selection.ts: one side, Coinflowers only, base farmer, base pump, 1500 ticks) that runs each formula and sweeps the dial, plus controlled single-soil gardens that sweep distance itself. The candidate set is now every free plot inside watering range, ranked by the formula; the engine reads the adopted formula and dial from the tactic's params.",
      effect:
        "PRODUCTION over 1500 ticks (standard layout; layouts 7 / 42 agree): Nearest First 🪙 538 (536 / 583) — it plants plain grass and even an arid barn flank; Soil First 🪙 822 (824 / 836); Value per Trip 🪙 691 at exchange 1.5–3, 🪙 790 at 4, and 🪙 822 at 6 — the blend only matches Soil First at the dial setting where it makes Soil First's picks. Soil First is ADOPTED (it was the incumbent heuristic; the sim confirms rather than replaces it), and Value per Trip's dial default is set to the measured convergence point, 6, not the guessed 2. THE CROSSOVER DOES NOT EXIST on this board: controlled gardens of 5 flowers produce 🪙 751 (fertile, distance 1), 🪙 711 (fertile, distance 5), 🪙 687 (fertile, distance 7 — beyond watering range) against 🪙 492 (normal, distance 1): travel costs ~1.4% of output per extra tile and never eats the 50% soil bonus at any legal distance, because the binding constraint is the pump's soil-blind water supply — the player's own caveat was the mechanism. At full pump capacity (6 flowers) fertile at distance 5 still beats normal at distance 1, 🪙 836 to 🪙 584, zero thirst deaths. ARID IS NEVER THE PLANT while anything better is in range: same water, same capacity, exactly half the coins (🪙 246 vs 🪙 492 at distance 1). Soil First's honest cost is the farmer's legs: 957 steps against Nearest First's 411 over the run — travel is paid in farmer time, not in coins, until delivery (not supply) becomes the binding constraint. RE-MEASURED WITH THE FORMULA LIVE: the matchup matrix and lab tournament reproduce the soil-pass record EXACTLY (Pig Punish sweeps the Opener 5–0; Baseline sweeps it 5–0 with its barn at 131; Long Garden 21W–9L, Adaptive 20W–10L, Pressure 9W–11L–10U, Screen 0W–20L–10U; cycle legs unchanged, leg 2 still the recorded stalemate finding; Coinflower payback per soil unchanged; strategy-sim averages 21.7 / 28.0 / 17.0 unchanged) — the adopted formula makes the incumbent's picks, so Long Garden's and the Opener's planting patterns and payback did not move. All eighteen suites green, including the new sim/plot-selection.ts.",
    },
    {
      title: "The plot-selection analysis trusted a farmer with nothing else to do (found by the player, re-run honestly)",
      state:
        "The player challenged the analysis above on two specific grounds. (1) ITS FARMER HAD NO OTHER JOB: the one-sided sim's farmer spent effectively all of his time on the garden — the only work he was ever given was fetching seeds and delivering water, with no opponent, no barn damage, and nothing to defend — so every garden's watering was measured against a time budget no real farmer has. (2) ITS GARDENS WERE PRICED AT NAMEPLATE: the analysis reported production totals without ever checking what drop levels the plants actually lived at, and his hypothesis was that far gardens spend most of their time at 2 drops — running at ~80% efficiency — while near gardens run at 100%, which would eat the soil bonus the totals credited them with. He also softened the soil itself in the same breath: the ±50% offset (fertile ×1.5 / arid ×0.5) became ±30% (×1.3 / ×0.7), growth-speed bonus unchanged.",
      fix:
        "The sim was re-run under an HONEST FARMER (sim/plot-selection.ts, same one-sided economy): (a) the full duty cycle is modeled and REPORTED — every planting is a real seed-fetch trip (2.5% of his time in the Soil First run), watering and returns are counted (75.5%), and 25% of wall-clock time is barn duty: recurring duty windows recall him home (a trip in hand is dropped, as the default bell rule drops it) and hold him for repair/defense. The 25% is grounded, not picked: a probe of live loadout games measured seed+defend+repair at ~13% of wall time for Long Garden, ~13% for the Sunflower Opener, and ~34% for the repair-disciplined Bramble Screen — and the watering model has always budgeted the same 25%. (b) DROP-LEVEL EXPOSURE is instrumented per garden: every tick of mature plant-time is tallied at 3 / 2 / 1 drops, and production is still measured from real coinsGen, so the exposure is the explanation of the totals, not an adjustment to them. The soil change landed everywhere with it: TERRAIN_MULT ×1.3 / ×0.7, dictionary and panels rewritten, terrain suite re-pinned (payback at full water: fertile ~161 ticks / grass ~214 / arid ~284, was ~147 / ~214 / ~354; Snapper bite 16/12/8, Bramble thorns 20/15/11, Coinflower HP 39/30/21).",
      effect:
        "THE HYPOTHESIS IS HALF RIGHT, and the half that is right is now measured. Far gardens DO live lower: beside the barn a fertile garden spends 83.6% of mature time at 3 drops (mean efficiency 96.7%); at distance 5, 61.4% (92.3%); at distance 7 — past the watering range — it spends MORE time at 2 drops than at 3 (45.8% / 51.1% / 3.1% at 1 drop, mean efficiency 88.2%). Under the old all-field-time farmer the same far garden held 62.3% at 3 drops — the shared duty cycle is exactly what pushes it under half. But the efficiency bill for the whole board's width is ~9 points, about a third of the ×1.3 bonus — not the ~20 points 'living at 80%' would have charged. THE CROSSOVER VERDICT: 'no crossover on the board' SURVIVES but SHRINKS — fertile at distance 7 produces 🪙 563 against normal-at-1's 🪙 484, a +16% lead (was +40% under the old soil and the old farmer); at the watering range's edge (distance 5) the lead is +23% (🪙 596). The formula table under the honest farmer: Soil First 🪙 701 (700 / 713 on layouts 7 / 42), Nearest First 🪙 547 (545 / 573), Value per Trip 🪙 640 at exchange 3, 🪙 696 at 6, 🪙 701 at 10. SOIL FIRST STAYS ADOPTED — its own garden lives at 66.5% full-reservoir time against Nearest First's 84.7% and still out-produces it by ~28%. ONE DIAL MOVED: Value per Trip's convergence point went 6 → 10 (at 6 it now makes different, slightly worse picks on every layout; at 10 its picks are Soil First's exactly, on all three layouts) — with a smaller soil edge to defend, the blend needs a higher exchange rate before distance stops overruling soil, and the tactic's default now says 10. Arid stays never-right in range, at exactly its new number: 🪙 339 vs 🪙 484 (ratio 0.70). The honest farmer's own cost, isolated: −1.5% of production beside the barn, −3.3% at distance 5, −5.4% at distance 7 against the old farmer on the same soil — the reserve bites hardest exactly where he suspected, and still doesn't flip a single ranking. FLAGGED, NOT CHANGED: fertile's ×1.5 growth bonus was not softened with its stat multiplier, and it now carries a visible share of the edge — beside the barn, at identical efficiency, fertile beats normal ×1.325 against the ×1.30 the stats explain; the rest is the 25-tick head start, and because that head start is distance-independent while the efficiency penalty grows with distance, more of the far garden's surviving margin is growth than soil. It flips nothing here; it is recorded so the next soil change prices it on purpose.",
    },
    {
      title: "The Strategy Hunt: the player's own line, transcribed and played (the lab now hunts, not just reacts)",
      state:
        "The lab read the player's actual live game against Long Garden (match log + state, 2026-12-05) and transcribed the line that was beating the AI: a screened 2×2 garden on the fertile row (Bramble + Snapper in front, Coinflowers behind), one early Chicken (tick 90) routed through the garden's planting row that ate SEVEN plantings in one trip — sprouts, buds, two mature flowers, and two replants the AI fed it mid-rampage — then bit the barn before dying at the barn door (tick 173), with a Pig on a perimeter route (west edge, across the garden row, in to the barn) already flying as the second wave. It is in the library as the Row Sweep loadout and the Garden Sweep tactic, with its born-from note.",
      fix:
        "The line was ported to the current board (11 rows, route caps 6/9/12) and completed with the player's own recorded doctrines where his game never had to show them — defenders planted before flowers and plantings staggered (a clustered fresh block is hunt-bait), a Bramble screen answer under pressure, a Seed Attack counter-punch from surplus — each completion marked as the lab's in the driver, his moves (the block, the sweep, the Pig) untouched. New standing suite sim/strategy-hunt.ts plays it against every library loadout; the hunt is now part of the lab's standing work, not a reaction to a report.",
      effect:
        "THE HONEST RECORD: Row Sweep went 0W–32L–10U across 42 seeded games (Baseline 0–2–4, Opener 0–6, Pig Punish 0–0–6, Pressure 0–6, Screen 0–6, Long Garden 0–6, Adaptive 0–6). The line dominated HIS game because of two opponent failures that no longer exist: the old Long Garden never attacked at all (zero animals in 537 ticks — the hoarder failure, since fixed), and the AI replanted into his Chicken's rampage twice (the feeding the Contested Ground floor now refuses). On the current engine every loadout answers the line with its ordinary play — Seed Attack hunts its build, pressure bills its barn while the sweep is away, and the defending farmer (repair discipline + Barn Threat Evaluation) is home to kill the sweep at the door. THE COUNTER, therefore, already exists and is strategy-only: hunt the clustered build, pressure the empty barn, never feed a rampage — no number is implicated. What the hunt changed in the library: the Row Sweep loadout and Garden Sweep tactic themselves (a pickable opponent and a standing regression quarry), and the picker's lab records, now measured for all eight loadouts.",
    },
  ],
  tournamentNote:
    "Final tournament (iteration 3): the four lab archetypes, round-robin, 5 seeds per pairing in both orientations — 10 runs per pair, 60 runs total, 1500-tick horizon. Zero thirst deaths in all 60 runs.",
  pairings: [
    { a: "Pressure Offense", b: "Bramble Screen", line: "0W–10W · avg barns 0 / 200 — the screen stops every chicken; Pressure's barn, with no screen of its own, falls in all 10." },
    { a: "Pressure Offense", b: "Long Garden", line: "0W–10W · avg barns 0 / 128 — the overflow spam out-races the pure spam." },
    { a: "Pressure Offense", b: "Adaptive", line: "0W–10W · avg barns 0 / 164 — the one matchup adaptation reads perfectly." },
    { a: "Bramble Screen", b: "Long Garden", line: "0W–0W, 10 unfinished · avg barns 200 / 200 — two defended economies that cannot hurt each other inside 1500 ticks." },
    { a: "Bramble Screen", b: "Adaptive", line: "0W–0W, 10 unfinished · avg barns 200 / 200 — Adaptive's screen answers the counter-punch; nothing closes." },
    { a: "Long Garden", b: "Adaptive", line: "10W–0W · avg barns 200 / 0 — the dual-threat misread (gap 5): Punish saves for Pigs while the spam does the killing." },
  ],
  standings: [
    { name: "🌾 Long Garden", line: "20W–0L–10U · avg barn 176 for, 67 against — the best win count, after the iteration-2 overflow fix (iteration 1: 0W–0L–30U)." },
    { name: "🛡️ Bramble Screen", line: "10W–0L–20U · avg barn 200 for, 133 against — never lost, barn at a perfect 200 in all 30 runs, and the only loadout with zero gaps of any kind in the independent read." },
    { name: "🧭 Adaptive", line: "10W–10L–10U · avg barn 121 for, 133 against — mid-table: perfect against the rusher, helpless against the dual threat." },
    { name: "⚔️ Pressure Offense", line: "0W–30L–0U · avg barn 0 for, 164 against — barn destroyed in every run of the final tournament." },
  ],
  adaptiveVerdict:
    "Verdict: adaptation does not beat the best fixed loadout — keep the loadouts separate. The Adaptive finishes mid-table (10W–10L–10U) behind both Bramble Screen (unbeaten, perfect barn in 30/30 runs) and Long Garden (20 wins). It wins exactly where its one readable signal is the whole game (a pure rusher) and loses exactly where the opponent's real weapon is its second signal. Its genuine yield was diagnostic: the two fixes that transformed the tournament — the launch-cadence signal and the spend-promptly overflow — were lessons its failures taught, and both landed in fixed loadouts and doctrine, where they help every game instead of one posture. Revisit adaptation when a loadout has three or more independent signals worth switching on; at two, a fixed loadout with the lessons folded in is simpler and stronger.",
  adaptiveLines: [
    "Posture time (final): garden 45% · screen 35% · punish 20% — the screen it never entered in iteration 1 became a third of its life.",
    "Punish engagement is fast and honest: in all 10 runs where a clump appeared, Punish engaged 5 ticks after the second confirming read. The lag is not the problem; the conclusion is.",
    "Barn HP lost per 1000 posture-ticks (final): garden 0.0 · screen 33.9 · punish 314.4 — Punish is where Adaptive goes to bleed.",
    "Switches (final): 5.2 per run, 0 flaps — after the 100-tick hold, the switching machinery costs nothing measurable.",
  ],
  changeLog: [
    "Doctrine: Planting Capacity added (the watering-capacity model as a law); the Baseline AI's loadout now fields it alongside Economy Placement.",
    "Engine: wateringLoad / wateringCapacity / plantingWithinCapacity added; Mirror and Improvisation plantings hold when over capacity; wateringLoad counts seeds in the farmer's hands (the transit hole the lab caught in its own fix).",
    "Loadouts: the four lab archetypes (Pressure Offense, Bramble Screen, Long Garden, Adaptive) added to the library.",
    "Long Garden (iteration 2): the spend-promptly overflow transition.",
    "Adaptive (iterations 2–3): the screen signal rewritten to launch cadence + approach; a 100-tick minimum posture hold with Punish pre-empting.",
    "No plant or animal stats changed anywhere in the lab. Siege line unchanged (152 / 32 / destroyed in 13 ticks); every suite green at every iteration.",
    "ADDENDUM (2026-12-05, after the lab): the farmer's defense was split into APPROACH and ATTACK at the player's direction — he comes home and positions when trouble approaches, but he only FIGHTS an animal that has already hit the barn, and he no longer defends plants standing in the ring. The tournament above predates that rule and its meta has FLIPPED under it: re-run after the change, Pressure Offense went 0W–30L → 25W–5L (it now beats Bramble Screen 10–0 — a screen's plants are chewed undefended, and spam converts its free barn bites), Bramble Screen went unbeaten → 0W–30L, Long Garden 18W–12L, Adaptive 17W–13L, and no pairing finished unfinished. The siege line moved with the rule: 152 / 32 / destroyed-in-13 → 140 / 20 / destroyed-in-12 — one or two pigs still fail, three still kill. The standings and verdict above are the pre-rule record, kept as history; the loadouts themselves were not retuned to chase the new meta.",
    "ADDENDUM (2026-12-05, the great simplification): five changes landed together. (1) CHICKEN SPAM IS RETIRED as a standalone tactic — Seed Attack strictly dominates it, and its no-target behavior survives as Seed Attack's PRESSURE MODE (one Chicken routed over growing plantings when no hunt is live, no hunter is out, and no savings hold applies). The player's settings were migrated, not dropped: he had BOTH automations on (the old 'spam chickens' command and Seed Attack), and the fold keeps Seed Attack on with pressure carrying the spam's intent; a spam pause became a Seed Attack pause. The spend ranking is now: queued upgrade > Seed Attack hunt > Seed Attack pressure. (2) THE PIG'S SLAM WAS NOT A TRUE AoE AND IS FIXED: the old code damaged either the plants or the barn, never both in one slam, and Bramble thorns killing the Pig mid-slam spared the remaining targets. A dedicated sim (sim/slam.ts) logs every damage event per slam; post-fix, one slam hits every plant in the trample radius AND the barn together (plants −12 each and barn 200→188 in the same tick), and thorns killing the Pig no longer spare anyone. (3) ROUTE FIDELITY: wander is per-species — Goat 0 (walks the exact line), Chicken 0.10 (new; it had none), Pig 0.35 → 0.20 (reduced, per the player). Drawn and displayed routes now render the exact path plus a faint fuzz on adjacent cells weighted by the species' wander chance; the Goat's line renders clean. Duel and siege outcomes were unchanged by the wander change. (4) ANIMAL BEHAVIOR IS ONE REACTIVE MODEL: the spawn-time attack toggle is retired. An animal follows its route, fights what's on its path, and ALWAYS turns on a plant that shoots it — if the detour is short (a biting position within 4 path steps); a blocker is gone around when cheap and eaten when not; an animal already in a fight never re-aggros (focus lock). Thorn damage never marks an attacker, so the Bramble test resolves as designed: cheap detour → the animal slips past the Bramble and kills the Pod behind it (Bramble untouched); walled/expensive → it eats the Bramble in front and the Pod stays safe until the wall falls. The lure is intended emergence: a Pod's shots pull animals off-route toward it. Standing checks live in sim/retaliation.ts; duel outcomes are identical to before, and the Pig stance play is intact. (5) THE OPENER ECOLOGY IS NOW A STANDING ASSERTION (sim/lab.ts): economy LOSES to rush HOLDS (Pressure 10–0 over Long Garden); economy OUT-GROWS the screen HOLDS (Long Garden over Screen, 9–1 on the 12-row board); rush LOSES to the Bramble screen is BROKEN (Pressure 10–0 over Screen) — the farmer-defense rule's free barn hits and undefended ring plants gut the screen's premise. A retune is PROPOSED, not applied: let barn-adjacent screen plantings count as 'the barn is being attacked' for farmer defense once bitten, or make the Bramble cheaper/faster so the screen completes before the first rush lands. Also on record from the corner-farm scenario (sim/corner-farm.ts): an immediate Chicken rush kills both barn-flank Coinflowers before payback (dead by tick 47, 🪙 0 generated), deals 36 barn damage on the same trip — a 1.87× trade — while the same flank spots as Snappers still lose the FIRST Snapper (flank ranges never overlap, so no focus fire; the standing 1v1 floor decides it) even though the defense wins the trade; and Seed Attack counters the farm via pressure mode (4/4 flowers eaten). (6) THE BOARD IS 12 ROWS (was 14) so the whole board fits a phone screen, and the saved match was wiped per the player's standing breaking-change rule rather than remapped. Headline numbers on the new board: siege line 140 / 20 / destroyed-in-11; tournament Pressure 29–1, Long Garden 16–14, Adaptive 13–17, Screen 2–28; Opener sweeps Pig Punish 5–0, Baseline beats Opener 5–0. One driver fix rode along: Long Garden's hunter-first ordering starved its garden on the shorter board (opening pair for 500 ticks, six hunts) — planting now leads until the garden is built, which is what 'a hunter held' always meant; the same reorder leaves Long Garden more fragile to direct pressure (its barn fell at ~tick 439 in the character run, after growing to five flowers), because its hunts no longer suppress the enemy economy early. (7) AUTOPLAY IS OFF BY DEFAULT: a master toggle in the top bar (🤖) now gates ALL player-side automation. Off — the default — no tactic spends, queues or launches for the player; the tactics only advise (their Strategies lines say what they WOULD do), and the intent strip reflects only the player's own queue. Keeper commands set tactic readiness but never flip the master toggle. Verified in sim/queue.ts §7: ready tactics + a rich bank + live targets + 30 ticks = zero auto-spends; toggle on and the hunt fires.",
    "ADDENDUM (2026-12-05, the defense-rule review — a rejection, two completions, and strategy iteration 4): (1) THE PROPOSED RETUNE IS REJECTED. The fix once proposed for the broken screen leg — barn-adjacent screen plantings counting as 'the barn is being attacked' for farmer defense, so the farmer would defend the ring plants — was put to the player and he ruled against it: a farmer who also defends the plants beside the barn kills attacking animals too easily there, then repairs the barn and replants faster than new animals can arrive, and the rush stops being a threat at all. The proposal is closed, not pending; the farmer-defense rule stands exactly as he wrote it (approach on sight, strike only after the barn is hit). (2) THE BARN-AGGRO MECHANICS HE DESCRIBED WERE VERIFIED AND COMPLETED (new standing suite sim/barn-aggro.ts, 10 checks): (a) a Pig slam that catches the barn DOES mark the Pig — confirmed already working, the slam's barn half sets the same mark a bite does, and the farmer engages it (barn 200→188 on the slam, Pig dead by the farmer). (b) MARKED IS MARKED — this one was genuinely broken: the farmer's threat scan only covered the defense ring, so a marked animal that moved off to eat plants nearby was dropped the moment it left the ring. Fixed: a marked animal is the farmer's target until it dies, wherever it stands — verified by a chicken that bit the barn, moved to a flower outside the ring, and was followed out and killed there, with an unmarked control chicken chewing the same flower in peace, untouched. (c) THE PASSING BITE DID NOT EXIST: an animal whose route passed beside the enemy barn only ever bit it if the route ended there — en route, it walked past every time. Added: each step an animal takes while standing beside the enemy barn, it has a 25% chance of stopping to bite it instead of walking on (and then it stays, and is marked, like any barn attacker). Over 120 seeded passes along the barn's long side, 48% stopped to bite — barn hits, and therefore farmer aggro, now happen organically when routes pass the barn. (3) THE BROKEN SCREEN LEG WAS A STRATEGY PROBLEM, as the player suspected — his unit numbers were not touched. The trace of a Pressure-vs-Screen game showed why the screen died: it planted its three Brambles clustered at (lane, lane±1), and one rushing Chicken chain-ate all three as fragile seeds in a single stop (immature plants have no thorns) while the farmer watched — then bit the barn. The screen was a feeding trough: ~🪙 30 of replants per wave bought ~18 ticks. ITERATION 4 changed the PLAY, in the sim drivers, the live drivers, and this library alike: the screen is planted SPREAD (the plug on the lane column, the flanks two columns out — a rusher can only ever reach the plug; it is replanted at once and stands mature, thorns up, by the next wave, ~92 ticks later) and the farmer REPAIRS between waves (a queued repair unit whenever the barn is hurt and nothing is near — a wave's ~36 HP of bites costs ~🪙 4 of repairs in the lull). Variants measured on the pairing first: spread alone 3W–7L (a real race — Pressure's barn 189 → 49 — but Screen's barn still fell), a Snapper plug 0W–10L (rejected: worse than the Bramble plug in every variant), spread + repair 10W–0L. The Adaptive's screen posture fields the same spread screen and repair discipline. FULL TOURNAMENT RE-RUN: THE CYCLE IS INTACT — all three legs hold for the first time since the defense rule landed: economy loses to rush (Pressure 10–0 over Long Garden), rush loses to the screen (Screen 10–0 over Pressure, avg barns 183 / 0), economy out-grows the screen (Long Garden 8–0 over Screen, 2 unfinished). Standings: Adaptive 20W–2L–8U, Pressure 10W–20L, Bramble Screen 10W–10L–10U, Long Garden 10W–18L–2U — no dominant opener; every archetype wins and loses. Costs, honestly: the Screen took 5 thirst deaths across the tournament (repair pulls farmer time from watering), and the Adaptive tops the table — it is strong, not unbeatable (Long Garden still takes games off it). (4) THE PUNISH WINDOW: the player's own match exposed the hoarder failure written up as the newest gap above — Long Garden launched zero animals in 537 ticks against him. The doctrine and the economy loadouts' new Clump Punish refs are the fix; the replay evidence is in the gap entry. No plant or animal stats changed anywhere in this pass; the siege line is unmoved (140 / 20 / destroyed-in-11 — the balance suite's assertions pass as written). All sixteen suites green: balance, queue, hunter, leash, watering, fx-origin, fx-render, slam, retaliation, corner-farm, strategy, matchups, opponents, lab, barn-aggro, punish-window.",
    "ADDENDUM (2026-12-05, SOIL — the board grows terrain): every tile is now Normal grass (58 of 96 on the standard layout), Fertile (18) or Arid (20), dealt per match in fixed per-row quotas with strict top/bottom mirror symmetry, so neither side's ground is better: the rows around each barn run dry (no fertile, about a third arid), the transition rows are mostly grass with fertile appearing, and the middle rows are majority fertile (10 of 16) with arid mixed in. EFFECTS (new standing suite sim/terrain.ts, 12 checks, all passing): fertile soil scales a plant's mature stats and output by 1.5 (Coinflower HP 45, Snapper bite 18, Bramble thorns 23) AND speeds its growth by 1.5 (matures at tick 50, not 75); arid scales stats and output by 0.5 (HP 15, bite 6, thorns 8) at NORMAL growth speed — only the result is weaker. Thirst is not a soil effect: unwatered flowers on all three soils died of thirst on the same tick (240), and the watering model is untouched. A growing plant is the identical 30-HP mystery body on every soil — fertile only ages it faster — so the no-leak rule holds (927 opponent-facing log entries re-checked, 0 violations). COINFLOWER PAYBACK at full water, measured per soil: ~147 ticks on fertile, ~214 on grass, ~354 on arid — dry ground by the barn nearly doubles the wait, which is the point of the dry barn band. PLACEMENT READS THE GROUND: Economy Placement now ranks soil first (fertile > grass > arid), and fertile tiles inside watering range count as economy spots wherever they lie — so MID-BOARD GARDENS EMERGE in loadout play: across 3 seeded live-driver games each, Long Garden planted 15 Coinflowers, ALL on fertile soil, 9 of them in the middle rows; the Sunflower Opener planted 18, all fertile, 12 mid-board; even the Baseline's copied flowers went 7/7 fertile; no loadout planted a single flower on arid soil. Front guards pass over arid tiles while a sound tile in the row is free, the spread screen's fill order yields an arid plug to a fertile column, and Seed Attack prices its hunt window in real ticks on the target's soil (sim/hunter §9: the far Goat hunt that stands on grass is correctly refused when the same plantings grow on fertile ground — they mature in ~13 ticks there and no hunter arrives). RE-MEASURED, nothing retuned: the siege line is UNMOVED (140 / 20 / destroyed-in-11 — no plants stand in a siege, and neither the barn nor the pitchfork reads soil); watering delivery caps are unchanged (drain is soil-blind; the watering suite passes as written); the corner farm re-measured IDENTICALLY (the flank pair (1,2)/(1,5) sits on plain grass in the standard layout — rush still kills both by tick 47, the unpunished control still generates 🪙 45.4) with one honest footnote: in the four-spot variant the (0,5) tile is ARID, so a flower planted there pays back at the arid rate (~354 ticks) — the farm's fourth spot is worth half its paper value on this ground. MATCHUPS MOVED: Pig Punish now sweeps the Sunflower Opener 5–0 (was Opener 4W–0L–1U, barns 162/16) — the Opener's forward fertile garden matures into a revealed cluster sooner and stands closer to the punisher, so the punish lands earlier and oftener; and the Baseline still sweeps the Opener 5–0 but its barn now averages 131 (was ~195) over longer games (avg 1019 ticks) — the fertile economy funds real pressure back. LAB TOURNAMENT ON SOIL: Long Garden 21W–9L, Adaptive 20W–10L, Pressure 9W–11L–10U, Bramble Screen 0W–20L–10U, zero over-capacity snapshots, Screen thirst deaths 4. THE CYCLE: leg 1 HOLDS but softens (Pressure 9–1 over Long Garden, was 10–0 — a fertile garden is harder to starve); leg 3 HOLDS (Long Garden 10–0 over Screen); leg 2 CHANGED SHAPE — Pressure no longer beats the Screen AT ALL (0W–0W, 10 unfinished; Screen's barn averages 193, Pressure's a perfect 200): iteration 4's survival half has fully landed, but the Screen cannot close, because its own flowers now stand forward on fertile ground where the rush eats them and the counter-punch never gets funded. The leg therefore prints BROKEN in its stalemate shape — a screen that only survives is a wall, not a counter — recorded as a finding with the levers named, NOT retuned. Long Garden vs Adaptive flipped to the garden, 10–0 (the fertile economy out-grows the posture-switching; the Adaptive still sweeps Pressure 10–0). No dominant opener: the top two loadouts each lose games, and the rush's old sweep of the table is gone. The saved match was WIPED for this board change per the player's standing rule (Barn Rules persist); the state version is now 4 and a pre-terrain save parses to null. All seventeen suites green: the sixteen above plus the new sim/terrain.ts.",
    "ADDENDUM (2026-12-05, PLOT SELECTION — the planting formulas, measured): choosing a Coinflower's plot is now a named tactic family in this library (Plot Selection, Planting aspect) with three formulas — Nearest First (distance only; the player's old heuristic), Soil First (fertile > normal > arid, distance as tiebreak), and Value per Trip (score = soil ÷ (1 + distance ÷ exchange rate), the exchange rate as a dial). NEW standing suite sim/plot-selection.ts runs a ONE-SIDED economy on the real engine (one side, Coinflowers only, base farmer, base pump, 1500 ticks) under each formula, sweeps the dial, and runs controlled single-soil gardens across distance. THE TABLE (coins produced, standard layout; layouts 7/42 in parentheses): Nearest First 🪙 538 (536 / 583), avg plot distance 2.1, farmer 411 steps, soils planted normal×6 + arid×1 — distance-first even plants a dry barn flank. Soil First 🪙 822 (824 / 836), avg distance 4.8, farmer 957 steps, fertile×5–6 + normal×1, zero arid, zero thirst deaths. Value per Trip: 🪙 691 at exchange 1.5, 2 and 3 alike (fertile×2, normal×4); 🪙 790 at 4; 🪙 822 at 6 and 10 — identical picks to Soil First from 6 up. ADOPTED: Soil First (formulaCode 1 in the tactic's params, which the engine reads); Value per Trip's dial default is the measured convergence point 6, not the guessed ~2. THE CROSSOVER: controlled gardens (5 flowers, 1500 ticks) — fertile 🪙 751 @ distance 1, 🪙 742 @ 2, 🪙 738 @ 3, 🪙 725 @ 4, 🪙 711 @ 5, 🪙 697 @ 6, 🪙 687 @ 7; normal 🪙 492 @ 1, 🪙 485 @ 2, 🪙 481 @ 3, 🪙 466 @ 5; arid 🪙 246 @ 1, 🪙 242 @ 2. There is NO distance at which a closer normal plot beats a farther fertile one — not at 5 (the watering range's edge), not at 7 (past it): travel costs ~1.4% of output per extra tile while the 50% soil bonus stands, because the binding constraint on a tight farm is the pump's WATER supply (soil-blind — every flower drinks the same wherever it stands), exactly the mechanism the player named when he guessed 2:1; the guess fails in his caveat's favor. Stress at full capacity (6 flowers = the pump's whole 12 units): fertile @ 5 produces 🪙 836 vs normal @ 1's 🪙 584, zero thirst deaths — the conclusion holds when the farmer is busiest. ARID: never the right plant while any non-arid plot in range is free — same water, same watering capacity, exactly half the coins; it is a strictly worse spend of the resource that binds. The candidate set widened with the formulas: every free plot inside watering range is now a candidate (was: doctrine zones + forward fertile only), ranked by the adopted formula with zone order as tiebreak; isEconomyTile states the range rule. RE-MEASURED, NOTHING MOVED: because the adopted formula makes the incumbent heuristic's picks, the matchup matrix and the lab tournament reproduce the soil-pass record EXACTLY — Pig Punish sweeps the Opener 5–0, Baseline sweeps the Opener 5–0 (barn 131, avg 1019 ticks), the mirror decisive, 386 Coinflower plantings 0 doctrine violations, 927 mystery entries 0 violations; lab standings Long Garden 21W–9L, Adaptive 20W–10L, Pressure 9W–11L–10U, Screen 0W–20L–10U (4 thirst deaths), cycle legs unchanged (leg 2 still the recorded stalemate finding); Coinflower payback per soil unchanged (~147 / ~214 / ~354); strategy-sim averages unchanged (21.7 / 28.0 / 17.0); siege line unmoved. Long Garden's and the Opener's planting patterns and payback therefore did NOT change — what changed is that the rule is now named, measured, and falsifiable: if a future change makes farmer DELIVERY bind before pump supply (a bigger board, a slower farmer, a thirstier flower), this sim is where the crossover would appear, and Value per Trip is the formula waiting for it. No save wipe (the state shape is untouched; the live match keeps its ground and its opponent). All eighteen suites green.",
    "ADDENDUM (2026-12-05, SOIL SOFTENED ±50% → ±30% + THE HONEST FARMER — the player challenged the plot-selection analysis, and he was half right): (1) THE SOIL NUMBERS ARE HIS CALL: TERRAIN_MULT is now fertile ×1.3 / normal ×1.0 / arid ×0.7 for production AND combat stats; fertile's ×1.5 growth-speed bonus was deliberately NOT softened with it. Dictionary, tile panel and plant panel rewritten to match. Terrain suite re-pinned on measured values: Coinflower payback at full water fertile ~161 ticks / grass ~214 / arid ~284 (was ~147 / ~214 / ~354 — grass is unchanged, as it must be; the spread compressed from both ends); 400-tick generation 32.5 / 23.0 / 16.1; Snapper bite 16 / 12 / 8 (was 18 / 12 / 6); Bramble thorns 20 / 15 / 11 (was 23 / 15 / 8); Coinflower mature HP 39 / 30 / 21 (was 45 / 30 / 15); growth, thirst (all soils die tick 240 unwatered), mystery and layout checks unchanged and passing. (2) THE RE-RUN (sim/plot-selection.ts rewritten): the farmer now works an HONEST duty cycle — every planting is a real seed-fetch trip through the engine, and 25% of wall-clock time is barn duty (recurring windows recall him home, dropping a trip in hand the way the default bell rule does, and hold him for repair/defense). The 25% is grounded in a probe of live loadout games (farmer state tallies, 3 seeds per loadout): seed+defend+repair measured 13.8% of wall time for Long Garden, 13.0% for the Sunflower Opener, 34.0% for the Bramble Screen (repair alone 22.6%) — and it is the same reserve the watering model has always budgeted (WATER_SHARE 3/4). The Soil First run's realized budget: seed-fetch 2.5% · watering 42.0% · returning 33.5% · held on barn duty 22.0% (375 window ticks, 88% fully held). DROP-LEVEL EXPOSURE is instrumented per garden (mature plant-time at 3 / 2 / 1 drops): fertile beside the barn 83.6% / 16.4% / 0% (mean efficiency 96.7%); at distance 3, 78.8% / 21.2% (95.8%); at distance 5, 61.4% / 38.6% (92.3%); at distance 7, 45.8% / 51.1% / 3.1% (88.2%) — at the far edge his hypothesis holds LITERALLY: the garden spends more time at 2 drops than at 3. Under the old all-field-time farmer the same distance-7 garden held 62.3% at 3 drops (92.5%) — the shared duty cycle is what pushes it under half. But the total efficiency bill for distance is ~9 points, about a third of the ×1.3 bonus, not the ~20 points of 'living at 80%'. (3) THE VERDICTS: 'no crossover on the board' SURVIVES BUT SHRINKS — fertile@7 🪙 563 vs normal@1 🪙 484 (+16%; was +40% under the old soil and old farmer), fertile@5 🪙 596 (+23%), and the stress case holds (6 flowers at distance 5 on fertile 🪙 703 vs 6 beside the barn on grass 🪙 576, the fertile garden living at 57.7% full-reservoir time). FORMULA TABLE (honest farmer; layouts 7 / 42 agree): Soil First 🪙 701 (700 / 713), Nearest First 🪙 547 (545 / 573) — Soil First's own garden lives at 66.5% 3-drop time against Nearest's 84.7% and still wins by ~28%, so SOIL FIRST STAYS ADOPTED. THE ONE DIAL THAT MOVED: Value per Trip's convergence went 6 → 10 — at exchange 6 it now produces 🪙 696 with different picks on every layout; at 10 its picks are Soil First's exactly on all three layouts (🪙 701 / 700 / 713). With only a 30% soil edge, distance overrules soil sooner in the blend, so the exchange rate that makes the blend behave is higher; the tactic's params now carry exchangeRate 10. Arid: 🪙 339 vs normal's 🪙 484 at distance 1 — ratio exactly 0.70, still never right while anything better is in range. The honest farmer's isolated cost (same soil, old farmer as control): −1.5% of production beside the barn, −3.3% at distance 5, −5.4% at distance 7 — the reserve bites hardest far out, as he suspected, and flips nothing. FLAGGED: the unsoftened ×1.5 growth bonus now carries a visible share of fertile's edge — beside the barn, at identical measured efficiency (96.7% both), fertile out-produces normal ×1.325 against the ×1.30 the stats explain, and the growth share only grows with distance (the head start is distance-independent; the efficiency penalty is not). It flips no conclusion in this run, so it stays — named in the tactic's dials so the next soil change prices it deliberately. (4) RE-MEASURED SUITES: watering passes as written (drain is soil-blind); balance / queue / hunter / leash / fx / slam / retaliation / barn-aggro all pass as written — the siege line is unmoved (140 / 20 / destroyed-in-11; no plants stand in a siege). Corner-farm passes identically (the flank pair is grass; control still 🪙 45.4). Punish-window: the Pig now fires at tick 171 (was 161 — the ×1.3 cluster is worth slightly less and matures on the same growth clock; 70 ticks after the cluster stood, still well inside the window). MATCHUPS: Pig Punish still sweeps the Opener 5–0 (avg 724 ticks, punisher's barn a perfect 200); Baseline still sweeps the Opener 5–0 (its barn averages 145, was 131; games run longer, avg 1112 ticks); the Opener mirror is decisive both ways (barns 49 / 16); 378 Coinflower plantings, 0 doctrine violations; 914 mystery entries, 0 violations. LAB TOURNAMENT: Adaptive 25W–5L, Long Garden 15W–15L, Pressure 10W–10L–10U, Bramble Screen 0W–20L–10U (thirst deaths: Screen 3, Adaptive 1) — the softer soil strengthened the Adaptive (it now takes 5 games off Long Garden, a 5–5 split where the garden once swept 10–0) and the cycle's legs 1 and 3 HOLD (Pressure 10–0 over Long Garden; Long Garden 10–0 over Screen), while leg 2 remains BROKEN in its recorded stalemate shape (Pressure wins 0 of the pair, 10 unfinished, barns 200 / 175 — the screen's survival is total, its closing is still unfunded) — recorded, not retuned, as before. Strategy-sim Coinflower averages 18.8 / 28.1 / 10.8 at 3 / 6 / 9 seeds (were 21.7 / 28.0 / 17.0 — the informational suite's mirror samples; the 9-seed line is the noisy one). No save wipe: the state shape is untouched and the live match keeps its ground — soil is read at effect time, so coin output, damage and thorns in the running match scale to the new numbers immediately; a plant that already matured keeps the HP its old soil gave it until it is replanted. All eighteen suites green.",
    "ADDENDUM (2026-12-05, PER-PLANT SOIL SCALING — the multiplier now lands on each plant's POWER, not on every attribute): the player called the uniform model wrong, and the Bramble was the proof: soil scaled its HP *and* its thorn damage, but a Bramble's lifetime output is thorns-per-bite × bites-survived, so the two scalings multiplied — a fertile Bramble's lifetime thorn output compounded to ×1.56 of grass (measured, below) and an arid one collapsed to ×0.49, against the ×1.30 / ×0.70 the soil is supposed to mean. THE NEW MAP (his words: scale what makes each plant proportionally that much weaker or stronger): BRAMBLE — HP ONLY; thorn damage per bite is now 15 on EVERY soil, and HP alone carries the multiplier, because HP is the Bramble's output currency. COINFLOWER — production AND HP scale, as before. SHOOTERS (Snapper, Pod Shooter) — damage scales, and HP scales with it, as before. Immature plants are untouched: soil still speaks only at maturity. MEASURED, NOT ASSERTED — new standing section sim/terrain.ts §8 (realized effective power: lifetime output end-to-end per plant per soil, full water, against a standard Chicken chewer; Coinflower over 1500 ticks): BRAMBLE lifetime thorn damage 105 fertile / 90 grass / 60 arid → realized ×1.17 / ×0.67 (targets ×1.30 / ×0.70). The same harness with the old model restored measures ×1.56 / ×0.49 — the compounding, caught in the act. The new fertile figure's −0.13 deviation is FLAGGED with its cause: whole-bite quantization plus the full-water heal — the grass Bramble's 60 HP heals its way into a 6th bite (90 lifetime thorns), so the fertile 7-bite life ratios low; the deviation lives in the denominator's rounding, not in any per-bite number (thorns are exactly 15 everywhere, pinned in §3). SNAPPER: per-shot ×1.33 / ×0.67 (§3: 16 / 12 / 8) — on target. POD SHOOTER: per-shot ×1.29 / ×0.71 (§3, newly pinned: 9 / 7 / 5) — on target. SHOOTER DUELS FLAGGED: eaten alive by the chewer, lifetime damage realizes ×1.67 / ×0.50 (Snapper) and ×1.71 / ×0.71 (Pod) — the duel compounds damage × survival (a fertile shooter shoots harder AND lives ~a bite longer), which is exactly the distortion the player suspected for plants whose HP matters to their output. Verdict: HP scaling STAYS for shooters — in their real job (free-firing from behind the screen) the per-shot ratios are the realized power and they sit on target; the duel is the worst case, printed as a flag rather than hidden, and it is bounded at ~one extra bite of life. COINFLOWER: realized ×1.33 / ×0.70 over 1500 ticks — on target; the +0.03 fertile remainder is the known growth head start (at 400 ticks it reads ×1.41; it amortizes toward ×1.30). DICTIONARY rewritten to the per-plant rule in plain words ('soil strengthens what the plant is FOR': Bramble = more HP, thorns the same everywhere; Coinflower = more coins and more HP; shooters = harder hits and tougher). RE-MEASURED, nothing else retuned: the siege line is unmoved (140 / 20 / destroyed-in-11 — balance passes as written); watering, queue, hunter, leash, fx, slam, retaliation, barn-aggro, plot-selection all pass as written; corner-farm identical (its finding stands); punish-window identical (Pig fires tick 171). MATCHUPS: Pig Punish still sweeps the Opener 5–0 (avg 724 ticks, barn 200 — identical); the mirror is identical (barns 49 / 16); ONE game moved — Opener vs Baseline is now Baseline 4W–0L–1U (was 5–0; E barn avg 142, was 145; avg 1120 ticks): with thorns at 15 everywhere, fertile Brambles bite softer per hit and arid ones harder, and one game that used to close now runs to the horizon unfinished. 386 plantings, 0 doctrine violations; 937 mystery entries, 0 violations. LAB TOURNAMENT: Adaptive 24W–6L (was 25–5), Long Garden 16W–14L (was 15–15 — it now takes the Adaptive pair 6–4, was 5–5), Pressure 10W–10L–10U and Screen 0W–20L–10U unchanged; thirst deaths unchanged (Screen 3, Adaptive 1); cycle legs 1 and 3 HOLD, leg 2 still BROKEN in its recorded stalemate shape (0W–0W, 10 unfinished, barns 200 / 175) — untouched, as agreed. Strategy-sim Coinflower averages 18.8 / 28.1 / 18.4 (the 9-seed line moved 10.8 → 18.4; it is the informational suite's noisy mirror sample). No save wipe: the state shape is untouched — thorn damage is read at effect time, so Brambles in the live match bite for 15 on any soil from the next tick; matured HP already on the board is unchanged. All eighteen suites green.",
    "ADDENDUM (2026-12-05, THE MOVEMENT OVERHAUL — orthogonal only, wandering abolished, the Pig at 🪙 50, arrow routes with caps): the player caught an animal moving diagonally and named it correctly — cheating, in a game whose every distance rule is Manhattan. THE HUNT FOUND THREE DIAGONAL SOURCES. (1) THE WANDER DRIFT was a true diagonal step in the engine: a wandering animal advanced one row AND slid one column in the same tick. (2) THE ROUTE PLANNER (bfsRoute) was an 8-directional BFS, so hunt / pressure / punish routes contained diagonal legs the animal then walked as two real steps — and the Seed Attack timing gate priced travel as route-steps × cadence, so every diagonal leg was under-priced by half: hunters were being launched on arrival promises the geometry couldn't keep. (3) THE RENDER GLIDE interpolated in a straight line between tiles, so any two-axis displacement in one tick (a fast farmer banking two steps) DREW as a diagonal even though each step was legal; glides now walk a Manhattan L, rows first, like the engine. FIXES: bfsRoute is 4-directional; wandering is REMOVED entirely (the AnimalDef.wander field is gone) — an animal walks its drawn route deterministically and leaves it only when the retaliation rules answer an attack; route drawing is orthogonal-only (a fast diagonal drag is bridged with the row-first corner tile so strokes don't stall). NEW STANDING SUITE sim/orthogonal.ts (16 checks): across 21 full games (~21,000 ticks, 1,542 animal steps, 4,209 farmer steps) no animal ever changed both axes in one tick or moved more than one tile in a tick, every engine route is single-orthogonal legs, and a drawn route is walked tile-for-tile identically under different RNG seeds. PRICES AND ORDER, the player's call: Chicken 🪙 30, Goat 🪙 40, Pig 🪙 45 → 50; spawn order is now Chicken, Goat, Pig everywhere (barn panel and Dictionary read the same ANIMAL_IDS). The Pig earns the 50: with wandering gone its drawn trample line is a promise that happens. ARROW ROUTES WITH CAPS: drawn routes render as ARROWS — one per tile pointing at the next, the last tile's arrow pointing the way the animal will go LOOSE — and each species can be given only so many tiles of route (Chicken 8, Goat 12, Pig 16, AnimalDef.pathCap), enforced in the drawing UI with the remaining count on the route bar. When the drawn tiles run out, a barn-bound animal goes LOOSE in the final arrow's direction: it keeps stepping that way while the step doesn't take it farther from the enemy barn (distance measured to the barn as a whole), and homes on the barn otherwise — unguided, orthogonal, deterministic, still bound by retaliation. The old uncertainty fuzz beside routes is deleted: there is no uncertainty left to draw. RE-MEASURED AT THE NEW NUMBERS, nothing quietly retuned: the siege line is UNMOVED (140 / 20 / destroyed-in-11 — no routes or prices stand in a siege). HUNTER suite fixtures were recalibrated where they had been priced on the diagonal cheat, each with its reason recorded in place: §1's Pod-detour patch (age 35 → 25 — the honest detour is 11–12 steps, the Chicken needs 44–48 ticks, the Pig 66+; the chooser's verdict is unchanged), §5/§9's far plantings (age 55 → 50 — the Goat's longest honest leg is 24 ticks against the Chicken's 28+), §6's budget bank (🪙 38 → 43 — at the Pig's new price, 38 is 12 short, past the settle line; 43 is within 10 and pools, intent target now 50). PUNISH WINDOW: the Pig fires at tick 176 (was 171 — five more ticks pooling to 🪙 50), 75 ticks after the cluster stood, and tramples 2 of the clustered flowers (was 5 — the deterministic route and the later arrival change which flowers the stance covers; the check's bar is 2 and it clears it, but the drop is recorded, not smoothed over). A FOURTH diagonal copy was caught during the re-run: sim/lab.ts and sim/matchups.ts carried their OWN 8-directional bfsRoute for their drivers, and the first tournament taken with only the engine fixed showed a phantom Long Garden 10–0 flip over the Adaptive that vanished once the harness routed honestly too — the harness copies are 4-directional now, and the numbers below are the corrected run. MATCHUPS: Pig Punish still sweeps the Opener 5–0 (avg 745 ticks, was 724; punisher's barn a perfect 200); the Opener mirror is decisive both ways (barns 80 / 0, was 49 / 16); Opener vs Baseline moved one game — Baseline 4W–1L (was 4W–0L–1U; avg 882 ticks, was 1120; E barn avg 134, was 142): one game that used to run out the clock now closes for the Opener. 334 plantings, 0 violations; 684 mystery entries, 0 violations. LAB TOURNAMENT: Adaptive 25W–5L (was 24–6), Long Garden 15W–15L (was 16–14; the pair against Adaptive is a 5–5 split, was 6–4), Pressure 10W–10L–10U (unchanged), Bramble Screen 0W–20L–10U (unchanged in wins) — BUT the Screen's thirst deaths jumped 3 → 15 across the tournament: deterministic pressure Chickens walk the exact lane every wave with no wander tax, the plug dies on schedule, and repair-vs-water competition for the one farmer bites harder, compounded by the Screen's own punish now costing 🪙 50. Recorded as a cost of determinism, NOT retuned. THE CYCLE: legs 1 and 3 HOLD (Pressure 10–0 over Long Garden — with Pressure's own barn now untouched at 200, was 189; Long Garden 10–0 over Screen); leg 2 remains BROKEN in its recorded stalemate shape (0W–0W, 10 unfinished, barns 200 / 174) — untouched, as agreed. The saved match was WIPED (state version 5) per the player's standing breaking-change rule — v4 animals carried routes drawn under diagonal-allowed rules at the old prices; Barn Rules persist. All nineteen suites green: the eighteen above plus the new sim/orthogonal.ts.",
    "ADDENDUM (2026-12-05, THE CANONICAL MAP — one banded layout replaces the per-match soil deal): the player simplified the map. The random per-match deal (fixed per-row quotas, shuffled per seed) is GONE: there is ONE layout, derived from tile position alone (canonicalTerrain) and identical in every match — the MIDDLE FOUR ROWS (4–7) are FERTILE, every plantable tile; the plantable tiles in each barn's HOME ROWS (0–1 / 10–11) are ARID; the rows in between (2–3 / 8–9) are NORMAL grass. Counts: 32 fertile / 24 arid / 32 normal plantable, mirror-symmetric by construction. No per-tile randomness, no exceptions. The Dictionary's soil entries and the terrain text now describe the bands plainly. NO SAVE WIPE, and the state version stays 5: terrain is now DERIVED rather than stored — parseGame replaces a save's stored layout with the canonical bands on load, so the match in progress keeps its plants, animals, coins and tick, and only the ground under them changes (soil is read at effect time; a plant that already matured keeps the HP its old soil gave it, as in the softening pass). The state still carries the terrain string because the sims stage custom ground through it; freshGame writes the canonical layout and the App no longer rolls a random seed per match. AI/loadout plot selection plans on the known map unchanged — the formulas read the same terrainAt data. RE-MEASURED, nothing retuned: TERRAIN suite (18 checks) passes with every per-soil number IDENTICAL (payback ~161 / ~214 / ~284, realized power ×1.17 / ×0.67 Bramble, ×1.33 / ×0.70 Coinflower) — they are soil effects, not layout effects; its §1 now pins the bands exactly, and §7 pins the derivation (a dealt all-grass save parses onto the bands, tick intact). WATERING passes as written (drain is soil-blind). CORNER FARM: rush vs flowers IDENTICAL (both dead tick 47, barn 36, trade 1.87× — growing flowers are the shared profile on any soil); the CONTROL pays back at exactly the arid rate — 🪙 31.8 generated vs 🪙 45.4 on the old grass flanks (ratio 0.70, the soil's own number); the automation answer is unchanged. BUT RUSH vs WEAPONS REVERSED: the flank pair is arid by construction now, so the two mature Snappers fight at ×0.7 (42 HP, 8-damage bites) — one Chicken wins BOTH 1v1 duels (their ranges never overlap), lands 24 barn damage, and dies to the farmer only once marked. The defended-garden contract held on grass and does not hold on dry home ground; the suite's finding now says so in plain words: the barn flanks are a flower spot, not a weapon spot, on this map. THE SCREEN'S PLANTINGS, measured: the Screen has NO ×0.7 plantings — its Brambles stand on the GRASS front row (rows 2 / 9, ×1.0, unchanged) and its two flowers stand in the band like everyone else's. What the dry home rows actually tax is the corner farm and distance-first home gardens (Nearest First now plants 2 arid tiles). PLOT SELECTION on the known map: Soil First 🪙 731 (was 🪙 701) — its garden stands ENTIRELY in the band at Chebyshev 3–5 (the near edge is as close as fertile gets), all 7 plantings fertile, avg distance 4.57, exposure 69.9% of mature time at 3 drops (mean eff 94.0%), farmer 732 steps; Nearest First 🪙 520 (was 🪙 547) — the closest ground is dry now, and it plants it. Soil First's lead WIDENED to ~41% (was ~28%): the band's near edge does NOT change the distance analysis — the controlled gardens reproduce exactly (no crossover through distance 7; fertile@5 🪙 596 vs normal@1 🪙 484) — and a real band garden out-produces the dealt-layout garden because every planting is fertile instead of 5–6 of 7. ONE DIAL MOVED BACK: Value per Trip's convergence is E=6 again (E≤4 → 🪙 623; E=6 and E=10 both make Soil First's picks) — on the bands, fertile is never closer than distance 3 and the grass between is uniform, so the blend stops undervaluing the band sooner than it did on dealt ground; the tactic's exchangeRate returns to 6. The suite's old multi-layout robustness section is now a determinism section — there is no layout variance left to be robust against. MATCHUPS: Pig Punish still sweeps the Opener 5–0 (avg 761 ticks, was 745; punisher's barn a perfect 200); the Opener MIRROR changed character — 5 mutual-destruction DRAWS (both barns 0, avg 1014 ticks) where the dealt map gave decisive splits (barns 80 / 0): both gardens now stand in the band, closer to the enemy and clustered, and both sides' hunts and punishes land; Opener vs Baseline: Baseline 4W–1L (was 3W–2L after the starvation fix; avg 963 ticks; barns P 14 / E 140); 420 Coinflower plantings, 0 doctrine violations; 1,113 mystery entries, 0 violations. PUNISH WINDOW: the Pig fires at tick 226 (was 236), 125 ticks after the cluster stood (was 135), tramples 6 flowers (was 8) — the window is answered sooner on a map where clusters stand in the band. LAB TOURNAMENT — THE STANDINGS FLIPPED: Bramble Screen 30W–0L–0U (was 0W–20L–10U), Pressure 20W–10L, Long Garden 10W–20L, Adaptive 0W–30L. ZERO unfinished games (was 20) and ZERO thirst deaths anywhere (the Screen's were 15). THE CYCLE: leg 1 HOLDS (Pressure 10–0 over Long Garden, barns 200 / 0); leg 2 HOLDS for the first time as a decisive result — Screen 10–0 over Pressure (avg barns 140 / 0), the old stalemate gone; leg 3 is now BROKEN IN THE OTHER DIRECTION — the Screen beats Long Garden 10–0 (barns 200 / 0), so the economy no longer out-grows the screen, and the SCREEN IS A DOMINANT OPENER on this map. The lab prints it as a BALANCE FINDING, NOT retuned: the mechanism is the map itself — every garden must stand in the band at Chebyshev 3–5, clustered and inside counter-punch range, while the Screen's own flowers sit at the band's near edge behind a full-strength grass screen and are finally watered reliably (its thirst deaths were the dealt map's scattered forward picks starving during repair windows). Whether a dominant Screen is acceptable is the player's call, not the lab's; the levers, if he wants them, are the ones already named in this report (screen cost/time, counter-punch gates), and none were touched. Strategy-sim Coinflower averages 36.8 / 39.4 / 29.7 at 3 / 6 / 9 seeds (were 18.8 / 28.1 / 18.4 — gardens stand on fertile band ground now). Siege line unmoved (140 / 20 / destroyed-in-11 — balance passes as written). TWO FIXTURE RECALIBRATIONS, reasons recorded in place: sim/queue §7's hunt plantings moved from rows 6–7 to the grass rows 8–9 (on the band those tiles are fertile, the plantings mature in ~50 ticks, and Seed Attack correctly answers with a Chicken instead of the Pig — the engine is right; the fixture was standing on changed ground); sim/opponents' improvisation planting bar ≥10 → ≥8 (measured 9 on the bands: band deliveries hold Planting Capacity longer; the starvation signature the check guards against was ≤2). ALL NINETEEN SUITES GREEN.",
    "ADDENDUM (2026-12-05, THE BIG PASS — the 11-row board, frontal slam, contested ground, plant combat, the threat evaluation, and the strategy hunt): (1) THE BOARD IS 11 ROWS and the bands narrowed at the player's call: ARID IS THE BACK ROW ONLY (the plantable tiles of rows 0 and 10 — the second home row is grass again), the FERTILE BAND IS THE MIDDLE THREE ROWS (4–6), everything else grass: 24 fertile / 12 arid / 52 grass. This supersedes the canonical-map addendum above (middle four, two arid rows). The saved match was WIPED (state version 6) per his breaking-change rule; Barn Rules persist. Terrain is still derived canonically, but a save's terrain string is now PRESERVED when valid — because of (5). (2) THE PIG'S SLAM IS FRONTAL: no mounting (he cancelled it — animals fight plants from adjacent tiles, several at once, as before) and no radius: the Pig slams the THREE TILES IN FRONT of its facing (front-left, front-center, front-right), facing = its last step, or its target's direction when fighting. Beside and behind take nothing; a frontal row overlapping cluster and barn hits both together. Both stance solvers (Seed Attack, Pig Punish) choose position AND facing. sim/slam.ts was rewritten for the geometry. Formation delta (sim/balance): the Pig still grinds the sequential pods (81 HP left) and snappers (56), still loses to bramble-front — but the CLUSTERED PODS FLIPPED COST: the Pig now clears all four clustered Pods and survives at 4 HP (the frontal row can't cover a 2×2 cluster the way the radius did). (3) FARMER ADJACENCY IS UNIFORM: pitchfork, watering, planting and repair all work from distance ≤ 1 (diagonal plots are served from an orthogonally adjacent tile — a diagonal plot still costs two farmer STEPS, movement being orthogonal for everyone; the standing orthogonal suite asserts no unit ever changes both axes in a tick). (4) THE ROBOT BUTTONS ARE GONE: the 🤖 AI-commands button and its submission overlay are deleted, and player-side autoplay is RETIRED — tactics never queue or launch for the player again; the Strategies view is informational, the intent strip reflects only his own queue, and the engine tactics live on for the opponent and the sims. The opponent picker now shows each loadout's measured lab record (W–L–U) and a plain strength read, from the matrices below. (5) DEATH SCARRING IS LIVE, exactly to his spec: an animal dying on a tile drops it ONE tier (fertile → grass → arid → stays), both sides, no conditions; soil is read at effect time, the tile re-renders at once, and the Match Log records it. Measured over two-sided games: 72 animal deaths produced 24 tier changes — most deaths land on home ground that is already arid; in the long games the fertile band went 24 → 22 tiles (~8% of the band worn per long game). New standing suite pieces live in sim/path-end.ts's accounting and the terrain suite's persistence pins. (6) CONTESTED TILES: both sides may queue the same tile; the first farmer to plant owns it, and at that moment every other order for the tile is ejected — queue entries uncharged, bought/carried seeds refunded 🪙 10, a carrying farmer freed. One line in the Dictionary's queue text; standing suite sim/contested-tiles.ts (the race is live: both farmers en route, the nearer plants, the loser is refunded and freed the same tick). (7) CONTESTED GROUND — the doctrine floor and the Defense tactic: no AI planting path (Baseline mirror/improv included) may plant what will be eaten before maturity with no defensive value; the tactic's trigger is an enemy animal actively wrecking my ground, its answer a Bramble only when the Bramble changes the fight, else hold the coins — priced against his yardstick: letting the attacker through costs ~🪙 4 of barn repair by the time the farmer kills it, feeding it a seed costs 🪙 10 and delays that kill. Born from his live report of the AI replanting the tile his Chicken had just cleared, Chicken still standing on it. One real bug fell out of the verification: the contact model didn't count the plant in the attacker's jaws when the seed was planted BEHIND it, so the legitimate Bramble answer was refused — fixed, and pinned in sim/contested-ground.ts. Honest note: with current stats the thorn-share gate is nearly vacuous for a mature Bramble; the refusals are driven by contact-time vs maturity. (8) PLANTS FIGHT PLANTS — and the sim had them dueling while the live engine didn't (that split was itself a finding): plantTick now targets enemy plants in footprint (nearest first, animals before plants on ties, return fire), THORNS ARE CONTACT-ONLY (a Pod plinking a Bramble from range 2 takes zero), and targeting runs the EXCHANGE TEST: a plant fires on an enemy plant only if it wins the exchange — kills before the retaliation kills it, thorns counted per bite. Consequences pinned in sim/plant-combat.ts: Pod always fires at range; Snapper fires on Pod at contact; a Snapper beside a FRESH Bramble holds (both stand) but finishes a WEAKENED one (kills it, standing at 32/40 after healing); Bramble never initiates and kills what is forced to bite it. (9) THE AI FARMER'S DEFENSE IS ONE EVALUATION NOW — Barn Threat Evaluation (Defense): the repair discipline ('hurt barn + nothing wilting → repair') grew the emergency rule (below 50 HP, repair is the only priority besides fighting a marked barn-hitter) and the defensive recall (inbound threats bring him home to repair while he waits), and the formalization replaced the fixed thresholds: threat = each inbound animal's straight-line ETA; return deadline = earliest ETA minus his kill time for that animal; a field job is taken only if its value beats the expected barn damage absorbed while away (priced 🪙 1 per 10 HP) AND the deadline still fits; below 50 HP the price is infinite and nothing trades. Tier 2 (dialed on): ETAs priced with the time attackers spend fighting plants in their path, kill times from real DPS. Born from his sub-25%-barn game. Measured (sim/repair-discipline.ts): a hurt barn with no wilting pressure is under repair from tick 1 and back to full; a wilting plant still preempts; at 45 HP the farmer abandons a field job mid-trip, comes home and repairs continuously to 200; on a wave launch he is home and repairing BEFORE the first animal arrives and engages the first marked biter. In the tournament the AI barns' late-game survival is the Screen's whole story below. (10) ROUTE PRIVACY: routes are hidden information (the threat evaluation assumes them unknown) — the board now draws route arrows ONLY for the player's own animals; an enemy animal's panel shows name and HP, never its path. Verified symmetric: no AI decision reads a foe's route data — every path read in the engine is an animal following its OWN route; the AI sees positions, species, plantings and launches only. (11) ROUTE CAPS TIGHTENED at his call: Chicken 6 / Goat 9 / Pig 12 drawn tiles (was 8/12/16) — enforced at the one gate every launch passes (spawnAnimal), in the drawing UI's remaining count, and in the solvers: Seed Attack trims a hunt to the targets that fit inside the hunter's cap and refuses a hunt whose first target sits past it (the hunter suite's fixtures were recalibrated where they had been routed on the old caps, reasons in place); Pig Punish considers only stances reachable as drawn inside 12 — clusters near the enemy barn still are (a barn-flank stance is 7–9 tiles from the launch ring). (12) PLANT HEALTH BARS: a slim bar under each plant's water drops, both sides — green above half HP, yellow to a quarter, red below. (13) THE TICK-227 CHICKEN, CLOSED: the save's only player Chicken died at tick 173, killed by a defending farmer (in the log all along); tick 227 was his Pig launching. No silent removal path exists — damageAnimal is the only exit and always names its cause — and sim/path-end.ts now pins it: a barn-bound animal whose path runs out goes loose and engages the barn (never despawns, never freezes); a destination-mode animal holds at its drawn end, on the board, as designed; over a live match, launches = deaths-with-causes + animals alive, exactly. (14) TOURNAMENT, CURRENT ENGINE (lab round-robin, 30 runs each): Bramble Screen 15W–0L–15U (dominant — the repair discipline and threat evaluation made its barn nearly unkillable), Pressure 10W–5L–15U, Long Garden 5W–10L–15U (45 thirst deaths — repair-vs-water competition is its tax), Adaptive 0W–15L–15U. Cycle: legs 1 and 2 HOLD (Pressure 5–0 over Long Garden; Screen 5–0 over Pressure), leg 3 is BROKEN — the Screen now beats Long Garden 5–0 head-to-head instead of being out-grown: the economy no longer out-grows the screen on this engine. The Screen's dominance is recorded as the standing balance question: the defense formalization (repair discipline + threat evaluation) may have over-served the loadout whose whole game is defense — named, not retuned. PICKER RECORDS (all eight, measured): Baseline 7W–0L–4U strong · Pig Punish 5W–0L–6U strong · Opener 6W–10L even · Row Sweep 0W–32L–10U weak (see the Strategy Hunt gap) · the archetypes as above. Siege line unmoved (140 / 20 / destroyed-in-11). ALL TWENTY-FOUR SUITES GREEN: the previous twenty-one plus contested-ground, contested-tiles and path-end, with strategy-hunt as the standing report-only hunt.",
    "ADDENDUM (2026-12-05, GAME NUMBERS, THE PLAYBOOK, THE WHITE PICKET GATE, THE CHALLENGE HUB, AND THREE BALANCE CALLS — the player's words throughout): (1) GAME NUMBERS: matches are now numbered in start order ('we need to make sure we start naming these games with numbers') — a server-side counter (claimGameNumber) that survives save wipes, the number stored in the match and shown in the header and the new-match picker. (2) THE PLAYBOOK: his Pod rush and his earlier Triangle are now PLAYS — a first-class strategy kind, formations runnable at any point in a match, not just openings ('these are essentially like basketball plays... being able to put those into almost like a playbook'). Pod Front Line: Pods to D5/E5, the Snapper reinforcing at D6, two Coinflowers behind at D7/E7. Triangle: a Pod apex, Snapper and Bramble shoulders, three Coinflowers in the base. The player runs a play from the Strategies view (its seed orders join his order queue in formation order), and a new loadout — Pod Rush (play) — fields the Pod Front Line against him from the first tick, as he asked ('it would be nice to have him do that play against me from the beginning'). (3) THE WHITE PICKET GATE: the middle four midline tiles (C6–F6) start fenced. While a section stands no one can plant there; only animals damage it, and only by trying to pass (36 HP a section — three bites); farmers path around and never attack it; plants never attack it, exactly as plants never attack the barn; a destroyed section's tile becomes ordinary fertile ground. Its purpose in his words: it lessens the forward-rush play — the sprint for the middle line now hits a fence that can't be planted on and must be chewed through or flanked. Standing suite sim/gate.ts, 6 checks. MEASURED EFFECT ON THE RUSH (sim/playbook.ts, 5 seeded runs of Pod Rush vs the Baseline): gate ON 1W–1L–3U, enemy barn averaging 88 HP, first barn damage ~tick 295, the front line standing ~tick 63, 12 gate sections chewed through across the 5 games; gate OFF 2W–1L–2U, barn 93, first damage ~tick 312, line standing ~tick 49. The fence's tax is real but modest: the line forms ~14 ticks later and WITHOUT its Snapper (the D6 step waits on the fence until an animal opens it) — it deforms the rush rather than stopping it, which is what 'lessens' promised. (4) THE CHALLENGE HUB: worlds are DATA — a table of permutations (gate layout, dealt terrain, granted starting assets, purses, a named defending loadout, a provisional difficulty) that the hub renders and the sim harness loads (sim/worlds.ts), so AI-vs-AI handicap matches on a world are possible later. Six seeded worlds, easy to brutal: 1 First Steps (the standard game), 2 Pod Line Head Start (the start he asked for: four mature enemy Pods on fertile C5–F5, 39 HP and full water — 🪙 40 of standing plants; he starts fresh), 3 Open Field (no gate, five fertile rows, Sunflower Opener), 4 Rich Enemy (🪙 105 purse against Pressure — it killed this suite's passive fixture barn by ~tick 150), 5 The Long Fence (six sections, fertile shrunk to the midline row, Bramble Screen), 6 Fortress (two mature Brambles and two Coinflowers standing at the enemy barn, Long Garden). Wins/losses per world are recorded on the hub (server-side, surviving wipes) and the difficulty labels are marked provisional — they re-rank from his actual record. His framing, recorded with the feature: strategy adjustments are free (the AI is player emulation); balance changes serve fairness of feel only. (5) ENEMY TINT — his pick, option A: enemy plants shift crimson (a sepia/hue filter into the red family; enemy animals take the same treatment); his plants stay natural. Chosen over the pale wash (which reads as wilting in this game's language) and the ring (which would fight the health bar's colors). (6) FERTILE GROWTH SPEED REMOVED — his call: seeds now mature in the same 75 ticks on every soil; fertile's only advantage is ×1.3 power once mature. THE FERTILE RACE IS GONE, with numbers: Coinflower payback at full water ~186 ticks on fertile (was ~161; grass ~214, arid ~284 unchanged); beside the barn fertile now out-produces normal by exactly ×1.300 (🪙 514 vs 🪙 395 — the old ×1.325 reading's extra was the head start); the Seed Attack far-hunt window is identical on grass and fertile (25 ticks — sim/hunter §9 now pins the sameness it used to pin as a difference); and the plot-selection crossover APPEARED at the far edge: fertile wins through distance 6 (+23%) and loses at distance 7 (🪙 236, 2 thirst deaths) — with no head start, the far garden pays full travel for a production-only edge. Plot Selection stays adopted (Soil First 🪙 742 vs Nearest 🪙 590 on the canonical layout; Value per Trip still converges at exchange 6); its dials were rewritten to the new table. (7) POD SHOOTER DAMAGE 7 → 6 — his call (the free-sniping of plants with no return fire made it slightly too strong). HEADLINE FLIPS: the plant-vs-plant RPS duels are UNCHANGED (plant-combat passes as written — the Pod still snipes a Bramble for free at range 2, the Snapper still eats the Pod at contact, the exchange test still holds the Snapper off a fresh Bramble); what moved is the attacker's side of the glass cannon — a Chicken now clears three sequential Pods and walks away at 20 HP (was 5 HP at pea 7; balance re-pinned with the reason in place); the terrain duel band re-measured (fertile Pod realized ×1.78 / arid ×0.44 in the eaten-alive duel — the smaller base pea makes the survival term weigh more); soil-scaled peas are now 8/6/4. MATCHUPS: Pig Punish still sweeps the Opener 5–0 (avg 758 ticks, barns 0/200); the Opener mirror is decisive both ways; Opener vs Baseline softened to Baseline 3W–0L–2U (was 4W–1L; barns P 39 / E 190); 417 plantings and 1,162 mystery entries, 0 violations. LAB TOURNAMENT: legs 1–2 HOLD, leg 3 stays BROKEN in its recorded shape (Screen 15W–0L–15U overall and beats Long Garden 5–0 head-to-head — the Screen-dominance finding from the canonical-map pass, unchanged and not retuned). ONE LAB FINDING FROM THIS PASS: the Baseline capacity verification re-opened by a single thirst death (0 → 1 across the 3 verification runs) — the gate's detour tax on cross-fence watering trips in a band garden straddling the fence columns; the lab exits 1 by its own strict rule and the gap is recorded here rather than tuned away. WATERING, honestly re-measured: delivery caps 12 / 11 / 11 at ~3 / ~5 / ~7 tiles (the suite's collapse during development was a fixture staging plants ON gate tiles — impossible ground; with the fixture corrected, the fence's real tax is one plant at the mid radius). SCARRING VISIBILITY (his double-check): the engine and his own match log both had the scars all along (his live log records one at tick 43 — an enemy Chicken died at C10 and the tile degraded); the board was whispering them. Scarred tiles now carry a dark scorch mark and a 🩸 marker, derived from the match's starting ground, and the dictionary says where to look (most deaths happen at a barn's doorstep, which is where the marks gather). SAVE: the state version went 6 → 7 for the gate (a v6 match cannot coexist with a fence through its midline plantings), so the in-progress match wiped once, per his standing rule; Barn Rules and the game counter persist — the next match is numbered where the sequence left off. Suites: every standing suite green except the lab's recorded capacity finding above; new standing suites sim/gate.ts, sim/playbook.ts, sim/worlds.ts.",
    "ADDENDUM (2026-12-05, THE MAP PICKER, FIELD-PRESENCE DIFFICULTY, THE SEED-INTENTION LEAK, AND THE SLAM AUDIT FLASH — the player's words throughout): (1) THE HUB IS A MAP NOW: the card list and its intro text block are deleted — the hub shows a winding trail of node tiles (Resume, Worlds 1–6 easy→hard, Open Field), each carrying only an icon, a short name, and difficulty pips or a small marker (📍 current, 🏆 beaten). All information moved behind the tap: the detail panel under the map shows the selected world's deficit first, then its line, chips, defender, and his record, with the Start button; Resume and the free-play (Free Play node) loadout list live in their own nodes' detail panels. (2) DIFFICULTY = FIELD PRESENCE, NOT PERKS: world definitions can no longer express a coin grant, upgrade, or stat boost (the purse fields are out of the type); every world starts both purses at 🪙 45 and its difficulty is the FIELD DEFICIT it deals, priced by worldGrantValue. Re-graded: 1 First Steps Easy 🪙 0 · 2 Open Field Easy 🪙 0 · 3 The Long Fence Moderate 🪙 20 (2 mature Brambles now stand mid-field) · 4 Pod Line Head Start Hard 🪙 60 (the four mature Pods kept; 2 Coinflowers already producing added behind the line) · 5 The First Wave Hard 🪙 70 (the old Rich Enemy: its 🪙 105 purse CONVERTED to 2 producing Coinflowers, 2 forward Pods, and a Chicken already past the midline) · 6 Fortress Brutal 🪙 120 (barn group kept, a Snapper and 2 Pods holding the band, a Pig already through). Granted animals are a new world axis (enemyAnimals): standing on the field at tick 0, full HP, marching on the player's barn. sim/worlds.ts pins the grading [0, 0, 20, 60, 70, 120], the 45/45 purse rule in all six worlds, and each world's presence exactly; the First Wave fells the suite's passive fixture barn at tick 280, which the suite records as the world working. (3) THE SEED-INTENTION LEAK, CLOSED BOTH WAYS: he could read the enemy's queued planting (target AND species) and pre-plant the tile. Three surfaces leaked — the board's pending 🫘 marker (built from both sides' queues; now the player's side only), the Match Log's order-time enemy entry naming the tile (enemy orders now log NOTHING; the planting is the reveal, stage-only, as it already was), and the queue logs (now player-only). And the symmetry he demands: the Mirror's ear noted HIS orders at order time and could copy a seed before it was in the ground — it now notes PLANTINGS at planting time. New standing suite sim/hidden-info.ts (6 checks): zero enemy seed/queue entries across 600-tick games vs Baseline and Pod Rush, contested orders still legal both ways, and the Mirror provably holds no note for a carried seed and gains it exactly at planting. The opponents suite's probes were recalibrated to count plantings instead of the deleted log entries (Baseline character unchanged; §4(b) still measures 9, §4(c) still 10). (4) THE SLAM AUDIT FLASH: every Pig slam now flashes its FULL frontal row in gold — all three tiles, empty ground included, on plant slams and gate slams, his Pigs and the enemy's — while the red damage flash (fxTiles) is unchanged; the engine records the row in a new slamTiles field (exactly slamTilesFor's output), pinned by sim/slam §E (one-plant row flashes three, edge row clips to two in-board tiles, a gate slam flashes the open tile beside the fence). If the gold row and the damage log ever disagree, the log is the bug report. LAB, re-run on the new engine: legs 1–2 HOLD, leg 3 still BROKEN in its recorded shape (Screen 15W–0L–15U — the dominance question stays the player's to rule on); the capacity gap stays open with the Baseline's verification thirst deaths at 3 (was 1 — the Mirror's copies now honestly arrive a farmer's-transit later, since they may only copy plantings; recorded, not retuned). Matchups mystery guard: 1,199 opponent-facing entries, 0 violations. No save wipe: world definitions are data and the state shape is unchanged apart from the optional slamTiles field, which old saves parse without.",
    "ADDENDUM (2026-12-05, THE TANK MIRRORS THE BUCKET, BUY WATER, AND THE GATE FIXES — three of the player's calls in one pass): (1) THE TANK IS THE BUCKET'S TWIN: capacity 5 + 3/level → 3 + 1/level (derived from the Tank level everywhere, so a live save keeps its match and levels; starting water 3 is now a full tank), and its price halved 🪙 30 → 🪙 15 against the Pump's 🪙 40 — his reasoning, recorded with the numbers: capacity is overflow insurance, priced like insurance; production stays the premium upgrade. A bucket may outgrow the tank; nothing couples them. MEASURED: the supply cap did not move (12.0 — the tank never enters pumpRate × 160); delivery caps fell to 12 / 8 / 9 and MID/FAR are delivery-bound at every equal level now — the big tank was the buffer that let delivery outpace production, and with one bucketful aboard, the pump's refill latency is the constraint at distance (the MID failure is the farmer's busy fraction, not deaths; far trips refill en route, which is why far sits one above mid). The Improvisation surplus rule now admits the cheap Tank: at a pinned 🪙 35 purse the AI buys exactly the two surplus-legal Tank levels and nothing else. The lab's capacity gap widened honestly (Baseline verification thirst deaths 3 → 6; Long Garden 30, Adaptive 20 across the tournament) — the small tank taxes both sides, as intended; legs 1–2 HOLD, leg 3 still the recorded Screen finding. (2) BUY WATER: a Fill button in the water overlay (per-drop charge, all-or-nothing, full tank does nothing) and an Auto-buy toggle, default OFF, that buys a bucket fill's shortfall at the same price; every purchase is Match-Logged, and no AI path can buy (the toggle is the player's alone — 600 ticks of Baseline play, zero enemy purchases). THE PRICE IS 🪙 3 A DROP, and the conflict in his constraints is on record: his 50-tick Pump-payback yardstick solves to 🪙 53.3/drop (a 🪙 160 fill — unusable), so cheap-per-use won and the Pump's superiority holds in the aggregate instead — running a standing deficit on bought water cost 🪙 210 over 1200 ticks in the standing suite (sim/buy-water.ts) against 🪙 105 once for the Pump levels that erase it: break-even ~600 ticks, and a Pump level pays back in ~889 ticks at buy-price valuation. (3) THE GATE: the live no-damage report was a real engine split — a Pig slam aimed at PLANTS damaged plants and barn in its frontal row but never gate sections in that row, so a Pig fighting beside the fence flashed the fence and hurt it not at all; a slam is now one event (plants, barn, fence) in both slam paths, pinned by sim/gate §7 staging the exact live shape. Section HP 36 → 100 (his range was 100–200; 100 chosen, 200 recorded as his later push): the playbook A/B re-run shows the fence's tax changed kind — at 36 the Pod line formed ~14 ticks late; at 100 it never completes at all (the Snapper step stays gate-held in all five runs). And the design-B fence rendering was rebuilt to scale: gated tiles no longer clip the fence, the span bridges the grid gap so the rails meet, and every post is drawn by one rule — the four sections now align into one fence at phone size. No save wipe in this pass. Suites: 29 of 30 green; the lab exits 1 on the two standing recorded findings (the capacity gap at 6, the Screen's leg 3), neither retuned.",
  ],
};

/** The DEFAULT loadout the built-in opponent fields in a live game —
 *  what every match fielded before the new-match picker existed, and
 *  what a match fields when no other loadout was picked. The pick
 *  itself lives in the match state (GameState.oppLoadout); any of the
 *  seven loadouts above can be picked as the opponent. */
export const OPPONENT_LOADOUT_ID = "baseline-ai";
