import { useState } from "react";
import { gameTime, isHistoryPlayer, type MatchRun } from "./match-history";
import { historyStats, rulesCohort } from "./history-stats";

const games = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;
const percentage = (value: number | null) => value === null ? "—" : `${Math.round(value * 100)}%`;
export function HistoryInsights({ runs, playerId }: { runs: readonly MatchRun[]; playerId: string }) {
  const [cohort, setCohort] = useState("all"), [scope, setScope] = useState("all");
  const current = typeof __GAME_BUILD__ === "string" ? __GAME_BUILD__ : "development";
  const versions = [...new Set(runs.filter(run => run.mode === "solo").map(rulesCohort))].sort();
  const chosen = scope === "mine" ? runs.filter(run => run.mode === "solo" && isHistoryPlayer(run.playerId, playerId)) : runs;
  const stats = historyStats(chosen, cohort);
  return <section className="historyInsights" aria-label="Recorded results">
    <div className="historyFilters">
      <label>Players<select value={scope} onChange={event => setScope(event.target.value)}><option value="all">All synced players</option><option value="mine">My profiles</option></select></label>
      <label>Rules version<select value={cohort} onChange={event => setCohort(event.target.value)}>
        <option value="all">All recorded versions</option>
        {versions.map(version => <option key={version} value={version}>{version === "legacy" ? "Older games · Version unknown" : version === "mixed" ? "Rules changed during game" : version === current ? "Current rules" : `Build ${version.slice(0, 8)}`}</option>)}
      </select></label>
    </div>
    <p className="hubCopy">{stats.total.attempts} attempts · {stats.total.wins} {stats.total.wins === 1 ? "win" : "wins"} · {stats.total.losses} {stats.total.losses === 1 ? "loss" : "losses"} · {stats.total.draws} {stats.total.draws === 1 ? "draw" : "draws"} · {stats.total.stopped} stopped</p>
    <p className="hubCopy">Win rates use wins and losses. Draws and stopped attempts are counted separately. Fewer than 5 decided games is marked “Early data.”</p>
    {cohort === "all" && versions.length > 1 && <p className="hubCopy">These results include different rule versions. Choose one version to compare the same balance settings.</p>}
    {cohort === "all" && versions.length === 1 && versions[0] === "legacy" && <p className="hubCopy">These older games have no saved rules version; their starting setups may differ from the current game.</p>}
    <h4>Level difficulty</h4>
    <p className="hubCopy">Sorted by lowest player win rate. This measures recorded results, not a guarantee of difficulty.</p>
    <div className="historyStatsScroll"><table>
      <caption>Campaign results by level</caption>
      <thead><tr><th>Level</th><th>Wins / losses</th><th>Player win rate</th><th>Median winning time</th><th>Evidence</th></tr></thead>
      <tbody>{stats.stages.map(stage => <tr key={stage.id}>
        <th scope="row">{stage.name}</th><td>{stage.wins} / {stage.losses}</td><td>{percentage(stage.playerWinRate)}</td>
        <td>{stage.medianWinSeconds === null ? "—" : gameTime(Math.round(stage.medianWinSeconds))}</td>
        <td>{!stage.decided ? "No decided games" : stage.decided < 5 ? `Early data · ${games(stage.decided)}` : games(stage.decided)}</td>
      </tr>)}</tbody>
    </table></div>
    <h4>Enemy AI results</h4>
    <p className="hubCopy">Sorted by enemy win rate against players. Maps, starting units, and player experience affect this comparison; it is separate from AI-versus-AI simulation results.</p>
    <div className="historyStatsScroll"><table>
      <caption>Observed enemy AI performance</caption>
      <thead><tr><th>Enemy AI</th><th>AI wins / losses</th><th>AI win rate</th><th>Evidence</th></tr></thead>
      <tbody>{stats.ais.map(ai => <tr key={ai.id}>
        <th scope="row">{ai.name}</th><td>{ai.losses} / {ai.wins}</td><td>{percentage(ai.enemyWinRate)}</td>
        <td>{!ai.decided ? "No decided games" : `${ai.decided < 5 ? "Early data · " : ""}${games(ai.decided)} · ${ai.setups} stage/version groups`}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}
