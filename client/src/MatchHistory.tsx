import { useState } from "react";
import { LOG_CAP, WORLDS_BY_ID } from "./game";
import { LOADOUTS_BY_ID } from "./library";
import { gameTime, type MatchRun, type stageLeaderboard } from "./match-history";

function playerName(run: Extract<MatchRun, { mode: "solo" }>, playerId: string) {
  return run.playerId === playerId ? "You" : run.playerName;
}

function RunLog({ run }: { run: MatchRun }) {
  if (!run.log.length) return <p className="hubCopy">No events recorded.</p>;
  return (
    <>
      {run.log[0]!.tick > 0 && run.log.length >= LOG_CAP && (
        <p className="hubCopy">Showing the latest {run.log.length} events.</p>
      )}
      <ol className="historyLog" aria-label="Match log">
        {run.log.map(({ text, tick, side }, index) => (
          <li key={index}>
            <time dateTime={`PT${tick}S`}>{gameTime(tick)}</time>
            <span>{run.mode === "versus" && <strong>{run[side]} </strong>}{text}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

export function StageLeaderboard({ rankings, playerId }: {
  rankings: ReturnType<typeof stageLeaderboard>;
  playerId: string;
}) {
  const [selected, setSelected] = useState<string>();
  const own = rankings.find(({ run }) => run.playerId === playerId);
  const detail = rankings.find(({ run }) => run.id === selected)?.run;
  return (
    <section className="stageLeaderboard" aria-label="Stage leaderboard">
      <div className="hubHeading">
        <h3>Leaderboard</h3>
        {own && <strong className="historyPlacement">Your rank #{own.rank}</strong>}
      </div>
      <p className="hubCopy">Fastest wins by game time (m:ss)</p>
      {rankings.length === 0 ? <p className="hubCopy">No wins recorded yet.</p> : (
        <ol className="leaderboardRows">
          {rankings.map(({ rank, run }) => (
            <li key={run.playerId}>
              <button type="button" aria-expanded={selected === run.id}
                onClick={() => setSelected(selected === run.id ? undefined : run.id)}>
                <span>#{rank}</span><strong>{playerName(run, playerId)}</strong><time dateTime={`PT${run.seconds}S`}>{gameTime(run.seconds)}</time>
              </button>
            </li>
          ))}
        </ol>
      )}
      {detail && <RunLog run={detail} />}
    </section>
  );
}

export function MatchHistory({ runs, playerId }: { runs: readonly MatchRun[]; playerId: string }) {
  const [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState<string>();
  const recent = [...runs].sort((a, b) => b.finishedAt - a.finishedAt);
  if (recent.length === 0) return <p className="hubCopy">Finish a match or connect to the multiplayer lobby to collect match histories.</p>;

  return (
    <>
      <ol className="historyRuns">
        {recent.slice(0, limit).map((run) => {
          const title = run.mode === "versus" ? `${run.P} vs ${run.E}`
            : WORLDS_BY_ID[run.stageId]?.name ?? "Free Play";
          const result = run.mode === "versus" && run.result !== "draw"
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
