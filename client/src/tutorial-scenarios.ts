import { ANIMALS, WATER_BUY_PRICE, freshGame, key, enqueueSeedOrder, queueRepairUnit, buyWaterDrop, buyUpgrade, upgCost, upgDef, type GameState, type Plant } from "./game";

export interface TutorialScenario {
  pigId?: number;
  damagedHP: number;
  repairOrdered: boolean;
  waterBought: boolean;
  waterKey: string;
  dropsBought?: number;
  pumpLevel?: number;
  bucketLevel?: number;
}

function homeFarmer(game: GameState) {
  const farmer = freshGame().sides.P.farmers[0]!;
  farmer.id = game.uid++;
  game.sides.P.farmers = [farmer];
  game.sides.P.seedQueue = [];
  game.sides.P.orderQueue = [];
}

function practicePlant(r: number, c: number, drops: number): Plant {
  return { side: "P", species: "coin", r, c, hp: 30, maxHp: 30, drops, age: 100,
    drainT: 0, atkCd: 0, kills: 0, coinT: 0, healT: 0, coinsGen: 0,
    lastHit: -99, flash: 0, fxTiles: [], fxT: 0 };
}

/** These controlled setups only run inside the disposable tutorial game. */
export function prepareTutorialScenario(game: GameState, step: number) {
  if (!game.tutorial) return;
  const side = game.sides.P;
  if (step === 23) {
    game.paused = false;
    game.speed = 1;
    side.coins = Math.max(side.coins, 80);
    side.autoRepair = false;
    side.autoBuyWater = false;
    side.barnHP = side.barnMax;
    side.animals = [];
    // A controlled, non-attacking garden keeps the demonstration predictable.
    side.plants = { [key(7, 1)]: practicePlant(7, 1, 3), [key(7, 6)]: practicePlant(7, 6, 3) };
    homeFarmer(game);
    const def = ANIMALS.pig;
    const pigId = game.uid++;
    game.sides.E.animals = [{ id: pigId, side: "E", species: "pig", hp: def.hp, maxHp: def.hp,
      r: 8, c: 3, moveCd: 0, atkCd: 0, flash: 0, fxTiles: [], fxT: 0, thornT: 0,
      path: [], pathFull: [], face: { dr: 1, dc: 0 }, attackMode: "enroute", barnTold: false }];
    game.tutorialScenario = { pigId, damagedHP: side.barnHP, repairOrdered: false, waterBought: false, waterKey: key(7, 1) };
  }
  if (step === 28) {
    game.paused = false;
    game.speed = 1;
    game.sides.E.animals = [];
    side.animals = [];
    homeFarmer(game);
    side.barnHP = side.barnMax;
    side.autoBuyWater = false;
    side.water = 0;
    side.upg.bucket = 0;
    side.upg.pump = 0;
    side.coins = Math.max(side.coins, WATER_BUY_PRICE * 6);
    side.plants = { [key(7, 1)]: practicePlant(7, 1, 1), [key(7, 6)]: practicePlant(7, 6, 1) };
    game.tutorialScenario = { damagedHP: side.barnHP, repairOrdered: false, waterBought: false, waterKey: key(7, 1) };
  }
  if (step === 31) {
    // Replaying this lesson starts from the base bucket, including via Previous.
    side.upg.bucket = 0;
    for (const farmer of side.farmers) farmer.bucketDrops = Math.min(farmer.bucketDrops, 2);
    side.coins = Math.max(side.coins, upgCost(upgDef("bucket"), side.upg.bucket));
    if (game.tutorialScenario) game.tutorialScenario.bucketLevel = side.upg.bucket;
  }
  if (step === 32) {
    // Pause on this lesson while the player buys all three drops, so the
    // farmer cannot depart early and accidentally repeat the one-drop trip.
    homeFarmer(game);
    game.paused = false;
    game.speed = 1;
    side.autoBuyWater = false;
    side.water = 0;
    side.coins = Math.max(side.coins, WATER_BUY_PRICE * 6);
    side.plants = { [key(7, 1)]: practicePlant(7, 1, 1), [key(7, 6)]: practicePlant(7, 6, 1) };
    if (game.tutorialScenario) game.tutorialScenario.dropsBought = 0;
  }
  if (step === 35) {
    homeFarmer(game);
    side.coins = Math.max(side.coins, upgCost(upgDef("pump"), side.upg.pump));
    if (game.tutorialScenario) game.tutorialScenario.pumpLevel = side.upg.pump;
  }

}

/** Return the next lesson only when the real simulation completes its task. */
export function tutorialScenarioProgress(game: GameState, step: number): number | null {
  const scenario = game.tutorialScenario;
  if (!game.tutorial || !scenario) return null;
  const side = game.sides.P;
  if (step === 23 && side.barnHP <= side.barnMax - 48) {
    game.sides.E.animals = game.sides.E.animals.filter(animal => animal.id !== scenario.pigId);
    scenario.damagedHP = side.barnHP;
    homeFarmer(game);
    return 24;
  }
  if (step === 24 && scenario.repairOrdered) return 25;
  if (step === 25 && side.barnHP >= scenario.damagedHP + 10) return 26;
  if (step === 26 && side.autoRepair) return 27;
  if (step === 27 && side.barnHP >= side.barnMax) return 28;
  if (step === 29 && scenario.waterBought) return 30;
  if (step === 30 && Object.values(side.plants).some(plant => plant.drops >= 2)) return 31;
  if (step === 31 && side.upg.bucket > (scenario.bucketLevel ?? 0)) return 32;
  if (step === 32 && (scenario.dropsBought ?? 0) >= 3 && side.water >= 3) return 33;
  if (step === 33 && Object.values(side.plants).every(plant => plant.drops >= 2)
    && Object.values(side.plants).some(plant => plant.drops === 3)) return 34;
  const pumpLevel = scenario.pumpLevel ?? 0;
  if (step === 35 && side.upg.pump > pumpLevel) return 36;
  return null;
}

/** Chapter jumps create a fresh, isolated setup with that chapter's prerequisites. */
export function tutorialGameAt(step: number): GameState {
  const game = freshGame();
  game.tutorial = true;
  game.sides.P.coins = 120;
  for (const [r, c] of [[2, 2], [3, 5], [4, 1]] as const) {
    game.sides.E.plants[key(r, c)] = { ...practicePlant(r, c, 3), side: "E" };
  }
  if (step === 5) enqueueSeedOrder(game, "P", "coin", 6, 3);
  if (step >= 6) {
    const plant = practicePlant(6, 3, 3);
    plant.age = step <= 7 ? 0 : step <= 9 ? 20 : step <= 11 ? 45 : 100;
    game.sides.P.plants[key(6, 3)] = plant;
  }
  if (step >= 23) {
    prepareTutorialScenario(game, 23);
    if (step > 23) {
      game.sides.E.animals = [];
      game.sides.P.barnHP = game.sides.P.barnMax - 48;
      game.tutorialScenario!.damagedHP = game.sides.P.barnHP;
    }
    if (step === 25) {
      queueRepairUnit(game, "P", game.sides.P.farmers[0]!.id);
      game.tutorialScenario!.repairOrdered = true;
    }
    if (step >= 26) game.sides.P.barnHP += 10;
    if (step === 27) game.sides.P.autoRepair = true;
    if (step >= 28) prepareTutorialScenario(game, 28);
    if (step === 30) {
      buyWaterDrop(game, "P", true);
      game.tutorialScenario!.waterBought = true;
    }
    if (step === 31) {
      Object.values(game.sides.P.plants)[0]!.drops = 2;
      game.sides.P.farmers[0]!.state = "home";
      prepareTutorialScenario(game, 31);
    }
    if (step >= 32) {
      // Chapter jumps replay the earlier purchase; normal progression requires the player's click.
      buyUpgrade(game, "P", "bucket", true);
      prepareTutorialScenario(game, 32);
    }
    if (step === 33) {
      for (let i = 0; i < 3; i++) buyWaterDrop(game, "P", true);
      game.tutorialScenario!.dropsBought = 3;
    }
    if (step >= 34) {
      const plants = Object.values(game.sides.P.plants);
      plants[0]!.drops = 3; plants[1]!.drops = 2;
      game.sides.P.water = 0;
    }
    if (step >= 35) prepareTutorialScenario(game, 35);
    if (step >= 36) buyUpgrade(game, "P", "pump", true);
  }
  return game;
}
