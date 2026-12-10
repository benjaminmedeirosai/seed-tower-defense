import { HistoryInsights } from "./HistoryInsights";
import { useEffect, useState, type ReactNode } from "react";
import { ANIMALS, MATCH_MAPS, MATCH_MAPS_BY_ID, mapForWorld, PLANTS, PLANT_IDS, WORLDS, WORLDS_BY_ID, coordLabel, resolveWorldGrants, type GameState, type MatchMap, type WorldDef } from "./game";
import { soloMode, type WorldResult, type SoloMode } from "./game-storage";
import { LOADOUTS, LOADOUTS_BY_ID, LOADOUT_ASPECTS } from "./library";
import { gameTime, historyProfile, isHistoryPlayer, stageLeaderboard, type MatchRun } from "./match-history";
import { BARN_HEALTH_OPTIONS } from "./match-settings";
import { MatchHistory, StageLeaderboard } from "./MatchHistory";
import { FieldDictionary } from "./FieldDictionary";
import { StrategyLibrary } from "./StrategyLibrary";
import { MapPreview } from "./MapPreview";
import { OverlaySheet } from "./OverlaySheet";

const CAMPAIGN_TACTICS: Record<string, string> = {
  "baseline-ai": "Mirrors some of your moves and improvises.",
  "sunflower-opener": "Plants Coinflowers early and hunts exposed plants.",
  "bramble-screen": "Builds a Bramble screen, then counterattacks.",
  "pressure-offense": "Sends Chickens early and often.",
  "long-garden": "Builds a large Coinflower economy before sending waves.",
};


function startingForces(world: WorldDef, map: MatchMap = mapForWorld(world.id)) {
  const plants = PLANT_IDS.flatMap((id) => {
    const count = world.enemyPlants.filter(({ species }) => species === id).length;
    const { name, icon } = PLANTS[id];
    return count ? [`${icon} ${count} ${name}${count === 1 ? "" : "s"}`] : [];
  });
  const animals = resolveWorldGrants(map, world).enemyAnimals.map(({ species, r, c }) =>
    `${ANIMALS[species].icon} ${ANIMALS[species].name} at ${coordLabel(r, c)}`);
  return [...plants, ...animals].join(" · ") || "Empty field";
}

export function ChallengeHub({ game, results, archive, landing, saves, onResume, onDismiss, onStart, openLobby, settingsContent, multiplayerContent, onTutorial, onFeedback, multiplayerStatus, initialMultiplayer }: {
  game: GameState;
  results?: Record<string, WorldResult>;
  archive?: readonly MatchRun[];
  landing?: boolean;
  saves: Partial<Record<SoloMode, GameState>>;
  onResume(mode: SoloMode): void;
  onDismiss(): void;
  settingsContent: ReactNode;
  multiplayerContent?: ReactNode;
  multiplayerStatus?: "connecting" | "online" | "error";
  initialMultiplayer?: boolean;
  onTutorial(): void;
  onFeedback(): void;
  onStart(loadout: string, worldId?: string, freePlay?: { terrain: string; headStart: string; barnHealth: number }): void;
  openLobby?: () => void;
}) {
  const currentWorld = WORLDS_BY_ID[game.worldId];
  const [stageId, setStageId] = useState(currentWorld?.id ?? WORLDS[0]!.id);
  const [view, setView] = useState<"campaign" | "free-play" | "history" | "multiplayer" | "dictionary" | "strategies" | "settings">(initialMultiplayer ? "multiplayer" : "campaign");
  const [opponent, setOpponent] = useState(game.oppLoadout);
  const [terrain, setTerrain] = useState("crossroads");
  const [historyView, setHistoryView] = useState<"games" | "results">("games");
  const [headStart, setHeadStart] = useState("");
  const [barnHealth, setBarnHealth] = useState(200);
  const resumeSave = Object.values(saves).filter((saved): saved is GameState => !!saved && !saved.gameOver && !saved.tutorial)
    .sort((a, b) => b.gameNumber - a.gameNumber)[0];
  const resumeMode = resumeSave ? soloMode(resumeSave) : undefined;
  const resumeLabel = resumeMode === "campaign" ? "Campaign" : "Free Play";
  const solo = view === "campaign" || view === "free-play" || view === "history";
  const freePlay = view === "free-play";
  const [profile] = useState(() => archive ? historyProfile() : undefined);
  const [, refreshLinkedProfiles] = useState(0);
  useEffect(() => {
    const refresh = () => refreshLinkedProfiles(n => n + 1);
    window.addEventListener("history-profile-linked", refresh);
    return () => window.removeEventListener("history-profile-linked", refresh);
  }, []);
  const rankings = stageLeaderboard(archive ?? [], stageId);
  const bestByStage = new Map<string, number>();
  for (const run of archive ?? []) {
    if (run.mode === "solo" && profile && isHistoryPlayer(run.playerId, profile.id) && run.result === "win") {
      bestByStage.set(run.stageId, Math.min(run.seconds, bestByStage.get(run.stageId) ?? Infinity));
    }
  }
  const stage = WORLDS_BY_ID[stageId]!;
  const record = results?.[stage.id];
  const defender = LOADOUTS_BY_ID[stage.oppLoadout];
  const chosenMap = MATCH_MAPS_BY_ID[terrain]!;
  const campaignMap = mapForWorld(stage.id);
  const chosenOpponent = LOADOUTS_BY_ID[opponent];

  return (
    <OverlaySheet
      title="🌱 Seed Tower Defense"
      screen={landing}
      onClose={landing ? undefined : onDismiss}
      headerActions={<><button type="button" className="hubSettings hubHeaderUtility" onClick={onFeedback}>💬 Feedback</button><button type="button" className="hubSettings hubHeaderUtility" aria-pressed={view === "settings"} onClick={() => setView("settings")}>⚙ Settings</button></>}
      bodyKey={view}
      toolbar={
        <nav className="hubModes" aria-label="Game modes">
          <button type="button" aria-pressed={solo} onClick={() => setView("campaign")}><span aria-hidden="true">🌱</span>Solo</button>
          {openLobby && <button type="button" aria-pressed={view === "multiplayer"} onClick={() => { if (multiplayerContent) setView("multiplayer"); else openLobby?.(); }}><span className="multiplayerNavIcon" aria-hidden="true">👥<i className="connectionLight" data-status={multiplayerStatus ?? "offline"} /></span>Multiplayer<span className="sr-only"> · {multiplayerStatus === "online" ? "Lobby connected" : multiplayerStatus === "connecting" ? "Connecting to lobby" : "Lobby disconnected"}</span></button>}
          <button type="button" aria-pressed={view === "dictionary"} onClick={() => setView("dictionary")}>
            <span aria-hidden="true">📖</span>Game Guide
          </button>
          <button type="button" onClick={onTutorial}><span aria-hidden="true">🎓</span>Tutorial</button>
          <button type="button" aria-pressed={view === "strategies"} onClick={() => setView("strategies")}><span aria-hidden="true">🗺️</span>Strategies</button>
          <button type="button" className="hubNavUtility" aria-pressed={view === "settings"} onClick={() => setView("settings")}><span aria-hidden="true">⚙</span>Settings</button>
          <button type="button" className="hubNavUtility" onClick={onFeedback}><span aria-hidden="true">💬</span>Feedback</button>
        </nav>
      }
    >
      {solo && <nav className={"hubSoloNav" + (resumeSave ? " hasResume" : "")} aria-label="Solo options">
        {resumeSave && resumeMode && <button type="button" className="hubResume" onClick={() => onResume(resumeMode)}
          aria-label={`Resume ${resumeLabel} · ${resumeMode === "campaign" ? WORLDS_BY_ID[resumeSave.worldId]?.name ?? "Campaign" : LOADOUTS_BY_ID[resumeSave.oppLoadout]?.name ?? "Opponent"} · ${gameTime(resumeSave.tick)}`}>
          <strong>▶ Resume</strong><small>{resumeLabel} · {gameTime(resumeSave.tick)}</small>
        </button>}
        <button type="button" className="hubBack" aria-pressed={view === "campaign"} onClick={() => setView("campaign")}>Campaign</button>
        <button type="button" className="hubBack" aria-pressed={freePlay} onClick={() => setView("free-play")}>Free Play</button>
        <button type="button" className="hubBack" aria-pressed={view === "history"} onClick={() => setView("history")}>History</button>
      </nav>}
      {view === "settings" ? <section aria-label="Settings">
        {settingsContent}</section> : view === "multiplayer" ? <section aria-label="Multiplayer">{multiplayerContent}</section> : view === "dictionary" ? (
        <FieldDictionary embedded side={game.sides.P} onClose={() => setView("campaign")} />
      ) : view === "strategies" ? (
        <StrategyLibrary embedded gs={game} ownSide="P" onClose={() => setView("campaign")} doRunPlay={() => {}} />
      ) : view === "history" ? (
        <section className="hubContent" aria-label="Match history">
          <div className="hubHeading">
            <h3>Match history</h3>
          </div>
          <nav className="historyTabs" aria-label="History views">
            <button type="button" className="hubBack" aria-pressed={historyView === "games"} onClick={() => setHistoryView("games")}>Games</button>
            <button type="button" className="hubBack" aria-pressed={historyView === "results"} onClick={() => setHistoryView("results")}>Results</button>
          </nav>
          {profile ? historyView === "results" ? <HistoryInsights runs={archive ?? []} playerId={profile.id} /> : <MatchHistory runs={archive ?? []} playerId={profile.id} active={game} /> : <p className="hubCopy">No completed matches yet.</p>}
        </section>
      ) : freePlay ? (
        <section className="hubContent hubFreePlayLayout" aria-label="Free Play">
          <div className="hubOpponentSelection">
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
          </div>
          <section className="hubFreePlaySetup" aria-label="Free Play setup">
          <div className="hubOpponentSummary">
            <h3>{chosenOpponent?.icon} {chosenOpponent?.name ?? "Opponent"}</h3>
            <p className="hubCopy">{chosenOpponent?.line}</p>
          </div>
          <div className="hubSetupFields">
            <label><span>Map</span><span className="setupFieldValue"><select aria-label="Map" value={terrain} onChange={event => setTerrain(event.target.value)}>
              {MATCH_MAPS.map(map => <option key={map.id} value={map.id}>{map.name} · {map.basics}</option>)}
            </select><span className="mapSummary"><MapPreview map={chosenMap} headStart={WORLDS_BY_ID[headStart]} /><small>{chosenMap.description} Enemy barn at top; icons show starting units.</small></span></span></label>
            <label><span>Enemy head start</span><select value={headStart} onChange={event => setHeadStart(event.target.value)}>
              <option value="">Empty field</option>
              {WORLDS.filter(world => world.enemyPlants.length || world.enemyAnimals.length).map(world => <option key={world.id} value={world.id}>{world.name} — {startingForces(world, chosenMap)}</option>)}
            </select></label>
            <label><span>Starting barn HP</span><select value={barnHealth} onChange={event => setBarnHealth(Number(event.target.value))}>
              {BARN_HEALTH_OPTIONS.map(hp => <option key={hp} value={hp}>{hp} HP</option>)}
            </select></label>
          </div>
          <button type="button" className={"restartBtn" + (resumeSave ? " hubStartSecondary" : "")} onClick={() => onStart(opponent, undefined, { terrain, headStart, barnHealth })}>Start Free Play</button>
          {resumeSave && <p className="hubFooter">Starting replaces your solo save.</p>}
          </section>
        </section>
      ) : (
        <section className="hubContent hubCampaignLayout" aria-label="Campaign">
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

          <div className="hubCampaignDetailColumn">
          <section className="hubStageDetail" aria-label={`Stage ${stage.n} details`}>
            <div className="hubDetailHeading">
              <h4>{stage.n}. {stage.name}</h4>
              <span className="hubDifficulty" data-difficulty={stage.difficulty}>{stage.difficulty}</span>
            </div>
            {bestByStage.has(stage.id) && <p className="hubCopy">Your best win: {gameTime(bestByStage.get(stage.id)!)}</p>}
            <dl className="hubFacts">
              <div>
                <dt>Enemy AI</dt>
                <dd>
                  <strong>{defender?.name ?? stage.oppLoadout}</strong>
                  {CAMPAIGN_TACTICS[stage.oppLoadout] && <span>{CAMPAIGN_TACTICS[stage.oppLoadout]}</span>}
                </dd>
              </div>
              <div><dt>Barn health</dt><dd>Yours 200 HP · Enemy {stage.enemyBarnHP ?? 200} HP</dd></div>
              <div><dt>Map</dt><dd className="mapSummary"><MapPreview map={campaignMap} headStart={stage} /><span><strong>{campaignMap.name}</strong>{campaignMap.description}<small>Enemy barn at top; icons show starting units.</small></span></dd></div>
              <div><dt>Enemy head start</dt><dd>{startingForces(stage)}</dd></div>
              <div><dt>Starting coins</dt><dd>45 each · Enemy head start is extra</dd></div>
            </dl>
            <button
              type="button"
              className={"restartBtn" + (resumeSave ? " hubStartSecondary" : "")}
              aria-label={`Start stage ${stage.n}, ${stage.name}`}
              onClick={() => onStart(stage.oppLoadout, stage.id)}
            >
              Start stage {stage.n}
            </button>
            {(record || resumeSave) && <p className="hubFooter">
              {record && <span>{record.w}W · {record.l}L</span>}
              {resumeSave && <span>Starting replaces your solo save.</span>}
            </p>}
          </section>
          {profile && <StageLeaderboard key={stage.id} rankings={rankings} playerId={profile.id} />}
          </div>
        </section>
      )}
    </OverlaySheet>
  );
}
