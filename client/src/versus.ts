import {
  applyMap, ANIMALS, ANIMAL_IDS, COLS, DEFAULT_RULES, PLANT_IDS, ROWS, UPGRADES,
  barnFrontTiles, beginGameRecording, buyWaterDrop, callFarmerHome, cancelFarmerWork, clearFarmerWork, clearOrderQueue,
  enqueueAnimalOrder, enqueueSeedOrder, enqueueUpgradeOrder, freshGame, injectPlantTask,
  isBarnTile, key, moveFarmerWork, moveQueuedOrder, other, parseTileKeyStrict, processOrderQueue,
  queueFenceRepair, queueRepairUnit, removeQueuedOrder, runPlay, setPlantWatering, setStartingBarnHealth, stageOf,
  type AnimalId, type GameState, type PlantId, type SideId,
} from "./game";
import { PLAYS_BY_ID } from "./library";

export type MatchAction =
  | { kind: "seed"; species: PlantId; r: number; c: number }
  | { kind: "animal"; species: AnimalId; path: string[] }
  | { kind: "upgrade" | "queue-upgrade" | "play"; id: string }
  | { kind: "move-order"; index: number; order: string; dir: -1 | 1 }
  | { kind: "remove-order"; index: number; order: string }
  | { kind: "move-farmer-work"; id: string; dir: -1 | 1 }
  | { kind: "cancel-farmer-work"; id: string }
  | { kind: "repair" | "call-home"; farmerId: number }
  | { kind: "water-plant" | "repair-fence"; farmerId: number; r: number; c: number }
  | { kind: "set-plant-watering"; r: number; c: number; enabled: boolean }
  | { kind: "clear-orders" | "clear-farmer-work" | "clear-queue" | "water" };

export function freshVersus(barnHealth = 200, mapId = "crossroads"): GameState {
  const game = freshGame();
  applyMap(game, mapId);
  setStartingBarnHealth(game, barnHealth);
  game.versus = true;
  game.oppLoadout = "";
  game.log = [];
  beginGameRecording(game);
  return game;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_ORDERS = 60;

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function validPath(path: unknown, species: AnimalId, side: SideId): path is string[] {
  if (!Array.isArray(path) || path.length > ANIMALS[species].pathCap) return false;
  if (!path.length) return true;
  if (!barnFrontTiles(side).some(({ r, c }) => key(r, c) === path[0])) return false;
  const seen = new Set<string>();
  let previous: { r: number; c: number } | null = null;
  for (const part of path) {
    if (typeof part !== "string") return false;
    const tile = parseTileKeyStrict(part);
    if (!tile || key(tile.r, tile.c) !== part || isBarnTile(tile.r, tile.c) || seen.has(part)) return false;
    if (previous && Math.abs(tile.r - previous.r) + Math.abs(tile.c - previous.c) !== 1) return false;
    seen.add(part);
    previous = tile;
  }
  return true;
}

export function applyMatchAction(game: GameState, sideId: SideId, action: unknown): string {
  if (game.gameOver || !isObject(action)) return "The action is unavailable.";
  const side = game.sides[sideId];
  let message = "";
  const notify = (text: string) => { message = text; };
  if (side.orderQueue.length >= MAX_ORDERS && typeof action.kind === "string"
    && ["seed", "animal", "upgrade", "queue-upgrade", "play"].includes(action.kind)) {
    return "The order queue is full.";
  }
  switch (action.kind) {
    case "seed":
      if (PLANT_IDS.some((id) => id === action.species) && integer(action.r, 0, ROWS - 1) && integer(action.c, 0, COLS - 1)) {
        return enqueueSeedOrder(game, sideId, action.species as PlantId, action.r, action.c, notify) ? "Seed ordered." : message;
      }
      break;
    case "animal":
      if (ANIMAL_IDS.some((id) => id === action.species) && validPath(action.path, action.species as AnimalId, sideId)) {
        enqueueAnimalOrder(game, sideId, action.species as AnimalId, { path: action.path }, notify);
        return "Animal ordered.";
      }
      break;
    case "upgrade":
    case "queue-upgrade":
      if (typeof action.id === "string" && UPGRADES.some((upgrade) => upgrade.id === action.id)) {
        return enqueueUpgradeOrder(game, sideId, action.id, notify) ? "Upgrade ordered." : message;
      }
      break;
    case "play":
      if (typeof action.id === "string" && Object.hasOwn(PLAYS_BY_ID, action.id)) {
        const play = PLAYS_BY_ID[action.id]!;
        if (side.orderQueue.length + play.steps.length > MAX_ORDERS) return "The order queue is full.";
        const result = runPlay(game, sideId, action.id, notify);
        return result.queued ? `Queued ${result.queued} seed orders.` : message || "No open steps to queue.";
      }
      break;
    case "move-order":
    case "remove-order":
      if (integer(action.index, 0, MAX_ORDERS - 1) && typeof action.order === "string") {
        const order = side.orderQueue[action.index];
        if (!order || JSON.stringify(order) !== action.order) return "The queue changed. Try again.";
        if (action.kind === "remove-order") removeQueuedOrder(game, sideId, action.index);
        else if (action.dir === -1 || action.dir === 1) moveQueuedOrder(game, sideId, action.index, action.dir);
        else break;
        processOrderQueue(game, sideId, notify);
        return message;
      }
      break;
    case "clear-orders":
      clearOrderQueue(game, sideId);
      return "";
    case "clear-queue":
      clearOrderQueue(game, sideId);
      clearFarmerWork(game, sideId);
      return "";
    case "move-farmer-work":
      if (typeof action.id !== "string" || (action.dir !== -1 && action.dir !== 1)) break;
      return moveFarmerWork(game, sideId, action.id, action.dir) ? "" : "The farmer queue changed. Try again.";
    case "cancel-farmer-work":
      if (typeof action.id !== "string") break;
      return cancelFarmerWork(game, sideId, action.id) ? "" : "The farmer queue changed. Try again.";
    case "clear-farmer-work":
      clearFarmerWork(game, sideId);
      return "";
    case "water":
      return buyWaterDrop(game, sideId, true, notify) ? "Bought one drop." : message;
    case "set-plant-watering":
      if (integer(action.r, 0, ROWS - 1) && integer(action.c, 0, COLS - 1) && typeof action.enabled === "boolean") {
        return setPlantWatering(game, sideId, action.r, action.c, action.enabled) ? action.enabled ? "Watering enabled." : "Watering stopped." : "Select one of your plants.";
      }
      break;
    case "repair":
    case "call-home":
    case "repair-fence":
    case "water-plant": {
      const farmer = side.farmers.find((candidate) => candidate.id === action.farmerId);
      if (!farmer) break;
      if (action.kind === "call-home") return callFarmerHome(game, sideId, farmer.id) ? "Farmer called home." : "";
      if (farmer.tasks.length >= MAX_ORDERS) return "The farmer’s task queue is full.";
      if (action.kind === "repair") return queueRepairUnit(game, sideId, farmer.id) ? "Repair queued." : "Barn is at full health.";
      if (integer(action.r, 0, ROWS - 1) && integer(action.c, 0, COLS - 1)) {
        if (action.kind === "repair-fence") return queueFenceRepair(game, sideId, farmer.id, action.r, action.c) ? "Fence repair queued." : "Fence is full or destroyed.";
        if ((side.plants[key(action.r, action.c)]?.drops ?? 0) >= 3) return "Plant already has 3 drops.";
        return injectPlantTask(game, sideId, farmer.id, action.r, action.c) ? "Watering queued." : "The farmer cannot take that job.";
      }
      break;
    }
  }
  return "Invalid match action.";
}

export function playerView(game: GameState, viewer: SideId): GameState {
  const enemyId = other(viewer);
  const enemy = game.sides[enemyId];
  const endResult = viewer === "E" && game.endResult !== null && game.endResult !== "draw"
    ? (game.endResult === "win" ? "lose" : "win")
    : game.endResult;

  return {
    ...game,
    recording: undefined,
    endResult,
    log: game.log.filter((entry) => entry.side === viewer && entry.kind !== "end"),
    sides: {
      ...game.sides,
      [enemyId]: {
        ...enemy,
        coins: 0,
        coinFrac: 0,
        coinSpending: undefined,
        coinflowerStats: undefined,
        waterStats: undefined,
        rules: { ...DEFAULT_RULES, watering: enemy.rules.watering },
        orderQueue: [],
        seedQueue: [],
        farmerWorkSequence: undefined,
        fireLosses: [],
        plants: Object.fromEntries(Object.entries(enemy.plants).map(([tile, plant]) => [
          tile, stageOf(plant) === "mature" ? plant : { ...plant, species: "snapper" as const },
        ])),
        animals: enemy.animals.map((animal) => ({
          ...animal, path: [], pathFull: [], looseDir: undefined, hunterTargets: undefined,
        })),
        farmers: enemy.farmers.map((farmer) => ({
          ...farmer, seedJob: null, route: [], routeIdx: 0, tasks: [], detour: undefined, detourKey: undefined, priorityChange: undefined,
        })),
      },
    },
  };
}
