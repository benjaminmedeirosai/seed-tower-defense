import { ProfileSettings } from "./ProfileSettings";
import { recordAction } from "./game-recording";
import { prepareTutorialScenario, tutorialScenarioProgress, tutorialGameAt } from "./tutorial-scenarios";
import { useCallback, useEffect, useLayoutEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { browserStorage, soloMode, enemyColors, readEnemyColor, writeEnemyColor, readQueueSidebar, writeQueueSidebar, readQueueSidebarWidth, writeQueueSidebarWidth, readPanelPlacement, writePanelPlacement, type PanelPlacement, type GameStorage, type SoloMode } from "./game-storage";
import { gameTime as gameClock, readArchive, soloRun, storeRun } from "./match-history";
import { applyMatchAction, type MatchAction } from "./versus";
import type { MatchView } from "./lobby";
import { ScreenshotPreview, ScreenshotShare } from "./ScreenshotShare";
import { IssueTracker } from "./IssueTracker";
import { IssueReport, captureIssueDiagnostics, type IssueSnapshot } from "./IssueReport";
import { Tutorial, tutorialPauses } from "./Tutorial";
import { ChallengeHub } from "./ChallengeHub";
import { Coin } from "./Coin";
import { DropPips } from "./DropPips";
import { FieldDictionary } from "./FieldDictionary";
import { OverlaySheet } from "./OverlaySheet";
import { StrategyLibrary } from "./StrategyLibrary";
import { SOLO_SPEEDS } from "./match-settings";
import type { SharedScreenshot } from "./screenshot";
import {
ANIMALS, ANIMAL_IDS, ATTACK_PERIOD, BARN_COINS_PER_TICK, BELL_GUARD_SECONDS, COIN_TICKS, COLS, MATURE_AGE, MAX_UPGRADE_LEVEL,
PLANTS, PLANT_IDS, REPAIR_HP_PER_UNIT, REPAIR_TICKS_PER_UNIT, ROWS, TICK_MS,
barnFrontTiles, bucketCap, buyWaterDrop, callFarmerHome, canSwapFarmerWork, farmerTaskId, farmerTaskIsActive, farmerUpgradePayment, farmerWorkEntries, seedWorkId,
coordLabel, describeOrder, dist, enqueueAnimalOrder, enqueueSeedOrder, enqueueUpgradeOrder, fmtRate,
applyFreePlay, beginGameRecording, freshGame, gameTick, gateHpAt, GATE_MAX_HP, gateLayout, gateStandingAt, injectPlantTask, isBarnTile, key, logEvent, moveQueuedOrder, orderBlockReason, orderCost, other, parseGame, parseTileKeyStrict, plantAt, plantAttackDamage, plantCoinInterval, plantMatureHp, plantThornDamage, plantEmoji, queueFenceRepair, queueRepairUnit,
plannedUpgradeLevel, plantRangeTiles, processOrderQueue, pumpRate, queuedSeedWaterDemand, removeQueuedOrder, runPlay, sanitizeRules, serializeGame,
MATCH_MAPS_BY_ID, canonicalTerrain, stageOf, soilPowerApprox, terrainAt, terrainGrowthAt, TERRAIN_NAME, upgCost, upgDef, upgGainText, upgValueAt, upgValueText, WATER_BUY_PRICE, waterDropFits, waterSummary,
applyWorld, WORLDS_BY_ID,
type Animal, type AnimalId, type Farmer, type GameState, type PlantId, type SeedJob,
type Side, type SideId,
} from "./game";
import { LOADOUTS_BY_ID, OPPONENT_LOADOUT_ID } from "./library";

/* ================= animation layer =================
   The sim resolves in discrete ticks; rendering does not have to.
   A requestAnimationFrame loop (FxLayer below) draws animals, farmers,
   projectiles and attack bursts on an overlay above the board, gliding
   units between their previous and current tiles and flying Pod Shooter
   peas from plant to target. The tick loop records glides/effects into
   AnimState whenever a tick changes the world; the sim itself is untouched. */

interface Glide { fromR: number; fromC: number; toR: number; toC: number; t0: number; dur: number }
interface Projectile {
  id: number; fromR: number; fromC: number; toR: number; toC: number; t0: number; dur: number;
  /** Unit key ("a<id>") of the animal being shot, when it was found: the
   *  pea then homes onto the animal's live (gliding) position each frame
   *  instead of the tile it stood on when the shot was fired. */
  targetKey?: string;
}
interface Burst { id: number; r: number; c: number; t0: number; dur: number; kind: "bite" | "trample" | "hit" | "thorns" }
/** A melee attacker's lunge: the unit nudges toward the target tile and
 *  back over `dur` ms while the bite burst plays ON that tile. This is
 *  what makes melee read as melee — the attacker moves, the TARGET tile
 *  flashes, and nothing ever travels between them. Projectiles are
 *  reserved for the one true ranged attack, Pod Shooter peas. */
interface Lunge { toR: number; toC: number; t0: number; dur: number }
interface AnimState {
  glides: Map<string, Glide>;
  projectiles: Projectile[];
  bursts: Burst[];
  lunges: Map<string, Lunge>;
  nextId: number;
}
function freshAnim(): AnimState {
  return { glides: new Map(), projectiles: [], bursts: [], lunges: new Map(), nextId: 1 };
}
const REDUCED_MOTION =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;

// Both players see their own barn at the bottom. Tile labels stay shared.
function boardRow(row: number, ownSide: SideId): number {
  return ownSide === "P" ? row : ROWS - 1 - row;
}

function FxLayer({ gsRef, animRef, ownSide }: { gsRef: { current: GameState | null }; animRef: { current: AnimState }; ownSide: SideId }) {
  const layerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const board = layer.parentElement;
    if (!board) return;
    const els = new Map<string, HTMLDivElement>();
    // The last position each unit was actually RENDERED at, and when it
    // first appeared. This is the ground truth for interpolation: a glide
    // is only ever trusted if it starts where the unit was last seen —
    // a unit never flies in from the board's corner (0,0) or anywhere
    // else it wasn't. Brand-new units have no last position: they fade
    // in on their real tile instead of gliding from nowhere.
    const lastPos = new Map<string, { r: number; c: number }>();
    const firstSeen = new Map<string, number>();
    let raf = 0;

    const getEl = (k: string, cls: string, text: string): HTMLDivElement => {
      let el = els.get(k);
      if (!el) {
        el = document.createElement("div");
        el.className = cls;
        layer.appendChild(el);
        els.set(k, el);
      }
      if (el.textContent !== text) el.textContent = text;
      return el;
    };
    const place = (el: HTMLDivElement, x: number, y: number, size: number, wholeTile: boolean) => {
      // A position that can't be resolved hides the element — it must
      // never fall back to the layer's top-left corner.
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(size)) {
        el.style.display = "none";
        return;
      }
      el.style.display = "";
      el.style.width = size + "px";
      el.style.height = size + "px";
      el.style.fontSize = Math.round(size * (wholeTile ? 0.5 : 0.66)) + "px";
      // Individual translate keeps the board position independent of the burst's scale animation.
      el.style.translate = (x - size / 2) + "px " + (y - size / 2) + "px";
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const g = gsRef.current;
      if (!g) return;
      const now = performance.now();
      const rect = board.getBoundingClientRect();
      if (rect.width < 10) return;
      const tile = (rect.width - 2 * (COLS - 1)) / COLS;
      const pitch = tile + 2;
      const cx = (c: number) => c * pitch + tile / 2;
      const cy = (r: number) => boardRow(r, ownSide) * pitch + tile / 2;
      const anim = animRef.current;
      const seen = new Set<string>();
      // Live rendered position of every unit this frame — projectiles home
      // onto their target's entry here so a pea tracks a moving animal.
      const unitPos = new Map<string, { r: number; c: number }>();

      // A farmer's equipped tool, shown as a small badge UNDERNEATH his
      // sprite: seed satchel on a seed run, bucket on a water run (or
      // whenever he's carrying drops), hammer while repairing, and the
      // pitchfork whenever he's defending — he always carries it, so
      // defending is the only condition. The farmer himself is always
      // the farmer — the tool never replaces him.
      const toolFor = (f: Farmer): string | null => {
        if (f.state === "repair" || f.state === "fence-repair") return "🔨";
        if (f.state === "fill") return "🛢️";
        if (f.state === "defend") return "pitchfork";
        if (f.state === "seed") return "🫘";
        if (f.state === "water") return "🪣";
        if (f.bucketDrops > 0) return "🪣";
        return null;
      };
      const getToolEl = (k: string, tool: string): HTMLDivElement => {
        let el = els.get(k);
        if (!el) {
          el = document.createElement("div");
          el.className = "fxTool";
          layer.appendChild(el);
          els.set(k, el);
        }
        if (tool === "pitchfork") {
          // A DRAWN pitchfork (three tines curving into one handle) —
          // the old 🍴 fork-and-knife emoji read as a place setting.
          if (!el.dataset.pitchfork) {
            el.dataset.pitchfork = "1";
            el.innerHTML =
              '<svg viewBox="0 0 24 24" fill="none" stroke="#7a4a21" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 2.5v6c0 3.6 3 5.5 7 5.5s7-1.9 7-5.5v-6"/><path d="M12 2.5V14"/><path d="M12 14v7.5"/></svg>';
          }
        } else if (el.textContent !== tool) {
          delete el.dataset.pitchfork;
          el.textContent = tool;
        }
        return el;
      };

      // An animal's health bar: a slim track + fill element that rides
      // UNDERNEATH the sprite at the unit's live (interpolated) position,
      // styled exactly like the plants' .phpbar/.phpfill — same 3px
      // height, same hi/mid/lo thresholds and colors.
      const getBarEl = (k: string): { bar: HTMLDivElement; fill: HTMLSpanElement } => {
        let bar = els.get(k) as HTMLDivElement | undefined;
        if (!bar) {
          bar = document.createElement("div");
          bar.className = "fxHpbar";
          const fill = document.createElement("span");
          fill.className = "fxHpfill";
          bar.appendChild(fill);
          layer.appendChild(bar);
          els.set(k, bar);
        }
        return { bar, fill: bar.firstElementChild as HTMLSpanElement };
      };

      // units: animals and farmers, gliding between tiles. First pass:
      // Resolve position and whether a unit shares its tile with something to keep visible.
      interface UnitDraw { k: string; cls: string; text: string; r: number; c: number; engaged: boolean; tool?: string | null; hpFrac?: number }
      const draws: UnitDraw[] = [];
      const basePos = (k: string, r0: number, c0: number): { r: number; c: number } => {
        let r = r0;
        let c = c0;
        const gl = anim.glides.get(k);
        const last = lastPos.get(k);
        if (gl) {
          // Trust a glide only if it ends on the unit's actual current
          // tile AND we know where the unit was last rendered. Its start
          // is then REBASED onto that last rendered position — whatever
          // the tick loop recorded, the unit visibly travels from where
          // it was, never from a corner or a stale tile. Anything else
          // (new unit, stale glide) snaps to the real tile.
          const endsHere =
            Number.isFinite(gl.toR) && Number.isFinite(gl.toC) &&
            Math.abs(gl.toR - r0) < 0.01 && Math.abs(gl.toC - c0) < 0.01;
          if (last && endsHere && !REDUCED_MOTION && gl.dur > 0) {
            const t = Math.min(1, Math.max(0, (now - gl.t0) / gl.dur));
            // MANHATTAN glide: the interpolation walks an L — rows
            // first, then columns, the same order the engine's
            // stepToward moves — never the straight line between the
            // two tiles. Units move orthogonally by rule; a linear
            // lerp across a two-axis displacement (a farmer banking
            // two steps in one tick) drew a diagonal the rules never
            // allowed, which is exactly what the player caught.
            const dr = gl.toR - last.r;
            const dc = gl.toC - last.c;
            const steps = Math.abs(dr) + Math.abs(dc);
            if (steps <= 0) {
              r = gl.toR;
              c = gl.toC;
            } else {
              const prog = t * steps;
              const rMove = Math.min(prog, Math.abs(dr));
              const cMove = Math.min(Math.max(prog - Math.abs(dr), 0), Math.abs(dc));
              r = last.r + Math.sign(dr) * rMove;
              c = last.c + Math.sign(dc) * cMove;
            }
            if (t >= 1) anim.glides.delete(k);
          } else {
            anim.glides.delete(k);
          }
        }
        return { r, c };
      };
      for (const sideId of ["P", "E"] as SideId[]) {
        const s = g.sides[sideId];
        for (const a of s.animals) {
          // Unit keys are SIDE-QUALIFIED ("aP5" / "aE5"): ids are unique
          // across the whole match by construction (one shared counter,
          // repaired on load), and the side prefix means even a bad id
          // could never make one side's unit overwrite the other's.
          const k = "a" + sideId + a.id;
          const pos = basePos(k, a.r, a.c);
          if (!Number.isFinite(pos.r) || !Number.isFinite(pos.c)) continue;
          draws.push({
            k, cls: "fxUnit " + (sideId === ownSide ? "mine" : "theirs"), text: ANIMALS[a.species].icon,
            r: pos.r, c: pos.c,
            engaged: !!plantAt(g, a.r, a.c),
            hpFrac: a.maxHp > 0 ? a.hp / a.maxHp : 0,
          });
        }
        for (const f of s.farmers) {
          const k = "f" + sideId + f.id;
          const pos = basePos(k, f.r, f.c);
          if (!Number.isFinite(pos.r) || !Number.isFinite(pos.c)) continue;
          draws.push({
            k, cls: "fxUnit farmer " + (sideId === ownSide ? "mine" : "theirs"),
            text: "🧑‍🌾",
            r: pos.r, c: pos.c,
            engaged: f.state === "repair" || f.state === "fence-repair" || f.state === "upgrade" || !!plantAt(g, f.r, f.c),
            tool: toolFor(f),
          });
        }
      }
      // Second pass: in-tile offsets. A lone unit sits at tile center —
      // unless it's engaged, in which case it shifts to the tile's
      // TOP-RIGHT so the plant/target it's working on stays visible.
      // Units sharing a tile split into corners (engaged first) instead
      // of stacking in a perfect overlap.
      const SLOTS: [number, number][] = [
        [0.26, -0.26], // top-right
        [-0.26, 0.26], // bottom-left
        [-0.26, -0.26], // top-left
        [0.26, 0.26], // bottom-right
        [0, 0],
      ];
      const groups = new Map<string, UnitDraw[]>();
      for (const d of draws) {
        const gk = Math.round(d.r) + "," + Math.round(d.c);
        const arr = groups.get(gk);
        if (arr) arr.push(d);
        else groups.set(gk, [d]);
      }
      for (const group of groups.values()) {
        group.sort((x, y) => Number(y.engaged) - Number(x.engaged));
        group.forEach((d, i) => {
          const [oc, orr] = group.length === 1 && !d.engaged ? [0, 0] : SLOTS[Math.min(i, SLOTS.length - 1)]!;
          const fr = d.r + (ownSide === "P" ? orr : -orr);
          const fc = d.c + oc;
          // Melee lunge: a unit that just attacked nudges toward the
          // tile it hit and back (out-and-back sine over the lunge's
          // lifetime), so the attack's direction reads from the
          // ATTACKER's motion while the burst plays on the target tile.
          let lr = fr;
          let lc = fc;
          const lg = anim.lunges.get(d.k);
          if (lg) {
            // Origin guard for lunges: a lunge "toward (0,0)" from a
            // unit that isn't next to the corner is a failed position
            // resolution, not an attack — drop it rather than nudge
            // the sprite toward the corner.
            const badOriginLunge =
              lg.toR === 0 && lg.toC === 0 && Math.max(Math.abs(d.r), Math.abs(d.c)) > 1;
            if (badOriginLunge || REDUCED_MOTION || now - lg.t0 >= lg.dur) {
              anim.lunges.delete(d.k);
            } else {
              const t = Math.max(0, (now - lg.t0) / lg.dur);
              const s = Math.sin(Math.PI * t) * 0.34;
              const dr = lg.toR - d.r;
              const dc = lg.toC - d.c;
              const m = Math.max(Math.abs(dr), Math.abs(dc));
              if (m > 0.01) {
                lr = fr + (dr / m) * s;
                lc = fc + (dc / m) * s;
              }
            }
          }
          unitPos.set(d.k, { r: lr, c: lc });
          seen.add(d.k);
          // Remember the base (pre-offset) position as the last place
          // this unit was rendered — the next glide starts from here.
          lastPos.set(d.k, { r: d.r, c: d.c });
          const el = getEl(d.k, d.cls, d.text);
          // A unit appearing for the first time fades in on its tile
          // instead of snapping in from nowhere.
          if (!firstSeen.has(d.k)) firstSeen.set(d.k, now);
          el.style.opacity = REDUCED_MOTION ? "" : String(Math.min(1, (now - (firstSeen.get(d.k) ?? now)) / 250));
          place(el, cx(lc), cy(lr), tile, false);
          // The equipped-tool badge rides UNDERNEATH the unit's sprite.
          if (d.tool) {
            const bk = d.k + "-tool";
            seen.add(bk);
            const bel = getToolEl(bk, d.tool);
            bel.style.opacity = el.style.opacity;
            place(bel, cx(lc), cy(lr) + pitch * 0.37, tile * 0.46, false);
          }
          // The health bar rides with the animal at the SAME interpolated
          // position the sprite was just placed at (glide + lunge + slot
          // offset all included), so it can never lag or jitter behind.
          if (d.hpFrac != null) {
            const bk = d.k + "-hp";
            seen.add(bk);
            const { bar, fill } = getBarEl(bk);
            const frac = Math.max(0, Math.min(1, d.hpFrac));
            const cls = "fxHpfill " + (frac > 0.5 ? "hi" : frac > 0.25 ? "mid" : "lo");
            if (fill.className !== cls) fill.className = cls;
            fill.style.width = Math.round(frac * 100) + "%";
            bar.style.opacity = el.style.opacity;
            const bw = tile * 0.8;
            bar.style.width = bw + "px";
            bar.style.transform = "translate(" + (cx(lc) - bw / 2) + "px," + (cy(lr) + pitch * 0.42 - 1.5) + "px)";
          }
        });
      }
      // Forget units that left the board, so a recycled key can never
      // inherit a stranger's position.
      for (const k of [...lastPos.keys()]) {
        if (!unitPos.has(k)) {
          lastPos.delete(k);
          firstSeen.delete(k);
        }
      }

      // GLOBAL ORIGIN GUARD (render half): the layer origin (0,0) is a
      // legal tile but also the classic failure coordinate — an effect
      // may render at or travel from (0,0) ONLY when combat genuinely
      // involves that tile right now (a plant stands there, or a unit
      // stands there). Anything else resolving to the origin is treated
      // as unresolvable and skipped, whatever slipped past the
      // collector's own guard.
      const gsNow = gsRef.current;
      let originLiveNow = false;
      if (gsNow) {
        originLiveNow =
          !!gsNow.sides.P.plants["0,0"] ||
          !!gsNow.sides.E.plants["0,0"] ||
          gsNow.sides.P.animals.some((a) => a.r === 0 && a.c === 0) ||
          gsNow.sides.E.animals.some((a) => a.r === 0 && a.c === 0) ||
          gsNow.sides.P.farmers.some((f) => f.r === 0 && f.c === 0) ||
          gsNow.sides.E.farmers.some((f) => f.r === 0 && f.c === 0);
      }

      // projectiles: peas in flight from a Pod Shooter to its target. The
      // flight is deliberately slow (~700ms at 1x) so the pea is easy to
      // follow; it launches the moment the tick resolves — i.e. just as
      // the target has arrived on the tile it will be hit on — and homes
      // onto the target's live position, so it lands while the target is
      // still there (the next tick is a full second away).
      anim.projectiles = anim.projectiles.filter((p) => now - p.t0 < p.dur);
      for (const p of anim.projectiles) {
        const k = "p" + p.id;
        const tgt = p.targetKey ? unitPos.get(p.targetKey) : undefined;
        const endR = tgt ? tgt.r : p.toR;
        const endC = tgt ? tgt.c : p.toC;
        if (!originLiveNow && ((p.fromR === 0 && p.fromC === 0) || (endR === 0 && endC === 0))) continue;
        seen.add(k);
        const t = Math.min(1, (now - p.t0) / p.dur);
        const el = getEl(k, "fxPea", "🟢");
        place(el, cx(p.fromC + (endC - p.fromC) * t), cy(p.fromR + (endR - p.fromR) * t), tile * 0.5, false);
      }

      // bursts: bites, tramples, hits, thorn retaliation — all of them
      // TILE-FOCUSED: the effect plays centered on the tile being
      // attacked, never traveling from attacker to target. Only Pod
      // Shooter peas (above) are projectiles.
      anim.bursts = anim.bursts.filter((b) => now - b.t0 < b.dur);
      for (const b of anim.bursts) {
        const k = "b" + b.id;
        if (!originLiveNow && b.r === 0 && b.c === 0) continue;
        seen.add(k);
        const el = getEl(k, "fxBurst " + b.kind, b.kind === "bite" ? "💥" : b.kind === "hit" ? "✹" : b.kind === "thorns" ? "✷" : "");
        el.style.animationDuration = b.dur + "ms";
        place(el, cx(b.c), cy(b.r), tile, b.kind === "trample");
      }

      // drop elements for entities/effects that no longer exist
      for (const [k, el] of els) {
        if (!seen.has(k)) {
          el.remove();
          els.delete(k);
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      for (const el of els.values()) el.remove();
      els.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="fxLayer" ref={layerRef} aria-hidden="true" />;
}

function BoardPopover({ board, r, c, className, label, id, placement = "near", children }: { board: HTMLElement | null; r: number; c: number; className: string; label: string; id?: string; placement?: PanelPlacement; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, ready: false });
  const host = board?.parentElement;
  useLayoutEffect(() => {
    const popup = ref.current;
    if (!board || !host || !popup) return;
    const measure = () => {
      const bounds = host.getBoundingClientRect();
      const grid = board.getBoundingClientRect();
      const rect = popup.getBoundingClientRect();
      const own = board.closest(".game")?.getAttribute("data-own-side") ?? "P";
      const row = boardRow(r, own as SideId);
      const x = placement === "bottom" ? bounds.width / 2 : grid.left - bounds.left + (c + .5) * grid.width / COLS;
      const tileTop = grid.top - bounds.top + row * grid.height / ROWS;
      const tileBottom = tileTop + grid.height / ROWS;
      const top = placement === "bottom" ? bounds.height - rect.height - 4 : tileTop - rect.height - 5 >= 4 ? tileTop - rect.height - 5 : tileBottom + 5;
      setPosition({ left: Math.max(4, Math.min(x - rect.width / 2, bounds.width - rect.width - 4)), top: Math.max(4, Math.min(top, bounds.height - rect.height - 4)), ready: true });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board); observer.observe(host); observer.observe(popup);
    return () => observer.disconnect();
  }, [board, host, r, c, placement]);
  return host ? createPortal(<div ref={ref} id={id} role="group" aria-label={label} className={`boardPopover ${className}`} onPointerDown={event => event.stopPropagation()} style={{ left: position.left, top: position.top, visibility: position.ready ? "visible" : "hidden" }}>{children}</div>, host) : null;
}

type Sel =
  | { type: "none" }
  | { type: "tile"; r: number; c: number }
  | { type: "plant"; r: number; c: number }
  | { type: "animals" }
  | { type: "upgrades" }
  | { type: "queue" }
  | { type: "animal"; id: number };

/** Upgrades grouped by the farmer and barn controls. */


/** Route-drawing state for a pending animal spawn: the animal is only
 *  ordered when the player taps Launch — the order goes into the order
 *  queue with this route, and is charged only when it executes. While
 *  drawing, nothing is charged and nothing has spawned. There is no
 *  destination setting: after its route, every animal continues to
 *  the enemy barn, always. */
interface DrawState {
  species: AnimalId;
  path: string[];
}

/** Tiles a route may START on: the player's barn's two FRONT DOOR
 *  tiles only — animals exit the barn through its front face,
 *  never the sides and never a diagonal corner (the player's rule;
 *  the engine enforces the same doors at launch in spawnAnimal). */
function drawStartTiles(side: SideId): Set<string> {
  return new Set(barnFrontTiles(side).map((t) => key(t.r, t.c)));
}

/** Can tile (r,c) extend this route? Start tiles only for the first tile;
 *  after that, each tile must be ORTHOGONALLY adjacent to the last drawn
 *  tile — movement is Manhattan, so a diagonal leg would promise a step
 *  the animal can never take — and no tile repeats. Drawing always
 *  continues from the last point. */
function canExtendPath(side: SideId, path: string[], r: number, c: number): boolean {
  if (isBarnTile(r, c)) return false;
  const k = key(r, c);
  if (path.includes(k)) return false;
  if (!path.length) return drawStartTiles(side).has(k);
  const last = parseTileKeyStrict(path[path.length - 1]!);
  if (!last) return false;
  return Math.abs(last.r - r) + Math.abs(last.c - c) === 1;
}

/** When a fast drag lands on the DIAGONAL of the last drawn tile, the
 *  corner tile that bridges it (row-first, the way animals step) —
 *  or null when (r,c) is not a bridgeable diagonal. Lets a stroke
 *  sweep diagonally across the board without stalling, while the
 *  route it lays stays all-orthogonal. */
function bridgeTile(path: string[], r: number, c: number): string | null {
  if (!path.length) return null;
  const last = parseTileKeyStrict(path[path.length - 1]!);
  if (!last) return null;
  if (Math.abs(last.r - r) !== 1 || Math.abs(last.c - c) !== 1) return null;
  const mid = { r, c: last.c };
  if (isBarnTile(mid.r, mid.c)) return null;
  const mk = key(mid.r, mid.c);
  return path.includes(mk) ? null : mk;
}

function findAnimalById(gs: GameState, id: number): Animal | null {
  for (const sideId of ["P", "E"] as SideId[]) {
    const a = gs.sides[sideId].animals.find((x) => x.id === id);
    if (a) return a;
  }
  return null;
}


/** Radial progress ring around a resource icon: fills clockwise like a
 *  clock showing progress toward the NEXT unit (next coin / next drop).
 *  The number beside the icon stays the amount; the ring is the timing. */
function ProgressRing({ frac, tone, children }: { frac: number; tone: "coin" | "water" | "repair"; children: ReactNode }) {
  const r = 13;
  const circ = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, frac));
  return (
    <span className="ringWrap">
      <svg className="ringSvg" viewBox="0 0 32 32" aria-hidden="true">
        <circle className="ringBg" cx="16" cy="16" r={r} />
        <circle
          className={"ringFg " + tone}
          cx="16"
          cy="16"
          r={r}
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - f)}
          transform="rotate(-90 16 16)"
        />
      </svg>
      <span className="ringIcon">{children}</span>
    </span>
  );
}

function HealthBar({ health, max }: { health: number; max: number }) {
  const fraction = Math.max(0, Math.min(1, health / max));
  const tone = fraction > 0.5 ? "hi" : fraction > 0.25 ? "mid" : "lo";
  return (
    <span className="phpbar" aria-hidden="true">
      <span className={"phpfill " + tone} style={{ width: fraction * 100 + "%" }} />
    </span>
  );
}

function BarnArt({ health, max }: { health: number; max: number }) {
  const fraction = health / max;
  const condition = fraction > 0.75 ? "intact" : fraction > 0.5 ? "scuffed" : fraction > 0.25 ? "damaged" : "critical";
  return (
    <span className="barnArt" data-condition={condition} aria-hidden="true">
      <span className="barnWall" />
      {condition === "critical" && <span className="barnDoorway" />}
      <span className="barnDoor" />
      <span className="barnLoft" />
      <span className="barnRoof" />
      {condition === "critical" && <span className="barnExposedBeam" />}
      {condition !== "intact" && <span className="barnSplit barnSplitLeft" />}
      {(condition === "damaged" || condition === "critical") && <span className="barnSplit barnSplitRight" />}
      {condition === "damaged" && <span className="barnShingle" />}
      {condition === "critical" && <span className="barnFallenBoard" />}
    </span>
  );
}

interface IconBtnProps {
  icon: ReactNode;
  stats?: { hp: number; effect: ReactNode; timing?: string };
  badge?: string;
  price?: number;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  title: string;
  ariaLabel: string;
  onClick: () => void;
}

function IconBtn(props: IconBtnProps) {
  const cls =
    "iconbtn" +
    (props.active ? " active" : "") +
    (props.price !== undefined ? " priced" : "") +
    (props.className ? " " + props.className : "");
  return (
    <button
      type="button"
      className={cls}
      disabled={props.disabled}
      title={props.title}
      aria-label={props.ariaLabel}
      onClick={props.onClick}
    >
      {props.stats ? <span className="choiceIcon" aria-hidden="true">{props.icon}</span> : props.icon}
      {props.stats && <>
        <span className="choiceStats" aria-hidden="true"><span>♥{props.stats.hp}</span><span className="choiceEffect">{props.stats.effect}</span></span>
        {props.stats.timing && <span className="choiceTiming" aria-hidden="true">{props.stats.timing}</span>}
      </>}
      {props.price !== undefined && <span className="priceTag"><Coin /> {props.price}</span>}
      {props.badge && <small>{props.badge}</small>}
    </button>
  );
}

interface OnlineGame extends MatchView {
  notice: { message: string } | null;
  reconnecting: boolean;
  host: boolean;
  screenshot?: SharedScreenshot;
  sendScreenshot(image: string): Promise<boolean>;
  control(kind: "pause" | "play"): void;
  act(action: MatchAction): void;
  returnToLobby(): void;
}

type ToolbarInspector = "coins" | "water" | "log";

function FarmerPriorityNotice({ change }: { change?: { tick: number; reason: string } }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    setVisible(!!change);
    if (!change) return;
    const timer = setTimeout(() => setVisible(false), 6000);
    return () => clearTimeout(timer);
  }, [change?.tick, change?.reason]);
  return visible && change ? <p className="queueAutoStatus" role="status">Auto priority · {change.reason}</p> : null;
}

export function App({ api, online, landing = false, openLobby, multiplayerContent, multiplayerStatus, initialMultiplayer }: { api: GameStorage; online?: OnlineGame; landing?: boolean; openLobby?: () => void; multiplayerContent?: ReactNode; multiplayerStatus?: "connecting" | "online" | "error"; initialMultiplayer?: boolean }) {
  const ownSide = online?.side ?? "P";
  const enemySide = other(ownSide);
  const isOnline = online !== undefined;
  const load = useQuery({ queryKey: ["saved-game"], queryFn: () => api.loadGame({}), enabled: !isOnline });
  const [gs, setGs] = useState<GameState | null>(online?.game ?? null);
  const gsRef = useRef<GameState | null>(online?.game ?? null);
  const savedModesRef = useRef<Partial<Record<SoloMode, GameState>>>({});
  const animRef = useRef<AnimState>(freshAnim());
  const initRef = useRef(false);
  const [sel, setSel] = useState<Sel>({ type: "none" });
  const selRef = useRef<Sel>(sel);
  selRef.current = sel;
  const [draw, setDraw] = useState<DrawState | null>(null);
  const drawRef = useRef<DrawState | null>(null);
  drawRef.current = draw;
  const [stroke, setStroke] = useState(false);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [dictOpen, setDictOpen] = useState(false);
  const [toolbarInspector, setToolbarInspector] = useState<ToolbarInspector | null>(null);
  const inspectorTriggerRef = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const [issueTrackerOpen, setIssueTrackerOpen] = useState(() => new URLSearchParams(location.search).has("feedback"));
  const [issueTrackerFilter, setIssueTrackerFilter] = useState<"all" | "open">("all");
  const [issueSnapshot, setIssueSnapshot] = useState<IssueSnapshot | null>(null);
  const [enemyColor, setEnemyColor] = useState(readEnemyColor);
  const [summonPlacement, setSummonPlacement] = useState(() => readPanelPlacement("summon"));
  const [detailsPlacement, setDetailsPlacement] = useState(() => readPanelPlacement("details"));
  const [queueSidebar, setQueueSidebar] = useState(readQueueSidebar);
  const [preferredQueueWidth, setPreferredQueueWidth] = useState(readQueueSidebarWidth);
  const [queueWidth, setQueueWidth] = useState(106);
  const [queueMaxWidth, setQueueMaxWidth] = useState(480);
  const queueDrag = useRef<{ pointerId: number; startX: number; startWidth: number; width: number } | null>(null);
  const [queueVisible, setQueueVisible] = useState(true);
  const [queueSidebarActive, setQueueSidebarActive] = useState(false);
  const [wideLayout, setWideLayout] = useState(false);
  const [stratOpen, setStratOpen] = useState(false);
  const [endDismissed, setEndDismissed] = useState(false);
  const [setupOpen, setSetupOpen] = useState(landing);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [tutorialVisit, setTutorialVisit] = useState(0);
  const [tutorialSeedOrdered, setTutorialSeedOrdered] = useState(false);
  const [tutorialLaunched, setTutorialLaunched] = useState(false);
  const tutorialStepRef = useRef(tutorialStep);
  tutorialStepRef.current = tutorialStep;
  const preTutorialRef = useRef<GameState | null>(null);
  const moveTutorial = useCallback((step: number) => {
    tutorialStepRef.current = step;
    setTutorialStep(step);
    const game = gsRef.current;
    if (game?.tutorial) { prepareTutorialScenario(game, step); setGs({ ...game }); }
    if (step === 3) setTutorialSeedOrdered(false);
    if (step >= 17) {
      setToolbarInspector(null); setSel({ type: "none" }); setDraw(null); setToolbarMenu(null);
    }
  }, []);
  const [toolbarMenu, setToolbarMenu] = useState<"game" | "speed" | null>(null);
  const toolbarMenuRef = useRef<HTMLDivElement>(null);
  const toolbarId = useId();
  const matchLogOpen = toolbarInspector === "log";

  const toggleToolbarInspector = (kind: ToolbarInspector, trigger: HTMLButtonElement) => {
    inspectorTriggerRef.current = trigger;
    setToolbarInspector((current) => current === kind ? null : kind);
  };
  const closeToolbarInspector = () => {
    setToolbarInspector(null);
    inspectorTriggerRef.current?.focus();
  };

  useEffect(() => {
    if (!toolbarMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolbarMenuRef.current?.contains(event.target)) {
        setToolbarMenu(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      toolbarMenuRef.current?.querySelector("button")?.focus();
      setToolbarMenu(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [toolbarMenu]);

  // Match primary touch controls to the live board's tile width, including phone frames.
  useEffect(() => {
    const board = boardRef.current;
    const game = board?.closest<HTMLElement>(".game");
    if (!board || !game) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setWideLayout(game.clientWidth >= 760);
        const maxQueueWidth = Math.max(106, Math.min(480, Math.floor(game.clientWidth * .65)));
        const widthForQueue = Math.max(106, Math.min(maxQueueWidth, preferredQueueWidth ?? Math.min(360, game.clientWidth - 350)));
        setQueueMaxWidth(maxQueueWidth); setQueueWidth(widthForQueue);
        game.style.setProperty("--queue-width", `${widthForQueue}px`);
        const right = game.querySelector<HTMLElement>(".toolbarRight");
        setQueueSidebarActive(queueSidebar);
        if (right) game.style.setProperty("--header-side-width", `${right.getBoundingClientRect().width}px`);
        const dock = game.querySelector<HTMLElement>(".farmerDock");
        if (dock) game.style.setProperty("--dock-height", `${dock.getBoundingClientRect().height}px`);
        const tile = board.querySelector<HTMLElement>(".tile");
        const width = tile?.getBoundingClientRect().width ?? 0;
        if (width > 0) game.style.setProperty("--grid-tile-width", `${width}px`);
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(board); observer.observe(game);
    const dock = game.querySelector(".farmerDock"); if (dock) observer.observe(dock);
    const right = game.querySelector(".toolbarRight"); if (right) observer.observe(right);
    measure();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [setupOpen, gs !== null, toolbarInspector, queueSidebar, queueSidebarActive, preferredQueueWidth]);

  const closeToolbarOnBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setToolbarMenu(null);
  };
  const worldResults = useQuery({ queryKey: ["world-results"], queryFn: () => api.getWorldResults({}), enabled: !isOnline });
  const hasArchive = api === browserStorage && !isOnline;
  const archive = useQuery({ queryKey: ["match-history"], queryFn: readArchive, enabled: hasArchive && setupOpen });
  const finishedSolo = hasArchive && gs?.gameOver && !gs.tutorial ? gs : null;
  const refreshArchive = archive.refetch;
  useEffect(() => {
    const updated = () => { void refreshArchive(); };
    const failed = (event: Event) => toastRef.current((event as CustomEvent<string>).detail);
    window.addEventListener("match-history-updated", updated);
    window.addEventListener("history-sync-error", failed);
    return () => { window.removeEventListener("match-history-updated", updated); window.removeEventListener("history-sync-error", failed); };
  }, [refreshArchive]);
  useEffect(() => {
    if (!finishedSolo) return;
    const run = soloRun(finishedSolo);
    if (run) void storeRun(run).then(() => refreshArchive());
  }, [finishedSolo, refreshArchive]);
  const recordedGameRef = useRef(0);
  /* Challenge Hub completion: when a WORLD match ends, record the
   *  result once (per game number) in the hub's profile — the record
   *  the difficulty labels get re-ranked from. This hook MUST stay
   *  above the loading early return below: a hook that only runs
   *  once gs exists changes the hook count between renders and
   *  React unmounts the whole page (error #310). */
  const overWorldId = gs?.gameOver ? gs.worldId : "";
  const overResult = gs?.endResult ?? null;
  const overNumber = gs?.gameNumber ?? 0;
  useEffect(() => {
    if (isOnline || !overWorldId || !WORLDS_BY_ID[overWorldId] || (overResult !== "win" && overResult !== "lose")) return;
    if (recordedGameRef.current === overNumber && overNumber > 0) return;
    recordedGameRef.current = overNumber;
    // The action's worldId is the hub's id enum; overWorldId was
    // just validated against WORLDS_BY_ID above.
    void api
      .recordWorldResult({ worldId: overWorldId, result: overResult, gameNumber: overNumber })
      .then(() => worldResults.refetch())
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overWorldId, overResult, overNumber]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ---------- save machinery: latest-wins queue drained in order ----------
     Hardened after the player's report that a freshly started
     Fortress game kept being replaced on return by a resume of an
     older one: a save used to be dropped silently on any failure,
     and one hung request wedged the drain for the rest of the
     session (every later save queued behind it and never landed),
     so the server kept serving the last state that HAD landed —
     an old game. Now each attempt races an 8-second timeout and
     failures retry with the newest state; and the server refuses
     writes older than the match it holds, so even a hung attempt
     landing late cannot resurrect a superseded game. */
  const pendingSaveRef = useRef(new Map<SoloMode, string>());
  const savingRef = useRef(false);
  const queueSave = (g: GameState) => {
    if (isOnline || g.tutorial) return;
    const mode = soloMode(g);
    savedModesRef.current = { [mode]: g };
    pendingSaveRef.current.clear();
    pendingSaveRef.current.set(mode, serializeGame(g));
    if (savingRef.current) return;
    savingRef.current = true;
    void (async () => {
      let failures = 0;
      while (pendingSaveRef.current.size) {
        const [mode, s] = pendingSaveRef.current.entries().next().value!;
        pendingSaveRef.current.delete(mode);
        try {
          await Promise.race([
            api.saveGame({ state: s }),
            new Promise<never>((_resolve, reject) =>
              setTimeout(() => reject(new Error("save timed out")), 8000),
            ),
          ]);
          failures = 0;
        } catch {
          failures++;
          if (failures >= 4) break; // a later tick/action queues a fresher save anyway
          // Retry with the newest state — a fresher commit may
          // already have replaced the one that just failed.
          if (!pendingSaveRef.current.has(mode)) pendingSaveRef.current.set(mode, s);
          await new Promise((res) => setTimeout(res, 1500));
        }
      }
      savingRef.current = false;
    })();
  };

  /* Flush the newest state when the page is hidden or closed: the
   * last ticks of a session are exactly the ones a killed webview
   * used to take with it. */
  useEffect(() => {
    const flush = () => {
      const g = gsRef.current;
      if (g) queueSave(g);
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = (g: GameState) => {
    setGs({ ...g });
    queueSave(g);
  };

  const toast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2200);
  };
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const notify = (msg: string) => toastRef.current(msg);
  const onlineNotice = online?.notice;
  useEffect(() => {
    if (onlineNotice) toastRef.current(onlineNotice.message);
  }, [onlineNotice]);

  /* ---------- restore the saved match (or start + save a fresh one) ---------- */
  useEffect(() => {
    if (isOnline || initRef.current || !load.data || !load.isFetchedAfterMount) return;
    initRef.current = true;
    const parsed = load.data.state ? parseGame(load.data.state) : null;
    if (parsed && !parsed.tutorial) savedModesRef.current = { [soloMode(parsed)]: parsed };
    void (async () => {
      // A Challenge Hub world may be ARMED for the next start (the
      // keeper arms one from chat when the player asks for a
      // challenge start). An armed world SUPERSEDES any saved match —
      // arming one IS the instruction "start this game instead" — so
      // it is checked BEFORE the save is restored. One-shot:
      // getPendingWorld consumes it, so a plain reload of the world
      // match it started restores the save as usual.
      let worldId: string | null = null;
      try {
        worldId = (await api.getPendingWorld({})).worldId;
      } catch {
        worldId = null;
      }
      const world = worldId ? WORLDS_BY_ID[worldId] : undefined;
      if (!world && parsed) {
        beginGameRecording(parsed, true);
        gsRef.current = parsed;
        setGs(parsed);
        if (landing || !parsed.gameOver) setSetupOpen(true);
        return;
      }
      if (landing && !world) {
        // The dictionary needs rules to display before any match has started.
        const preview = freshGame();
        preview.log = [];
        setGs(preview);
        return;
      }
      // A fresh match (no save, a save wiped by a breaking board
      // change, or an armed world superseding the save): it claims
      // the NEXT GAME NUMBER — matches are numbered in start order
      // (the player's call), and the counter lives server-side so a
      // wipe never reuses one. A standard fresh match plays on the
      // canonical ground (see canonicalTerrain in game.ts) and needs
      // no seed.
      let n = 0;
      try {
        n = (await api.claimGameNumber({})).n;
      } catch {
        n = 0; // the number is a label, never a blocker
      }
      const g = freshGame(world ? world.oppLoadout : OPPONENT_LOADOUT_ID, n);
      if (world) applyWorld(g, world.id);
      beginGameRecording(g);

      gsRef.current = g;
      setGs(g);
      queueSave(g);
      if (world) notify("🌍 Challenge started: " + world.icon + " " + world.name);
      // A fresh standard start lands on the hub too (Resume drops
      // into the match behind it). An ARMED world was already
      // chosen for the player, so it starts straight into play.
      if (!world) setSetupOpen(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load.data, load.isFetchedAfterMount]);

  /* ---------- Barn Rules sync ----------
     The barn_rules table is the source of truth for the player's rules
     (the barn manager writes it from chat; this client would otherwise
     clobber it with every per-tick state save). Poll it: when the
     settings change under us, apply them into the running match, note
     it in the match log, and pop the badge. When a rule REQUEST the
     player sent resolves (applied / needs_info), badge that too. A
     local toggle writes through immediately and stamps
     localRulesChangeAt so a stale in-flight poll can't revert it. */
  const rulesQuery = useQuery({
    queryKey: ["barn-rules"],
    queryFn: () => api.getBarnRules({}),
    refetchInterval: 8000,
    enabled: !isOnline,
  });
  const serverRulesRef = useRef<string | null>(null);
  const localRulesChangeAt = useRef(0);
  const reqStatusRef = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    const data = rulesQuery.data;
    if (isOnline || !data) return;
    if (reqStatusRef.current === null) {
      reqStatusRef.current = new Map(data.requests.map((r) => [r.id, r.status] as const));
    } else {
      for (const r of data.requests) {
        const was = reqStatusRef.current.get(r.id);
        if (was === "pending" && r.status === "applied") {
          toastRef.current("📜 Barn rules updated — your rule was applied");
        } else if (was === "pending" && r.status === "needs_info") {
          toastRef.current("📜 The barn manager needs more info — check the rule log at your barn");
        }
        reqStatusRef.current.set(r.id, r.status);
      }
    }
    const g = gsRef.current;
    if (data.settings && g) {
      const incoming = sanitizeRules(data.settings);
      const incomingJson = JSON.stringify(incoming);
      const settled = Date.now() - localRulesChangeAt.current > 10000;
      if (settled && incomingJson !== serverRulesRef.current) {
        serverRulesRef.current = incomingJson;
        if (incomingJson !== JSON.stringify(g.sides.P.rules)) {
          recordAction(g, "P", "set-rules", { rules: incoming }, "command", "system");
          g.sides.P.rules = incoming;
          logEvent(g, "P", "rules", "📜 Barn Rules updated by the barn manager");
          commit(g);
          toastRef.current("📜 Barn rules updated");
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulesQuery.data]);

  /* The guide, Strategies, main menu, and settings pause solo
     play while open. Dismissing a panel preserves the manual pause. */
  const bigOverlayOpen = dictOpen || stratOpen || setupOpen || displaySettingsOpen || !!issueSnapshot || issueTrackerOpen;
  const running = !isOnline && !!gs && !gs.paused && !gs.gameOver && !bigOverlayOpen && !(gs.tutorial && tutorialPauses(tutorialStep));
  const speed = gs?.speed ?? 1;
  const advance = (snapshot?: GameState) => {
    let g = gsRef.current;
    if (!g) return;
    if (snapshot && g.tick === snapshot.tick) {
      gsRef.current = snapshot;
      setGs(snapshot);
      return;
    }
    // Snapshot unit positions, run the tick, then turn what changed into
    // animation: moves become glides, fresh attacks (fxT just set to 2)
    // become projectiles / bursts with millisecond lifetimes.
    const before = new Map<string, { r: number; c: number }>();
    // Death watch: who's alive before the tick, so deaths can be
    // announced with a floating badge (both sides' notable events).
    const beforePlants = new Map<string, { side: SideId; species: PlantId; r: number; c: number; mature: boolean }>();
    const beforeAnimals = new Map<string, { id: number; side: SideId; species: AnimalId; r: number; c: number }>();
    for (const sideId of ["P", "E"] as SideId[]) {
      for (const a of g.sides[sideId].animals) {
        before.set("a" + sideId + a.id, { r: a.r, c: a.c });
        beforeAnimals.set(sideId + a.id, { id: a.id, side: sideId, species: a.species, r: a.r, c: a.c });
      }
      for (const f of g.sides[sideId].farmers) before.set("f" + sideId + f.id, { r: f.r, c: f.c });
      for (const k of Object.keys(g.sides[sideId].plants)) {
        const p = g.sides[sideId].plants[k]!;
        beforePlants.set(sideId + k, { side: sideId, species: p.species, r: p.r, c: p.c, mature: stageOf(p) === "mature" });
      }
    }
    if (snapshot) {
      g = snapshot;
      gsRef.current = snapshot;
    } else {
      gameTick(g, notify);
      const nextLesson = tutorialScenarioProgress(g, tutorialStepRef.current);
      if (nextLesson !== null) moveTutorial(nextLesson);
    }
    {
      // Announce deaths: the player's own losses first, then the
      // enemy's. One badge per tick at most (it replaces itself).
      const events: string[] = [];
      const ownEvents: string[] = [];
      for (const [, bp] of beforePlants) {
        if (g.sides[bp.side].plants[key(bp.r, bp.c)]) continue;
        const name = bp.mature ? PLANTS[bp.species].name : "plant";
        const msg = "💀 " + (bp.side === enemySide ? "Enemy " : "") + name + " died on " + coordLabel(bp.r, bp.c);
        (bp.side === ownSide ? ownEvents : events).push(msg);
      }
      for (const ba of beforeAnimals.values()) {
        if (findAnimalById(g, ba.id)) continue;
        const def = ANIMALS[ba.species];
        const msg = def.icon + " " + (ba.side === enemySide ? "Enemy " : "") + def.name + " died on " + coordLabel(ba.r, ba.c);
        (ba.side === ownSide ? ownEvents : events).push(msg);
      }
      const headline = ownEvents[0] ?? events[0];
      if (headline) toastRef.current(headline);
    }
    {
      const anim = animRef.current;
      const now = performance.now();
      const tickMs = TICK_MS / g.speed;
      // Effect positions FAIL CLOSED. Every fx tile key is parsed
      // strictly (parseTileKeyStrict): a malformed key resolves to
      // nothing and the effect is skipped — the lenient parse used to
      // default a bad key to (0,0), the board's top-left corner, and
      // the effect then rendered (or flew in) from the corner.
      const parseKey = parseTileKeyStrict;
      const okTile = (r: number, c: number) =>
        Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < ROWS && c >= 0 && c < COLS;
      // THE ORIGIN RULE: tile (0,0) is a legal tile, so a bounds
      // check alone can't reject an effect that wrongly resolved
      // there. An effect may touch (0,0) only when combat genuinely
      // involves it — a plant growing there or a unit standing there
      // in the post-tick state. Otherwise an origin-resolved position
      // is treated as unresolvable and skipped, whatever produced it.
      const originLive =
        !!g.sides.P.plants["0,0"] ||
        !!g.sides.E.plants["0,0"] ||
        (["P", "E"] as SideId[]).some((sd) => {
          const ss = g.sides[sd];
          return (
            ss.animals.some((u) => u.r === 0 && u.c === 0) ||
            ss.farmers.some((u) => u.r === 0 && u.c === 0)
          );
        });
      const okFx = (r: number, c: number) => okTile(r, c) && ((r !== 0 || c !== 0) || originLive);
      for (const sideId of ["P", "E"] as SideId[]) {
        const s = g.sides[sideId];
        for (const a of s.animals) {
          const prev = before.get("a" + sideId + a.id);
          if (prev && (prev.r !== a.r || prev.c !== a.c)) {
            anim.glides.set("a" + sideId + a.id, { fromR: prev.r, fromC: prev.c, toR: a.r, toC: a.c, t0: now, dur: tickMs * 0.92 });
          }
          if ((a.fxT ?? 0) >= 2) {
            // Melee attack: a burst ON each target tile (the Pig's
            // whole trample area), plus a lunge of the attacker toward
            // the first tile hit. NOTHING travels from the animal to
            // the target — a traveling effect is a projectile, and
            // projectiles belong to Pod Shooter peas only.
            for (const tk of a.fxTiles ?? []) {
              const t = parseKey(tk);
              if (!t || !okFx(t.r, t.c)) continue;
              anim.bursts.push({
                id: anim.nextId++, r: t.r, c: t.c, t0: now,
                dur: tickMs * (a.species === "pig" ? 0.325 : 0.24),
                kind: a.species === "pig" ? "trample" : "bite",
              });
            }
            const firstTile = (a.fxTiles ?? [])[0];
            if (firstTile) {
              const t = parseKey(firstTile);
              if (t && okFx(t.r, t.c)) {
                anim.lunges.set("a" + sideId + a.id, { toR: t.r, toC: t.c, t0: now, dur: tickMs * 0.19 });
              }
            }
          }
          if (a.flash > 0 && okFx(a.r, a.c)) {
            // Hit this tick — by a plant shot or a farmer's pitchfork.
            anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: tickMs * 0.225, kind: "hit" });
          }
          if ((a.thornT ?? 0) >= 2 && okFx(a.r, a.c)) {
            // Bramble thorns bit back: a spiky burst on the animal's
            // own tile — the tile being retaliated against — visually
            // distinct from the red "hit" star of a ranged shot.
            anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: tickMs * 0.24, kind: "thorns" });
          }
        }
        for (const f of s.farmers) {
          const prev = before.get("f" + sideId + f.id);
          if (prev && (prev.r !== f.r || prev.c !== f.c)) {
            anim.glides.set("f" + sideId + f.id, { fromR: prev.r, fromC: prev.c, toR: f.r, toC: f.c, t0: now, dur: tickMs * 0.92 });
          }
          if ((f.fxT ?? 0) >= 2) {
            // Pitchfork hit: same melee treatment as an animal bite —
            // burst on the struck tile, lunge from the farmer.
            for (const tk of f.fxTiles ?? []) {
              const t = parseKey(tk);
              if (!t || !okFx(t.r, t.c)) continue;
              anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: tickMs * 0.24, kind: "bite" });
            }
            const firstTile = (f.fxTiles ?? [])[0];
            if (firstTile) {
              const t = parseKey(firstTile);
              if (t && okFx(t.r, t.c)) {
                anim.lunges.set("f" + sideId + f.id, { toR: t.r, toC: t.c, t0: now, dur: tickMs * 0.19 });
              }
            }
          }
        }
        for (const k of Object.keys(s.plants)) {
          const p = s.plants[k]!;
          if ((p.fxT ?? 0) >= 2) {
            for (const tk of p.fxTiles ?? []) {
              const t = parseKey(tk);
              if (!t || !okFx(t.r, t.c) || !okFx(p.r, p.c)) continue;
              if (p.species === "pod") {
                // Find the animal standing on the hit tile so the pea can
                // track its glide; fall back to the tile itself.
                const victim = g.sides[other(sideId)].animals.find((x) => x.r === t.r && x.c === t.c);
                anim.projectiles.push({
                  id: anim.nextId++, fromR: p.r, fromC: p.c, toR: t.r, toC: t.c,
                  // Land the shot before the target can take its next step.
                  t0: now, dur: tickMs * 0.65,
                  targetKey: victim ? "a" + other(sideId) + victim.id : undefined,
                });
              } else {
                anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: tickMs * 0.24, kind: "bite" });
              }
            }
          }
        }
      }
    }
    const s = selRef.current;
    if (s.type === "plant" && !plantAt(g, s.r, s.c)) setSel({ type: "none" });
    if (s.type === "animal" && !findAnimalById(g, s.id)) setSel({ type: "none" });
    if (g.gameOver) setEndDismissed(false);
    commit(g);
  };
  const advanceRef = useRef(advance);
  advanceRef.current = advance;
  const snapshot = online?.game;
  useEffect(() => {
    if (snapshot && snapshot !== gsRef.current) advanceRef.current(snapshot);
  }, [snapshot]);
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => advanceRef.current(), Math.round(TICK_MS / speed));
    return () => clearInterval(iv);
  }, [running, speed]);

  if (!isOnline && load.isError) {
    return (
      <div className="game">
        <div className="loading">
          <p>🌧️ Couldn't load your saved game.</p>
          <button type="button" className="restartBtn" onClick={() => load.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!gs) {
    return (
      <div className="game">
        <div className="loading">🌱 Loading your garden…</div>
      </div>
    );
  }

  const P = gs.sides[ownSide];
  const E = gs.sides[enemySide];
  const waterPurchaseBlocked = !waterDropFits(P) ? "Tank full"
    : P.coins < WATER_BUY_PRICE ? `Need ${Math.ceil(WATER_BUY_PRICE - P.coins)} more coins` : null;

  /* ---------- player actions ---------- */
  const after = () => {
    const g = gsRef.current;
    if (g) {
      const nextLesson = tutorialScenarioProgress(g, tutorialStepRef.current);
      if (nextLesson !== null) moveTutorial(nextLesson);
      commit(g);
    }
  };
  const doSeed = (species: PlantId) => {
    const s = selRef.current;
    if (s.type !== "tile") return;
    // Mutations ALWAYS go through gsRef.current — the one canonical
    // state object the tick loop runs. The React `gs` is a shallow copy
    // made by commit(); mutating it loses top-level fields (above all
    // the uid counter) when after() commits the ref object instead,
    // which is how duplicate unit ids shipped.
    const g = gsRef.current;
    if (!g) return;
    if (online) {
      setSel({ type: "none" });
      return online.act({ kind: "seed", species, r: s.r, c: s.c });
    }
    // Ordering a seed now goes into the ORDER QUEUE: if it reaches the
    // head and is affordable it executes on the spot (the old instant
    // behavior); otherwise it waits in line, charged only when it runs.
    if (enqueueSeedOrder(g, "P", species, s.r, s.c, notify)) {
      if (g.tutorial) setTutorialSeedOrdered(true);
      setSel({ type: "none" });
      const stillQueued = g.sides.P.orderQueue.some((o) => o.kind === "seed" && o.r === s.r && o.c === s.c);
      toast(
        stillQueued
          ? "📋 Queued — " + PLANTS[species].icon + " " + PLANTS[species].name + " plants when it reaches the front and you can afford it"
          : PLANTS[species].icon + " Seed ordered — a farmer is on it",
      );
    }
    after();
  };
  const doAnimal = (species: AnimalId) => {
    // Picking a species opens route drawing — the animal is bought and
    // launched only when the player taps Launch in the route bar.
    // (The Goat used to detour through a family picker here; that
    // system is scrapped — the Goat is simply the fast animal.)
    setSel({ type: "none" });
    setDraw({ species, path: [] });
  };

  /* ---------- route drawing ----------
     A stroke starts only on the last drawn tile (or a barn-front start
     tile when the route is empty) — that's the grab point. Everywhere
     else the board still scrolls normally, so the player can draw A→B,
     lift, scroll, then grab B and keep drawing. Tapping a valid next
     tile also extends the route (click-by-click works too). */
  const updateDraw = (fn: (d: DrawState) => DrawState) => {
    const d = drawRef.current;
    if (!d) return;
    const next = fn(d);
    drawRef.current = next;
    setDraw(next);
  };
  const appendTile = (r: number, c: number) => {
    updateDraw((d) => {
      // The species' route cap (AnimalDef.pathCap) is a hard stop:
      // the animal can only be GIVEN that many tiles of direction.
      const cap = ANIMALS[d.species].pathCap;
      if (d.path.length >= cap) return d;
      if (canExtendPath(ownSide, d.path, r, c)) return { ...d, path: [...d.path, key(r, c)] };
      // A diagonal landing mid-drag: lay the corner tile first, then
      // this one — two orthogonal legs, if both fit under the cap.
      const mid = bridgeTile(d.path, r, c);
      if (mid && d.path.length + 2 <= cap) {
        const withMid = [...d.path, mid];
        if (canExtendPath(ownSide, withMid, r, c)) return { ...d, path: [...withMid, key(r, c)] };
      }
      return d;
    });
  };
  const tileFromPointer = (clientX: number, clientY: number): { r: number; c: number } | null => {
    const board = boardRef.current;
    if (!board) return null;
    const rect = board.getBoundingClientRect();
    if (rect.width < 10) return null;
    const tile = (rect.width - 2 * (COLS - 1)) / COLS;
    const pitch = tile + 2;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const c = Math.floor(x / pitch);
    const r = Math.floor(y / pitch);
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    if (x - c * pitch > tile + 1 || y - r * pitch > tile + 1) return null; // in the grid gap
    return { r: boardRow(r, ownSide), c };
  };
  const onBoardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drawRef.current;
    if (!d) return;
    const t = tileFromPointer(e.clientX, e.clientY);
    if (!t || isBarnTile(t.r, t.c)) return;
    const k = key(t.r, t.c);
    const last = d.path[d.path.length - 1];
    if (d.path.length === 0 ? canExtendPath(ownSide, d.path, t.r, t.c) : k === last || canExtendPath(ownSide, d.path, t.r, t.c) || bridgeTile(d.path, t.r, t.c) !== null) {
      if (k !== last) appendTile(t.r, t.c);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // capture is a nicety; click-to-extend still works without it
      }
      setStroke(true);
    }
  };
  const onBoardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!stroke) return;
    const d = drawRef.current;
    if (!d) return;
    const t = tileFromPointer(e.clientX, e.clientY);
    if (!t) return;
    const k = key(t.r, t.c);
    // Dragging back onto the previous tile erases the last one.
    if (d.path.length >= 2 && k === d.path[d.path.length - 2]) {
      updateDraw((dd) => ({ ...dd, path: dd.path.slice(0, -1) }));
      return;
    }
    appendTile(t.r, t.c);
  };
  const endStroke = () => setStroke(false);
  const doLaunch = () => {
    const d = drawRef.current;
    if (!d) return;
    const g = gsRef.current;
    if (!g) return;
    if (online) {
      online.act({ kind: "animal", species: d.species, path: d.path });
      setDraw(null);
      return;
    }
    // Launching goes into the ORDER QUEUE with the route exactly as
    // drawn: charged only when the order reaches the head and is
    // affordable — which, with an empty queue and the coins in hand,
    // is right now, exactly as launching always worked.
    const animalsBefore = g.sides.P.animals.length;
    if (
      enqueueAnimalOrder(g, "P", d.species, {
        path: d.path,
      }, notify)
    ) {
      if (g.tutorial) setTutorialLaunched(true);
      toast(
        g.sides.P.animals.length > animalsBefore
          ? ANIMALS[d.species].icon + " Away it goes!"
          : "📋 Queued — " + ANIMALS[d.species].icon + " " + ANIMALS[d.species].name + " launches when it reaches the front and you can afford it",
      );
      setDraw(null);
    }
    after();
  };
  /* ---------- order queue controls ---------- */
  const doQueueMove = (index: number, dir: -1 | 1) => {
    const g = gsRef.current;
    if (!g) return;
    if (online) return online.act({ kind: "move-order", index, dir, order: JSON.stringify(P.orderQueue[index]) });
    moveQueuedOrder(g, "P", index, dir);
    processOrderQueue(g, "P", notify); // a new head may be runnable now
    after();
  };
  const doQueueRemove = (index: number) => {
    const g = gsRef.current;
    if (!g) return;
    if (online) return online.act({ kind: "remove-order", index, order: JSON.stringify(P.orderQueue[index]) });
    removeQueuedOrder(g, "P", index);
    processOrderQueue(g, "P", notify); // removing a blocked head frees the line
    after();
  };
  const doFarmerQueueAction = (action: Extract<MatchAction, { kind: "move-farmer-work" | "cancel-farmer-work" }> | { kind: "clear-queue" }) => {
    if (online) return online.act(action);
    const g = gsRef.current;
    if (!g) return;
    const result = applyMatchAction(g, ownSide, action);
    if (result) toast(result);
    after();
  };
  /** The Strategies view: a panel like the others — opening it closes
   *  the farmer panel, and vice versa. */
  const openStrategies = () => {
    setToolbarInspector(null);
    setSel({ type: "none" });
    setStratOpen(true);
  };
  /** Buy Water: ONE drop per press for 🪙 WATER_BUY_PRICE
   *  (engine-side in buyWaterDrop) — tap repeatedly for as many
   *  drops as wanted. A buffer for a slightly-negative balance,
   *  never a production substitute. */
  const doBuyWater = () => {
    const g = gsRef.current;
    if (!g) return;
    if (online) return online.act({ kind: "water" });
    if (buyWaterDrop(g, ownSide, true, notify)) {
      if (g.tutorialScenario && tutorialStepRef.current === 27) g.tutorialScenario.waterBought = true;
      if (g.tutorialScenario && tutorialStepRef.current === 30) g.tutorialScenario.dropsBought = (g.tutorialScenario.dropsBought ?? 0) + 1;
      toast("💧 +1 drop");
    }
    after();
  };
  const doQueueUpgrade = (id: string) => {
    const g = gsRef.current;
    if (!g) return;
    if (online) return online.act({ kind: "queue-upgrade", id });
    if (enqueueUpgradeOrder(g, ownSide, id, notify)) {
      const def = upgDef(id);
      toast(`📋 ${def.name.replace(/^\+/, "")} upgrade ordered`);
    }
    after();
  };
  /** Run a play from the playbook: its open steps join the order
   *  queue in formation order (runPlay in game.ts does the step
   *  logic — standing steps and gate-held steps are skipped and
   *  counted). The feedback line says exactly what happened. */
  const doRunPlay = (playId: string, playName: string) => {
    const g = gsRef.current;
    if (!g) return;
    if (online) return online.act({ kind: "play", id: playId });
    const res = runPlay(g, "P", playId, notify);
    if (res.queued > 0) {
      toast(
        "📋 " + playName + " — " + res.queued + " seed order" + (res.queued === 1 ? "" : "s") + " queued" +
          (res.gateBlocked > 0 ? " · " + res.gateBlocked + " held by the 🚧 gate" : ""),
      );
    } else if (res.gateBlocked > 0) {
      toast("🚧 The gate holds the play's remaining steps — an animal has to chew through first; re-run it then");
    } else if (res.alreadyStanding > 0) {
      toast("✔ " + playName + " already stands — nothing to queue");
    }
    after();
  };
  const openSetup = () => {
    setToolbarInspector(null);
    setSetupOpen(true);
  };
  const resumeMode = (mode: SoloMode) => {
    const saved = savedModesRef.current[mode];
    if (!saved || saved.gameOver) return;
    gsRef.current = saved;
    setGs({ ...saved });
    animRef.current = freshAnim();
    setSel({ type: "none" }); setDraw(null); setToolbarInspector(null);
    setDictOpen(false); setStratOpen(false); setSetupOpen(false); setEndDismissed(false);
    queueSave(saved);
  };
  const exitTutorial = () => {
    const previous = preTutorialRef.current;
    gsRef.current = previous;
    setGs(previous ?? freshGame());
    animRef.current = freshAnim();
    setSel({ type: "none" }); setDraw(null); setToolbarInspector(null);
    setDictOpen(false); setStratOpen(false); setToolbarMenu(null); setSetupOpen(true);
  };
  const startTutorial = () => {
    if (!gsRef.current?.tutorial) preTutorialRef.current = gsRef.current;
    const practice = freshGame();
    practice.tutorial = true;
    practice.sides.P.coins = 120;
    // Mature, non-attacking targets leave room to learn routes safely.
    for (const [r, c] of [[2, 2], [3, 5], [4, 1]]) {
      practice.sides.E.plants[key(r!, c!)] = {
        side: "E", species: "coin", r: r!, c: c!, hp: 30, maxHp: 30,
        drops: 3, age: 100, drainT: 0, atkCd: 0, kills: 0,
        coinT: 0, healT: 0, coinsGen: 0, lastHit: -99, flash: 0, fxTiles: [], fxT: 0,
      };
    }
    setTutorialStep(0); setTutorialSeedOrdered(false); setTutorialLaunched(false);
    gsRef.current = practice; setGs(practice); animRef.current = freshAnim();
    setSel({ type: "none" }); setDraw(null); setDictOpen(false); setStratOpen(false);
    setToolbarInspector(null); setToolbarMenu(null); setSetupOpen(false); setEndDismissed(false);
  };
  const jumpTutorial = (step: number) => {
    const game = tutorialGameAt(step);
    gsRef.current = game; setGs(game); animRef.current = freshAnim();
    tutorialStepRef.current = step; setTutorialStep(step); setTutorialVisit(visit => visit + 1);
    setTutorialSeedOrdered(step >= 5); setTutorialLaunched(step >= 16);
    setSel(step === 4 ? { type: "tile", r: 6, c: 3 } : step === 14 ? { type: "animals" } : { type: "none" });
    setDraw(step === 15 ? { species: "chicken", path: [] } : null);
    setToolbarInspector(null); setToolbarMenu(null); setDictOpen(false); setStratOpen(false);
    setSetupOpen(false); setEndDismissed(false);
  };
  const newGame = (loadoutId: string, worldId?: string, freePlay?: { terrain: string; headStart: string; barnHealth: number }) => {
    void (async () => {
      const current = gsRef.current;
      if (current && !current.gameOver && !current.tutorial && api === browserStorage) {
        const stopped = soloRun(current, true);
        if (stopped) await storeRun(stopped);
      }
      // The new match claims the next game number (server-side
      // counter — a wiped match's number is never reused). If the
      // claim can't be reached, fall back to the local next number
      // so starting a match is never blocked by the label.
      let n = (gsRef.current?.gameNumber ?? 0) + 1;
      try {
        n = (await api.claimGameNumber({})).n;
      } catch {
        // keep the local next number
      }
      const world = worldId ? WORLDS_BY_ID[worldId] : undefined;
      const g = freshGame(world ? world.oppLoadout : loadoutId, n);
      if (world) applyWorld(g, world.id);
      else if (freePlay) applyFreePlay(g, freePlay.terrain, freePlay.headStart, freePlay.barnHealth);
      beginGameRecording(g);
      gsRef.current = g;
      animRef.current = freshAnim();
      setSel({ type: "none" });
      setDraw(null);
      setDictOpen(false);
      setSetupOpen(false);
      setToolbarInspector(null);
      setEndDismissed(false);
      commit(g);
      const lo = LOADOUTS_BY_ID[g.oppLoadout];
      toast(
        world
          ? "🌍 Game " + n + " — " + world.icon + " " + world.name + " (" + world.difficulty + "): " + (lo ? lo.icon + " " + lo.name : "the Baseline AI") + " defends"
          : "🌱 Game " + n + " — your opponent fields " + (lo ? lo.icon + " " + lo.name : "the Baseline AI"),
      );
    })();
  };

  /* ---------- board derivations ---------- */
  const routeSet = new Set<string>();
  if (sel.type === "animal") {
    const a = findAnimalById(gs, sel.id);
    if (a) for (const k of a.path) routeSet.add(k);
  }
  // Route being drawn: its tiles highlight like a route, the last tile is
  // the grab point, and with an empty route the barn-front start tiles
  // hint where drawing may begin.
  const drawPathSet = new Set<string>(draw ? draw.path : []);
  const drawLast = draw && draw.path.length ? draw.path[draw.path.length - 1]! : null;
  // ROUTE ARROWS: a displayed route — the one being drawn, or a
  // selected animal's remaining route — renders as ARROWS, one per
  // tile, each pointing at the next tile: direction is the whole
  // point of a route. The LAST tile's arrow points in the route's
  // final direction, the direction the animal goes LOOSE in when
  // the drawn tiles run out (a living animal's stored looseDir;
  // while drawing, the final leg's own direction). There is no
  // uncertainty fuzz anymore: routes are deterministic now, so
  // there is nothing uncertain to draw.
  const arrowMap = new Map<string, string>();
  {
    const put = (path: string[], loose?: { dr: number; dc: number }) => {
      for (let i = 0; i < path.length; i++) {
        const cur = parseTileKeyStrict(path[i]!);
        if (!cur) continue;
        let dr = 0;
        let dc = 0;
        const nxt = i + 1 < path.length ? parseTileKeyStrict(path[i + 1]!) : null;
        if (nxt) {
          dr = Math.sign(nxt.r - cur.r);
          dc = Math.sign(nxt.c - cur.c);
          if (dr !== 0) dc = 0; // orthogonalized row-first, as the animal steps
        } else if (loose) {
          dr = loose.dr;
          dc = loose.dc;
        } else if (i > 0) {
          const prv = parseTileKeyStrict(path[i - 1]!);
          if (prv) {
            dr = Math.sign(cur.r - prv.r);
            dc = Math.sign(cur.c - prv.c);
            if (dr !== 0) dc = 0;
          }
        }
        if (dr === 0 && dc === 0) continue;
        if (ownSide === "E") dr = -dr;
        arrowMap.set(path[i]!, dr < 0 ? "▲" : dr > 0 ? "▼" : dc < 0 ? "◀" : "▶");
      }
    };
    if (draw) put(draw.path);
    if (sel.type === "animal") {
      const a = findAnimalById(gs, sel.id);
      // ROUTES ARE HIDDEN INFORMATION: a drawn route is its owner's
      // private plan — the Barn Threat Evaluation prices the AI's
      // defense on ETAs precisely because routes are unknown. So
      // arrows render ONLY for the player's own animals; selecting
      // an enemy animal shows its name and HP (the panel guards its
      // route chips the same way) but never its path, on the board
      // or anywhere else.
      if (a && a.side === ownSide) put(a.path, a.looseDir);
    }
  }
  const drawStartSet = draw && draw.path.length === 0 ? drawStartTiles(ownSide) : new Set<string>();
  const rangeSet = new Set<string>();
  if (sel.type === "plant") {
    const p = plantAt(gs, sel.r, sel.c);
    if (p && (!isOnline || p.side === ownSide || stageOf(p) === "mature")) {
      for (const k of plantRangeTiles(p)) rangeSet.add(k);
    }
  }
  // Attack highlights: tiles hit by an attack in the last tick or two —
  // a single tile for a bite or a shot, the whole trample area for the pig.
  const fxSet = new Set<string>();
  for (const sideId of ["P", "E"] as SideId[]) {
    const s = gs.sides[sideId];
    for (const k of Object.keys(s.plants)) {
      const p = s.plants[k]!;
      if ((p.fxT ?? 0) > 0) for (const t of p.fxTiles ?? []) fxSet.add(t);
    }
    for (const a of s.animals) {
      if ((a.fxT ?? 0) > 0) for (const t of a.fxTiles ?? []) fxSet.add(t);
    }
  }
  // Pending-seed markers — the PLAYER's seeds only. The enemy's
  // queued and carried seeds are hidden information (his report,
  // 2026-12-05): no marker on his target tile, ever — the only
  // tell is his farmer visibly walking out with the seed bag, and
  // the planting itself is the reveal.
  const queuedSeedAt = (r: number, c: number) => {
    const work = farmerWorkEntries(P).find(entry => entry.kind === "seed" && entry.seed.r === r && entry.seed.c === c);
    if (work?.kind === "seed") return { species: work.seed.species, status: work.active ? "Farmer delivering" : "Waiting for farmer", workId: work.id, orderIndex: -1 };
    const orderIndex = P.orderQueue.findIndex(order => order.kind === "seed" && order.r === r && order.c === c);
    const order = P.orderQueue[orderIndex];
    return order?.kind === "seed" ? { species: order.species, status: "Waiting for purchase", workId: null, orderIndex } : null;
  };
  const pending = new Set<string>();
  for (const order of P.orderQueue) if (order.kind === "seed") pending.add(key(order.r, order.c));
  for (const q of P.seedQueue) pending.add(key(q.r, q.c));
  for (const f of P.farmers) if (f.seedJob) pending.add(key(f.seedJob.r, f.seedJob.c));
  // SLAM AUDIT footprint: every tile of the frontal row of any Pig
  // slam still inside its flash window — both sides' Pigs, tiles
  // that took no damage included (the engine records the full row
  // in slamTiles; fxTiles above stays the damage footprint).
  const slamSet = new Set<string>();
  for (const sideId of ["P", "E"] as SideId[]) {
    for (const a of gs.sides[sideId].animals) {
      if ((a.fxT ?? 0) > 0) for (const t of a.slamTiles ?? []) slamSet.add(t);
    }
  }
  const toggleTileContext = (type: "plant" | "tile", r: number, c: number) => {
    setSel((current) => (current.type === "plant" || current.type === "tile") && current.r === r && current.c === c
      ? { type: "none" } : { type, r, c });
  };

  const onTileClick = (r: number, c: number) => {
    // While drawing a route, taps extend it instead of selecting.
    if (drawRef.current) {
      appendTile(r, c);
      return;
    }
    if (queuedSeedAt(r, c) && !plantAt(gs, r, c)) { toggleTileContext("tile", r, c); return; }
    const an = [...P.animals, ...E.animals].find((a) => a.r === r && a.c === c);
    if (an) {
      setSel((current) => current.type === "animal" && current.id === an.id ? { type: "none" } : { type: "animal", id: an.id });
      return;
    }
    const p = plantAt(gs, r, c);
    toggleTileContext(p ? "plant" : "tile", r, c);
  };

  const upgradeBtn = (id: string) => {
    const def = upgDef(id);
    const name = def.name.replace(/^\+/, "");
    const level = P.upg[id as keyof Side["upg"]] ?? 0;
    const atMax = level >= MAX_UPGRADE_LEVEL;
    const unpaid = P.orderQueue.filter((order) => order.kind === "upgrade" && order.upgrade === id).length;
    const paidThrough = plannedUpgradeLevel(P, id);
    const paid = paidThrough - level;
    const plannedLevel = paidThrough + unpaid;
    const cost = upgCost(def, plannedLevel);
    const canBuyNow = P.farmers.length > 0 && P.orderQueue.length === 0 && P.coins >= cost;
    const gain = upgGainText(id);
    const current = upgValueText(P, id);
    const allQueued = plannedLevel >= MAX_UPGRADE_LEVEL;
    const pending = paid + unpaid;
    const purchaseIndex = P.orderQueue.findIndex(order => order.kind === "upgrade" && order.upgrade === id);
    const paidIndex = farmerWork.findIndex(row => workEntries.some(entry => entry.id === row.id && entry.kind === "task" && entry.task.kind === "upgrade" && entry.task.upgrade === id));
    const queuePosition = purchaseIndex >= 0 ? farmerWork.length + purchaseIndex + 1 : paidIndex + 1;
    const label = pending > 0 ? `${name} is queued at position ${queuePosition}` : atMax ? `${name} is at max level` : allQueued ? `${name}: all remaining levels are ordered`
      : `${canBuyNow ? "Buy" : "Queue"} ${name} upgrade to level ${plannedLevel + 2}, ${gain}, ${cost} coins`;
    const details = `${label}. Level ${level + 1}, current ${upgValueAt(id, level)}.` +
      (paid ? ` ${paid} legacy paid levels.` : "") +
      (unpaid ? ` ${unpaid} awaiting purchase.` : "");
    const dropIcon = <span className="upgradeDrop" aria-hidden="true">💧</span>;
    const gainNumber = gain.match(/\+[\d.]+/)?.[0] ?? "+1";
    const compactValue = id === "pump" ? <>{fmtRate(pumpRate(P) * 60)}{dropIcon}</>
      : id === "tank" ? <>{P.tankCap}{dropIcon}</>
      : id === "bucket" ? <>{bucketCap(P)}{dropIcon}</>
      : id === "pitchfork" ? <>⚔️{current.replace(" DMG", "")}</> : <>🐾{current.replace(" tiles/s", "")}</>;
    const compactGain = id === "pump" || id === "tank" || id === "bucket" ? <>+{dropIcon}</>
      : id === "pitchfork" ? gainNumber : `+${parseFloat(gainNumber)}`;
    return (
      <div className="upgradeItem" key={id}>
      <button
        type="button"
        className={"upgradeCard" + (canBuyNow || allQueued ? "" : " waiting")}
        data-upgrade={id}
        disabled={allQueued || pending > 0}
        title={details}
        aria-label={details}
        onClick={() => doQueueUpgrade(id)}
      >
        <span className="upgradeValue">{compactValue}</span>
        <span className="upgradeCenter" aria-hidden="true">
          <span className="upgradeIcon">{def.icon}</span>
        </span>
        <span className="upgradeGain">{compactGain}</span>
        <span className="upgradeLevel" aria-label={`Level ${level + 1}`}><span className="upgradeLevelPrefix" aria-hidden="true">LVL</span> {level + 1}</span>
        <span className="upgradeCost">{pending > 0 ? <span aria-label={`Queue position ${queuePosition}`}>📋{queuePosition}</span> : atMax ? "Max" : <><Coin /> {cost}</>}</span>
      </button>
      <span className="upgradeCaption">{{ pump: "Pump", tank: "Tank", pitchfork: "Pitchfork", speed: "Speed", bucket: "Bucket" }[id] ?? name}</span>
      </div>
    );
  };

  const farmerStatus = (f: Farmer) => {
    const head = f.tasks[0];
    const plant = head?.kind === "plant" ? gs.sides[f.side].plants[head.key] : undefined;
    if (farmerTaskIsActive(f, 0, gs.sides[f.side].seedQueue[0]) && plant && f.bucketDrops > 0 && plant.drops >= 3 && dist(f, plant) <= 1) {
      return "Waiting";
    }
    return {
      idle: "At barn",
      fill: "Filling bucket",
      seed: "Seeding",
      water: "Watering",
      repair: "Repairing",
      "fence-repair": "Fixing fence",
      upgrade: "Upgrading",
      defend: "Defending",
      home: "Returning",
    }[f.state];
  };

  const repairStatus = (f: Farmer) => {
    const head = f.tasks[0];
    const active = f.state === "repair" && head?.kind === "repair";
    const total = f.tasks.filter((task) => task.kind === "repair").length;
    const queued = total - Number(active);
    const started = active && head.started === true;
    const progress = started ? Math.min(f.repairT, REPAIR_TICKS_PER_UNIT) : 0;
    const waitingForCoin = active && !started && P.coins < 1;
    return { active, queued, progress, waitingForCoin };
  };
  const workEntries = farmerWorkEntries(P);
  const farmerWork = (() => {
    type Row = { id: string; icon: string; label: string; status: string; active: boolean; paid?: number };
    const active: Row[] = [];
    const waiting = new Map<string, Row>();
    P.farmers.forEach((farmer) => {
      const head = farmer.tasks[0];
      const plantTarget = head?.kind === "plant" ? P.plants[head.key] : undefined;
      const repair = repairStatus(farmer);
      const activeTask = farmerTaskIsActive(farmer, 0, P.seedQueue[0]);
      if (farmer.seedJob) active.push(seedRow(farmer.seedJob, true));
      if (farmer.state === "water" && !(plantTarget && activeTask)) {
        const target = farmer.route.slice(farmer.routeIdx)
          .map((tile) => P.plants[tile]).find((plant) => plant && plant.drops < 3);
        if (target) {
          active.push({
            id: `route-${farmer.id}`, icon: "💧", label: `Water ${PLANTS[target.species].name} · ${coordLabel(target.r, target.c)}`,
            status: "Watering route", active: true,
          });
        }
      }
      farmer.tasks.forEach((task, index) => {
        const id = farmerTaskId(farmer, task, index);
        const working = index === 0 && activeTask;
        let row: Row;
        if (task.kind === "fence-repair") {
          const tile = parseTileKeyStrict(task.key);
          row = { id, icon: "🔨", label: `Repair fence${tile ? " · " + coordLabel(tile.r, tile.c) : ""}`, active: working,
            status: working ? P.coins < 1 ? "Needs 1 coin" : "Repairing · +10 HP" : "1 coin · +10 HP" };
        } else if (task.kind === "repair") {
          row = {
            id, icon: "🔨", label: "Repair barn", active: working,
            status: working
              ? repair.waitingForCoin ? "Needs 1 coin to start" : "Repairing"
              : "1 coin when work starts",
          };
        } else if (task.kind === "upgrade") {
          const def = upgDef(task.upgrade);
          const { level, cost } = farmerUpgradePayment(P, task);
          row = {
            id, icon: def.icon, label: `Install ${def.name.replace(/^\+/, "")} · Lv ${level + 1}`, active: working, paid: cost,
            status: working ? "Installing" : "Paid",
          };
        } else {
          const target = P.plants[task.key];
          row = {
            id, icon: "💧", label: target ? `Water ${PLANTS[target.species].name} · ${coordLabel(target.r, target.c)}` : "Water plant", active: working,
            status: target ? working ? farmerStatus(farmer) : "Watering requested" : "Target gone",
          };
        }
        if (working) active.push(row);
        else waiting.set(row.id, row);
      });
    });
    function seedRow(seed: SeedJob, active: boolean): Row {
      return {
        id: seedWorkId(seed), icon: PLANTS[seed.species].icon,
        label: `Plant ${PLANTS[seed.species].name} · ${coordLabel(seed.r, seed.c)}`,
        status: active ? "Planting" : "Paid", active,
      };
    }
    for (const seed of P.seedQueue) {
      const row = seedRow(seed, false);
      waiting.set(row.id, row);
    }
    return [...active, ...workEntries.flatMap(({ id }) => {
      const row = waiting.get(id);
      return row ? [row] : [];
    })];
  })();
  const queueCount = P.orderQueue.length + farmerWork.length;

  const repairButton = (f: Farmer) => {
    const { active, queued, progress, waitingForCoin } = repairStatus(f);
    const fullHealth = P.barnHP >= P.barnMax;
    return (
      <button
        type="button"
        className={"repairControl" + (active ? " working" : "")}
        disabled={fullHealth}
        title={fullHealth ? "Barn at full health" : `Queue repair · +${REPAIR_HP_PER_UNIT} HP · ${REPAIR_TICKS_PER_UNIT}s · 1 coin when work starts`}
        aria-label={`Queue repair, +${REPAIR_HP_PER_UNIT} HP in ${REPAIR_TICKS_PER_UNIT} seconds for 1 coin, ${queued} queued${fullHealth ? ", barn at full health" : waitingForCoin ? ", needs 1 coin to start" : active ? `, ${progress} seconds complete` : ""}`}
        onClick={() => {
          const g = gsRef.current;
          if (!g) return;
          if (online) return online.act({ kind: "repair", farmerId: f.id });
          if (queueRepairUnit(g, ownSide, f.id)) {
            if (g.tutorialScenario && tutorialStepRef.current === 24) g.tutorialScenario.repairOrdered = true;
            toast("Repair queued");
          }
          after();
        }}
      >
        {active ? <ProgressRing frac={progress / REPAIR_TICKS_PER_UNIT} tone="repair">🔨</ProgressRing> : <span className="repairIcon" aria-hidden="true">🔨</span>}
        <span className="dockActionCost"><Coin /> 1</span>
        {queued > 0 && <span className="controlBadge" aria-hidden="true">{queued}</span>}
      </button>
    );
  };

  const renderQueueLayout = () => (
    <button type="button" className="queueLayoutButton" aria-label={`Queue layout: ${queueSidebar ? "Sidebar" : "Overlay"}. Switch to ${queueSidebar ? "Overlay" : "Sidebar"}`} aria-pressed={queueSidebar} onClick={() => {
      setQueueSidebar(!queueSidebar); writeQueueSidebar(!queueSidebar); setQueueVisible(true);
      setSel({ type: "queue" });
    }} title={queueSidebar ? "Switch queue to bottom overlay" : "Switch queue to sidebar"}>
      <svg className="queueLayoutIcon" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="15" rx="2" />{queueSidebar ? <path d="M8 3v14" /> : <path d="M3 12h14" />}</svg>
    </button>
  );

  const renderQueueHeader = () => (
    <header className="queueHeader">
      <h2>Queue <small>{queueCount} jobs</small></h2>
      {renderQueueLayout()}
      {queueCount > 0 && <button type="button" className="queueHeaderClear" onClick={() => doFarmerQueueAction({ kind: "clear-queue" })}>Clear queue</button>}
    </header>
  );

  const renderQueue = () => {
      const queuedWork = workEntries.filter(({ active }) => !active);
      const canMove = (index: number, direction: -1 | 1) => canSwapFarmerWork(queuedWork[index], queuedWork[index + direction]);
      return (
        <div className="orderPanel" aria-label="Order queue">
          {renderQueueHeader()}
          <FarmerPriorityNotice change={P.farmers.map(f => f.priorityChange).filter(change => change && gs.tick - change.tick <= 8).sort((a, b) => b!.tick - a!.tick)[0]} />
          <section className="orderGroup" aria-label="Jobs and purchases" tabIndex={queueCount > 0 ? 0 : undefined}>
              {queueCount === 0 && <span className="ctxInfo">Queue empty</span>}
              {farmerWork.map(({ id, icon, label, status, paid }, rowIndex) => {
                const entry = workEntries.find((work) => work.id === id);
                const index = queuedWork.findIndex((work) => work.id === id);
                return (
                <div key={id} className="queueRow">
                  <span className="qNum" aria-hidden="true">{rowIndex + 1}</span>
                  <span className="qJobIcon" aria-hidden="true">{icon}</span>
                  <span className="qDesc" title={label}>
                    {label.replace(/^Plant /, "")} ·
                    <span className="qWait">{paid !== undefined ? "Paid" : status}</span>
                  </span>
                  {entry && <div className="qActions">
                    <button type="button" className="qBtn" disabled={!canMove(index, -1)}
                      aria-label={`Move ${label} up`} onClick={() => doFarmerQueueAction({ kind: "move-farmer-work", id, dir: -1 })}>↑</button>
                    <button type="button" className="qBtn" disabled={!canMove(index, 1)}
                      aria-label={`Move ${label} down`} onClick={() => doFarmerQueueAction({ kind: "move-farmer-work", id, dir: 1 })}>↓</button>
                    <button type="button" className="qBtn"
                      title={paid === undefined ? undefined : "Cancel this and higher queued levels of this upgrade"}
                      aria-label={`Cancel ${label}`} onClick={() => doFarmerQueueAction({ kind: "cancel-farmer-work", id })}>×</button>
                  </div>}
                </div>
                );
              })}
              {P.orderQueue.map((o, i) => {
                const head = i === 0;
                const reason = head ? orderBlockReason(gs, ownSide, o) : null;
                const icon = o.kind === "seed" ? PLANTS[o.species].icon : o.kind === "animal" ? ANIMALS[o.species].icon : upgDef(o.upgrade).icon;
                const label = describeOrder(o, P).replace(icon + " ", "")
                  .replace("Farmer Speed", "Speed").replace("Bucket Size", "Bucket")
                  .replace(" Lv+1 → Lv ", " → Lv ").replace(" seed → ", " · ");
                const cost = orderCost(o, P);
                return (
                  <div key={i} className="queueRow">
                    <span className="qNum">{farmerWork.length + i + 1}</span>
                    <span className="qJobIcon" aria-hidden="true">{icon}</span>
                    <span className="qDesc" title={reason ? `${label} · ${reason}` : label}>
                      {label} ·
                      <span className="qWait">
                        <Coin /> {cost}
                      </span>
                    </span>
                    <div className="qActions">
                      <button type="button" className="qBtn" disabled={head}
                        aria-label={`Move order ${i + 1} (${label}) up`} onClick={() => doQueueMove(i, -1)}>↑</button>
                      <button type="button" className="qBtn" disabled={i === P.orderQueue.length - 1}
                        aria-label={`Move order ${i + 1} (${label}) down`} onClick={() => doQueueMove(i, 1)}>↓</button>
                      <button type="button" className="qBtn"
                        aria-label={`Cancel order ${i + 1} (${label})`} onClick={() => doQueueRemove(i)}>×</button>
                    </div>
                  </div>
                );
              })}
          </section>

        </div>
      );
  };

  /* ---------- context row ---------- */
  const renderContext = () => {
    if (draw) {
      const def = ANIMALS[draw.species];
      const cost = def.cost;
      const canLaunch = P.orderQueue.length === 0 && P.coins >= cost;
      return (
        <div className="routeControls" aria-label="Animal route">
          <span className="routeCount" title={def.name + " route"}><span className="routeAnimal" aria-hidden="true">{def.icon}</span><span>{draw.path.length}/{def.pathCap}</span></span>
          <button type="button" className="toolIcon" title="Undo" aria-label="Undo last route tile" disabled={!draw.path.length}
            onClick={() => updateDraw((d) => ({ ...d, path: d.path.slice(0, -1) }))}>↶</button>
          <button type="button" className="toolIcon" title="Clear" aria-label="Clear the whole route" disabled={!draw.path.length}
            onClick={() => updateDraw((d) => ({ ...d, path: [] }))}>⌫</button>
          <button type="button" className="toolIcon" title="Cancel" aria-label="Cancel route and animal" onClick={() => {
            setDraw(null);
            setSel({ type: "animals" });
          }}>×</button>
          <button type="button" className="routeLaunch" onClick={doLaunch}
            aria-label={`${canLaunch ? "Launch" : "Queue"} ${def.name} for ${cost} coins`}>
            {canLaunch ? "Launch" : "Queue"} <Coin /> {cost}
          </button>
        </div>
      );
    }
    if (sel.type === "none") return null;
    if (sel.type === "animal") {
      const a = findAnimalById(gs, sel.id);
      if (!a) return null;
      const def = ANIMALS[a.species];
      // Compact stat chips only — behavior explanations (retaliation
      // and the rest) live in the Dictionary's Animals tab.
      const chips = [`⚔️ ${def.aoe ? "Slam" : "Attack"} every ${ATTACK_PERIOD}s`];
      if (a.side === ownSide) {
        if (a.path.length > 0) chips.push("🗺️ " + a.path.length + " left");
        if (a.retaliateKey) chips.push("⚔️ retaliating");
      }
      return (
        <>
          <span className="ctxInfo">
            <b>
              {def.icon} {def.name}
            </b>{" "}
            · {a.side === ownSide ? "yours" : "enemy"} · HP {Math.max(0, Math.ceil(a.hp))}/{a.maxHp}
            <br />
            {chips.join(" · ")}
          </span>

        </>
      );
    }
    if (sel.type === "tile" && !plantAt(gs, sel.r, sel.c)) {
      const queuedSeed = queuedSeedAt(sel.r, sel.c);
      if (queuedSeed) {
        const def = PLANTS[queuedSeed.species];
        return <>
          <span className="ctxInfo ctxPlantInfo">
            <span className="ctxPlantLine"><b>{def.icon} {def.name} seed</b><span>{coordLabel(sel.r, sel.c)} · yours</span></span>
            <span className="ctxPlantLine"><Coin />{def.cost}<span>Not planted · {queuedSeed.status}</span></span>
          </span>
          <div className="ctxPlantActions">
            <IconBtn icon="🗑️" title="Cancel seed order" ariaLabel={`Cancel seed at ${coordLabel(sel.r, sel.c)}`} onClick={() => {
              const current = queuedSeedAt(sel.r, sel.c);
              if (!current) return;
              if (current.workId) doFarmerQueueAction({ kind: "cancel-farmer-work", id: current.workId });
              else doQueueRemove(current.orderIndex);
              setSel({ type: "none" });
            }} />
          </div>
        </>;
      }
      if (gateStandingAt(gs, sel.r, sel.c)) {
        // A standing gate section: no seed buttons — the tile is
        // occupied ground until an animal chews through it.
        return (
          <>
            <span className="ctxInfo">
              <b>Gate {coordLabel(sel.r, sel.c)}</b> · {gateHpAt(gs, sel.r, sel.c)}/{gateLayout(gs)?.hp ?? GATE_MAX_HP} HP
            </span>

            <button type="button" className="iconbtn gateRepairBtn" disabled={!P.farmers.length || gateHpAt(gs, sel.r, sel.c) >= (gateLayout(gs)?.hp ?? GATE_MAX_HP)}
              title="Queue fence repair: +10 HP, 1 coin, 1 second. Click again to queue more."
              aria-label={`Repair fence ${coordLabel(sel.r, sel.c)}: +10 HP for 1 coin in 1 second`}
              onClick={() => {
                const g = gsRef.current; const farmer = P.farmers[0];
                if (!g || !farmer) return;
                if (online) return online.act({ kind: "repair-fence", farmerId: farmer.id, r: sel.r, c: sel.c });
                if (queueFenceRepair(g, ownSide, farmer.id, sel.r, sel.c)) toast("Fence repair queued · +10 HP · 1 coin");
                after();
              }}><span aria-hidden="true">🔨</span><span className="gateRepairCost"><Coin />1</span></button>
          </>
        );
      }
      return null;
    }
    if (sel.type === "plant" || sel.type === "tile") {
      const p = plantAt(gs, sel.r, sel.c);
      if (!p) return null;
      const def = PLANTS[p.species];
      const st = stageOf(p);
      let shownName: string;
      if (p.side === ownSide) {
        shownName = def.icon + " " + def.name + (st === "mature" ? "" : " (" + st + ")");
      } else if (st !== "mature") {
        // An enemy plant leaks NOTHING while it grows — no species, no
        // family, at any growing stage. Stage word only.
        shownName = "Mystery " + st;
      } else {
        shownName = def.icon + " " + def.name;
      }
      const showPayout = p.species === "coin" && st === "mature";
      const payoutElapsed = Math.max(0, Math.min(COIN_TICKS, p.coinT || 0));
      const pTerr = terrainAt(gs, p.r, p.c);
      const soilMultiplier = pTerr;
      const payoutSeconds = Math.max(1, Math.ceil((1 - payoutElapsed / COIN_TICKS) * plantCoinInterval(p, soilMultiplier) - 1e-9));
      const payoutLabel = `Next 1-coin payout in ${payoutSeconds} game ${payoutSeconds === 1 ? "second" : "seconds"} at current water and soil`;
      const tile = key(p.r, p.c);
      const farmer = P.farmers[0];
      const waterQueued = P.farmers.some((candidate) => candidate.tasks.some((task) => task.kind === "plant" && task.key === tile));
      const waterBlocked = p.wateringOff ? "Watering is turned off" : p.drops >= 3 ? "Plant already has 3 drops"
        : waterQueued ? "Watering already queued" : !farmer ? "No farmer available" : null;
      return (
        <>
          <span className="ctxInfo ctxPlantInfo">
            <span className="ctxPlantLine">
              <b>{shownName}</b><span>{coordLabel(p.r, p.c)} · {p.side === ownSide ? "yours" : "enemy"}</span>
              <span title={TERRAIN_NAME[pTerr]}>{pTerr === "fertile" ? `🌱≈${fmtRate(soilPowerApprox(pTerr))}×` : pTerr === "arid" ? `🏜️≈${fmtRate(soilPowerApprox(pTerr))}×` : "🌿"}</span>
            </span>
            <span className="ctxPlantLine">
              <DropPips n={p.drops} wateringOff={p.wateringOff} /><span>HP {Math.max(0, Math.ceil(p.hp))}/{p.maxHp}</span>
              {p.kills > 0 && <span title="Kills">☠️{p.kills}</span>}
              {st !== "mature" && <span>~{Math.max(0, Math.ceil((MATURE_AGE - p.age) / terrainGrowthAt(gs, p.r, p.c)))}s</span>}
              {p.hp < p.maxHp && p.drops >= 3 && <span title="Healing">💚</span>}
              {showPayout && <span className="plantPayout" role="img" aria-label={payoutLabel} title={payoutLabel}>
                <ProgressRing frac={payoutElapsed / COIN_TICKS} tone="coin"><Coin /></ProgressRing>{payoutSeconds}s
              </span>}
              {st === "mature" && def.thorns > 0 && <span title="Thorns retaliate for each Bramble bitten">🌵 Thorns</span>}
              {st === "mature" && def.dmg > 0 && <span title={`Damage per hit · attacks every ${ATTACK_PERIOD}s`}>⚔️{plantAttackDamage(p, soilMultiplier)}/{ATTACK_PERIOD}s</span>}
            </span>
          </span>
          <div className="ctxPlantActions">
            {p.side === ownSide && (
              <button type="button" className="iconbtn ctxWater" disabled={waterBlocked !== null}
                title={waterBlocked ?? "Queue watering"}
                aria-label={`Water ${coordLabel(p.r, p.c)}${waterBlocked ? " · " + waterBlocked : ""}`}
                onClick={() => {
                  const g = gsRef.current;
                  if (!g || !farmer) return;
                  const current = g.sides[ownSide].plants[tile];
                  if (!current || current.drops >= 3) return;
                  if (online) return online.act({ kind: "water-plant", farmerId: farmer.id, r: p.r, c: p.c });
                  if (injectPlantTask(g, ownSide, farmer.id, p.r, p.c)) toast("Watering queued for " + coordLabel(p.r, p.c));
                  after();
                }}>
                <span aria-hidden="true">💧</span>
              </button>
            )}
            {p.side === ownSide && <button type="button" className="iconbtn" aria-pressed={!!p.wateringOff}
              title={p.wateringOff ? "Resume watering" : "Stop watering and let this plant die"}
              aria-label={p.wateringOff ? `Resume watering ${coordLabel(p.r, p.c)}` : `Stop watering ${coordLabel(p.r, p.c)}`}
              onClick={() => {
                const action: MatchAction = { kind: "set-plant-watering", r: p.r, c: p.c, enabled: !!p.wateringOff };
                if (online) return online.act(action);
                const g = gsRef.current; if (!g) return;
                toast(applyMatchAction(g, ownSide, action)); after();
              }}>☠️</button>}
          </div>
        </>
      );
    }
    if (sel.type === "upgrades") {
      return (
        <div className="dockUpgradeList" role="group" aria-label="Upgrades">
          {["pump", "tank", "pitchfork", "speed", "bucket"].map(upgradeBtn)}
        </div>
      );
    }
    if (sel.type === "queue") return renderQueue();

    return null;
  };

  /* ---------- board ---------- */
  const barnBlock = (sideId: SideId) => {
    const s = gs.sides[sideId];
    const health = Math.max(0, Math.ceil(s.barnHP));
    const ownBarn = sideId === ownSide;
    const Surface = ownBarn ? "button" : "div";
    return (
      <Surface
        id={ownBarn ? toolbarId + "-own-barn" : undefined}
        type={ownBarn ? "button" : undefined}
        className={
          "barnBlock " + (sideId === enemySide ? "enemy" : "player") +
          (ownBarn && sel.type === "animals" ? " animalPickerOpen" : "")
        }
        style={{
          gridRow: sideId === enemySide ? "1 / span 2" : ROWS - 1 + " / span 2",
          gridColumn: "4 / span 2",
        }}
        role={ownBarn ? undefined : "img"}
        aria-label={`${ownBarn ? "Your barn, send animals" : "Enemy barn"}, ${health} of ${s.barnMax} HP`}
        aria-expanded={ownBarn ? sel.type === "animals" : undefined}
        aria-controls={ownBarn ? toolbarId + "-animals" : undefined}
        disabled={ownBarn ? !!draw || gs.gameOver : undefined}
        onClick={ownBarn ? () => setSel(sel.type === "animals" ? { type: "none" } : { type: "animals" }) : undefined}
      >
        <BarnArt health={s.barnHP} max={s.barnMax} />
        {ownBarn && <span className="barnAnimalCue" aria-hidden="true">🐾</span>}
        <span className="barnBoardHealth" aria-hidden="true">{health}/{s.barnMax} HP</span>
        <HealthBar health={s.barnHP} max={s.barnMax} />
      </Surface>
    );
  };

  // DEATH SCARS, made visible: a tile is SCARRED when its living
  // soil differs from the ground the match STARTED on (an animal
  // died there and the ground dropped a tier). The scar is
  // derived, not stored — the terrain string against the match's
  // own baseTerrain (the canonical bands for a standard match; a
  // Challenge Hub world deals its own starting ground) — and it
  // gets its own scorch mark on the board, because the bare shade
  // change was too quiet to see in play (the player's report:
  // animals died, the land never visibly changed — the engine and
  // his match log both had the scars; the board just whispered
  // them).
  const canonTerrainStr = gs.baseTerrain || canonicalTerrain();
  const gateMaxHp = gateLayout(gs)?.hp ?? GATE_MAX_HP;
  const tiles: ReactNode[] = [];
  for (let row = 0; row < ROWS; row++) {
    const r = boardRow(row, ownSide);
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      const k = key(r, c);
      const terr = terrainAt(gs, r, c);
      const canonCh = canonTerrainStr[r * COLS + c];
      const scarred = terr !== (canonCh === "f" ? "fertile" : canonCh === "a" ? "arid" : "normal");
      const gHp = gateHpAt(gs, r, c);
      const gated = gHp > 0;
      const gateConnected = gated && gateHpAt(gs, r, c + 1) > 0;
      const gateFrac = gated ? gHp / gateMaxHp : 1;
      const gateDmgCls = gateFrac > 2 / 3 ? "" : gateFrac > 1 / 3 ? " dmg1" : " dmg2";
      const p = plantAt(gs, r, c);
      const isSel = (sel.type === "tile" || sel.type === "plant") && sel.r === r && sel.c === c;
      // Snapper lunge: a melee plant that just bit nudges toward the
      // tile it bit — the CSS vars carry the direction and the keyframe
      // plays once when the class lands, while the bite burst plays on
      // the target tile. Pod Shooters never lunge; they're ranged and
      // their peas do the traveling.
      let snapLunge: CSSProperties | null = null;
      if (p && p.species === "snapper" && (p.fxT ?? 0) > 0 && (p.fxTiles ?? []).length) {
        const t = parseTileKeyStrict(p.fxTiles[0]!);
        const dr = t ? t.r - p.r : 0;
        const dc = t ? t.c - p.c : 0;
        const m = Math.max(Math.abs(dr), Math.abs(dc));
        if (t && m > 0) {
          snapLunge = {
            "--lx": Math.round((dc / m) * 10) + "px",
            "--ly": Math.round((dr / m) * (ownSide === "E" ? -10 : 10)) + "px",
          } as CSSProperties;
        }
      }
      // While drawing: route tiles highlight, the last tile is outlined as
      // the grab point, and grab/start tiles opt out of touch scrolling so
      // a stroke can start on them (everywhere else still scrolls).
      const isDrawLast = drawLast === k;
      const noScroll = !!draw && (isDrawLast || drawStartSet.has(k));
      const arrow = arrowMap.get(k);
      const tileStyle: CSSProperties | undefined = noScroll ? { touchAction: "none" } : undefined;
      tiles.push(
        <div
          key={k}
          id={"tile-" + r + "-" + c}
          className={
            "tile " + ((r + c) % 2 ? "a" : "b") +
            (terr === "fertile" ? " fertile" : terr === "arid" ? " arid" : "") +
            (scarred ? " scarred" : "") +
            (gated ? " gated" : "") +
            (isSel || isDrawLast ? " sel" : "") +
            (routeSet.has(k) || drawPathSet.has(k) ? " route" : "") +
            (rangeSet.has(k) ? " range" : "") +
            (drawStartSet.has(k) ? " routeStart" : "") +
            (fxSet.has(k) ? " fxhit" : "") +
            (slamSet.has(k) ? " slamflash" : "")
          }
          style={tileStyle}
          role="button"
          tabIndex={0}
          aria-label={
            "Tile " + coordLabel(r, c) +
            (terr === "normal" ? "" : " — " + TERRAIN_NAME[terr].toLowerCase()) +
            (scarred ? " — scarred by an animal's death" : "") +
            (gated ? " — white picket gate standing, " + gHp + " HP" : "")
            + (p?.side === enemySide ? " — enemy plant" : "")
          }
          onClick={() => onTileClick(r, c)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              onTileClick(r, c);
            }
          }}
        >
          <span className="coord">{coordLabel(r, c)}</span>
          {arrow ? <span className="routeArrow">{arrow}</span> : null}
          {gated ? (
            <>
              <span className={"gateFence" + gateDmgCls + (gateConnected ? " connected" : "")} aria-hidden="true">
                <span className="gatePickets"><i /><i /><i /></span>
              </span>
              <HealthBar health={gHp} max={gateMaxHp} />
            </>
          ) : p ? (
            <>
              <span
                className={"plant " + (p.side === enemySide ? "enemy " : "") + (p.drops >= 3 ? "shine" : p.drops === 1 ? "wilt" : "") + (p.flash ? " hitflash" : "") + (snapLunge ? " lunge" : "")}
                style={snapLunge ?? undefined}
                onClick={(event) => {
                  if (drawRef.current || p.side !== ownSide) return;
                  event.stopPropagation();
                  toggleTileContext("plant", r, c);
                }}
              >
                {plantEmoji(p)}
              </span>
              <span className="drops" role="img" aria-label={`${p.drops} of 3 water drops${p.wateringOff ? ", watering disabled" : ""}`}>
                {"💧".repeat(p.drops)}{p.wateringOff ? "☠️".repeat(Math.max(0, 3 - p.drops)) : ""}
              </span>
              <HealthBar health={p.hp} max={p.maxHp} />
            </>
          ) : pending.has(k) ? (
            <span className="pending">🫘</span>
          ) : null}
        </div>,
      );
    }
  }

  const dockFarmer = P.farmers[0];
  const showFarmerDock = !setupOpen && !gs.gameOver;
  const showQueueSidebar = queueSidebarActive && queueVisible && !setupOpen && !gs.gameOver;
  const dockPanelOpen = (sel.type === "queue" && !showQueueSidebar) || (sel.type === "upgrades" && !wideLayout);
  const seedPickerOpen = sel.type === "tile" && !gateStandingAt(gs, sel.r, sel.c) && !queuedSeedAt(sel.r, sel.c) && !plantAt(gs, sel.r, sel.c);
  const selectionPanelOpen = !!draw || (!dockPanelOpen && !seedPickerOpen && sel.type !== "none" && sel.type !== "animals" && sel.type !== "queue" && sel.type !== "upgrades");
  const selectedAnimal = sel.type === "animal" ? findAnimalById(gs, sel.id) : null;
  const selectionAnchor = sel.type === "tile" || sel.type === "plant" ? sel : selectedAnimal;
  const seedPickerBusy = sel.type === "tile" && (pending.has(key(sel.r, sel.c)) || P.orderQueue.some(order => order.kind === "seed" && order.r === sel.r && order.c === sel.c));
  const ownPlantSelected = (sel.type === "plant" || sel.type === "tile") && P.plants[key(sel.r, sel.c)];

  const waterOverview = waterSummary(P);
  const consumption = waterOverview.demand;
  const waterHistory = P.waterStats;
  const waterSeconds = waterHistory?.waterTicks.reduce((sum, seconds) => sum + seconds, 0) ?? 0;
  const prodPer60 = pumpRate(P) * 60;
  const seedDemand = toolbarInspector === "water" ? queuedSeedWaterDemand(P) : null;
  const projectedFlow = prodPer60 - consumption - (seedDemand?.perMinute ?? 0);
  const coinflowers = Object.values(P.plants).filter((plant) => plant.species === "coin" && stageOf(plant) === "mature");
  const flowerIncome = 60 * coinflowers.reduce((rate, plant) =>
    rate + 1 / plantCoinInterval(plant, terrainAt(gs, plant.r, plant.c)), 0);
  const barnIncome = BARN_COINS_PER_TICK * 60;
  const totalIncome = barnIncome + flowerIncome;
  const flowerHistory = P.coinflowerStats;
  const flowerSeconds = flowerHistory?.waterTicks.reduce((sum, seconds) => sum + seconds, 0) ?? 0;
  const historyElapsed = gs.tick - (flowerHistory?.since ?? gs.tick);
  const flowerAverage = historyElapsed > 0 ? (flowerHistory?.earned ?? 0) * 60 / historyElapsed : 0;
  const spending = P.coinSpending;
  const spendingRows = [
    ["Seeds", spending?.seeds ?? 0],
    ["Animals", spending?.animals ?? 0],
    ["Upgrades", spending?.upgrades ?? 0],
    ["Water", spending?.water ?? 0],
    ["Repairs", spending?.repairs ?? 0],
  ] as const;
  const spent = spendingRows.reduce((sum, [, amount]) => sum + amount, 0);
  const refunds = spending?.refunds ?? 0;

  const localPlayer = online?.players[ownSide];
  const remotePlayer = online?.players[enemySide];
  const onlinePaused = online?.game.paused ?? false;
  const waitingForConnection = online && (!localPlayer?.connected || !remotePlayer?.connected);
  const matchNotice = onlinePaused && online && localPlayer && remotePlayer && <p className="matchNotice" role="status">
    {online.reconnecting ? "Connection lost. Rejoining your match…"
      : waitingForConnection ? `Paused · Waiting for ${remotePlayer.name} to reconnect`
      : localPlayer.wantsPlay ? `Paused · Waiting for ${remotePlayer.name} to press Play`
      : "Paused · Both players must press Play"}
  </p>;
  const inspectorId = toolbarId + "-inspector";

  const openIssueReport = () => {
    setIssueSnapshot({ gameState: JSON.parse(serializeGame(gs)),
      context: { mode: online ? "multiplayer" : gs.tutorial ? "tutorial" : soloMode(gs), ownSide, selection: sel, drawing: draw, tutorialStep, speed: gs.speed, paused: gs.paused },
      diagnostics: captureIssueDiagnostics() });
    setToolbarMenu(null);
  };
  const FarmerStatusTag = wideLayout ? "div" : "button";
  const settingsContent = (
        <>
          <ProfileSettings />
          <fieldset className="enemyColorSettings displayFrameSettings">
            <legend>Display</legend>
            <div className="panelPlacementSettings">
              <label>Summon pickers<select aria-label="Summon picker placement" value={summonPlacement} onChange={event => { const value = event.target.value as PanelPlacement; setSummonPlacement(value); writePanelPlacement("summon", value); }}><option value="near">Near selected tile</option><option value="bottom">Bottom of screen</option></select></label>
              <label>Object details<select aria-label="Object detail placement" value={detailsPlacement} onChange={event => { const value = event.target.value as PanelPlacement; setDetailsPlacement(value); writePanelPlacement("details", value); }}><option value="near">Near selected tile</option><option value="bottom">Bottom of screen</option></select></label>
              <label>Queue layout<select aria-label="Queue layout" value={queueSidebar ? "sidebar" : "overlay"} onChange={event => { const sidebar = event.target.value === "sidebar"; setQueueSidebar(sidebar); writeQueueSidebar(sidebar); }}><option value="sidebar">Sidebar</option><option value="overlay">Bottom overlay</option></select></label>
            </div>
            <p className="fieldHint">Choose where the queue opens. Sidebar makes room by shrinking the board; Sidebar also works on narrow screens. The bottom-left Queue button opens or closes either layout.</p>
          </fieldset>
          <fieldset className="enemyColorSettings">
            <legend>Enemy color</legend>
            {enemyColors.map(({ id, label }) => (
              <label key={id} className="enemyColorOption" data-enemy-color={id}>
                <input type="radio" name={toolbarId + "-enemy-color"} checked={enemyColor === id} autoFocus={enemyColor === id} onChange={() => {
                  setEnemyColor(id);
                  writeEnemyColor(id);
                }} />
                <span>{label}</span>
                <span className="enemyColorPreview" aria-hidden="true">
                  <span>
                    {PLANT_IDS.map((plant) => (
                      <span key={plant} title={PLANTS[plant].name}>{PLANTS[plant].icon}</span>
                    ))}
                  </span>
                  <span>
                    {ANIMAL_IDS.map((animal) => (
                      <span key={animal} title={ANIMALS[animal].name}>{ANIMALS[animal].icon}</span>
                    ))}
                    <span title="Farmer">🧑‍🌾</span>
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </>
  );

  return (
    <div className={"game gameBoard" + (toolbarInspector ? " inspecting" : "") + (showFarmerDock ? " withFarmerDock" : "")}
      data-tutorial={gs.tutorial && !setupOpen ? tutorialStep : undefined}
      data-enemy-color={enemyColor}
      data-own-side={ownSide}
      data-display-frame="fill"
      data-in-game={!setupOpen || undefined}
      data-wide-layout={wideLayout || undefined}
      data-queue-sidebar={showQueueSidebar || undefined}
      onClickCapture={(event) => {
        if (setupOpen || !(event.target instanceof Element)) return;
        const target = event.target;
        // Keep interactions inside the current panel, including repeated repair clicks.
        if (target.closest(".boardPopover, .seedChoices, .animalChoices, .farmerDockPanel, .dockMenuBtn, .farmerDockStatus, .inlineUpgrades, .queueSidebar, .toolbarPlayback")) return;
        // Board targets replace/toggle selection themselves; route drawing also uses its gaps.
        if (drawRef.current && target.closest("#boardWrap")) return;
        if (!drawRef.current && target.closest(".tile, button.barnBlock")) return;
        if (selRef.current.type !== "none") setSel({ type: "none" });
        if (drawRef.current) setDraw(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || toolbarMenu || (gs.gameOver && !endDismissed)) return;
        if (issueTrackerOpen) { event.preventDefault(); setIssueTrackerOpen(false); return; }
        if (issueSnapshot) {
          event.preventDefault();
          setIssueSnapshot(null);
          return;
        }
        if (displaySettingsOpen) {
          event.preventDefault();
          setDisplaySettingsOpen(false);
          document.getElementById(toolbarId + "-menu-trigger")?.focus();
          return;
        }
        if (sel.type === "animals" && !draw && !toolbarInspector) {
          event.preventDefault();
          setSel({ type: "none" });
          document.getElementById(toolbarId + "-own-barn")?.focus();
          return;
        }
        if (dockPanelOpen && showFarmerDock && !draw) {
          event.preventDefault();
          const buttonId = toolbarId + "-dock-" + sel.type;
          setSel({ type: "none" });
          document.getElementById(buttonId)?.focus();
          return;
        }
        if (!toolbarInspector) return;
        event.preventDefault();
        closeToolbarInspector();
      }}>
      {!setupOpen && (
        <>
          <header id="topbar">
            <div className="gameTools" role="group" aria-label="Game controls and status">
              <div className="compactGameMenu" ref={toolbarMenu === "game" ? toolbarMenuRef : undefined} onBlur={closeToolbarOnBlur}>
                <button type="button" className="toolIcon" title="Game menu" aria-label="Game menu" id={toolbarId + "-menu-trigger"}
                  aria-controls={toolbarId + "-game"} aria-expanded={toolbarMenu === "game"}
                  onClick={() => setToolbarMenu((current) => current === "game" ? null : "game")}>
                  <span aria-hidden="true">☰</span>
                </button>
                <div id={toolbarId + "-game"} className="toolPanel gameMenu" role="group" aria-label="Game menu" hidden={toolbarMenu !== "game"}>
                  <button type="button" onClick={() => { setToolbarMenu(null); online ? online.returnToLobby() : openSetup(); }}><span className="menuIcon" aria-hidden="true">🎮</span>{online ? "Lobby" : "Main menu"}</button>
                  <button type="button" onClick={() => { setToolbarMenu(null); setToolbarInspector(null); setDictOpen(true); }}><span className="menuIcon" aria-hidden="true">📖</span>Game Guide</button>
                  <button type="button" onClick={() => { setToolbarMenu(null); openStrategies(); }}><span className="menuIcon" aria-hidden="true">🗺️</span>Strategy library</button>
                  <hr className="gameMenuDivider" />
                  <button type="button" className="menuSettings" onClick={() => { setToolbarMenu(null); setToolbarInspector(null); setDisplaySettingsOpen(true); }}><span className="menuIcon" aria-hidden="true">⚙</span>Settings</button>
                  {online && <button type="button" onClick={() => { setToolbarMenu(null); setToolbarInspector(null); setSettingsOpen(true); }}><span className="menuIcon" aria-hidden="true">⚔️</span>Match settings</button>}
                  <button type="button" onClick={openIssueReport}><span className="menuIcon" aria-hidden="true">💬</span>Send feedback</button>
                </div>
              </div>

              <div className="headerStats" role="group" aria-label="Resources and elapsed time">
                  <button type="button" className="stat coinStat" title="Coin breakdown" aria-label={`Coins, ${Math.floor(P.coins)}. Estimated income ${fmtRate(totalIncome)} per 60 game seconds. Open coin breakdown`}
                    aria-haspopup="dialog" aria-expanded={toolbarInspector === "coins"} aria-controls={inspectorId}
                    onClick={(event) => toggleToolbarInspector("coins", event.currentTarget)}>
                    <ProgressRing frac={P.coinFrac} tone="coin"><Coin /></ProgressRing> {Math.floor(P.coins)}
                    <small className="coinIncome" aria-hidden="true">+{fmtRate(totalIncome)}<Coin /></small>
                  </button>
                  <button type="button" className="stat waterStat" title="Water tank" aria-label={`Water tank ${Math.floor(P.water)} of ${P.tankCap}. Estimated net flow ${fmtRate(waterOverview.net)} drops per 60 game seconds`}
                    aria-haspopup="dialog" aria-expanded={toolbarInspector === "water"} aria-controls={inspectorId}
                    onClick={(event) => toggleToolbarInspector("water", event.currentTarget)}>
                    <ProgressRing frac={P.water >= P.tankCap ? 1 : P.water - Math.floor(P.water)} tone="water">💧</ProgressRing>
                    {Math.floor(P.water)}/{P.tankCap}
                    <small className="waterNet" data-negative={waterOverview.net < 0 || undefined} aria-hidden="true">{waterOverview.net >= 0 ? "+" : ""}{fmtRate(waterOverview.net)}💧</small>
                  </button>
                  <button type="button" className="stat" title="Elapsed game time · Match log" aria-haspopup="dialog"
                    aria-label={`Open Match Log · Elapsed time ${gameClock(gs.tick)}`}
                    aria-expanded={matchLogOpen} aria-controls={inspectorId}
                    onClick={(event) => toggleToolbarInspector("log", event.currentTarget)}>⏱ {gameClock(gs.tick)}</button>
              </div>
              <div className="toolbarRight">
              {online && localPlayer && remotePlayer ? (
                <div className="toolbarPlayback">
                  {!gs.gameOver && (
                    <button type="button" className="toolIcon"
                      title={onlinePaused ? (localPlayer.wantsPlay ? "Ready to play" : "Play") : "Pause"}
                      aria-label={onlinePaused ? (localPlayer.wantsPlay ? "Ready to play" : "Play") : "Pause"}
                      disabled={onlinePaused ? waitingForConnection || localPlayer.wantsPlay : false}
                      onClick={() => online.control(onlinePaused ? "play" : "pause")}
                    >
                      <span aria-hidden="true">{onlinePaused ? "▶" : "⏸"}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="toolbarPlayback">
                  <div ref={toolbarMenu === "speed" ? toolbarMenuRef : undefined} onBlur={closeToolbarOnBlur}>
                    <button type="button" className="toolIcon speedTool" title="Game speed" aria-label={`Game speed, ${gs.speed}×`}
                      aria-controls={toolbarId + "-speed"} aria-expanded={toolbarMenu === "speed"}
                      onClick={() => setToolbarMenu((current) => current === "speed" ? null : "speed")}>
                      {gs.speed}× <span aria-hidden="true">▾</span>
                    </button>
                    <div id={toolbarId + "-speed"} className="toolPanel speedOptions" role="group" aria-label="Game speed" hidden={toolbarMenu !== "speed"}>
                      {SOLO_SPEEDS.map((rate) => (
                        <button key={rate} type="button" aria-pressed={gs.speed === rate} onClick={() => {
                          const g = gsRef.current;
                          if (!g) return;
                          g.speed = rate;
                          after();
                          toolbarMenuRef.current?.querySelector("button")?.focus();
                          setToolbarMenu(null);
                        }}>{rate}×</button>
                      ))}
                    </div>
                  </div>
                  <button type="button" className="toolIcon" title={gs.paused ? "Resume" : "Pause"}
                    aria-label={gs.paused ? "Resume game" : "Pause game"} onClick={() => {
                      const g = gsRef.current;
                      if (!g) return;
                      g.paused = !g.paused;
                      after();
                    }}>{gs.paused || bigOverlayOpen ? "▶" : "⏸"}</button>
                </div>
              )}
                <button type="button" className="toolIcon headerSettings" id={toolbarId + "-settings-trigger"} title="Settings" aria-label="Settings"
                  onClick={() => { setToolbarMenu(null); setToolbarInspector(null); setDisplaySettingsOpen(true); }}>⚙</button>
              </div>
            </div>
            {!toolbarInspector && matchNotice}
          </header>

          <div id="boardWrap" onPointerDown={event => {
            if (!drawRef.current && (event.target === event.currentTarget || event.target === boardRef.current)) setSel({ type: "none" });
          }}>
            {showQueueSidebar && <aside className="queueSidebar" id={toolbarId + "-queue-sidebar"} aria-label="Queue sidebar">
              {renderQueue()}
              <div className="queueResizeHandle" role="separator" aria-label="Queue sidebar width" aria-orientation="vertical" aria-valuemin={106} aria-valuemax={queueMaxWidth} aria-valuenow={Math.round(queueWidth)} tabIndex={0}
                title="Drag to resize queue. Double-click to reset. Arrow keys adjust width."
                onPointerDown={event => {
                  event.preventDefault();
                  queueDrag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: queueWidth, width: queueWidth };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={event => {
                  const drag = queueDrag.current; if (!drag || drag.pointerId !== event.pointerId) return;
                  const width = Math.max(106, Math.min(queueMaxWidth, drag.startWidth + event.clientX - drag.startX));
                  drag.width = width; setPreferredQueueWidth(width);
                }}
                onPointerUp={event => {
                  const drag = queueDrag.current; if (!drag || drag.pointerId !== event.pointerId) return;
                  writeQueueSidebarWidth(drag.width); queueDrag.current = null;
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={() => { if (queueDrag.current) writeQueueSidebarWidth(queueDrag.current.width); queueDrag.current = null; }}
                onDoubleClick={() => { setPreferredQueueWidth(null); writeQueueSidebarWidth(null); }}
                onKeyDown={event => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault(); event.stopPropagation();
                  const width = event.key === "Home" ? 106 : event.key === "End" ? queueMaxWidth : Math.max(106, Math.min(queueMaxWidth, queueWidth + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 25 : 10)));
                  setPreferredQueueWidth(width); writeQueueSidebarWidth(width);
                }} />
            </aside>}
            {toastMsg && <div id="toast" role="status">{toastMsg}</div>}
            <div
              id="board"
              ref={boardRef}
              style={stroke ? { touchAction: "none" } : undefined}
              onPointerDown={onBoardPointerDown}
              onPointerMove={onBoardPointerMove}
              onPointerUp={endStroke}
              onPointerCancel={endStroke}
            >
              {barnBlock(enemySide)}
              {tiles}
              {barnBlock(ownSide)}
              {sel.type === "animals" && !draw && !toolbarInspector && !gs.gameOver && (
                <BoardPopover placement={summonPlacement} board={boardRef.current} r={ownSide === "P" ? ROWS - 2 : 1} c={3.5} className="animalChoices" label="Animal choices" id={toolbarId + "-animals"}>
                  {ANIMAL_IDS.map((species) => {
                    const animal = ANIMALS[species];
                    const description = `${animal.name} · ${animal.cost} coins · ${animal.hp} HP · ${animal.plantDmg} damage per hit · ${animal.moveEvery} seconds per tile. ${animal.desc}`;
                    return <IconBtn key={species} icon={animal.icon} price={animal.cost} className="entityChoice animalChoice"
                      stats={{ hp: animal.hp, effect: `⚔️${animal.plantDmg}`, timing: `🐾${animal.moveEvery}s` }}
                      title={description} ariaLabel={`Send ${description}`} onClick={() => doAnimal(species)} />;
                  })}
                </BoardPopover>
              )}
              {seedPickerOpen && sel.type === "tile" && !draw && !toolbarInspector && !gs.gameOver && (
                <BoardPopover placement={summonPlacement} board={boardRef.current} r={sel.r} c={sel.c} className="seedChoices" label={`Seed choices for ${coordLabel(sel.r, sel.c)}`}>
                  {PLANT_IDS.map(species => {
                    const plant = PLANTS[species];
                    const soil = terrainAt(gs, sel.r, sel.c);
                    const hp = plantMatureHp(species, soil);
                    const output = species === "coin" ? plantCoinInterval({ drops: 3 }, soil)
                      : species === "bramble" ? plantThornDamage({ drops: 3 }) : plantAttackDamage({ species, drops: 3 }, soil);
                    const metric = species === "coin" ? `${fmtRate(output)} seconds per coin`
                      : species === "bramble" ? `${output} thorn damage per bite` : `${output} damage per hit`;
                    const description = `${plant.name} seed, ${plant.cost} coins · ${TERRAIN_NAME[soil]} · mature with 3 drops: ${hp} HP, ${metric}; uses 1 drop every ${plant.drain} seconds when mature`;
                    return <IconBtn key={species} icon={plant.icon} price={plant.cost} className="entityChoice seedChoice"
                      stats={{ hp, timing: `💧${plant.drain}s`, effect: species === "coin" ? <><Coin />{fmtRate(output)}s</> : `⚔️${output}` }}
                      disabled={seedPickerBusy} title={description} ariaLabel={`Order ${description}`}
                      onClick={() => doSeed(species)} />;
                  })}
                </BoardPopover>
              )}
              {selectionPanelOpen && !draw && selectionAnchor && !toolbarInspector && <BoardPopover placement={detailsPlacement} board={boardRef.current} r={selectionAnchor.r} c={selectionAnchor.c} className="selectionPopover" label="Selection details">
                <div id="context" className={ownPlantSelected ? "hasPlantActions" : sel.type === "tile" && queuedSeedAt(sel.r, sel.c) ? "hasSeedActions" : undefined}>{renderContext()}</div>
              </BoardPopover>}
              <FxLayer gsRef={gsRef} animRef={animRef} ownSide={ownSide} />
            </div>
          </div>
          {showFarmerDock && (dockPanelOpen || !!draw) && (
            <section id={toolbarId + "-dock-panel"} className={"farmerDockPanel" + ((dockPanelOpen || !!draw) ? " dockFloating" : "") + (sel.type === "queue" ? " queueOverlay" : "")}
              aria-label={draw ? "Animal route panel" : sel.type === "queue" ? "Queue panel" : sel.type === "upgrades" ? "Upgrades panel" : "Selection details"}>
              {selectionPanelOpen ? (
                <div id="context" className={!draw && (sel.type === "animal" || sel.type === "tile" || sel.type === "plant")
                  ? ownPlantSelected ? "hasPlantActions" : sel.type === "tile" && queuedSeedAt(sel.r, sel.c) ? "hasSeedActions" : undefined : undefined}>
                  {renderContext()}
                </div>
              ) : renderContext()}
            </section>
          )}
          {showFarmerDock && (
            <div className="farmerDock" role="group" aria-label="Farmer controls">
              <div className="farmerDockLeft" role="group" aria-label="Queue">
                <button type="button" className="dockMenuBtn" id={toolbarId + "-dock-queue"}
                  aria-label={`Queue, ${queueCount} items`} aria-expanded={(showQueueSidebar || sel.type === "queue") && !draw}
                  aria-controls={toolbarId + (showQueueSidebar ? "-queue-sidebar" : "-dock-panel")} disabled={!!draw}
                  onClick={() => {
                    const open = showQueueSidebar || sel.type === "queue";
                    setQueueVisible(!open);
                    setSel(open ? { type: "none" } : { type: "queue" });
                  }}>
                  <span aria-hidden="true">📋</span>
                  {queueCount > 0 && <span className="controlBadge" aria-hidden="true">{queueCount}</span>}
                </button>
                <span className="footerCaption" aria-hidden="true">Queue</span>
              </div>
              <span className="farmerDockGap" aria-hidden="true" />
              <div className="footerControl farmerStatusControl">
                <FarmerStatusTag className="farmerDockStatus" id={toolbarId + "-dock-upgrades"}
                  title={wideLayout ? "Farmer status" : "Barn and Farmer upgrades"}
                  aria-label={dockFarmer ? `${wideLayout ? "Farmer status" : "Barn and Farmer upgrades"} · ${farmerStatus(dockFarmer)} · ${dockFarmer.bucketDrops} of ${bucketCap(P)} drops` : "No farmer"}
                  aria-expanded={wideLayout ? undefined : sel.type === "upgrades" && !draw} aria-controls={wideLayout ? undefined : toolbarId + "-dock-panel"}
                  onClick={wideLayout || draw ? undefined : () => setSel(sel.type === "upgrades" ? { type: "none" } : { type: "upgrades" })}>
                  {dockFarmer ? (
                    <>
                      <span className="farmerDockIcon" aria-hidden="true">🧑‍🌾</span>
                      <span className="farmerDockDetails">
                        <b aria-hidden="true">💧{dockFarmer.bucketDrops}/{bucketCap(P)}</b>
                        <small>{farmerStatus(dockFarmer)}</small>
                      </span>
                    </>
                  ) : <small>No farmer</small>}
                </FarmerStatusTag>
                <span className="footerCaption" aria-hidden="true" />
              </div>
              {wideLayout && <div className="inlineUpgrades dockUpgradeList" role="group" aria-label="Upgrades">
                {["pump", "tank", "pitchfork", "speed", "bucket"].map(upgradeBtn)}
              </div>}
              <span className="farmerDockGap" aria-hidden="true" />
              <div className="farmerDockRight">
                <div className="farmerDockActions" role="group" aria-label="Farmer actions">
                  <div className="footerControl">
                  <IconBtn className="bellControl" icon={dockFarmer?.bellGuardUntil !== undefined && gs.tick < dockFarmer.bellGuardUntil ? <ProgressRing frac={1 - (dockFarmer.bellGuardUntil - gs.tick) / BELL_GUARD_SECONDS} tone="repair">🔔</ProgressRing> : "🔔"} title="Return to barn and guard for 3 seconds" ariaLabel="Call this farmer back to the barn"
                    disabled={!dockFarmer || dockFarmer.state === "defend"} onClick={() => {
                      const g = gsRef.current;
                      if (!g || !dockFarmer) return;
                      if (online) return online.act({ kind: "call-home", farmerId: dockFarmer.id });
                      if (callFarmerHome(g, ownSide, dockFarmer.id)) toast("Farmer called home");
                      after();
                    }} />
                    <span className="footerCaption" aria-hidden="true">Bell</span>
                  </div>
                  {dockFarmer && <div className="footerControl">{repairButton(dockFarmer)}<span className="footerCaption" aria-hidden="true">Repair</span></div>}
                  <div className="footerControl">
                  <button type="button" className="buyWaterBtn" disabled={waterPurchaseBlocked !== null}
                    title={waterPurchaseBlocked ?? `Buy 1 drop for ${WATER_BUY_PRICE} coins`}
                    aria-label={`Buy 1 drop of water for ${WATER_BUY_PRICE} coins${waterPurchaseBlocked ? ". " + waterPurchaseBlocked : ""}`}
                    onClick={doBuyWater}>
                    <span className="buyWaterIcon" aria-hidden="true">💧</span>
                    <span className="dockActionCost"><Coin /> {WATER_BUY_PRICE}</span>
                  </button>
                    <span className="footerCaption" aria-hidden="true">Water</span>
                  </div>
                </div>

              </div>
            </div>
          )}
        </>
      )}

      {gs.tutorial && !setupOpen && !dictOpen && !stratOpen && !displaySettingsOpen && (
        <Tutorial key={tutorialVisit} onJump={jumpTutorial} game={gs} step={tutorialStep} setStep={moveTutorial}
          selection={sel.type} drawing={!!draw} seedOrdered={tutorialSeedOrdered}
          launched={tutorialLaunched} onExit={exitTutorial} />
      )}
      {issueTrackerOpen && <IssueTracker initialFilter={issueTrackerFilter} onClose={() => setIssueTrackerOpen(false)} />}
      {issueSnapshot && <div hidden={issueTrackerOpen}><IssueReport snapshot={issueSnapshot} onClose={() => setIssueSnapshot(null)} onViewFeedback={openOnly => { setIssueTrackerFilter(openOnly ? "open" : "all"); setIssueTrackerOpen(true); }} /></div>}
      {displaySettingsOpen && !issueSnapshot && !issueTrackerOpen && (
        <OverlaySheet compact title="Settings" onClose={() => {
          setDisplaySettingsOpen(false);
          const settingsTrigger = document.getElementById(toolbarId + "-settings-trigger");
          const trigger = settingsTrigger && getComputedStyle(settingsTrigger).display !== "none"
            ? settingsTrigger : document.getElementById(toolbarId + "-menu-trigger");
          trigger?.focus();
        }}>
          {settingsContent}
        </OverlaySheet>
      )}
      {dictOpen && (
        <FieldDictionary side={P} onClose={() => setDictOpen(false)}
          ruleRequests={!isOnline && api !== browserStorage ? rulesQuery.data?.requests ?? [] : undefined} />
      )}

      {matchLogOpen && (
        <OverlaySheet docked id={inspectorId} title="Match log" onClose={closeToolbarInspector}>
          {matchNotice}
          {gs.log.length === 0 && <p>No match events yet.</p>}
          {gs.log.slice().reverse().map((entry, index) => (
            <div key={index} className="logRow">
              <time className="logTime" dateTime={`PT${entry.tick}S`}>{gameClock(entry.tick)}</time>
              <span className={"logSide " + (entry.side === ownSide ? "you" : "foe")}>
                {entry.side === ownSide ? "You" : "Enemy"}
              </span>
              <span className="logText">{entry.text.replace(/\bticks\b/g, "seconds").replaceAll("🐔", "🐓")}</span>
            </div>
          ))}
        </OverlaySheet>
      )}

      {stratOpen && (
        <StrategyLibrary gs={gs} ownSide={ownSide} onClose={() => setStratOpen(false)} doRunPlay={doRunPlay} />
      )}

      {toolbarInspector === "coins" && (
        <OverlaySheet docked id={inspectorId} title="Coins" onClose={closeToolbarInspector}>
          {matchNotice}
          <div className="economyBalance"><Coin /> {Math.floor(P.coins)} available</div>
          <h3>Income per 60 game seconds</h3>
          <dl className="economyRows">
            <dt>Barn</dt><dd>{barnIncome.toFixed(1)}</dd>
            <dt>Coinflowers ({coinflowers.length} mature)</dt><dd>{flowerIncome.toFixed(1)}</dd>
            <dt>Estimated total</dt><dd>{totalIncome.toFixed(1)}</dd>
          </dl>
          <h3>{flowerHistory?.since ? `Coinflower performance since ${gameClock(flowerHistory.since)}` : "Coinflower performance"}</h3>
          <dl className="economyRows">
            <dt>Coins earned</dt><dd>{flowerHistory?.earned ?? 0}</dd>
            <dt>Average per 60s</dt><dd>{flowerAverage.toFixed(1)}</dd>
          </dl>
          <div className="flowerWaterHistory" aria-label="Coinflower time at each water level">
            {[3, 2, 1].map(drops => <span key={drops}>{drops}💧 <b>{flowerSeconds > 0 ? `${Math.round((flowerHistory?.waterTicks[drops - 1] ?? 0) / flowerSeconds * 100)}%` : "—"}</b></span>)}
          </div>
          <p className="waterHint">Water levels are shares of mature Coinflower time, across all plants, including ones lost. Average income covers elapsed game time{flowerHistory?.since ? ` since ${gameClock(flowerHistory.since)}` : ""}.</p>
          <h3>{spending?.since ? `Spending recorded since ${gameClock(spending.since)}` : "Spending this match"}</h3>
          <dl className="economyRows">
            {spendingRows.map(([label, amount]) => (
              <div key={label}>
                <dt>{label}</dt><dd>{amount}</dd>
              </div>
            ))}
            {refunds > 0 && <><dt>Refunds</dt><dd>−{refunds}</dd></>}
            <dt>Net spent</dt><dd>{spent - refunds}</dd>
          </dl>
        </OverlaySheet>
      )}

      {toolbarInspector === "water" && (
        <OverlaySheet docked id={inspectorId} title="Water" onClose={closeToolbarInspector}>
          {matchNotice}
          <div className="statRows">
            <span className="k">Tank</span>
            <span className="v">
              {Math.floor(P.water)} / {P.tankCap} drops{" "}
              <span className="tankbar"><i style={{ width: Math.min(100, (P.water / P.tankCap) * 100) + "%" }} /></span>
            </span>
          </div>
          <div className="waterPressure" role="status">
            <strong>{waterOverview.label}</strong><p>{waterOverview.detail}</p>
          </div>
          <h3>Drops per 60 game seconds</h3>
          <dl className="economyRows">
            <dt>Barn produces</dt><dd>{prodPer60.toFixed(1)}</dd>
            <dt>Plants consume ({waterOverview.plants})</dt><dd>{consumption.toFixed(1)}</dd>
            <dt>Net flow</dt><dd>{prodPer60 - consumption >= 0 ? "+" : ""}{(prodPer60 - consumption).toFixed(1)}</dd>
            {seedDemand && <>
              <dt>Queued seeds add ({seedDemand.count})</dt><dd>{seedDemand.perMinute.toFixed(1)}</dd>
              <dt>Net after planting</dt><dd>{projectedFlow >= 0 ? "+" : ""}{projectedFlow.toFixed(1)}</dd>
            </>}
          </dl>
          <p className="waterHint">Buy individual drops in the bottom toolbar. The pump refills the tank for free; loading a bucket takes 1 second per drop.</p>
          <h3>{waterHistory?.since ? `Water history since ${gameClock(waterHistory.since)}` : "Water history"}</h3>
          <dl className="economyRows">
            <dt>Drops bought</dt><dd>{waterHistory?.bought ?? 0}</dd>
            <dt>Pump overflow (drops)</dt><dd>{(waterHistory?.wasted ?? 0).toFixed(1)}</dd>
            <dt>Drops delivered</dt><dd>{waterHistory?.delivered ?? 0}</dd>
            <dt>Plants lost to thirst</dt><dd>{waterHistory?.thirstDeaths ?? 0}</dd>
            <dt>Farmer waiting for tank</dt><dd>{gameClock(waterHistory?.waitingTicks ?? 0)}</dd>
          </dl>
          <div className="flowerWaterHistory" aria-label="Plant time at each water level">
            {[3, 2, 1].map(drops => <span key={drops}>{drops}💧 <b>{waterSeconds > 0 ? `${Math.round((waterHistory?.waterTicks[drops - 1] ?? 0) / waterSeconds * 100)}%` : "—"}</b></span>)}
          </div>
          <p className="waterHint">Water-level shares combine all plant time. Plants with watering disabled are excluded from demand, shares, and thirst losses. Pump overflow is free water lost while the tank has no room.</p>
          <h3>Farmer &amp; bucket</h3>
          <div className="statRows">
            {P.farmers.map((f) => (
              <div key={f.id} style={{ display: "contents" }}>
                <span className="k">🧑‍🌾 Farmer</span>
                <span className="v">
                  {f.state === "idle"
                    ? "at the barn"
                    : f.state === "seed"
                      ? "carrying a seed"
                      : f.state === "water"
                        ? "out watering"
                        : f.state === "fence-repair"
                          ? "repairing the fence"
                        : f.state === "repair"
                          ? "repairing the barn"
                          : f.state === "fill"
                            ? "filling the bucket (1s per drop)"
                            : f.state === "defend"
                              ? "defending the barn"
                              : "heading home"}{" "}
                  · 🪣 <DropPips n={f.bucketDrops} total={bucketCap(P)} />
                </span>
              </div>
            ))}
          </div>
        </OverlaySheet>
      )}

      {/* ---------- game over ---------- */}
      <div className={"overlay" + (gs.gameOver && !endDismissed && !setupOpen ? " open" : "")} role="dialog" aria-label="Game over">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close" onClick={() => setEndDismissed(true)}>✕</button>
          <h2 style={{ textAlign: "center", paddingLeft: 46 }}>
            {gs.endResult === "draw" ? "🤝 Dead heat" : gs.endResult === "win" ? "🏆 Your barn stands!" : "💥 Your barn fell"}
          </h2>
          <div className="bigScore">🛖 {Math.max(0, P.barnHP)} — {Math.max(0, E.barnHP)} 🛖</div>
          <p style={{ textAlign: "center", fontSize: "15px", lineHeight: 1.5 }}>
            {gs.endResult === "draw"
              ? "Both barns fell together. The gardens call it a draw."
              : gs.endResult === "win"
                ? "The enemy barn is chewed to splinters. Your farmer gets the evening off."
                : "Your barn is gone. The sprouts will tell stories of this day."}
          </p>
          <button type="button" className="restartBtn" onClick={online?.returnToLobby ?? openSetup}>
            {isOnline ? "Back to lobby" : "🌱 Play again — Main menu"}
          </button>
        </div>
      </div>

      {setupOpen && (
        <div hidden={dictOpen || displaySettingsOpen}>
          <ChallengeHub
            game={gs}
            results={worldResults.data?.results}
            archive={hasArchive ? archive.data ?? [] : undefined}
            landing={landing}
            saves={savedModesRef.current}
            onResume={resumeMode}
            onDismiss={() => setSetupOpen(false)}
            onStart={newGame}
            onTutorial={startTutorial}
            onFeedback={openIssueReport}
            openLobby={openLobby}
            settingsContent={settingsContent}
            multiplayerContent={multiplayerContent}
            multiplayerStatus={multiplayerStatus}
            initialMultiplayer={initialMultiplayer}
          />
        </div>
      )}

      {online && settingsOpen && (
        <OverlaySheet title="Match settings" onClose={() => setSettingsOpen(false)}>
            <p>Map {MATCH_MAPS_BY_ID[online.settings.mapId]?.name ?? "Crossroads"} · Speed {online.settings.speed}× · Barns {online.settings.barnHealth} HP</p>
            {online.host
              ? <ScreenshotPreview screenshot={online.screenshot} />
              : <ScreenshotShare send={online.sendScreenshot} />}
            {[ownSide, enemySide].map((side) => {
              const { name, device, connected } = online.players[side];
              return (
                <section key={side} className="match-device-stats">
                  <h3>{name}{side === ownSide ? " (you)" : ""}</h3>
                  <p>{connected ? "Connected" : "Disconnected"}</p>
                  <p>Viewport {device.width} × {device.height} CSS px</p>
                  <p>Screen {device.screenWidth} × {device.screenHeight} CSS px · {device.pixelRatio.toFixed(2)}× pixel ratio</p>
                  <p>{device.touch ? "Touch input" : "No touch input"}</p>
                </section>
              );
            })}
        </OverlaySheet>
      )}

    </div>
  );
}
