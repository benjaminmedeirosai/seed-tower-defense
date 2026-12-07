import { useState } from "react";
import { OverlaySheet } from "./OverlaySheet";
import { PLANTS, coordLabel, playStepStatus, playStepTile, seedAttackProgress, type GameState, type PlantId, type SideId } from "./game";
import { ASPECTS, ASPECTS_BY_ID, DOCTRINE, DOCTRINE_BY_ID, LAB_REPORT, LOADOUTS, LOADOUTS_BY_ID, LOADOUT_ASPECTS, PLAYS, TACTICS, TACTICS_BY_ID, type TacticDef } from "./library";

/** The spend chips for a tactic, from its declared spend data in the
 *  library: what one activation costs, and any reserve it holds back.
 *  `reserveOverride` is a loadout ref's reserve for this tactic, which
 *  replaces the tactic's own when the loadout holds one for it. */
function SpendChips({ t, reserveOverride }: { t: TacticDef; reserveOverride?: { coins: number; why: string } }) {
  const s = t.spend;
  const reserve = reserveOverride ? reserveOverride.coins : s.reserve;
  return (
    <div className="chipRow">
      <span className="spendChip">
        {s.cost === 0 ? "🪙 spends nothing" : s.cost !== null ? "🪙 " + s.cost + " · " + s.costLabel : "🪙 " + s.costLabel}
      </span>
      {reserve > 0 && <span className="reserveChip">🏦 holds 🪙 {reserve} back</span>}
    </div>
  );
}

// The historical strategy notes use the internal simulation term.
const inGameSeconds = (label: string) => label.replace(/\bticks\b/g, "seconds").replace(/\btick\b/g, "second");

const tabs = ["Playbook", "Tactics", "Loadouts", "Reference"] as const;

export function StrategyLibrary({ gs, ownSide, onClose, doRunPlay, embedded }: {
  gs: GameState;
  embedded?: boolean;
  ownSide: SideId;
  onClose(): void;
  doRunPlay(id: string, name: string): void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Playbook");
  const [collapsedAspects, setCollapsedAspects] = useState<ReadonlySet<string>>(() => new Set(ASPECTS.map((asp) => asp.id)));
  const [openTacticId, setOpenTacticId] = useState<string | null>(null);
  const toolbar = (
    <nav className="strategyTabs" aria-label="Strategy sections">
      {tabs.map((name) => (
        <button key={name} type="button" aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>
      ))}
    </nav>
  );

  return (
    <OverlaySheet embedded={embedded} title="Strategy library" onClose={onClose} toolbar={toolbar} bodyKey={tab}>
      {tab === "Playbook" && <>
          {PLAYS.map((pl) => (
            <div key={pl.id} className="stratCard">
              <div className="stratHead">
                <span className="stratIcon">{pl.icon}</span>
                <span className="stratName">{pl.name}</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="playRunBtn"
                  aria-label={"Run the " + pl.name + " play — queue its seed orders in formation order"}
                  disabled={embedded}
                  title={embedded ? "Resume a match to run a play" : undefined}
                  onClick={() => doRunPlay(pl.id, pl.name)}
                >
                  Run
                </button>
              </div>
              <div className="stratLine">{inGameSeconds(pl.line)}</div>
              <details className="strategyDetails">
                <summary>Formation</summary>
                <div className="dialList">
                  {pl.steps.map((s, i) => {
                    const sDef = PLANTS[s.species as PlantId];
                    const status = playStepStatus(gs, ownSide, pl, i);
                    const tile = playStepTile(ownSide, s);
                    return (
                      <div key={i} className="dialRow">
                        <span className="k">
                          {i + 1}. {sDef ? sDef.icon + " " + sDef.name : s.species} → {coordLabel(tile.r, tile.c)}
                        </span>
                        <span>
                          {status === "done" ? "✔ standing · " : status === "gate" ? "🚧 gate holds it · " : "○ open · "}
                          {s.note}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="stratLine">{inGameSeconds(pl.note)}</div>
                {pl.bornFrom && <div className="bornFrom">🎬 {pl.bornFrom}</div>}
              </details>
            </div>
          ))}
      </>}
      {tab === "Tactics" && <>
          {ASPECTS.map((asp) => {
            const inAspect = TACTICS.filter((t) => t.aspect === asp.id);
            const collapsed = collapsedAspects.has(asp.id);
            const subs: { name: string; items: TacticDef[] }[] = [];
            for (const t of inAspect) {
              const g = subs.find((s) => s.name === t.subgroup);
              if (g) g.items.push(t);
              else subs.push({ name: t.subgroup, items: [t] });
            }
            return (
              <div key={asp.id} className="aspectGroup">
                <button
                  type="button"
                  className="aspectHead"
                  aria-expanded={!collapsed}
                  aria-label={(collapsed ? "Expand the " : "Collapse the ") + asp.name + " tactic group"}
                  onClick={() =>
                    setCollapsedAspects((prev) => {
                      const next = new Set(prev);
                      if (next.has(asp.id)) next.delete(asp.id);
                      else next.add(asp.id);
                      return next;
                    })
                  }
                >
                  <span className="stratIcon">{asp.icon}</span>
                  <span className="stratName">{asp.name}</span>
                  <span className="aspectCount">{inAspect.length} tactics</span>
                  <span className="aspectChev" aria-hidden="true">{collapsed ? "▸" : "▾"}</span>
                </button>
                {!collapsed && (
                  <>
                    <div className="aspectLine">{inGameSeconds(asp.line)}</div>
                    {subs.map((sub) => (
                      <div key={sub.name} className="subGroup">
                        <div className="subHead">{sub.name}</div>
                        {sub.items.map((t) => {
                          const isHunter = t.id === "seed-attack";
                          const live = isHunter;
                          const running = isHunter ? gs.sides[ownSide].rules.seedHunter.enabled : false;
                          const fieldedByOpponent = (LOADOUTS_BY_ID[gs.oppLoadout]?.tactics ?? []).some((r) => r.tactic === t.id);
                          const open = openTacticId === t.id;
                          const fieldedWithReserve = LOADOUTS.flatMap((lo) =>
                            lo.tactics
                              .filter((r) => r.tactic === t.id && r.reserve)
                              .map((r) => ({ lo, reserve: r.reserve! })),
                          );
                          return (
                            <div key={t.id} className="stratCard">
                              <button
                                type="button"
                                className="tacticHeadBtn"
                                aria-expanded={open}
                                aria-label={(open ? "Hide the details of " : "Show the details of ") + t.name}
                                onClick={() => setOpenTacticId(open ? null : t.id)}
                              >
                                <span className="stratIcon">{t.icon}</span>
                                <span className="stratName">{t.name}</span>
                                <span className="tacticKind">{t.kind === "trigger" ? "⚡ trigger" : "🧭 modifier"}</span>
                                {live ? (
                                  <span className={"stratState" + (running ? " on" : "")}>
                                    {running ? "💡 advising — advice only" : "⏸ off"}
                                  </span>
                                ) : fieldedByOpponent ? (
                                  <span className="stratState on">🤖 opponent fields it</span>
                                ) : null}
                                <span className="aspectChev" aria-hidden="true">{open ? "▾" : "▸"}</span>
                              </button>
                              <div className="stratLine">{inGameSeconds(t.line)}</div>
                              <SpendChips t={t} />
                              {live && (
                                <div className="stratProgress">
                                  {seedAttackProgress(gs)}
                                </div>
                              )}
                              {open && (
                                <>
                                  <div className="dialList">
                                    {t.dials.map((d) => (
                                      <div key={d.label} className="dialRow">
                                        <span className="k">{d.label}:</span>
                                        <span>{inGameSeconds(d.value)}</span>
                                      </div>
                                    ))}
                                    {t.spend.reserve > 0 && t.spend.reserveWhy && (
                                      <div className="dialRow">
                                        <span className="k">Reserve:</span>
                                        <span>holds 🪙 {t.spend.reserve} back — {t.spend.reserveWhy}</span>
                                      </div>
                                    )}
                                    {fieldedWithReserve.map(({ lo, reserve }) => (
                                      <div key={lo.id} className="dialRow">
                                        <span className="k">Reserve in {lo.name}:</span>
                                        <span>that loadout holds 🪙 {reserve.coins} back for this tactic — {reserve.why}</span>
                                      </div>
                                    ))}
                                  </div>
                                  {t.bornFrom && <div className="bornFrom">🎬 {t.bornFrom}</div>}
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </>
                )}
              </div>
            );
          })}
      </>}
      {tab === "Loadouts" && <>
          {LOADOUTS.map((lo) => {
            const loAspect = LOADOUT_ASPECTS[lo.aspect];
            // The composition, grouped by each tactic's aspect — the
            // loadout reads as a tree, not a paragraph.
            const groups: { aspectId: string; refs: typeof lo.tactics }[] = [];
            for (const ref of lo.tactics) {
              const t = TACTICS_BY_ID[ref.tactic];
              if (!t) continue;
              const g = groups.find((x) => x.aspectId === t.aspect);
              if (g) g.refs.push(ref);
              else groups.push({ aspectId: t.aspect, refs: [ref] });
            }
            const spenders = lo.tactics
              .map((ref) => ({ ref, t: TACTICS_BY_ID[ref.tactic] }))
              .filter((x) => x.t && x.t.spend.cost !== 0);
            return (
              <details key={lo.id} className="stratCard strategyDetails">
                <summary className="stratHead">
                  <span className="stratIcon">{lo.icon}</span>
                  <span className="stratName">Loadout: {lo.name}</span>
                  <span className="tacticKind">{loAspect.icon} {loAspect.name}</span>
                  {lo.id === gs.oppLoadout && (
                    <span className="stratState on">🤖 opponent loadout — running in this game</span>
                  )}
                </summary>
                <div className="stratLine">{inGameSeconds(lo.line)}</div>
                <div className="loadoutPart">
                  <span className="k">Opening: </span>{lo.opening.join(" ")}
                </div>
                {groups.map((g) => {
                  const asp = ASPECTS_BY_ID[g.aspectId];
                  return (
                    <div key={g.aspectId} className="loGroup">
                      <div className="loGroupHead">{asp ? asp.icon + " " + asp.name : g.aspectId}</div>
                      {g.refs.map((ref) => {
                        const t = TACTICS_BY_ID[ref.tactic];
                        if (!t) return null;
                        return (
                          <div key={ref.tactic} className="loadoutPart">
                            <span className="k">{t.icon} {t.name}</span>
                            <span className="loSub"> · {t.subgroup.split(" — ")[0]}</span>
                            {ref.note ? <span> — {ref.note}</span> : null}
                            <SpendChips t={t} reserveOverride={ref.reserve} />
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                {lo.transitions.map((tr) => (
                  <div key={tr} className="loadoutPart">
                    <span className="k">↪ Transition: </span>{tr}
                  </div>
                ))}
                {lo.doctrine.map((dId) => {
                  const d = DOCTRINE_BY_ID[dId];
                  if (!d) return null;
                  return (
                    <div key={dId} className="loadoutPart">
                      <span className="k">{d.icon} Plays under doctrine: </span>{d.name}
                    </div>
                  );
                })}
                <div className="spendBox">
                  <div className="spendTitle">🪙 Competing for spend — one coin pool, in this order</div>
                  {spenders.map(({ ref, t }, i) => (
                    <div key={ref.tactic} className="spendRow">
                      <span className="k">{i + 1}. {t!.icon} {t!.name}</span>
                      <span className="spendChip">
                        {t!.spend.cost !== null ? "🪙 " + t!.spend.cost + " · " + t!.spend.costLabel : "🪙 " + t!.spend.costLabel}
                      </span>
                      {(ref.reserve ?? (t!.spend.reserve > 0 ? { coins: t!.spend.reserve } : null)) && (
                        <span className="reserveChip">🏦 holds 🪙 {(ref.reserve ?? { coins: t!.spend.reserve }).coins} back</span>
                      )}
                    </div>
                  ))}
                  {spenders.length === 0 && <div className="spendRow">No tactic in this loadout spends coins.</div>}
                  <div className="spendNote">{inGameSeconds(lo.spendNote)}</div>
                </div>
              </details>
            );
          })}
      </>}
      {tab === "Reference" && <>
        <details className="strategyDetails referenceGroup">
          <summary>Doctrine</summary>
          {DOCTRINE.map((d) => (
            <div key={d.id} className="stratCard">
              <div className="stratHead">
                <span className="stratIcon">{d.icon}</span>
                <span className="stratName">{d.name}</span>
              </div>
              <div className="stratLine">{inGameSeconds(d.line)}</div>
              {d.bornFrom && <div className="bornFrom">🎬 {d.bornFrom}</div>}
            </div>
          ))}
        </details>
        <details className="strategyDetails referenceGroup">
          <summary>Order queue</summary>
          <div className="spendBox">
            <div className="spendTitle">🪙 Your coin pool — your queue, your calls</div>
            <div className="spendNote">
              Your coins are spent by YOUR order queue and nothing else: player-side autoplay is retired, so
              no tactic queues, launches or spends for you — the tactics above only advise. Inside your own
              queue the one pooling rule is yours: <b>a queued upgrade</b> is your declared savings target —
              while the pool is short of its price, the intent strip on the main page shows the pooling, and
              the upgrade buys itself when it reaches the front of the queue and the coins cover it. Queued
              orders charge when they execute, in strict queue order. (Loadouts below hold their own
              reserves against their own tactics — that ranking is theirs, on their side of the board.)
            </div>
          </div>
        </details>
        <details className="strategyDetails referenceGroup">
          <summary>Strategy Lab report</summary>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 8px" }}>
            {LAB_REPORT.when}. {inGameSeconds(LAB_REPORT.method)}
          </p>
          {LAB_REPORT.gaps.map((g) => (
            <div key={g.title} className="stratCard">
              <div className="stratHead">
                <span className="stratName">🔍 {g.title}</span>
              </div>
              <div className="dialList">
                <div className="dialRow"><span className="k">The state:</span><span>{inGameSeconds(g.state)}</span></div>
                <div className="dialRow"><span className="k">The fix:</span><span>{inGameSeconds(g.fix)}</span></div>
                <div className="dialRow"><span className="k">The effect:</span><span>{inGameSeconds(g.effect)}</span></div>
              </div>
            </div>
          ))}
          <div className="spendBox">
            <div className="spendTitle">🏆 Tournament — the four lab archetypes</div>
            <div className="spendNote">{inGameSeconds(LAB_REPORT.tournamentNote)}</div>
            {LAB_REPORT.pairings.map((p) => (
              <div key={p.a + p.b} className="spendRow">
                <span className="k">{p.a} vs {p.b}:</span>
                <span>{inGameSeconds(p.line)}</span>
              </div>
            ))}
            {LAB_REPORT.standings.map((s) => (
              <div key={s.name} className="spendRow">
                <span className="k">{s.name}:</span>
                <span>{inGameSeconds(s.line)}</span>
              </div>
            ))}
          </div>
          <div className="stratCard">
            <div className="stratHead">
              <span className="stratName">🧭 The adaptive question</span>
            </div>
            <div className="stratLine">{inGameSeconds(LAB_REPORT.adaptiveVerdict)}</div>
            <div className="dialList">
              {LAB_REPORT.adaptiveLines.map((l) => (
                <div key={l} className="dialRow"><span>{l}</span></div>
              ))}
            </div>
          </div>
          <div className="spendBox">
            <div className="spendTitle">📜 What the lab changed in the library</div>
            {LAB_REPORT.changeLog.map((c) => (
              <div key={c} className="spendRow"><span>{c}</span></div>
            ))}
          </div>
        </details>
      </>}
    </OverlaySheet>
  );
}
