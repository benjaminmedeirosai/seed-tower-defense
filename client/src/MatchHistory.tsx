import { useState } from "react";
import { LOG_CAP, WORLDS_BY_ID, type GameState } from "./game";
import { LOADOUTS_BY_ID } from "./library";
import { gameTime, isHistoryPlayer, linkHistoryPlayer, type MatchRun, type stageLeaderboard } from "./match-history";

function playerName(run: Extract<MatchRun, { mode: "solo" }>, playerId: string) {
  return isHistoryPlayer(run.playerId, playerId) ? "You" : run.playerName;
}

function downloadJSON(value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = "seed-tower-defense-history.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadRuns(runs: readonly MatchRun[]) { downloadJSON({ version: 1, runs }); }

function RunLog({ run }: { run: MatchRun }) {
  const [limit, setLimit] = useState(100);
  if (!run.log.length) return <p className="hubCopy">No events recorded.</p>;
  return (
    <>
      {run.recording && <p className="hubCopy">{run.recording.complete ? "Complete recording" : `Recording began at ${gameTime(run.recording.startedAtTick)}`} · {run.recording.actions.filter(a => a.source === "player" && a.phase === "command").length} player commands · {run.log.length} events</p>}
      <button type="button" className="hubBack" onClick={() => downloadRuns([run])}>Export game JSON</button>
      {!run.recording && run.log[0]!.tick > 0 && run.log.length >= LOG_CAP && (
        <p className="hubCopy">Showing the latest {run.log.length} events.</p>
      )}
      <ol className="historyLog" aria-label="Match log">
        {run.log.slice(0, limit).map(({ text, tick, side }, index) => (
          <li key={index}>
            <time dateTime={`PT${tick}S`}>{gameTime(tick)}</time>
            <span>{run.mode === "versus" && <strong>{run[side]} </strong>}{text}</span>
          </li>
        ))}
      </ol>
      {limit < run.log.length && <button type="button" className="hubBack" onClick={() => setLimit(limit + 100)}>Show more events</button>}
    </>
  );
}

export function StageLeaderboard({ rankings, playerId }: {
  rankings: ReturnType<typeof stageLeaderboard>;
  playerId: string;
}) {
  const [selected, setSelected] = useState<string>();
  const [limit, setLimit] = useState(20);
  const own = rankings.find(({ run, rank }) => isHistoryPlayer(run.playerId, playerId) && rank !== null);
  const detail = rankings.find(({ run }) => run.id === selected)?.run;
  return (
    <section className="stageLeaderboard" aria-label="Stage leaderboard">
      <div className="hubHeading">
        <h3>Leaderboard</h3>
        {own && <strong className="historyPlacement">Your rank #{own.rank}</strong>}
      </div>
      <p className="hubCopy">All attempts · Fastest wins ranked by game time (m:ss)</p>
      {rankings.length === 0 ? <p className="hubCopy">No attempts recorded yet.</p> : (
        <ol className="leaderboardRows">
          {rankings.slice(0, limit).map(({ rank, run }) => (
            <li key={run.id}>
              <button type="button" aria-expanded={selected === run.id}
                onClick={() => setSelected(selected === run.id ? undefined : run.id)}>
                <span>{rank === null ? "—" : `#${rank}`}</span><strong>{playerName(run, playerId)}<small>{run.result === "win" ? "Win" : run.result === "lose" ? "Loss" : run.result === "abandoned" ? "Stopped" : "Draw"} · {new Date(run.finishedAt).toLocaleDateString()}</small></strong><time dateTime={`PT${run.seconds}S`}>{gameTime(run.seconds)}</time>
              </button>
            </li>
          ))}
        </ol>
      )}
      {limit < rankings.length && <button type="button" className="hubBack" onClick={() => setLimit(limit + 20)}>Show more attempts</button>}
      {detail && <>
        {!isHistoryPlayer(detail.playerId, playerId) && <button type="button" className="hubBack" onClick={() => linkHistoryPlayer(detail.playerId)}>This is me · Include this player in my best times</button>}
        <RunLog run={detail} />
      </>}
    </section>
  );
}

export function MatchHistory({ runs, playerId, active }: { runs: readonly MatchRun[]; playerId: string; active?: GameState }) {
  const [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState<string>();
  const recent = [...runs].sort((a, b) => b.finishedAt - a.finishedAt);


  return (
    <>
      {active?.recording && !active.gameOver && <button type="button" className="hubBack" onClick={() => downloadJSON({ version: 1, activeGame: active })}>Export current game recording</button>}
      {recent.length === 0 ? <p className="hubCopy">Finish a match or connect to the multiplayer lobby to collect match histories.</p>
        : <button type="button" className="hubBack" onClick={() => downloadRuns(runs)}>Export all game histories</button>}
      <ol className="historyRuns">
        {recent.slice(0, limit).map((run) => {
          const title = run.mode === "versus" ? `${run.P} vs ${run.E}`
            : WORLDS_BY_ID[run.stageId]?.name ?? "Free Play";
          const result = run.result === "abandoned" ? "Stopped" : run.mode === "versus" && run.result !== "draw"
            ? `${run[run.result === "win" ? "P" : "E"]} won`
            : run.result === "draw" ? "Draw" : run.result === "win" ? "Win" : "Loss";
          const player = run.mode === "solo"
            ? `${playerName(run, playerId)} vs ${LOADOUTS_BY_ID[run.opponent]?.name ?? run.opponent} · `
            : "";
          return (
            <li key={run.id}>
              <button type="button" aria-expanded={selected === run.id}
                onClick={() => setSelected(selected === run.id ? undefined : run.id)}>
                <strong>{title}</strong>
                <span>{player}{result} · {gameTime(run.seconds)} · {new Date(run.finishedAt).toLocaleDateString()}</span>
              </button>
              {selected === run.id && <RunLog run={run} />}
            </li>
          );
        })}
      </ol>
      {limit < recent.length && (
        <button type="button" className="hubBack" onClick={() => setLimit(limit + 20)}>Show more matches</button>
      )}
    </>
  );
}
