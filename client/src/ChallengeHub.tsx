import { useState, type ReactNode } from "react";
import { ANIMALS, COLS, PLANTS, PLANT_IDS, ROWS, STANDARD_GATE, WORLDS, WORLDS_BY_ID, coordLabel, worldTerrain, type GameState, type WorldDef } from "./game";
import type { WorldResult, SoloMode } from "./game-storage";
import { LOADOUTS, LOADOUTS_BY_ID, LOADOUT_ASPECTS } from "./library";
import { gameTime, historyProfile, stageLeaderboard, type MatchRun } from "./match-history";
import { BARN_HEALTH_OPTIONS } from "./match-settings";
import { MatchHistory, StageLeaderboard } from "./MatchHistory";
import { FieldDictionary } from "./FieldDictionary";
import { StrategyLibrary } from "./StrategyLibrary";
import { OverlaySheet } from "./OverlaySheet";

const CAMPAIGN_TACTICS: Record<string, string> = {
  "baseline-ai": "Mirrors some of your moves and improvises.",
  "sunflower-opener": "Plants Coinflowers early and hunts exposed plants.",
  "bramble-screen": "Builds a Bramble screen, then counterattacks.",
  "pressure-offense": "Sends Chickens early and often.",
  "long-garden": "Builds a large Coinflower economy before sending waves.",
};

function terrainSummary(world?: WorldDef) {
  const gate = world ? world.gate : STANDARD_GATE;
  const terrain = worldTerrain(world?.terrainRows ?? null);
  const fertileRows = Array.from({ length: ROWS }, (_, row) => row)
    .filter((row) => terrain.slice(row * COLS, (row + 1) * COLS).includes("f"))
    .map((row) => row + 1);
  const first = fertileRows[0];
  const last = fertileRows[fertileRows.length - 1];
  let soil = "No fertile soil";
  if (first !== undefined && last !== undefined) {
    if (first === last) soil = `Fertile row ${first}`;
    else if (last - first + 1 === fertileRows.length) soil = `Fertile rows ${first}–${last}`;
    else soil = `Fertile rows ${fertileRows.join(", ")}`;
  }
  const fence = gate && gate.cols.length
    ? `${gate.cols.length} fence sections on row ${gate.row + 1}`
    : "No fence";
  return `${soil} · ${fence}`;
}

function startingForces(world: WorldDef) {
  const plants = PLANT_IDS.flatMap((id) => {
    const count = world.enemyPlants.filter(({ species }) => species === id).length;
    const { name, icon } = PLANTS[id];
    return count ? [`${icon} ${count} ${name}${count === 1 ? "" : "s"}`] : [];
  });
  const animals = world.enemyAnimals.map(({ species, r, c }) =>
    `${ANIMALS[species].icon} ${ANIMALS[species].name} at ${coordLabel(r, c)}`);
  return [...plants, ...animals].join(" · ") || "Empty field";
}

export function ChallengeHub({ game, results, archive, landing, saves, onResume, onDismiss, onStart, openLobby, settingsContent, multiplayerContent, onTutorial }: {
  game: GameState;
  results?: Record<string, WorldResult>;
  archive?: readonly MatchRun[];
  landing?: boolean;
  saves: Partial<Record<SoloMode, GameState>>;
  onResume(mode: SoloMode): void;
  onDismiss(): void;
  settingsContent: ReactNode;
  multiplayerContent?: ReactNode;
  onTutorial(): void;
  onStart(loadout: string, worldId?: string, freePlay?: { terrain: string; headStart: string; barnHealth: number }): void;
  openLobby?: () => void;
}) {
  const currentWorld = WORLDS_BY_ID[game.worldId];
  const [stageId, setStageId] = useState(currentWorld?.id ?? WORLDS[0]!.id);
  const [view, setView] = useState<"campaign" | "free-play" | "history" | "multiplayer" | "dictionary" | "strategies" | "settings">(multiplayerContent ? "multiplayer" : "campaign");
  const [opponent, setOpponent] = useState(game.oppLoadout);
  const [terrain, setTerrain] = useState(WORLDS[0]!.id);
  const [headStart, setHeadStart] = useState("");
  const [barnHealth, setBarnHealth] = useState(200);
  const campaignSave = saves.campaign && !saves.campaign.gameOver ? saves.campaign : undefined;
  const freePlaySave = saves["free-play"] && !saves["free-play"].gameOver ? saves["free-play"] : undefined;
  const freePlay = view === "free-play";
  const [profile] = useState(() => archive ? historyProfile() : undefined);
  const rankings = stageLeaderboard(archive ?? [], stageId);
  const bestByStage = new Map<string, number>();
  for (const run of archive ?? []) {
    if (run.mode === "solo" && run.playerId === profile?.id && run.result === "win") {
      bestByStage.set(run.stageId, Math.min(run.seconds, bestByStage.get(run.stageId) ?? Infinity));
    }
  }
  const stage = WORLDS_BY_ID[stageId]!;
  const record = results?.[stage.id];
  const defender = LOADOUTS_BY_ID[stage.oppLoadout];

  return (
    <OverlaySheet
      title="🌱 Seed Tower Defense"
      screen={landing}
      onClose={landing ? undefined : onDismiss}
      headerActions={<button type="button" className="hubSettings" aria-pressed={view === "settings"} onClick={() => setView("settings")}>⚙ Settings</button>}
      bodyKey={view}
      toolbar={
        <nav className="hubModes" aria-label="Game modes">
          <button type="button" aria-pressed={view === "campaign" || view === "history"} onClick={() => setView("campaign")}><span aria-hidden="true">🌱</span>Campaign</button>
          {openLobby && <button type="button" aria-pressed={view === "multiplayer"} onClick={() => { if (multiplayerContent) setView("multiplayer"); else openLobby?.(); }}><span aria-hidden="true">👥</span>Multiplayer</button>}
          <button type="button" aria-pressed={freePlay} onClick={() => setView("free-play")}>
            <span aria-hidden="true">🌾</span>Free Play
          </button>
          <button type="button" aria-pressed={view === "dictionary"} onClick={() => setView("dictionary")}>
            <span aria-hidden="true">📖</span>Game Guide
          </button>
          <button type="button" aria-pressed={view === "strategies"} onClick={() => setView("strategies")}><span aria-hidden="true">🗺️</span>Strategies</button>
        </nav>
      }
    >
      {view === "settings" ? <section aria-label="Settings">
        <section className="settingsTutorial" aria-label="Tutorial">
          <h4>Guided tutorial</h4><p className="hubCopy">Practice planting, animal routes, watering, and repairs.</p>
          <button type="button" className="hubResume" onClick={onTutorial}>🎓 Start tutorial</button>
        </section>
        {settingsContent}</section> : view === "multiplayer" ? <section aria-label="Multiplayer">{multiplayerContent}</section> : view === "dictionary" ? (
        <FieldDictionary embedded side={game.sides.P} onClose={() => setView("campaign")} />
      ) : view === "strategies" ? (
        <StrategyLibrary embedded gs={game} ownSide="P" onClose={() => setView("campaign")} doRunPlay={() => {}} />
      ) : view === "history" && archive && profile ? (
        <section className="hubContent" aria-label="Match history">
          <div className="hubHeading">
            <h3>Match history</h3>
          </div>
          <MatchHistory runs={archive} playerId={profile.id} />
        </section>
      ) : freePlay ? (
        <section className="hubContent" aria-label="Free Play">
          <button type="button" className="hubResume" disabled={!freePlaySave} onClick={() => onResume("free-play")}>
            ▶ Resume Free Play{freePlaySave ? ` · ${LOADOUTS_BY_ID[freePlaySave.oppLoadout]?.name ?? "Opponent"} · ${gameTime(freePlaySave.tick)}` : " · No saved match"}
          </button>
          {freePlaySave && <p className="hubCopy">Starting replaces your Free Play save.</p>}
          <h3 className="hubFieldLabel">Opponent</h3>
          <div className="hubOpponents">
            {LOADOUTS.map((loadout) => (
              <button
                key={loadout.id}
                type="button"
                aria-label={`Choose ${loadout.name}`}
                aria-pressed={opponent === loadout.id}
                onClick={() => setOpponent(loadout.id)}
              >
                <span className="hubOpponentIcon" aria-hidden="true">{loadout.icon}</span>
                <strong>{loadout.name}</strong>
                <span className="hubOpponentType">{LOADOUT_ASPECTS[loadout.aspect].name}</span>
              </button>
            ))}
          </div>
          <div className="hubSetupFields">
            <label>Terrain<select value={terrain} onChange={event => setTerrain(event.target.value)}>
              {WORLDS.filter((world, index) => WORLDS.findIndex(other => terrainSummary(other) === terrainSummary(world)) === index).map(world => <option key={world.id} value={world.id}>{world.mapName} — {terrainSummary(world)}</option>)}
            </select></label>
            <label>Enemy head start<select value={headStart} onChange={event => setHeadStart(event.target.value)}>
              <option value="">Empty field</option>
              {WORLDS.filter(world => world.enemyPlants.length || world.enemyAnimals.length).map(world => <option key={world.id} value={world.id}>{world.name} — {startingForces(world)}</option>)}
            </select></label>
            <label>Starting barn HP<select value={barnHealth} onChange={event => setBarnHealth(Number(event.target.value))}>
              {BARN_HEALTH_OPTIONS.map(hp => <option key={hp} value={hp}>{hp} HP</option>)}
            </select></label>
          </div>
          <button type="button" className="restartBtn" onClick={() => onStart(opponent, undefined, { terrain, headStart, barnHealth })}>Start Free Play</button>
        </section>
      ) : (
        <section className="hubContent" aria-label="Campaign">
          <div className="hubCampaignActions">
          <button type="button" className="hubResume" disabled={!campaignSave} onClick={() => onResume("campaign")}>
            ▶ Resume Campaign{campaignSave ? ` · ${WORLDS_BY_ID[campaignSave.worldId]?.name ?? "Campaign"} · ${gameTime(campaignSave.tick)}` : " · No saved match"}
          </button>
          {archive && <button type="button" className="hubBack" aria-label="Match history" onClick={() => setView("history")}>History</button>}
          </div>
          <ol className="hubStages" aria-label="Campaign stages">
            {WORLDS.map((world) => {
              const best = bestByStage.get(world.id);
              const cleared = best !== undefined || (results?.[world.id]?.w ?? 0) > 0;
              return (
                <li key={world.id}>
                  <button
                    type="button"
                    aria-pressed={world.id === stage.id}
                    aria-label={`Stage ${world.n}, ${world.name}${cleared ? ", cleared" : ""}${best !== undefined ? `, personal best ${gameTime(best)}` : ""}`}
                    onClick={() => setStageId(world.id)}
                  >
                    <span className="hubStageNumber">{world.n}</span>
                    {cleared && <span className="hubStageMarker" title={best === undefined ? "Cleared" : "Personal best"} aria-hidden="true">
                      ✓{best !== undefined && ` ${gameTime(best)}`}
                    </span>}
                    <span className="hubStageIcon" aria-hidden="true">{world.icon}</span>
                    <span className="hubStageName">{world.mapName}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <section className="hubStageDetail" aria-label={`Stage ${stage.n} details`}>
            <div className="hubDetailHeading">
              <h4>{stage.n}. {stage.name}</h4>
              <span className="hubDifficulty" data-difficulty={stage.difficulty}>{stage.difficulty}</span>
            </div>
            <dl className="hubFacts">
              <div>
                <dt>Enemy AI</dt>
                <dd>
                  <strong>{defender?.name ?? stage.oppLoadout}</strong>
                  {CAMPAIGN_TACTICS[stage.oppLoadout] && <span>{CAMPAIGN_TACTICS[stage.oppLoadout]}</span>}
                </dd>
              </div>
              <div><dt>Barn health</dt><dd>Yours 200 HP · Enemy {stage.enemyBarnHP ?? 200} HP</dd></div>
              <div><dt>Terrain</dt><dd>{terrainSummary(stage)}</dd></div>
              <div><dt>Enemy head start</dt><dd>{startingForces(stage)}</dd></div>
            </dl>
            <button
              type="button"
              className="restartBtn"
              aria-label={`Start stage ${stage.n}, ${stage.name}`}
              onClick={() => onStart(stage.oppLoadout, stage.id)}
            >
              Start stage {stage.n}
            </button>
            {(record || campaignSave) && <p className="hubFooter">
              {record && <span>{record.w}W · {record.l}L</span>}
              {campaignSave && <span>Starting replaces your Campaign save.</span>}
            </p>}
          </section>
          {profile && <StageLeaderboard key={stage.id} rankings={rankings} playerId={profile.id} />}
        </section>
      )}
    </OverlaySheet>
  );
}
