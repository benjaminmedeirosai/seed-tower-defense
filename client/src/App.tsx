import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import {
ANIMALS, ANIMAL_IDS, ATTACK_PERIOD, COIN_TICKS, COLS, FAMILY_ICON,
PLANTS, PLANT_IDS, POLICIES, REPAIR_HP_PER_UNIT, REPAIR_TICKS_PER_UNIT, ROWS, TICK_MS, UPGRADES, WATER_UPGRADE_IDS,
barnFrontTiles, barnSideAt, bucketCap, buyUpgrade, buyWaterDrop, callFarmerHome, clearOrderQueue,
consumptionPer60Ticks, coordLabel, defenseRingTiles, describeOrder, dist, effOf, enqueueAnimalOrder, enqueueSeedOrder, enqueueUpgradeOrder, farmerDefenseDmg, farmerETA, farmerRouteTiles, findFarmer, fmtRate,
freshGame, gameTick, gateHpAt, GATE_MAX_HP, gateLayout, gateStandingAt, injectPlantTask, isBarnTile, key, logEvent, moveQueuedOrder, orderBlockReason, orderCost, other, parseGame, parseTileKeyStrict, plantAt, plantEmoji, queueRepairUnit,
plantRangeText, plantRangeTiles, policyDef, processOrderQueue, pumpRate, queuedUpgradeTarget, removeQueuedOrder, rulesSummary, runPlay, sanitizeRules, seedAttackProgress, currentIntent, serializeGame, sortedPlantsForPolicy,
canonicalTerrain, playStepStatus, setAutoBuyWater, stageOf, terrainAt, terrainGrowthAt, TERRAIN_MULT, TERRAIN_NAME, upgCost, upgDef, upgGainText, upgValueAt, upgValueText, WATER_BUY_PRICE, waterDropFits,
applyWorld, WORLDS, WORLDS_BY_ID,
type Animal, type AnimalId, type Farmer, type GameState, type Plant, type PlantId,
type Side, type SideId, type WorldDef,
} from "./game";
import { ASPECTS, ASPECTS_BY_ID, DOCTRINE, DOCTRINE_BY_ID, LAB_REPORT, LOADOUTS, LOADOUTS_BY_ID, LOADOUT_ASPECTS, OPPONENT_LOADOUT_ID, PLAYS, TACTICS, TACTICS_BY_ID, type TacticDef } from "./library";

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

function FxLayer({ gsRef, animRef }: { gsRef: { current: GameState | null }; animRef: { current: AnimState } }) {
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
      el.style.transform = "translate(" + (x - size / 2) + "px," + (y - size / 2) + "px)";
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
      const cy = (r: number) => r * pitch + tile / 2;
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
        if (f.state === "repair") return "🔨";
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
      // resolve every unit's base (gliding) position and whether it's
      // ENGAGED on its tile — an animal that just attacked or is standing
      // on the plant it's eating, a farmer working a plant's tile or
      // repairing the barn.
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
            k, cls: "fxUnit " + (sideId === "P" ? "mine" : "theirs"), text: ANIMALS[a.species].icon,
            r: pos.r, c: pos.c,
            engaged: (a.fxT ?? 0) > 0 || !!plantAt(g, a.r, a.c),
            hpFrac: a.maxHp > 0 ? a.hp / a.maxHp : 0,
          });
        }
        for (const f of s.farmers) {
          const k = "f" + sideId + f.id;
          const pos = basePos(k, f.r, f.c);
          if (!Number.isFinite(pos.r) || !Number.isFinite(pos.c)) continue;
          draws.push({
            k, cls: "fxUnit farmer " + (sideId === "P" ? "mine" : "theirs"),
            text: "🧑‍🌾",
            r: pos.r, c: pos.c,
            engaged: f.state === "repair" || !!plantAt(g, f.r, f.c),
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
          const fr = d.r + orr;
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
            place(bel, cx(lc), cy(lr + 0.37), tile * 0.46, false);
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
            bar.style.transform = "translate(" + (cx(lc) - bw / 2) + "px," + (cy(lr + 0.42) - 1.5) + "px)";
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

type Sel =
  | { type: "none" }
  | { type: "tile"; r: number; c: number }
  | { type: "plant"; r: number; c: number }
  | { type: "barn"; side: SideId }
  | { type: "farmer"; id: number }
  | { type: "animal"; id: number };

/** Upgrades grouped by owner: the farmer's are bought in his panel, the
 *  barn's in the barn panel's Upgrades tab. */
const FARMER_UPGRADE_IDS = ["pitchfork", "speed", "bucket"];
const BARN_UPGRADE_IDS = ["pump", "tank", "barnhealth"];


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
function drawStartTiles(): Set<string> {
  return new Set(barnFrontTiles("P").map((t) => key(t.r, t.c)));
}

/** Can tile (r,c) extend this route? Start tiles only for the first tile;
 *  after that, each tile must be ORTHOGONALLY adjacent to the last drawn
 *  tile — movement is Manhattan, so a diagonal leg would promise a step
 *  the animal can never take — and no tile repeats. Drawing always
 *  continues from the last point. */
function canExtendPath(path: string[], r: number, c: number): boolean {
  if (isBarnTile(r, c)) return false;
  const k = key(r, c);
  if (path.includes(k)) return false;
  if (!path.length) return drawStartTiles().has(k);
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

type DictTab = "plants" | "animals" | "policies" | "upgrades" | "farmers" | "log";

/** Radial progress ring around a resource icon: fills clockwise like a
 *  clock showing progress toward the NEXT unit (next coin / next drop).
 *  The number beside the icon stays the amount; the ring is the timing. */
function ProgressRing({ frac, tone, children }: { frac: number; tone: "coin" | "water"; children: ReactNode }) {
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

/** Filled/empty drop pips: `n` filled of `total`. Plants use it for
 *  their 3-drop reservoir; farmers use it for bucket loads (capacity
 *  varies), so the count reads at a glance — no "x/y" text. */
function DropPips({ n, total = 3 }: { n: number; total?: number }) {
  return (
    <span className="pips" aria-label={n + " of " + total + " water drops"}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < n ? "on" : "off"}>💧</span>
      ))}
    </span>
  );
}

interface IconBtnProps {
  icon: string;
  badge?: string;
  price?: number;
  value?: string;
  value2?: string;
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
    (props.value !== undefined ? " valued" : "") +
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
      {props.icon}
      {props.value !== undefined && <span className="valueTag">{props.value}</span>}
      {props.value2 !== undefined && <span className="valueTag valueTag2">{props.value2}</span>}
      {props.price !== undefined && <span className="priceTag">🪙 {props.price}</span>}
      {props.badge && <small>{props.badge}</small>}
    </button>
  );
}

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

export function App() {
  const load = useQuery({ queryKey: ["saved-game"], queryFn: () => api.loadGame({}) });
  const [gs, setGs] = useState<GameState | null>(null);
  const gsRef = useRef<GameState | null>(null);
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
  const [dictTab, setDictTab] = useState<DictTab>("plants");
  const [barnTab, setBarnTab] = useState<"animals" | "upgrades" | "farmer" | "queue">("animals");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [stratOpen, setStratOpen] = useState(false);
  /** Strategy library reading state: which aspect groups are collapsed,
   *  and which tactic's detail (dials / reserve / progress) is open. */
  const [collapsedAspects, setCollapsedAspects] = useState<ReadonlySet<string>>(new Set());
  const [openTacticId, setOpenTacticId] = useState<string | null>(null);
  const [waterOpen, setWaterOpen] = useState(false);
  const [plistFarmerId, setPlistFarmerId] = useState<number | null>(null);
  const [endDismissed, setEndDismissed] = useState(false);
  /** The Challenge Hub — the game's front door, and a MAP PICKER
   *  (the player's redesign, 2026-12-05): it pops up when the game
   *  opens (over the restored match) and whenever a new match is
   *  wanted, and shows a winding world map — Resume, the six
   *  challenge worlds easy→hard, and Free Play as nodes on a
   *  path, icon + name + difficulty pips only. NO text blocks on
   *  the map itself: tapping a node selects it (`hubSel`) and the
   *  detail panel under the map shows that node's information
   *  (permutation chips, defending AI, his record, the field
   *  deficit) with its Start button — detail on demand. The hub
   *  overlay IS the wipe confirmation: the detail says starting
   *  replaces the current match, and nothing is wiped until a
   *  Start button or a loadout is tapped. The hub completion
   *  record lives server-side (getWorldResults) so it survives
   *  match wipes. */
  const [setupOpen, setSetupOpen] = useState(false);
  const [hubSel, setHubSel] = useState<string>("resume");
  const worldResults = useQuery({ queryKey: ["world-results"], queryFn: () => api.getWorldResults({}) });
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
    if (!overWorldId || !WORLDS_BY_ID[overWorldId] || (overResult !== "win" && overResult !== "lose")) return;
    if (recordedGameRef.current === overNumber && overNumber > 0) return;
    recordedGameRef.current = overNumber;
    // The action's worldId is the hub's id enum; overWorldId was
    // just validated against WORLDS_BY_ID above.
    type WorldIdArg = Parameters<typeof api.recordWorldResult>[0]["worldId"];
    void api
      .recordWorldResult({ worldId: overWorldId as WorldIdArg, result: overResult, gameNumber: overNumber })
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
  const pendingSaveRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const queueSave = (g: GameState) => {
    pendingSaveRef.current = serializeGame(g);
    if (savingRef.current) return;
    savingRef.current = true;
    void (async () => {
      let failures = 0;
      while (pendingSaveRef.current) {
        const s = pendingSaveRef.current;
        pendingSaveRef.current = null;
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
          if (!pendingSaveRef.current) pendingSaveRef.current = s;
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

  /* ---------- restore the saved match (or start + save a fresh one) ---------- */
  useEffect(() => {
    if (initRef.current || !load.data) return;
    initRef.current = true;
    const parsed = load.data.state ? parseGame(load.data.state) : null;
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
        gsRef.current = parsed;
        setGs(parsed);
        // The Challenge Hub is the front door: it pops up over the
        // restored match, and its Resume option drops back into
        // the match untouched (the hub pauses the sim while open).
        // A FINISHED match restores to its end screen instead —
        // whose Play again opens the hub.
        if (!parsed.gameOver) setSetupOpen(true);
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
  }, [load.data]);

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
  });
  const serverRulesRef = useRef<string | null>(null);
  const localRulesChangeAt = useRef(0);
  const reqStatusRef = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    const data = rulesQuery.data;
    if (!data) return;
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
          g.sides.P.rules = incoming;
          logEvent(g, "P", "rules", "📜 Barn Rules updated by the barn manager");
          commit(g);
          toastRef.current("📜 Barn rules updated");
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulesQuery.data]);

  /* ---------- tick loop (big overlays = auto-pause) ----------
     Any large overlay that takes over the screen — the dictionary,
     the Barn Rules board, the Strategies view — pauses the match
     while it's open. gs.paused is never touched, so closing the
     overlay restores exactly the play/pause state the player had
     before opening it. */
  const bigOverlayOpen = dictOpen || rulesOpen || stratOpen || setupOpen;
  const running = !!gs && !gs.paused && !gs.gameOver && !bigOverlayOpen;
  const speed = gs?.speed ?? 1;
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => {
      const g = gsRef.current;
      if (!g) return;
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
      gameTick(g, notify);
      {
        // Announce deaths: the player's own losses first, then the
        // enemy's. One badge per tick at most (it replaces itself).
        const events: string[] = [];
        const ownEvents: string[] = [];
        for (const [, bp] of beforePlants) {
          if (g.sides[bp.side].plants[key(bp.r, bp.c)]) continue;
          const name = bp.mature ? PLANTS[bp.species].name : "plant";
          const msg = "💀 " + (bp.side === "E" ? "Enemy " : "") + name + " died on " + coordLabel(bp.r, bp.c);
          (bp.side === "P" ? ownEvents : events).push(msg);
        }
        for (const ba of beforeAnimals.values()) {
          if (findAnimalById(g, ba.id)) continue;
          const def = ANIMALS[ba.species];
          const msg = def.icon + " " + (ba.side === "E" ? "Enemy " : "") + def.name + " died on " + coordLabel(ba.r, ba.c);
          (ba.side === "P" ? ownEvents : events).push(msg);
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
                  dur: a.species === "pig" ? 650 : 480,
                  kind: a.species === "pig" ? "trample" : "bite",
                });
              }
              const firstTile = (a.fxTiles ?? [])[0];
              if (firstTile) {
                const t = parseKey(firstTile);
                if (t && okFx(t.r, t.c)) {
                  anim.lunges.set("a" + sideId + a.id, { toR: t.r, toC: t.c, t0: now, dur: 380 });
                }
              }
            }
            if (a.flash > 0 && okFx(a.r, a.c)) {
              // Hit this tick — by a plant shot or a farmer's pitchfork.
              anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: 450, kind: "hit" });
            }
            if ((a.thornT ?? 0) >= 2 && okFx(a.r, a.c)) {
              // Bramble thorns bit back: a spiky burst on the animal's
              // own tile — the tile being retaliated against — visually
              // distinct from the red "hit" star of a ranged shot.
              anim.bursts.push({ id: anim.nextId++, r: a.r, c: a.c, t0: now, dur: 480, kind: "thorns" });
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
                anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: 480, kind: "bite" });
              }
              const firstTile = (f.fxTiles ?? [])[0];
              if (firstTile) {
                const t = parseKey(firstTile);
                if (t && okFx(t.r, t.c)) {
                  anim.lunges.set("f" + sideId + f.id, { toR: t.r, toC: t.c, t0: now, dur: 380 });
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
                    // Peas fly at the game's new, slower pace: ~1.3s at
                    // 1× — still well inside the 2s tick, so the pea
                    // lands while its target is on the tile it was hit on.
                    t0: now, dur: Math.min(1500, Math.max(300, 1300 / g.speed)),
                    targetKey: victim ? "a" + other(sideId) + victim.id : undefined,
                  });
                } else {
                  anim.bursts.push({ id: anim.nextId++, r: t.r, c: t.c, t0: now, dur: 480, kind: "bite" });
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
    }, Math.round(TICK_MS / speed));
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, speed]);

  if (load.isError) {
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

  const P = gs.sides.P;
  const E = gs.sides.E;

  /* ---------- player actions ---------- */
  const after = () => {
    const g = gsRef.current;
    if (g) commit(g);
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
    // Ordering a seed now goes into the ORDER QUEUE: if it reaches the
    // head and is affordable it executes on the spot (the old instant
    // behavior); otherwise it waits in line, charged only when it runs.
    if (enqueueSeedOrder(g, "P", species, s.r, s.c, notify)) {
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
      if (canExtendPath(d.path, r, c)) return { ...d, path: [...d.path, key(r, c)] };
      // A diagonal landing mid-drag: lay the corner tile first, then
      // this one — two orthogonal legs, if both fit under the cap.
      const mid = bridgeTile(d.path, r, c);
      if (mid && d.path.length + 2 <= cap) {
        const withMid = [...d.path, mid];
        if (canExtendPath(withMid, r, c)) return { ...d, path: [...withMid, key(r, c)] };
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
    return { r, c };
  };
  const onBoardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drawRef.current;
    if (!d) return;
    const t = tileFromPointer(e.clientX, e.clientY);
    if (!t || isBarnTile(t.r, t.c)) return;
    const k = key(t.r, t.c);
    const last = d.path[d.path.length - 1];
    if (d.path.length === 0 ? canExtendPath(d.path, t.r, t.c) : k === last || canExtendPath(d.path, t.r, t.c) || bridgeTile(d.path, t.r, t.c) !== null) {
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
      toast(
        g.sides.P.animals.length > animalsBefore
          ? ANIMALS[d.species].icon + " Away it goes!"
          : "📋 Queued — " + ANIMALS[d.species].icon + " " + ANIMALS[d.species].name + " launches when it reaches the front and you can afford it",
      );
      setDraw(null);
    }
    after();
  };
  /* ---------- order queue controls (barn panel → Queue tab) ---------- */
  const doQueueMove = (index: number, dir: -1 | 1) => {
    const g = gsRef.current;
    if (!g) return;
    moveQueuedOrder(g, "P", index, dir);
    processOrderQueue(g, "P", notify); // a new head may be runnable now
    after();
  };
  const doQueueRemove = (index: number) => {
    const g = gsRef.current;
    if (!g) return;
    removeQueuedOrder(g, "P", index);
    processOrderQueue(g, "P", notify); // removing a blocked head frees the line
    after();
  };
  const doQueueClear = () => {
    const g = gsRef.current;
    if (!g) return;
    clearOrderQueue(g, "P");
    after();
  };
  /* ---------- panel toggles ----------
     The barn panel and the farmer panel behave like tabs: opening one
     closes the other (they share the one selection), and tapping the
     same selector again — the row chip or the board block — closes its
     own panel. That's why those two panels carry no ✕ button: the
     selectors ARE the toggles. */
  const toggleBarn = (side: SideId) => {
    setStratOpen(false);
    setSel((s) => (s.type === "barn" && s.side === side ? { type: "none" } : { type: "barn", side }));
  };
  const toggleFarmer = (id: number) => {
    setStratOpen(false);
    setSel((s) => (s.type === "farmer" && s.id === id ? { type: "none" } : { type: "farmer", id }));
  };
  /** The Strategies view: a panel like the others — opening it closes
   *  the barn/farmer panels, and vice versa. */
  const openStrategies = () => {
    setSel({ type: "none" });
    setStratOpen(true);
  };
  const doUpgrade = (id: string) => {
    const g = gsRef.current;
    if (!g) return;
    if (buyUpgrade(g, "P", id, true, notify)) toast("🔨 Done");
    after();
  };
  /** Buy Water: ONE drop per press for 🪙 WATER_BUY_PRICE
   *  (engine-side in buyWaterDrop) — tap repeatedly for as many
   *  drops as wanted. A buffer for a slightly-negative balance,
   *  never a production substitute. */
  const doBuyWater = () => {
    const g = gsRef.current;
    if (!g) return;
    if (buyWaterDrop(g, "P", true, notify)) toast("💧 +1 drop");
    after();
  };
  /** The auto-buy toggle: when ON, a bucket fill the tank can't
   *  cover buys its shortfall automatically (default OFF). */
  const doToggleAutoBuy = () => {
    const g = gsRef.current;
    if (!g) return;
    setAutoBuyWater(g, "P", !g.sides.P.autoBuyWater);
    after();
  };
  /** Queue an upgrade purchase as an order: it joins the strict FIFO
   *  queue and buys itself when it reaches the front and the coins
   *  cover it — and while it waits unaffordable, it IS the savings
   *  target the intent strip pools for. */
  const doQueueUpgrade = (id: string) => {
    const g = gsRef.current;
    if (!g) return;
    if (enqueueUpgradeOrder(g, "P", id, notify)) {
      const def = upgDef(id);
      toast("📋 Queued: " + def.icon + " " + def.name.replace(/^\+/, "") + " Lv+1 — it buys when it reaches the front and the coins are there");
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
  /** Open the Challenge Hub (see the hub state above): the map
   *  starts on the Resume node while a match is in progress (the
   *  match stays untouched behind the hub), or on the first world
   *  when the last match is over. */
  const openSetup = () => {
    setHubSel(gsRef.current && !gsRef.current.gameOver ? "resume" : (WORLDS[0]?.id ?? "resume"));
    setSetupOpen(true);
  };
  const newGame = (loadoutId: string, worldId?: string) => {
    void (async () => {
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
      gsRef.current = g;
      animRef.current = freshAnim();
      setSel({ type: "none" });
      setDraw(null);
      setDictOpen(false);
      setRulesOpen(false);
      setSetupOpen(false);
      setBarnTab("animals");
      setWaterOpen(false);
      setPlistFarmerId(null);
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
  if (sel.type === "farmer") {
    const f = findFarmer(gs, sel.id);
    if (f && f.state !== "defend") for (const k of farmerRouteTiles(gs, f)) routeSet.add(k);
  }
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
      if (a && a.side === "P") put(a.path, a.looseDir);
    }
  }
  const drawStartSet = draw && draw.path.length === 0 ? drawStartTiles() : new Set<string>();
  const rangeSet = new Set<string>();
  if (sel.type === "plant") {
    const p = plantAt(gs, sel.r, sel.c);
    if (p) for (const k of plantRangeTiles(p)) rangeSet.add(k);
  }
  // Barn selected: its DEFENSE ring lights up — the perimeter inside
  // which the farmer is alerted and comes to fight. It's a perimeter,
  // not an attack footprint, so it gets its own dashed-fence styling.
  const defenseSet = new Set<string>();
  if (sel.type === "barn") {
    for (const k of defenseRingTiles(sel.side)) defenseSet.add(k);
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
  const pending = new Set<string>();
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
  let alertPlant: Plant | null = null;
  for (const k of Object.keys(P.plants)) {
    const p = P.plants[k]!;
    if (p.drops <= 1 || gs.tick - p.lastHit <= 4) {
      alertPlant = p;
      break;
    }
  }

  const farmerOnTile = (r: number, c: number): Farmer | null =>
    P.farmers.find((f) => f.r === r && f.c === c) ?? null;

  const onTileClick = (r: number, c: number) => {
    // While drawing a route, taps extend it instead of selecting.
    if (drawRef.current) {
      appendTile(r, c);
      return;
    }
    const f = farmerOnTile(r, c);
    if (f) {
      toggleFarmer(f.id);
      return;
    }
    const an = [...P.animals, ...E.animals].find((a) => a.r === r && a.c === c);
    if (an) {
      setSel({ type: "animal", id: an.id });
      return;
    }
    const p = plantAt(gs, r, c);
    if (p) setSel({ type: "plant", r, c });
    else setSel({ type: "tile", r, c });
  };

  // Game time is a TICK counter, never a clock: ticks don't map to real
  // seconds (2s each at 1×, faster at higher speeds, frozen while away),
  // so every display in the game counts ticks.

  /* ---------- shared upgrade button (farmer panel, barn panel, water overlay) ----------
     Tapping buys immediately, so the button itself shows all three
     numbers: current value, the gain, and the value it becomes.
     Upgrades live with their owner: the farmer's (pitchfork, speed,
     bucket) are bought in HIS panel; the barn's (pump, tank, barn
     health) in the barn's Upgrades tab. */
  const upgNextText = (upgId: string): string => {
    if (upgId === "pitchfork") return "+5 → " + (farmerDefenseDmg(P) + 5) + " dmg";
    if (upgId === "speed") return "+25% → ×" + fmtRate(1 + 0.25 * (P.upg.speed + 1));
    if (upgId === "pump") return "+0.015 → " + fmtRate(pumpRate(P) + 0.015) + "/tick";
    if (upgId === "tank") return "+1 → " + (P.tankCap + 1);
    if (upgId === "bucket") return "+1 → 💧" + (bucketCap(P) + 1);
    if (upgId === "barnhealth") return "+50 → " + (P.barnMax + 50) + " max HP";
    return "";
  };
  const upgradeBtn = (upgId: string) => {
    const def = upgDef(upgId);
    const lvl = P.upg[upgId as keyof Side["upg"]] ?? 0;
    const cost = upgCost(def, lvl);
    const next = upgNextText(upgId);
    const cleanName = def.name.replace(/^\+/, "");
    return (
      <span key={upgId} className="upgPair">
        <IconBtn
          icon={def.icon}
          badge={"Lv" + lvl}
          value={upgValueText(P, upgId)}
          value2={next}
          price={cost}
          disabled={P.coins < cost}
          title={def.name + " — now: " + upgValueText(P, upgId) + " · buying gives " + next + " · 🪙 " + cost}
          ariaLabel={def.name + " upgrade, currently " + upgValueText(P, upgId) + ", buying gives " + next + ", costs " + cost + " coins"}
          onClick={() => doUpgrade(upgId)}
        />
        <button
          type="button"
          className="upgQueueBtn"
          title={"Queue the " + cleanName + " upgrade as an order — it buys itself when it reaches the front of the queue and the coins cover it, and your automations save for it meanwhile"}
          aria-label={"Queue the " + cleanName + " upgrade: it joins the order queue and buys itself at the front when the coins cover it"}
          onClick={() => doQueueUpgrade(upgId)}
        >
          📋 Queue
        </button>
      </span>
    );
  };

  /* ---------- a farmer's equipped tool (icon + words) ----------
     He always carries his pitchfork and his bucket; the badge shows
     what the current job has in hand: seed satchel on a seed run,
     bucket on a water run (or whenever he's carrying drops), hammer
     while repairing, pitchfork while defending. The board draws the
     same tool as a badge underneath his sprite. */
  const farmerTool = (f: Farmer): { icon: string; label: string } => {
    if (f.state === "repair") return { icon: "🔨", label: "repair hammer" };
    if (f.state === "defend") return { icon: "🔱", label: "pitchfork" };
    if (f.state === "seed") return { icon: "🫘", label: "seed satchel" };
    if (f.state === "water" || f.bucketDrops > 0) return { icon: "🪣", label: "water bucket" };
    return { icon: "✋", label: "no tool in hand" };
  };

  /* ---------- context row ---------- */
  const renderContext = () => {
    if (draw) {
      const def = ANIMALS[draw.species];
      const cost = def.cost;
      const left = def.pathCap - draw.path.length;
      return (
        <>
          <span className="ctxTitle">
            {def.icon} {def.name} · {draw.path.length}/{def.pathCap} tiles · {left} left · 🪙 {cost}
            {draw.path.length === 0 ? " · start on a glowing tile" : left === 0 ? " · route full — it goes loose after this" : ""}
          </span>
          <button
            type="button"
            className="dictTab"
            disabled={!draw.path.length}
            aria-label="Undo last route tile"
            onClick={() => updateDraw((d) => ({ ...d, path: d.path.slice(0, -1) }))}
          >
            ↩️ Undo
          </button>
          <button
            type="button"
            className="dictTab"
            disabled={!draw.path.length}
            aria-label="Clear the whole route"
            onClick={() => updateDraw((d) => ({ ...d, path: [] }))}
          >
            🗑️ Clear
          </button>
          <button type="button" className="dictTab" aria-label="Cancel route and animal" onClick={() => setDraw(null)}>
            ✕ Cancel
          </button>
          <button
            type="button"
            className="dictTab active"
            aria-label={
              P.orderQueue.length === 0 && P.coins >= cost
                ? "Launch " + def.name + " for " + cost + " coins"
                : "Queue " + def.name + " for " + cost + " coins — it launches when it reaches the front of the queue and you can afford it"
            }
            onClick={doLaunch}
          >
            {P.orderQueue.length === 0 && P.coins >= cost ? "🚀 Launch · 🪙 " + cost : "📋 Queue · 🪙 " + cost}
          </button>
        </>
      );
    }
    if (sel.type === "none") return null;
    if (sel.type === "animal") {
      const a = findAnimalById(gs, sel.id);
      if (!a) return null;
      const def = ANIMALS[a.species];
      // Compact stat chips only — behavior explanations (retaliation
      // and the rest) live in the Dictionary's Animals tab.
      const chips: string[] = [];
      if (a.side === "P") {
        if (a.path.length > 0) chips.push("🗺️ " + a.path.length + " left");
        if (a.retaliateKey) chips.push("⚔️ retaliating");
      }
      return (
        <>
          <span className="ctxInfo">
            <b>
              {def.icon} {def.name}
            </b>{" "}
            · {a.side === "P" ? "yours" : "enemy"} · HP {Math.max(0, Math.ceil(a.hp))}/{a.maxHp}
            {chips.length > 0 && (
              <>
                <br />
                {chips.join(" · ")}
              </>
            )}
          </span>
          <span style={{ flex: 1 }} />
          <IconBtn icon="✕" className="ctxClose" title="Close" ariaLabel="Close" onClick={() => setSel({ type: "none" })} />
        </>
      );
    }
    if (sel.type === "tile") {
      const pend =
        P.seedQueue.some((q) => q.r === sel.r && q.c === sel.c) ||
        P.farmers.some((f) => f.seedJob && f.seedJob.r === sel.r && f.seedJob.c === sel.c);
      const queuedHere = P.orderQueue.some((o) => o.kind === "seed" && o.r === sel.r && o.c === sel.c);
      const tTerr = terrainAt(gs, sel.r, sel.c);
      if (gateStandingAt(gs, sel.r, sel.c)) {
        // A standing gate section: no seed buttons — the tile is
        // occupied ground until an animal chews through it.
        return (
          <>
            <span className="ctxInfo">
              <b>🚧 White picket gate</b> · {coordLabel(sel.r, sel.c)} · HP {gateHpAt(gs, sel.r, sel.c)}/{gateLayout(gs)?.hp ?? GATE_MAX_HP}
              <br />
              🐾 animals chew through · 🧑‍🌾 farmers walk around · 🌱 no planting while it stands
            </span>
            <span style={{ flex: 1 }} />
            <IconBtn icon="✕" className="ctxClose" title="Close" ariaLabel="Close" onClick={() => setSel({ type: "none" })} />
          </>
        );
      }
      return (
        <>
          <span className="ctxTitle">
            {coordLabel(sel.r, sel.c)}
            {pend ? " · 🫘 seed on its way" : queuedHere ? " · 📋 in queue" : ""}
            {" · "}
            {tTerr === "fertile" ? "🌱 Fertile ×1.3" : tTerr === "arid" ? "🏜️ Arid ×0.7" : "🌿 Grass ×1"}
          </span>
          {PLANT_IDS.map((sp) => (
            <IconBtn
              key={sp}
              icon={PLANTS[sp].icon}
              disabled={pend || queuedHere}
              title={PLANTS[sp].name + " — 🪙 " + PLANTS[sp].cost + (P.coins >= PLANTS[sp].cost ? "" : " (queues until you can afford it)")}
              ariaLabel={"Order " + PLANTS[sp].name + " seed, " + PLANTS[sp].cost + " coins"}
              onClick={() => doSeed(sp)}
            />
          ))}
          <span style={{ flex: 1 }} />
          <IconBtn icon="✕" className="ctxClose" title="Close" ariaLabel="Close" onClick={() => setSel({ type: "none" })} />
        </>
      );
    }
    if (sel.type === "plant") {
      const p = plantAt(gs, sel.r, sel.c);
      if (!p) return null;
      const def = PLANTS[p.species];
      const st = stageOf(p);
      let shownName: string;
      if (p.side === "P") {
        shownName = def.icon + " " + def.name + (st === "mature" ? "" : " (" + st + ")");
      } else if (st !== "mature") {
        // An enemy plant leaks NOTHING while it grows — no species, no
        // family, at any growing stage. Stage word only.
        shownName = "Mystery " + st;
      } else {
        shownName = def.icon + " " + def.name;
      }
      const showCoinRate = p.species === "coin" && (p.side === "P" || st === "mature");
      const eff = effOf(p);
      const pTerr = terrainAt(gs, p.r, p.c);
      const pMult = TERRAIN_MULT[pTerr];
      return (
        <>
          <span className="ctxInfo">
            <b>{shownName}</b> · {coordLabel(p.r, p.c)} · {p.side === "P" ? "yours" : "enemy"}
            <br />
            <DropPips n={p.drops} /> · HP {Math.max(0, Math.ceil(p.hp))}/{p.maxHp} · ☠️ {p.kills} ·{" "}
            {st === "mature" ? "mature" : "~" + Math.max(0, Math.ceil((75 - p.age) / terrainGrowthAt(gs, p.r, p.c))) + " ticks"}
            {p.hp < p.maxHp && p.drops >= 3 ? " · 💚 healing" : ""}
            <br />
            {pTerr === "fertile" ? "🌱 Fertile ×1.3" : pTerr === "arid" ? "🏜️ Arid ×0.7" : "🌿 Grass ×1"}
            {showCoinRate && (
              <>
                {" · "}🪙 +1 / {Math.round(COIN_TICKS / Math.max(0.01, eff * pMult))} ticks · {Math.round(eff * 100)}% eff
                {p.side === "P" && st === "mature" ? " · 🪙 " + Math.floor(p.coinsGen ?? 0) + " made" : ""}
              </>
            )}
          </span>
          <span style={{ flex: 1 }} />
          <IconBtn icon="✕" className="ctxClose" title="Close" ariaLabel="Close" onClick={() => setSel({ type: "none" })} />
        </>
      );
    }
    if (sel.type === "barn") {
      if (sel.side === "E") {
        return (
          <>
            <span className="ctxInfo">
              <b>🛖 Enemy Barn</b> · HP {Math.max(0, E.barnHP)} · 🧑‍🌾 {E.farmers.length} · watering{" "}
              {policyDef(E.rules.watering).icon}
            </span>
          </>
        );
      }
      return (
        <>
          <div className="barnTabs" role="tablist" aria-label="Barn sections">
            {(
              [
                ["animals", "🐾 Animals"],
                ["upgrades", "🔨 Upgrades"],
                ["farmer", "🧑‍🌾 Farmer"],
                ["queue", "📋 Queue" + (P.orderQueue.length ? " (" + P.orderQueue.length + ")" : "")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={barnTab === id}
                className={"dictTab" + (barnTab === id ? " active" : "")}
                onClick={() => setBarnTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {barnTab === "animals" && (
            <>
              <span className="ctxTitle">🐾 Send an animal · 🪙 on each button</span>
              {ANIMAL_IDS.map((sp) => (
                <IconBtn
                  key={sp}
                  icon={ANIMALS[sp].icon}
                  price={ANIMALS[sp].cost}
                  title={ANIMALS[sp].name + " — 🪙 " + ANIMALS[sp].cost}
                  ariaLabel={"Send " + ANIMALS[sp].name + ", " + ANIMALS[sp].cost + " coins"}
                  onClick={() => doAnimal(sp)}
                />
              ))}
            </>
          )}
          <span className="ctxInfo">🛡️ Ring on board = defense ring</span>
          {barnTab === "upgrades" && (
            <>
              <span className="ctxTitle">🔨 Barn upgrades · 🪙 on each button</span>
              {BARN_UPGRADE_IDS.map((id) => upgradeBtn(id))}
            </>
          )}
          {barnTab === "farmer" && (
            <>
              <span className="ctxTitle">🧑‍🌾 Farmer · tap row to select</span>
              {P.farmers.map((f) => {
                const tool = farmerTool(f);
                const stateTxt =
                  f.state === "idle"
                    ? "at the barn"
                    : f.state === "seed"
                      ? "carrying a seed out"
                      : f.state === "water"
                        ? "out watering"
                        : f.state === "repair"
                          ? "repairing · +" + REPAIR_HP_PER_UNIT + " HP · 🪙 1"
                          : f.state === "defend"
                            ? "defending the barn"
                            : "heading home";
                return (
                  <button
                    key={f.id}
                    type="button"
                    className="plistRow"
                    aria-label={"Select your farmer, " + stateTxt + ", carrying " + tool.label}
                    onClick={() => toggleFarmer(f.id)}
                  >
                    <span className="pi">🧑‍🌾</span>
                    <span className="pc">Farmer</span>
                    <span>
                      {stateTxt} · {tool.icon} {tool.label}
                    </span>
                    <span className="pd">
                      <DropPips n={f.bucketDrops} total={bucketCap(P)} />
                    </span>
                  </button>
                );
              })}
              <span className="ctxInfo">
                🔱 <b>{farmerDefenseDmg(P)}</b> dmg · 👢 <b>×{fmtRate(1 + 0.25 * P.upg.speed)}</b> · 🪣{" "}
                <b>{bucketCap(P)}</b> drops/trip
              </span>
              {(() => {
                const queuedRepairs = P.farmers.reduce(
                  (n, f) => n + f.tasks.filter((t) => t.kind === "repair").length,
                  0,
                );
                return (
                  <button
                    type="button"
                    className="plistRow"
                    aria-label={
                      "Queue a repair unit: restore " + REPAIR_HP_PER_UNIT + " barn HP for 1 coin, charged when the work is done" +
                      (queuedRepairs > 0 ? ". " + queuedRepairs + " repair units already queued" : "")
                    }
                    onClick={() => {
                      const g = gsRef.current;
                      if (!g) return;
                      const farmer = g.sides.P.farmers[0];
                      if (!farmer) return;
                      queueRepairUnit(g, "P", farmer.id);
                      toast("🔨 Repair unit queued (+" + REPAIR_HP_PER_UNIT + " HP · 🪙 1 when done)");
                      after();
                    }}
                  >
                    <span className="pi">🔨</span>
                    <span className="pc">Queue repair</span>
                    <span>
                      +{REPAIR_HP_PER_UNIT} HP · 🪙 1 when done
                      {queuedRepairs > 0 ? " · ×" + queuedRepairs + " queued" : ""}
                    </span>
                    <span className="pd">tap = 1 unit</span>
                  </button>
                );
              })()}
            </>
          )}
          {barnTab === "queue" && (
            <>
              <span className="ctxTitle">📋 Order queue · strict order · charged when an order runs</span>
              {(() => {
                const tgt = queuedUpgradeTarget(gs);
                if (tgt && P.coins < tgt.cost) {
                  return (
                    <span className="ctxInfo">
                      🎯 Pooling for {tgt.def.icon} {tgt.def.name.replace(/^\+/, "")} · 🪙 {Math.floor(P.coins)}/{tgt.cost}
                    </span>
                  );
                }
                return null;
              })()}
              {P.orderQueue.length === 0 && <span className="ctxInfo">Queue empty</span>}
              {P.orderQueue.map((o, i) => {
                const head = i === 0;
                const reason = head ? orderBlockReason(gs, "P", o) : null;
                return (
                  <div key={i} className={"queueRow" + (head ? " head" : "")}>
                    <span className="qNum">{i + 1}</span>
                    <span className="qDesc">
                      {describeOrder(o, P)} · 🪙 {orderCost(o, P)}
                      {head &&
                        (reason ? (
                          <>
                            <br />
                            <span className="qWait">⏳ {reason}</span>
                          </>
                        ) : (
                          <>
                            <br />
                            <span className="qWait">▶ ready — runs on the next tick</span>
                          </>
                        ))}
                    </span>
                    <button
                      type="button"
                      className="qBtn"
                      disabled={i === 0}
                      aria-label={"Move order " + (i + 1) + " (" + describeOrder(o, P) + ") up"}
                      onClick={() => doQueueMove(i, -1)}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="qBtn"
                      aria-label={"Remove order " + (i + 1) + " (" + describeOrder(o, P) + ") from the queue"}
                      onClick={() => doQueueRemove(i)}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
              {P.orderQueue.length > 0 && (
                <button type="button" className="dictTab" aria-label="Clear the whole order queue" onClick={doQueueClear}>
                  🗑️ Clear queue
                </button>
              )}
            </>
          )}
        </>
      );
    }
    if (sel.type === "farmer") {
      const f = findFarmer(gs, sel.id);
      if (!f) return null;
      const fside = gs.sides[f.side];
      const headTask = f.tasks[0];
      const headPlant =
        headTask && headTask.kind === "plant" ? fside.plants[headTask.key] : undefined;
      // Waiting on an injected plant: he's standing at a FULL plant he
      // was sent to, bucket ready, and will water the instant it drops.
      const waiting =
        f.state === "water" && !!headPlant && headPlant.r === f.r && headPlant.c === f.c && headPlant.drops >= 3;
      const jobTxt =
        f.state === "defend"
          ? "⚔️ defending the barn"
          : f.state === "repair"
            ? "🔨 repair " + Math.min(f.repairT, REPAIR_TICKS_PER_UNIT) + "/" + REPAIR_TICKS_PER_UNIT +
              " · +" + REPAIR_HP_PER_UNIT + " HP · 🪙 1" +
              (f.repairT >= REPAIR_TICKS_PER_UNIT && fside.coins < 1 ? " · ⏸ no coin" : "")
            : waiting && headPlant
            ? "⏳ waiting · " + PLANTS[headPlant.species].icon + " " + coordLabel(headPlant.r, headPlant.c)
            : f.state === "idle"
            ? f.bellHome
              ? "🔔 at the barn · bucket full"
              : "at the barn"
            : f.state === "seed"
            ? "🫘 " + (f.seedJob ? PLANTS[f.seedJob.species].name : "") + " seed → " +
              (f.seedJob ? coordLabel(f.seedJob.r, f.seedJob.c) : "")
            : f.state === "water"
              ? "💧 route: " +
                f.route
                  .slice(f.routeIdx)
                  .map((k) => {
                    const pp = f.side === "P" ? P.plants[k] : E.plants[k];
                    return pp ? coordLabel(pp.r, pp.c) : "";
                  })
                  .filter(Boolean)
                  .join(" → ")
              : "🏠 heading home";
      // His immediate queue: injected orders (📌 plants, 🔨 repair
      // units) in order, ahead of the policy jobs he picks up himself.
      const repairUnits = f.tasks.filter((t) => t.kind === "repair").length;
      const queueParts: string[] = [];
      let repairShown = false;
      for (const t of f.tasks) {
        if (t.kind === "repair") {
          if (!repairShown) {
            queueParts.push("🔨 Repair ×" + repairUnits);
            repairShown = true;
          }
        } else {
          const tp = fside.plants[t.key];
          const tt = parseTileKeyStrict(t.key);
          queueParts.push(
            "📌 " + (tp ? PLANTS[tp.species].icon + " " : "") + (tt ? coordLabel(tt.r, tt.c) : t.key),
          );
        }
      }
      return (
        <>
          <span className="ctxInfo">
            <b>🧑‍🌾 Farmer</b> · {jobTxt}
            <br />
            🪣 <DropPips n={f.bucketDrops} total={bucketCap(fside)} />
            {" · " + farmerTool(f).icon + " carrying: " + farmerTool(f).label}
            {" · "}🏠 home in ~{farmerETA(gs, f)} ticks · route {policyDef(f.policyUsed).icon}
          </span>
          {queueParts.length > 0 && (
            <span className="ctxInfo" style={{ width: "100%" }}>
              <b>Queue:</b> {queueParts.join(" · ")}
            </span>
          )}
          {f.side === "P" && (
            <IconBtn
              icon="🌿▾"
              title="Plant list — tap a plant to send him there next (he'll wait at a full one)"
              ariaLabel="Open this farmer's plant list"
              onClick={() => setPlistFarmerId(f.id)}
            />
          )}
          {f.side === "P" && (
            <IconBtn
              icon="🔔"
              title="Return to barn — stops his current job; he refills his bucket on arrival"
              ariaLabel="Call this farmer back to the barn"
              onClick={() => {
                const g = gsRef.current;
                if (!g) return;
                callFarmerHome(g, "P", f.id);
                toast("🔔 Farmer called home — he'll refill at the barn");
                after();
              }}
            />
          )}
          {f.side === "P" && (
            <IconBtn
              icon="🔨"
              title={"Queue a repair unit — +" + REPAIR_HP_PER_UNIT + " HP for 🪙 1, charged when the work is done" + (repairUnits > 0 ? " · " + repairUnits + " already queued" : "")}
              ariaLabel="Queue a repair unit for this farmer"
              onClick={() => {
                const g = gsRef.current;
                if (!g) return;
                queueRepairUnit(g, "P", f.id);
                toast("🔨 Repair unit queued (+" + REPAIR_HP_PER_UNIT + " HP · 🪙 1 when done)");
                after();
              }}
            />
          )}
          {f.side === "P" && (
            <>
              <span className="ctxTitle">🔨 Farmer upgrades · tap buys</span>
              {FARMER_UPGRADE_IDS.map((id) => upgradeBtn(id))}
            </>
          )}
        </>
      );
    }
    return null;
  };

  /* ---------- board ---------- */
  const selFarmer = sel.type === "farmer" ? findFarmer(gs, sel.id) : null;
  const barnBlock = (sideId: SideId) => {
    const s = gs.sides[sideId];
    const farmerHere =
      selFarmer && isBarnTile(selFarmer.r, selFarmer.c) && barnSideAt(selFarmer.r, selFarmer.c) === sideId;
    return (
      <div
        className={
          "barnBlock " + (sideId === "E" ? "enemy" : "player") +
          (sel.type === "barn" && sel.side === sideId ? " sel" : "") +
          (farmerHere ? " farmerSel" : "")
        }
        style={{
          gridRow: sideId === "E" ? "1 / span 2" : ROWS - 1 + " / span 2",
          gridColumn: "4 / span 2",
        }}
        role="button"
        tabIndex={0}
        aria-label={(sideId === "E" ? "Enemy" : "Your") + " barn, " + Math.max(0, s.barnHP) + " HP — tap again to close its panel"}
        onClick={() => toggleBarn(sideId)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            toggleBarn(sideId);
          }
        }}
      >
        <span className="big">🛖</span>
        <span className="bname">{sideId === "E" ? "Enemy Barn" : "Your Barn"}</span>
        <span className="barnHpLine">
          HP {Math.max(0, s.barnHP)}
          <span className={"hpbar" + (sideId === "E" ? " enemy" : "")}>
            <i style={{ width: Math.max(0, (s.barnHP / s.barnMax) * 100) + "%" }} />
          </span>
        </span>
      </div>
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
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (isBarnTile(r, c)) continue;
      const k = key(r, c);
      const terr = terrainAt(gs, r, c);
      const canonCh = canonTerrainStr[r * COLS + c];
      const scarred = terr !== (canonCh === "f" ? "fertile" : canonCh === "a" ? "arid" : "normal");
      const gHp = gateHpAt(gs, r, c);
      const gated = gHp > 0;
      // Gate design B (chunky posts + two rails): every section
      // draws the post at its own left edge; the section to the
      // right, while it stands, supplies the shared post between
      // them — so a section draws its own RIGHT post only where
      // the fence ends or breaks (next section down or no gate
      // tile there), and the strip reads as one solid fence. The
      // damage tier comes straight off the section's HP fraction:
      // dmg1 at ≤ 2/3, dmg2 at ≤ 1/3 (see .gateFence in theme.css).
      const gateEndPost = gated && gateHpAt(gs, r, c + 1) === 0;
      const gateFrac = gated ? gHp / gateMaxHp : 1;
      const gateDmgCls = gateFrac > 2 / 3 ? "" : gateFrac > 1 / 3 ? " dmg1" : " dmg2";
      const p = plantAt(gs, r, c);
      const isSel = (sel.type === "tile" || sel.type === "plant") && sel.r === r && sel.c === c;
      const isFarmerSel = !!selFarmer && selFarmer.r === r && selFarmer.c === c;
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
            "--ly": Math.round((dr / m) * 10) + "px",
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
            (isFarmerSel ? " farmerSel" : "") +
            (routeSet.has(k) || drawPathSet.has(k) ? " route" : "") +
            (rangeSet.has(k) || drawStartSet.has(k) ? " range" : "") +
            (defenseSet.has(k) ? " defense" : "") +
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
              <span className={"gateFence" + gateDmgCls} aria-hidden="true">
                <span className="gateRail railT" />
                <span className="gateRail railB" />
                <span className="gatePost postL" />
                {gateEndPost ? <span className="gatePost postR" /> : null}
              </span>
              <span className="gatebar" aria-hidden="true">
                <span className="gatefill" style={{ width: Math.max(0, Math.min(100, Math.round((gHp / gateMaxHp) * 100))) + "%" }} />
              </span>
            </>
          ) : p ? (
            <>
              <span
                className={"plant " + (p.side === "E" ? "enemy " : "") + (p.drops >= 3 ? "shine" : p.drops === 1 ? "wilt" : "") + (p.flash ? " hitflash" : "") + (snapLunge ? " lunge" : "")}
                style={snapLunge ?? undefined}
              >
                {plantEmoji(p)}
              </span>
              <span className="drops">{"💧".repeat(p.drops)}</span>
              <span className="phpbar" aria-hidden="true">
                <span
                  className={
                    "phpfill " +
                    (p.hp / p.maxHp > 0.5 ? "hi" : p.hp / p.maxHp > 0.25 ? "mid" : "lo")
                  }
                  style={{ width: Math.max(0, Math.min(100, Math.round((p.hp / p.maxHp) * 100))) + "%" }}
                />
              </span>
            </>
          ) : pending.has(k) ? (
            <span className="pending">🫘</span>
          ) : null}
        </div>,
      );
    }
  }

  /* ---------- plant list overlay data ---------- */
  const plistFarmer = plistFarmerId != null ? findFarmer(gs, plistFarmerId) : null;
  const plistRows: Plant[] = [];
  if (plistFarmer) {
    const sorted = sortedPlantsForPolicy(gs, P, plistFarmer.policyUsed, plistFarmer);
    const seen = new Set<string>();
    for (const p of sorted) {
      seen.add(key(p.r, p.c));
      plistRows.push(p);
    }
    for (const k of Object.keys(P.plants)) {
      const p = P.plants[k]!;
      if (!seen.has(k)) plistRows.push(p);
    }
  }

  /* ---------- dictionary content ---------- */
  const dictItem = (icon: string, name: string, stats: string, desc: string, keyStr: string) => (
    <div className="dictItem" key={keyStr}>
      <div className="di">{icon}</div>
      <div>
        <div className="dn">{name}</div>
        <div className="ds">{stats}</div>
        <div className="dd">{desc}</div>
      </div>
    </div>
  );

  const consumption = consumptionPer60Ticks(P);
  const prodPer60 = pumpRate(P) * 60;

  /* ---------- Challenge Hub map (the map picker) ----------
     Node positions in % of the map box: the trail runs Resume →
     World 1 → … → World 6 → Free Play, snaking up the map —
     bottom row left-to-right, top row right-to-left. The SVG
     trail under the nodes connects the same points (viewBox
     100×64: y 81% ≈ 52, y 23% ≈ 15). */
  const DIFF_PIPS: Record<WorldDef["difficulty"], number> = { Easy: 1, Moderate: 2, Hard: 3, Brutal: 4 };
  const pips = (d: WorldDef["difficulty"]) => (
    <span className="mapPips" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={"pip" + (i < DIFF_PIPS[d] ? " on" : "")} />
      ))}
    </span>
  );
  const MAP_POS: Record<string, { x: number; y: number }> = {
    resume: { x: 12, y: 81 },
    "first-steps": { x: 37, y: 81 },
    "open-field": { x: 62, y: 81 },
    "the-long-fence": { x: 87, y: 81 },
    "pod-line-head-start": { x: 87, y: 23 },
    "rich-enemy": { x: 62, y: 23 },
    fortress: { x: 37, y: 23 },
    field: { x: 12, y: 23 },
  };
  const mapNode = (id: string, icon: string, label: string, aria: string, sub: ReactNode, badge?: string) => {
    const pos = MAP_POS[id] ?? { x: 50, y: 50 };
    const isSel = hubSel === id;
    return (
      <button
        key={id}
        type="button"
        className={"mapNode" + (isSel ? " sel" : "")}
        style={{ left: pos.x + "%", top: pos.y + "%" }}
        aria-pressed={isSel}
        aria-label={aria}
        onClick={() => setHubSel(id)}
      >
        <span className="mapDisc">
          {icon}
          {badge ? <span className="mapBadge">{badge}</span> : null}
        </span>
        <span className="mapNodeName">{label}</span>
        {sub}
      </button>
    );
  };
  const selWorld = WORLDS_BY_ID[hubSel];
  const selRec = selWorld ? worldResults.data?.results[selWorld.id] : undefined;
  const selAttempts = selRec ? selRec.w + selRec.l : 0;
  const selBasis = selWorld
    ? selAttempts === 0
      ? selWorld.difficultyBasis
      : "your record: " +
        (selRec ? selRec.w : 0) + "W–" + (selRec ? selRec.l : 0) + "L in " + selAttempts + " attempt" + (selAttempts === 1 ? "" : "s") +
        (selRec && selRec.w === 0 && selRec.l >= 2
          ? " — unbeaten; reads harder than " + selWorld.difficulty
          : selRec && selRec.l === 0 && selRec.w >= 2
            ? " — unbeaten by it; reads easier than " + selWorld.difficulty
            : " — the " + selWorld.difficulty + " label is holding so far")
    : "";
  const selDefender = selWorld ? LOADOUTS_BY_ID[selWorld.oppLoadout] : undefined;
  const curDefender = LOADOUTS_BY_ID[gs.oppLoadout];

  /* ---------- Barn Rules board data ---------- */
  const allRequests = rulesQuery.data?.requests ?? [];
  const ruleHistory = allRequests.filter((r) => r.kind === "rule");

  return (
    <div className="game">
      <header id="topbar">
        {/* While a route is being drawn the header collapses to just the
            route panel: the status and farmers rows unmount so the board
            gets the reclaimed space — drawing needs the whole field in
            view. They come back the moment drawing ends. */}
        {!draw && (
        <>
        <div id="statusRow">
          <span className="stat" title="Coins — the ring fills toward your next coin">
            <ProgressRing frac={P.coinFrac} tone="coin">🪙</ProgressRing> {Math.floor(P.coins)}
          </span>
          <button
            type="button"
            className="stat"
            title="Barn water tank — tap for water stats & upgrades"
            aria-label={"Water tank " + Math.floor(P.water) + " of " + P.tankCap + " — open water panel"}
            onClick={() => setWaterOpen(true)}
          >
            <ProgressRing frac={P.water >= P.tankCap ? 1 : P.water - Math.floor(P.water)} tone="water">💧</ProgressRing>{" "}
            {Math.floor(P.water)}/{P.tankCap}
          </button>
          <span className="stat" title="Tick counter — the match ends when a barn falls">
            ⏱ <span className="tickWord">Tick </span>{gs.tick}
          </span>
          {gs.gameNumber > 0 && (
            <button
              type="button"
              className="stat hubChip"
              title={
                "Game Hub — resume this match, pick a challenge world, or start a free-play game" +
                (gs.worldId && WORLDS_BY_ID[gs.worldId]
                  ? " (this match is the challenge world " + WORLDS_BY_ID[gs.worldId]!.icon + " " + WORLDS_BY_ID[gs.worldId]!.name + ")"
                  : "")
              }
              aria-label={"Open the Game Hub — currently Game " + gs.gameNumber}
              onClick={openSetup}
            >
              🎮 <span className="tickWord">Game </span>{gs.gameNumber}
              {gs.worldId && WORLDS_BY_ID[gs.worldId] ? (
                <> · {WORLDS_BY_ID[gs.worldId]!.icon}</>
              ) : null}
              <span className="hubCaret" aria-hidden="true">▾</span>
            </button>
          )}
          <span style={{ flex: 1 }} />
          {/* Speed + pause live in row 1 now, right beside the
              dictionary: they are small set-and-forget controls, and
              keeping them here (as ONE non-wrapping pair, so the
              pause can never be orphaned on a line of its own) saves
              the farmers row a whole wrapped line. */}
          <span className="miniPair">
            <button
              type="button"
              className="miniTool"
              title="Game speed — tap to change"
              aria-label={"Game speed " + gs.speed + "x — tap to change"}
              onClick={() => {
                const g = gsRef.current;
                if (!g) return;
                g.speed = g.speed === 1 ? 2 : g.speed === 2 ? 4 : 1;
                after();
              }}
            >
              {gs.speed}×
            </button>
            <button
              type="button"
              className="miniTool"
              title={bigOverlayOpen ? "Paused (a big overlay is open)" : gs.paused ? "Resume" : "Pause"}
              aria-label={gs.paused ? "Resume game" : "Pause game"}
              onClick={() => {
                const g = gsRef.current;
                if (!g) return;
                g.paused = !g.paused;
                after();
              }}
            >
              {gs.paused || bigOverlayOpen ? "▶️" : "⏸"}
            </button>
          </span>
          <button
            type="button"
            className="toolbtn"
            title="Dictionary (pauses the game)"
            aria-label="Open the field dictionary"
            onClick={() => setDictOpen(true)}
          >
            📖
          </button>
        </div>
        <div id="farmerRow">
          <button
            type="button"
            className={"barnChip" + (sel.type === "barn" && sel.side === "P" ? " active" : "")}
            title="Your barn — tap to open animals, upgrades, your farmer and the order queue; tap again to close"
            aria-label={
              "Select your barn, " + Math.max(0, P.barnHP) + " HP" +
              (P.orderQueue.length ? ", " + P.orderQueue.length + " order" + (P.orderQueue.length === 1 ? "" : "s") + " queued" : "") +
              " — tap again to close its panel"
            }
            onClick={() => toggleBarn("P")}
          >
            🛖<small>{Math.max(0, P.barnHP)}</small>
            {P.orderQueue.length > 0 && <small className="qBadge">📋{P.orderQueue.length}</small>}
          </button>
          <button
            type="button"
            className="rulesChip"
            title="Barn Rules — the posted notice: your farmers' rules and the rule-request log"
            aria-label="Open the Barn Rules notice"
            onClick={() => setRulesOpen(true)}
          >
            📜<small>RULES</small>
          </button>
          <button
            type="button"
            className="stratChip"
            title="Strategy library — the doctrine, tactics, and loadouts everything plays from, including the opponent's loadout, plus your running tactics' live progress"
            aria-label="Open the strategy library"
            onClick={openStrategies}
          >
            ♟️<small>STRATEGY</small>
          </button>
          {P.farmers.map((f) => (
            <button
              key={f.id}
              type="button"
              className={
                "farmerChip" + (f.state === "idle" ? "" : " out") + (sel.type === "farmer" && sel.id === f.id ? " active" : "")
              }
              title={"Your farmer — " + f.state + " — tap again to close his panel"}
              aria-label={"Select your farmer, " + f.state + " — tap again to close his panel"}
              onClick={() => toggleFarmer(f.id)}
            >
              🧑‍🌾
              {farmerTool(f).label !== "no tool in hand" && <small className="tool">{farmerTool(f).icon}</small>}
            </button>
          ))}
          {alertPlant && (
            <button
              type="button"
              className="farmerAlert"
              aria-label={"Jump to plant at " + coordLabel(alertPlant.r, alertPlant.c)}
              onClick={() => {
                const el = document.getElementById("tile-" + alertPlant.r + "-" + alertPlant.c);
                if (el) el.scrollIntoView({ block: "center" });
                setSel({ type: "plant", r: alertPlant.r, c: alertPlant.c });
              }}
            >
              {alertPlant.drops <= 1
                ? "🥀 " + coordLabel(alertPlant.r, alertPlant.c) + " wilting"
                : "⚠️ " + coordLabel(alertPlant.r, alertPlant.c) + " under attack"}
            </button>
          )}
        </div>
        {/* THE INTENT STRIP: rendered ONLY while a live pooling
            intent exists — the player's own queued upgrade waiting
            on coins in his order queue. Otherwise the strip is
            absent entirely: nothing else pools his coins (his
            tactics advise only; they never spend), and no status
            line announces anything here. */}
        {(() => {
          const intent = currentIntent(gs);
          if (!intent) return null;
          return (
            <div className="intentStrip" role="status">
              🎯 Pooling for {intent.label} · 🪙{intent.have}/{intent.target}
              {intent.note ? " · " + intent.note : ""}
            </div>
          );
        })()}
        </>
        )}
        {(sel.type !== "none" || draw) && (
          <div
            id="context"
            className={
              !draw && (sel.type === "animal" || sel.type === "tile" || sel.type === "plant")
                ? "hasClose"
                : undefined
            }
          >
            {renderContext()}
          </div>
        )}
      </header>

      <div id="boardWrap">
        <div
          id="board"
          ref={boardRef}
          style={stroke ? { touchAction: "none" } : undefined}
          onPointerDown={onBoardPointerDown}
          onPointerMove={onBoardPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
        >
          {barnBlock("E")}
          {tiles}
          {barnBlock("P")}
          <FxLayer gsRef={gsRef} animRef={animRef} />
        </div>
      </div>

      {/* ---------- dictionary (auto-pauses while open) ---------- */}
      <div className={"overlay" + (dictOpen ? " open" : "")} role="dialog" aria-label="Field dictionary">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close dictionary" onClick={() => setDictOpen(false)}>✕</button>
          <h2>📖 Field Dictionary</h2>
          <div className="dictTabs" role="tablist" aria-label="Dictionary categories">
            {(
              [
                ["plants", "🌱 Plants"],
                ["animals", "🐾 Animals"],
                ["policies", "📜 Barn Rules"],
                ["upgrades", "🔨 Upgrades"],
                ["farmers", "🧑‍🌾 Farmer"],
                ["log", "📋 Match Log"],
              ] as [DictTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={dictTab === id}
                className={"dictTab" + (dictTab === id ? " active" : "")}
                onClick={() => setDictTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {dictTab === "plants" && (
            <div>
              <h3>Plants</h3>
              {PLANT_IDS.map((id) => {
                const d = PLANTS[id];
                const stats =
                  id === "coin"
                    ? "🪙 " + d.cost + " · HP " + d.hp + " · no attack · 🪙 +1 coin / " + COIN_TICKS + " ticks at 100% · 80% → 1 / " +
                      (COIN_TICKS / 0.8).toFixed(1) + " ticks · 50% → 1 / " +
                      COIN_TICKS / 0.5 + " ticks · drinks a drop every " + d.drain + " ticks"
                    : id === "bramble"
                      ? "🪙 " + d.cost + " · HP " + d.hp + " · no attack · 🌵 thorns: " + d.thorns +
                        " damage back to anything that bites it · thorn zone: its " + plantRangeText(d) + " · drinks a drop every " + d.drain + " ticks"
                      : "🪙 " + d.cost + " · HP " + d.hp + " · DMG " + d.dmg + " · covers its " + plantRangeText(d) +
                        " · strikes every " + ATTACK_PERIOD + " ticks · drinks a drop every " + d.drain + " ticks";
                return dictItem(d.icon, d.name + " " + FAMILY_ICON[d.family], stats, d.desc, id);
              })}
              <h3>Soil — the ground a plant grows in</h3>
              {dictItem(
                "🌱",
                "Fertile soil",
                "dark rich earth · power ×1.3 once mature · growth the same 75 ticks as everywhere",
                "The dark tiles. Soil strengthens what a plant is FOR — each plant's power scales by 1.3, through the attributes that make up that power: a Bramble gets 30% more HP (its thorns bite for the same damage per hit everywhere — HP is how long it keeps biting), a Coinflower makes 30% more coins and has 30% more HP, and the shooters hit 30% harder (and are 30% tougher). That power is fertile's ONLY advantage: a seed on fertile soil matures in the same 75 ticks as a seed anywhere else (fertile used to grow plants faster — that bonus was removed, so a fertile planting is exactly as raceable as any other while it grows). The board starts with the middle three rows all fertile, for both sides — but the ground itself can change during a match: see Death scars, below.",
                "soil-fertile",
              )}
              {dictItem(
                "🏜️",
                "Arid soil",
                "pale dry earth · power ×0.7 · grows at normal speed",
                "The pale, dry tiles. The same rule at 70%: a Bramble has 30% less HP (its thorns per bite are unchanged), a Coinflower makes 30% fewer coins with 30% less HP, and the shooters hit 30% softer and are 30% frailer. It grows at the normal speed; only the result is weaker. The back row at each end of the board — the row the barn's back half sits in — is all arid: the ground right behind each barn is dry.",
                "soil-arid",
              )}
              {dictItem(
                "🌿",
                "Grass",
                "plain ground · stats & output ×1 · normal growth",
                "Ordinary grass — the rows between the arid back row and the fertile middle band, plus the ground beside each barn. No bonus, no penalty. Soil never changes how much a plant drinks: thirst is the same on every tile, and every seed matures in the same 75 ticks on every soil. And soil is no secret — both sides can see the whole board's ground, and a growing plant on rich soil is still a mystery plant; the soil only speaks when it matures.",
                "soil-normal",
              )}
              {dictItem(
                "🩸",
                "Death scars",
                "an animal's death drops its tile one soil tier",
                "When an animal dies on a tile, that tile drops ONE soil tier for the rest of the match — fertile becomes grass, grass becomes arid, arid stays arid. It happens on either side's ground, whoever's animal it was: fighting over the rich middle band wears the band out, and a plant standing on a tile that degrades weakens with its ground. On the board, a scarred tile carries a dark scorch mark, so worn ground reads at a glance — most deaths happen at a barn's doorstep, which is where the scorch marks gather. The Match Log records each scar.",
                "soil-scar",
              )}
              {dictItem(
                "🚧",
                "White picket gate",
                "C6 · D6 · E6 · F6 — 100 HP per section — neutral",
                "A white picket fence standing across the middle four tiles of the midline row, on the sprint line both sides race for. While a section stands, nothing can be planted on its tile, and nothing walks through it. Plants never attack it — exactly as plants never attack a barn — and farmers never attack it either: they path around it through the open flank columns (A6, B6, G6, H6). Only animals damage it, and only by trying to pass: an animal whose route crosses a standing section stops and chews it — 100 HP, nine bites from a Chicken or a Pig, seven from a Goat — and a Pig slam damages every section inside its frontal row, whether the slam was aimed at the fence or at a plant beside it. When a section falls, the tile becomes ordinary fertile ground for the rest of the match. The slim bar under each section is its HP, and the Match Log records each section chewed through. (Challenge Hub worlds can move, widen, or remove the fence — the world's detail on the hub map says which.)",
                "gate",
              )}
              {dictItem(
                "🌍",
                "Challenge Hub worlds",
                "preset permutations of the standard game — picked on the hub map (🎮 Game chip)",
                "The hub is a map: six worlds along a winding trail, graded easy to hard. Tap a world to see what it deals you. A world's difficulty is its FIELD DEFICIT — what the enemy already has standing on the field when you arrive: mature plants in forward positions, an economy already growing, animals already past the midline. Worlds never hand out coins, upgrades, or stat boosts: both sides always start with the standard 🪙 45, and everything you face is on the field, to be overturned by playing. Each world also re-deals the gate's placement and size, how much fertile ground there is and where, and names its defending loadout. Difficulty labels are provisional estimates priced from the deficit; the hub keeps your wins and losses on each world and re-ranks the labels from your actual record. World 4, Pod Line Head Start, is the handicap start: four mature Pod Shooters on the fertile band with two Coinflowers already producing behind them, and you start fresh.",
                "worlds",
              )}
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>💧 Drops:</b> every plant drinks from a 3-drop reservoir — <b>3 drops = shining, 100%</b> ·{" "}
                <b>2 = 80%</b> · <b>1 = wilting, 50%</b> · <b>0 = dead</b>. Efficiency scales attacks and coin
                output. A hurt plant heals <b>only at a full 3 drops</b> (+2 HP every 5 ticks, burning that third
                drop ~3× faster); at 2 drops or fewer it doesn't heal at all until a farmer tops it back up.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>🫘 Growing plants share one profile:</b> every seed, sprout, and bud of every species is the
                same plant — <b>30 HP</b>, drinks <b>a drop every 80 ticks</b>, no attack, no thorns — and looks
                identical, so an enemy's growing plants reveal nothing about what they are. The HP, damage,
                thorns, and thirst listed above are the <b>mature</b> stats: species stats begin only at
                maturity (75 ticks on every soil — see Soil above), scaled by the
                tile's soil, and a plant matures carrying the damage it took while growing.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>⏱ One shared beat, block ranges:</b> every attacker — plants, animals, a defending farmer —
                lands one hit every {ATTACK_PERIOD} ticks, all on the same marker; there are no faster or slower
                attackers. (Bramble thorns are the exception: a reaction, not an attack.) Ranges are blocks, not
                circles — Snapper its <b>3×3</b>, Pod Shooter its <b>5×5 with the corners snipped</b> (21 tiles).
                Tap a plant on the board to see its exact footprint lit up.
              </p>
            </div>
          )}
          {dictTab === "animals" && (
            <div>
              <h3>Animals</h3>
              {ANIMAL_IDS.map((id) => {
                const d = ANIMALS[id];
                return dictItem(
                  d.icon, d.name,
                  "🪙 " + d.cost + " · HP " + d.hp + " · " + (d.aoe > 0 ? "slam " : "bite ") + d.plantDmg + (d.aoe > 0 ? " per tile" : " (same vs plants and the barn)") + " · a step every " + d.moveEvery + " ticks" +
                    (d.aoe > 0 ? " · 💥 every slam hits the THREE TILES IN FRONT of it — front-left, front-center, front-right of its facing; plants and barn tiles in that row alike, and the barn takes the slam once per barn tile the row covers (×2 across its 2-wide face)" : "") +
                    " · 🗺️ route up to " + d.pathCap + " tiles",
                  d.desc, id,
                );
              })}
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>Routes:</b> sending an animal opens route drawing — drag (or tap tile by tile) from the glowing
                tiles by your barn; lift your finger to scroll, then grab the last tile to keep drawing. The route
                renders as <b>arrows</b>, one per tile, each pointing the way the animal will walk — and animals
                walk <b>orthogonally only</b>: every step is one tile up, down, left or right, never diagonal,
                for animals and farmers alike. A route is a <b>contract</b>: the animal follows the drawn tiles
                exactly — nothing wanders anymore — and the only thing that pulls it off the line is being
                attacked (see below). Each species can only be given so many tiles of route — <b>Chicken 8,
                Goat 12, Pig 16</b> — and the route bar counts down what's left while you draw. When the drawn
                tiles run out, the animal goes <b>loose</b>: it keeps heading in the <b>final arrow's
                direction</b> while that doesn't take it farther from the enemy barn, and homes on the barn
                otherwise — unguided, but never random. There is no destination choice: after its route,
                every animal continues to the enemy barn, always. And there is no
                attack-behavior toggle either — every animal behaves the same way: it follows its route, it
                fights plantings that stand on or beside its path, and <b>if a plant shoots it, it turns on the
                shooter</b> — beelining for it when the detour is short (a tile or two), going around a single
                plant in the way when that's quick, but eating the plant in front of it instead when getting to
                the shooter would mean circling a crowd. An animal already fighting something finishes that
                fight first — it never switches targets mid-bite. So a Pod Shooter's shots <b>lure</b> animals
                off their routes toward it: plant one where you want animals pulled. An animal never
                comes home — it fights where you sent it until it dies. Tap a living animal to see the arrows of
                the route it has left. An animal that reaches a barn keeps biting it until something kills it —
                see Farmers for what does.
              </p>
            </div>
          )}
          {dictTab === "policies" && (
            <div>
              <h3>Barn Rules — how your farmers decide</h3>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45, marginTop: 0 }}>
                The posted rules are <b>generated from the settings the engine actually reads</b> — the post can
                never say one thing and the farmer do another. Flip a switch on the 📜 placard, or <b>tell Muse
                in chat</b>: your words land in the request log as “pending” and flip to “applied” with a note
                once the barn manager transcribes them. Rules are read when the farmer takes his next job — a
                farmer already out is never rerouted.
              </p>
              <div className="rulesPost">
                {P.rules.note.trim() && <div className="rulesNote">“{P.rules.note.trim()}”</div>}
                {rulesSummary(P.rules).map((line, i) => (
                  <div key={i} className="rulesLine">{line}</div>
                ))}
              </div>
              <h3>Baseline watering behaviors</h3>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45, marginTop: 0 }}>
                One rule picks how water routes are planned — your current one is marked ✓.
              </p>
              {POLICIES.map((p) =>
                dictItem(p.icon, p.name + (P.rules.watering === p.id ? " ✓ in force" : ""), "", p.desc, p.id),
              )}
            </div>
          )}
          {dictTab === "log" && (
            <div>
              <h3>Match log — every move, both sides</h3>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45, marginTop: 0 }}>
                Newest first. Water deaths are called out as thirst, with the plant and tile — if something died
                and you don't know why, the answer is in here.
              </p>
              {gs.log.length === 0 && <p style={{ fontSize: "14px" }}>Nothing yet — the log fills as the match is played.</p>}
              {[...gs.log].reverse().map((e, i) => (
                <div key={i} className="logRow">
                  <span className="logTime">⏱ {e.tick}</span>
                  <span className={"logSide " + (e.side === "P" ? "you" : "foe")}>{e.side === "P" ? "You" : "Enemy"}</span>
                  <span className="logText">{e.text}</span>
                </div>
              ))}
            </div>
          )}
          {dictTab === "upgrades" && (
            <div>
              <h3>Upgrades — his and the barn's</h3>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45, marginTop: 0 }}>
                Every level gives the same flat gain, but the price multiplies by ~1.67 each level (40 → 65 →
                110…). Numbers below are <b>your live values</b>. The farmer's three (pitchfork, speed, bucket)
                are bought in his panel; the barn's three here in its Upgrades tab. Repairs are the farmer's job:
                each 🔨 press queues one repair unit in his panel or the barn's Farmer tab — his time at the
                barn, plus 🪙 1 per {REPAIR_HP_PER_UNIT} HP he restores, charged when the unit lands.
              </p>
              {UPGRADES.map((u) => {
                const lvl = P.upg[u.id as keyof Side["upg"]] ?? 0;
                return (
                  <div className="upgCard" key={u.id}>
                    <div className="upgHead"><span className="ui">{u.icon}</span>{u.name}<span className="ulvl">Level {lvl}</span></div>
                    <div className="upgGrid">
                      <span className="k">Now</span><span>{upgValueAt(u.id, lvl)}</span>
                      <span className="k">Next (Lv {lvl + 1})</span>
                      <span>{upgValueAt(u.id, lvl + 1)} <span className="gain">({upgGainText(u.id)})</span></span>
                      <span className="k">Cost</span><span>🪙 {upgCost(u, lvl)} now · 🪙 {upgCost(u, lvl + 1)} next</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {dictTab === "farmers" && (
            <div>
              <h3>The farmer &amp; his bucket</h3>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                You have exactly <b>one farmer</b> — he carries every seed and every drop of water, repairs the
                barn, and defends it. He's never hurt, and his bucket is never attacked: the Bucket Size upgrade
                is purely how much he can carry per trip. He always carries his pitchfork too. His route is fixed
                by the Barn Rules in force when he leaves the barn — changing the rules never reroutes him
                mid-trip. Tap him on the board to see his route, then tap any plant in his list to send him
                there next.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>🫘 Ordering a seed:</b> tap an empty tile and pick a species — the farmer fetches the seed
                from the barn and carries it out to that tile himself. If you're short on coins, the order
                isn't refused: it waits in your <b>order queue</b> (the barn's 📋 Queue tab) and you're charged
                only when it runs. The queue is strict — the front order runs the moment you can afford it and
                nothing behind it jumps the line. Seed orders, animal launches and upgrades all share the one
                queue, in the order you gave them; you can reorder entries (▲) or remove them (✕) there.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>🏁 Contested tiles:</b> both sides may order a seed for the same tile — whoever's farmer
                plants it first owns it, and the loser's order is ejected that moment (uncharged in the queue,
                refunded if the seed was already bought or being carried).
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>🚰 What he can sustain:</b> at base level the barn's water production alone supports{" "}
                <b>12 attack plants</b> (a drop every 160 ticks each against 0.075 drops/tick of pump), and his
                legs are the tighter limit the farther out the garden sits — roughly <b>12 plants ~3 tiles out,
                8–9 farther out</b> before something starts dying of thirst, with only about
                three-quarters of his time spent watering (the rest is seeds, repairs, and defense). The tank
                holds exactly one bucketful (3 drops, +1 per Tank level, mirroring the bucket), so at any
                distance the pump's refill time binds between trips: close in, production is the limit;
                farther out, delivery is — and the Tank's cheap levels (🪙 15 against the Pump's 🪙 40) are
                overflow insurance, widening the buffer the pump refills into while he's away.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>💧 Buy water:</b> the water panel (tap the 💧 pill) sells water <b>one drop at a
                time — 🪙 {WATER_BUY_PRICE} per drop, one drop per tap</b> — for the moments the balance
                runs slightly negative and a plant needs a drop now; tap as many times as you want drops.
                It is a buffer, not production: the tank's size caps how much bought water can ever be
                standing, and the Pump stays the real supply. The <b>Auto-buy</b> toggle beside it
                (default OFF) buys just the shortfall when your farmer comes to fill his bucket and the
                tank can't cover it; with it OFF, water is only bought when you tap +1 drop. Every
                purchase, manual or auto, lands in the Match Log.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>🧑‍🌾 Jobs:</b> his work is an <b>immediate queue</b>. Orders you inject come first — plants you
                pin from his plant list (🌿▾ in his panel; he'll even wait beside a full plant and water the
                instant it drops) and <b>repair units</b> you queue with the 🔨 button in his panel or the barn's
                Farmer tab. Behind those, his policy jobs append on their own: <b>deliver seeds</b>, then{" "}
                <b>water plants</b>. Repair is never automatic on its own: one unit is {REPAIR_TICKS_PER_UNIT}{" "}
                ticks of hammering at the barn for <b>+{REPAIR_HP_PER_UNIT} HP</b>, costing <b>🪙 1 charged when
                the unit lands</b> — if a finished unit can't be paid for, he holds it, hammer down, until a coin
                comes in. The only way repairs queue themselves is a posted Barn Rule with a health threshold
                (“repair whenever the barn is below 50%”). The 🔔 button in his panel calls him straight home —
                he drops his current job and refills his bucket at the barn. The stay-home rule keeps him by the
                barn instead of sending him out at all.
              </p>
              <p style={{ fontSize: "13.5px", lineHeight: 1.45 }}>
                <b>⚔️ Barn defense &amp; the bell:</b> any enemy animal or enemy plant within 1 tile of the barn (the
                ring around its 2×2 block — select the barn to see it drawn) rings the barn bell. What happens
                next is in your Barn Rules: he either <b>drops everything</b> or <b>finishes the job in hand</b>{" "}
                first — then he comes home and <b>positions beside the intruder, pitchfork ready but down</b>.
                He only <b>fights an animal that has hit the barn</b>: an animal that hasn't landed a bite on
                the barn yet is never his target, however close it stands, and one chewing a plant near the barn
                is left alone too — until it bites the barn. The first barn bite marks it, and a marked animal
                stays his target until it is dead: if it moves off to chew plants nearby, he follows it and
                keeps fighting it there. By the time of that first bite he is usually already standing next to
                it. Away from the barn he is peaceful toward everything unmarked: he never picks a fight out in
                the field, however close it passes. He hits for <b>{farmerDefenseDmg(P)} damage</b> every{" "}
                {ATTACK_PERIOD} ticks — the same beat every attacker in the game strikes on. Every attacker
                now gets one free bite in before he can engage — one pig, or two at once, still fail against
                him; three pigs at once overwhelm him and bring the barn down — and while he defends, no seeds
                move and no plants get watered.
              </p>
            </div>
          )}

        </div>
      </div>

      {/* ---------- Barn Rules overlay (opened from the 📜 placard) ----------
          The rules live OUTSIDE the barn panel entirely: this is the
          posted notice at the barn — a MESSAGE BOARD only. It shows the
          settings-generated rule sentences, the player's posted words,
          and the barn-manager request log. There are deliberately NO
          controls here: nothing flips in this UI. Rule changes happen
          only by re-posting through the barn-keeper pipeline (a rule
          request in chat) — the keeper applies them and they appear
          here as new posted sentences. */}
      <div className={"overlay" + (rulesOpen ? " open" : "")} role="dialog" aria-label="Barn Rules">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close Barn Rules" onClick={() => setRulesOpen(false)}>✕</button>
          <h2>📜 Barn Rules — posted at the barn</h2>
          <div className="rulesPost">
            {P.rules.note.trim() && <div className="rulesNote">“{P.rules.note.trim()}”</div>}
            {rulesSummary(P.rules).map((line, i) => (
              <div key={i} className="rulesLine">{line}</div>
            ))}
          </div>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 0" }}>
            This board is read-only — to change a rule, tell Muse in chat; the barn keeper re-posts the board.
          </p>
          <h3>📨 Rule requests — tell Muse in chat; the barn manager applies them here</h3>
          {ruleHistory.length === 0 && (
            <p style={{ fontSize: "14px", lineHeight: 1.45 }}>
              No requests yet. Say a rule out loud in chat — “farmers should never leave with a half bucket” — and it
              lands here as a request. When it's applied, this log says so.
            </p>
          )}
          {ruleHistory.slice(0, 6).map((r) => (
            <div key={r.id} className={"reqRow" + (r.status === "needs_info" ? " needsInfo" : "")}>
              <div className="reqText">“{r.text}”</div>
              <div className="reqMeta">
                <span className={"reqStatus " + r.status}>
                  {r.status === "pending" ? "⏳ with the manager" : r.status === "applied" ? "✅ applied" : "❓ needs info"}
                </span>
                <span>sent at tick {r.tick} in the match</span>
              </div>
              {r.note && <div className="reqNote">Manager: {r.note}</div>}
            </div>
          ))}
        </div>
      </div>

      {/* ---------- Strategy library overlay (opened from the ♟️ placard) ----------
          THE shared library (client/src/library.ts), presented in its
          taxonomy: DOCTRINE (the always-on laws), TACTICS (the shared
          parts — name, one sentence, dials), LOADOUTS (an opening + a
          tactic loadout by reference + transitions — what gets
          fielded). There is no hidden AI: the opponent fields a
          loadout from this same page, and it is marked as running
          in this game. The player's own tactic (Seed Attack — hunts
          and pressure) shows its LIVE advice line here: what it
          would do with the board as it stands. It never acts for
          the player — player-side autoplay is retired and the
          queue is his hands — so this view is INFORMATIONAL, like
          the rules board: tactics are switched on and off by the
          barn keeper from chat, never by a UI toggle. */}
      <div className={"overlay" + (stratOpen ? " open" : "")} role="dialog" aria-label="Strategy library">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close strategy library" onClick={() => setStratOpen(false)}>✕</button>
          <h2>♟️ Strategy library</h2>
          <p style={{ fontSize: "13.5px", lineHeight: 1.45, margin: "0 0 4px" }}>
            Everything that plays itself is composed here — doctrine on top, tactics as the shared parts,
            loadouts as what gets fielded. Nothing is hidden: the opponent plays from this same page.
          </p>
          <h3>📜 Doctrine — the laws every loadout obeys</h3>
          {DOCTRINE.map((d) => (
            <div key={d.id} className="stratCard">
              <div className="stratHead">
                <span className="stratIcon">{d.icon}</span>
                <span className="stratName">{d.name}</span>
              </div>
              <div className="stratLine">{d.line}</div>
              {d.bornFrom && <div className="bornFrom">🎬 {d.bornFrom}</div>}
            </div>
          ))}
          <h3>🎯 Tactics — the shared parts, by aspect</h3>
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
                    <div className="aspectLine">{asp.line}</div>
                    {subs.map((sub) => (
                      <div key={sub.name} className="subGroup">
                        <div className="subHead">{sub.name}</div>
                        {sub.items.map((t) => {
                          const isHunter = t.id === "seed-attack";
                          const live = isHunter;
                          const running = isHunter ? P.rules.seedHunter.enabled : false;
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
                              <div className="stratLine">{t.line}</div>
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
                                        <span>{d.value}</span>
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
          <h3>📋 Playbook — plays, runnable at any time</h3>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 8px" }}>
            A play is a formation, not an opening — basketball plays, not kickoffs. Run one whenever the
            ground is right: at the start, or again after your garden is wrecked and retaken. Running a play
            queues its seed orders in formation order, skipping steps that already stand — and steps the
            white picket gate holds, which fill in when you re-run the play after the fence falls.
          </p>
          {PLAYS.map((pl) => (
            <div key={pl.id} className="stratCard">
              <div className="stratHead">
                <span className="stratIcon">{pl.icon}</span>
                <span className="stratName">{pl.name}</span>
                <span className="tacticKind">📋 play</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="playRunBtn"
                  aria-label={"Run the " + pl.name + " play — queue its seed orders in formation order"}
                  onClick={() => doRunPlay(pl.id, pl.name)}
                >
                  ▶ Run play
                </button>
              </div>
              <div className="stratLine">{pl.line}</div>
              <div className="dialList">
                {pl.steps.map((s, i) => {
                  const sDef = PLANTS[s.species as PlantId];
                  const status = playStepStatus(gs, "P", pl, i);
                  return (
                    <div key={i} className="dialRow">
                      <span className="k">
                        {i + 1}. {sDef ? sDef.icon + " " + sDef.name : s.species} → {coordLabel(s.r, s.c)}
                      </span>
                      <span>
                        {status === "done" ? "✔ standing · " : status === "gate" ? "🚧 gate holds it · " : "○ open · "}
                        {s.note}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="stratLine">{pl.note}</div>
              {pl.bornFrom && <div className="bornFrom">🎬 {pl.bornFrom}</div>}
            </div>
          ))}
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
          <h3>♟️ Loadouts — what gets fielded</h3>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 8px" }}>
            A loadout is an opening plus a tactic loadout — tactics by reference, with their dials set for
            this loadout — plus its transitions. Loadouts face each other in the sim yard. In this match your
            opponent fields <b>{LOADOUTS_BY_ID[gs.oppLoadout]?.icon} {LOADOUTS_BY_ID[gs.oppLoadout]?.name ?? "Baseline AI"}</b> —
            to face a different one, tap the 🎮 Game chip in the header to open the Game Hub and pick it at the Free Play node on the map.
          </p>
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
              <div key={lo.id} className="stratCard">
                <div className="stratHead">
                  <span className="stratIcon">{lo.icon}</span>
                  <span className="stratName">Loadout: {lo.name}</span>
                  <span className="tacticKind">{loAspect.icon} {loAspect.name}</span>
                  {lo.id === gs.oppLoadout && (
                    <span className="stratState on">🤖 opponent loadout — running in this game</span>
                  )}
                </div>
                <div className="stratLine">{lo.line}</div>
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
                  <div className="spendNote">{lo.spendNote}</div>
                </div>
              </div>
            );
          })}
          <h3>🧪 Strategy Lab report</h3>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 8px" }}>
            {LAB_REPORT.when}. {LAB_REPORT.method}
          </p>
          {LAB_REPORT.gaps.map((g) => (
            <div key={g.title} className="stratCard">
              <div className="stratHead">
                <span className="stratName">🔍 {g.title}</span>
              </div>
              <div className="dialList">
                <div className="dialRow"><span className="k">The state:</span><span>{g.state}</span></div>
                <div className="dialRow"><span className="k">The fix:</span><span>{g.fix}</span></div>
                <div className="dialRow"><span className="k">The effect:</span><span>{g.effect}</span></div>
              </div>
            </div>
          ))}
          <div className="spendBox">
            <div className="spendTitle">🏆 Tournament — the four lab archetypes</div>
            <div className="spendNote">{LAB_REPORT.tournamentNote}</div>
            {LAB_REPORT.pairings.map((p) => (
              <div key={p.a + p.b} className="spendRow">
                <span className="k">{p.a} vs {p.b}:</span>
                <span>{p.line}</span>
              </div>
            ))}
            {LAB_REPORT.standings.map((s) => (
              <div key={s.name} className="spendRow">
                <span className="k">{s.name}:</span>
                <span>{s.line}</span>
              </div>
            ))}
          </div>
          <div className="stratCard">
            <div className="stratHead">
              <span className="stratName">🧭 The adaptive question</span>
            </div>
            <div className="stratLine">{LAB_REPORT.adaptiveVerdict}</div>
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
          <h3>📨 Strategy requests — set by the barn keeper</h3>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 6px" }}>
            Your tactics switch on and off only through the keeper: ask in chat and the request, its status and
            the keeper's note land in the 📜 Barn Rules log on the farmers row.
          </p>
        </div>
      </div>

      {/* ---------- water overlay ---------- */}
      <div className={"overlay" + (waterOpen ? " open" : "")} role="dialog" aria-label="Water">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close water panel" onClick={() => setWaterOpen(false)}>✕</button>
          <h2>💧 Water</h2>
          <div className="statRows">
            <span className="k">Tank</span>
            <span className="v">
              {Math.floor(P.water)} / {P.tankCap} drops{" "}
              <span className="tankbar"><i style={{ width: Math.min(100, (P.water / P.tankCap) * 100) + "%" }} /></span>
            </span>
            <span className="k">Barn makes</span>
            <span className="v">{(Math.round(pumpRate(P) * 100) / 100).toString()} drops/tick ({prodPer60.toFixed(1)} per 60 ticks)</span>
            <span className="k">Plants drink</span>
            <span className="v">{consumption.toFixed(1)} drops per 60 ticks ({Object.keys(P.plants).length} plants)</span>
            <span className="k">Balance</span>
            <span className="v">
              {prodPer60 - consumption >= 0 ? "+" : ""}
              {(prodPer60 - consumption).toFixed(1)} drops per 60 ticks
            </span>
          </div>
          <h3>Buy water</h3>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "2px 0 6px" }}>
            🪙 {WATER_BUY_PRICE} buys one drop — tap as many times as you want drops. A buffer for a
            slightly-negative balance — the tank only ever holds {P.tankCap} drops, so bought water
            can't replace the pump.
          </p>
          <div className="waterBuyRow">
            <button
              type="button"
              className="buyWaterBtn"
              disabled={!waterDropFits(P) || P.coins < WATER_BUY_PRICE}
              onClick={doBuyWater}
            >
              💧 +1 drop · 🪙 {WATER_BUY_PRICE}
            </button>
            <button
              type="button"
              className={"toolbtn autoplayBtn" + (P.autoBuyWater ? " on" : "")}
              aria-pressed={P.autoBuyWater}
              onClick={doToggleAutoBuy}
            >
              Auto-buy: {P.autoBuyWater ? "ON" : "OFF"}
            </button>
          </div>
          <p style={{ fontSize: "12.5px", color: "var(--g-ink2)", lineHeight: 1.45, margin: "4px 0 0" }}>
            {P.autoBuyWater
              ? "Auto-buy is ON: when your farmer comes to fill his bucket and the tank can't cover it, the shortfall is bought at the same price."
              : "Auto-buy is OFF: water is only ever bought when you tap +1 drop."}
          </p>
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
                        : f.state === "repair"
                          ? "repairing the barn"
                          : f.state === "defend"
                            ? "defending the barn"
                            : "heading home"}{" "}
                  · 🪣 <DropPips n={f.bucketDrops} total={bucketCap(P)} />
                </span>
              </div>
            ))}
          </div>
          <h3>Water upgrades</h3>
          <div className="waterBuyRow">{WATER_UPGRADE_IDS.map((id) => upgradeBtn(id))}</div>
        </div>
      </div>

      {/* ---------- farmer plant list overlay ---------- */}
      <div className={"overlay" + (plistFarmer ? " open" : "")} role="dialog" aria-label="Farmer's plants">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close plant list" onClick={() => setPlistFarmerId(null)}>✕</button>
          <h2>🧑‍🌾 Farmer's plants{plistFarmer ? " — " + policyDef(plistFarmer.policyUsed).name + " order" : ""}</h2>
          <p style={{ fontSize: "13px", color: "var(--g-ink2)", marginTop: 0 }}>
            Tap a plant = he goes there next 📌
          </p>
          {plistRows.length === 0 && <p style={{ fontSize: "14px" }}>No plants yet</p>}
          {plistFarmer &&
            plistRows.map((p) => {
              const pinned = plistFarmer.tasks.some((t) => t.kind === "plant" && t.key === key(p.r, p.c));
              return (
                <button
                  key={key(p.r, p.c)}
                  type="button"
                  className="plistRow"
                  aria-label={
                    "Send farmer to " + PLANTS[p.species].name + " at " + coordLabel(p.r, p.c) + " next" +
                    (pinned ? " (already in his queue)" : "")
                  }
                  onClick={() => {
                    const g = gsRef.current;
                    if (!g) return;
                    const added = injectPlantTask(g, "P", plistFarmer.id, p.r, p.c);
                    setPlistFarmerId(null);
                    toast(
                      added
                        ? "📌 Farmer will head to " + coordLabel(p.r, p.c) + " next" +
                          (p.drops >= 3 ? " — and wait there until it needs water" : "")
                        : "📌 " + coordLabel(p.r, p.c) + " is already in his queue",
                    );
                    after();
                  }}
                >
                  <span className="pi">{plantEmoji(p)}</span>
                  <span className="pc">{coordLabel(p.r, p.c)}</span>
                  <span>{PLANTS[p.species].name}</span>
                  <DropPips n={p.drops} />
                  <span className="pd">{pinned ? "📌 in his queue · " : ""}{dist(plistFarmer, p)} tiles away</span>
                </button>
              );
            })}
        </div>
      </div>

      {/* ---------- game over ---------- */}
      <div className={"overlay" + (gs.gameOver && !endDismissed ? " open" : "")} role="dialog" aria-label="Game over">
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
          <button type="button" className="restartBtn" onClick={openSetup}>
            🌍 Play again — Challenge Hub
          </button>
        </div>
      </div>

      {/* ---------- Challenge Hub: the front door, as a map ----------
          The hub is what the game opens on and what New game /
          Play again open. It is a MAP PICKER (the player's
          redesign, 2026-12-05): Resume, the six worlds graded
          easy→hard, and Free Play are nodes on a winding
          trail — an icon, a short name, and difficulty pips or a
          small marker, NOTHING else on the map itself. Tapping a
          node selects it, and the detail panel under the map
          carries that node's information — the field deficit up
          front, the permutation chips, the defending AI, his
          record on the world — with its Start button. Detail on
          demand, never up front. Starting replaces the current
          match: the detail panel says so, and nothing is wiped
          until a Start button or a loadout is tapped. */}
      <div className={"overlay" + (setupOpen ? " open" : "")} role="dialog" aria-label="Challenge Hub">
        <div className="sheet">
          <button type="button" className="x" aria-label="Close Challenge Hub" onClick={() => setSetupOpen(false)}>✕</button>
          <h2>🌍 Challenge Hub</h2>
          <div className="worldMap" aria-label="World map — tap a place on the trail">
            <svg className="worldPath" viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden="true">
              <path d="M12 52 L37 52 L62 52 L87 52 L87 15 L62 15 L37 15 L12 15" />
            </svg>
            {mapNode(
              "resume",
              gs.gameOver ? "🏁" : "▶️",
              gs.gameOver ? "Finished" : "Resume",
              gs.gameOver
                ? "Game " + gs.gameNumber + " is finished — see its result"
                : "Resume Game " + gs.gameNumber + ", tick " + gs.tick,
              <span className="mapNodeSub">{gs.gameNumber > 0 ? "Game " + gs.gameNumber + " · tick " + gs.tick : "tick " + gs.tick}</span>,
            )}
            {WORLDS.map((w) => {
              const rec = worldResults.data?.results[w.id];
              // The completion flag: a world he has BEATEN carries
              // 🚩 on its node — the at-a-glance record, no tap
              // needed. It outranks the 📍 current-world pin (the
              // detail panel names the current world anyway);
              // unbeaten worlds show no flag.
              const beaten = !!rec && rec.w > 0;
              const badge = beaten ? "🚩" : gs.worldId === w.id ? "📍" : undefined;
              return mapNode(
                w.id,
                w.icon,
                w.mapName,
                "World " + w.n + ": " + w.name + ", " + w.difficulty +
                  (gs.worldId === w.id ? " — the current world" : "") +
                  (beaten ? " — beaten, your record " + rec.w + "W–" + rec.l + "L 🚩" : ""),
                pips(w.difficulty),
                badge,
              );
            })}
            {mapNode(
              "field",
              "🌾",
              "Free Play",
              "Free Play — pick your opponent",
              <span className="mapNodeSub">pick your AI</span>,
            )}
          </div>

          {hubSel === "resume" && (
            <div className="worldDetail">
              {gs.gameOver ? (
                <>
                  <div className="wdHead">
                    <span className="stratIcon">🏁</span>
                    <span className="wdName">Game {gs.gameNumber} is over</span>
                  </div>
                  <p className="wdLine">
                    {gs.endResult === "win" ? "🏆 You won" : gs.endResult === "lose" ? "💥 Your barn fell" : "🤝 A draw"} · {gs.tick} ticks
                    {gs.worldId && WORLDS_BY_ID[gs.worldId] ? <> · {WORLDS_BY_ID[gs.worldId]!.icon} {WORLDS_BY_ID[gs.worldId]!.name}</> : null}
                    {" "}— pick a place on the map to play again.
                  </p>
                </>
              ) : (
                <>
                  <div className="wdHead">
                    <span className="stratIcon">▶️</span>
                    <span className="wdName">Resume {gs.gameNumber > 0 ? "Game " + gs.gameNumber : "current game"}</span>
                  </div>
                  <p className="wdLine">
                    vs {curDefender ? curDefender.icon + " " + curDefender.name : "the Baseline AI"}
                    {gs.worldId && WORLDS_BY_ID[gs.worldId] ? <> · 🌍 {WORLDS_BY_ID[gs.worldId]!.icon} {WORLDS_BY_ID[gs.worldId]!.name}</> : <> · 🌾 Free Play</>}
                    {" "}· tick {gs.tick} — paused behind the hub, untouched.
                  </p>
                  <button type="button" className="restartBtn" style={{ marginTop: "8px" }} onClick={() => setSetupOpen(false)}>
                    ▶️ Resume {gs.gameNumber > 0 ? "Game " + gs.gameNumber : "current game"}
                  </button>
                </>
              )}
            </div>
          )}

          {selWorld && (
            <div className="worldDetail">
              <div className="wdHead">
                <span className="stratIcon">{selWorld.icon}</span>
                <span className="wdName">World {selWorld.n} · {selWorld.name}</span>
                {gs.worldId === selWorld.id && <span className="pickTag">current world</span>}
                <span className="wdDiff">{pips(selWorld.difficulty)} {selWorld.difficulty}</span>
              </div>
              <div className="deficitBox">⚔️ You start against: {selWorld.deficit}.</div>
              <p className="wdLine">{selWorld.line}</p>
              <div className="pickChips">
                {selWorld.chips.map((ch) => (
                  <span key={ch} className="worldChip">{ch}</span>
                ))}
              </div>
              <p className="wdLab">
                🤖 Defended by {selDefender ? selDefender.icon + " " + selDefender.name : selWorld.oppLoadout} · ⚔️ {selWorld.difficulty} (provisional) · {selBasis}
              </p>
              <button
                type="button"
                className="restartBtn"
                style={{ marginTop: "8px" }}
                aria-label={"Start World " + selWorld.n + ": " + selWorld.name}
                onClick={() => newGame(selWorld.oppLoadout, selWorld.id)}
              >
                ▶️ Start {selWorld.name}
              </button>
              <p className="wdNote">
                Starting replaces the current match
                {gs.gameNumber > 0 ? <> (Game {gs.gameNumber}, tick {gs.tick})</> : null} — Resume keeps it.
              </p>
            </div>
          )}

          {hubSel === "field" && (
            <div className="worldDetail">
              <div className="wdHead">
                <span className="stratIcon">🌾</span>
                <span className="wdName">Free Play — pick your opponent</span>
              </div>
              <p className="wdLine">
                Free play on the standard field — the full gate on C6–F6, the canonical soils, no head
                starts. Tapping a loadout starts the match (and replaces the current one).
              </p>
              <div aria-label="Opponent loadout">
                {LOADOUTS.map((lo) => {
                  const asp = LOADOUT_ASPECTS[lo.aspect];
                  return (
                    <button
                      key={lo.id}
                      type="button"
                      className="pickRow"
                      aria-label={"Start a match against " + lo.name}
                      onClick={() => newGame(lo.id)}
                    >
                      <span className="stratIcon">{lo.icon}</span>
                      <span className="pickMain">
                        <span className="pickName">
                          {lo.name}
                          {lo.id === gs.oppLoadout && <span className="pickTag">current opponent</span>}
                        </span>
                        <span className="pickLine">{lo.line}</span>
                        <span className="pickLab">
                          🏟️ Lab record {lo.lab.w}W–{lo.lab.l}L–{lo.lab.u}U · {lo.lab.strength}
                        </span>
                      </span>
                      <span className="tacticKind">{asp.icon} {asp.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {toastMsg && <div id="toast">{toastMsg}</div>}
    </div>
  );
}
